import express, { Request, Response, NextFunction } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { z } from "zod";
import {
  VaultProfileRecord,
  VaultDocRecord,
  CustomDocSlot,
  ApplicationLogEntry,
  CaseTimelineEntry,
  FollowUpReminder,
  VisaMilestones,
  ExtractedTranscriptData,
  DocumentOcrRecord,
  ExtensionTokenRecord,
  ExtensionReleaseRecord,
  MAX_EXTENSION_ZIP_BYTES,
  normalizeDocType,
  normalizeCustomDocSlots,
  normalizeExtractedJson,
  normalizeApplicationStatus,
  normalizeApplicationLogEntry,
  normalizePortalUrl,
  normalizeTimelineTag,
  normalizeTimelineEntry,
  normalizeVisaMilestones,
  normalizeFollowUp,
  normalizeTranscriptData,
  mergeTranscriptData,
  applyTranscriptToProfileFields,
  normalizeDocumentOcrRecords,
  mergeDocumentOcrRecords,
  sanitizeFileName,
  computeCoreReadiness,
  getVaultFileSizeBytes,
  decodeBase64Payload,
  saveVaultFileBuffer,
  readVaultFileBuffer,
  deleteVaultFileFromDisk,
  saveExtensionReleaseBuffer,
  readExtensionReleaseBuffer,
  deleteExtensionReleaseFromDisk,
  validateReleaseVersion,
  sanitizeContentDispositionName,
  sanitizeDocForClient,
  sanitizeApplicationLogForCounselor,
  sanitizeProfileForClient,
  generateStudentPortalPin,
  hashStudentPortalPin,
  verifyStudentPortalPin,
  signStudentPortalToken,
  verifyStudentPortalToken,
  buildStudentPortalPayload,
  generateExtensionToken,
  hashExtensionToken,
  verifyTokenHashSafe,
  readFallbackVaultDb,
  writeFallbackVaultDb,
} from "./backend/src/lib/vaultTypes.js";
import {
  extractStudentProfileWithGemini,
  extractTranscriptWithGemini,
  mapFormWithGemini,
  draftSopWithGemini,
  answerPortalQuestionWithGemini,
} from "./backend/src/lib/geminiVault.js";
import {
  quickReadStudentDocuments,
  ingestOcrDocumentTexts,
  isTranscriptLikeDoc,
  isCvLikeDoc,
  QuickReadMode,
} from "./backend/src/lib/lightweightCvReader.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable("x-powered-by");
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, "data");
const STORIES_FILE = path.join(DATA_DIR, "stories.json");
const SUBMISSIONS_FILE = path.join(DATA_DIR, "submissions.json");
const CREDENTIALS_FILE = path.join(DATA_DIR, "credentials.json");

// Ephemeral in-memory signing secret if JWT_SECRET is not set in environment
const SESSION_SECRET =
  process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString("hex");

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), "utf-8");
      return fallback;
    }
    const data = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(data) as T;
  } catch (err) {
    console.warn(`[Storage] Error reading ${filePath}, using fallback:`, err);
    return fallback;
  }
}

function writeJsonFile<T>(filePath: string, data: T): void {
  try {
    const tempFile = `${filePath}.tmp.${Date.now()}`;
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tempFile, filePath);
  } catch (err) {
    console.error(`[Storage] Error writing ${filePath}:`, err);
    try {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
    } catch (_fallbackErr) {}
  }
}

function signSessionToken(payload: { id: string; email: string; role: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 7 * 86400 })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(`${header}.${body}`)
    .digest("base64url");
  return `${header}.${body}.${sig}`;
}

function verifySessionToken(token: string): { id: string; email: string; role: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = crypto
      .createHmac("sha256", SESSION_SECRET)
      .update(`${header}.${body}`)
      .digest("base64url");
    const a = Buffer.from(sig, "utf-8");
    const b = Buffer.from(expected, "utf-8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf-8"));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

// Local Express Admin Auth Middleware
function requireAdminSession(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Administrator authorization token required" },
    });
  }
  const token = authHeader.slice(7).trim();
  const decoded = verifySessionToken(token);
  if (!decoded) {
    return res.status(401).json({
      success: false,
      error: { code: "INVALID_TOKEN", message: "Invalid or expired administrator session token" },
    });
  }
  (req as any).adminSession = decoded;
  next();
}

function requireStrictAdminRole(req: Request, res: Response, next: NextFunction) {
  const session = (req as any).adminSession;
  const role = String(session?.role || "").toUpperCase();
  if (role === "SUPER_ADMIN" || role === "ADMIN" || role === "SUPER ADMIN") {
    return next();
  }
  return res.status(403).json({
    success: false,
    error: { code: "FORBIDDEN", message: "Administrator role required to publish or manage extension releases." },
  });
}

function requireExtensionOrSessionBearer(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Missing Authorization: Bearer <token> header" },
    });
  }
  const rawToken = authHeader.slice(7).trim();
  const providedHash = hashExtensionToken(rawToken);
  const db = readFallbackVaultDb();
  const match = db.tokens.find((t) => t.isActive && verifyTokenHashSafe(providedHash, t.tokenHash));
  if (match) {
    match.lastUsedAt = new Date().toISOString();
    writeFallbackVaultDb(db);
    return next();
  }
  const decoded = verifySessionToken(rawToken);
  if (decoded) {
    (req as any).adminSession = decoded;
    return next();
  }
  return res.status(401).json({
    success: false,
    error: { code: "INVALID_TOKEN", message: "Invalid or revoked authorization token" },
  });
}

// Chrome Extension CORS Middleware (never wildcard * on authenticated extension routes)
function isAllowedExtensionOrigin(origin: string): boolean {
  const lower = origin.toLowerCase().trim();
  if (lower.startsWith("chrome-extension://")) {
    return /^chrome-extension:\/\/[a-z0-9_-]+$/i.test(lower);
  }
  return (
    lower === "https://unihelpconsultants.com" ||
    lower === "https://www.unihelpconsultants.com" ||
    lower.startsWith("http://localhost:") ||
    lower.startsWith("http://127.0.0.1:") ||
    lower.endsWith(".run.app")
  );
}

function extensionCors(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && isAllowedExtensionOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept");
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Content-Disposition, Content-Type, Content-Length"
    );
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  if (req.method === "OPTIONS") {
    if (origin && !isAllowedExtensionOrigin(origin)) {
      return res.status(403).json({
        success: false,
        error: { code: "CORS_FORBIDDEN", message: "Origin not permitted for Extension API" },
      });
    }
    return res.sendStatus(204);
  }
  next();
}

function requireExtensionBearer(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Missing Authorization: Bearer <token> header" },
    });
  }
  const rawToken = authHeader.slice(7).trim();
  const providedHash = hashExtensionToken(rawToken);
  const db = readFallbackVaultDb();
  const match = db.tokens.find((t) => t.isActive && verifyTokenHashSafe(providedHash, t.tokenHash));
  if (!match) {
    return res.status(401).json({
      success: false,
      error: { code: "INVALID_EXTENSION_TOKEN", message: "Invalid or revoked extension token" },
    });
  }
  match.lastUsedAt = new Date().toISOString();
  writeFallbackVaultDb(db);
  (req as any).extensionToken = {
    id: match.id,
    label: match.label,
    counselorName: match.counselorName,
  };
  next();
}

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Standard non-extension CORS (scoped to known app origins)
app.use((req, res, next) => {
  if (req.path.startsWith("/api/extension")) return next();
  const origin = req.headers.origin;
  if (origin && isAllowedExtensionOrigin(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Vary", "Origin");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, Accept");
  }
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

// ==========================================
// LOCAL VAULT HELPER FUNCTIONS
// ==========================================
function enrichLocalProfile(profile: VaultProfileRecord): VaultProfileRecord {
  const docs = (profile.documents || []).map((d) =>
    sanitizeDocForClient({
      ...d,
      fileSizeBytes:
        typeof d.fileSizeBytes === "number" && d.fileSizeBytes > 0
          ? d.fileSizeBytes
          : getVaultFileSizeBytes(d.fileUrl),
    })
  );
  const naDocTypes = Array.isArray(profile.naDocTypes)
    ? profile.naDocTypes.map((d) => normalizeDocType(d))
    : [];
  const customDocSlots = normalizeCustomDocSlots(profile.customDocSlots);
  const applicationLogs = Array.isArray(profile.applicationLogs)
    ? profile.applicationLogs.map((l) => normalizeApplicationLogEntry(l))
    : [];
  const visaMilestones = normalizeVisaMilestones(profile.visaMilestones);
  const timeline = Array.isArray(profile.timeline)
    ? profile.timeline
        .map((t) => normalizeTimelineEntry(t))
        .filter((t): t is CaseTimelineEntry => Boolean(t))
    : [];
  const followUp = normalizeFollowUp(profile.followUp);
  const transcriptData = normalizeTranscriptData(profile.transcriptData);
  const documentOcrRecords = normalizeDocumentOcrRecords(profile.documentOcrRecords);

  return sanitizeProfileForClient({
    ...profile,
    documents: docs,
    naDocTypes,
    customDocSlots,
    applicationLogs,
    visaMilestones,
    timeline,
    followUp,
    transcriptData,
    documentOcrRecords,
    readiness: computeCoreReadiness(docs, naDocTypes, customDocSlots),
    portalAccess: {
      hasPin: Boolean(profile.portalPinHash),
      pinUpdatedAt: profile.portalPinUpdatedAt || null,
      locked: Boolean(profile.portalLocked),
    },
  });
}

function upsertLocalProfile(params: {
  studentId: string;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  extractedJson?: any;
  naDocTypes?: string[];
  customDocSlots?: CustomDocSlot[];
  applicationLogs?: ApplicationLogEntry[];
  visaMilestones?: VisaMilestones;
  timeline?: CaseTimelineEntry[];
  followUp?: FollowUpReminder | null;
  transcriptData?: ExtractedTranscriptData | null;
  documentOcrRecords?: Record<string, DocumentOcrRecord>;
  status?: "draft" | "verified";
}): VaultProfileRecord {
  const db = readFallbackVaultDb();
  const now = new Date().toISOString();
  const cleanId = params.studentId.trim();
  const idx = db.profiles.findIndex((p) => p.id === cleanId || p.studentId === cleanId);

  if (idx !== -1) {
    const cur = db.profiles[idx];
    const updated: VaultProfileRecord = {
      ...cur,
      fullName: params.fullName?.trim() || cur.fullName,
      email: params.email !== undefined ? params.email : cur.email,
      phone: params.phone !== undefined ? params.phone : cur.phone,
      extractedJson: normalizeExtractedJson(
        { ...cur.extractedJson, ...(params.extractedJson || {}) },
        {
          fullName: params.fullName || cur.fullName,
          email: params.email ?? cur.email,
          phone: params.phone ?? cur.phone,
        }
      ),
      naDocTypes:
        params.naDocTypes !== undefined
          ? params.naDocTypes.map((d) => normalizeDocType(d))
          : cur.naDocTypes || [],
      customDocSlots:
        params.customDocSlots !== undefined
          ? normalizeCustomDocSlots(params.customDocSlots)
          : normalizeCustomDocSlots(cur.customDocSlots),
      applicationLogs:
        params.applicationLogs !== undefined
          ? params.applicationLogs.map((l) => normalizeApplicationLogEntry(l))
          : (cur.applicationLogs || []).map((l) => normalizeApplicationLogEntry(l)),
      visaMilestones:
        params.visaMilestones !== undefined
          ? normalizeVisaMilestones(params.visaMilestones)
          : normalizeVisaMilestones(cur.visaMilestones),
      timeline:
        params.timeline !== undefined
          ? params.timeline
              .map((t) => normalizeTimelineEntry(t))
              .filter((t): t is CaseTimelineEntry => Boolean(t))
          : cur.timeline || [],
      followUp:
        params.followUp !== undefined
          ? normalizeFollowUp(params.followUp)
          : normalizeFollowUp(cur.followUp),
      transcriptData:
        params.transcriptData !== undefined
          ? normalizeTranscriptData(params.transcriptData)
          : normalizeTranscriptData(cur.transcriptData),
      documentOcrRecords:
        params.documentOcrRecords !== undefined
          ? normalizeDocumentOcrRecords(params.documentOcrRecords)
          : normalizeDocumentOcrRecords(cur.documentOcrRecords),
      status: params.status || cur.status,
      updatedAt: now,
    };
    db.profiles[idx] = updated;
    writeFallbackVaultDb(db);
    return enrichLocalProfile(updated);
  }

  const created: VaultProfileRecord = {
    id: `vp_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
    studentId: cleanId,
    fullName: params.fullName?.trim() || `Student ${cleanId}`,
    email: params.email ?? null,
    phone: params.phone ?? null,
    extractedJson: normalizeExtractedJson(params.extractedJson || {}, {
      fullName: params.fullName,
      email: params.email,
      phone: params.phone,
    }),
    naDocTypes: (params.naDocTypes || []).map((d) => normalizeDocType(d)),
    customDocSlots: normalizeCustomDocSlots(params.customDocSlots),
    applicationLogs: (params.applicationLogs || []).map((l) => normalizeApplicationLogEntry(l)),
    visaMilestones: normalizeVisaMilestones(params.visaMilestones),
    timeline: (params.timeline || [])
      .map((t) => normalizeTimelineEntry(t))
      .filter((t): t is CaseTimelineEntry => Boolean(t)),
    followUp: normalizeFollowUp(params.followUp),
    transcriptData: normalizeTranscriptData(params.transcriptData),
    documentOcrRecords: normalizeDocumentOcrRecords(params.documentOcrRecords),
    status: params.status === "verified" ? "verified" : "draft",
    updatedAt: now,
    documents: [],
  };
  db.profiles.unshift(created);
  writeFallbackVaultDb(db);
  return enrichLocalProfile(created);
}

function getPublicBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_API_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const proto =
    (req.headers["x-forwarded-proto"] as string)?.split(",")[0]?.trim() ||
    req.protocol ||
    "https";
  const host = (req.headers["x-forwarded-host"] as string) || req.get("host") || "localhost:3000";
  return `${proto}://${host}`;
}

// ==========================================
// API: HEALTH CHECK
// ==========================================
app.get("/api/health", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const payload = {
    status: "ok",
    database: "connected",
    service: "Uni Help Full-Stack API",
    port: PORT,
    timestamp: new Date().toISOString(),
  };
  res.json({
    success: true,
    ...payload,
    data: payload,
  });
});

// ==========================================
// API: STORIES
// ==========================================
app.get("/api/stories", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const stories = readJsonFile<any[]>(STORIES_FILE, []);
  res.json({ success: true, data: stories });
});

app.post("/api/stories", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const stories = readJsonFile<any[]>(STORIES_FILE, []);
  const targetId = req.body?.id || `story-${Date.now()}`;
  const item = {
    ...req.body,
    id: targetId,
    createdAt: req.body?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const existingIdx = stories.findIndex((s) => s.id === targetId || (item.legacyId && s.legacyId === item.legacyId));
  if (existingIdx !== -1) {
    stories[existingIdx] = item;
  } else {
    stories.unshift(item);
  }
  writeJsonFile(STORIES_FILE, stories);
  res.status(201).json({ success: true, data: item });
});

app.put("/api/stories/:id", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const { id } = req.params;
  const stories = readJsonFile<any[]>(STORIES_FILE, []);
  const idx = stories.findIndex((s) => s.id === id || s.legacyId === id);
  if (idx === -1) {
    return res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Success story not found" },
    });
  }
  const updated = {
    ...stories[idx],
    ...req.body,
    id: stories[idx].id,
    updatedAt: new Date().toISOString(),
  };
  stories[idx] = updated;
  writeJsonFile(STORIES_FILE, stories);
  res.json({ success: true, data: updated });
});

app.delete("/api/stories/:id", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const { id } = req.params;
  const stories = readJsonFile<any[]>(STORIES_FILE, []);
  const exists = stories.some((s) => s.id === id || s.legacyId === id);
  if (!exists) {
    return res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Success story not found" },
    });
  }
  const filtered = stories.filter((s) => s.id !== id && s.legacyId !== id);
  writeJsonFile(STORIES_FILE, filtered);
  res.json({ success: true, data: { message: "Success story deleted successfully" } });
});

app.post("/api/stories/sync", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const incoming = Array.isArray(req.body?.stories) ? req.body.stories : [];
  writeJsonFile(STORIES_FILE, incoming);
  res.json({ success: true, data: { count: incoming.length, items: incoming } });
});

// ==========================================
// API: SUBMISSIONS / INQUIRIES
// ==========================================
app.get("/api/submissions", requireAdminSession, (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const submissions = readJsonFile<any[]>(SUBMISSIONS_FILE, []);
  res.json({
    success: true,
    data: {
      items: submissions,
      pagination: { total: submissions.length, page: 1, limit: 100, totalPages: 1 },
    },
  });
});

app.post("/api/submissions", (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const submissions = readJsonFile<any[]>(SUBMISSIONS_FILE, []);
  const newSub = {
    id: `sub-${Date.now()}`,
    ...req.body,
    status: req.body?.status || "NEW",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  submissions.unshift(newSub);
  writeJsonFile(SUBMISSIONS_FILE, submissions);
  res.status(201).json({ success: true, data: newSub });
});

app.patch("/api/submissions/:id", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const { id } = req.params;
  const submissions = readJsonFile<any[]>(SUBMISSIONS_FILE, []);
  const index = submissions.findIndex((s) => s.id === id);
  if (index === -1) {
    return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Submission not found" } });
  }
  submissions[index] = { ...submissions[index], ...req.body, updatedAt: new Date().toISOString() };
  writeJsonFile(SUBMISSIONS_FILE, submissions);
  res.json({ success: true, data: submissions[index] });
});

app.delete("/api/submissions/:id", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const { id } = req.params;
  const submissions = readJsonFile<any[]>(SUBMISSIONS_FILE, []);
  writeJsonFile(
    SUBMISSIONS_FILE,
    submissions.filter((s) => s.id !== id)
  );
  res.json({ success: true, data: { message: "Submission deleted" } });
});

// ==========================================
// API: AUTH / ADMIN CREDENTIALS
// ==========================================
const VALID_STAFF_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "ADMISSIONS_COACH",
  "VISA_SPECIALIST",
  "OPERATIONS_LEAD",
  "COUNSELOR",
] as const;

function normalizeStaffRole(input: unknown): string {
  const raw = String(input ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if ((VALID_STAFF_ROLES as readonly string[]).includes(raw)) return raw;
  if (raw.includes("SUPER")) return "SUPER_ADMIN";
  if (raw === "ADMIN" || raw.includes("ADMINISTRATOR")) return "ADMIN";
  if (raw.includes("VISA")) return "VISA_SPECIALIST";
  if (raw.includes("OPERATION") || raw.includes("BRANCH") || raw.includes("DIRECTOR")) {
    return "OPERATIONS_LEAD";
  }
  if (raw.includes("COACH") || raw.includes("ADMISSION")) return "ADMISSIONS_COACH";
  if (raw.includes("ADVISOR") || raw.includes("COUNSELOR")) return "COUNSELOR";
  return "ADMIN";
}

function hashPreviewPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPreviewPassword(password: string, storedHash?: string): boolean {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function readAdminRecords(): any[] {
  const defaultCreds = [
    {
      id: "admin-super",
      email: "admin@unihelp.com",
      name: "Master Administrator",
      role: "SUPER_ADMIN",
      isActive: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "admin-founder",
      email: "shaka.ahmadd@gmail.com",
      name: "Founder Admin",
      role: "SUPER_ADMIN",
      isActive: true,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  const stored = readJsonFile<any[]>(CREDENTIALS_FILE, defaultCreds);
  return stored.map((c, idx) => ({
    ...c,
    id: c.id || `admin-${idx}-${String(c.email || "").replace(/[^a-z0-9]/gi, "")}`,
    role: normalizeStaffRole(c.role),
    isActive: c.isActive !== undefined ? Boolean(c.isActive) : true,
  }));
}

app.get("/api/auth/me", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const token = (req.headers.authorization || "").slice(7).trim();
  const decoded = verifySessionToken(token);
  const user = {
    id: decoded?.id || "admin-super",
    email: decoded?.email || "admin@unihelpconsultants.com",
    role: decoded?.role || "SUPER_ADMIN",
    name: "Admin Team",
  };
  res.json({
    success: true,
    data: {
      user,
      ...user,
    },
  });
});

app.post("/api/auth/logout", requireAdminSession, (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.json({ success: true, data: { message: "Logged out" } });
});

app.post("/api/auth/login", (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const email = String(req.body?.email || "").toLowerCase().trim();
  const password = String(req.body?.password || "");
  if (!email || !password || password.length < 6) {
    return res.status(400).json({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Valid email and password (min 6 characters) are required" },
    });
  }

  // 1. Check provisioned staff records first
  const creds = readAdminRecords();
  const matchedStaff = creds.find((c) => String(c.email || "").toLowerCase() === email);
  if (matchedStaff && matchedStaff.passwordHash) {
    if (!matchedStaff.isActive || !verifyPreviewPassword(password, matchedStaff.passwordHash)) {
      return res.status(401).json({
        success: false,
        error: { code: "INVALID_CREDENTIALS", message: "Invalid administrator email or password" },
      });
    }
    const user = {
      id: matchedStaff.id,
      email: matchedStaff.email,
      role: matchedStaff.role,
      name: matchedStaff.name || matchedStaff.email.split("@")[0],
    };
    const token = signSessionToken(user);
    return res.json({ success: true, data: { token, user } });
  }

  // 2. Check configured env admin credentials
  const configuredEmail = process.env.ADMIN_EMAIL?.toLowerCase().trim();
  const configuredPass = process.env.ADMIN_INITIAL_PASSWORD;
  if (configuredEmail && configuredPass) {
    const emailMatch = email === configuredEmail;
    const passBuf = Buffer.from(password, "utf-8");
    const expectedBuf = Buffer.from(configuredPass, "utf-8");
    const passMatch =
      passBuf.length === expectedBuf.length && crypto.timingSafeEqual(passBuf, expectedBuf);
    if (!emailMatch || !passMatch) {
      return res.status(401).json({
        success: false,
        error: { code: "INVALID_CREDENTIALS", message: "Invalid administrator email or password" },
      });
    }
  }

  const user = {
    id: matchedStaff?.id || "admin-super",
    email,
    role: matchedStaff?.role || "SUPER_ADMIN",
    name: matchedStaff?.name || "Admin Team",
  };
  const token = signSessionToken(user);
  res.json({ success: true, data: { token, user } });
});

app.get("/api/admin/credentials", requireAdminSession, (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const safeList = readAdminRecords().map(({ passwordHash: _h, ...rest }) => rest);
  res.json({ success: true, data: safeList });
});

app.post("/api/admin/credentials", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const email = String(req.body?.email || "").toLowerCase().trim();
  const password = String(req.body?.password || "");
  const name = String(req.body?.name || "").trim();
  const role = normalizeStaffRole(req.body?.role);

  if (!email || !email.includes("@")) {
    return res.status(400).json({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Valid email required" },
    });
  }
  if (password.length < 6) {
    return res.status(400).json({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Password must be at least 6 characters" },
    });
  }

  const creds = readAdminRecords();
  if (creds.some((c) => String(c.email || "").toLowerCase() === email)) {
    return res.status(409).json({
      success: false,
      error: { code: "ALREADY_EXISTS", message: "An account with this email already exists" },
    });
  }

  const item = {
    id: `adm_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
    email,
    name: name || email.split("@")[0],
    role,
    isActive: true,
    passwordHash: hashPreviewPassword(password),
    createdAt: new Date().toISOString(),
  };
  creds.push(item);
  writeJsonFile(CREDENTIALS_FILE, creds);
  const { passwordHash: _h, ...safeItem } = item;
  res.status(201).json({ success: true, data: safeItem });
});

app.patch("/api/admin/credentials/:id", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const identifier = decodeURIComponent(String(req.params.id || "")).trim();
  const creds = readAdminRecords();
  const idx = creds.findIndex(
    (c) => c.id === identifier || String(c.email || "").toLowerCase() === identifier.toLowerCase()
  );
  if (idx === -1) {
    return res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Staff account not found" },
    });
  }

  const { password, role, name, isActive } = req.body || {};
  if (password !== undefined) {
    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Password must be at least 6 characters" },
      });
    }
    creds[idx].passwordHash = hashPreviewPassword(password);
  }
  if (role !== undefined) {
    creds[idx].role = normalizeStaffRole(role);
  }
  if (name !== undefined) {
    creds[idx].name = String(name).trim();
  }
  if (isActive !== undefined) {
    creds[idx].isActive = Boolean(isActive);
  }
  creds[idx].updatedAt = new Date().toISOString();
  writeJsonFile(CREDENTIALS_FILE, creds);
  const { passwordHash: _h, ...safeItem } = creds[idx];
  res.json({ success: true, data: safeItem });
});

app.delete("/api/admin/credentials/:id", requireAdminSession, (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const identifier = decodeURIComponent(String(req.params.id || "")).trim();
  const creds = readAdminRecords();
  const target = creds.find(
    (c) => c.id === identifier || String(c.email || "").toLowerCase() === identifier.toLowerCase()
  );
  if (!target) {
    return res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Staff account not found" },
    });
  }
  if (String(target.email || "").toLowerCase() === "admin@unihelp.com") {
    return res.status(400).json({
      success: false,
      error: { code: "PROTECTED_ACCOUNT", message: "The default master administrator account cannot be deleted" },
    });
  }
  const filtered = creds.filter((c) => c.id !== target.id);
  writeJsonFile(CREDENTIALS_FILE, filtered);
  res.json({ success: true, data: { message: "Staff account deleted successfully", deletedId: target.id } });
});

// ==========================================
// API: ADMIN COUNSELOR STUDENT VAULT
// ==========================================
app.get("/api/admin/vault", requireAdminSession, (_req: Request, res: Response) => {
  const db = readFallbackVaultDb();
  const sorted = [...db.profiles]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .map((raw) => {
      const p = enrichLocalProfile(raw);
      return {
        id: p.id,
        studentId: p.studentId,
        fullName: p.fullName,
        email: p.email,
        phone: p.phone,
        status: p.status,
        docCount: p.documents.length,
        readiness: p.readiness,
        naDocTypes: p.naDocTypes || [],
        applicationCount: (p.applicationLogs || []).length,
        portalAccess: p.portalAccess || { hasPin: false, pinUpdatedAt: null, locked: false },
        updatedAt: p.updatedAt,
      };
    });
  res.json({ success: true, data: sorted });
});

app.post("/api/admin/vault", requireAdminSession, (req: Request, res: Response) => {
  const schema = z.object({
    studentId: z.string().min(1).max(120),
    fullName: z.string().min(1).max(160),
    email: z.string().email().optional().or(z.literal("")),
    phone: z.string().max(40).optional().or(z.literal("")),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Provide a valid student ID and full name" },
    });
  }
  const profile = upsertLocalProfile({
    studentId: parsed.data.studentId,
    fullName: parsed.data.fullName,
    email: parsed.data.email || null,
    phone: parsed.data.phone || null,
  });
  res.status(201).json({ success: true, data: profile });
});

app.post("/api/admin/vault/bulk", requireAdminSession, (req: Request, res: Response) => {
  const students = Array.isArray(req.body?.students) ? req.body.students : [];
  if (students.length === 0) {
    return res.status(400).json({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Provide at least one student row to import." },
    });
  }
  const imported = [];
  for (const s of students.slice(0, 200)) {
    const fullName = String(s?.fullName || "").trim();
    const studentId = String(s?.studentId || "").trim();
    if (!fullName || !studentId) continue;
    const saved = upsertLocalProfile({
      studentId,
      fullName,
      email: s?.email ? String(s.email).trim() : null,
      phone: s?.phone ? String(s.phone).trim() : null,
      extractedJson: s?.extractedJson
        ? normalizeExtractedJson({
            ...s.extractedJson,
            fullName,
            email: String(s?.email || "").trim(),
            phone: String(s?.phone || "").trim(),
          })
        : undefined,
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
        docCount: p.documents.length,
        readiness: p.readiness,
        naDocTypes: p.naDocTypes || [],
        applicationCount: (p.applicationLogs || []).length,
        updatedAt: p.updatedAt,
      })),
    },
  });
});

app.get(
  "/api/admin/vault/documents/:docId/download",
  requireAdminSession,
  async (req: Request, res: Response) => {
    try {
      const docId = String(req.params.docId || "").trim();
      const db = readFallbackVaultDb();
      let found: VaultDocRecord | undefined;
      for (const p of db.profiles) {
        found = p.documents.find((d) => d.id === docId);
        if (found) break;
      }
      if (!found) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Document not found" },
        });
      }
      const buffer = await readVaultFileBuffer(found.fileUrl);
      const safeName = sanitizeContentDispositionName(found.fileName);
      res.setHeader("Content-Type", found.mimeType || "application/octet-stream");
      res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
      res.setHeader("Content-Length", String(buffer.length));
      res.setHeader("Cache-Control", "private, no-store");
      return res.send(buffer);
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to read document" },
      });
    }
  }
);

app.get("/api/admin/vault/:id", requireAdminSession, (req: Request, res: Response) => {
  const id = decodeURIComponent(String(req.params.id || "")).trim();
  const db = readFallbackVaultDb();
  let profile = db.profiles.find((p) => p.id === id || p.studentId === id);
  if (!profile) {
    profile = upsertLocalProfile({
      studentId: id,
      fullName: String(req.query.name || "").trim() || `Student ${id}`,
      email: String(req.query.email || "").trim() || null,
      phone: String(req.query.phone || "").trim() || null,
    });
  }
  res.json({ success: true, data: enrichLocalProfile(profile) });
});

app.put("/api/admin/vault/:id", requireAdminSession, (req: Request, res: Response) => {
  const id = decodeURIComponent(String(req.params.id || "")).trim();
  const body = req.body || {};
  const existing = readFallbackVaultDb().profiles.find((p) => p.id === id || p.studentId === id);
  const extracted = body.extractedJson ? normalizeExtractedJson(body.extractedJson) : undefined;
  const nextStatus =
    body.status === "verified" ? "verified" : body.status === "draft" ? "draft" : undefined;

  let nextTimeline: CaseTimelineEntry[] | undefined = Array.isArray(body.timeline)
    ? body.timeline
    : undefined;
  if (existing && nextStatus && nextStatus !== existing.status && nextTimeline === undefined) {
    const statusNote: CaseTimelineEntry = {
      id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      tag: "General",
      text: `Student vault profile marked as ${nextStatus === "verified" ? "Verified" : "Draft"}.`,
      createdAt: new Date().toISOString(),
      author: (req as any).adminSession?.email || "Counselor",
    };
    nextTimeline = [statusNote, ...(existing.timeline || [])].slice(0, 200);
  }

  const updated = upsertLocalProfile({
    studentId: existing?.studentId || id,
    fullName: body.fullName || extracted?.fullName || existing?.fullName || `Student ${id}`,
    email: body.email !== undefined ? body.email : extracted?.email,
    phone: body.phone !== undefined ? body.phone : extracted?.phone,
    extractedJson: extracted,
    naDocTypes: Array.isArray(body.naDocTypes)
      ? body.naDocTypes.map((d: any) => normalizeDocType(String(d)))
      : undefined,
    customDocSlots: Array.isArray(body.customDocSlots)
      ? normalizeCustomDocSlots(body.customDocSlots)
      : undefined,
    applicationLogs: Array.isArray(body.applicationLogs) ? body.applicationLogs : undefined,
    visaMilestones: Array.isArray(body.visaMilestones)
      ? normalizeVisaMilestones(body.visaMilestones)
      : undefined,
    timeline: nextTimeline,
    followUp: body.followUp !== undefined ? normalizeFollowUp(body.followUp) : undefined,
    status: nextStatus,
  });
  res.json({ success: true, data: updated });
});

app.post("/api/admin/vault/:id/documents", requireAdminSession, (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    if (files.length === 0) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "No files provided" },
      });
    }

    let profile = readFallbackVaultDb().profiles.find((p) => p.id === id || p.studentId === id);
    if (!profile) {
      profile = upsertLocalProfile({
        studentId: id,
        fullName: req.body?.fullName || `Student ${id}`,
        email: req.body?.email || null,
        phone: req.body?.phone || null,
      });
    }

    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === profile!.id)!;
    const uploaded: VaultDocRecord[] = [];
    const replacedDocTypes = new Set<string>();
    const now = new Date().toISOString();

    for (const file of files) {
      const { buffer, detectedMime } = decodeBase64Payload(file.base64Data);
      const rawMimeType = (file.mimeType || detectedMime || "application/octet-stream").toLowerCase();
      const { fileUrl, safeFileName, resolvedMimeType } = saveVaultFileBuffer({
        fileName: file.fileName,
        mimeType: rawMimeType,
        buffer,
      });
      const normalizedType = normalizeDocType(file.docType);
      replacedDocTypes.add(normalizedType);
      const doc: VaultDocRecord = {
        id: `vd_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
        profileId: target.id,
        docType: normalizedType,
        fileName: safeFileName,
        mimeType: resolvedMimeType,
        fileUrl,
        fileSizeBytes: buffer.length,
        uploadedBy: "counselor",
        uploadedAt: now,
      };
      target.documents.unshift(doc);
      uploaded.push(sanitizeDocForClient(doc));
    }

    // Automatically clean up broken 0-byte legacy records for re-uploaded slots
    if (replacedDocTypes.size > 0) {
      target.documents = target.documents.filter((d) => {
        const size =
          typeof d.fileSizeBytes === "number" && d.fileSizeBytes > 0
            ? d.fileSizeBytes
            : getVaultFileSizeBytes(d.fileUrl);
        if (size === 0 && replacedDocTypes.has(normalizeDocType(d.docType))) {
          deleteVaultFileFromDisk(d.fileUrl);
          return false;
        }
        return true;
      });
    }

    if (uploaded.length > 0) {
      const names = uploaded.map((d) => d.fileName).slice(0, 3).join(", ");
      const more = uploaded.length > 3 ? ` (+${uploaded.length - 3} more)` : "";
      const tlItem: CaseTimelineEntry = {
        id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        tag: "Document",
        text: `Uploaded ${uploaded.length} document${uploaded.length > 1 ? "s" : ""}: ${names}${more}.`,
        createdAt: now,
        author: (req as any).adminSession?.email || "Counselor",
      };
      target.timeline = [tlItem, ...(target.timeline || [])].slice(0, 200);
    }

    target.updatedAt = now;
    writeFallbackVaultDb(db);
    return res.status(201).json({
      success: true,
      data: { uploaded, profile: enrichLocalProfile(target) },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: { code: "UPLOAD_FAILED", message: err?.message || "Failed to upload documents" },
    });
  }
});

app.patch(
  "/api/admin/vault/:id/documents/:docId",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const docId = String(req.params.docId || "").trim();
    const nextDocType = req.body?.docType ? normalizeDocType(String(req.body.docType)) : undefined;
    const nextFileName =
      typeof req.body?.fileName === "string" && req.body.fileName.trim()
        ? sanitizeFileName(req.body.fileName)
        : undefined;
    if (!nextDocType && !nextFileName) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Provide docType or fileName to update." },
      });
    }
    const db = readFallbackVaultDb();
    let updatedDoc: VaultDocRecord | null = null;
    for (const p of db.profiles) {
      const doc = p.documents.find((d) => d.id === docId);
      if (doc) {
        if (nextDocType) doc.docType = nextDocType;
        if (nextFileName) doc.fileName = nextFileName;
        p.updatedAt = new Date().toISOString();
        updatedDoc = doc;
        break;
      }
    }
    if (!updatedDoc) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Document not found" },
      });
    }
    writeFallbackVaultDb(db);
    const refreshed = db.profiles.find((p) => p.id === id || p.studentId === id);
    return res.json({
      success: true,
      data: {
        document: sanitizeDocForClient(updatedDoc),
        profile: refreshed ? enrichLocalProfile(refreshed) : null,
      },
    });
  }
);

app.post(
  "/api/admin/vault/:id/applications",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const university = String(req.body?.university || "").trim();
    if (!university) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Provide a target university name." },
      });
    }
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const now = new Date().toISOString();
    const counselor =
      String(req.body?.counselorName || "").trim() ||
      (req as any).adminSession?.email ||
      "Counselor";
    const logItem = normalizeApplicationLogEntry({
      ...req.body,
      id: `app_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      university,
      appliedAt: now,
      forwardedDate: req.body?.forwardedDate || now.slice(0, 10),
      counselorName: counselor,
      status: normalizeApplicationStatus(req.body?.status || "Forwarded"),
    });
    const tlItem: CaseTimelineEntry = {
      id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      tag: "Application",
      text: `Logged application: ${logItem.university}${logItem.program ? ` — ${logItem.program}` : ""} (${logItem.status}).`,
      createdAt: now,
      author: counselor,
    };
    target.applicationLogs = [logItem, ...(target.applicationLogs || [])].slice(0, 200);
    target.timeline = [tlItem, ...(target.timeline || [])].slice(0, 200);
    target.updatedAt = now;
    writeFallbackVaultDb(db);
    return res.status(201).json({ success: true, data: enrichLocalProfile(target) });
  }
);

app.post(
  "/api/admin/vault/:id/applications/bulk",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const incoming = Array.isArray(req.body?.applications) ? req.body.applications : [];
    if (incoming.length === 0) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Provide at least one application row." },
      });
    }
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const now = new Date().toISOString();
    const counselor = (req as any).adminSession?.email || "Counselor";
    const newItems = incoming
      .filter((item: any) => String(item?.university || "").trim().length > 0)
      .slice(0, 100)
      .map((item: any) =>
        normalizeApplicationLogEntry({
          ...item,
          id: `app_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          university: String(item.university).trim(),
          appliedAt: now,
          forwardedDate: item.forwardedDate || now.slice(0, 10),
          counselorName: item.counselorName || counselor,
          status: normalizeApplicationStatus(item.status || "Forwarded"),
        })
      );

    if (newItems.length > 0) {
      const tlItem: CaseTimelineEntry = {
        id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        tag: "Application",
        text: `Bulk imported ${newItems.length} application${newItems.length > 1 ? "s" : ""} via CSV (${newItems
          .slice(0, 3)
          .map((i: any) => i.university)
          .join(", ")}${newItems.length > 3 ? ` +${newItems.length - 3} more` : ""}).`,
        createdAt: now,
        author: counselor,
      };
      target.applicationLogs = [...newItems, ...(target.applicationLogs || [])].slice(0, 200);
      target.timeline = [tlItem, ...(target.timeline || [])].slice(0, 200);
      target.updatedAt = now;
      writeFallbackVaultDb(db);
    }
    return res.status(201).json({ success: true, data: enrichLocalProfile(target) });
  }
);

app.patch(
  "/api/admin/vault/:id/applications/bulk",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const logIds = Array.isArray(req.body?.logIds) ? req.body.logIds.map(String) : [];
    const rawAction = String(req.body?.action || "status");
    const action =
      rawAction === "delete" ? "delete" : rawAction === "portal" ? "portal" : "status";
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const idSet = new Set(logIds);
    const logs = (target.applicationLogs || []).map((l) => normalizeApplicationLogEntry(l));
    const now = new Date().toISOString();
    const counselor = (req as any).adminSession?.email || "Counselor";
    let tlText = "";
    let tlStudentVisible = true;

    if (action === "delete") {
      const removed = logs.filter((l) => idSet.has(l.id)).length;
      target.applicationLogs = logs.filter((l) => !idSet.has(l.id));
      if (removed > 0) tlText = `Removed ${removed} application${removed > 1 ? "s" : ""} in bulk.`;
    } else if (action === "portal") {
      const cleanPortalUrl =
        req.body?.portalUrl !== undefined ? normalizePortalUrl(String(req.body.portalUrl)) : undefined;
      const cleanPortalType =
        typeof req.body?.portalType === "string" && req.body.portalType.trim()
          ? req.body.portalType.trim().slice(0, 80)
          : undefined;
      const cleanPortalUsername =
        req.body?.portalUsername !== undefined
          ? String(req.body.portalUsername).trim().slice(0, 200)
          : undefined;
      const hasPasswordUpdate = req.body?.portalPassword !== undefined;
      let changed = 0;
      target.applicationLogs = logs.map((l) => {
        if (!idSet.has(l.id)) return l;
        changed++;
        return normalizeApplicationLogEntry({
          ...l,
          ...(cleanPortalUrl !== undefined ? { portalUrl: cleanPortalUrl } : {}),
          ...(cleanPortalType ? { portalType: cleanPortalType } : {}),
          ...(cleanPortalUsername !== undefined ? { portalUsername: cleanPortalUsername } : {}),
          ...(hasPasswordUpdate ? { portalPassword: String(req.body.portalPassword) } : {}),
        });
      });
      if (changed > 0) {
        tlStudentVisible = false;
        const credNote =
          hasPasswordUpdate || cleanPortalUsername !== undefined ? " & login details" : "";
        tlText = `Saved application portal${cleanPortalType ? ` (${cleanPortalType})` : ""} link${credNote} for ${changed} selected program${changed > 1 ? "s" : ""}.`;
      }
    } else if (req.body?.status) {
      const nextStatus = normalizeApplicationStatus(req.body.status);
      let changed = 0;
      target.applicationLogs = logs.map((l) => {
        if (!idSet.has(l.id)) return l;
        changed++;
        return normalizeApplicationLogEntry({ ...l, status: nextStatus });
      });
      if (changed > 0) {
        tlText = `Bulk updated ${changed} application${changed > 1 ? "s" : ""} → ${nextStatus}.`;
      }
    }

    if (tlText) {
      target.timeline = [
        {
          id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          tag: "Application",
          text: tlText,
          createdAt: now,
          author: counselor,
          studentVisible: tlStudentVisible,
        },
        ...(target.timeline || []),
      ].slice(0, 200);
    }

    target.updatedAt = now;
    writeFallbackVaultDb(db);
    return res.json({ success: true, data: enrichLocalProfile(target) });
  }
);

app.patch(
  "/api/admin/vault/:id/applications/:logId",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const logId = String(req.params.logId || "").trim();
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const logs = (target.applicationLogs || []).map((l) => normalizeApplicationLogEntry(l));
    const idx = logs.findIndex((l) => l.id === logId);
    if (idx === -1) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Application entry not found" },
      });
    }
    const current = logs[idx];
    const nextStatus =
      req.body?.status !== undefined
        ? normalizeApplicationStatus(req.body.status)
        : current.status;
    const body = req.body || {};
    const patchFields: Record<string, any> = {};
    for (const key of [
      "university",
      "program",
      "country",
      "intake",
      "portalType",
      "portalUrl",
      "portalUsername",
      "portalPassword",
      "forwardedDate",
      "deadline",
      "notes",
    ]) {
      if (body[key] !== undefined) patchFields[key] = body[key];
    }
    const updated = normalizeApplicationLogEntry({
      ...current,
      ...patchFields,
      id: current.id,
      appliedAt: current.appliedAt,
      status: nextStatus,
    });
    logs[idx] = updated;
    target.applicationLogs = logs;

    const now = new Date().toISOString();
    if (req.body?.status !== undefined && nextStatus !== current.status) {
      const tlItem: CaseTimelineEntry = {
        id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        tag: "Application",
        text: `Status updated for ${updated.university}${updated.program ? ` (${updated.program})` : ""} → ${nextStatus}.`,
        createdAt: now,
        author: (req as any).adminSession?.email || "Counselor",
      };
      target.timeline = [tlItem, ...(target.timeline || [])].slice(0, 200);
    }

    target.updatedAt = now;
    writeFallbackVaultDb(db);
    return res.json({ success: true, data: enrichLocalProfile(target) });
  }
);

app.delete(
  "/api/admin/vault/:id/applications/:logId",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const logId = String(req.params.logId || "").trim();
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    target.applicationLogs = (target.applicationLogs || []).filter((l) => l.id !== logId);
    target.updatedAt = new Date().toISOString();
    writeFallbackVaultDb(db);
    return res.json({ success: true, data: enrichLocalProfile(target) });
  }
);

app.post(
  "/api/admin/vault/:id/timeline",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const text = String(req.body?.text || "").trim().slice(0, 1000);
    if (!text) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Please write a note before adding." },
      });
    }
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const now = new Date().toISOString();
    const tlItem: CaseTimelineEntry = {
      id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      tag: normalizeTimelineTag(req.body?.tag),
      text,
      createdAt: now,
      author: (req as any).adminSession?.email || "Counselor",
      studentVisible: req.body?.studentVisible === false ? false : true,
    };
    target.timeline = [tlItem, ...(target.timeline || [])].slice(0, 200);
    target.updatedAt = now;
    writeFallbackVaultDb(db);
    return res.status(201).json({ success: true, data: enrichLocalProfile(target) });
  }
);

app.post(
  "/api/admin/vault/:id/portal-pin",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const action = String(req.body?.action || "generate").toLowerCase();
    if (!["generate", "lock", "unlock"].includes(action)) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Invalid portal PIN action." },
      });
    }

    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }

    const now = new Date().toISOString();
    const actor = (req as any).adminSession?.email || "Counselor";

    if (action === "lock" || action === "unlock") {
      const nextLocked = action === "lock";
      target.portalLocked = nextLocked;
      target.timeline = [
        {
          id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          tag: "General" as const,
          text: nextLocked
            ? "Paused student portal access (portal locked)."
            : "Re-enabled student portal access (portal unlocked).",
          createdAt: now,
          author: actor,
          studentVisible: false,
        },
        ...(target.timeline || []),
      ].slice(0, 200);
      target.updatedAt = now;
      writeFallbackVaultDb(db);
      const safe = enrichLocalProfile(target);
      return res.json({
        success: true,
        data: {
          portalAccess: safe.portalAccess,
          profile: safe,
        },
      });
    }

    const rawPin = generateStudentPortalPin();
    target.portalPinHash = hashStudentPortalPin(rawPin);
    target.portalPinUpdatedAt = now;
    target.portalLocked = false;
    target.timeline = [
      {
        id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
        tag: "General" as const,
        text: "Generated a new 6-digit Student Portal access PIN.",
        createdAt: now,
        author: actor,
        studentVisible: false,
      },
      ...(target.timeline || []),
    ].slice(0, 200);
    target.updatedAt = now;
    writeFallbackVaultDb(db);
    const safe = enrichLocalProfile(target);
    return res.status(201).json({
      success: true,
      data: {
        pin: rawPin,
        portalAccess: safe.portalAccess,
        profile: safe,
      },
    });
  }
);

app.delete(
  "/api/admin/vault/:id/documents/:docId",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const docId = String(req.params.docId || "").trim();
    const db = readFallbackVaultDb();
    let removed: VaultDocRecord | null = null;
    let ownerProfile: VaultProfileRecord | null = null;
    for (const p of db.profiles) {
      const idx = p.documents.findIndex((d) => d.id === docId);
      if (idx !== -1) {
        removed = p.documents.splice(idx, 1)[0];
        p.updatedAt = new Date().toISOString();
        ownerProfile = p;
        break;
      }
    }
    if (!removed) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Document not found" },
      });
    }
    writeFallbackVaultDb(db);
    deleteVaultFileFromDisk(removed.fileUrl);
    const refreshed = ownerProfile || db.profiles.find((p) => p.id === id || p.studentId === id) || null;
    return res.json({
      success: true,
      data: {
        deletedId: docId,
        profile: refreshed ? enrichLocalProfile(refreshed) : null,
      },
    });
  }
);

app.post(
  "/api/admin/vault/:id/extract",
  requireAdminSession,
  async (req: Request, res: Response) => {
    try {
      const id = decodeURIComponent(String(req.params.id || "")).trim();
      const db = readFallbackVaultDb();
      const profile = db.profiles.find((p) => p.id === id || p.studentId === id);
      if (!profile) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Student vault profile not found" },
        });
      }
      if (!profile.documents.length) {
        return res.status(400).json({
          success: false,
          error: {
            code: "NO_DOCUMENTS",
            message: "Upload at least one student document before extracting with Gemini.",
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
          console.warn(`[VaultExtract] Skipping unreadable file ${doc.fileName}:`, readErr?.message);
        }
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

      let nextTranscript = normalizeTranscriptData(profile.transcriptData);
      let transcriptExtracted = false;
      if ((mode === "all" || mode === "transcript" || mode === "cv_and_transcript") && transcriptDocs.length > 0) {
        const geminiTranscript = await extractTranscriptWithGemini(transcriptDocs, nextTranscript);
        if (geminiTranscript) {
          nextTranscript = geminiTranscript;
          transcriptExtracted = true;
          extractedJson = applyTranscriptToProfileFields(extractedJson, nextTranscript, mode === "transcript");
        }
      }

      const updated = upsertLocalProfile({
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
          profile: updated,
          documentsProcessed: targetDocs.length,
          transcriptExtracted,
          transcriptCoursesCount: nextTranscript?.courses?.length || 0,
        },
      });
    } catch (err: any) {
      console.error("[VaultExtract] Gemini error:", err);
      const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({
        success: false,
        error: {
          code: "GEMINI_EXTRACT_FAILED",
          message: err?.message || "Failed to extract AI profile with Gemini",
        },
      });
    }
  }
);

app.post(
  "/api/admin/vault/:id/quick-read",
  requireAdminSession,
  async (req: Request, res: Response) => {
    try {
      const id = decodeURIComponent(String(req.params.id || "")).trim();
      const overwrite = Boolean(req.body?.overwrite);
      const rawMode = String(req.body?.mode || "cv_and_transcript").toLowerCase();
      const mode: QuickReadMode =
        rawMode === "cv" || rawMode === "transcript" ? rawMode : "cv_and_transcript";
      const useAiForScannedTranscript = req.body?.useAiForScannedTranscript !== false;

      const db = readFallbackVaultDb();
      const profile = db.profiles.find((p) => p.id === id || p.studentId === id);
      if (!profile) {
        return res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Student vault profile not found" },
        });
      }
      if (!profile.documents.length) {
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
          console.warn(`[VaultQuickRead] Skipping unreadable file ${doc.fileName}:`, readErr?.message);
        }
      }

      const result = quickReadStudentDocuments(docsWithBuffers, profile.extractedJson, {
        overwrite,
        mode,
        existingTranscript: normalizeTranscriptData(profile.transcriptData),
      });

      let finalProfile = result.extractedProfile;
      let finalTranscript = result.transcriptData;
      let transcriptExtracted = result.transcriptExtracted;
      let usedGeminiForTranscript = false;
      let documentsProcessed = result.documentsProcessed;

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
            console.warn("[VaultQuickRead] Gemini scanned transcript fallback skipped:", ocrErr?.message);
          }
        }
      }

      const updated = upsertLocalProfile({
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
          profile: updated,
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
      console.error("[VaultQuickRead] Error:", err);
      return res.status(500).json({
        success: false,
        error: {
          code: "QUICK_READ_FAILED",
          message: err?.message || "Failed to auto-read student documents",
        },
      });
    }
  }
);

app.post(
  "/api/admin/vault/:id/ingest-ocr",
  requireAdminSession,
  (req: Request, res: Response) => {
    try {
      const id = decodeURIComponent(String(req.params.id || "")).trim();
      const overwrite = Boolean(req.body?.overwrite);
      const rawMode = String(req.body?.mode || "cv_and_transcript").toLowerCase();
      const mode: QuickReadMode =
        rawMode === "cv" || rawMode === "transcript" ? rawMode : "cv_and_transcript";
      const rawDocs = Array.isArray(req.body?.documents) ? req.body.documents : [];

      const db = readFallbackVaultDb();
      const profile = db.profiles.find((p) => p.id === id || p.studentId === id);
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
            message:
              "No readable text was detected by the OCR engine. Check image clarity or try Gemini AI OCR.",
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
        existingTranscript: normalizeTranscriptData(profile.transcriptData),
      });

      const updated = upsertLocalProfile({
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
          profile: updated,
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
      console.error("[VaultIngestOcr] Error:", err);
      return res.status(500).json({
        success: false,
        error: {
          code: "INGEST_OCR_FAILED",
          message: err?.message || "Failed to parse OCR text into student profile",
        },
      });
    }
  }
);

app.put(
  "/api/admin/vault/:id/transcript",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const db = readFallbackVaultDb();
    const profile = db.profiles.find((p) => p.id === id || p.studentId === id);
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

    const updated = upsertLocalProfile({
      studentId: profile.studentId,
      fullName: profile.fullName,
      email: profile.email,
      phone: profile.phone,
      extractedJson: nextExtracted,
      transcriptData: normalizedTranscript,
      status: profile.status,
    });

    return res.json({ success: true, data: updated });
  }
);

// ==========================================
// API: ADMIN CHROME EXTENSION TOKENS
// ==========================================
app.get("/api/admin/extension-tokens", requireAdminSession, (_req: Request, res: Response) => {
  const db = readFallbackVaultDb();
  const safe = [...db.tokens]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(({ tokenHash: _hidden, ...rest }) => rest);
  res.json({ success: true, data: safe });
});

app.post("/api/admin/extension-tokens", requireAdminSession, (req: Request, res: Response) => {
  const label = String(req.body?.label || "").trim();
  const counselorName = String(req.body?.counselorName || "").trim();
  if (!label || !counselorName) {
    return res.status(400).json({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Provide counselor name and token label" },
    });
  }
  const { rawToken, tokenHash } = generateExtensionToken();
  const db = readFallbackVaultDb();
  const record: ExtensionTokenRecord = {
    id: `tok_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
    label,
    tokenHash,
    counselorName,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    isActive: true,
  };
  db.tokens.unshift(record);
  writeFallbackVaultDb(db);
  const { tokenHash: _hidden, ...safe } = record;
  res.status(201).json({ success: true, data: { token: rawToken, record: safe } });
});

app.post(
  "/api/admin/extension-tokens/:id/revoke",
  requireAdminSession,
  (req: Request, res: Response) => {
    const id = String(req.params.id || "").trim();
    const db = readFallbackVaultDb();
    const tok = db.tokens.find((t) => t.id === id);
    if (!tok) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Extension token not found" },
      });
    }
    tok.isActive = false;
    writeFallbackVaultDb(db);
    res.json({ success: true, data: { id, isActive: false } });
  }
);

// ==========================================
// API: CHROME EXTENSION RELEASES ADMIN MANAGEMENT
// ==========================================
const localReleaseUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_EXTENSION_ZIP_BYTES,
    files: 1,
  },
});

app.get("/api/admin/extension/releases", requireAdminSession, (_req: Request, res: Response) => {
  const db = readFallbackVaultDb();
  const sorted = [...db.releases].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  res.json({
    success: true,
    data: sorted.map((r) => ({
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
});

app.post(
  "/api/admin/extension/releases",
  requireAdminSession,
  requireStrictAdminRole,
  (req: Request, res: Response, next: NextFunction) => {
    localReleaseUpload.single("file")(req, res, (err: any) => {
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
  (req: Request, res: Response) => {
    let savedFileUrl = "";
    try {
      const uploadedFile = req.file;
      if (!uploadedFile) {
        return res.status(400).json({
          success: false,
          error: { code: "MISSING_FILE", message: "Please attach a Chrome extension .zip file." },
        });
      }

      const cleanVersion = validateReleaseVersion(String(req.body?.version || ""));
      const changelog = String(req.body?.changelog || "").trim().slice(0, 4000);
      const db = readFallbackVaultDb();
      if (db.releases.some((r) => r.version.toLowerCase() === cleanVersion.toLowerCase())) {
        return res.status(409).json({
          success: false,
          error: {
            code: "VERSION_EXISTS",
            message: `Version v${cleanVersion} already exists. Increment the version number.`,
          },
        });
      }

      const saved = saveExtensionReleaseBuffer({
        version: cleanVersion,
        originalFileName: uploadedFile.originalname,
        buffer: uploadedFile.buffer,
      });
      savedFileUrl = saved.fileUrl;

      for (const r of db.releases) {
        r.isLatest = false;
      }

      const created: ExtensionReleaseRecord = {
        id: `rel_${crypto.randomUUID().replace(/-/g, "").slice(0, 18)}`,
        version: cleanVersion,
        fileName: saved.safeFileName,
        fileUrl: saved.fileUrl,
        fileSizeBytes: saved.fileSizeBytes,
        changelog: changelog || null,
        isLatest: true,
        uploadedBy: (req as any).adminSession?.email || "Administrator",
        createdAt: new Date().toISOString(),
      };
      db.releases.unshift(created);
      writeFallbackVaultDb(db);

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
      if (savedFileUrl) deleteExtensionReleaseFromDisk(savedFileUrl);
      return res.status(400).json({
        success: false,
        error: { code: "PUBLISH_FAILED", message: err?.message || "Failed to publish extension release" },
      });
    }
  }
);

const localSetLatestHandler = (req: Request, res: Response) => {
  const id = String(req.params.id || "").trim();
  const db = readFallbackVaultDb();
  const target = db.releases.find((r) => r.id === id);
  if (!target) {
    return res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Extension release not found" },
    });
  }
  for (const r of db.releases) {
    r.isLatest = r.id === id;
  }
  writeFallbackVaultDb(db);
  return res.json({
    success: true,
    data: {
      id: target.id,
      version: target.version,
      fileName: target.fileName,
      fileSizeBytes: target.fileSizeBytes,
      changelog: target.changelog,
      isLatest: target.isLatest,
      uploadedBy: target.uploadedBy,
      createdAt: target.createdAt,
      downloadUrl: `/api/extension/releases/${target.id}/download`,
    },
  });
};

app.patch(
  "/api/admin/extension/releases/:id/set-latest",
  requireAdminSession,
  requireStrictAdminRole,
  localSetLatestHandler
);
app.post(
  "/api/admin/extension/releases/:id/set-latest",
  requireAdminSession,
  requireStrictAdminRole,
  localSetLatestHandler
);

app.delete(
  "/api/admin/extension/releases/:id",
  requireAdminSession,
  requireStrictAdminRole,
  (req: Request, res: Response) => {
    const id = String(req.params.id || "").trim();
    const db = readFallbackVaultDb();
    const idx = db.releases.findIndex((r) => r.id === id);
    if (idx === -1) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Extension release not found" },
      });
    }
    const [removed] = db.releases.splice(idx, 1);
    if (removed.isLatest && db.releases.length > 0) {
      const sorted = [...db.releases].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      sorted[0].isLatest = true;
    }
    writeFallbackVaultDb(db);
    deleteExtensionReleaseFromDisk(removed.fileUrl);
    return res.json({ success: true, data: { deletedId: removed.id } });
  }
);

// ==========================================
// API: STUDENT PORTAL DASHBOARD (/my-documents)
// Secured by Student ID/Email + Counselor-Issued PIN
// ==========================================
const localStudentLoginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkLocalStudentLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const key = ip || "unknown";
  const record = localStudentLoginAttempts.get(key);
  if (!record || record.resetAt < now) {
    localStudentLoginAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  record.count += 1;
  return record.count <= 15;
}

function resolveLocalAuthenticatedStudent(
  req: Request,
  res: Response
): { db: ReturnType<typeof readFallbackVaultDb>; target: VaultProfileRecord } | null {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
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

  const db = readFallbackVaultDb();
  const target = db.profiles.find((p) => p.id === decoded.profileId && p.studentId === decoded.studentId);
  if (
    !target ||
    !target.portalPinHash ||
    target.portalPinUpdatedAt !== decoded.pinUpdatedAt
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

  if (target.portalLocked) {
    res.status(403).json({
      success: false,
      error: {
        code: "PORTAL_LOCKED",
        message: "Portal access is currently paused. Please contact your Uni Help counselor.",
      },
    });
    return null;
  }

  return { db, target };
}

app.post("/api/vault/student/login", (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const clientIp = String(req.ip || req.socket.remoteAddress || "local");
  if (!checkLocalStudentLoginRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: {
        code: "TOO_MANY_REQUESTS",
        message: "Too many sign-in attempts. Please wait 15 minutes and try again.",
      },
    });
  }

  const identifier = String(req.body?.identifier || "").trim();
  const pin = String(req.body?.pin || "").trim();
  if (identifier.length < 2 || pin.length < 4) {
    return res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Please enter your Student ID or email address and your 6-digit access PIN.",
      },
    });
  }

  const lower = identifier.toLowerCase();
  const db = readFallbackVaultDb();
  const target = db.profiles.find(
    (p) =>
      (p.studentId || "").toLowerCase().trim() === lower ||
      (p.email || "").toLowerCase().trim() === lower
  );

  if (!target || !target.portalPinHash || !verifyStudentPortalPin(pin, target.portalPinHash)) {
    return res.status(401).json({
      success: false,
      error: {
        code: "INVALID_CREDENTIALS",
        message:
          "Invalid Student ID/Email or access PIN. If you haven't received your PIN yet, ask your counselor on WhatsApp.",
      },
    });
  }

  if (target.portalLocked) {
    return res.status(403).json({
      success: false,
      error: {
        code: "PORTAL_LOCKED",
        message: "Your portal access is currently paused. Please contact your Uni Help counselor.",
      },
    });
  }

  const pinUpdatedAt = target.portalPinUpdatedAt || target.updatedAt;
  const token = signStudentPortalToken({
    profileId: target.id,
    studentId: target.studentId,
    pinUpdatedAt,
  });

  return res.json({
    success: true,
    data: {
      token,
      student: buildStudentPortalPayload(enrichLocalProfile(target)),
    },
  });
});

app.get("/api/vault/student/me", (req: Request, res: Response) => {
  const auth = resolveLocalAuthenticatedStudent(req, res);
  if (!auth) return;
  return res.json({
    success: true,
    data: buildStudentPortalPayload(enrichLocalProfile(auth.target)),
  });
});

app.post("/api/vault/student/me/documents", (req: Request, res: Response) => {
  try {
    const auth = resolveLocalAuthenticatedStudent(req, res);
    if (!auth) return;
    const { db, target } = auth;
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    if (files.length === 0) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Provide at least one document file." },
      });
    }

    const uploaded = [];
    const replacedDocTypes = new Set<string>();
    const now = new Date().toISOString();
    for (const file of files) {
      const { buffer, detectedMime } = decodeBase64Payload(file.base64Data);
      const rawMimeType = (file.mimeType || detectedMime || "application/octet-stream").toLowerCase();
      const { fileUrl, safeFileName, resolvedMimeType } = saveVaultFileBuffer({
        fileName: file.fileName,
        mimeType: rawMimeType,
        buffer,
      });
      const normalizedType = normalizeDocType(file.docType);
      replacedDocTypes.add(normalizedType);
      const doc: VaultDocRecord = {
        id: `vd_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
        profileId: target.id,
        docType: normalizedType,
        fileName: safeFileName,
        mimeType: resolvedMimeType,
        fileUrl,
        fileSizeBytes: buffer.length,
        uploadedBy: "student",
        uploadedAt: now,
      };
      target.documents.unshift(doc);
      uploaded.push({
        id: doc.id,
        docType: doc.docType,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        fileSizeBytes: buffer.length,
        uploadedBy: doc.uploadedBy,
        uploadedAt: doc.uploadedAt,
      });
    }
    if (replacedDocTypes.size > 0) {
      target.documents = target.documents.filter((d) => {
        const size =
          typeof d.fileSizeBytes === "number" && d.fileSizeBytes > 0
            ? d.fileSizeBytes
            : getVaultFileSizeBytes(d.fileUrl);
        if (size === 0 && replacedDocTypes.has(normalizeDocType(d.docType))) {
          deleteVaultFileFromDisk(d.fileUrl);
          return false;
        }
        return true;
      });
    }
    if (uploaded.length > 0) {
      const names = uploaded.map((d) => d.fileName).slice(0, 3).join(", ");
      const more = uploaded.length > 3 ? ` (+${uploaded.length - 3} more)` : "";
      target.timeline = [
        {
          id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
          tag: "Document" as const,
          text: `Uploaded ${uploaded.length} document${uploaded.length > 1 ? "s" : ""}: ${names}${more}.`,
          createdAt: now,
          author: target.fullName || "Student",
          studentVisible: true,
        },
        ...(target.timeline || []),
      ].slice(0, 200);
    }
    target.updatedAt = now;
    writeFallbackVaultDb(db);
    return res.status(201).json({
      success: true,
      data: {
        uploaded,
        student: buildStudentPortalPayload(enrichLocalProfile(target)),
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: { code: "UPLOAD_FAILED", message: err?.message || "Failed to upload document" },
    });
  }
});

app.get("/api/vault/student/me/documents/:docId/download", async (req: Request, res: Response) => {
  try {
    const auth = resolveLocalAuthenticatedStudent(req, res);
    if (!auth) return;
    const docId = String(req.params.docId || "").trim();
    const doc = auth.target.documents.find((d) => d.id === docId);
    if (!doc) {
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
    return res.status(500).json({
      success: false,
      error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to read document" },
    });
  }
});

app.delete("/api/vault/student/me/documents/:docId", (req: Request, res: Response) => {
  const auth = resolveLocalAuthenticatedStudent(req, res);
  if (!auth) return;
  const { db, target } = auth;
  const docId = String(req.params.docId || "").trim();
  const idx = target.documents.findIndex((d) => d.id === docId);
  if (idx === -1) {
    return res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Document not found." },
    });
  }
  if (target.documents[idx].uploadedBy !== "student") {
    return res.status(403).json({
      success: false,
      error: {
        code: "FORBIDDEN",
        message: "Counselor-uploaded documents can only be removed by your counselor.",
      },
    });
  }
  const removed = target.documents.splice(idx, 1)[0];
  target.updatedAt = new Date().toISOString();
  writeFallbackVaultDb(db);
  deleteVaultFileFromDisk(removed.fileUrl);
  return res.json({
    success: true,
    data: {
      deletedId: docId,
      student: buildStudentPortalPayload(enrichLocalProfile(target)),
    },
  });
});

app.post("/api/vault/student/lookup", (_req: Request, res: Response) => {
  return res.status(410).json({
    success: false,
    error: {
      code: "PIN_REQUIRED",
      message: "Please refresh the page and sign in using your Student ID or Email and counselor-issued 6-digit PIN.",
    },
  });
});

// ==========================================
// API: PROTECTED CHROME EXTENSION SYNC ROUTES (/api/extension/*)
// ==========================================
const extRouter = express.Router();
extRouter.use(extensionCors);

// Release distribution endpoints (accept Extension Bearer OR Counselor/Admin Session JWT)
extRouter.get("/latest", requireExtensionOrSessionBearer, (req: Request, res: Response) => {
  const db = readFallbackVaultDb();
  const latest =
    db.releases.find((r) => r.isLatest) ||
    [...db.releases].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )[0];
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
});

extRouter.get(
  "/releases/:id/download",
  requireExtensionOrSessionBearer,
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").trim();
      const db = readFallbackVaultDb();
      const release = db.releases.find((r) => r.id === id);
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
      return res.status(500).json({
        success: false,
        error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to stream extension zip" },
      });
    }
  }
);

extRouter.get("/students", requireExtensionBearer, (_req: Request, res: Response) => {
  const db = readFallbackVaultDb();
  const latestRelease =
    db.releases.find((r) => r.isLatest) ||
    [...db.releases].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )[0];
  const students = [...db.profiles]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .map((raw) => {
      const p = enrichLocalProfile(raw);
      return {
        id: p.id,
        studentId: p.studentId,
        fullName: p.fullName,
        email: p.email,
        passportNumber: p.extractedJson?.passportNumber || "",
        status: p.status,
        docCount: p.documents.length,
        readiness: p.readiness,
        updatedAt: p.updatedAt,
      };
    });
  res.json({
    success: true,
    latestExtensionVersion: latestRelease?.version ?? null,
    students,
  });
});

extRouter.get("/students/:id", requireExtensionBearer, (req: Request, res: Response) => {
  const id = decodeURIComponent(String(req.params.id || "")).trim();
  const db = readFallbackVaultDb();
  const raw = db.profiles.find((p) => p.id === id || p.studentId === id);
  if (!raw) {
    return res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Student vault profile not found" },
    });
  }
  const profile = enrichLocalProfile(raw);
  const baseUrl = getPublicBaseUrl(req);
  res.json({
    success: true,
    id: profile.id,
    studentId: profile.studentId,
    fullName: profile.fullName,
    email: profile.email,
    phone: profile.phone,
    status: profile.status,
    updatedAt: profile.updatedAt,
    readiness: profile.readiness,
    naDocTypes: profile.naDocTypes || [],
    applicationLogs: profile.applicationLogs || [],
    transcriptData: profile.transcriptData || null,
    extractedJson: profile.extractedJson,
    documents: profile.documents.map((doc) => ({
      id: doc.id,
      docType: doc.docType,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      fileSizeBytes: doc.fileSizeBytes || 0,
      uploadedAt: doc.uploadedAt,
      downloadUrl: `${baseUrl}/api/extension/documents/${doc.id}/download`,
    })),
  });
});

extRouter.get("/documents/:docId/download", requireExtensionBearer, async (req: Request, res: Response) => {
  try {
    const docId = String(req.params.docId || "").trim();
    const db = readFallbackVaultDb();
    let found: VaultDocRecord | undefined;
    for (const p of db.profiles) {
      found = p.documents.find((d) => d.id === docId);
      if (found) break;
    }
    if (!found) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Document not found" },
      });
    }
    const buffer = await readVaultFileBuffer(found.fileUrl);
    const safeName = sanitizeContentDispositionName(found.fileName);
    res.setHeader("Content-Type", found.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "private, no-store");
    return res.send(buffer);
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: { code: "DOWNLOAD_FAILED", message: err?.message || "Failed to stream document" },
    });
  }
});

extRouter.post("/map-form", requireExtensionBearer, async (req: Request, res: Response) => {
  try {
    const {
      studentId,
      pageUrl,
      pageTitle,
      programHeading,
      fields = [],
      fileInputs = [],
    } = req.body || {};
    if (!studentId || !pageUrl) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "studentId and pageUrl are required" },
      });
    }
    const db = readFallbackVaultDb();
    const profile = db.profiles.find((p) => p.id === studentId || p.studentId === studentId);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const enriched = enrichLocalProfile(profile);
    const result = await mapFormWithGemini({
      pageUrl: String(pageUrl),
      pageTitle: typeof pageTitle === "string" ? pageTitle.slice(0, 500) : undefined,
      programHeading: typeof programHeading === "string" ? programHeading.slice(0, 500) : undefined,
      extractedJson: enriched.extractedJson,
      transcriptData: enriched.transcriptData || null,
      documentOcrRecords: enriched.documentOcrRecords || {},
      documents: enriched.documents.map((d) => ({
        id: d.id,
        docType: d.docType,
        fileName: d.fileName,
        mimeType: d.mimeType,
        fileSizeBytes: d.fileSizeBytes || 0,
      })),
      fields: Array.isArray(fields) ? fields : [],
      fileInputs: Array.isArray(fileInputs) ? fileInputs : [],
    });
    return res.json(result);
  } catch (err: any) {
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: { code: "MAP_FORM_FAILED", message: err?.message || "Form mapping failed" },
    });
  }
});

extRouter.post("/answer-question", requireExtensionBearer, async (req: Request, res: Response) => {
  try {
    const {
      studentId,
      questionLabel,
      surroundingText,
      pageUrl,
      pageTitle,
      programHeading,
      maxLength,
      currentDraft,
      mode,
      customInstruction,
    } = req.body || {};
    if (!studentId || !questionLabel) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "studentId and questionLabel are required" },
      });
    }
    const db = readFallbackVaultDb();
    const profile = db.profiles.find((p) => p.id === studentId || p.studentId === studentId);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const enriched = enrichLocalProfile(profile);
    const result = await answerPortalQuestionWithGemini({
      extractedJson: enriched.extractedJson,
      transcriptData: enriched.transcriptData || null,
      documentOcrRecords: enriched.documentOcrRecords || {},
      fullName: enriched.fullName,
      questionLabel: String(questionLabel).slice(0, 600),
      surroundingText: typeof surroundingText === "string" ? surroundingText.slice(0, 1000) : undefined,
      pageUrl: typeof pageUrl === "string" ? pageUrl.slice(0, 2048) : undefined,
      pageTitle: typeof pageTitle === "string" ? pageTitle.slice(0, 500) : undefined,
      programHeading: typeof programHeading === "string" ? programHeading.slice(0, 500) : undefined,
      maxLength: typeof maxLength === "number" && maxLength > 0 ? maxLength : undefined,
      currentDraft: typeof currentDraft === "string" ? currentDraft.slice(0, 12000) : undefined,
      mode: ["default", "shorten", "formal", "research", "regenerate"].includes(mode)
        ? mode
        : "default",
      customInstruction:
        typeof customInstruction === "string" ? customInstruction.slice(0, 600) : undefined,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: { code: "ANSWER_FAILED", message: err?.message || "Failed to generate answer" },
    });
  }
});

extRouter.post("/students/:id/documents", requireExtensionBearer, (req: Request, res: Response) => {
  try {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const { docType = "OTHER", fileName, mimeType, base64Data } = req.body || {};
    if (!fileName || !base64Data) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "fileName and base64Data are required" },
      });
    }
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const { buffer, detectedMime } = decodeBase64Payload(String(base64Data));
    const rawMime = String(mimeType || detectedMime || "application/pdf").toLowerCase();
    const { fileUrl, safeFileName, resolvedMimeType } = saveVaultFileBuffer({
      fileName: String(fileName),
      mimeType: rawMime,
      buffer,
    });
    const now = new Date().toISOString();
    const doc: VaultDocRecord = {
      id: `vd_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
      profileId: target.id,
      docType: normalizeDocType(String(docType)),
      fileName: safeFileName,
      mimeType: resolvedMimeType,
      fileUrl,
      fileSizeBytes: buffer.length,
      uploadedBy: "counselor",
      uploadedAt: now,
    };
    target.documents.unshift(doc);
    target.updatedAt = now;
    writeFallbackVaultDb(db);
    const baseUrl = getPublicBaseUrl(req);
    return res.status(201).json({
      success: true,
      document: {
        id: doc.id,
        docType: doc.docType,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        fileSizeBytes: buffer.length,
        uploadedAt: doc.uploadedAt,
        downloadUrl: `${baseUrl}/api/extension/documents/${doc.id}/download`,
      },
    });
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      error: { code: "UPLOAD_FAILED", message: err?.message || "Failed to save document" },
    });
  }
});

extRouter.post(
  "/students/:id/applications",
  requireExtensionBearer,
  (req: Request, res: Response) => {
    const id = decodeURIComponent(String(req.params.id || "")).trim();
    const university = String(req.body?.university || "").trim();
    if (!university) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "university is required" },
      });
    }
    const db = readFallbackVaultDb();
    const target = db.profiles.find((p) => p.id === id || p.studentId === id);
    if (!target) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const now = new Date().toISOString();
    const counselor = (req as any).extensionToken?.counselorName || "Counselor";
    const logItem = normalizeApplicationLogEntry({
      ...req.body,
      id: `app_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      university,
      appliedAt: now,
      forwardedDate: req.body?.forwardedDate || now.slice(0, 10),
      counselorName: counselor,
      status: normalizeApplicationStatus(req.body?.status || "Forwarded"),
    });
    const tlItem: CaseTimelineEntry = {
      id: `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
      tag: "Application",
      text: `Extension logged application: ${logItem.university}${logItem.program ? ` — ${logItem.program}` : ""} (${logItem.status}).`,
      createdAt: now,
      author: counselor,
    };
    target.applicationLogs = [logItem, ...(target.applicationLogs || [])].slice(0, 200);
    target.timeline = [tlItem, ...(target.timeline || [])].slice(0, 200);
    target.updatedAt = now;
    writeFallbackVaultDb(db);
    return res.status(201).json({
      success: true,
      applicationLogs: (target.applicationLogs || []).map(sanitizeApplicationLogForCounselor),
    });
  }
);

extRouter.post("/draft-sop", requireExtensionBearer, async (req: Request, res: Response) => {
  try {
    const {
      studentId,
      universityName,
      programName,
      pageUrl,
      pageTitle,
      programHeading,
      slotLabel,
      additionalNotes,
    } = req.body || {};
    if (!studentId) {
      return res.status(400).json({
        success: false,
        error: { code: "VALIDATION_ERROR", message: "studentId is required" },
      });
    }
    const db = readFallbackVaultDb();
    const profile = db.profiles.find((p) => p.id === studentId || p.studentId === studentId);
    if (!profile) {
      return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Student vault profile not found" },
      });
    }
    const enriched = enrichLocalProfile(profile);
    const draft = await draftSopWithGemini({
      extractedJson: enriched.extractedJson,
      transcriptData: enriched.transcriptData || null,
      documentOcrRecords: enriched.documentOcrRecords || {},
      fullName: enriched.fullName,
      universityName: typeof universityName === "string" ? universityName.slice(0, 240) : undefined,
      programName: typeof programName === "string" ? programName.slice(0, 240) : undefined,
      pageUrl: typeof pageUrl === "string" ? pageUrl.slice(0, 2048) : undefined,
      pageTitle: typeof pageTitle === "string" ? pageTitle.slice(0, 500) : undefined,
      programHeading: typeof programHeading === "string" ? programHeading.slice(0, 500) : undefined,
      slotLabel: typeof slotLabel === "string" ? slotLabel.slice(0, 240) : undefined,
      additionalNotes: typeof additionalNotes === "string" ? additionalNotes.slice(0, 1000) : undefined,
    });
    return res.json({ success: true, ...draft });
  } catch (err: any) {
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: { code: "DRAFT_SOP_FAILED", message: err?.message || "Failed to generate SOP draft" },
    });
  }
});

app.use("/api/extension", extRouter);

// ==========================================
// VITE SPA MIDDLEWARE / PRODUCTION STATIC SERVING
// ==========================================
async function startServer() {
  const isProd = process.env.NODE_ENV === "production";

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, host: "0.0.0.0" },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, "dist");
    app.use(
      express.static(distPath, {
        maxAge: "1y",
        setHeaders(res, filePath) {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
          } else if (/\.(js|css|webp|png|jpg|jpeg|svg|ico|woff2?)$/i.test(filePath)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      })
    );
    app.get("*", (_req: Request, res: Response) => {
      res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Uni Help Full-Stack Server] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("[Uni Help Server] Failed to start:", err);
  process.exit(1);
});
