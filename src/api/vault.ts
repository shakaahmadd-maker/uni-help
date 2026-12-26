import { apiRequest, getApiBase, getAuthToken } from "./client";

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
  country?: string;
  intake?: string;
  portalType?: string;
  portalUrl: string;
  portalUsername?: string;
  portalPassword?: string;
  hasPortalPassword?: boolean;
  forwardedDate?: string;
  deadline?: string;
  appliedAt: string;
  attachedDocs: string[];
  missingDocs: string[];
  notes?: string;
  counselorName?: string;
  status: ApplicationStatus | "in_progress" | "submitted" | "offer_received";
}

export interface CustomDocSlot {
  id: string;
  label: string;
  description?: string;
  acceptedFormats?: string;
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

export interface SkippedScannedDocInfo {
  docId?: string;
  docType: string;
  fileName: string;
  mimeType: string;
}

export type DocumentReadMode = "cv" | "transcript" | "cv_and_transcript" | "all";

export interface VaultReadinessSummary {
  readyCount: number;
  applicableCount: number;
  totalCore: number;
  missingCoreTypes: string[];
}

export const VAULT_DOC_TYPE_META: Record<
  VaultDocType,
  { label: string; description: string; acceptedFormats: string }
> = {
  PASSPORT: {
    label: "Passport",
    description: "Bio-data page scan (authoritative for legal name, DOB, passport number & expiry)",
    acceptedFormats: "PDF, JPG, PNG",
  },
  MATRIC_SSC: {
    label: "Matric (SSC)",
    description: "Secondary School Certificate (Matric / 10th / O-Level) marksheet and certificate",
    acceptedFormats: "PDF, JPG, PNG",
  },
  INTER_HSSC: {
    label: "Inter (HSSC)",
    description: "Higher Secondary School Certificate (Inter / FSc / FA / ICS / 12th / A-Level) marksheet and certificate",
    acceptedFormats: "PDF, JPG, PNG",
  },
  TRANSCRIPT: {
    label: "Academic Transcript",
    description: "Official university / college semester grade sheets and CGPA summary",
    acceptedFormats: "PDF, JPG, PNG",
  },
  DEGREE: {
    label: "Degree Certificate",
    description: "Bachelor's, Master's, or High School graduation certificate",
    acceptedFormats: "PDF, JPG, PNG",
  },
  IELTS: {
    label: "IELTS / English Test",
    description: "Official IELTS, TOEFL, PTE, or Duolingo score report with sub-bands",
    acceptedFormats: "PDF, JPG, PNG",
  },
  CV: {
    label: "Curriculum Vitae (CV)",
    description: "Updated academic or professional resume with contact & employment timeline",
    acceptedFormats: "PDF, DOC, DOCX",
  },
  SOP: {
    label: "Statement of Purpose",
    description: "Personal statement or motivation letter for target university program",
    acceptedFormats: "PDF, DOC, DOCX",
  },
  LOR: {
    label: "Letter of Recommendation",
    description: "Academic or employer reference letter on official letterhead",
    acceptedFormats: "PDF, DOC, DOCX, JPG",
  },
  EXPERIENCE_LETTER: {
    label: "Experience Letter",
    description: "Employment verification letter confirming job title, duties, and dates",
    acceptedFormats: "PDF, JPG, PNG",
  },
  BANK_STATEMENT: {
    label: "Bank Statement / Funding",
    description: "Blocked account, sponsor statement, or scholarship financial proof",
    acceptedFormats: "PDF, JPG, PNG",
  },
  OTHER: {
    label: "Other Supporting File",
    description: "APS certificate, portfolio, birth certificate, or additional evidence",
    acceptedFormats: "PDF, JPG, PNG, DOC, DOCX",
  },
};

export function getVaultDocTypeLabel(
  docType: string,
  customDocSlots?: CustomDocSlot[]
): string {
  const upper = String(docType || "").toUpperCase().trim();
  const builtIn = VAULT_DOC_TYPE_META[upper as VaultDocType];
  if (builtIn) return builtIn.label;
  const custom = (customDocSlots || []).find((s) => s.id.toUpperCase() === upper);
  if (custom) return custom.label;
  if (upper.startsWith("CUSTOM_")) {
    return upper
      .slice(7)
      .split("_")
      .filter(Boolean)
      .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
      .join(" ");
  }
  return docType || "Other";
}

export function createCustomDocSlotId(label: string, existingIds: string[] = []): string {
  const baseSlug = String(label || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 34);
  const safeBase = `CUSTOM_${baseSlug.length >= 2 ? baseSlug : "DOC"}`;
  const existingSet = new Set(existingIds.map((id) => id.toUpperCase()));
  if (!existingSet.has(safeBase)) return safeBase;
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${safeBase.slice(0, 44)}_${i}`;
    if (!existingSet.has(candidate)) return candidate;
  }
  return `${safeBase.slice(0, 38)}_${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

export function normalizeSafePortalUrl(raw?: string | null): string {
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

export function getPortalUrlDisplayHost(raw?: string | null): string {
  const safe = normalizeSafePortalUrl(raw);
  if (!safe) return "";
  try {
    const parsed = new URL(safe);
    return parsed.hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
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

export interface StudentVaultDocItem {
  id: string;
  profileId?: string;
  docType: string;
  fileName: string;
  mimeType: string;
  fileUrl?: string;
  fileSizeBytes?: number;
  uploadedBy: "student" | "counselor" | string;
  uploadedAt: string;
}

export interface StudentVaultSummary {
  id: string;
  studentId: string;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  status: "draft" | "verified";
  docCount: number;
  readiness?: VaultReadinessSummary;
  naDocTypes?: string[];
  applicationCount?: number;
  portalAccess?: PortalAccessMeta;
  updatedAt: string;
}

export interface StudentVaultProfileDetail {
  id: string;
  studentId: string;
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
  status: "draft" | "verified";
  updatedAt: string;
  documents: StudentVaultDocItem[];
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

export interface StudentPortalDashboardData {
  id: string;
  studentId: string;
  fullName: string;
  email: string;
  phone: string;
  status: "draft" | "verified";
  updatedAt: string;
  readiness: VaultReadinessSummary;
  naDocTypes: string[];
  customDocSlots?: CustomDocSlot[];
  visaMilestones: VisaMilestones;
  followUp: FollowUpReminder | null;
  applications: StudentPortalApplicationItem[];
  timeline: StudentPortalTimelineItem[];
  documents: StudentVaultDocItem[];
  profile: StudentPortalProfileReview;
}

export interface ExtensionApiTokenItem {
  id: string;
  label: string;
  counselorName: string;
  createdAt: string;
  lastUsedAt?: string | null;
  isActive: boolean;
}

export interface ExtensionReleaseItem {
  id: string;
  version: string;
  fileName: string;
  fileSizeBytes: number;
  changelog?: string | null;
  isLatest: boolean;
  uploadedBy?: string | null;
  createdAt: string;
  downloadUrl?: string;
}

export function resolveFileMimeType(file: File): string {
  const raw = (file.type || "").toLowerCase().split(";")[0].trim();
  if (raw && raw !== "application/octet-stream") {
    if (raw === "image/pjpeg") return "image/jpeg";
    if (raw === "image/x-png") return "image/png";
    return raw;
  }
  const lower = (file.name || "").toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".doc")) return "application/msword";
  if (lower.endsWith(".docx"))
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Could not read file "${file.name}"`));
    reader.readAsDataURL(file);
  });
}

export const vaultApi = {
  // Counselor / Admin Endpoints
  async listProfiles(): Promise<StudentVaultSummary[]> {
    return apiRequest<StudentVaultSummary[]>("/api/admin/vault", { method: "GET" });
  },

  async createProfile(payload: {
    studentId: string;
    fullName: string;
    email?: string;
    phone?: string;
  }): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>("/api/admin/vault", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async bulkCreateProfiles(
    students: Array<{
      studentId: string;
      fullName: string;
      email?: string;
      phone?: string;
      extractedJson?: Partial<ExtractedStudentProfile>;
    }>
  ): Promise<{ importedCount: number; profiles: StudentVaultSummary[] }> {
    return apiRequest<{ importedCount: number; profiles: StudentVaultSummary[] }>(
      "/api/admin/vault/bulk",
      {
        method: "POST",
        body: JSON.stringify({ students }),
      }
    );
  },

  async getProfile(
    id: string,
    query?: { name?: string; email?: string; phone?: string }
  ): Promise<StudentVaultProfileDetail> {
    const params = new URLSearchParams();
    if (query?.name) params.set("name", query.name);
    if (query?.email) params.set("email", query.email);
    if (query?.phone) params.set("phone", query.phone);
    const qs = params.toString() ? `?${params.toString()}` : "";
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(id)}${qs}`,
      { method: "GET" }
    );
  },

  async saveProfile(
    id: string,
    payload: {
      fullName?: string;
      email?: string | null;
      phone?: string | null;
      status?: "draft" | "verified";
      extractedJson?: ExtractedStudentProfile;
      naDocTypes?: string[];
      customDocSlots?: CustomDocSlot[];
      applicationLogs?: ApplicationLogEntry[];
      visaMilestones?: VisaMilestones;
      timeline?: CaseTimelineEntry[];
      followUp?: FollowUpReminder | null;
    }
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    );
  },

  async uploadCounselorDocuments(
    id: string,
    files: Array<{
      docType: string;
      fileName: string;
      mimeType: string;
      base64Data: string;
    }>,
    profileMeta?: { fullName?: string; email?: string; phone?: string }
  ): Promise<{ uploaded: StudentVaultDocItem[]; profile: StudentVaultProfileDetail }> {
    const sanitizedFiles = files.map((f) => ({
      ...f,
      fileName: (f.fileName || "document").slice(0, 190),
      mimeType: (f.mimeType || "application/octet-stream").slice(0, 120),
    }));
    const safeMeta: Record<string, string> = {};
    if (profileMeta?.fullName && profileMeta.fullName.trim()) {
      safeMeta.fullName = profileMeta.fullName.trim().slice(0, 150);
    }
    if (profileMeta?.email && profileMeta.email.trim()) {
      safeMeta.email = profileMeta.email.trim().slice(0, 150);
    }
    if (profileMeta?.phone && profileMeta.phone.trim()) {
      safeMeta.phone = profileMeta.phone.trim().slice(0, 120);
    }
    return apiRequest<{ uploaded: StudentVaultDocItem[]; profile: StudentVaultProfileDetail }>(
      `/api/admin/vault/${encodeURIComponent(id)}/documents`,
      {
        method: "POST",
        body: JSON.stringify({ files: sanitizedFiles, ...safeMeta }),
      }
    );
  },

  async updateCounselorDocument(
    studentId: string,
    docId: string,
    updates: { docType?: string; fileName?: string }
  ): Promise<{ document: StudentVaultDocItem; profile: StudentVaultProfileDetail }> {
    return apiRequest<{ document: StudentVaultDocItem; profile: StudentVaultProfileDetail }>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/documents/${encodeURIComponent(docId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(updates),
      }
    );
  },

  async addApplicationLog(
    studentId: string,
    entry: {
      university: string;
      program?: string;
      country?: string;
      intake?: string;
      portalType?: string;
      portalUrl?: string;
      portalUsername?: string;
      portalPassword?: string;
      forwardedDate?: string;
      deadline?: string;
      attachedDocs?: string[];
      missingDocs?: string[];
      notes?: string;
      status?: ApplicationStatus;
    }
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/applications`,
      {
        method: "POST",
        body: JSON.stringify(entry),
      }
    );
  },

  async updateApplicationLog(
    studentId: string,
    logId: string,
    patch: Partial<{
      university: string;
      program: string;
      country: string;
      intake: string;
      portalType: string;
      portalUrl: string;
      portalUsername: string;
      portalPassword: string;
      forwardedDate: string;
      deadline: string;
      notes: string;
      status: ApplicationStatus;
    }>
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/applications/${encodeURIComponent(logId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      }
    );
  },

  async deleteApplicationLog(
    studentId: string,
    logId: string
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/applications/${encodeURIComponent(logId)}`,
      { method: "DELETE" }
    );
  },

  async bulkAddApplicationLogs(
    studentId: string,
    applications: Array<{
      university: string;
      program?: string;
      country?: string;
      intake?: string;
      portalType?: string;
      portalUrl?: string;
      portalUsername?: string;
      portalPassword?: string;
      deadline?: string;
      notes?: string;
      status?: ApplicationStatus;
    }>
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/applications/bulk`,
      {
        method: "POST",
        body: JSON.stringify({ applications }),
      }
    );
  },

  async batchUpdateApplicationLogs(
    studentId: string,
    payload: {
      logIds: string[];
      action: "status" | "delete" | "portal";
      status?: ApplicationStatus;
      portalUrl?: string;
      portalType?: string;
      portalUsername?: string;
      portalPassword?: string;
    }
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/applications/bulk`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    );
  },

  async addTimelineNote(
    studentId: string,
    payload: { tag: CaseTimelineTag; text: string; studentVisible?: boolean }
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/timeline`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  },

  async manageStudentPortalPin(
    studentId: string,
    action: "generate" | "lock" | "unlock" = "generate"
  ): Promise<{
    pin?: string;
    portalAccess: PortalAccessMeta;
    profile: StudentVaultProfileDetail;
  }> {
    return apiRequest<{
      pin?: string;
      portalAccess: PortalAccessMeta;
      profile: StudentVaultProfileDetail;
    }>(`/api/admin/vault/${encodeURIComponent(studentId)}/portal-pin`, {
      method: "POST",
      body: JSON.stringify({ action }),
    });
  },

  async deleteCounselorDocument(
    studentId: string,
    docId: string
  ): Promise<{ deletedId: string; profile?: StudentVaultProfileDetail | null }> {
    return apiRequest<{ deletedId: string; profile?: StudentVaultProfileDetail | null }>(
      `/api/admin/vault/${encodeURIComponent(studentId)}/documents/${encodeURIComponent(docId)}`,
      { method: "DELETE" }
    );
  },

  async extractWithGemini(
    id: string,
    options?: { mode?: DocumentReadMode }
  ): Promise<{
    profile: StudentVaultProfileDetail;
    documentsProcessed: number;
    transcriptExtracted?: boolean;
    transcriptCoursesCount?: number;
  }> {
    return apiRequest(
      `/api/admin/vault/${encodeURIComponent(id)}/extract`,
      {
        method: "POST",
        body: JSON.stringify({ mode: options?.mode || "all" }),
      }
    );
  },

  async quickReadDocuments(
    id: string,
    options?: {
      overwrite?: boolean;
      mode?: "cv" | "transcript" | "cv_and_transcript";
      useAiForScannedTranscript?: boolean;
    }
  ): Promise<{
    profile: StudentVaultProfileDetail;
    documentsProcessed: number;
    fieldsExtracted: number;
    fieldsUpdated: string[];
    skippedScannedFiles: string[];
    skippedScannedDocs?: SkippedScannedDocInfo[];
    transcriptExtracted?: boolean;
    transcriptCoursesCount?: number;
    usedGeminiForTranscript?: boolean;
    mode?: string;
  }> {
    return apiRequest(
      `/api/admin/vault/${encodeURIComponent(id)}/quick-read`,
      {
        method: "POST",
        body: JSON.stringify({
          overwrite: Boolean(options?.overwrite),
          mode: options?.mode || "cv_and_transcript",
          useAiForScannedTranscript: options?.useAiForScannedTranscript !== false,
        }),
      }
    );
  },

  async ingestOcrTexts(
    id: string,
    payload: {
      mode?: "cv" | "transcript" | "cv_and_transcript" | "document" | "all";
      overwrite?: boolean;
      documents: Array<{
        docId?: string;
        docType: string;
        slotLabel?: string;
        fileName: string;
        mimeType?: string;
        pagesProcessed?: number;
        avgConfidence?: number;
        engine?: "local-ocr" | "pdf-text" | "gemini";
        text: string;
      }>;
    }
  ): Promise<{
    profile: StudentVaultProfileDetail;
    documentsProcessed: number;
    ocrSavedCount?: number;
    totalOcrDocsSaved?: number;
    fieldsExtracted: number;
    fieldsUpdated: string[];
    transcriptExtracted?: boolean;
    transcriptCoursesCount?: number;
    mode?: string;
  }> {
    return apiRequest(
      `/api/admin/vault/${encodeURIComponent(id)}/ingest-ocr`,
      {
        method: "POST",
        body: JSON.stringify({
          mode: payload.mode || "cv_and_transcript",
          overwrite: Boolean(payload.overwrite),
          documents: payload.documents,
        }),
      }
    );
  },

  async saveTranscriptData(
    id: string,
    transcriptData: ExtractedTranscriptData | null,
    syncToProfile = true
  ): Promise<StudentVaultProfileDetail> {
    return apiRequest<StudentVaultProfileDetail>(
      `/api/admin/vault/${encodeURIComponent(id)}/transcript`,
      {
        method: "PUT",
        body: JSON.stringify({ transcriptData, syncToProfile }),
      }
    );
  },

  async fetchCounselorDocumentBlob(docId: string): Promise<{ blob: Blob; contentType: string }> {
    const token = getAuthToken();
    const base = getApiBase();
    const resp = await fetch(
      `${base}/api/admin/vault/documents/${encodeURIComponent(docId)}/download`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!resp.ok) {
      throw new Error(`Could not load document (HTTP ${resp.status})`);
    }
    const contentType = resp.headers.get("Content-Type") || "application/octet-stream";
    const blob = await resp.blob();
    return { blob, contentType };
  },

  // Extension API Tokens Management
  async listExtensionTokens(): Promise<ExtensionApiTokenItem[]> {
    return apiRequest<ExtensionApiTokenItem[]>("/api/admin/extension-tokens", {
      method: "GET",
    });
  },

  async createExtensionToken(payload: {
    counselorName: string;
    label: string;
  }): Promise<{ token: string; record: ExtensionApiTokenItem }> {
    return apiRequest<{ token: string; record: ExtensionApiTokenItem }>(
      "/api/admin/extension-tokens",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  },

  async revokeExtensionToken(id: string): Promise<{ id: string; isActive: boolean }> {
    return apiRequest<{ id: string; isActive: boolean }>(
      `/api/admin/extension-tokens/${encodeURIComponent(id)}/revoke`,
      { method: "POST" }
    );
  },

  // Chrome Extension Releases Distribution
  async listExtensionReleases(): Promise<ExtensionReleaseItem[]> {
    return apiRequest<ExtensionReleaseItem[]>("/api/admin/extension/releases", {
      method: "GET",
    });
  },

  async publishExtensionRelease(payload: {
    file: File;
    version: string;
    changelog: string;
  }): Promise<ExtensionReleaseItem> {
    const token = getAuthToken();
    const base = getApiBase();
    const formData = new FormData();
    formData.append("file", payload.file);
    formData.append("version", payload.version.trim());
    formData.append("changelog", payload.changelog.trim());

    const resp = await fetch(`${base}/api/admin/extension/releases`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    });

    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.success === false) {
      throw new Error(
        json?.error?.message || json?.message || `Failed to publish release (HTTP ${resp.status})`
      );
    }
    return (json.data ?? json) as ExtensionReleaseItem;
  },

  async setLatestExtensionRelease(id: string): Promise<ExtensionReleaseItem> {
    return apiRequest<ExtensionReleaseItem>(
      `/api/admin/extension/releases/${encodeURIComponent(id)}/set-latest`,
      { method: "PATCH" }
    );
  },

  async deleteExtensionRelease(id: string): Promise<{ deletedId: string }> {
    return apiRequest<{ deletedId: string }>(
      `/api/admin/extension/releases/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
  },

  async downloadExtensionRelease(id: string, fileName: string): Promise<void> {
    const token = getAuthToken();
    const base = getApiBase();
    const resp = await fetch(
      `${base}/api/extension/releases/${encodeURIComponent(id)}/download`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!resp.ok) {
      let msg = `Download failed (HTTP ${resp.status})`;
      try {
        const errJson = await resp.json();
        msg = errJson?.error?.message || msg;
      } catch {}
      throw new Error(msg);
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName || "unihelp-autofill.zip";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },

  // Student Portal Dashboard (/my-documents) — PIN auth + in-memory Bearer token
  async studentPortalLogin(payload: {
    identifier: string;
    pin: string;
  }): Promise<{ token: string; student: StudentPortalDashboardData }> {
    const base = getApiBase();
    const resp = await fetch(`${base}/api/vault/student/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.success === false) {
      const err: any = new Error(
        json?.error?.message || json?.message || `Sign in failed (HTTP ${resp.status})`
      );
      err.status = resp.status;
      err.code = json?.error?.code;
      throw err;
    }
    return (json.data ?? json) as { token: string; student: StudentPortalDashboardData };
  },

  async getStudentPortalDashboard(studentToken: string): Promise<StudentPortalDashboardData> {
    const base = getApiBase();
    const resp = await fetch(`${base}/api/vault/student/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.success === false) {
      const err: any = new Error(
        json?.error?.message || json?.message || `Unable to refresh portal (HTTP ${resp.status})`
      );
      err.status = resp.status;
      err.code = json?.error?.code;
      throw err;
    }
    return (json.data ?? json) as StudentPortalDashboardData;
  },

  async uploadStudentPortalDocuments(
    studentToken: string,
    files: Array<{
      docType: string;
      fileName: string;
      mimeType: string;
      base64Data: string;
    }>
  ): Promise<{ uploaded: StudentVaultDocItem[]; student: StudentPortalDashboardData }> {
    const base = getApiBase();
    const sanitizedFiles = files.map((f) => ({
      ...f,
      fileName: (f.fileName || "document").slice(0, 190),
      mimeType: (f.mimeType || "application/octet-stream").slice(0, 120),
    }));
    const resp = await fetch(`${base}/api/vault/student/me/documents`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({ files: sanitizedFiles }),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.success === false) {
      const err: any = new Error(
        json?.error?.message || json?.message || `Upload failed (HTTP ${resp.status})`
      );
      err.status = resp.status;
      err.code = json?.error?.code;
      throw err;
    }
    return (json.data ?? json) as {
      uploaded: StudentVaultDocItem[];
      student: StudentPortalDashboardData;
    };
  },

  async deleteStudentPortalDocument(
    studentToken: string,
    docId: string
  ): Promise<{ deletedId: string; student: StudentPortalDashboardData }> {
    const base = getApiBase();
    const resp = await fetch(
      `${base}/api/vault/student/me/documents/${encodeURIComponent(docId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${studentToken}` },
      }
    );
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json.success === false) {
      const err: any = new Error(
        json?.error?.message || json?.message || `Delete failed (HTTP ${resp.status})`
      );
      err.status = resp.status;
      err.code = json?.error?.code;
      throw err;
    }
    return (json.data ?? json) as { deletedId: string; student: StudentPortalDashboardData };
  },

  async fetchStudentPortalDocumentBlob(
    studentToken: string,
    docId: string
  ): Promise<{ blob: Blob; contentType: string }> {
    const base = getApiBase();
    const resp = await fetch(
      `${base}/api/vault/student/me/documents/${encodeURIComponent(docId)}/download`,
      {
        headers: { Authorization: `Bearer ${studentToken}` },
      }
    );
    if (!resp.ok) {
      const err: any = new Error(`Could not load document (HTTP ${resp.status})`);
      err.status = resp.status;
      throw err;
    }
    const contentType = resp.headers.get("Content-Type") || "application/octet-stream";
    const blob = await resp.blob();
    return { blob, contentType };
  },
};
