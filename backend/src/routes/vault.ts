import { Router, Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { requireAdmin, requireSuperOrAdmin } from "../middleware/admin.js";
import {
  vaultStore,
  MAX_EXTENSION_ZIP_BYTES,
  normalizeDocType,
  normalizeExtractedJson,
  decodeBase64Payload,
  saveVaultFileBuffer,
  readVaultFileBuffer,
  saveExtensionReleaseBuffer,
  deleteExtensionReleaseFromDisk,
  validateReleaseVersion,
  sanitizeContentDispositionName,
} from "../lib/vaultStorage.js";
import { extractStudentProfileWithGemini } from "../lib/geminiVault.js";
import { quickReadStudentDocuments } from "../lib/lightweightCvReader.js";

const createProfileSchema = z.object({
  studentId: z.string().min(1).max(120),
  fullName: z.string().min(1).max(160),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().max(40).optional().or(z.literal("")),
});

const updateProfileSchema = z.object({
  fullName: z.string().min(1).max(160).optional(),
  email: z.string().max(160).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  status: z.enum(["draft", "verified"]).optional(),
  extractedJson: z.record(z.string(), z.any()).optional(),
});

const uploadFileItemSchema = z.object({
  docType: z.string().default("OTHER"),
  fileName: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(120),
  base64Data: z.string().min(1),
});

const uploadFilesSchema = z.object({
  files: z.array(uploadFileItemSchema).min(1).max(20),
  fullName: z.string().max(160).optional(),
  email: z.string().max(160).optional(),
  phone: z.string().max(40).optional(),
});

const createTokenSchema = z.object({
  label: z.string().min(1).max(120),
  counselorName: z.string().min(1).max(120),
});

// ==========================================
// 1. ADMIN / COUNSELOR VAULT ROUTER
// Mounted at /api/admin/vault
// ==========================================
export const adminVaultRouter = Router();
adminVaultRouter.use((_req: Request, res: Response, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  next();
});
adminVaultRouter.use(requireAuth, requireAdmin);

// GET /api/admin/vault - List all student vault profiles
adminVaultRouter.get("/", async (_req: Request, res: Response) => {
  try {
    const profiles = await vaultStore.listProfiles();
    return res.json({
      success: true,
      data: profiles.map((p) => ({
        id: p.id,
        studentId: p.studentId,
        fullName: p.fullName,
        email: p.email,
        phone: p.phone,
        status: p.status,
        docCount: p.docCount,
        updatedAt: p.updatedAt,
      })),
    });
  } catch (err: any) {
    console.error("[AdminVault] List profiles failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "LIST_FAILED", message: err?.message || "Failed to load student vaults" },
    });
  }
});

// POST /api/admin/vault - Create or upsert a student vault profile
adminVaultRouter.post("/", async (req: Request, res: Response) => {
  try {
    const parsed = createProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Please provide a valid student ID and full name",
          details: parsed.error.errors,
        },
      });
    }

    const profile = await vaultStore.upsertProfile({
      studentId: parsed.data.studentId,
      fullName: parsed.data.fullName,
      email: parsed.data.email || null,
      phone: parsed.data.phone || null,
    });

    return res.status(201).json({ success: true, data: profile });
  } catch (err: any) {
    console.error("[AdminVault] Upsert profile failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "CREATE_FAILED", message: err?.message || "Failed to create student vault" },
    });
  }
});

// GET /api/admin/vault/documents/:docId/download - Counselor document preview/download
adminVaultRouter.get("/documents/:docId/download", async (req: Request, res: Response) => {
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
    res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Cache-Control", "private, no-store");
    return res.send(buffer);
  } catch (err: any) {
    console.error("[AdminVault] Document download failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to read document" },
    });
  }
});

// GET /api/admin/vault/:id - Load single student vault with extractedJson + documents
adminVaultRouter.get("/:id", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    let profile = await vaultStore.findProfile(id);

    if (!profile) {
      // Auto-bootstrap draft profile if counselor navigates directly to /admin/students/[id]/vault
      const fallbackName = String(req.query.name || "").trim() || `Student ${id}`;
      const fallbackEmail = String(req.query.email || "").trim() || null;
      const fallbackPhone = String(req.query.phone || "").trim() || null;
      profile = await vaultStore.upsertProfile({
        studentId: id,
        fullName: fallbackName,
        email: fallbackEmail,
        phone: fallbackPhone,
      });
    }

    return res.json({ success: true, data: profile });
  } catch (err: any) {
    console.error("[AdminVault] Load profile failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "FETCH_FAILED", message: err?.message || "Failed to load student vault" },
    });
  }
});

// PUT /api/admin/vault/:id - Save edited profile fields & mark draft/verified
adminVaultRouter.put("/:id", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid student profile update payload",
          details: parsed.error.errors,
        },
      });
    }

    const existing = await vaultStore.findProfile(id);
    const extracted = parsed.data.extractedJson
      ? normalizeExtractedJson(parsed.data.extractedJson)
      : existing?.extractedJson;

    const fullName =
      parsed.data.fullName?.trim() ||
      extracted?.fullName?.trim() ||
      existing?.fullName ||
      `Student ${id}`;

    const email =
      parsed.data.email !== undefined
        ? parsed.data.email
        : extracted?.email || existing?.email || null;

    const phone =
      parsed.data.phone !== undefined
        ? parsed.data.phone
        : extracted?.phone || existing?.phone || null;

    const updated = await vaultStore.upsertProfile({
      studentId: existing?.studentId || id,
      fullName,
      email,
      phone,
      extractedJson: extracted,
      status: parsed.data.status || existing?.status || "draft",
    });

    return res.json({ success: true, data: updated });
  } catch (err: any) {
    console.error("[AdminVault] Update profile failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "UPDATE_FAILED", message: err?.message || "Failed to save vault profile" },
    });
  }
});

// POST /api/admin/vault/:id/documents - Counselor multi-file upload tagged with docType
adminVaultRouter.post("/:id/documents", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const parsed = uploadFilesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid document upload payload",
          details: parsed.error.errors,
        },
      });
    }

    let profile = await vaultStore.findProfile(id);
    if (!profile) {
      profile = await vaultStore.upsertProfile({
        studentId: id,
        fullName: parsed.data.fullName || `Student ${id}`,
        email: parsed.data.email || null,
        phone: parsed.data.phone || null,
      });
    }

    const uploadedDocs = [];
    for (const file of parsed.data.files) {
      const { buffer, detectedMime } = decodeBase64Payload(file.base64Data);
      const mimeType = (file.mimeType || detectedMime || "application/octet-stream").toLowerCase();
      const { fileUrl, safeFileName } = saveVaultFileBuffer({
        fileName: file.fileName,
        mimeType,
        buffer,
      });

      const doc = await vaultStore.addDocument({
        profileId: profile.id,
        docType: normalizeDocType(file.docType),
        fileName: safeFileName,
        mimeType,
        fileUrl,
        uploadedBy: "counselor",
      });
      uploadedDocs.push(doc);
    }

    const refreshed = await vaultStore.findProfile(profile.id);
    return res.status(201).json({
      success: true,
      data: {
        uploaded: uploadedDocs,
        profile: refreshed,
      },
    });
  } catch (err: any) {
    console.error("[AdminVault] Document upload failed:", err);
    return res.status(400).json({
      success: false,
      error: { code: "UPLOAD_FAILED", message: err?.message || "Failed to upload document(s)" },
    });
  }
});

// DELETE /api/admin/vault/:id/documents/:docId - Delete a document
adminVaultRouter.delete("/:id/documents/:docId", async (req: Request, res: Response) => {
  try {
    const docId = String(req.params.docId || "").trim();
    const removed = await vaultStore.deleteDocument(docId);
    if (!removed) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Document not found" },
      });
    }
    return res.json({ success: true, data: { deletedId: removed.id } });
  } catch (err: any) {
    console.error("[AdminVault] Document delete failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "DELETE_FAILED", message: err?.message || "Failed to delete document" },
    });
  }
});

// POST /api/admin/vault/:id/extract - Extract structured AI Profile with Gemini
adminVaultRouter.post("/:id/extract", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const profile = await vaultStore.findProfile(id);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    if (!profile.documents || profile.documents.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: "NO_DOCUMENTS",
          message: "Upload at least one student document (Passport, Transcript, IELTS, CV) before extracting.",
        },
      });
    }

    const docsWithBuffers = [];
    for (const doc of profile.documents) {
      try {
        const buffer = await readVaultFileBuffer(doc.fileUrl);
        docsWithBuffers.push({
          docType: doc.docType,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          buffer,
        });
      } catch (readErr: any) {
        console.warn(`[AdminVault] Skipping unreadable file ${doc.fileName}:`, readErr?.message);
      }
    }

    if (docsWithBuffers.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: "UNREADABLE_DOCUMENTS",
          message: "None of the stored documents could be read from storage for extraction.",
        },
      });
    }

    const extractedJson = await extractStudentProfileWithGemini(
      docsWithBuffers,
      profile.extractedJson
    );

    const updated = await vaultStore.upsertProfile({
      studentId: profile.studentId,
      fullName: extractedJson.fullName || profile.fullName,
      email: extractedJson.email || profile.email,
      phone: extractedJson.phone || profile.phone,
      extractedJson,
      status: "draft",
    });

    return res.json({
      success: true,
      data: {
        profile: updated,
        documentsProcessed: docsWithBuffers.length,
      },
    });
  } catch (err: any) {
    console.error("[AdminVault] Gemini extraction failed:", err);
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: {
        code: "GEMINI_EXTRACT_FAILED",
        message: err?.message || "Failed to extract student profile with Gemini",
      },
    });
  }
});

// POST /api/admin/vault/:id/quick-read - Instant lightweight automatic CV & document reader (no external API needed)
adminVaultRouter.post("/:id/quick-read", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const overwrite = Boolean(req.body?.overwrite);
    const profile = await vaultStore.findProfile(id);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    if (!profile.documents || profile.documents.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: "NO_DOCUMENTS",
          message: "Upload a CV or PDF/DOCX document first to auto-read profile details.",
        },
      });
    }

    const docsWithBuffers = [];
    for (const doc of profile.documents) {
      try {
        const buffer = await readVaultFileBuffer(doc.fileUrl);
        docsWithBuffers.push({
          docType: doc.docType,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          buffer,
        });
      } catch (readErr: any) {
        console.warn(`[AdminVault] Quick-read skipping unreadable file ${doc.fileName}:`, readErr?.message);
      }
    }

    if (docsWithBuffers.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: "UNREADABLE_DOCUMENTS",
          message: "None of the stored documents could be read from storage.",
        },
      });
    }

    const result = quickReadStudentDocuments(docsWithBuffers, profile.extractedJson, { overwrite });

    const updated = await vaultStore.upsertProfile({
      studentId: profile.studentId,
      fullName: result.extractedProfile.fullName || profile.fullName,
      email: result.extractedProfile.email || profile.email,
      phone: result.extractedProfile.phone || profile.phone,
      extractedJson: result.extractedProfile,
      status: profile.status,
    });

    return res.json({
      success: true,
      data: {
        profile: updated,
        documentsProcessed: result.documentsProcessed,
        fieldsExtracted: result.fieldsExtracted,
        fieldsUpdated: result.fieldsUpdated,
        skippedScannedFiles: result.skippedScannedFiles,
      },
    });
  } catch (err: any) {
    console.error("[AdminVault] Quick-read failed:", err);
    return res.status(500).json({
      success: false,
      error: {
        code: "QUICK_READ_FAILED",
        message: err?.message || "Failed to auto-read student documents",
      },
    });
  }
});

// ==========================================
// 2. EXTENSION API TOKEN MANAGEMENT ROUTER
// Mounted at /api/admin/extension-tokens
// ==========================================
export const extensionTokensRouter = Router();
extensionTokensRouter.use((_req: Request, res: Response, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  next();
});
extensionTokensRouter.use(requireAuth, requireAdmin);

extensionTokensRouter.get("/", async (_req: Request, res: Response) => {
  try {
    const tokens = await vaultStore.listExtensionTokens();
    return res.json({ success: true, data: tokens });
  } catch (err: any) {
    console.error("[ExtensionTokens] List failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "LIST_FAILED", message: err?.message || "Failed to list extension tokens" },
    });
  }
});

extensionTokensRouter.post("/", async (req: Request, res: Response) => {
  try {
    const parsed = createTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Provide both counselor name and token label",
          details: parsed.error.errors,
        },
      });
    }

    const result = await vaultStore.createExtensionToken({
      label: parsed.data.label,
      counselorName: parsed.data.counselorName,
    });

    return res.status(201).json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    console.error("[ExtensionTokens] Create failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "CREATE_FAILED", message: err?.message || "Failed to generate token" },
    });
  }
});

extensionTokensRouter.post("/:id/revoke", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || "").trim();
    const ok = await vaultStore.revokeExtensionToken(id);
    if (!ok) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Extension token not found" },
      });
    }
    return res.json({ success: true, data: { id, isActive: false } });
  } catch (err: any) {
    console.error("[ExtensionTokens] Revoke failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "REVOKE_FAILED", message: err?.message || "Failed to revoke token" },
    });
  }
});

extensionTokensRouter.delete("/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || "").trim();
    const ok = await vaultStore.revokeExtensionToken(id);
    if (!ok) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Extension token not found" },
      });
    }
    return res.json({ success: true, data: { id, isActive: false } });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: { code: "REVOKE_FAILED", message: err?.message || "Failed to revoke token" },
    });
  }
});

// ==========================================
// 3. STUDENT SELF-SERVICE PORTAL ROUTER (/my-documents)
// Mounted at /api/vault — reuses exact same StudentVaultDoc table
// ==========================================
export const studentVaultRouter = Router();

const studentLookupSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(160),
  phone: z.string().max(40).optional(),
  studentId: z.string().max(120).optional(),
});

studentVaultRouter.post("/student/lookup", async (req: Request, res: Response) => {
  try {
    const parsed = studentLookupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Please provide your full name and valid email address.",
        },
      });
    }

    const emailLower = parsed.data.email.toLowerCase().trim();
    let profile = await vaultStore.findProfileByEmail(emailLower);
    if (!profile && parsed.data.studentId?.trim()) {
      const byId = await vaultStore.findProfile(parsed.data.studentId.trim());
      if (byId && (!byId.email || byId.email.toLowerCase().trim() === emailLower)) {
        profile = byId;
      }
    }

    if (!profile) {
      const generatedStudentId =
        parsed.data.studentId?.trim() ||
        `STU-${emailLower.split("@")[0].replace(/[^a-z0-9]/gi, "").slice(0, 12).toUpperCase()}-${Date.now().toString().slice(-4)}`;
      profile = await vaultStore.upsertProfile({
        studentId: generatedStudentId,
        fullName: parsed.data.fullName.trim(),
        email: emailLower,
        phone: parsed.data.phone?.trim() || null,
      });
    }

    return res.json({
      success: true,
      data: {
        id: profile.id,
        studentId: profile.studentId,
        fullName: profile.fullName,
        email: profile.email,
        status: profile.status,
        updatedAt: profile.updatedAt,
        documents: profile.documents.map((d) => ({
          id: d.id,
          docType: d.docType,
          fileName: d.fileName,
          mimeType: d.mimeType,
          uploadedBy: d.uploadedBy,
          uploadedAt: d.uploadedAt,
        })),
      },
    });
  } catch (err: any) {
    console.error("[StudentVault] Lookup failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "LOOKUP_FAILED", message: err?.message || "Unable to open student vault" },
    });
  }
});

studentVaultRouter.post("/student/:studentId/documents", async (req: Request, res: Response) => {
  try {
    const studentId = decodeURIComponent(String(req.params.studentId || "")).trim();
    const email = String(req.body?.email || "").toLowerCase().trim();
    const parsed = uploadFilesSchema.safeParse(req.body);
    if (!parsed.success || !email) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Provide valid email and at least one document file.",
        },
      });
    }

    const profile = await vaultStore.findProfile(studentId);
    if (!profile || (profile.email && profile.email.toLowerCase().trim() !== email)) {
      return res.status(403).json({
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Email does not match this student document vault.",
        },
      });
    }

    const uploaded = [];
    for (const file of parsed.data.files) {
      const { buffer, detectedMime } = decodeBase64Payload(file.base64Data);
      const mimeType = (file.mimeType || detectedMime || "application/octet-stream").toLowerCase();
      const { fileUrl, safeFileName } = saveVaultFileBuffer({
        fileName: file.fileName,
        mimeType,
        buffer,
      });

      const doc = await vaultStore.addDocument({
        profileId: profile.id,
        docType: normalizeDocType(file.docType),
        fileName: safeFileName,
        mimeType,
        fileUrl,
        uploadedBy: "student",
      });
      uploaded.push({
        id: doc.id,
        docType: doc.docType,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        uploadedBy: doc.uploadedBy,
        uploadedAt: doc.uploadedAt,
      });
    }

    return res.status(201).json({ success: true, data: { uploaded } });
  } catch (err: any) {
    console.error("[StudentVault] Student upload failed:", err);
    return res.status(400).json({
      success: false,
      error: { code: "UPLOAD_FAILED", message: err?.message || "Failed to upload document" },
    });
  }
});

studentVaultRouter.delete(
  "/student/:studentId/documents/:docId",
  async (req: Request, res: Response) => {
    try {
      const studentId = decodeURIComponent(String(req.params.studentId || "")).trim();
      const docId = String(req.params.docId || "").trim();
      const email = String(req.query.email || req.body?.email || "").toLowerCase().trim();

      const profile = await vaultStore.findProfile(studentId);
      if (!profile || !email || (profile.email || "").toLowerCase().trim() !== email) {
        return res.status(403).json({
          success: false,
          error: { code: "FORBIDDEN", message: "Not authorized to modify this vault." },
        });
      }

      const doc = await vaultStore.findDocument(docId);
      if (!doc || doc.profileId !== profile.id) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Document not found." },
        });
      }

      if (doc.uploadedBy !== "student") {
        return res.status(403).json({
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "Counselor-uploaded documents can only be removed by a counselor.",
          },
        });
      }

      await vaultStore.deleteDocument(docId);
      return res.json({ success: true, data: { deletedId: docId } });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: { code: "DELETE_FAILED", message: err?.message || "Failed to delete document" },
      });
    }
  }
);

// ==========================================
// 4. EXTENSION RELEASES ADMIN ROUTER
// Mounted at /api/admin/extension/releases
// ==========================================
const releaseUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_EXTENSION_ZIP_BYTES,
    files: 1,
  },
});

export const extensionReleasesAdminRouter = Router();
extensionReleasesAdminRouter.use((_req: Request, res: Response, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  next();
});

// GET /api/admin/extension/releases (Admin/Counselor auth required)
extensionReleasesAdminRouter.get("/", requireAuth, async (_req: Request, res: Response) => {
  try {
    const releases = await vaultStore.listExtensionReleases();
    return res.json({
      success: true,
      data: releases.map((r) => ({
        id: r.id,
        version: r.version,
        fileName: r.fileName,
        fileSizeBytes: r.fileSizeBytes,
        changelog: r.changelog,
        isLatest: r.isLatest,
        uploadedBy: r.uploadedBy,
        createdAt: r.createdAt,
        downloadUrl: `/api/extension/releases/${r.id}/download`,
      })),
    });
  } catch (err: any) {
    console.error("[ExtensionReleases] List failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "LIST_FAILED", message: err?.message || "Failed to load extension releases" },
    });
  }
});

// POST /api/admin/extension/releases (Admin auth required, multipart/form-data .zip up to 25MB)
extensionReleasesAdminRouter.post(
  "/",
  requireAuth,
  requireSuperOrAdmin,
  (req: Request, res: Response, next) => {
    releaseUpload.single("file")(req, res, (err: any) => {
      if (err) {
        const msg =
          err?.code === "LIMIT_FILE_SIZE"
            ? "Extension .zip file exceeds maximum allowed size of 25 MB."
            : err?.message || "Failed to parse uploaded .zip file.";
        return res.status(400).json({
          success: false,
          error: { code: "UPLOAD_ERROR", message: msg },
        });
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
    let savedFileUrl = "";
    try {
      const uploadedFile = req.file;
      if (!uploadedFile) {
        return res.status(400).json({
          success: false,
          error: { code: "MISSING_FILE", message: "Please attach a Chrome extension .zip file." },
        });
      }

      const rawVersion = String(req.body?.version || "").trim();
      const changelog = String(req.body?.changelog || "").trim().slice(0, 4000);
      const cleanVersion = validateReleaseVersion(rawVersion);

      const saved = saveExtensionReleaseBuffer({
        version: cleanVersion,
        originalFileName: uploadedFile.originalname,
        buffer: uploadedFile.buffer,
      });
      savedFileUrl = saved.fileUrl;

      const created = await vaultStore.publishExtensionRelease({
        version: cleanVersion,
        fileName: saved.safeFileName,
        fileUrl: saved.fileUrl,
        fileSizeBytes: saved.fileSizeBytes,
        changelog: changelog || null,
        uploadedBy: req.user?.email || "Administrator",
      });

      return res.status(201).json({
        success: true,
        data: {
          id: created.id,
          version: created.version,
          fileName: created.fileName,
          fileSizeBytes: created.fileSizeBytes,
          changelog: created.changelog,
          isLatest: created.isLatest,
          uploadedBy: created.uploadedBy,
          createdAt: created.createdAt,
          downloadUrl: `/api/extension/releases/${created.id}/download`,
        },
      });
    } catch (err: any) {
      if (savedFileUrl) {
        deleteExtensionReleaseFromDisk(savedFileUrl);
      }
      console.error("[ExtensionReleases] Publish failed:", err);
      const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 400;
      return res.status(status).json({
        success: false,
        error: {
          code: err?.code || "PUBLISH_FAILED",
          message: err?.message || "Failed to publish extension release",
        },
      });
    }
  }
);

// PATCH / POST /api/admin/extension/releases/:id/set-latest (Admin auth required, rollback/promote)
const handleSetLatestRelease = async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || "").trim();
    const updated = await vaultStore.setLatestExtensionRelease(id);
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Extension release not found" },
      });
    }
    return res.json({
      success: true,
      data: {
        id: updated.id,
        version: updated.version,
        fileName: updated.fileName,
        fileSizeBytes: updated.fileSizeBytes,
        changelog: updated.changelog,
        isLatest: updated.isLatest,
        uploadedBy: updated.uploadedBy,
        createdAt: updated.createdAt,
        downloadUrl: `/api/extension/releases/${updated.id}/download`,
      },
    });
  } catch (err: any) {
    console.error("[ExtensionReleases] Set latest failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "UPDATE_FAILED", message: err?.message || "Failed to update latest release" },
    });
  }
};

extensionReleasesAdminRouter.patch("/:id/set-latest", requireAuth, requireSuperOrAdmin, handleSetLatestRelease);
extensionReleasesAdminRouter.post("/:id/set-latest", requireAuth, requireSuperOrAdmin, handleSetLatestRelease);

// DELETE /api/admin/extension/releases/:id (Admin auth required)
extensionReleasesAdminRouter.delete(
  "/:id",
  requireAuth,
  requireSuperOrAdmin,
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").trim();
      const deleted = await vaultStore.deleteExtensionRelease(id);
      if (!deleted) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Extension release not found" },
        });
      }
      return res.json({ success: true, data: { deletedId: deleted.id } });
    } catch (err: any) {
      console.error("[ExtensionReleases] Delete failed:", err);
      return res.status(500).json({
        success: false,
        error: { code: "DELETE_FAILED", message: err?.message || "Failed to delete release" },
      });
    }
  }
);
