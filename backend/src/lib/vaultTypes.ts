import fs from "fs";
import path from "path";
import crypto from "crypto";

export const VAULT_DOC_TYPES = [
  "PASSPORT",
  "MATRIC_SSC",
  "INTER_HSSC",
  "TRANSCRIPT",
  "DEGREE",
  "IELTS",
  "CV",
  "SOP",
  "LOR",
  "EXPERIENCE_LETTER",
  "BANK_STATEMENT",
  "OTHER",
] as const;

export type VaultDocType = (typeof VAULT_DOC_TYPES)[number];

export const CORE_APPLICATION_DOC_TYPES = [
  "PASSPORT",
  "MATRIC_SSC",
  "INTER_HSSC",
  "TRANSCRIPT",
  "DEGREE",
  "IELTS",
  "CV",
  "SOP",
  "LOR",
  "EXPERIENCE_LETTER",
] as const;

export type CoreApplicationDocType = (typeof CORE_APPLICATION_DOC_TYPES)[number];

export const APPLICATION_STATUSES = [
  "Draft",
  "Ready to Forward",
  "Forwarded",
  "Under Review",
  "Conditional Offer",
  "Unconditional Offer",
  "Rejected",
  "Visa Applied",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const CASE_TIMELINE_TAGS = ["General", "Application", "Document", "Visa"] as const;
export type CaseTimelineTag = (typeof CASE_TIMELINE_TAGS)[number];

export type VisaMilestones = [boolean, boolean, boolean, boolean];

export interface CaseTimelineEntry {
  id: string;
  tag: CaseTimelineTag;
  text: string;
  createdAt: string;
  author?: string;
}

export interface FollowUpReminder {
  text: string;
  scheduledAt: string;
}

export interface ApplicationLogEntry {
  id: string;
  university: string;
  program: string;
  country: string;
  intake: string;
  portalType: string;
  portalUrl: string;
  forwardedDate: string;
  deadline: string;
  appliedAt: string;
  attachedDocs: string[];
  missingDocs: string[];
  notes?: string;
  counselorName?: string;
  status: ApplicationStatus;
}

export interface VaultWorkspaceMeta {
  naDocTypes: VaultDocType[];
  applicationLogs: ApplicationLogEntry[];
  visaMilestones: VisaMilestones;
  timeline: CaseTimelineEntry[];
  followUp: FollowUpReminder | null;
}

export function normalizeApplicationStatus(raw?: string | null): ApplicationStatus {
  const val = String(raw || "").trim();
  if (!val) return "Draft";
  const lower = val.toLowerCase();
  if (lower === "submitted") return "Forwarded";
  if (lower === "in_progress" || lower === "in progress") return "Draft";
  if (lower === "offer_received" || lower === "offer received") return "Conditional Offer";
  const exact = APPLICATION_STATUSES.find((s) => s.toLowerCase() === lower);
  return exact || "Draft";
}

export function normalizeTimelineTag(raw?: string | null): CaseTimelineTag {
  const lower = String(raw || "").trim().toLowerCase();
  const match = CASE_TIMELINE_TAGS.find((t) => t.toLowerCase() === lower);
  return match || "General";
}

export function normalizeVisaMilestones(raw?: any): VisaMilestones {
  if (!Array.isArray(raw)) return [false, false, false, false];
  return [Boolean(raw[0]), Boolean(raw[1]), Boolean(raw[2]), Boolean(raw[3])];
}

export function normalizeFollowUp(raw?: any): FollowUpReminder | null {
  if (!raw || typeof raw !== "object") return null;
  const text = String(raw.text || "").trim().slice(0, 500);
  const scheduledAt = String(raw.scheduledAt || "").trim().slice(0, 120);
  if (!text && !scheduledAt) return null;
  return { text, scheduledAt };
}

export function normalizeApplicationLogEntry(entry: any): ApplicationLogEntry {
  const appliedAt =
    typeof entry?.appliedAt === "string" && entry.appliedAt.trim()
      ? entry.appliedAt.trim()
      : new Date().toISOString();
  const forwardedDate =
    typeof entry?.forwardedDate === "string" && entry.forwardedDate.trim()
      ? entry.forwardedDate.trim().slice(0, 60)
      : appliedAt.slice(0, 10);
  return {
    id:
      typeof entry?.id === "string" && entry.id.trim()
        ? entry.id.trim()
        : `app_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
    university: String(entry?.university || "University Portal").trim().slice(0, 200),
    program: String(entry?.program || "").trim().slice(0, 200),
    country: String(entry?.country || "").trim().slice(0, 80),
    intake: String(entry?.intake || "").trim().slice(0, 80),
    portalType: String(entry?.portalType || "").trim().slice(0, 80),
    portalUrl: String(entry?.portalUrl || "").trim().slice(0, 1000),
    forwardedDate,
    deadline: String(entry?.deadline || "").trim().slice(0, 80),
    appliedAt,
    attachedDocs: Array.isArray(entry?.attachedDocs)
      ? entry.attachedDocs.map((x: any) => String(x).slice(0, 160)).slice(0, 30)
      : [],
    missingDocs: Array.isArray(entry?.missingDocs)
      ? entry.missingDocs.map((x: any) => String(x).slice(0, 160)).slice(0, 30)
      : [],
    notes: typeof entry?.notes === "string" ? entry.notes.trim().slice(0, 1000) : "",
    counselorName:
      typeof entry?.counselorName === "string" ? entry.counselorName.trim().slice(0, 120) : "",
    status: normalizeApplicationStatus(entry?.status),
  };
}

export function normalizeTimelineEntry(entry: any): CaseTimelineEntry | null {
  if (!entry || typeof entry !== "object") return null;
  const text = String(entry.text || "").trim().slice(0, 1000);
  if (!text) return null;
  return {
    id:
      typeof entry.id === "string" && entry.id.trim()
        ? entry.id.trim()
        : `tl_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`,
    tag: normalizeTimelineTag(entry.tag),
    text,
    createdAt:
      typeof entry.createdAt === "string" && entry.createdAt.trim()
        ? entry.createdAt.trim()
        : new Date().toISOString(),
    author: typeof entry.author === "string" ? entry.author.trim().slice(0, 120) : undefined,
  };
}

export interface VaultReadinessSummary {
  readyCount: number;
  applicableCount: number;
  totalCore: number;
  missingCoreTypes: CoreApplicationDocType[];
}

export interface ExtractedStudentProfile {
  // Identity, Passport & National ID
  fullName: string;
  surname: string;
  givenNames: string;
  dob: string;
  placeOfBirth: string;
  gender: string;
  nationality: string;
  nationalId: string;
  passportNumber: string;
  passportExpiry: string;
  fatherName: string;
  motherName: string;
  // Contact & Residential Address
  email: string;
  phone: string;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  linkedinOrPortfolio: string;
  // About Me & Study Goals
  aboutMe: string;
  targetDegree: string;
  researchInterests: string;
  // Postgraduate & Additional Higher Education
  mastersDegree: string;
  mastersUniversity: string;
  mastersCgpa: string;
  mastersDates: string;
  additionalDegrees: string;
  // Bachelor's / Undergraduate Education
  bachelorDegree: string;
  bachelorUniversity: string;
  bachelorDates: string;
  bachelorWebsite: string;
  cgpa: string;
  graduationYear: string;
  creditHours: string;
  eqfLevel: string;
  mainSubjects: string;
  thesisTitle: string;
  // School Education (Inter/HSSC & Matric/SSC)
  highSchool: string;
  matricSsc: string;
  // Language Skills & Standardized Tests
  motherTongue: string;
  otherLanguages: string;
  ieltsOverall: string;
  ieltsBands: string;
  otherTestScores: string;
  // Experience, Research & Achievements
  workExperience: string;
  publications: string;
  honoursAndAwards: string;
  certifications: string;
  conferencesAndSeminars: string;
  volunteering: string;
  softSkills: string;
  digitalSkills: string;
  recommendations: string;
  otherAchievements: string;
}

export const EMPTY_EXTRACTED_PROFILE: ExtractedStudentProfile = {
  fullName: "",
  surname: "",
  givenNames: "",
  dob: "",
  placeOfBirth: "",
  gender: "",
  nationality: "",
  nationalId: "",
  passportNumber: "",
  passportExpiry: "",
  fatherName: "",
  motherName: "",
  email: "",
  phone: "",
  address: "",
  city: "",
  postalCode: "",
  country: "",
  linkedinOrPortfolio: "",
  aboutMe: "",
  targetDegree: "",
  researchInterests: "",
  mastersDegree: "",
  mastersUniversity: "",
  mastersCgpa: "",
  mastersDates: "",
  additionalDegrees: "",
  bachelorDegree: "",
  bachelorUniversity: "",
  bachelorDates: "",
  bachelorWebsite: "",
  cgpa: "",
  graduationYear: "",
  creditHours: "",
  eqfLevel: "",
  mainSubjects: "",
  thesisTitle: "",
  highSchool: "",
  matricSsc: "",
  motherTongue: "",
  otherLanguages: "",
  ieltsOverall: "",
  ieltsBands: "",
  otherTestScores: "",
  workExperience: "",
  publications: "",
  honoursAndAwards: "",
  certifications: "",
  conferencesAndSeminars: "",
  volunteering: "",
  softSkills: "",
  digitalSkills: "",
  recommendations: "",
  otherAchievements: "",
};

export interface VaultDocRecord {
  id: string;
  profileId: string;
  docType: string;
  fileName: string;
  mimeType: string;
  fileUrl: string;
  fileSizeBytes?: number;
  uploadedBy: string;
  uploadedAt: string;
}

export interface VaultProfileRecord {
  id: string;
  studentId: string;
  userId?: string | null;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  extractedJson: ExtractedStudentProfile;
  naDocTypes?: VaultDocType[];
  applicationLogs?: ApplicationLogEntry[];
  visaMilestones?: VisaMilestones;
  timeline?: CaseTimelineEntry[];
  followUp?: FollowUpReminder | null;
  readiness?: VaultReadinessSummary;
  status: "draft" | "verified";
  updatedAt: string;
  documents: VaultDocRecord[];
}

export interface ExtensionTokenRecord {
  id: string;
  label: string;
  tokenHash: string;
  counselorName: string;
  createdAt: string;
  lastUsedAt?: string | null;
  isActive: boolean;
}

export interface ExtensionReleaseRecord {
  id: string;
  version: string;
  fileName: string;
  fileUrl: string;
  fileSizeBytes: number;
  changelog?: string | null;
  isLatest: boolean;
  uploadedBy?: string | null;
  createdAt: string;
}

export const ALLOWED_VAULT_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
]);

export const MAX_VAULT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per file
export const MAX_EXTENSION_ZIP_BYTES = 25 * 1024 * 1024; // 25 MB per extension zip
const STORAGE_PREFIX = "vault-file://";
const RELEASE_STORAGE_PREFIX = "release-file://";

export function getVaultStorageRoot(): string {
  const configured = process.env.VAULT_STORAGE_DIR;
  const root = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), "data", "vault-uploads");
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  return root;
}

export function getReleaseStorageRoot(): string {
  const root = path.resolve(getVaultStorageRoot(), "extension-releases");
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  return root;
}

export function validateReleaseVersion(rawVersion: string): string {
  const clean = String(rawVersion || "").trim().replace(/^v/i, "");
  if (!/^[0-9]+(\.[0-9]+){1,3}(-[a-zA-Z0-9.-]+)?$/.test(clean) || clean.length > 32) {
    throw new Error("Invalid version format. Use semantic versioning such as 1.0.0 or 1.2.3.");
  }
  return clean;
}

export function isZipBuffer(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 4) return false;
  // Standard ZIP local file header (PK\x03\x04), empty archive (PK\x05\x06), or spanned (PK\x07\x08)
  return (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
      (buffer[2] === 0x05 && buffer[3] === 0x06) ||
      (buffer[2] === 0x07 && buffer[3] === 0x08))
  );
}

export function saveExtensionReleaseBuffer(params: {
  version: string;
  originalFileName: string;
  buffer: Buffer;
}): { fileUrl: string; safeFileName: string; fileSizeBytes: number } {
  const cleanVersion = validateReleaseVersion(params.version);
  const originalLower = String(params.originalFileName || "").toLowerCase();
  if (!originalLower.endsWith(".zip")) {
    throw new Error("Extension package must be a .zip file.");
  }
  if (!params.buffer || params.buffer.length === 0) {
    throw new Error("Uploaded .zip file is empty.");
  }
  if (params.buffer.length > MAX_EXTENSION_ZIP_BYTES) {
    throw new Error("Extension .zip exceeds the maximum allowed size of 25 MB.");
  }
  if (!isZipBuffer(params.buffer)) {
    throw new Error("Invalid ZIP archive signature. Please upload a valid .zip file.");
  }

  const safeBase = sanitizeFileName(params.originalFileName);
  const safeFileName = safeBase.toLowerCase().endsWith(".zip")
    ? safeBase
    : `unihelp-autofill-v${cleanVersion}.zip`;

  const storageKey = `ext-v${cleanVersion}-${crypto.randomUUID()}.zip`;
  const releaseRoot = getReleaseStorageRoot();
  const targetPath = path.resolve(releaseRoot, storageKey);

  if (!targetPath.startsWith(releaseRoot + path.sep)) {
    throw new Error("Invalid extension release storage path.");
  }

  fs.writeFileSync(targetPath, params.buffer);
  return {
    fileUrl: `${RELEASE_STORAGE_PREFIX}${storageKey}`,
    safeFileName,
    fileSizeBytes: params.buffer.length,
  };
}

export async function readExtensionReleaseBuffer(fileUrl: string): Promise<Buffer> {
  if (!fileUrl) {
    throw new Error("Release package file reference is missing.");
  }
  if (fileUrl.startsWith(RELEASE_STORAGE_PREFIX)) {
    const key = path.basename(fileUrl.slice(RELEASE_STORAGE_PREFIX.length));
    const releaseRoot = getReleaseStorageRoot();
    const resolved = path.resolve(releaseRoot, key);
    if (!resolved.startsWith(releaseRoot + path.sep)) {
      throw new Error("Access denied: invalid release file path.");
    }
    if (!fs.existsSync(resolved)) {
      throw new Error("Stored extension release .zip could not be found on disk.");
    }
    return fs.readFileSync(resolved);
  }
  return readVaultFileBuffer(fileUrl);
}

export function deleteExtensionReleaseFromDisk(fileUrl: string): void {
  if (!fileUrl) return;
  if (fileUrl.startsWith(RELEASE_STORAGE_PREFIX)) {
    try {
      const key = path.basename(fileUrl.slice(RELEASE_STORAGE_PREFIX.length));
      const releaseRoot = getReleaseStorageRoot();
      const resolved = path.resolve(releaseRoot, key);
      if (resolved.startsWith(releaseRoot + path.sep) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch (err) {
      console.warn("[ReleaseStorage] Cleanup warning:", err);
    }
    return;
  }
  deleteVaultFileFromDisk(fileUrl);
}

export function normalizeDocType(raw?: string): VaultDocType {
  const upper = String(raw || "OTHER").toUpperCase().trim().replace(/[\s-]+/g, "_");
  if ((VAULT_DOC_TYPES as readonly string[]).includes(upper)) {
    return upper as VaultDocType;
  }
  if (["MATRIC", "SSC", "MATRICULATION", "O_LEVEL", "OLEVEL", "SSC_MATRIC"].includes(upper)) {
    return "MATRIC_SSC";
  }
  if (["INTER", "HSSC", "INTERMEDIATE", "FSC", "A_LEVEL", "ALEVEL", "HSSC_INTER"].includes(upper)) {
    return "INTER_HSSC";
  }
  return "OTHER";
}

export function sanitizeFileName(name: string): string {
  const base = path.basename(String(name || "document"));
  const cleaned = base
    .replace(/[^\w.\- ()]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 160) || "document";
}

export function sanitizeContentDispositionName(name: string): string {
  return sanitizeFileName(name).replace(/["\\;\r\n]/g, "_");
}

export function normalizeExtractedJson(
  input: any,
  fallback?: { fullName?: string; email?: string | null; phone?: string | null }
): ExtractedStudentProfile {
  const src = input && typeof input === "object" ? input : {};
  const result: ExtractedStudentProfile = { ...EMPTY_EXTRACTED_PROFILE };
  for (const key of Object.keys(EMPTY_EXTRACTED_PROFILE) as Array<keyof ExtractedStudentProfile>) {
    const val = src[key];
    if (typeof val === "string") {
      result[key] = val.trim();
    } else if (typeof val === "number") {
      result[key] = String(val);
    }
  }
  if (!result.fullName && fallback?.fullName) result.fullName = fallback.fullName;
  if (!result.email && fallback?.email) result.email = fallback.email;
  if (!result.phone && fallback?.phone) result.phone = fallback.phone;
  return result;
}

export function extractWorkspaceMeta(rawExtractedJson: any): VaultWorkspaceMeta {
  const meta =
    rawExtractedJson && typeof rawExtractedJson === "object" && rawExtractedJson._workspaceMeta
      ? rawExtractedJson._workspaceMeta
      : {};
  const rawNa = Array.isArray(meta.naDocTypes) ? meta.naDocTypes : [];
  const naSet = new Set<VaultDocType>();
  for (const item of rawNa) {
    if (typeof item === "string" && item.trim()) {
      naSet.add(normalizeDocType(item));
    }
  }

  const rawLogs = Array.isArray(meta.applicationLogs) ? meta.applicationLogs : [];
  const applicationLogs: ApplicationLogEntry[] = rawLogs
    .filter((entry: any) => entry && typeof entry === "object" && typeof entry.university === "string")
    .map((entry: any) => normalizeApplicationLogEntry(entry))
    .slice(0, 200);

  const rawTimeline = Array.isArray(meta.timeline) ? meta.timeline : [];
  const timeline: CaseTimelineEntry[] = rawTimeline
    .map((entry: any) => normalizeTimelineEntry(entry))
    .filter((entry: CaseTimelineEntry | null): entry is CaseTimelineEntry => Boolean(entry))
    .slice(0, 200);

  return {
    naDocTypes: Array.from(naSet),
    applicationLogs,
    visaMilestones: normalizeVisaMilestones(meta.visaMilestones),
    timeline,
    followUp: normalizeFollowUp(meta.followUp),
  };
}

export function attachWorkspaceMetaToJson(
  profile: ExtractedStudentProfile,
  meta: VaultWorkspaceMeta
): Record<string, any> {
  return {
    ...profile,
    _workspaceMeta: {
      naDocTypes: Array.from(new Set(meta.naDocTypes.map((d) => normalizeDocType(d)))),
      applicationLogs: meta.applicationLogs.map((l) => normalizeApplicationLogEntry(l)).slice(0, 200),
      visaMilestones: normalizeVisaMilestones(meta.visaMilestones),
      timeline: (meta.timeline || [])
        .map((t) => normalizeTimelineEntry(t))
        .filter((t): t is CaseTimelineEntry => Boolean(t))
        .slice(0, 200),
      followUp: normalizeFollowUp(meta.followUp),
    },
  };
}

export function computeCoreReadiness(
  docs: Array<{ docType: string }>,
  naDocTypes: string[] = []
): VaultReadinessSummary {
  const presentTypes = new Set(docs.map((d) => normalizeDocType(d.docType)));
  const naSet = new Set(naDocTypes.map((d) => normalizeDocType(d)));
  const missingCoreTypes: CoreApplicationDocType[] = [];
  let readyCount = 0;
  let applicableCount = 0;

  for (const coreType of CORE_APPLICATION_DOC_TYPES) {
    if (naSet.has(coreType)) continue;
    applicableCount += 1;
    if (presentTypes.has(coreType)) {
      readyCount += 1;
    } else {
      missingCoreTypes.push(coreType);
    }
  }

  return {
    readyCount,
    applicableCount,
    totalCore: CORE_APPLICATION_DOC_TYPES.length,
    missingCoreTypes,
  };
}

export function getVaultFileSizeBytes(fileUrl?: string | null): number {
  if (!fileUrl) return 0;
  try {
    if (fileUrl.startsWith(STORAGE_PREFIX)) {
      const key = path.basename(fileUrl.slice(STORAGE_PREFIX.length));
      const storageRoot = getVaultStorageRoot();
      const resolved = path.resolve(storageRoot, key);
      if (resolved.startsWith(storageRoot + path.sep) && fs.existsSync(resolved)) {
        return fs.statSync(resolved).size;
      }
      return 0;
    }
    if (fileUrl.startsWith("data:")) {
      const idx = fileUrl.indexOf("base64,");
      if (idx !== -1) {
        const b64 = fileUrl.slice(idx + 7);
        const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
        return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
      }
    }
  } catch {
    return 0;
  }
  return 0;
}

/**
 * Strips raw base64 `data:...` blobs from document records before sending JSON API responses,
 * while preserving the exact `fileSizeBytes` count. Binary bytes are only served via
 * dedicated `/download` endpoints and internal AI/OCR readers.
 */
export function sanitizeDocForClient(doc: VaultDocRecord): VaultDocRecord {
  const computedSize =
    typeof doc.fileSizeBytes === "number" && doc.fileSizeBytes > 0
      ? doc.fileSizeBytes
      : getVaultFileSizeBytes(doc.fileUrl);
  const safeFileUrl =
    typeof doc.fileUrl === "string" && doc.fileUrl.startsWith("data:") ? "" : doc.fileUrl;
  return {
    ...doc,
    fileUrl: safeFileUrl,
    fileSizeBytes: computedSize,
  };
}

export function sanitizeProfileForClient(profile: VaultProfileRecord): VaultProfileRecord {
  return {
    ...profile,
    documents: Array.isArray(profile.documents)
      ? profile.documents.map(sanitizeDocForClient)
      : [],
  };
}

function extensionForMime(mimeType: string, fileName: string): string {
  const ext = path.extname(fileName).toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (ext && ext.length <= 6) return ext;
  switch (mimeType) {
    case "application/pdf":
      return ".pdf";
    case "image/jpeg":
    case "image/jpg":
      return ".jpg";
    case "image/png":
      return ".png";
    case "image/webp":
      return ".webp";
    case "application/msword":
      return ".doc";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return ".docx";
    default:
      return ".bin";
  }
}

function inferMimeFromFileName(fileName: string): string | null {
  const ext = path.extname(String(fileName || "")).toLowerCase();
  switch (ext) {
    case ".pdf":
      return "application/pdf";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".doc":
      return "application/msword";
    case ".docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case ".txt":
      return "text/plain";
    default:
      return null;
  }
}

export function saveVaultFileBuffer(params: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): { fileUrl: string; safeFileName: string; resolvedMimeType: string } {
  let mime = String(params.mimeType || "").toLowerCase().split(";")[0].trim();
  if (mime === "image/pjpeg") mime = "image/jpeg";
  if (mime === "image/x-png") mime = "image/png";
  if (!mime || mime === "application/octet-stream" || !ALLOWED_VAULT_MIME_TYPES.has(mime)) {
    const inferred = inferMimeFromFileName(params.fileName);
    if (inferred) {
      mime = inferred;
    }
  }
  if (!ALLOWED_VAULT_MIME_TYPES.has(mime)) {
    throw new Error(
      `Unsupported file type (${mime || "unknown"}) for "${params.fileName}". Allowed: PDF, JPG, PNG, WEBP, DOC, DOCX, TXT.`
    );
  }
  if (params.buffer.length === 0) {
    throw new Error(`Uploaded file "${params.fileName}" is empty (0 bytes).`);
  }
  if (params.buffer.length > MAX_VAULT_FILE_BYTES) {
    throw new Error(
      `"${params.fileName}" exceeds the maximum allowed size of ${MAX_VAULT_FILE_BYTES / (1024 * 1024)} MB.`
    );
  }

  const safeFileName = sanitizeFileName(params.fileName);

  // When running with PostgreSQL (e.g. Dokploy containers without a custom volume mount),
  // store documents durably as data URIs inside StudentVaultDoc.fileUrl so container redeploys NEVER wipe uploaded files.
  const storageMode = (process.env.VAULT_STORAGE_MODE || "").trim().toLowerCase();
  const useDbDurableStorage =
    storageMode === "db" ||
    (storageMode !== "disk" && Boolean(process.env.DATABASE_URL?.trim()));

  if (useDbDurableStorage) {
    return {
      fileUrl: `data:${mime};base64,${params.buffer.toString("base64")}`,
      safeFileName,
      resolvedMimeType: mime,
    };
  }

  const ext = extensionForMime(mime, safeFileName);
  const storageKey = `${crypto.randomUUID()}${ext}`;
  const storageRoot = getVaultStorageRoot();
  const targetPath = path.resolve(storageRoot, storageKey);

  if (!targetPath.startsWith(storageRoot + path.sep)) {
    throw new Error("Invalid storage path.");
  }

  fs.writeFileSync(targetPath, params.buffer);
  return {
    fileUrl: `${STORAGE_PREFIX}${storageKey}`,
    safeFileName,
    resolvedMimeType: mime,
  };
}

export function decodeBase64Payload(base64Input: string): {
  buffer: Buffer;
  detectedMime?: string;
} {
  let clean = String(base64Input || "").trim();
  let detectedMime: string | undefined;
  const dataUrlMatch = clean.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUrlMatch) {
    detectedMime = dataUrlMatch[1].toLowerCase().trim();
    clean = dataUrlMatch[2];
  }
  const buffer = Buffer.from(clean, "base64");
  return { buffer, detectedMime };
}

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export async function readVaultFileBuffer(fileUrl: string): Promise<Buffer> {
  if (!fileUrl) {
    throw new Error("Document file reference is missing.");
  }

  if (fileUrl.startsWith(STORAGE_PREFIX)) {
    const key = path.basename(fileUrl.slice(STORAGE_PREFIX.length));
    const storageRoot = getVaultStorageRoot();
    const resolved = path.resolve(storageRoot, key);
    if (!resolved.startsWith(storageRoot + path.sep)) {
      throw new Error("Access denied: invalid file path.");
    }
    if (!fs.existsSync(resolved)) {
      throw new Error("Stored document file could not be found on disk.");
    }
    return fs.readFileSync(resolved);
  }

  if (fileUrl.startsWith("data:")) {
    return decodeBase64Payload(fileUrl).buffer;
  }

  let parsed: URL;
  try {
    parsed = new URL(fileUrl);
  } catch {
    throw new Error("Invalid document URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS external document URLs are permitted.");
  }
  if (isPrivateOrDisallowedHost(parsed.hostname)) {
    throw new Error("Blocked external document host.");
  }

  const resp = await fetch(parsed.toString(), { redirect: "error" });
  if (!resp.ok) {
    throw new Error(`Failed to fetch remote document (HTTP ${resp.status}).`);
  }
  const arrayBuf = await resp.arrayBuffer();
  if (arrayBuf.byteLength > MAX_VAULT_FILE_BYTES) {
    throw new Error("Remote document exceeds maximum allowed size.");
  }
  return Buffer.from(arrayBuf);
}

export function deleteVaultFileFromDisk(fileUrl: string): void {
  if (!fileUrl || !fileUrl.startsWith(STORAGE_PREFIX)) return;
  try {
    const key = path.basename(fileUrl.slice(STORAGE_PREFIX.length));
    const storageRoot = getVaultStorageRoot();
    const resolved = path.resolve(storageRoot, key);
    if (resolved.startsWith(storageRoot + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch (err) {
    console.warn("[VaultStorage] Cleanup warning:", err);
  }
}

export function hashExtensionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateExtensionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `uhc_ext_${crypto.randomBytes(32).toString("hex")}`;
  return {
    rawToken,
    tokenHash: hashExtensionToken(rawToken),
  };
}

export function verifyTokenHashSafe(providedHash: string, storedHash: string): boolean {
  const a = Buffer.from(providedHash, "utf-8");
  const b = Buffer.from(storedHash, "utf-8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Local JSON fallback store (shared by backend fallback & local preview Express server)
interface FallbackVaultDb {
  profiles: VaultProfileRecord[];
  tokens: ExtensionTokenRecord[];
  releases: ExtensionReleaseRecord[];
}

function getFallbackDbPath(): string {
  const dir = path.resolve(process.cwd(), "data");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, "vault-store.json");
}

export function readFallbackVaultDb(): FallbackVaultDb {
  const dbPath = getFallbackDbPath();
  try {
    if (!fs.existsSync(dbPath)) {
      const initial: FallbackVaultDb = { profiles: [], tokens: [], releases: [] };
      fs.writeFileSync(dbPath, JSON.stringify(initial, null, 2), "utf-8");
      return initial;
    }
    const raw = fs.readFileSync(dbPath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<FallbackVaultDb>;
    return {
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      tokens: Array.isArray(parsed.tokens) ? parsed.tokens : [],
      releases: Array.isArray(parsed.releases) ? parsed.releases : [],
    };
  } catch (err) {
    console.warn("[VaultStore] Error reading fallback store:", err);
    return { profiles: [], tokens: [], releases: [] };
  }
}

export function writeFallbackVaultDb(data: FallbackVaultDb): void {
  const dbPath = getFallbackDbPath();
  const tempPath = `${dbPath}.tmp.${Date.now()}`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tempPath, dbPath);
  } catch (err) {
    console.error("[VaultStore] Error writing fallback store:", err);
    try {
      fs.writeFileSync(dbPath, JSON.stringify(data, null, 2), "utf-8");
    } catch (_e) {}
  }
}
