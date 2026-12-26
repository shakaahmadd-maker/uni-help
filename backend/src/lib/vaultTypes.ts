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
  studentVisible?: boolean;
}

export interface PortalAccessMeta {
  hasPin: boolean;
  pinUpdatedAt?: string | null;
  locked: boolean;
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
  portalUsername?: string;
  /** Decrypted password — populated ONLY in authenticated counselor/extension API responses, never stored in plaintext */
  portalPassword?: string;
  /** AES-256-GCM encrypted password stored at rest (`enc:v1:<iv>:<tag>:<cipher>`), stripped before sending to clients */
  portalPasswordEnc?: string;
  hasPortalPassword?: boolean;
  forwardedDate: string;
  deadline: string;
  appliedAt: string;
  attachedDocs: string[];
  missingDocs: string[];
  notes?: string;
  counselorName?: string;
  status: ApplicationStatus;
}

export interface CustomDocSlot {
  id: string;
  label: string;
  description?: string;
  acceptedFormats?: string;
}

export const CUSTOM_DOC_SLOT_ID_REGEX = /^CUSTOM_[A-Z0-9_]{2,48}$/;

export function normalizeCustomDocSlot(raw: any): CustomDocSlot | null {
  if (!raw || typeof raw !== "object") return null;
  const label = String(raw.label || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!label) return null;

  let id = String(raw.id || "")
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!id) {
    const slug = label
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 36);
    id = `CUSTOM_${slug || "DOC"}`;
  } else if (!id.startsWith("CUSTOM_")) {
    id = `CUSTOM_${id.slice(0, 40)}`;
  } else {
    id = id.slice(0, 55);
  }

  if (!CUSTOM_DOC_SLOT_ID_REGEX.test(id)) {
    const fallbackSlug = label
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32);
    id = `CUSTOM_${fallbackSlug.length >= 2 ? fallbackSlug : "DOCUMENT"}`;
  }

  const description =
    typeof raw.description === "string"
      ? raw.description.trim().replace(/\s+/g, " ").slice(0, 200)
      : "";
  const acceptedFormats =
    typeof raw.acceptedFormats === "string" && raw.acceptedFormats.trim()
      ? raw.acceptedFormats.trim().slice(0, 80)
      : "PDF, JPG, PNG, DOC, DOCX";

  return {
    id,
    label,
    description: description || undefined,
    acceptedFormats,
  };
}

export function normalizeCustomDocSlots(raw: any): CustomDocSlot[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: CustomDocSlot[] = [];
  for (const item of raw) {
    const normalized = normalizeCustomDocSlot(item);
    if (!normalized) continue;
    if (seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    result.push(normalized);
    if (result.length >= 30) break;
  }
  return result;
}

export interface TranscriptCourseEntry {
  id: string;
  semester?: string;
  courseCode?: string;
  courseTitle: string;
  credits?: string;
  grade?: string;
  marks?: string;
}

export interface ExtractedTranscriptData {
  institution?: string;
  degreeTitle?: string;
  major?: string;
  studentRegNo?: string;
  studyDates?: string;
  graduationDate?: string;
  overallCgpa?: string;
  overallPercentage?: string;
  maxGrade?: string;
  minPassingGrade?: string;
  gradingSystem?: string;
  totalCredits?: string;
  mediumOfInstruction?: string;
  notes?: string;
  rawOcrText?: string;
  sourceDocuments?: string[];
  extractedBy?: "quick-read" | "local-ocr" | "gemini" | "manual";
  extractedAt?: string;
  courses: TranscriptCourseEntry[];
}

export function normalizeTranscriptCourseEntry(raw: any): TranscriptCourseEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const courseTitle = String(raw.courseTitle || raw.title || raw.subject || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 180);
  if (!courseTitle) return null;
  const cleanStr = (v: any, max = 60) =>
    typeof v === "string" || typeof v === "number"
      ? String(v).trim().replace(/\s+/g, " ").slice(0, max)
      : "";
  return {
    id:
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id.trim().slice(0, 60)
        : `crs_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
    semester: cleanStr(raw.semester || raw.term, 60) || undefined,
    courseCode: cleanStr(raw.courseCode || raw.code, 40) || undefined,
    courseTitle,
    credits: cleanStr(raw.credits || raw.creditHours || raw.ects, 30) || undefined,
    grade: cleanStr(raw.grade || raw.letterGrade, 30) || undefined,
    marks: cleanStr(raw.marks || raw.score || raw.percentage, 40) || undefined,
  };
}

export function normalizeTranscriptData(raw: any): ExtractedTranscriptData | null {
  if (!raw || typeof raw !== "object") return null;
  const cleanStr = (v: any, max = 200) =>
    typeof v === "string" || typeof v === "number"
      ? String(v).trim().replace(/\s+/g, " ").slice(0, max)
      : "";

  const rawCourses = Array.isArray(raw.courses) ? raw.courses : [];
  const seen = new Set<string>();
  const courses: TranscriptCourseEntry[] = [];
  for (const item of rawCourses) {
    const c = normalizeTranscriptCourseEntry(item);
    if (!c) continue;
    const dedupeKey = `${(c.semester || "").toLowerCase()}|${(c.courseCode || "").toLowerCase()}|${c.courseTitle.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    courses.push(c);
    if (courses.length >= 250) break;
  }

  const institution = cleanStr(raw.institution, 200);
  const degreeTitle = cleanStr(raw.degreeTitle, 200);
  const major = cleanStr(raw.major, 160);
  const studentRegNo = cleanStr(raw.studentRegNo, 100);
  const studyDates = cleanStr(raw.studyDates, 120);
  const graduationDate = cleanStr(raw.graduationDate, 80);
  const overallCgpa = cleanStr(raw.overallCgpa, 60);
  const overallPercentage = cleanStr(raw.overallPercentage, 60);
  const maxGrade = cleanStr(raw.maxGrade, 30);
  const minPassingGrade = cleanStr(raw.minPassingGrade, 30);
  const gradingSystem = cleanStr(raw.gradingSystem, 120);
  const totalCredits = cleanStr(raw.totalCredits, 60);
  const mediumOfInstruction = cleanStr(raw.mediumOfInstruction, 100);
  const notes =
    typeof raw.notes === "string" ? raw.notes.trim().slice(0, 1500) : "";
  const rawOcrText =
    typeof raw.rawOcrText === "string" ? raw.rawOcrText.trim().slice(0, 14000) : "";

  const sourceDocuments: string[] = Array.isArray(raw.sourceDocuments)
    ? Array.from(
        new Set<string>(
          raw.sourceDocuments
            .map((s: unknown) => String(s || "").trim().slice(0, 180))
            .filter((s: string) => s.length > 0)
        )
      ).slice(0, 20)
    : [];

  const hasAny = Boolean(
    institution ||
      degreeTitle ||
      major ||
      studentRegNo ||
      studyDates ||
      graduationDate ||
      overallCgpa ||
      overallPercentage ||
      maxGrade ||
      minPassingGrade ||
      gradingSystem ||
      totalCredits ||
      mediumOfInstruction ||
      notes ||
      rawOcrText ||
      courses.length > 0
  );
  if (!hasAny) return null;

  const extractedBy: ExtractedTranscriptData["extractedBy"] =
    raw.extractedBy === "gemini" ||
    raw.extractedBy === "quick-read" ||
    raw.extractedBy === "local-ocr" ||
    raw.extractedBy === "manual"
      ? raw.extractedBy
      : undefined;

  return {
    ...(institution ? { institution } : {}),
    ...(degreeTitle ? { degreeTitle } : {}),
    ...(major ? { major } : {}),
    ...(studentRegNo ? { studentRegNo } : {}),
    ...(studyDates ? { studyDates } : {}),
    ...(graduationDate ? { graduationDate } : {}),
    ...(overallCgpa ? { overallCgpa } : {}),
    ...(overallPercentage ? { overallPercentage } : {}),
    ...(maxGrade ? { maxGrade } : {}),
    ...(minPassingGrade ? { minPassingGrade } : {}),
    ...(gradingSystem ? { gradingSystem } : {}),
    ...(totalCredits ? { totalCredits } : {}),
    ...(mediumOfInstruction ? { mediumOfInstruction } : {}),
    ...(notes ? { notes } : {}),
    ...(rawOcrText ? { rawOcrText } : {}),
    ...(sourceDocuments.length > 0 ? { sourceDocuments } : {}),
    ...(extractedBy ? { extractedBy } : {}),
    extractedAt:
      typeof raw.extractedAt === "string" && raw.extractedAt.trim()
        ? raw.extractedAt.trim().slice(0, 60)
        : new Date().toISOString(),
    courses,
  };
}

export function mergeTranscriptData(
  existing: ExtractedTranscriptData | null | undefined,
  incoming: ExtractedTranscriptData | null | undefined,
  overwrite = false
): ExtractedTranscriptData | null {
  const normExisting = normalizeTranscriptData(existing);
  const normIncoming = normalizeTranscriptData(incoming);
  if (!normIncoming) return normExisting;
  if (!normExisting) return normIncoming;

  const pick = (oldVal?: string, newVal?: string) => {
    const o = (oldVal || "").trim();
    const n = (newVal || "").trim();
    if (overwrite) return n || o || undefined;
    return o || n || undefined;
  };

  const mergedCourses =
    overwrite && normIncoming.courses.length > 0
      ? normIncoming.courses
      : [...normExisting.courses, ...normIncoming.courses];

  const mergedSources = Array.from(
    new Set([...(normExisting.sourceDocuments || []), ...(normIncoming.sourceDocuments || [])])
  );

  return normalizeTranscriptData({
    institution: pick(normExisting.institution, normIncoming.institution),
    degreeTitle: pick(normExisting.degreeTitle, normIncoming.degreeTitle),
    major: pick(normExisting.major, normIncoming.major),
    studentRegNo: pick(normExisting.studentRegNo, normIncoming.studentRegNo),
    studyDates: pick(normExisting.studyDates, normIncoming.studyDates),
    graduationDate: pick(normExisting.graduationDate, normIncoming.graduationDate),
    overallCgpa: pick(normExisting.overallCgpa, normIncoming.overallCgpa),
    overallPercentage: pick(normExisting.overallPercentage, normIncoming.overallPercentage),
    maxGrade: pick(normExisting.maxGrade, normIncoming.maxGrade),
    minPassingGrade: pick(normExisting.minPassingGrade, normIncoming.minPassingGrade),
    gradingSystem: pick(normExisting.gradingSystem, normIncoming.gradingSystem),
    totalCredits: pick(normExisting.totalCredits, normIncoming.totalCredits),
    mediumOfInstruction: pick(normExisting.mediumOfInstruction, normIncoming.mediumOfInstruction),
    notes: pick(normExisting.notes, normIncoming.notes),
    rawOcrText: normIncoming.rawOcrText || normExisting.rawOcrText,
    sourceDocuments: mergedSources,
    extractedBy: normIncoming.extractedBy || normExisting.extractedBy,
    extractedAt: normIncoming.extractedAt || new Date().toISOString(),
    courses: mergedCourses,
  });
}

export function applyTranscriptToProfileFields(
  profile: ExtractedStudentProfile,
  transcript: ExtractedTranscriptData | null | undefined,
  overwrite = false
): ExtractedStudentProfile {
  const norm = normalizeTranscriptData(transcript);
  if (!norm) return profile;
  const next: ExtractedStudentProfile = { ...profile };
  const setField = (key: keyof ExtractedStudentProfile, value?: string) => {
    const clean = String(value || "").trim();
    if (!clean) return;
    if (overwrite || !String(next[key] || "").trim()) {
      next[key] = clean;
    }
  };

  const isMasters = /\b(m\.?phil|master|msc|m\.sc|mba|ms\b|ma\b|postgraduate)\b/i.test(
    `${norm.degreeTitle || ""} ${norm.major || ""}`
  );
  const fullDegreeLabel = [norm.degreeTitle, norm.major]
    .filter((v) => v && v.trim())
    .reduce<string[]>((acc, item) => {
      if (!acc.some((x) => x.toLowerCase().includes(item!.toLowerCase()))) acc.push(item!);
      return acc;
    }, [])
    .join(" — ");

  const gradeSummary = norm.overallCgpa
    ? norm.maxGrade && !norm.overallCgpa.includes("/")
      ? `${norm.overallCgpa}/${norm.maxGrade}`
      : norm.overallCgpa
    : norm.overallPercentage || "";

  if (isMasters) {
    setField("mastersDegree", fullDegreeLabel);
    setField("mastersUniversity", norm.institution);
    setField("mastersCgpa", gradeSummary);
    setField("mastersDates", norm.studyDates);
  } else {
    setField("bachelorDegree", fullDegreeLabel);
    setField("bachelorUniversity", norm.institution);
    setField("cgpa", gradeSummary);
    setField("bachelorDates", norm.studyDates);
  }

  setField("creditHours", norm.totalCredits);
  const gradYearMatch = (norm.graduationDate || norm.studyDates || "").match(/\b(19\d{2}|20\d{2})\b(?!.*\b(19\d{2}|20\d{2})\b)/);
  if (gradYearMatch) {
    setField("graduationYear", gradYearMatch[1]);
  }
  if (norm.courses.length > 0) {
    const topSubjects = norm.courses
      .slice(0, 20)
      .map((c) => c.courseTitle)
      .join(", ");
    setField("mainSubjects", topSubjects);
  }
  return next;
}

export interface DocumentOcrRecord {
  docId: string;
  docType: string;
  slotLabel?: string;
  fileName: string;
  text: string;
  pagesProcessed?: number;
  avgConfidence?: number;
  engine?: "local-ocr" | "pdf-text" | "gemini";
  scannedAt: string;
}

export function normalizeDocumentOcrRecords(
  raw: any
): Record<string, DocumentOcrRecord> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, DocumentOcrRecord> = {};
  const entries = Object.entries(raw).slice(0, 40);
  for (const [key, val] of entries) {
    if (!val || typeof val !== "object") continue;
    const item = val as any;
    const docId = String(item.docId || key || "").trim().slice(0, 100);
    const text = String(item.text || "").trim().slice(0, 28_000);
    if (!docId || text.length < 10) continue;
    const rawEngine = String(item.engine || "").trim();
    const engine: DocumentOcrRecord["engine"] =
      rawEngine === "pdf-text" || rawEngine === "gemini" || rawEngine === "local-ocr"
        ? rawEngine
        : "local-ocr";
    out[docId] = {
      docId,
      docType: normalizeDocType(item.docType || "OTHER"),
      ...(typeof item.slotLabel === "string" && item.slotLabel.trim()
        ? { slotLabel: item.slotLabel.trim().slice(0, 120) }
        : {}),
      fileName: String(item.fileName || "document").trim().slice(0, 200),
      text,
      ...(typeof item.pagesProcessed === "number" && Number.isFinite(item.pagesProcessed)
        ? { pagesProcessed: Math.max(1, Math.min(100, Math.round(item.pagesProcessed))) }
        : {}),
      ...(typeof item.avgConfidence === "number" && Number.isFinite(item.avgConfidence)
        ? { avgConfidence: Math.max(0, Math.min(100, Math.round(item.avgConfidence))) }
        : {}),
      engine,
      scannedAt:
        typeof item.scannedAt === "string" && item.scannedAt.trim()
          ? item.scannedAt.trim()
          : new Date().toISOString(),
    };
  }
  return out;
}

export function mergeDocumentOcrRecords(
  existing: Record<string, DocumentOcrRecord> | undefined | null,
  incoming: DocumentOcrRecord[]
): Record<string, DocumentOcrRecord> {
  const base = normalizeDocumentOcrRecords(existing);
  for (const rec of incoming || []) {
    const cleanId = String(rec.docId || "").trim().slice(0, 100);
    const cleanText = String(rec.text || "").trim().slice(0, 28_000);
    if (!cleanId || cleanText.length < 10) continue;
    base[cleanId] = {
      docId: cleanId,
      docType: normalizeDocType(rec.docType || "OTHER"),
      ...(rec.slotLabel ? { slotLabel: String(rec.slotLabel).trim().slice(0, 120) } : {}),
      fileName: String(rec.fileName || "document").trim().slice(0, 200),
      text: cleanText,
      ...(typeof rec.pagesProcessed === "number" && Number.isFinite(rec.pagesProcessed)
        ? { pagesProcessed: Math.max(1, Math.min(100, Math.round(rec.pagesProcessed))) }
        : {}),
      ...(typeof rec.avgConfidence === "number" && Number.isFinite(rec.avgConfidence)
        ? { avgConfidence: Math.max(0, Math.min(100, Math.round(rec.avgConfidence))) }
        : {}),
      engine: rec.engine || "local-ocr",
      scannedAt: rec.scannedAt || new Date().toISOString(),
    };
  }
  return normalizeDocumentOcrRecords(base);
}

export interface VaultWorkspaceMeta {
  naDocTypes: string[];
  customDocSlots: CustomDocSlot[];
  applicationLogs: ApplicationLogEntry[];
  visaMilestones: VisaMilestones;
  timeline: CaseTimelineEntry[];
  followUp: FollowUpReminder | null;
  transcriptData?: ExtractedTranscriptData | null;
  documentOcrRecords?: Record<string, DocumentOcrRecord>;
  portalPinHash?: string | null;
  portalPinUpdatedAt?: string | null;
  portalLocked?: boolean;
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

export function normalizePortalUrl(raw?: string | null): string {
  const trimmed = String(raw || "").trim().slice(0, 1000);
  if (!trimmed) return "";
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  const candidate = hasExplicitScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
      return "";
    }
    return parsed.toString().slice(0, 1000);
  } catch {
    return "";
  }
}

const CREDENTIAL_ENC_PREFIX = "enc:v1:";
const EPHEMERAL_CREDENTIAL_SEED = crypto.randomBytes(32).toString("hex");

function getPortalCredentialKey(): Buffer {
  const secret =
    process.env.VAULT_CREDENTIAL_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    EPHEMERAL_CREDENTIAL_SEED;
  return crypto
    .createHash("sha256")
    .update(`unihelp-portal-cred-v1:${secret}`)
    .digest();
}

export function encryptPortalPassword(raw?: string | null): string {
  const clean = String(raw || "").trim().slice(0, 300);
  if (!clean) return "";
  if (clean.startsWith(CREDENTIAL_ENC_PREFIX)) return clean;
  const key = getPortalCredentialKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CREDENTIAL_ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptPortalPassword(enc?: string | null): string {
  const raw = String(enc || "").trim();
  if (!raw) return "";
  if (!raw.startsWith(CREDENTIAL_ENC_PREFIX)) {
    // Legacy plaintext fallback (re-encrypted on next write)
    return raw.slice(0, 300);
  }
  const rest = raw.slice(CREDENTIAL_ENC_PREFIX.length);
  const parts = rest.split(":");
  if (parts.length !== 3) return "";
  try {
    const [ivHex, tagHex, dataHex] = parts;
    const key = getPortalCredentialKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return "";
  }
}

export function sanitizeApplicationLogForCounselor(entry: ApplicationLogEntry): ApplicationLogEntry {
  const { portalPasswordEnc, ...rest } = entry;
  const decrypted = portalPasswordEnc
    ? decryptPortalPassword(portalPasswordEnc)
    : typeof entry.portalPassword === "string"
    ? entry.portalPassword
    : "";
  return {
    ...rest,
    portalUsername: typeof entry.portalUsername === "string" ? entry.portalUsername : "",
    portalPassword: decrypted,
    hasPortalPassword: Boolean(portalPasswordEnc || decrypted),
  };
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

  let portalPasswordEnc = "";
  if (typeof entry?.portalPassword === "string") {
    portalPasswordEnc = entry.portalPassword.trim()
      ? encryptPortalPassword(entry.portalPassword)
      : "";
  } else if (typeof entry?.portalPasswordEnc === "string" && entry.portalPasswordEnc.trim()) {
    portalPasswordEnc = entry.portalPasswordEnc.trim().startsWith(CREDENTIAL_ENC_PREFIX)
      ? entry.portalPasswordEnc.trim()
      : encryptPortalPassword(entry.portalPasswordEnc);
  }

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
    portalUrl: normalizePortalUrl(entry?.portalUrl),
    portalUsername:
      typeof entry?.portalUsername === "string" ? entry.portalUsername.trim().slice(0, 200) : "",
    ...(portalPasswordEnc ? { portalPasswordEnc } : {}),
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
    studentVisible: entry.studentVisible === false ? false : true,
  };
}

export interface VaultReadinessSummary {
  readyCount: number;
  applicableCount: number;
  totalCore: number;
  missingCoreTypes: string[];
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
  naDocTypes?: string[];
  customDocSlots?: CustomDocSlot[];
  applicationLogs?: ApplicationLogEntry[];
  visaMilestones?: VisaMilestones;
  timeline?: CaseTimelineEntry[];
  followUp?: FollowUpReminder | null;
  transcriptData?: ExtractedTranscriptData | null;
  documentOcrRecords?: Record<string, DocumentOcrRecord>;
  readiness?: VaultReadinessSummary;
  portalAccess?: PortalAccessMeta;
  portalPinHash?: string | null;
  portalPinUpdatedAt?: string | null;
  portalLocked?: boolean;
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

export function normalizeDocType(raw?: string): string {
  const upper = String(raw || "OTHER").toUpperCase().trim().replace(/[\s-]+/g, "_");
  if ((VAULT_DOC_TYPES as readonly string[]).includes(upper)) {
    return upper as VaultDocType;
  }
  if (CUSTOM_DOC_SLOT_ID_REGEX.test(upper)) {
    return upper;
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
  const naSet = new Set<string>();
  for (const item of rawNa) {
    if (typeof item === "string" && item.trim()) {
      naSet.add(normalizeDocType(item));
    }
  }

  const customDocSlots = normalizeCustomDocSlots(meta.customDocSlots);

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
    customDocSlots,
    applicationLogs,
    visaMilestones: normalizeVisaMilestones(meta.visaMilestones),
    timeline,
    followUp: normalizeFollowUp(meta.followUp),
    transcriptData: normalizeTranscriptData(meta.transcriptData),
    documentOcrRecords: normalizeDocumentOcrRecords(meta.documentOcrRecords),
    portalPinHash:
      typeof meta.portalPinHash === "string" && meta.portalPinHash.trim()
        ? meta.portalPinHash.trim()
        : null,
    portalPinUpdatedAt:
      typeof meta.portalPinUpdatedAt === "string" && meta.portalPinUpdatedAt.trim()
        ? meta.portalPinUpdatedAt.trim()
        : null,
    portalLocked: Boolean(meta.portalLocked),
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
      customDocSlots: normalizeCustomDocSlots(meta.customDocSlots),
      applicationLogs: meta.applicationLogs.map((l) => normalizeApplicationLogEntry(l)).slice(0, 200),
      visaMilestones: normalizeVisaMilestones(meta.visaMilestones),
      timeline: (meta.timeline || [])
        .map((t) => normalizeTimelineEntry(t))
        .filter((t): t is CaseTimelineEntry => Boolean(t))
        .slice(0, 200),
      followUp: normalizeFollowUp(meta.followUp),
      transcriptData: normalizeTranscriptData(meta.transcriptData),
      documentOcrRecords: normalizeDocumentOcrRecords(meta.documentOcrRecords),
      portalPinHash: meta.portalPinHash || null,
      portalPinUpdatedAt: meta.portalPinUpdatedAt || null,
      portalLocked: Boolean(meta.portalLocked),
    },
  };
}

export function computeCoreReadiness(
  docs: Array<{ docType: string }>,
  naDocTypes: string[] = [],
  customDocSlots: CustomDocSlot[] = []
): VaultReadinessSummary {
  const presentTypes = new Set(docs.map((d) => normalizeDocType(d.docType)));
  const naSet = new Set(naDocTypes.map((d) => normalizeDocType(d)));
  const validCustomSlots = normalizeCustomDocSlots(customDocSlots);
  const allRequiredSlots: string[] = [
    ...CORE_APPLICATION_DOC_TYPES,
    ...validCustomSlots.map((s) => s.id),
  ];

  const missingCoreTypes: string[] = [];
  let readyCount = 0;
  let applicableCount = 0;

  for (const slotId of allRequiredSlots) {
    if (naSet.has(slotId)) continue;
    applicableCount += 1;
    if (presentTypes.has(slotId)) {
      readyCount += 1;
    } else {
      missingCoreTypes.push(slotId);
    }
  }

  return {
    readyCount,
    applicableCount,
    totalCore: allRequiredSlots.length,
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
  const {
    portalPinHash: _hiddenPinHash,
    portalPinUpdatedAt: rawPinUpdatedAt,
    portalLocked: rawPortalLocked,
    ...rest
  } = profile;
  const portalAccess: PortalAccessMeta = profile.portalAccess || {
    hasPin: Boolean(_hiddenPinHash),
    pinUpdatedAt: rawPinUpdatedAt || null,
    locked: Boolean(rawPortalLocked),
  };
  return {
    ...rest,
    portalAccess,
    applicationLogs: Array.isArray(profile.applicationLogs)
      ? profile.applicationLogs.map(sanitizeApplicationLogForCounselor)
      : [],
    documents: Array.isArray(profile.documents)
      ? profile.documents.map(sanitizeDocForClient)
      : [],
  };
}

// ==========================================
// STUDENT PORTAL ACCESS PIN & SESSION TOKENS
// ==========================================
const EPHEMERAL_STUDENT_SECRET = crypto.randomBytes(32).toString("hex");

function getStudentPortalSigningSecret(): string {
  return process.env.JWT_SECRET?.trim() || EPHEMERAL_STUDENT_SECRET;
}

export function generateStudentPortalPin(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashStudentPortalPin(pin: string): string {
  const clean = String(pin || "").trim();
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(clean, salt, 32).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyStudentPortalPin(pin: string, storedHash?: string | null): boolean {
  if (!storedHash || !storedHash.includes(":")) return false;
  const clean = String(pin || "").trim();
  if (!clean || clean.length < 4 || clean.length > 32) return false;
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(clean, salt, 32);
    const expected = Buffer.from(keyHex, "hex");
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface StudentPortalTokenPayload {
  profileId: string;
  studentId: string;
  pinUpdatedAt: string;
}

export function signStudentPortalToken(payload: StudentPortalTokenPayload): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({
      scope: "student_portal",
      profileId: payload.profileId,
      studentId: payload.studentId,
      pinUpdatedAt: payload.pinUpdatedAt,
      exp: Math.floor(Date.now() / 1000) + 24 * 60 * 60, // 24 hours
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getStudentPortalSigningSecret())
    .update(`${header}.${body}`)
    .digest("base64url");
  return `${header}.${body}.${sig}`;
}

export function verifyStudentPortalToken(token: string): StudentPortalTokenPayload | null {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = crypto
      .createHmac("sha256", getStudentPortalSigningSecret())
      .update(`${header}.${body}`)
      .digest("base64url");
    const a = Buffer.from(sig, "utf-8");
    const b = Buffer.from(expected, "utf-8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf-8"));
    if (decoded.scope !== "student_portal") return null;
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    if (!decoded.profileId || !decoded.studentId || !decoded.pinUpdatedAt) return null;
    return {
      profileId: String(decoded.profileId),
      studentId: String(decoded.studentId),
      pinUpdatedAt: String(decoded.pinUpdatedAt),
    };
  } catch {
    return null;
  }
}

export interface StudentPortalApplicationItem {
  id: string;
  university: string;
  program: string;
  country: string;
  intake: string;
  portalType: string;
  forwardedDate: string;
  deadline: string;
  appliedAt: string;
  status: ApplicationStatus;
}

export interface StudentPortalTimelineItem {
  id: string;
  tag: CaseTimelineTag;
  text: string;
  createdAt: string;
  author: string;
}

export interface StudentPortalProfileReview {
  fullName: string;
  surname: string;
  givenNames: string;
  dob: string;
  placeOfBirth: string;
  gender: string;
  nationality: string;
  passportNumber: string;
  passportExpiry: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  targetDegree: string;
  bachelorDegree: string;
  bachelorUniversity: string;
  bachelorDates: string;
  cgpa: string;
  graduationYear: string;
  mastersDegree: string;
  mastersUniversity: string;
  highSchool: string;
  matricSsc: string;
  ieltsOverall: string;
  ieltsBands: string;
  otherTestScores: string;
}

export interface StudentPortalDashboardPayload {
  id: string;
  studentId: string;
  fullName: string;
  email: string;
  phone: string;
  status: "draft" | "verified";
  updatedAt: string;
  readiness: VaultReadinessSummary;
  naDocTypes: string[];
  customDocSlots: CustomDocSlot[];
  visaMilestones: VisaMilestones;
  followUp: FollowUpReminder | null;
  applications: StudentPortalApplicationItem[];
  timeline: StudentPortalTimelineItem[];
  documents: Array<{
    id: string;
    docType: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    uploadedBy: string;
    uploadedAt: string;
  }>;
  profile: StudentPortalProfileReview;
}

export function buildStudentPortalPayload(
  profile: VaultProfileRecord
): StudentPortalDashboardPayload {
  const safeDocs = (profile.documents || []).map((d) => {
    const clean = sanitizeDocForClient(d);
    return {
      id: clean.id,
      docType: clean.docType,
      fileName: clean.fileName,
      mimeType: clean.mimeType,
      fileSizeBytes: clean.fileSizeBytes || 0,
      uploadedBy: clean.uploadedBy,
      uploadedAt: clean.uploadedAt,
    };
  });

  const naDocTypes = Array.isArray(profile.naDocTypes) ? profile.naDocTypes : [];
  const customDocSlots = normalizeCustomDocSlots(profile.customDocSlots);
  const readiness =
    profile.readiness || computeCoreReadiness(safeDocs, naDocTypes, customDocSlots);

  const applications: StudentPortalApplicationItem[] = (profile.applicationLogs || []).map((a) => ({
    id: a.id,
    university: a.university,
    program: a.program || "",
    country: a.country || "",
    intake: a.intake || "",
    portalType: a.portalType || "",
    forwardedDate: a.forwardedDate || a.appliedAt.slice(0, 10),
    deadline: a.deadline || "",
    appliedAt: a.appliedAt,
    status: normalizeApplicationStatus(a.status),
  }));

  // Strictly filter out internal-only counselor notes and mask staff emails
  const timeline: StudentPortalTimelineItem[] = (profile.timeline || [])
    .filter((t) => t.studentVisible !== false)
    .map((t) => {
      const rawAuthor = (t.author || "").trim();
      const safeAuthor =
        !rawAuthor || rawAuthor.includes("@") || rawAuthor.toLowerCase() === "counselor"
          ? "Uni Help Counselor"
          : rawAuthor;
      return {
        id: t.id,
        tag: normalizeTimelineTag(t.tag),
        text: t.text,
        createdAt: t.createdAt,
        author: safeAuthor,
      };
    });

  const ej = normalizeExtractedJson(profile.extractedJson, {
    fullName: profile.fullName,
    email: profile.email,
    phone: profile.phone,
  });

  return {
    id: profile.id,
    studentId: profile.studentId,
    fullName: profile.fullName,
    email: profile.email || ej.email || "",
    phone: profile.phone || ej.phone || "",
    status: profile.status === "verified" ? "verified" : "draft",
    updatedAt: profile.updatedAt,
    readiness,
    naDocTypes,
    customDocSlots,
    visaMilestones: normalizeVisaMilestones(profile.visaMilestones),
    followUp: normalizeFollowUp(profile.followUp),
    applications,
    timeline,
    documents: safeDocs,
    profile: {
      fullName: ej.fullName || profile.fullName,
      surname: ej.surname,
      givenNames: ej.givenNames,
      dob: ej.dob,
      placeOfBirth: ej.placeOfBirth,
      gender: ej.gender,
      nationality: ej.nationality,
      passportNumber: ej.passportNumber,
      passportExpiry: ej.passportExpiry,
      email: ej.email || profile.email || "",
      phone: ej.phone || profile.phone || "",
      address: ej.address,
      city: ej.city,
      postalCode: ej.postalCode,
      country: ej.country,
      targetDegree: ej.targetDegree,
      bachelorDegree: ej.bachelorDegree,
      bachelorUniversity: ej.bachelorUniversity,
      bachelorDates: ej.bachelorDates,
      cgpa: ej.cgpa,
      graduationYear: ej.graduationYear,
      mastersDegree: ej.mastersDegree,
      mastersUniversity: ej.mastersUniversity,
      highSchool: ej.highSchool,
      matricSsc: ej.matricSsc,
      ieltsOverall: ej.ieltsOverall,
      ieltsBands: ej.ieltsBands,
      otherTestScores: ej.otherTestScores,
    },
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
