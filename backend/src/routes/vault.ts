import { Router, Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { requireAdmin, requireSuperOrAdmin } from "../middleware/admin.js";
import {
  vaultStore,
  MAX_EXTENSION_ZIP_BYTES,
  normalizeDocType,
  normalizeCustomDocSlots,
  normalizeExtractedJson,
  normalizeTranscriptData,
  mergeTranscriptData,
  mergeDocumentOcrRecords,
  applyTranscriptToProfileFields,
  decodeBase64Payload,
  saveVaultFileBuffer,
  readVaultFileBuffer,
  saveExtensionReleaseBuffer,
  deleteExtensionReleaseFromDisk,
  validateReleaseVersion,
  sanitizeContentDispositionName,
  sanitizeDocForClient,
  sanitizeProfileForClient,
  generateStudentPortalPin,
  hashStudentPortalPin,
  verifyStudentPortalPin,
  signStudentPortalToken,
  verifyStudentPortalToken,
  buildStudentPortalPayload,
  VaultProfileRecord,
} from "../lib/vaultStorage.js";
import {
  extractStudentProfileWithGemini,
  extractTranscriptWithGemini,
} from "../lib/geminiVault.js";
import {
  quickReadStudentDocuments,
  ingestOcrDocumentTexts,
  isTranscriptLikeDoc,
  isCvLikeDoc,
  QuickReadMode,
} from "../lib/lightweightCvReader.js";

const createProfileSchema = z.object({
  studentId: z.string().min(1).max(120),
  fullName: z.string().min(1).max(160),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().max(120).optional().or(z.literal("")),
});

const ALL_ACCEPTED_APP_STATUSES = [
  "Draft",
  "Ready to Forward",
  "Forwarded",
  "Under Review",
  "Conditional Offer",
  "Unconditional Offer",
  "Rejected",
  "Visa Applied",
  "in_progress",
  "submitted",
  "offer_received",
] as const;

const updateProfileSchema = z.object({
  fullName: z.string().min(1).max(200).optional(),
  email: z.string().max(200).optional().nullable(),
  phone: z.string().max(120).optional().nullable(),
  status: z.enum(["draft", "verified"]).optional(),
  extractedJson: z.record(z.string(), z.any()).optional(),
  naDocTypes: z.array(z.string().max(64)).max(50).optional(),
  customDocSlots: z
    .array(
      z.object({
        id: z.string().max(64).optional(),
        label: z.string().min(1).max(80),
        description: z.string().max(200).optional(),
        acceptedFormats: z.string().max(80).optional(),
      })
    )
    .max(30)
    .optional(),
  applicationLogs: z.array(z.any()).max(200).optional(),
  visaMilestones: z.tuple([z.boolean(), z.boolean(), z.boolean(), z.boolean()]).optional(),
  timeline: z.array(z.any()).max(200).optional(),
  followUp: z
    .object({
      text: z.string().max(500).default(""),
      scheduledAt: z.string().max(120).default(""),
    })
    .nullable()
    .optional(),
});

const patchDocumentSchema = z.object({
  docType: z.string().min(1).max(60).optional(),
  fileName: z.string().min(1).max(200).optional(),
});

const applicationLogSchema = z.object({
  university: z.string().min(1).max(200),
  program: z.string().max(200).optional().default(""),
  country: z.string().max(80).optional().default(""),
  intake: z.string().max(80).optional().default(""),
  portalType: z.string().max(80).optional().default(""),
  portalUrl: z.string().max(1000).optional().default(""),
  portalUsername: z.string().max(200).optional().default(""),
  portalPassword: z.string().max(300).optional().default(""),
  forwardedDate: z.string().max(60).optional().default(""),
  deadline: z.string().max(80).optional().default(""),
  attachedDocs: z.array(z.string().max(160)).max(30).optional().default([]),
  missingDocs: z.array(z.string().max(160)).max(30).optional().default([]),
  notes: z.string().max(1000).optional().default(""),
  counselorName: z.string().max(120).optional().default(""),
  status: z.enum(ALL_ACCEPTED_APP_STATUSES).optional().default("Forwarded"),
});

const patchApplicationLogSchema = z.object({
  university: z.string().min(1).max(200).optional(),
  program: z.string().max(200).optional(),
  country: z.string().max(80).optional(),
  intake: z.string().max(80).optional(),
  portalType: z.string().max(80).optional(),
  portalUrl: z.string().max(1000).optional(),
  portalUsername: z.string().max(200).optional(),
  portalPassword: z.string().max(300).optional(),
  forwardedDate: z.string().max(60).optional(),
  deadline: z.string().max(80).optional(),
  notes: z.string().max(1000).optional(),
  status: z.enum(ALL_ACCEPTED_APP_STATUSES).optional(),
});

const timelineNoteSchema = z.object({
  tag: z.enum(["General", "Application", "Document", "Visa"]).optional().default("General"),
  text: z.string().min(1).max(1000),
  studentVisible: z.boolean().optional().default(true),
});

const portalPinActionSchema = z.object({
  action: z.enum(["generate", "lock", "unlock"]).optional().default("generate"),
});

const uploadFileItemSchema = z.object({
  docType: z.string().optional().default("OTHER"),
  fileName: z.string().min(1).max(300),
  mimeType: z.string().max(160).optional().default("application/octet-stream"),
  base64Data: z.string().min(1),
});

const uploadFilesSchema = z.object({
  files: z.array(uploadFileItemSchema).min(1).max(50),
  fullName: z.string().max(240).nullable().optional(),
  email: z.string().max(240).nullable().optional(),
  phone: z.string().max(160).nullable().optional(),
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
        readiness: p.readiness,
        naDocTypes: p.naDocTypes || [],
        applicationCount: (p.applicationLogs || []).length,
        portalAccess: p.portalAccess || { hasPin: false, pinUpdatedAt: null, locked: false },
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

    return res.status(201).json({ success: true, data: sanitizeProfileForClient(profile) });
  } catch (err: any) {
    console.error("[AdminVault] Upsert profile failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "CREATE_FAILED", message: err?.message || "Failed to create student vault" },
    });
  }
});

// POST /api/admin/vault/bulk - Bulk create/import student vault profiles from CSV
adminVaultRouter.post("/bulk", async (req: Request, res: Response) => {
  try {
    const bulkSchema = z.object({
      students: z
        .array(
          z.object({
            studentId: z.string().min(1).max(120),
            fullName: z.string().min(1).max(200),
            email: z.string().max(200).optional().or(z.literal("")),
            phone: z.string().max(120).optional().or(z.literal("")),
            extractedJson: z.record(z.string(), z.any()).optional(),
          })
        )
        .min(1)
        .max(200),
    });

    const parsed = bulkSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Provide at least one valid student row to import.",
          details: parsed.error.errors,
        },
      });
    }

    const imported = [];
    for (const s of parsed.data.students) {
      const existing = await vaultStore.findProfile(s.studentId);
      const mergedExtracted = s.extractedJson
        ? normalizeExtractedJson({
            ...(existing?.extractedJson || {}),
            ...s.extractedJson,
            fullName: s.fullName,
            email: s.email || existing?.email || "",
            phone: s.phone || existing?.phone || "",
          })
        : existing?.extractedJson;

      const saved = await vaultStore.upsertProfile({
        studentId: s.studentId,
        fullName: s.fullName,
        email: s.email || null,
        phone: s.phone || null,
        extractedJson: mergedExtracted,
      });
      imported.push(saved);
    }

    return res.status(201).json({
      success: true,
      data: {
        importedCount: imported.length,
        profiles: imported.map((p) => ({
          id: p.id,
          studentId: p.studentId,
          fullName: p.fullName,
          email: p.email,
          phone: p.phone,
          status: p.status,
          docCount: p.documents?.length || 0,
          readiness: p.readiness,
          naDocTypes: p.naDocTypes || [],
          applicationCount: (p.applicationLogs || []).length,
          updatedAt: p.updatedAt,
        })),
      },
    });
  } catch (err: any) {
    console.error("[AdminVault] Bulk student import failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "BULK_IMPORT_FAILED", message: err?.message || "Failed to import students" },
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

    return res.json({ success: true, data: sanitizeProfileForClient(profile) });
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

    const nextStatus = parsed.data.status || existing?.status || "draft";
    let updated = await vaultStore.upsertProfile({
      studentId: existing?.studentId || id,
      fullName,
      email,
      phone,
      extractedJson: extracted,
      naDocTypes: parsed.data.naDocTypes
        ? parsed.data.naDocTypes.map((d) => normalizeDocType(d))
        : undefined,
      customDocSlots:
        parsed.data.customDocSlots !== undefined
          ? normalizeCustomDocSlots(parsed.data.customDocSlots)
          : undefined,
      applicationLogs: parsed.data.applicationLogs,
      visaMilestones: parsed.data.visaMilestones,
      timeline: parsed.data.timeline,
      followUp: parsed.data.followUp,
      status: nextStatus,
    });

    if (existing && parsed.data.status && parsed.data.status !== existing.status) {
      const logged = await vaultStore.addTimelineEntry(updated.studentId, {
        tag: "General",
        text: `Student vault profile marked as ${parsed.data.status === "verified" ? "Verified" : "Draft"}.`,
        author: req.user?.email || "Counselor",
      });
      if (logged) updated = logged;
    }

    return res.json({ success: true, data: sanitizeProfileForClient(updated) });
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
      const firstIssue = parsed.error.errors[0];
      const fieldHint = firstIssue
        ? `${firstIssue.path.join(".") || "payload"}: ${firstIssue.message}`
        : "check file size, format, and student details";
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: `Invalid document upload payload (${fieldHint})`,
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
    const replacedDocTypes = new Set<string>();
    for (const file of parsed.data.files) {
      const { buffer, detectedMime } = decodeBase64Payload(file.base64Data);
      const rawMimeType = (file.mimeType || detectedMime || "application/octet-stream").toLowerCase();
      const { fileUrl, safeFileName, resolvedMimeType } = saveVaultFileBuffer({
        fileName: file.fileName,
        mimeType: rawMimeType,
        buffer,
      });
      const normalizedType = normalizeDocType(file.docType);
      replacedDocTypes.add(normalizedType);

      const doc = await vaultStore.addDocument({
        profileId: profile.id,
        docType: normalizedType,
        fileName: safeFileName,
        mimeType: resolvedMimeType,
        fileUrl,
        uploadedBy: "counselor",
      });
      uploadedDocs.push(sanitizeDocForClient(doc));
    }

    // Automatically remove broken 0-byte legacy records (from pre-DB ephemeral disk) for re-uploaded slots
    if (profile.documents && profile.documents.length > 0 && replacedDocTypes.size > 0) {
      for (const oldDoc of profile.documents) {
        if ((oldDoc.fileSizeBytes || 0) === 0 && replacedDocTypes.has(normalizeDocType(oldDoc.docType))) {
          await vaultStore.deleteDocument(oldDoc.id).catch(() => {});
        }
      }
    }

    if (uploadedDocs.length > 0) {
      const names = uploadedDocs.map((d) => d.fileName).slice(0, 3).join(", ");
      const more = uploadedDocs.length > 3 ? ` (+${uploadedDocs.length - 3} more)` : "";
      await vaultStore.addTimelineEntry(profile.studentId, {
        tag: "Document",
        text: `Uploaded ${uploadedDocs.length} document${uploadedDocs.length > 1 ? "s" : ""}: ${names}${more}.`,
        author: req.user?.email || "Counselor",
      });
    }

    const refreshed = await vaultStore.findProfile(profile.id);
    return res.status(201).json({
      success: true,
      data: {
        uploaded: uploadedDocs,
        profile: refreshed ? sanitizeProfileForClient(refreshed) : null,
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

// PATCH /api/admin/vault/:id/documents/:docId - Rename or re-categorize document in-place
adminVaultRouter.patch("/:id/documents/:docId", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const docId = String(req.params.docId || "").trim();
    const parsed = patchDocumentSchema.safeParse(req.body);
    if (!parsed.success || (!parsed.data.docType && !parsed.data.fileName)) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Provide a valid docType or fileName to update.",
        },
      });
    }

    const updatedDoc = await vaultStore.updateDocument(docId, {
      docType: parsed.data.docType ? normalizeDocType(parsed.data.docType) : undefined,
      fileName: parsed.data.fileName,
    });

    if (!updatedDoc) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Document not found" },
      });
    }

    const profile = await vaultStore.findProfile(id);
    return res.json({
      success: true,
      data: {
        document: sanitizeDocForClient(updatedDoc),
        profile: profile ? sanitizeProfileForClient(profile) : null,
      },
    });
  } catch (err: any) {
    console.error("[AdminVault] Document update failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "UPDATE_FAILED", message: err?.message || "Failed to update document" },
    });
  }
});

// POST /api/admin/vault/:id/applications - Add an application log entry
adminVaultRouter.post("/:id/applications", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const parsed = applicationLogSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Provide at least the target university name.",
          details: parsed.error.errors,
        },
      });
    }

    const updated = await vaultStore.addApplicationLog(id, {
      ...parsed.data,
      counselorName: parsed.data.counselorName || req.user?.email || "Counselor",
    });
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    return res.status(201).json({ success: true, data: sanitizeProfileForClient(updated) });
  } catch (err: any) {
    console.error("[AdminVault] Add application log failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "LOG_FAILED", message: err?.message || "Failed to save application log" },
    });
  }
});

// POST /api/admin/vault/:id/applications/bulk - Bulk import applications from CSV
adminVaultRouter.post("/:id/applications/bulk", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const bulkAppsSchema = z.object({
      applications: z.array(applicationLogSchema).min(1).max(100),
    });
    const parsed = bulkAppsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Provide at least one valid application with a university name.",
          details: parsed.error.errors,
        },
      });
    }

    const updated = await vaultStore.addApplicationLogsBulk(
      id,
      parsed.data.applications,
      req.user?.email || "Counselor"
    );
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    return res.status(201).json({ success: true, data: sanitizeProfileForClient(updated) });
  } catch (err: any) {
    console.error("[AdminVault] Bulk add applications failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "BULK_LOG_FAILED", message: err?.message || "Failed to import applications" },
    });
  }
});

// PATCH /api/admin/vault/:id/applications/bulk - Batch update status or batch delete selected applications
adminVaultRouter.patch("/:id/applications/bulk", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const batchSchema = z.object({
      logIds: z.array(z.string().min(1)).min(1).max(200),
      action: z.enum(["status", "delete", "portal"]),
      status: z.enum(ALL_ACCEPTED_APP_STATUSES).optional(),
      portalUrl: z.string().max(1000).optional(),
      portalType: z.string().max(80).optional(),
      portalUsername: z.string().max(200).optional(),
      portalPassword: z.string().max(300).optional(),
    });
    const parsed = batchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid batch application update request.",
          details: parsed.error.errors,
        },
      });
    }

    const updated = await vaultStore.batchUpdateApplicationLogs(
      id,
      parsed.data,
      req.user?.email || "Counselor"
    );
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    return res.json({ success: true, data: sanitizeProfileForClient(updated) });
  } catch (err: any) {
    console.error("[AdminVault] Batch update applications failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "BATCH_UPDATE_FAILED", message: err?.message || "Failed to update applications" },
    });
  }
});

// PATCH /api/admin/vault/:id/applications/:logId - Update an application log entry (status, deadline, details)
adminVaultRouter.patch("/:id/applications/:logId", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const logId = String(req.params.logId || "").trim();
    const parsed = patchApplicationLogSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid application update payload.",
          details: parsed.error.errors,
        },
      });
    }

    const updated = await vaultStore.updateApplicationLog(
      id,
      logId,
      parsed.data,
      req.user?.email || "Counselor"
    );
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Application entry or student vault not found" },
      });
    }
    return res.json({ success: true, data: sanitizeProfileForClient(updated) });
  } catch (err: any) {
    console.error("[AdminVault] Update application log failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "UPDATE_FAILED", message: err?.message || "Failed to update application log" },
    });
  }
});

// DELETE /api/admin/vault/:id/applications/:logId - Delete an application log entry
adminVaultRouter.delete("/:id/applications/:logId", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const logId = String(req.params.logId || "").trim();
    const updated = await vaultStore.deleteApplicationLog(id, logId);
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    return res.json({ success: true, data: sanitizeProfileForClient(updated) });
  } catch (err: any) {
    console.error("[AdminVault] Delete application log failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "DELETE_FAILED", message: err?.message || "Failed to remove application log" },
    });
  }
});

// POST /api/admin/vault/:id/timeline - Add a counselor note to the case timeline
adminVaultRouter.post("/:id/timeline", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const parsed = timelineNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Please write a note before adding to the timeline.",
          details: parsed.error.errors,
        },
      });
    }

    const updated = await vaultStore.addTimelineEntry(id, {
      tag: parsed.data.tag,
      text: parsed.data.text,
      author: req.user?.email || "Counselor",
      studentVisible: parsed.data.studentVisible,
    });
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    return res.status(201).json({ success: true, data: sanitizeProfileForClient(updated) });
  } catch (err: any) {
    console.error("[AdminVault] Add timeline note failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "TIMELINE_FAILED", message: err?.message || "Failed to add timeline note" },
    });
  }
});

// POST /api/admin/vault/:id/portal-pin - Generate/reset 6-digit student portal PIN or lock/unlock access
adminVaultRouter.post("/:id/portal-pin", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const parsed = portalPinActionSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Invalid portal PIN action." },
      });
    }

    const existing = await vaultStore.findProfile(id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const actor = req.user?.email || "Counselor";
    if (parsed.data.action === "lock" || parsed.data.action === "unlock") {
      const nextLocked = parsed.data.action === "lock";
      const updated = await vaultStore.setStudentPortalAccess(existing.studentId, {
        locked: nextLocked,
        timelineNote: nextLocked
          ? "Paused student portal access (portal locked)."
          : "Re-enabled student portal access (portal unlocked).",
        author: actor,
      });
      if (!updated) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Student vault profile not found" },
        });
      }
      const safe = sanitizeProfileForClient(updated);
      return res.json({
        success: true,
        data: {
          portalAccess: safe.portalAccess,
          profile: safe,
        },
      });
    }

    const rawPin = generateStudentPortalPin();
    const pinHash = hashStudentPortalPin(rawPin);
    const pinUpdatedAt = new Date().toISOString();
    const updated = await vaultStore.setStudentPortalAccess(existing.studentId, {
      pinHash,
      pinUpdatedAt,
      locked: false,
      timelineNote: "Generated a new 6-digit Student Portal access PIN.",
      author: actor,
    });
    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const safe = sanitizeProfileForClient(updated);
    return res.status(201).json({
      success: true,
      data: {
        pin: rawPin,
        portalAccess: safe.portalAccess,
        profile: safe,
      },
    });
  } catch (err: any) {
    console.error("[AdminVault] Portal PIN update failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "PORTAL_PIN_FAILED", message: err?.message || "Failed to update student portal PIN" },
    });
  }
});

// DELETE /api/admin/vault/:id/documents/:docId - Delete a document and return refreshed profile
adminVaultRouter.delete("/:id/documents/:docId", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const docId = String(req.params.docId || "").trim();
    const existingDoc = await vaultStore.findDocument(docId);
    if (!existingDoc) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Document not found" },
      });
    }

    const removed = await vaultStore.deleteDocument(docId);
    if (!removed) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Document not found" },
      });
    }

    const refreshed =
      (await vaultStore.findProfile(removed.profileId)) || (await vaultStore.findProfile(id));
    return res.json({
      success: true,
      data: {
        deletedId: removed.id,
        profile: refreshed ? sanitizeProfileForClient(refreshed) : null,
      },
    });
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

    const rawMode = String(req.body?.mode || "all").toLowerCase();
    const mode =
      rawMode === "cv" || rawMode === "transcript" || rawMode === "cv_and_transcript"
        ? rawMode
        : "all";

    const transcriptDocs = docsWithBuffers.filter((d) => isTranscriptLikeDoc(d));
    const cvDocs = docsWithBuffers.filter((d) => isCvLikeDoc(d));

    const targetDocs =
      mode === "transcript"
        ? transcriptDocs
        : mode === "cv"
        ? cvDocs
        : mode === "cv_and_transcript"
        ? [...cvDocs, ...transcriptDocs]
        : docsWithBuffers;

    if (targetDocs.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: "NO_MATCHING_DOCUMENTS",
          message:
            mode === "transcript"
              ? "Upload an Academic Transcript or Degree/Marksheet first before running Transcript OCR."
              : mode === "cv"
              ? "Upload a CV first before running CV OCR."
              : "Upload a CV or Academic Transcript first.",
        },
      });
    }

    let extractedJson = normalizeExtractedJson(profile.extractedJson || {});
    if (mode !== "transcript") {
      extractedJson = await extractStudentProfileWithGemini(targetDocs, profile.extractedJson);
    }

    let nextTranscript = profile.transcriptData || null;
    let transcriptExtracted = false;
    if ((mode === "all" || mode === "transcript" || mode === "cv_and_transcript") && transcriptDocs.length > 0) {
      const geminiTranscript = await extractTranscriptWithGemini(transcriptDocs, profile.transcriptData);
      if (geminiTranscript) {
        nextTranscript = geminiTranscript;
        transcriptExtracted = true;
        extractedJson = applyTranscriptToProfileFields(extractedJson, nextTranscript, mode === "transcript");
      }
    }

    const updated = await vaultStore.upsertProfile({
      studentId: profile.studentId,
      fullName: extractedJson.fullName || profile.fullName,
      email: extractedJson.email || profile.email,
      phone: extractedJson.phone || profile.phone,
      extractedJson,
      transcriptData: nextTranscript,
      status: "draft",
    });

    return res.json({
      success: true,
      data: {
        profile: sanitizeProfileForClient(updated),
        documentsProcessed: targetDocs.length,
        transcriptExtracted,
        transcriptCoursesCount: nextTranscript?.courses?.length || 0,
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

// POST /api/admin/vault/:id/quick-read - Instant lightweight automatic CV & Transcript reader (with optional Gemini OCR fallback for scanned transcripts)
adminVaultRouter.post("/:id/quick-read", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const overwrite = Boolean(req.body?.overwrite);
    const rawMode = String(req.body?.mode || "cv_and_transcript").toLowerCase();
    const mode: QuickReadMode =
      rawMode === "cv" || rawMode === "transcript" ? rawMode : "cv_and_transcript";
    const useAiForScannedTranscript = req.body?.useAiForScannedTranscript !== false;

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
          message: "Upload a CV or Academic Transcript first to auto-read profile details.",
        },
      });
    }

    const docsWithBuffers = [];
    for (const doc of profile.documents) {
      try {
        const buffer = await readVaultFileBuffer(doc.fileUrl);
        docsWithBuffers.push({
          docId: doc.id,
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

    const result = quickReadStudentDocuments(docsWithBuffers, profile.extractedJson, {
      overwrite,
      mode,
      existingTranscript: profile.transcriptData || null,
    });

    let finalProfile = result.extractedProfile;
    let finalTranscript = result.transcriptData;
    let transcriptExtracted = result.transcriptExtracted;
    let usedGeminiForTranscript = false;
    let documentsProcessed = result.documentsProcessed;

    // If reading transcript and a scanned PDF/photo transcript had no digital text, seamlessly run Gemini OCR when available
    const needsTranscriptOcr =
      (mode === "transcript" || mode === "cv_and_transcript") &&
      useAiForScannedTranscript &&
      Boolean(process.env.GEMINI_API_KEY?.trim()) &&
      (result.skippedScannedTranscripts.length > 0 ||
        (!transcriptExtracted && docsWithBuffers.some((d) => isTranscriptLikeDoc(d))));

    if (needsTranscriptOcr) {
      const ocrTargets =
        result.skippedScannedTranscripts.length > 0
          ? result.skippedScannedTranscripts
          : docsWithBuffers.filter((d) => isTranscriptLikeDoc(d));
      if (ocrTargets.length > 0) {
        try {
          const geminiTranscript = await extractTranscriptWithGemini(ocrTargets, finalTranscript);
          if (geminiTranscript) {
            finalTranscript = mergeTranscriptData(finalTranscript, geminiTranscript, overwrite);
            finalProfile = applyTranscriptToProfileFields(finalProfile, finalTranscript, overwrite);
            transcriptExtracted = true;
            usedGeminiForTranscript = true;
            documentsProcessed += result.skippedScannedTranscripts.length;
          }
        } catch (ocrErr: any) {
          console.warn("[AdminVault] Gemini scanned transcript fallback skipped:", ocrErr?.message);
        }
      }
    }

    const updated = await vaultStore.upsertProfile({
      studentId: profile.studentId,
      fullName: finalProfile.fullName || profile.fullName,
      email: finalProfile.email || profile.email,
      phone: finalProfile.phone || profile.phone,
      extractedJson: finalProfile,
      transcriptData: finalTranscript,
      status: profile.status,
    });

    const remainingSkippedDocs = usedGeminiForTranscript
      ? result.skippedScannedDocs.filter(
          (d) => !result.skippedScannedTranscripts.some((t) => t.fileName === d.fileName)
        )
      : result.skippedScannedDocs;

    return res.json({
      success: true,
      data: {
        profile: sanitizeProfileForClient(updated),
        documentsProcessed,
        fieldsExtracted: result.fieldsExtracted + (usedGeminiForTranscript ? 1 : 0),
        fieldsUpdated: result.fieldsUpdated,
        skippedScannedFiles: remainingSkippedDocs.map((d) => d.fileName),
        skippedScannedDocs: remainingSkippedDocs,
        transcriptExtracted,
        transcriptCoursesCount: finalTranscript?.courses?.length || 0,
        usedGeminiForTranscript,
        mode,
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

// POST /api/admin/vault/:id/ingest-ocr - Parse and save text extracted by the built-in scanned PDF / Image OCR engine
adminVaultRouter.post("/:id/ingest-ocr", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const overwrite = Boolean(req.body?.overwrite);
    const rawMode = String(req.body?.mode || "cv_and_transcript").toLowerCase();
    const mode: QuickReadMode =
      rawMode === "cv" || rawMode === "transcript" ? rawMode : "cv_and_transcript";
    const rawDocs = Array.isArray(req.body?.documents) ? req.body.documents : [];

    const profile = await vaultStore.findProfile(id);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const ocrDocs = rawDocs
      .filter((d: any) => d && typeof d.text === "string" && d.text.trim().length >= 10)
      .slice(0, 25)
      .map((d: any) => ({
        docId: typeof d.docId === "string" ? d.docId.slice(0, 100) : undefined,
        docType: String(d.docType || "OTHER").slice(0, 60),
        slotLabel: typeof d.slotLabel === "string" ? d.slotLabel.slice(0, 120) : undefined,
        fileName: String(d.fileName || "scanned-document").slice(0, 200),
        mimeType: typeof d.mimeType === "string" ? d.mimeType.slice(0, 100) : undefined,
        pagesProcessed:
          typeof d.pagesProcessed === "number" && Number.isFinite(d.pagesProcessed)
            ? d.pagesProcessed
            : undefined,
        avgConfidence:
          typeof d.avgConfidence === "number" && Number.isFinite(d.avgConfidence)
            ? d.avgConfidence
            : undefined,
        engine:
          d.engine === "pdf-text" || d.engine === "gemini" || d.engine === "local-ocr"
            ? (d.engine as "local-ocr" | "pdf-text" | "gemini")
            : ("local-ocr" as const),
        text: String(d.text || "").slice(0, 120_000),
      }));

    if (ocrDocs.length === 0) {
      return res.status(400).json({
        success: false,
        error: {
          code: "EMPTY_OCR_TEXT",
          message: "No readable text was detected by the OCR engine. Check image clarity or try Gemini AI OCR.",
        },
      });
    }

    const scannedNow = new Date().toISOString();
    const mergedOcrRecords = mergeDocumentOcrRecords(
      profile.documentOcrRecords,
      ocrDocs
        .filter((d: any) => Boolean(d.docId))
        .map((d: any) => ({
          docId: String(d.docId),
          docType: d.docType,
          slotLabel: d.slotLabel,
          fileName: d.fileName,
          text: d.text,
          pagesProcessed: d.pagesProcessed,
          avgConfidence: d.avgConfidence,
          engine: d.engine,
          scannedAt: scannedNow,
        }))
    );

    const result = ingestOcrDocumentTexts(ocrDocs, profile.extractedJson, {
      overwrite,
      mode,
      existingTranscript: profile.transcriptData || null,
    });

    const updated = await vaultStore.upsertProfile({
      studentId: profile.studentId,
      fullName: result.extractedProfile.fullName || profile.fullName,
      email: result.extractedProfile.email || profile.email,
      phone: result.extractedProfile.phone || profile.phone,
      extractedJson: result.extractedProfile,
      transcriptData: result.transcriptData,
      documentOcrRecords: mergedOcrRecords,
      status: profile.status,
    });

    return res.json({
      success: true,
      data: {
        profile: sanitizeProfileForClient(updated),
        documentsProcessed: result.documentsProcessed,
        ocrSavedCount: ocrDocs.filter((d: any) => Boolean(d.docId)).length,
        totalOcrDocsSaved: Object.keys(updated.documentOcrRecords || {}).length,
        fieldsExtracted: result.fieldsExtracted,
        fieldsUpdated: result.fieldsUpdated,
        transcriptExtracted: result.transcriptExtracted,
        transcriptCoursesCount: result.transcriptData?.courses?.length || 0,
        mode,
      },
    });
  } catch (err: any) {
    console.error("[AdminVault] Ingest OCR failed:", err);
    return res.status(500).json({
      success: false,
      error: {
        code: "INGEST_OCR_FAILED",
        message: err?.message || "Failed to parse OCR text into student profile",
      },
    });
  }
});

// PUT /api/admin/vault/:id/transcript - Save counselor edits to structured transcript record
adminVaultRouter.put("/:id/transcript", async (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const profile = await vaultStore.findProfile(id);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const rawTranscript = req.body?.transcriptData;
    const syncToProfile = req.body?.syncToProfile !== false;
    const normalizedTranscript =
      rawTranscript === null
        ? null
        : normalizeTranscriptData({
            ...rawTranscript,
            extractedBy: rawTranscript?.extractedBy || "manual",
            extractedAt: new Date().toISOString(),
          });

    const nextExtracted =
      syncToProfile && normalizedTranscript
        ? applyTranscriptToProfileFields(profile.extractedJson, normalizedTranscript, false)
        : profile.extractedJson;

    const updated = await vaultStore.upsertProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: nextExtracted,
      transcriptData: normalizedTranscript,
      status: profile.status,
    });

    return res.json({ success: true, data: sanitizeProfileForClient(updated) });
  } catch (err: any) {
    console.error("[AdminVault] Save transcript failed:", err);
    return res.status(500).json({
      success: false,
      error: {
        code: "SAVE_TRANSCRIPT_FAILED",
        message: err?.message || "Failed to save transcript details",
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
// 3. STUDENT PORTAL DASHBOARD ROUTER (/my-documents)
// Mounted at /api/vault — secured by Student ID/Email + Counselor-Issued PIN
// ==========================================
export const studentVaultRouter = Router();
studentVaultRouter.use((_req: Request, res: Response, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  next();
});

const studentLoginSchema = z.object({
  identifier: z.string().min(2).max(200),
  pin: z.string().min(4).max(32),
});

function serializeStudentDocItem(d: any) {
  const safe = sanitizeDocForClient(d);
  return {
    id: safe.id,
    docType: safe.docType,
    fileName: safe.fileName,
    mimeType: safe.mimeType,
    fileSizeBytes: safe.fileSizeBytes || 0,
    uploadedBy: safe.uploadedBy,
    uploadedAt: safe.uploadedAt,
  };
}

async function resolveAuthenticatedStudent(
  req: Request,
  res: Response
): Promise<VaultProfileRecord | null> {
  const authHeader = String(req.headers.authorization || "");
  if (!authHeader.startsWith("Bearer ")) {
    res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Please sign in with your Student ID/Email and PIN." },
    });
    return null;
  }
  const token = authHeader.slice(7).trim();
  const decoded = verifyStudentPortalToken(token);
  if (!decoded) {
    res.status(401).json({
      success: false,
      error: { code: "SESSION_EXPIRED", message: "Your portal session has expired. Please sign in again." },
    });
    return null;
  }

  const profile = await vaultStore.findProfile(decoded.profileId);
  if (
    !profile ||
    profile.studentId !== decoded.studentId ||
    !profile.portalPinHash ||
    profile.portalPinUpdatedAt !== decoded.pinUpdatedAt
  ) {
    res.status(401).json({
      success: false,
      error: {
        code: "SESSION_INVALIDATED",
        message: "Your access PIN was updated by your counselor. Please sign in with your new PIN.",
      },
    });
    return null;
  }

  if (profile.portalLocked) {
    res.status(403).json({
      success: false,
      error: {
        code: "PORTAL_LOCKED",
        message: "Portal access is currently paused. Please contact your Uni Help counselor.",
      },
    });
    return null;
  }

  return profile;
}

// POST /api/vault/student/login - Authenticate with Student ID or Email + Counselor-Issued PIN
studentVaultRouter.post("/student/login", async (req: Request, res: Response) => {
  try {
    const parsed = studentLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Please enter your Student ID or email address and your 6-digit access PIN.",
        },
      });
    }

    const identifier = parsed.data.identifier.trim();
    const pin = parsed.data.pin.trim();
    const profile = await vaultStore.findProfileByIdentifier(identifier);

    if (
      !profile ||
      !profile.portalPinHash ||
      !verifyStudentPortalPin(pin, profile.portalPinHash)
    ) {
      return res.status(401).json({
        success: false,
        error: {
          code: "INVALID_CREDENTIALS",
          message:
            "Invalid Student ID/Email or access PIN. If you haven't received your PIN yet, ask your counselor on WhatsApp.",
        },
      });
    }

    if (profile.portalLocked) {
      return res.status(403).json({
        success: false,
        error: {
          code: "PORTAL_LOCKED",
          message: "Your portal access is currently paused. Please contact your Uni Help counselor.",
        },
      });
    }

    const pinUpdatedAt = profile.portalPinUpdatedAt || profile.updatedAt;
    const token = signStudentPortalToken({
      profileId: profile.id,
      studentId: profile.studentId,
      pinUpdatedAt,
    });

    return res.json({
      success: true,
      data: {
        token,
        student: buildStudentPortalPayload(profile),
      },
    });
  } catch (err: any) {
    console.error("[StudentPortal] Login failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "LOGIN_FAILED", message: "Unable to sign in right now. Please try again." },
    });
  }
});

// GET /api/vault/student/me - Fetch live student portal dashboard
studentVaultRouter.get("/student/me", async (req: Request, res: Response) => {
  try {
    const profile = await resolveAuthenticatedStudent(req, res);
    if (!profile) return;
    return res.json({
      success: true,
      data: buildStudentPortalPayload(profile),
    });
  } catch (err: any) {
    console.error("[StudentPortal] Fetch dashboard failed:", err);
    return res.status(500).json({
      success: false,
      error: { code: "FETCH_FAILED", message: "Unable to refresh your portal right now." },
    });
  }
});

// POST /api/vault/student/me/documents - Upload documents to authenticated student's vault
studentVaultRouter.post("/student/me/documents", async (req: Request, res: Response) => {
  try {
    const profile = await resolveAuthenticatedStudent(req, res);
    if (!profile) return;

    const parsed = uploadFilesSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.errors[0];
      const hint = firstIssue
        ? `${firstIssue.path.join(".") || "payload"}: ${firstIssue.message}`
        : "at least one valid document file required";
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: `Invalid document upload (${hint}).`,
        },
      });
    }

    const uploaded = [];
    const replacedDocTypes = new Set<string>();
    for (const file of parsed.data.files) {
      const { buffer, detectedMime } = decodeBase64Payload(file.base64Data);
      const rawMimeType = (file.mimeType || detectedMime || "application/octet-stream").toLowerCase();
      const { fileUrl, safeFileName, resolvedMimeType } = saveVaultFileBuffer({
        fileName: file.fileName,
        mimeType: rawMimeType,
        buffer,
      });
      const normalizedType = normalizeDocType(file.docType);
      replacedDocTypes.add(normalizedType);

      const doc = await vaultStore.addDocument({
        profileId: profile.id,
        docType: normalizedType,
        fileName: safeFileName,
        mimeType: resolvedMimeType,
        fileUrl,
        uploadedBy: "student",
      });
      uploaded.push(serializeStudentDocItem(doc));
    }

    // Automatically remove broken 0-byte legacy records for re-uploaded slots
    if (profile.documents && profile.documents.length > 0 && replacedDocTypes.size > 0) {
      for (const oldDoc of profile.documents) {
        if ((oldDoc.fileSizeBytes || 0) === 0 && replacedDocTypes.has(normalizeDocType(oldDoc.docType))) {
          await vaultStore.deleteDocument(oldDoc.id).catch(() => {});
        }
      }
    }

    if (uploaded.length > 0) {
      const names = uploaded.map((d) => d.fileName).slice(0, 3).join(", ");
      const more = uploaded.length > 3 ? ` (+${uploaded.length - 3} more)` : "";
      await vaultStore.addTimelineEntry(profile.studentId, {
        tag: "Document",
        text: `Uploaded ${uploaded.length} document${uploaded.length > 1 ? "s" : ""}: ${names}${more}.`,
        author: profile.fullName || "Student",
        studentVisible: true,
      });
    }

    const refreshed = await vaultStore.findProfile(profile.id);
    return res.status(201).json({
      success: true,
      data: {
        uploaded,
        student: refreshed ? buildStudentPortalPayload(refreshed) : buildStudentPortalPayload(profile),
      },
    });
  } catch (err: any) {
    console.error("[StudentPortal] Document upload failed:", err);
    return res.status(400).json({
      success: false,
      error: { code: "UPLOAD_FAILED", message: err?.message || "Failed to upload document" },
    });
  }
});

// GET /api/vault/student/me/documents/:docId/download - Preview/download student's own vault document
studentVaultRouter.get(
  "/student/me/documents/:docId/download",
  async (req: Request, res: Response) => {
    try {
      const profile = await resolveAuthenticatedStudent(req, res);
      if (!profile) return;

      const docId = String(req.params.docId || "").trim();
      const doc = await vaultStore.findDocument(docId);
      if (!doc || doc.profileId !== profile.id) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Document not found." },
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
      console.error("[StudentPortal] Document download failed:", err);
      return res.status(500).json({
        success: false,
        error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to read document" },
      });
    }
  }
);

// DELETE /api/vault/student/me/documents/:docId - Remove student-uploaded document
studentVaultRouter.delete(
  "/student/me/documents/:docId",
  async (req: Request, res: Response) => {
    try {
      const profile = await resolveAuthenticatedStudent(req, res);
      if (!profile) return;

      const docId = String(req.params.docId || "").trim();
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
            message: "Counselor-uploaded documents can only be removed by your counselor.",
          },
        });
      }

      await vaultStore.deleteDocument(docId);
      const refreshed = await vaultStore.findProfile(profile.id);
      return res.json({
        success: true,
        data: {
          deletedId: docId,
          student: refreshed ? buildStudentPortalPayload(refreshed) : buildStudentPortalPayload(profile),
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: { code: "DELETE_FAILED", message: err?.message || "Failed to delete document" },
      });
    }
  }
);

// Legacy unauthenticated lookup retired in favor of PIN-protected /student/login
studentVaultRouter.post("/student/lookup", (_req: Request, res: Response) => {
  return res.status(410).json({
    success: false,
    error: {
      code: "PIN_REQUIRED",
      message: "Please refresh the page and sign in using your Student ID or Email and counselor-issued 6-digit PIN.",
    },
  });
});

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
