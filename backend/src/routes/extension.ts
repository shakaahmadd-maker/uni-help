import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  extensionCorsMiddleware,
  requireExtensionToken,
  requireExtensionOrCounselorAuth,
} from "../middleware/extensionAuth.js";
import {
  vaultStore,
  readVaultFileBuffer,
  readExtensionReleaseBuffer,
  sanitizeContentDispositionName,
} from "../lib/vaultStorage.js";
import { mapFormWithGemini, draftSopWithGemini } from "../lib/geminiVault.js";

const router = Router();

// Apply strict chrome-extension://* CORS on all /api/extension/* routes
router.use(extensionCorsMiddleware);

function getPublicBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_API_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const proto =
    (req.headers["x-forwarded-proto"] as string)?.split(",")[0]?.trim() ||
    req.protocol ||
    "https";
  const host = (req.headers["x-forwarded-host"] as string) || req.get("host") || "unihelpconsultants.com";
  return `${proto}://${host}`;
}

// ==========================================
// RELEASE DISTRIBUTION ENDPOINTS (Extension Bearer OR Counselor JWT)
// ==========================================

// GET /api/extension/latest
router.get("/latest", requireExtensionOrCounselorAuth, async (req: Request, res: Response) => {
  try {
    const latest = await vaultStore.getLatestExtensionRelease();
    if (!latest) {
      return res.status(404).json({
        success: false,
        error: { code: "NO_RELEASE", message: "No Chrome extension release has been published yet." },
      });
    }

    const baseUrl = getPublicBaseUrl(req);
    return res.json({
      success: true,
      id: latest.id,
      version: latest.version,
      fileName: latest.fileName,
      fileSizeBytes: latest.fileSizeBytes,
      changelog: latest.changelog || "",
      downloadUrl: `${baseUrl}/api/extension/releases/${latest.id}/download`,
      createdAt: latest.createdAt,
    });
  } catch (err: any) {
    console.error("[ExtensionAPI] GET /latest failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "FETCH_FAILED", message: err?.message || "Failed to fetch latest release" },
    });
  }
});

// GET /api/extension/releases/:id/download
router.get(
  "/releases/:id/download",
  requireExtensionOrCounselorAuth,
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").trim();
      const release = await vaultStore.findExtensionRelease(id);
      if (!release) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Extension release package not found" },
        });
      }

      const buffer = await readExtensionReleaseBuffer(release.fileUrl);
      const safeName = sanitizeContentDispositionName(release.fileName);

      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("Content-Length", String(buffer.length));
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Cache-Control", "private, no-store");
      return res.send(buffer);
    } catch (err: any) {
      console.error("[ExtensionAPI] GET /releases/:id/download failed:", err);
      return res.status(500).json({
        success: false,
        error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to stream extension zip" },
      });
    }
  }
);

// ==========================================
// STUDENT VAULT SYNC ENDPOINTS (Strict Extension Bearer Token)
// ==========================================

// 1. GET /api/extension/students
// Returns all StudentVaultProfile records sorted by updatedAt DESC + latestExtensionVersion hook
router.get("/students", requireExtensionToken, async (_req: Request, res: Response) => {
  try {
    const [profiles, latestRelease] = await Promise.all([
      vaultStore.listProfiles(),
      vaultStore.getLatestExtensionRelease(),
    ]);
    return res.json({
      success: true,
      latestExtensionVersion: latestRelease?.version ?? null,
      students: profiles.map((p) => ({
        id: p.id,
        studentId: p.studentId,
        fullName: p.fullName,
        email: p.email,
        status: p.status,
        docCount: p.docCount,
        updatedAt: p.updatedAt,
      })),
    });
  } catch (err: any) {
    console.error("[ExtensionAPI] GET /students failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "FETCH_FAILED", message: err?.message || "Failed to load students" },
    });
  }
});

// 2. GET /api/extension/students/:id
// Returns full extractedJson profile plus documents array with downloadUrl
router.get("/students/:id", requireExtensionToken, async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const profile = await vaultStore.findProfile(id);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const baseUrl = getPublicBaseUrl(req);
    const documents = profile.documents.map((doc) => ({
      id: doc.id,
      docType: doc.docType,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      downloadUrl: `${baseUrl}/api/extension/documents/${doc.id}/download`,
    }));

    return res.json({
      success: true,
      id: profile.id,
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      status: profile.status,
      updatedAt: profile.updatedAt,
      extractedJson: profile.extractedJson,
      documents,
    });
  } catch (err: any) {
    console.error("[ExtensionAPI] GET /students/:id failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "FETCH_FAILED", message: err?.message || "Failed to load student details" },
    });
  }
});

// 3. GET /api/extension/documents/:docId/download
// Streams raw file bytes with proper Content-Type and Content-Disposition headers
router.get(
  "/documents/:docId/download",
  requireExtensionToken,
  async (req: Request, res: Response) => {
    try {
      const docId = String(req.params.docId || "").trim();
      const doc = await vaultStore.findDocument(docId);
      if (!doc) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Document not found" },
        });
      }

      const buffer = await readVaultFileBuffer(doc.fileUrl);
      const safeName = sanitizeContentDispositionName(doc.fileName);

      res.setHeader("Content-Type", doc.mimeType || "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      res.setHeader("Content-Length", String(buffer.length));
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Cache-Control", "private, no-store");
      return res.send(buffer);
    } catch (err: any) {
      console.error("[ExtensionAPI] GET /documents/:docId/download failed:", err);
      return res.status(500).json({
        success: false,
        error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to stream document" },
      });
    }
  }
);

// 4. POST /api/extension/map-form
// Maps external portal form fields, file inputs, and missingDocs using Gemini Structured JSON Output
const mapFormSchema = z.object({
  studentId: z.string().min(1),
  pageUrl: z.string().min(1).max(2048),
  pageTitle: z.string().max(500).optional(),
  programHeading: z.string().max(500).optional(),
  fields: z
    .array(
      z.object({
        uid: z.string().min(1),
        label: z.string().optional(),
        name: z.string().optional(),
        id: z.string().optional(),
        placeholder: z.string().optional(),
        type: z.string().optional(),
        options: z.array(z.string()).optional(),
        required: z.boolean().optional(),
      })
    )
    .default([]),
  fileInputs: z
    .array(
      z.object({
        uid: z.string().min(1),
        label: z.string().optional(),
        name: z.string().optional(),
        id: z.string().optional(),
        accept: z.string().optional(),
        required: z.boolean().optional(),
      })
    )
    .default([]),
});

router.post("/map-form", requireExtensionToken, async (req: Request, res: Response) => {
  try {
    const parsed = mapFormSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message:
            "Invalid map-form request body. Expected { studentId, pageUrl, pageTitle?, programHeading?, fields, fileInputs }.",
          details: parsed.error.errors,
        },
      });
    }

    const profile = await vaultStore.findProfile(parsed.data.studentId);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const result = await mapFormWithGemini({
      pageUrl: parsed.data.pageUrl,
      pageTitle: parsed.data.pageTitle,
      programHeading: parsed.data.programHeading,
      extractedJson: profile.extractedJson,
      documents: profile.documents.map((d) => ({
        id: d.id,
        docType: d.docType,
        fileName: d.fileName,
        mimeType: d.mimeType,
      })),
      fields: parsed.data.fields,
      fileInputs: parsed.data.fileInputs,
    });

    return res.json(result);
  } catch (err: any) {
    console.error("[ExtensionAPI] POST /map-form failed:", err);
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: {
        code: "MAP_FORM_FAILED",
        message: err?.message || "Failed to map form fields with Gemini",
      },
    });
  }
});

// 5. POST /api/extension/draft-sop
// Generates a tailored Motivation Letter / Statement of Purpose draft from student's extractedJson + university/program context
const draftSopSchema = z.object({
  studentId: z.string().min(1),
  universityName: z.string().max(240).optional(),
  programName: z.string().max(240).optional(),
  pageUrl: z.string().max(2048).optional(),
  pageTitle: z.string().max(500).optional(),
  programHeading: z.string().max(500).optional(),
  slotLabel: z.string().max(240).optional(),
  additionalNotes: z.string().max(1000).optional(),
});

router.post("/draft-sop", requireExtensionToken, async (req: Request, res: Response) => {
  try {
    const parsed = draftSopSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid draft-sop request body. studentId is required.",
          details: parsed.error.errors,
        },
      });
    }

    const profile = await vaultStore.findProfile(parsed.data.studentId);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const draft = await draftSopWithGemini({
      extractedJson: profile.extractedJson,
      fullName: profile.fullName,
      universityName: parsed.data.universityName,
      programName: parsed.data.programName,
      pageUrl: parsed.data.pageUrl,
      pageTitle: parsed.data.pageTitle,
      programHeading: parsed.data.programHeading,
      slotLabel: parsed.data.slotLabel,
      additionalNotes: parsed.data.additionalNotes,
    });

    return res.json({
      success: true,
      ...draft,
    });
  } catch (err: any) {
    console.error("[ExtensionAPI] POST /draft-sop failed:", err);
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: {
        code: "DRAFT_SOP_FAILED",
        message: err?.message || "Failed to generate Motivation Letter / SOP draft",
      },
    });
  }
});

export default router;
