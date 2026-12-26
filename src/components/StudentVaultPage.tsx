import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  ArrowLeft,
  Upload,
  Sparkles,
  CheckCircle2,
  FileText,
  Trash2,
  Eye,
  Download,
  Plus,
  KeyRound,
  AlertCircle,
  Loader2,
  FolderOpen,
  FolderArchive,
  UserPlus,
  Users,
  Search,
  UserCheck,
  X,
  Lock,
  Unlock,
  EyeOff,
  ExternalLink,
  Check,
  Minus,
  Zap,
  ChevronDown,
  ChevronUp,
  Puzzle,
  Pencil,
  Copy,
  ClipboardList,
  RefreshCw,
  Send,
  Clock,
  Calendar,
  Mail,
  MessageSquare,
  AlertTriangle,
  FileDown,
  FileSpreadsheet,
  Globe,
  ArrowUpDown,
  PackageCheck,
  Link2,
  GraduationCap,
  BookOpen,
  ScanText,
} from "lucide-react";
import {
  vaultApi,
  VAULT_DOC_TYPE_META,
  CORE_APPLICATION_DOC_TYPES,
  APPLICATION_STATUSES,
  CASE_TIMELINE_TAGS,
  VaultDocType,
  CustomDocSlot,
  ApplicationStatus,
  ApplicationLogEntry,
  CaseTimelineTag,
  VisaMilestones,
  ExtractedStudentProfile,
  ExtractedTranscriptData,
  DocumentOcrRecord,
  DocumentReadMode,
  EMPTY_EXTRACTED_PROFILE,
  StudentVaultProfileDetail,
  StudentVaultSummary,
  StudentVaultDocItem,
  fileToBase64,
  resolveFileMimeType,
  getVaultDocTypeLabel,
  createCustomDocSlotId,
  normalizeSafePortalUrl,
  getPortalUrlDisplayHost,
} from "../api/vault";
import { authApi } from "../api/auth";
import { getAuthToken, setAuthToken } from "../api/client";
import { downloadStudentDossierPdf } from "../utils/dossierPdf";
import { buildZipBlob, ZipInputFile } from "../utils/zipBuilder";
import { BulkApplicationsCsvModal, BulkStudentsCsvModal } from "./VaultCsvModals";
import { TranscriptWorkspaceCard, computeBavarianGrade } from "./TranscriptWorkspaceCard";
import {
  runLocalDocumentOcrBatch,
  isOcrEligibleDocument,
  type OcrProgressUpdate,
  type OcrDocumentInput,
} from "../lib/documentOcrEngine";

const CUSTOM_SLOT_PRESETS: Array<{ label: string; description: string; acceptedFormats: string }> = [
  {
    label: "APS Certificate",
    description: "Akademische Prüfstelle verification certificate (required for Germany)",
    acceptedFormats: "PDF, JPG, PNG",
  },
  {
    label: "MOI Certificate",
    description: "Medium of Instruction letter confirming English-taught degree",
    acceptedFormats: "PDF, JPG, PNG",
  },
  {
    label: "CNIC / National ID",
    description: "Front and back scan of national identity card",
    acceptedFormats: "PDF, JPG, PNG",
  },
  {
    label: "Hope Certificate",
    description: "Provisional graduation or expected completion certificate",
    acceptedFormats: "PDF, JPG, PNG",
  },
  {
    label: "Module Handbook",
    description: "Official course descriptions / syllabus with credit hours",
    acceptedFormats: "PDF, DOC, DOCX",
  },
  {
    label: "Research Proposal",
    description: "Proposed research topic, methodology, and objectives",
    acceptedFormats: "PDF, DOC, DOCX",
  },
  {
    label: "Blocked Account",
    description: "Sperrkonto or official financial proof confirmation",
    acceptedFormats: "PDF, JPG, PNG",
  },
  {
    label: "GRE / GMAT Score",
    description: "Official graduate admissions standardized test report",
    acceptedFormats: "PDF, JPG, PNG",
  },
  {
    label: "Portfolio",
    description: "Design, architecture, or creative project portfolio",
    acceptedFormats: "PDF, JPG, PNG",
  },
  {
    label: "Police Clearance",
    description: "Police character / background clearance certificate",
    acceptedFormats: "PDF, JPG, PNG",
  },
];

interface StudentVaultPageProps {
  studentId?: string;
  onNavigate: (path: string) => void;
}

type WorkspaceTab = "overview" | "application_docs" | "other_docs" | "profile" | "timeline";
type StudentFilter = "all" | "verified" | "draft";

interface QueuedUploadFile {
  id: string;
  file: File;
  docType: string;
}

interface ToastMessage {
  id: string;
  type: "success" | "error" | "info";
  text: string;
}

interface ComposerState {
  mode: "whatsapp" | "email";
  title: string;
  recipientLabel: string;
  subject?: string;
  body: string;
  href?: string;
}

const APPLICATION_DOC_TYPES: readonly VaultDocType[] = CORE_APPLICATION_DOC_TYPES;

const OTHER_IMPORTANT_DOC_TYPES: readonly VaultDocType[] = ["BANK_STATEMENT", "OTHER"] as const;

const PRIORITY_PROFILE_FIELDS = new Set<keyof ExtractedStudentProfile>([
  "fullName",
  "passportNumber",
  "dob",
  "nationality",
  "email",
  "phone",
  "bachelorDegree",
  "cgpa",
  "ieltsOverall",
  "targetDegree",
]);

const VISA_MILESTONE_STEPS = [
  { label: "Offer Letter", sub: "Admit Received" },
  { label: "Blocked Account", sub: "Funding Proof" },
  { label: "Health Insurance", sub: "Coverage Ready" },
  { label: "Embassy Appt.", sub: "Visa Filing" },
] as const;

const COUNTRY_OPTIONS = [
  "Germany",
  "Italy",
  "UK",
  "Finland",
  "Austria",
  "Netherlands",
  "France",
  "Sweden",
  "Hungary",
  "Other",
] as const;

const INTAKE_OPTIONS = [
  "Winter 2026",
  "Summer 2027",
  "Winter 2027",
  "Fall 2027",
  "Spring 2027",
  "Rolling",
] as const;

const PORTAL_TYPE_OPTIONS = [
  "Uni-Assist",
  "Direct Portal",
  "Campus France",
  "Universitaly",
  "UCAS",
  "DreamApply",
  "Studyinfo",
  "Embassy / Visa",
  "Scholarship Portal",
] as const;

const PORTAL_URL_PRESETS: Array<{ label: string; portalType: string; url: string }> = [
  { label: "Uni-Assist", portalType: "Uni-Assist", url: "https://my.uni-assist.de/" },
  {
    label: "Campus France",
    portalType: "Campus France",
    url: "https://pastel.diplomatie.gouv.fr/etudesenfrance/",
  },
  { label: "Universitaly", portalType: "Universitaly", url: "https://www.universitaly.it/" },
  { label: "UCAS", portalType: "UCAS", url: "https://www.ucas.com/" },
  { label: "Studyinfo", portalType: "Studyinfo", url: "https://opintopolku.fi/konfo/en/" },
];

const STATUS_SELECT_STYLES: Record<ApplicationStatus, string> = {
  Draft: "bg-slate-100 text-slate-700 border-slate-300",
  "Ready to Forward": "bg-indigo-50 text-indigo-700 border-indigo-200",
  Forwarded: "bg-blue-50 text-blue-800 border-blue-200",
  "Under Review": "bg-amber-50 text-amber-800 border-amber-300",
  "Conditional Offer": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Unconditional Offer": "bg-emerald-100 text-emerald-800 border-emerald-300",
  Rejected: "bg-rose-50 text-rose-700 border-rose-200",
  "Visa Applied": "bg-purple-50 text-purple-700 border-purple-200",
};

const TIMELINE_TAG_STYLES: Record<CaseTimelineTag, string> = {
  General: "bg-slate-100 text-slate-700 border-slate-200",
  Application: "bg-blue-50 text-blue-800 border-blue-200",
  Document: "bg-emerald-50 text-emerald-700 border-emerald-200",
  Visa: "bg-amber-50 text-amber-800 border-amber-200",
};

function normalizeClientAppStatus(raw?: string): ApplicationStatus {
  const val = String(raw || "").trim();
  const lower = val.toLowerCase();
  if (lower === "submitted") return "Forwarded";
  if (lower === "in_progress" || lower === "in progress") return "Draft";
  if (lower === "offer_received" || lower === "offer received") return "Conditional Offer";
  const match = APPLICATION_STATUSES.find((s) => s.toLowerCase() === lower);
  return match || "Draft";
}

function isApplicationDocType(docType: string): boolean {
  const upper = String(docType || "").toUpperCase();
  return (APPLICATION_DOC_TYPES as readonly string[]).includes(upper) || upper.startsWith("CUSTOM_");
}

/**
 * Automatically classifies an uploaded file:
 * - Application docs (Passport, Matric SSC, Inter HSSC, Transcript, Degree, IELTS, CV, SOP, LOR, Experience Letter)
 *   are routed to Application Documents.
 * - Everything else (Bank statements, APS, CNIC, Domicile, Visa, Offer letters, Affidavits, or any other file)
 *   is automatically routed to Other Important Docs.
 */
function autoClassifyDocType(fileName: string): VaultDocType {
  const lower = fileName.toLowerCase();

  if (
    lower.includes("bank") ||
    lower.includes("blocked") ||
    lower.includes("sperrkonto") ||
    lower.includes("sponsor") ||
    lower.includes("financial") ||
    lower.includes("statement_of_account") ||
    lower.includes("account statement")
  ) {
    return "BANK_STATEMENT";
  }

  // Check Inter (HSSC) before Matric (SSC) because "hssc" contains "ssc"
  if (
    /\bhssc\b/.test(lower) ||
    /\binter(mediate)?\b/.test(lower) ||
    /\bf\.?sc\b/.test(lower) ||
    /\bics\b/.test(lower) ||
    /\bi\.?com\b/.test(lower) ||
    /\b12th\b/.test(lower) ||
    /\b11th\b/.test(lower) ||
    /a[\s_-]*level/.test(lower) ||
    /higher[\s_-]*secondary/.test(lower)
  ) {
    return "INTER_HSSC";
  }

  if (
    /\bmatric/.test(lower) ||
    /\bssc\b/.test(lower) ||
    /\b10th\b/.test(lower) ||
    /\b9th\b/.test(lower) ||
    /o[\s_-]*level/.test(lower) ||
    /secondary[\s_-]*school/.test(lower)
  ) {
    return "MATRIC_SSC";
  }

  if (lower.includes("passport")) return "PASSPORT";
  if (lower.includes("transcript") || lower.includes("marksheet") || /\bdmc\b/.test(lower))
    return "TRANSCRIPT";
  if (
    lower.includes("degree") ||
    lower.includes("diploma") ||
    lower.includes("bachelor") ||
    lower.includes("bs ") ||
    lower.includes("provisional")
  )
    return "DEGREE";
  if (
    lower.includes("ielts") ||
    lower.includes("toefl") ||
    lower.includes("pte") ||
    lower.includes("duolingo") ||
    lower.includes("english prof") ||
    lower.includes("moi")
  )
    return "IELTS";
  if (/\bcv\b/.test(lower) || lower.includes("resume") || lower.includes("curriculum")) return "CV";
  if (
    /\bsop\b/.test(lower) ||
    /\blom\b/.test(lower) ||
    lower.includes("statement of purpose") ||
    lower.includes("motivation") ||
    lower.includes("personal statement")
  )
    return "SOP";
  if (
    /\blor\b/.test(lower) ||
    lower.includes("recommend") ||
    lower.includes("reference letter")
  )
    return "LOR";
  if (lower.includes("experience") || lower.includes("employment")) return "EXPERIENCE_LETTER";

  return "OTHER";
}

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortDate(raw?: string): string {
  if (!raw) return "—";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(raw?: string): string {
  if (!raw) return "";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function parseDeadlineMs(raw?: string): number | null {
  if (!raw || !raw.trim()) return null;
  const ms = Date.parse(raw.trim());
  return Number.isNaN(ms) ? null : ms;
}

interface FieldConfig {
  key: keyof ExtractedStudentProfile;
  label: string;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  fullWidth?: boolean;
}

const PROFILE_FIELD_GROUPS: Array<{
  id: string;
  title: string;
  subtitle: string;
  fields: FieldConfig[];
}> = [
  {
    id: "identity",
    title: "Identity, Passport & National ID",
    subtitle: "Legal name, birth details, passport, CNIC/ID card, and parentage",
    fields: [
      { key: "fullName", label: "Full Name", placeholder: "Mian Imad Shah" },
      { key: "surname", label: "Surname / Family Name", placeholder: "Shah" },
      { key: "givenNames", label: "Given Names", placeholder: "Mian Imad" },
      { key: "dob", label: "Date of Birth", placeholder: "YYYY-MM-DD" },
      { key: "placeOfBirth", label: "Place of Birth", placeholder: "Swat, Pakistan" },
      { key: "gender", label: "Gender", placeholder: "Male / Female" },
      { key: "nationality", label: "Nationality", placeholder: "Pakistani" },
      { key: "nationalId", label: "National ID / CNIC", placeholder: "15604-0427978-9" },
      { key: "passportNumber", label: "Passport Number", placeholder: "VL1832661" },
      { key: "passportExpiry", label: "Passport Expiry", placeholder: "YYYY-MM-DD" },
      { key: "fatherName", label: "Father's Name", placeholder: "Full legal name" },
      { key: "motherName", label: "Mother's Name", placeholder: "Full legal name" },
    ],
  },
  {
    id: "contact",
    title: "Contact & Residential Address",
    subtitle: "Email, phone, full home address, postal code, and online profiles",
    fields: [
      { key: "email", label: "Email Address", placeholder: "student@example.com" },
      { key: "phone", label: "Phone Number", placeholder: "(+92) 3444245705" },
      {
        key: "linkedinOrPortfolio",
        label: "LinkedIn / ORCID / Scholar URL",
        placeholder: "https://linkedin.com/in/...",
      },
      {
        key: "address",
        label: "Full Residential Address",
        placeholder: "House #, Street #, Mohalla, Post Office, Tehsil",
        fullWidth: true,
      },
      { key: "city", label: "City", placeholder: "Swat" },
      { key: "postalCode", label: "Postal / ZIP Code", placeholder: "19200" },
      { key: "country", label: "Country", placeholder: "Pakistan" },
    ],
  },
  {
    id: "about",
    title: "About Me, Target Program & Research Interests",
    subtitle: "Personal statement summary, target degree abroad, and focus topics",
    fields: [
      {
        key: "targetDegree",
        label: "Target Degree / Program Abroad",
        placeholder: "Master's in Commerce / Ph.D. in Mathematics",
      },
      {
        key: "researchInterests",
        label: "Research Interests / Specialization",
        placeholder: "Fractional derivatives, plant metabolomics & biodiversity",
      },
      {
        key: "aboutMe",
        label: "About Me / Academic Summary",
        placeholder: "Concise Europass 'About Me' academic profile & career objective...",
        multiline: true,
        rows: 4,
        fullWidth: true,
      },
    ],
  },
  {
    id: "postgrad",
    title: "Postgraduate & Additional Degrees (M.Phil / Master's / B.Ed)",
    subtitle: "Master's, M.Phil., B.Ed., or postgraduate diploma records if applicable",
    fields: [
      { key: "mastersDegree", label: "Master's / M.Phil. Degree", placeholder: "M.Phil. in Mathematics" },
      { key: "mastersUniversity", label: "Postgraduate University", placeholder: "University of Swat" },
      { key: "mastersCgpa", label: "Postgraduate CGPA / Grade", placeholder: "3.2/4.0, Grade: B (80%)" },
      { key: "mastersDates", label: "Postgraduate Dates", placeholder: "10 Jul 2023 – 13 Aug 2025" },
      {
        key: "additionalDegrees",
        label: "Additional Degrees / Diplomas (e.g. B.Ed., PGD)",
        placeholder:
          "Bachelor of Education (B.Ed.) 1.5 Year — Allama Iqbal Open University (2023–2025) — CGPA 2.94/4.0",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
    ],
  },
  {
    id: "bachelor",
    title: "Bachelor's / Undergraduate Education",
    subtitle: "Degree title, university, dates, CGPA, credits, EQF level, subjects, and thesis",
    fields: [
      {
        key: "bachelorDegree",
        label: "Bachelor's Degree / Major",
        placeholder: "BS in Commerce / BS Botany / BS Mathematics",
      },
      {
        key: "bachelorUniversity",
        label: "Bachelor's University",
        placeholder: "University of Malakand / University of Swat",
      },
      { key: "bachelorDates", label: "Study Dates", placeholder: "15 Aug 2019 – 3 Aug 2023" },
      { key: "cgpa", label: "CGPA / Final Grade", placeholder: "3.66/4.0 (Grade A)" },
      { key: "graduationYear", label: "Graduation Year", placeholder: "2023" },
      { key: "creditHours", label: "Credit Hours / ECTS", placeholder: "133 Credits" },
      { key: "eqfLevel", label: "EQF Level", placeholder: "EQF level 6 / EQF level 7" },
      { key: "bachelorWebsite", label: "University Website", placeholder: "https://uswat.edu.pk/" },
      {
        key: "mainSubjects",
        label: "Main Subjects / Major Coursework",
        placeholder: "Marketing Management, Financial Management, Consumer Behavior, E-Commerce...",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
      {
        key: "thesisTitle",
        label: "Thesis / Research Project Title",
        placeholder: "METABOLOMIC ANALYSIS AND IN VITRO BIOLOGICAL SCREENING...",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
    ],
  },
  {
    id: "school",
    title: "School Education — Intermediate (HSSC) & Matric (SSC)",
    subtitle: "Higher Secondary (FSc / FA / ICS / A-Level) and Secondary School (Matric / O-Level)",
    fields: [
      {
        key: "highSchool",
        label: "Intermediate (HSSC) / FSc / A-Level",
        placeholder:
          "Intermediate (Pre-Engineering) — International Public School & College Kabal (2017–2019) — 66.73% (Grade B)",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
      {
        key: "matricSsc",
        label: "Matric (SSC) / O-Level",
        placeholder:
          "Secondary School Certificate (SSC) — Garland Model School, Galoch (2015–2017) — 74.36% (Grade A)",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
    ],
  },
  {
    id: "languages",
    title: "Language Skills & Standardized Tests",
    subtitle: "Mother tongue, CEFR proficiency levels, IELTS/TOEFL/PTE, and GRE/GMAT/TestDaF",
    fields: [
      { key: "motherTongue", label: "Mother Tongue", placeholder: "Pashto / Urdu" },
      { key: "ieltsOverall", label: "IELTS / English Overall", placeholder: "7.5" },
      { key: "ieltsBands", label: "IELTS Sub-Scores", placeholder: "L: 8.0, R: 7.5, W: 7.0, S: 7.5" },
      {
        key: "otherLanguages",
        label: "Other Languages (CEFR Listening / Reading / Speaking / Writing)",
        placeholder:
          "English (Listening: C1, Reading: C1, Spoken: B2, Writing: C1); Urdu (C1 across all skills)",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
      {
        key: "otherTestScores",
        label: "Other Test Scores (GRE / GMAT / TestDaF / Goethe / Duolingo / MOI)",
        placeholder: "GRE: 315, Medium of Instruction (MOI) Certificate",
        fullWidth: true,
      },
    ],
  },
  {
    id: "work",
    title: "Work, Teaching & Lab Experience",
    subtitle: "Roles, organizations, dates, locations, and main responsibilities",
    fields: [
      {
        key: "workExperience",
        label: "Work Experience Entries",
        placeholder:
          "Lab Assistant — University of Swat (Sep 2023 – Current) — Set up lab practicals, maintain microscopes...",
        multiline: true,
        rows: 5,
        fullWidth: true,
      },
    ],
  },
  {
    id: "publications",
    title: "Publications & Research Output",
    subtitle: "Published papers, submitted manuscripts, preprints, journals, authors, and DOIs",
    fields: [
      {
        key: "publications",
        label: "Academic Publications & Submitted Papers",
        placeholder:
          "2025 — Controlling worm propagation in wireless sensor networks (Status: Published) — Journal: PLOS ONE...",
        multiline: true,
        rows: 5,
        fullWidth: true,
      },
    ],
  },
  {
    id: "honours_certs_conf",
    title: "Honours, Awards, Certifications & Conferences",
    subtitle: "Scholarships, laptop schemes, online courses, trainings, conferences, and seminars",
    fields: [
      {
        key: "honoursAndAwards",
        label: "Honours, Scholarships & Awards",
        placeholder: "Prime Minister Laptop Scheme 2023; Merit Scholarship Holder...",
        multiline: true,
        rows: 3,
        fullWidth: true,
      },
      {
        key: "certifications",
        label: "Certifications & Courses",
        placeholder:
          "ADB Institute — Climate Change & Sovereign Risk (Jan 2025); Genomac Bioinformatics Course 201...",
        multiline: true,
        rows: 3,
        fullWidth: true,
      },
      {
        key: "conferencesAndSeminars",
        label: "Conferences, Seminars & Workshops",
        placeholder:
          "5th International Conference on Advances in Biosciences — University of Swat (May 2022)...",
        multiline: true,
        rows: 4,
        fullWidth: true,
      },
    ],
  },
  {
    id: "skills_volunteering_refs",
    title: "Volunteering, Skills, Recommendations & Other Achievements",
    subtitle: "Community service, soft & digital skills, academic referees, and extra achievements",
    fields: [
      {
        key: "volunteering",
        label: "Volunteering & Extracurricular Activities",
        placeholder: "Hyper Forest Initiative in KPK; Flood Rescue Task Force in Swat...",
        multiline: true,
        rows: 3,
        fullWidth: true,
      },
      {
        key: "softSkills",
        label: "Soft Skills",
        placeholder: "Communication, Leadership, Critical Thinking, Problem-Solving, Time Management",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
      {
        key: "digitalSkills",
        label: "Digital, Lab & Technical Skills",
        placeholder:
          "Python, C++, Math Software, Laboratory Software, MS Office, CRM, SEO, Research Databases",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
      {
        key: "recommendations",
        label: "Academic / Professional Recommendations & Referees",
        placeholder:
          "Dr. Faiz Muhammad Khan — Associate Professor (Mathematics) — drfaiz@uswat.edu.pk...",
        multiline: true,
        rows: 5,
        fullWidth: true,
      },
      {
        key: "otherAchievements",
        label: "Other Achievements, Patents, Grants & Projects",
        placeholder:
          "Additional competitions, leadership roles, capstone projects, or notable accomplishments...",
        multiline: true,
        rows: 3,
        fullWidth: true,
      },
    ],
  },
];

const TOTAL_PROFILE_FIELD_COUNT = PROFILE_FIELD_GROUPS.reduce(
  (sum, g) => sum + g.fields.length,
  0
);

export default function StudentVaultPage({ studentId, onNavigate }: StudentVaultPageProps) {
  // Authentication state
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => Boolean(getAuthToken()));
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Sidebar student directory
  const [profilesList, setProfilesList] = useState<StudentVaultSummary[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [studentSearch, setStudentSearch] = useState("");
  const [studentFilter, setStudentFilter] = useState<StudentFilter>("all");

  // Active student vault state
  const [activeProfile, setActiveProfile] = useState<StudentVaultProfileDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [formState, setFormState] = useState<ExtractedStudentProfile>({ ...EMPTY_EXTRACTED_PROFILE });
  const [statusValue, setStatusValue] = useState<"draft" | "verified">("draft");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");

  // Overview Applications Tracker state
  const [countryFilter, setCountryFilter] = useState<string>("ALL");
  const [appStatusFilter, setAppStatusFilter] = useState<string>("ALL");
  const [appSearch, setAppSearch] = useState<string>("");
  const [sortByDeadline, setSortByDeadline] = useState<boolean>(false);
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [batchStatusValue, setBatchStatusValue] = useState<ApplicationStatus>("Forwarded");
  const [showBulkPortalBar, setShowBulkPortalBar] = useState(false);
  const [bulkPortalUrl, setBulkPortalUrl] = useState("");
  const [bulkPortalType, setBulkPortalType] = useState("");
  const [bulkPortalUsername, setBulkPortalUsername] = useState("");
  const [bulkPortalPassword, setBulkPortalPassword] = useState("");
  const [showBulkPortalPassword, setShowBulkPortalPassword] = useState(false);
  const [runningBatchApp, setRunningBatchApp] = useState(false);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [editingPortalRowId, setEditingPortalRowId] = useState<string | null>(null);
  const [inlinePortalUrl, setInlinePortalUrl] = useState("");
  const [savingInlinePortal, setSavingInlinePortal] = useState(false);
  const [editingCredRowId, setEditingCredRowId] = useState<string | null>(null);
  const [inlineCredUsername, setInlineCredUsername] = useState("");
  const [inlineCredPassword, setInlineCredPassword] = useState("");
  const [showInlineCredPassword, setShowInlineCredPassword] = useState(false);
  const [savingInlineCred, setSavingInlineCred] = useState(false);
  const [revealedPasswordRowIds, setRevealedPasswordRowIds] = useState<Record<string, boolean>>({});
  const [updatingAppId, setUpdatingAppId] = useState<string | null>(null);
  const [confirmDeleteAppId, setConfirmDeleteAppId] = useState<string | null>(null);
  const [savingMilestones, setSavingMilestones] = useState(false);

  // Forward / Edit Application Modal state
  const [showAddAppModal, setShowAddAppModal] = useState(false);
  const [editingAppId, setEditingAppId] = useState<string | null>(null);
  const [appUni, setAppUni] = useState("");
  const [appProgram, setAppProgram] = useState("");
  const [appCountry, setAppCountry] = useState("Germany");
  const [appIntake, setAppIntake] = useState("Winter 2027");
  const [appPortalType, setAppPortalType] = useState("Uni-Assist");
  const [appDeadline, setAppDeadline] = useState("");
  const [appStatus, setAppStatus] = useState<ApplicationStatus>("Forwarded");
  const [appPortalUrl, setAppPortalUrl] = useState("");
  const [appPortalUsername, setAppPortalUsername] = useState("");
  const [appPortalPassword, setAppPortalPassword] = useState("");
  const [showAppModalPassword, setShowAppModalPassword] = useState(false);
  const [appNotes, setAppNotes] = useState("");
  const [savingApp, setSavingApp] = useState(false);

  // Bulk CSV Import & ZIP Packet state
  const [showImportAppsCsvModal, setShowImportAppsCsvModal] = useState(false);
  const [showImportStudentsCsvModal, setShowImportStudentsCsvModal] = useState(false);
  const [buildingZipPacket, setBuildingZipPacket] = useState(false);

  // Create New Student Modal state
  const [showNewStudentModal, setShowNewStudentModal] = useState(false);
  const [newStudentName, setNewStudentName] = useState("");
  const [newStudentId, setNewStudentId] = useState("");
  const [newStudentEmail, setNewStudentEmail] = useState("");
  const [newStudentPhone, setNewStudentPhone] = useState("");
  const [creatingStudent, setCreatingStudent] = useState(false);

  // Documents upload, slot drag-drop, rename/move, preview state
  const [queuedFiles, setQueuedFiles] = useState<QueuedUploadFile[]>([]);
  const [uploadingQueue, setUploadingQueue] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [slotUploading, setSlotUploading] = useState<string | null>(null);
  const [clearingEmptyDocs, setClearingEmptyDocs] = useState(false);
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);
  const [dragOverZone, setDragOverZone] = useState<"app" | "other" | null>(null);
  const [otherDocSearch, setOtherDocSearch] = useState("");
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editingDocName, setEditingDocName] = useState("");
  const [editingDocType, setEditingDocType] = useState<string>("OTHER");
  const [savingDocEdit, setSavingDocEdit] = useState(false);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);

  // Custom Document Placeholders modal state
  const [showAddSlotModal, setShowAddSlotModal] = useState(false);
  const [newSlotLabel, setNewSlotLabel] = useState("");
  const [newSlotDescription, setNewSlotDescription] = useState("");
  const [newSlotFormats, setNewSlotFormats] = useState("PDF, JPG, PNG, DOC, DOCX");
  const [savingCustomSlot, setSavingCustomSlot] = useState(false);
  const [confirmRemoveSlotId, setConfirmRemoveSlotId] = useState<string | null>(null);

  // Document preview modal state
  const [previewDoc, setPreviewDoc] = useState<StudentVaultDocItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string>("");
  const [loadingPreview, setLoadingPreview] = useState(false);

  // Profile, Transcript & OCR state
  const [savingProfile, setSavingProfile] = useState(false);
  const [quickReading, setQuickReading] = useState(false);
  const [extractingGemini, setExtractingGemini] = useState(false);
  const [localOcrRunning, setLocalOcrRunning] = useState(false);
  const [localOcrProgress, setLocalOcrProgress] = useState<OcrProgressUpdate | null>(null);
  const [ocrScanningSlotId, setOcrScanningSlotId] = useState<string | null>(null);
  const [viewingOcrRecord, setViewingOcrRecord] = useState<DocumentOcrRecord | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const [showReadMenu, setShowReadMenu] = useState(false);
  const [savingTranscript, setSavingTranscript] = useState(false);
  const [transcriptAutoExpanded, setTranscriptAutoExpanded] = useState(false);
  const [showTranscriptQuickModal, setShowTranscriptQuickModal] = useState(false);
  const readMenuRef = useRef<HTMLDivElement | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const g of PROFILE_FIELD_GROUPS) {
      initial[g.id] = g.id === "identity" || g.id === "contact" || g.id === "bachelor" || g.id === "languages";
    }
    return initial;
  });

  useEffect(() => {
    if (!showReadMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (readMenuRef.current && !readMenuRef.current.contains(e.target as Node)) {
        setShowReadMenu(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [showReadMenu]);

  // Case Timeline & Follow-Up state
  const [noteText, setNoteText] = useState("");
  const [noteTag, setNoteTag] = useState<CaseTimelineTag>("General");
  const [noteStudentVisible, setNoteStudentVisible] = useState<boolean>(true);
  const [savingNote, setSavingNote] = useState(false);
  const [followUpText, setFollowUpText] = useState("");
  const [followUpScheduled, setFollowUpScheduled] = useState("");
  const [savingFollowUp, setSavingFollowUp] = useState(false);

  // Student Portal Access PIN Modal state
  const [showPortalPinModal, setShowPortalPinModal] = useState(false);
  const [generatedPortalPin, setGeneratedPortalPin] = useState<string | null>(null);
  const [updatingPortalPin, setUpdatingPortalPin] = useState(false);

  // Quick Message / Email Composer modal
  const [composer, setComposer] = useState<ComposerState | null>(null);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const appDropInputRef = useRef<HTMLInputElement | null>(null);
  const otherDropInputRef = useRef<HTMLInputElement | null>(null);
  const slotFileInputsRef = useRef<Record<string, HTMLInputElement | null>>({});

  const pushToast = useCallback((text: string, type: ToastMessage["type"] = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const syncProfileState = useCallback((profile: StudentVaultProfileDetail) => {
    setActiveProfile(profile);
    setFormState({ ...EMPTY_EXTRACTED_PROFILE, ...(profile.extractedJson || {}) });
    setStatusValue(profile.status === "verified" ? "verified" : "draft");
    setFollowUpText(profile.followUp?.text || "");
    setFollowUpScheduled(profile.followUp?.scheduledAt || "");
    setProfilesList((prev) => {
      const summary: StudentVaultSummary = {
        id: profile.id,
        studentId: profile.studentId,
        fullName: profile.fullName,
        email: profile.email,
        phone: profile.phone,
        status: profile.status,
        docCount: (profile.documents || []).length,
        readiness: profile.readiness,
        naDocTypes: profile.naDocTypes,
        applicationCount: (profile.applicationLogs || []).length,
        portalAccess: profile.portalAccess,
        updatedAt: profile.updatedAt,
      };
      const exists = prev.some((p) => p.id === profile.id || p.studentId === profile.studentId);
      if (!exists) return [summary, ...prev];
      return prev.map((p) =>
        p.id === profile.id || p.studentId === profile.studentId ? summary : p
      );
    });
  }, []);

  const loadProfilesList = useCallback(async () => {
    setLoadingProfiles(true);
    try {
      const list = await vaultApi.listProfiles();
      setProfilesList(list);
      return list;
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        setAuthToken(null);
        setIsAuthenticated(false);
      } else {
        pushToast(err?.message || "Could not load student vaults.", "error");
      }
      return [];
    } finally {
      setLoadingProfiles(false);
    }
  }, [pushToast]);

  const loadStudentDetail = useCallback(
    async (idToLoad: string) => {
      if (!idToLoad) return;
      setLoadingDetail(true);
      try {
        const detail = await vaultApi.getProfile(idToLoad);
        syncProfileState(detail);
      } catch (err: any) {
        if (err?.status === 401 || err?.status === 403) {
          setAuthToken(null);
          setIsAuthenticated(false);
        } else {
          pushToast(err?.message || "Failed to load student vault.", "error");
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [pushToast, syncProfileState]
  );

  // Initial load on auth
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    (async () => {
      const list = await loadProfilesList();
      if (cancelled) return;
      const targetId = studentId || list[0]?.studentId;
      if (targetId) {
        await loadStudentDetail(targetId);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, studentId, loadProfilesList, loadStudentDetail]);

  // Clean up object URL when preview closes
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      await authApi.login(loginEmail.trim(), loginPassword);
      setIsAuthenticated(true);
    } catch (err: any) {
      setLoginError(err?.message || "Invalid counselor credentials.");
    } finally {
      setLoginLoading(false);
    }
  };

  // Filtered sidebar students
  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return profilesList.filter((s) => {
      if (studentFilter === "verified" && s.status !== "verified") return false;
      if (studentFilter === "draft" && s.status !== "draft") return false;
      if (!q) return true;
      return (
        (s.fullName || "").toLowerCase().includes(q) ||
        (s.studentId || "").toLowerCase().includes(q) ||
        (s.email || "").toLowerCase().includes(q)
      );
    });
  }, [profilesList, studentSearch, studentFilter]);

  // Derived active student metrics
  const applicationDocs = useMemo(
    () => (activeProfile?.documents || []).filter((d) => isApplicationDocType(d.docType)),
    [activeProfile]
  );

  const otherDocs = useMemo(() => {
    const all = (activeProfile?.documents || []).filter((d) => !isApplicationDocType(d.docType));
    const q = otherDocSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (d) =>
        d.fileName.toLowerCase().includes(q) ||
        getVaultDocTypeLabel(d.docType, activeProfile?.customDocSlots)
          .toLowerCase()
          .includes(q)
    );
  }, [activeProfile, otherDocSearch]);

  const allOtherDocsCount = useMemo(
    () => (activeProfile?.documents || []).filter((d) => !isApplicationDocType(d.docType)).length,
    [activeProfile]
  );

  const normalizedApps = useMemo(() => {
    return (activeProfile?.applicationLogs || []).map((a) => ({
      ...a,
      status: normalizeClientAppStatus(a.status),
    }));
  }, [activeProfile]);

  const availableCountries = useMemo(() => {
    const set = new Set<string>(["Germany", "Italy", "UK", "Finland"]);
    for (const app of normalizedApps) {
      if (app.country && app.country.trim()) set.add(app.country.trim());
    }
    return Array.from(set);
  }, [normalizedApps]);

  const filteredApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    const list = normalizedApps.filter((a) => {
      if (
        countryFilter !== "ALL" &&
        (a.country || "Other").toLowerCase() !== countryFilter.toLowerCase()
      ) {
        return false;
      }
      if (appStatusFilter !== "ALL" && a.status !== appStatusFilter) {
        return false;
      }
      if (q) {
        const hay = `${a.university || ""} ${a.program || ""} ${a.portalType || ""} ${a.portalUrl || ""} ${a.intake || ""} ${a.notes || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!sortByDeadline) return list;

    return [...list].sort((a, b) => {
      const msA = parseDeadlineMs(a.deadline);
      const msB = parseDeadlineMs(b.deadline);
      if (msA === null && msB === null) return 0;
      if (msA === null) return 1;
      if (msB === null) return -1;
      return msA - msB;
    });
  }, [normalizedApps, countryFilter, appStatusFilter, appSearch, sortByDeadline]);

  const getDeadlineUrgency = useCallback(
    (deadline?: string, status?: ApplicationStatus) => {
      if (!deadline || !deadline.trim()) return null;
      if (status === "Rejected" || status === "Unconditional Offer" || status === "Visa Applied") {
        return null;
      }
      const ms = parseDeadlineMs(deadline);
      if (ms === null) return null;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const target = new Date(ms);
      target.setHours(0, 0, 0, 0);
      const diffDays = Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
      if (diffDays < 0) {
        return {
          label: `Overdue ${Math.abs(diffDays)}d`,
          className: "bg-rose-100 text-rose-800 border-rose-200",
        };
      }
      if (diffDays === 0) {
        return {
          label: "Due Today",
          className: "bg-rose-100 text-rose-800 border-rose-200",
        };
      }
      if (diffDays <= 7) {
        return {
          label: `Due in ${diffDays}d`,
          className: "bg-rose-50 text-rose-700 border-rose-200",
        };
      }
      if (diffDays <= 21) {
        return {
          label: `Due in ${diffDays}d`,
          className: "bg-amber-50 text-amber-800 border-amber-200",
        };
      }
      return {
        label: `${diffDays}d left`,
        className: "bg-slate-100 text-slate-600 border-slate-200",
      };
    },
    []
  );

  // Clear selected application IDs when switching active student
  useEffect(() => {
    setSelectedAppIds([]);
    setConfirmBatchDelete(false);
  }, [activeProfile?.studentId]);

  const kpiStats = useMemo(() => {
    const total = normalizedApps.length;
    const underReview = normalizedApps.filter(
      (a) => a.status === "Forwarded" || a.status === "Under Review"
    ).length;
    const offers = normalizedApps.filter(
      (a) => a.status === "Conditional Offer" || a.status === "Unconditional Offer"
    ).length;
    const missingDocs = activeProfile?.readiness?.missingCoreTypes?.length ?? 0;
    const uniqueCountries = new Set(
      normalizedApps.map((a) => (a.country || "").trim()).filter(Boolean)
    ).size;

    // Nearest upcoming deadline among non-rejected applications
    const nowMs = Date.now() - 24 * 60 * 60 * 1000;
    const candidates = normalizedApps
      .filter((a) => a.status !== "Rejected" && a.deadline && a.deadline.trim())
      .map((a) => ({ app: a, ms: parseDeadlineMs(a.deadline) }));

    const datedUpcoming = candidates
      .filter((c) => c.ms !== null && c.ms >= nowMs)
      .sort((a, b) => (a.ms as number) - (b.ms as number));

    const datedAny = candidates
      .filter((c) => c.ms !== null)
      .sort((a, b) => (a.ms as number) - (b.ms as number));

    const nearest = datedUpcoming[0]?.app || datedAny[0]?.app || candidates[0]?.app || null;

    return {
      total,
      underReview,
      offers,
      missingDocs,
      uniqueCountries,
      nearest,
    };
  }, [normalizedApps, activeProfile]);

  const profileCompletion = useMemo(() => {
    let filled = 0;
    for (const group of PROFILE_FIELD_GROUPS) {
      for (const f of group.fields) {
        if (String(formState[f.key] || "").trim()) filled += 1;
      }
    }
    const pct =
      TOTAL_PROFILE_FIELD_COUNT > 0
        ? Math.round((filled / TOTAL_PROFILE_FIELD_COUNT) * 100)
        : 0;
    return { filled, total: TOTAL_PROFILE_FIELD_COUNT, pct };
  }, [formState]);

  const visaMilestones: VisaMilestones = useMemo(
    () => activeProfile?.visaMilestones || [false, false, false, false],
    [activeProfile]
  );

  const milestonePct = useMemo(() => {
    const done = visaMilestones.filter(Boolean).length;
    return Math.round((done / 4) * 100);
  }, [visaMilestones]);

  // Handlers
  const handleSelectStudent = (targetStudentId: string) => {
    if (activeProfile?.studentId === targetStudentId) return;
    setQueuedFiles([]);
    setEditingDocId(null);
    setConfirmDeleteAppId(null);
    setConfirmDeleteDocId(null);
    setSelectedAppIds([]);
    setShowBulkPortalBar(false);
    setBulkPortalUrl("");
    setBulkPortalType("");
    setBulkPortalUsername("");
    setBulkPortalPassword("");
    setShowBulkPortalPassword(false);
    setEditingPortalRowId(null);
    setInlinePortalUrl("");
    setEditingCredRowId(null);
    setInlineCredUsername("");
    setInlineCredPassword("");
    setShowInlineCredPassword(false);
    setRevealedPasswordRowIds({});
    onNavigate(`/admin/students/${encodeURIComponent(targetStudentId)}/vault`);
    loadStudentDetail(targetStudentId);
  };

  const handleHeaderStatusChange = async (nextStatus: "draft" | "verified") => {
    if (!activeProfile) return;
    setStatusValue(nextStatus);
    try {
      const updated = await vaultApi.saveProfile(activeProfile.studentId, {
        status: nextStatus,
      });
      syncProfileState(updated);
      pushToast(
        `Student marked as ${nextStatus === "verified" ? "Verified" : "Draft"}.`,
        "success"
      );
    } catch (err: any) {
      setStatusValue(activeProfile.status);
      pushToast(err?.message || "Could not update student status.", "error");
    }
  };

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newStudentName.trim();
    if (!cleanName) return;
    const generatedId =
      newStudentId.trim() ||
      `STU-${cleanName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 10)}-${Date.now()
        .toString()
        .slice(-4)}`;
    setCreatingStudent(true);
    try {
      const created = await vaultApi.createProfile({
        studentId: generatedId,
        fullName: cleanName,
        email: newStudentEmail.trim() || undefined,
        phone: newStudentPhone.trim() || undefined,
      });
      syncProfileState(created);
      setShowNewStudentModal(false);
      setNewStudentName("");
      setNewStudentId("");
      setNewStudentEmail("");
      setNewStudentPhone("");
      setActiveTab("overview");
      onNavigate(`/admin/students/${encodeURIComponent(created.studentId)}/vault`);
      pushToast(`Created vault for ${created.fullName}.`, "success");
    } catch (err: any) {
      pushToast(err?.message || "Failed to create student vault.", "error");
    } finally {
      setCreatingStudent(false);
    }
  };

  const openCreateAppModal = () => {
    setEditingAppId(null);
    setAppUni("");
    setAppProgram("");
    setAppCountry("Germany");
    setAppIntake("Winter 2027");
    setAppPortalType("Uni-Assist");
    setAppDeadline("");
    setAppStatus("Forwarded");
    setAppPortalUrl("");
    setAppPortalUsername(activeProfile?.email || formState.email || "");
    setAppPortalPassword("");
    setShowAppModalPassword(false);
    setAppNotes("");
    setShowAddAppModal(true);
  };

  const openEditAppModal = (app: ApplicationLogEntry & { status: ApplicationStatus }) => {
    setEditingAppId(app.id);
    setAppUni(app.university || "");
    setAppProgram(app.program || "");
    setAppCountry(app.country || "Germany");
    setAppIntake(app.intake || "Winter 2027");
    setAppPortalType(app.portalType || "Direct Portal");
    setAppDeadline(app.deadline || "");
    setAppStatus(app.status || "Forwarded");
    setAppPortalUrl(app.portalUrl || "");
    setAppPortalUsername(app.portalUsername || "");
    setAppPortalPassword(app.portalPassword || "");
    setShowAppModalPassword(false);
    setAppNotes(app.notes || "");
    setShowAddAppModal(true);
  };

  const handleSubmitNewApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProfile || !appUni.trim()) return;
    const rawPortalUrl = appPortalUrl.trim();
    const normalizedPortalUrl = rawPortalUrl ? normalizeSafePortalUrl(rawPortalUrl) : "";
    if (rawPortalUrl && !normalizedPortalUrl) {
      pushToast(
        "Please enter a valid portal URL (e.g., https://my.uni-assist.de or uni.edu/apply).",
        "error"
      );
      return;
    }
    setSavingApp(true);
    try {
      const payload = {
        university: appUni.trim(),
        program: appProgram.trim(),
        country: appCountry,
        intake: appIntake,
        portalType: appPortalType,
        deadline: appDeadline.trim(),
        status: appStatus,
        portalUrl: normalizedPortalUrl,
        portalUsername: appPortalUsername.trim(),
        portalPassword: appPortalPassword.trim(),
        notes: appNotes.trim(),
      };
      const updated = editingAppId
        ? await vaultApi.updateApplicationLog(activeProfile.studentId, editingAppId, payload)
        : await vaultApi.addApplicationLog(activeProfile.studentId, payload);
      syncProfileState(updated);
      setShowAddAppModal(false);
      setEditingAppId(null);
      setAppUni("");
      setAppProgram("");
      setAppDeadline("");
      setAppPortalUrl("");
      setAppPortalUsername("");
      setAppPortalPassword("");
      setShowAppModalPassword(false);
      setAppNotes("");
      setAppStatus("Forwarded");
      setActiveTab("overview");
      pushToast(
        editingAppId
          ? `Updated application for ${payload.university}.`
          : `Logged application for ${payload.university}.`,
        "success"
      );
    } catch (err: any) {
      pushToast(
        err?.message || (editingAppId ? "Could not update application." : "Could not log application."),
        "error"
      );
    } finally {
      setSavingApp(false);
    }
  };

  const startEditingRowPortal = (app: ApplicationLogEntry) => {
    setEditingPortalRowId(app.id);
    setInlinePortalUrl(app.portalUrl || "");
  };

  const handleSaveInlinePortalLink = async (appId: string) => {
    if (!activeProfile) return;
    const raw = inlinePortalUrl.trim();
    const normalized = raw ? normalizeSafePortalUrl(raw) : "";
    if (raw && !normalized) {
      pushToast(
        "Please enter a valid http(s) portal URL (e.g., my.uni-assist.de).",
        "error"
      );
      return;
    }
    setSavingInlinePortal(true);
    try {
      const updated = await vaultApi.updateApplicationLog(activeProfile.studentId, appId, {
        portalUrl: normalized,
      });
      syncProfileState(updated);
      setEditingPortalRowId(null);
      setInlinePortalUrl("");
      pushToast(normalized ? "Application portal link saved." : "Portal link cleared.", "success");
    } catch (err: any) {
      pushToast(err?.message || "Could not save portal link.", "error");
    } finally {
      setSavingInlinePortal(false);
    }
  };

  const toggleSelectApp = (id: string) => {
    setConfirmBatchDelete(false);
    setSelectedAppIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      if (next.length === 0) {
        setShowBulkPortalBar(false);
      }
      return next;
    });
  };

  const toggleSelectAllFilteredApps = () => {
    setConfirmBatchDelete(false);
    const filteredIds = filteredApps.map((a) => a.id);
    const allSelected =
      filteredIds.length > 0 && filteredIds.every((id) => selectedAppIds.includes(id));
    if (allSelected) {
      setSelectedAppIds((prev) => {
        const next = prev.filter((id) => !filteredIds.includes(id));
        if (next.length === 0) setShowBulkPortalBar(false);
        return next;
      });
    } else {
      setSelectedAppIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const handleBatchApplyStatus = async () => {
    if (!activeProfile || selectedAppIds.length === 0) return;
    setRunningBatchApp(true);
    try {
      const updated = await vaultApi.batchUpdateApplicationLogs(activeProfile.studentId, {
        logIds: selectedAppIds,
        action: "status",
        status: batchStatusValue,
      });
      syncProfileState(updated);
      const count = selectedAppIds.length;
      setSelectedAppIds([]);
      setShowBulkPortalBar(false);
      pushToast(
        `Updated ${count} application${count > 1 ? "s" : ""} to ${batchStatusValue}.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Bulk status update failed.", "error");
    } finally {
      setRunningBatchApp(false);
    }
  };

  const startEditingRowCreds = (app: ApplicationLogEntry) => {
    setEditingPortalRowId(null);
    setEditingCredRowId(app.id);
    setInlineCredUsername(app.portalUsername || activeProfile?.email || formState.email || "");
    setInlineCredPassword(app.portalPassword || "");
    setShowInlineCredPassword(false);
  };

  const handleSaveInlineCreds = async (appId: string) => {
    if (!activeProfile) return;
    setSavingInlineCred(true);
    try {
      const updated = await vaultApi.updateApplicationLog(activeProfile.studentId, appId, {
        portalUsername: inlineCredUsername.trim(),
        portalPassword: inlineCredPassword.trim(),
      });
      syncProfileState(updated);
      setEditingCredRowId(null);
      setInlineCredUsername("");
      setInlineCredPassword("");
      setShowInlineCredPassword(false);
      pushToast(
        inlineCredPassword.trim() || inlineCredUsername.trim()
          ? "Portal login & password saved securely."
          : "Portal login credentials cleared.",
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Could not save portal login details.", "error");
    } finally {
      setSavingInlineCred(false);
    }
  };

  const handleBatchApplyPortal = async () => {
    if (!activeProfile || selectedAppIds.length === 0) return;
    const rawUrl = bulkPortalUrl.trim();
    const normalizedUrl = rawUrl ? normalizeSafePortalUrl(rawUrl) : "";
    if (rawUrl && !normalizedUrl) {
      pushToast(
        "Please enter a valid http(s) portal URL (e.g., my.uni-assist.de).",
        "error"
      );
      return;
    }
    const cleanUser = bulkPortalUsername.trim();
    const cleanPass = bulkPortalPassword.trim();
    if (!normalizedUrl && !bulkPortalType && !cleanUser && !cleanPass) {
      pushToast("Enter a portal link, portal type, or login password to save.", "error");
      return;
    }
    setRunningBatchApp(true);
    try {
      const updated = await vaultApi.batchUpdateApplicationLogs(activeProfile.studentId, {
        logIds: selectedAppIds,
        action: "portal",
        portalUrl: normalizedUrl || undefined,
        portalType: bulkPortalType || undefined,
        portalUsername: cleanUser || undefined,
        portalPassword: cleanPass || undefined,
      });
      syncProfileState(updated);
      const count = selectedAppIds.length;
      setSelectedAppIds([]);
      setShowBulkPortalBar(false);
      setBulkPortalUrl("");
      setBulkPortalType("");
      setBulkPortalUsername("");
      setBulkPortalPassword("");
      setShowBulkPortalPassword(false);
      pushToast(
        `Saved portal details for ${count} selected program${count > 1 ? "s" : ""}.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Could not save portal details for selected programs.", "error");
    } finally {
      setRunningBatchApp(false);
    }
  };

  const handleBatchDeleteApps = async () => {
    if (!activeProfile || selectedAppIds.length === 0) return;
    setRunningBatchApp(true);
    try {
      const updated = await vaultApi.batchUpdateApplicationLogs(activeProfile.studentId, {
        logIds: selectedAppIds,
        action: "delete",
      });
      syncProfileState(updated);
      const count = selectedAppIds.length;
      setSelectedAppIds([]);
      setConfirmBatchDelete(false);
      setShowBulkPortalBar(false);
      pushToast(`Removed ${count} application${count > 1 ? "s" : ""} from tracker.`, "info");
    } catch (err: any) {
      pushToast(err?.message || "Bulk delete failed.", "error");
    } finally {
      setRunningBatchApp(false);
    }
  };

  const handleDownloadApplicationPacketZip = async () => {
    if (!activeProfile) return;
    if (applicationDocs.length === 0) {
      pushToast("Upload at least one Core Application Document to download a ZIP packet.", "info");
      return;
    }
    setBuildingZipPacket(true);
    try {
      const usedNames = new Set<string>();
      const zipEntries: ZipInputFile[] = [];
      let idx = 1;
      for (const doc of applicationDocs) {
        const { blob } = await vaultApi.fetchCounselorDocumentBlob(doc.id);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const slotLabel = getVaultDocTypeLabel(doc.docType, activeProfile.customDocSlots)
          .replace(/[^a-zA-Z0-9]+/g, "_")
          .replace(/^_|_$/g, "");
        const cleanFile = (doc.fileName || "document.pdf").replace(/[^a-zA-Z0-9._-]+/g, "_");
        let entryName = `${String(idx).padStart(2, "0")}_${slotLabel}_${cleanFile}`;
        let dedupe = 2;
        while (usedNames.has(entryName.toLowerCase())) {
          entryName = `${String(idx).padStart(2, "0")}_${slotLabel}_${dedupe}_${cleanFile}`;
          dedupe++;
        }
        usedNames.add(entryName.toLowerCase());
        zipEntries.push({ name: entryName, data: bytes });
        idx++;
      }

      const zipBlob = buildZipBlob(zipEntries);
      const safeStudent = (activeProfile.fullName || activeProfile.studentId || "Student")
        .replace(/[^a-zA-Z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
      const url = URL.createObjectURL(zipBlob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${safeStudent}_Application_Docs.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      pushToast(
        `Downloaded ZIP packet with ${zipEntries.length} core document${zipEntries.length > 1 ? "s" : ""}.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Could not build Application Packet ZIP.", "error");
    } finally {
      setBuildingZipPacket(false);
    }
  };

  const openMissingDocsEmailComposer = () => {
    if (!activeProfile) return;
    const missingLabels = (activeProfile.readiness?.missingCoreTypes || []).map((t) =>
      getVaultDocTypeLabel(t, activeProfile.customDocSlots)
    );
    const subject = `Action Required: Missing Application Documents — ${activeProfile.fullName} (UniHelp Consultants)`;
    const checklist =
      missingLabels.length > 0
        ? missingLabels.map((m, i) => `${i + 1}. ${m}`).join("\n")
        : "All required core documents are currently uploaded.";
    const body = `Dear ${activeProfile.fullName},\n\nTo submit your upcoming university applications without delay, please upload the following pending documents to your UniHelp Student Portal:\n\n${checklist}\n\nDirect Upload Portal:\n${getStudentUploadPortalUrl()}\n(Sign in using your registered email: ${activeProfile.email || formState.email || "your email"})\n\nPlease upload clear PDF or high-resolution scans at your earliest convenience.\n\nWarm regards,\nUniHelp Consultants`;
    const mailHref = `mailto:${encodeURIComponent(
      activeProfile.email || formState.email || ""
    )}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

    setComposer({
      mode: "email",
      title: "Email Missing Documents Checklist",
      recipientLabel: activeProfile.email || formState.email || "No student email on file",
      subject,
      body,
      href: mailHref,
    });
  };

  const handleUpdateAppStatus = async (logId: string, nextStatus: ApplicationStatus) => {
    if (!activeProfile) return;
    setUpdatingAppId(logId);
    try {
      const updated = await vaultApi.updateApplicationLog(activeProfile.studentId, logId, {
        status: nextStatus,
      });
      syncProfileState(updated);
      pushToast(`Application status updated to ${nextStatus}.`, "success");
    } catch (err: any) {
      pushToast(err?.message || "Failed to update application status.", "error");
    } finally {
      setUpdatingAppId(null);
    }
  };

  const handleDeleteAppLog = async (logId: string) => {
    if (!activeProfile) return;
    setUpdatingAppId(logId);
    try {
      const updated = await vaultApi.deleteApplicationLog(activeProfile.studentId, logId);
      syncProfileState(updated);
      setConfirmDeleteAppId(null);
      setSelectedAppIds((prev) => prev.filter((id) => id !== logId));
      pushToast("Application removed from tracker.", "info");
    } catch (err: any) {
      pushToast(err?.message || "Failed to remove application.", "error");
    } finally {
      setUpdatingAppId(null);
    }
  };

  const handleToggleVisaMilestone = async (index: number) => {
    if (!activeProfile || savingMilestones) return;
    const next: VisaMilestones = [...visaMilestones] as VisaMilestones;
    next[index] = !next[index];
    setSavingMilestones(true);
    try {
      const updated = await vaultApi.saveProfile(activeProfile.studentId, {
        visaMilestones: next,
      });
      syncProfileState(updated);
      pushToast(
        `${VISA_MILESTONE_STEPS[index].label} marked as ${next[index] ? "Complete" : "Pending"}.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Failed to update visa milestone.", "error");
    } finally {
      setSavingMilestones(false);
    }
  };

  // Document uploads (slot direct upload + queued batch upload)
  const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024;
  const MAX_BATCH_RAW_BYTES = 3.5 * 1024 * 1024; // ~4.7 MB base64 JSON per request — safe across all reverse proxies

  const uploadBatchedItems = async <T extends { docType: string; file: File }>(
    items: T[],
    onBatchSuccess?: (batchItems: T[], profile: StudentVaultProfileDetail | null) => void
  ): Promise<{ uploadedCount: number; latestProfile: StudentVaultProfileDetail | null }> => {
    if (!activeProfile) return { uploadedCount: 0, latestProfile: null };
    for (const item of items) {
      if (item.file.size === 0) {
        throw new Error(`"${item.file.name}" is empty (0 bytes) and cannot be uploaded.`);
      }
      if (item.file.size > MAX_SINGLE_FILE_BYTES) {
        throw new Error(
          `"${item.file.name}" is ${(item.file.size / (1024 * 1024)).toFixed(1)} MB. Maximum allowed per file is 15 MB.`
        );
      }
    }

    // Batch into small proxy-safe requests (max 2 small files or <= 3.5 MB raw per POST; larger files upload 1-by-1)
    const batches: T[][] = [];
    let currentBatch: T[] = [];
    let currentBytes = 0;
    for (const item of items) {
      if (
        currentBatch.length >= 2 ||
        (currentBatch.length > 0 && currentBytes + item.file.size > MAX_BATCH_RAW_BYTES)
      ) {
        batches.push(currentBatch);
        currentBatch = [];
        currentBytes = 0;
      }
      currentBatch.push(item);
      currentBytes += item.file.size;
    }
    if (currentBatch.length > 0) batches.push(currentBatch);

    let latestProfile: StudentVaultProfileDetail | null = null;
    let uploadedCount = 0;
    for (const batch of batches) {
      setUploadProgress(
        items.length > 1
          ? `Uploading ${Math.min(uploadedCount + batch.length, items.length)} of ${items.length}...`
          : `Uploading ${batch[0].file.name}...`
      );
      const payload = await Promise.all(
        batch.map(async (item) => ({
          docType: item.docType,
          fileName: item.file.name,
          mimeType: resolveFileMimeType(item.file),
          base64Data: await fileToBase64(item.file),
        }))
      );
      const res = await vaultApi.uploadCounselorDocuments(activeProfile.studentId, payload, {
        fullName: activeProfile.fullName,
        email: activeProfile.email || undefined,
        phone: activeProfile.phone || undefined,
      });
      uploadedCount += batch.length;
      if (res.profile) {
        latestProfile = res.profile;
        syncProfileState(res.profile);
      }
      onBatchSuccess?.(batch, res.profile || null);
    }
    return { uploadedCount, latestProfile };
  };

  const uploadFilesForSlot = async (slot: string, files: FileList | File[]) => {
    if (!activeProfile) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    setSlotUploading(slot);
    try {
      const { uploadedCount } = await uploadBatchedItems(list.map((file) => ({ docType: slot, file })));
      const slotName = getVaultDocTypeLabel(slot, activeProfile.customDocSlots);
      pushToast(
        `Uploaded ${uploadedCount} file${uploadedCount > 1 ? "s" : ""} to ${slotName}.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Document upload failed.", "error");
    } finally {
      setSlotUploading(null);
      setUploadProgress(null);
    }
  };

  const handleQueueFiles = (files: FileList | File[], defaultFolder: "app" | "other") => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    const nextItems: QueuedUploadFile[] = arr.map((file) => {
      const auto = autoClassifyDocType(file.name);
      const docType: string =
        defaultFolder === "other" && isApplicationDocType(auto) ? auto : auto;
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        docType,
      };
    });
    setQueuedFiles((prev) => [...prev, ...nextItems]);
  };

  const handleUploadQueue = async () => {
    if (!activeProfile || queuedFiles.length === 0) return;
    setUploadingQueue(true);
    const snapshot = [...queuedFiles];
    try {
      const { uploadedCount } = await uploadBatchedItems(snapshot, (doneBatch) => {
        const doneIds = new Set(doneBatch.map((b) => b.id));
        setQueuedFiles((prev) => prev.filter((q) => !doneIds.has(q.id)));
      });
      pushToast(
        `Uploaded & sorted ${uploadedCount} document${uploadedCount > 1 ? "s" : ""}.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Failed to upload queued files.", "error");
    } finally {
      setUploadingQueue(false);
      setUploadProgress(null);
    }
  };

  const handleToggleNaSlot = async (slot: string) => {
    if (!activeProfile) return;
    const cur = activeProfile.naDocTypes || [];
    const exists = cur.includes(slot);
    const next = exists ? cur.filter((d) => d !== slot) : [...cur, slot];
    const slotName = getVaultDocTypeLabel(slot, activeProfile.customDocSlots);
    try {
      const updated = await vaultApi.saveProfile(activeProfile.studentId, { naDocTypes: next });
      syncProfileState(updated);
      pushToast(
        exists ? `${slotName} restored as required.` : `${slotName} marked N/A.`,
        "info"
      );
    } catch (err: any) {
      pushToast(err?.message || "Could not update checklist status.", "error");
    }
  };

  const handleAddCustomSlot = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeProfile) return;
    const cleanLabel = newSlotLabel.trim().replace(/\s+/g, " ");
    if (!cleanLabel) {
      pushToast("Enter a document placeholder name.", "error");
      return;
    }
    const existingSlots = activeProfile.customDocSlots || [];
    if (existingSlots.length >= 30) {
      pushToast("Maximum 30 custom placeholders allowed per student.", "error");
      return;
    }
    const duplicateLabel =
      existingSlots.some((s) => s.label.toLowerCase() === cleanLabel.toLowerCase()) ||
      CORE_APPLICATION_DOC_TYPES.some(
        (core) => VAULT_DOC_TYPE_META[core].label.toLowerCase() === cleanLabel.toLowerCase()
      );
    if (duplicateLabel) {
      pushToast(`"${cleanLabel}" already exists in this student's checklist.`, "error");
      return;
    }

    const newSlot: CustomDocSlot = {
      id: createCustomDocSlotId(
        cleanLabel,
        existingSlots.map((s) => s.id)
      ),
      label: cleanLabel.slice(0, 80),
      description:
        newSlotDescription.trim().slice(0, 200) ||
        `Required supporting document: ${cleanLabel.slice(0, 80)}`,
      acceptedFormats: newSlotFormats.trim().slice(0, 80) || "PDF, JPG, PNG, DOC, DOCX",
    };

    setSavingCustomSlot(true);
    try {
      const updated = await vaultApi.saveProfile(activeProfile.studentId, {
        customDocSlots: [...existingSlots, newSlot],
      });
      syncProfileState(updated);
      setShowAddSlotModal(false);
      setNewSlotLabel("");
      setNewSlotDescription("");
      setNewSlotFormats("PDF, JPG, PNG, DOC, DOCX");
      pushToast(`Added "${newSlot.label}" document placeholder.`, "success");
    } catch (err: any) {
      pushToast(err?.message || "Could not add document placeholder.", "error");
    } finally {
      setSavingCustomSlot(false);
    }
  };

  const handleRemoveCustomSlot = async (slotId: string) => {
    if (!activeProfile) return;
    const existingSlots = activeProfile.customDocSlots || [];
    const removed = existingSlots.find((s) => s.id === slotId);
    const nextSlots = existingSlots.filter((s) => s.id !== slotId);
    const nextNa = (activeProfile.naDocTypes || []).filter((d) => d !== slotId);
    setSavingCustomSlot(true);
    try {
      const updated = await vaultApi.saveProfile(activeProfile.studentId, {
        customDocSlots: nextSlots,
        naDocTypes: nextNa,
      });
      syncProfileState(updated);
      setConfirmRemoveSlotId(null);
      pushToast(
        `Removed "${removed?.label || "custom"}" placeholder (uploaded files are kept safely in the list below).`,
        "info"
      );
    } catch (err: any) {
      pushToast(err?.message || "Could not remove document placeholder.", "error");
    } finally {
      setSavingCustomSlot(false);
    }
  };

  const handleStartEditDoc = (doc: StudentVaultDocItem) => {
    setEditingDocId(doc.id);
    setEditingDocName(doc.fileName);
    setEditingDocType(doc.docType || "OTHER");
  };

  const handleSaveDocEdit = async (docId: string) => {
    if (!activeProfile || !editingDocName.trim()) return;
    setSavingDocEdit(true);
    try {
      const res = await vaultApi.updateCounselorDocument(activeProfile.studentId, docId, {
        fileName: editingDocName.trim(),
        docType: editingDocType,
      });
      if (res.profile) {
        syncProfileState(res.profile);
      }
      setEditingDocId(null);
      pushToast("Document updated.", "success");
    } catch (err: any) {
      pushToast(err?.message || "Failed to update document.", "error");
    } finally {
      setSavingDocEdit(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!activeProfile || deletingDocId) return;
    setDeletingDocId(docId);
    try {
      const res = await vaultApi.deleteCounselorDocument(activeProfile.studentId, docId);
      setConfirmDeleteDocId(null);
      if (res?.profile) {
        syncProfileState(res.profile);
      } else {
        // Fallback if backend did not include refreshed profile
        const refreshed = await vaultApi.getProfile(activeProfile.studentId);
        syncProfileState(refreshed);
      }
      pushToast("Document deleted from vault.", "info");
    } catch (err: any) {
      pushToast(err?.message || "Could not delete document.", "error");
    } finally {
      setDeletingDocId(null);
    }
  };

  const handlePreviewDoc = async (doc: StudentVaultDocItem) => {
    setPreviewDoc(doc);
    setLoadingPreview(true);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    try {
      const { blob, contentType } = await vaultApi.fetchCounselorDocumentBlob(doc.id);
      const url = URL.createObjectURL(blob);
      setPreviewUrl(url);
      setPreviewMime(contentType || doc.mimeType);
    } catch (err: any) {
      pushToast(err?.message || "Could not load document preview.", "error");
      setPreviewDoc(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownloadDoc = async (doc: StudentVaultDocItem) => {
    try {
      const { blob } = await vaultApi.fetchCounselorDocumentBlob(doc.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.fileName || "document";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err: any) {
      pushToast(err?.message || "Download failed.", "error");
    }
  };

  // Profile Auto-Read CV & Transcript, Gemini AI OCR, Save
  const hasTranscriptDocument = useMemo(() => {
    if (!activeProfile) return false;
    return (activeProfile.documents || []).some((d) => {
      const t = String(d.docType || "").toUpperCase();
      if (t === "TRANSCRIPT" || t === "DEGREE" || t === "MATRIC_SSC" || t === "INTER_HSSC") {
        return true;
      }
      return /\b(transcript|marksheet|dmc|grade\s*sheet)\b/i.test(d.fileName || "");
    });
  }, [activeProfile]);

  const handleCancelLocalOcr = () => {
    if (ocrAbortRef.current) {
      ocrAbortRef.current.abort();
      ocrAbortRef.current = null;
    }
  };

  const handleLocalOcrScan = async (
    mode: "cv" | "transcript" | "cv_and_transcript" = "cv_and_transcript",
    options?: {
      targetDocIds?: string[];
      forceOcr?: boolean;
      isAutoFallback?: boolean;
    }
  ) => {
    if (!activeProfile) return;
    setShowReadMenu(false);

    const isTranscriptDocItem = (d: StudentVaultDocItem) => {
      const t = String(d.docType || "").toUpperCase();
      if (t === "TRANSCRIPT" || t === "DEGREE" || t === "MATRIC_SSC" || t === "INTER_HSSC") {
        return true;
      }
      return /\b(transcript|marksheet|mark\s*sheet|dmc|grade\s*sheet|academic\s*record)\b/i.test(
        d.fileName || ""
      );
    };

    const isCvDocItem = (d: StudentVaultDocItem) => {
      const t = String(d.docType || "").toUpperCase();
      if (t === "CV") return true;
      return /\b(cv|resume|curriculum\s*vitae|europass)\b/i.test(d.fileName || "");
    };

    const allDocs = activeProfile.documents || [];
    let selectedDocs: StudentVaultDocItem[] = [];

    if (options?.targetDocIds && options.targetDocIds.length > 0) {
      const idSet = new Set(options.targetDocIds);
      selectedDocs = allDocs.filter((d) => idSet.has(d.id) && isOcrEligibleDocument(d));
    } else {
      selectedDocs = allDocs.filter((d) => {
        if (!isOcrEligibleDocument(d)) return false;
        if (mode === "transcript") return isTranscriptDocItem(d);
        if (mode === "cv") return isCvDocItem(d);
        return isTranscriptDocItem(d) || isCvDocItem(d);
      });
    }

    // Prioritize TRANSCRIPT and CV docs first, cap at 5 docs per batch for crisp responsiveness
    selectedDocs = [...selectedDocs]
      .sort((a, b) => {
        const rank = (d: StudentVaultDocItem) => {
          const t = String(d.docType || "").toUpperCase();
          if (t === "TRANSCRIPT") return 0;
          if (t === "CV") return 1;
          if (t === "DEGREE") return 2;
          if (t === "INTER_HSSC") return 3;
          if (t === "MATRIC_SSC") return 4;
          return 5;
        };
        return rank(a) - rank(b);
      })
      .slice(0, 5);

    if (selectedDocs.length === 0) {
      if (!options?.isAutoFallback) {
        pushToast(
          mode === "transcript"
            ? "Upload a PDF or image Academic Transcript first to run the OCR Engine."
            : "Upload a PDF or image CV / Transcript first to run the OCR Engine.",
          "info"
        );
      }
      return;
    }

    const abortController = new AbortController();
    ocrAbortRef.current = abortController;
    setLocalOcrRunning(true);
    setLocalOcrProgress({
      stage: "initializing",
      fileName: selectedDocs[0].fileName,
      currentFileIndex: 1,
      totalFiles: selectedDocs.length,
      currentPage: 1,
      totalPages: 1,
      pageProgress: 5,
      overallPercent: 5,
      detail: `Downloading ${selectedDocs.length} scanned file${selectedDocs.length === 1 ? "" : "s"} for built-in OCR Engine...`,
    });

    try {
      const ocrInputs: OcrDocumentInput[] = [];
      for (const doc of selectedDocs) {
        if (abortController.signal.aborted) {
          throw new DOMException("OCR scan cancelled", "AbortError");
        }
        try {
          const { blob, contentType } = await vaultApi.fetchCounselorDocumentBlob(doc.id);
          ocrInputs.push({
            docId: doc.id,
            docType: doc.docType,
            fileName: doc.fileName,
            mimeType: doc.mimeType || contentType,
            blob,
          });
        } catch (dlErr) {
          console.warn(`[LocalOCR] Could not fetch ${doc.fileName}:`, dlErr);
        }
      }

      if (ocrInputs.length === 0) {
        pushToast("Could not download the uploaded document file(s) for OCR.", "error");
        return;
      }

      const ocrOutputs = await runLocalDocumentOcrBatch(ocrInputs, {
        forceOcr: options?.forceOcr ?? true,
        maxPagesPerPdf: 8,
        signal: abortController.signal,
        onProgress: (update) => setLocalOcrProgress(update),
      });

      const validOutputs = ocrOutputs.filter((o) => o.text && o.text.trim().length >= 20);
      if (validOutputs.length === 0) {
        pushToast(
          "OCR Engine could not detect readable text in the scan. Try uploading a sharper photo/PDF or use Gemini AI OCR.",
          "error"
        );
        return;
      }

      const ingested = await vaultApi.ingestOcrTexts(activeProfile.studentId, {
        mode,
        overwrite: false,
        documents: validOutputs.map((o) => ({
          docId: o.docId,
          docType: o.docType,
          slotLabel: getVaultDocTypeLabel(o.docType, activeProfile.customDocSlots),
          fileName: o.fileName,
          mimeType: o.mimeType,
          pagesProcessed: o.pagesProcessed,
          avgConfidence: o.avgConfidence,
          engine: o.ocrPagesCount > 0 ? ("local-ocr" as const) : ("pdf-text" as const),
          text: o.text,
        })),
      });

      syncProfileState(ingested.profile);
      setActiveTab("profile");
      if (mode === "transcript" || mode === "cv_and_transcript" || ingested.transcriptExtracted) {
        setTranscriptAutoExpanded(true);
      }

      const totalPages = validOutputs.reduce((acc, o) => acc + o.pagesProcessed, 0);
      const avgConf = Math.round(
        validOutputs.reduce((acc, o) => acc + o.avgConfidence, 0) / validOutputs.length
      );
      const coursesNote = ingested.transcriptExtracted
        ? ` · Transcript saved (${ingested.transcriptCoursesCount || 0} course${
            ingested.transcriptCoursesCount === 1 ? "" : "s"
          })`
        : "";
      pushToast(
        `Built-in OCR Engine read ${totalPages} page${totalPages === 1 ? "" : "s"} (${avgConf}% confidence)${coursesNote} and saved for Gemini AI.`,
        "success"
      );
    } catch (err: any) {
      if (err?.name === "AbortError") {
        pushToast("OCR scan cancelled.", "info");
      } else {
        pushToast(err?.message || "Built-in OCR scan failed.", "error");
      }
    } finally {
      ocrAbortRef.current = null;
      setLocalOcrRunning(false);
      setLocalOcrProgress(null);
      setOcrScanningSlotId(null);
    }
  };

  const handleOcrReadDocuments = async (
    targetDocs: StudentVaultDocItem[],
    options: {
      slotId: string;
      slotLabel?: string;
      forceOcr?: boolean;
    }
  ) => {
    if (!activeProfile || localOcrRunning) return;

    const eligible = targetDocs.filter(
      (d) => isOcrEligibleDocument(d) && (d.fileSizeBytes === undefined || d.fileSizeBytes > 0)
    );
    if (eligible.length === 0) {
      pushToast(
        "This document is not an OCR-supported PDF/image (or needs a fresh re-upload).",
        "info"
      );
      return;
    }

    const abortController = new AbortController();
    ocrAbortRef.current = abortController;
    setLocalOcrRunning(true);
    setOcrScanningSlotId(options.slotId);
    setLocalOcrProgress({
      stage: "initializing",
      fileName: eligible[0].fileName,
      currentFileIndex: 1,
      totalFiles: eligible.length,
      currentPage: 1,
      totalPages: 1,
      pageProgress: 5,
      overallPercent: 5,
      detail: `Loading ${eligible.length === 1 ? eligible[0].fileName : `${eligible.length} documents`} for OCR Auto-Reader...`,
    });

    try {
      const ocrInputs: OcrDocumentInput[] = [];
      for (const doc of eligible) {
        if (abortController.signal.aborted) {
          throw new DOMException("OCR scan cancelled", "AbortError");
        }
        try {
          const { blob, contentType } = await vaultApi.fetchCounselorDocumentBlob(doc.id);
          ocrInputs.push({
            docId: doc.id,
            docType: doc.docType,
            fileName: doc.fileName,
            mimeType: doc.mimeType || contentType,
            blob,
          });
        } catch (dlErr) {
          console.warn(`[DocOCR] Could not download ${doc.fileName}:`, dlErr);
        }
      }

      if (ocrInputs.length === 0) {
        pushToast("Could not download the document file(s) for OCR reading.", "error");
        return;
      }

      const ocrOutputs = await runLocalDocumentOcrBatch(ocrInputs, {
        forceOcr: Boolean(options.forceOcr),
        maxPagesPerPdf: 8,
        signal: abortController.signal,
        onProgress: (update) => setLocalOcrProgress(update),
      });

      const validOutputs = ocrOutputs.filter((o) => o.text && o.text.trim().length >= 10);
      if (validOutputs.length === 0) {
        pushToast(
          "No readable text was detected in this scan. Try Re-OCR or upload a clearer scan.",
          "error"
        );
        return;
      }

      const ingested = await vaultApi.ingestOcrTexts(activeProfile.studentId, {
        mode: "document",
        overwrite: false,
        documents: validOutputs.map((o) => ({
          docId: o.docId,
          docType: o.docType,
          slotLabel:
            options.slotLabel && eligible.length === 1
              ? options.slotLabel
              : getVaultDocTypeLabel(o.docType, activeProfile.customDocSlots),
          fileName: o.fileName,
          mimeType: o.mimeType,
          pagesProcessed: o.pagesProcessed,
          avgConfidence: o.avgConfidence,
          engine: o.ocrPagesCount > 0 ? ("local-ocr" as const) : ("pdf-text" as const),
          text: o.text,
        })),
      });

      syncProfileState(ingested.profile);

      // Refresh viewer modal if currently open on one of the re-scanned docs
      if (viewingOcrRecord && ingested.profile.documentOcrRecords?.[viewingOcrRecord.docId]) {
        setViewingOcrRecord(ingested.profile.documentOcrRecords[viewingOcrRecord.docId]);
      }

      const totalPages = validOutputs.reduce((acc, o) => acc + o.pagesProcessed, 0);
      const avgConf = Math.round(
        validOutputs.reduce((acc, o) => acc + o.avgConfidence, 0) / validOutputs.length
      );
      const labelPrefix =
        options.slotLabel && options.slotId !== "__ALL__"
          ? `${options.slotLabel}`
          : `${validOutputs.length} document${validOutputs.length === 1 ? "" : "s"}`;
      const fieldsNote =
        ingested.fieldsUpdated.length > 0
          ? ` · Updated ${ingested.fieldsUpdated.length} profile field${
              ingested.fieldsUpdated.length === 1 ? "" : "s"
            }`
          : "";
      const transcriptNote = ingested.transcriptExtracted
        ? ` · Transcript (${ingested.transcriptCoursesCount || 0} courses)`
        : "";
      pushToast(
        `OCR saved for ${labelPrefix} (${totalPages} page${totalPages === 1 ? "" : "s"}, ${avgConf}% confidence)${fieldsNote}${transcriptNote} — ready for Gemini AI.`,
        "success"
      );
    } catch (err: any) {
      if (err?.name === "AbortError") {
        pushToast("OCR reading cancelled.", "info");
      } else {
        pushToast(err?.message || "OCR reading failed.", "error");
      }
    } finally {
      ocrAbortRef.current = null;
      setLocalOcrRunning(false);
      setLocalOcrProgress(null);
      setOcrScanningSlotId(null);
    }
  };

  const handleOcrReadAllApplicationDocs = async () => {
    if (!activeProfile || localOcrRunning) return;
    const savedMap = activeProfile.documentOcrRecords || {};
    const eligibleAll = (activeProfile.documents || []).filter(
      (d) => isOcrEligibleDocument(d) && (d.fileSizeBytes === undefined || d.fileSizeBytes > 0)
    );
    if (eligibleAll.length === 0) {
      pushToast("Upload at least one PDF or image document first to run OCR.", "info");
      return;
    }
    const unread = eligibleAll.filter((d) => !savedMap[d.id]);
    const targets = unread.length > 0 ? unread : eligibleAll;
    await handleOcrReadDocuments(targets.slice(0, 20), {
      slotId: "__ALL__",
      forceOcr: unread.length === 0,
    });
  };

  const handleQuickReadCV = async (
    mode: "cv" | "transcript" | "cv_and_transcript" = "cv_and_transcript"
  ) => {
    if (!activeProfile) return;
    setShowReadMenu(false);
    setQuickReading(true);
    let autoOcrTargetIds: string[] = [];
    try {
      const res = await vaultApi.quickReadDocuments(activeProfile.studentId, {
        overwrite: false,
        mode,
        useAiForScannedTranscript: true,
      });
      syncProfileState(res.profile);
      setActiveTab("profile");
      if (mode === "transcript" || mode === "cv_and_transcript") {
        setTranscriptAutoExpanded(true);
      }

      const skippedDocs = (res.skippedScannedDocs || []).filter((d) =>
        isOcrEligibleDocument({ mimeType: d.mimeType, fileName: d.fileName })
      );
      autoOcrTargetIds = skippedDocs.map((d) => d.docId).filter(Boolean) as string[];

      // If scanned / image-based PDFs or photos were detected, seamlessly trigger the built-in OCR Engine!
      if (autoOcrTargetIds.length > 0) {
        pushToast(
          `Image-based PDF / scanned document detected (${skippedDocs.length} file${
            skippedDocs.length === 1 ? "" : "s"
          }) — starting built-in OCR Engine automatically...`,
          "info"
        );
      } else {
        const modeLabel =
          mode === "cv"
            ? "Auto-Read CV"
            : mode === "transcript"
            ? "Read Transcript"
            : "Read CV & Transcript";
        const transcriptNote = res.transcriptExtracted
          ? ` · Transcript saved (${res.transcriptCoursesCount || 0} course${
              res.transcriptCoursesCount === 1 ? "" : "s"
            }${res.usedGeminiForTranscript ? " via AI OCR" : ""})`
          : "";
        pushToast(
          `${modeLabel}: processed ${res.documentsProcessed} document${
            res.documentsProcessed === 1 ? "" : "s"
          } (${res.fieldsExtracted} field${res.fieldsExtracted === 1 ? "" : "s"})${transcriptNote}.`,
          "success"
        );
      }
    } catch (err: any) {
      pushToast(err?.message || "Could not auto-read documents.", "error");
    } finally {
      setQuickReading(false);
    }

    if (autoOcrTargetIds.length > 0) {
      await handleLocalOcrScan(mode, {
        targetDocIds: autoOcrTargetIds,
        forceOcr: true,
        isAutoFallback: true,
      });
    }
  };

  const handleGeminiExtract = async (mode: DocumentReadMode = "all") => {
    if (!activeProfile) return;
    setShowReadMenu(false);
    setExtractingGemini(true);
    try {
      const res = await vaultApi.extractWithGemini(activeProfile.studentId, { mode });
      syncProfileState(res.profile);
      setActiveTab("profile");
      if (res.transcriptExtracted || mode === "transcript" || mode === "cv_and_transcript") {
        setTranscriptAutoExpanded(true);
      }
      const transcriptNote = res.transcriptExtracted
        ? ` + Transcript saved (${res.transcriptCoursesCount || 0} courses)`
        : "";
      pushToast(
        `Gemini AI OCR processed ${res.documentsProcessed} document${
          res.documentsProcessed === 1 ? "" : "s"
        }${transcriptNote}. Review fields below.`,
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Gemini AI OCR failed.", "error");
    } finally {
      setExtractingGemini(false);
    }
  };

  const handleSaveTranscriptData = async (nextTranscript: ExtractedTranscriptData | null) => {
    if (!activeProfile) return;
    setSavingTranscript(true);
    try {
      const updated = await vaultApi.saveTranscriptData(
        activeProfile.studentId,
        nextTranscript,
        true
      );
      syncProfileState(updated);
      pushToast("Saved Academic Transcript details for future application forwarding.", "success");
    } catch (err: any) {
      pushToast(err?.message || "Could not save transcript details.", "error");
    } finally {
      setSavingTranscript(false);
    }
  };

  const handleSaveProfile = async (nextStatus?: "draft" | "verified") => {
    if (!activeProfile) return;
    setSavingProfile(true);
    try {
      const targetStatus = nextStatus || statusValue;
      const updated = await vaultApi.saveProfile(activeProfile.studentId, {
        fullName: formState.fullName.trim() || activeProfile.fullName,
        email: formState.email.trim() || activeProfile.email,
        phone: formState.phone.trim() || activeProfile.phone,
        status: targetStatus,
        extractedJson: formState,
      });
      syncProfileState(updated);
      pushToast(
        targetStatus === "verified"
          ? "Profile saved & marked Verified for Extension AutoFill."
          : "Student profile changes saved.",
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Failed to save profile changes.", "error");
    } finally {
      setSavingProfile(false);
    }
  };

  // Timeline & Follow-Up handlers
  const handleAddTimelineNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProfile || !noteText.trim()) return;
    setSavingNote(true);
    try {
      const updated = await vaultApi.addTimelineNote(activeProfile.studentId, {
        tag: noteTag,
        text: noteText.trim(),
        studentVisible: noteStudentVisible,
      });
      syncProfileState(updated);
      setNoteText("");
      pushToast(
        noteStudentVisible
          ? "Update logged & visible in Student Portal."
          : "Internal counselor note logged (hidden from student).",
        "success"
      );
    } catch (err: any) {
      pushToast(err?.message || "Failed to add counselor note.", "error");
    } finally {
      setSavingNote(false);
    }
  };

  // Student Portal PIN Management handlers
  const openPortalPinModal = () => {
    setGeneratedPortalPin(null);
    setShowPortalPinModal(true);
  };

  const handleGeneratePortalPin = async () => {
    if (!activeProfile || updatingPortalPin) return;
    setUpdatingPortalPin(true);
    try {
      const res = await vaultApi.manageStudentPortalPin(activeProfile.studentId, "generate");
      syncProfileState(res.profile);
      setGeneratedPortalPin(res.pin || null);
      pushToast("New 6-digit Student Portal PIN generated.", "success");
    } catch (err: any) {
      pushToast(err?.message || "Could not generate Student Portal PIN.", "error");
    } finally {
      setUpdatingPortalPin(false);
    }
  };

  const handleTogglePortalLock = async () => {
    if (!activeProfile || updatingPortalPin) return;
    const isLocked = Boolean(activeProfile.portalAccess?.locked);
    setUpdatingPortalPin(true);
    try {
      const res = await vaultApi.manageStudentPortalPin(
        activeProfile.studentId,
        isLocked ? "unlock" : "lock"
      );
      syncProfileState(res.profile);
      pushToast(
        isLocked
          ? "Student Portal access re-enabled."
          : "Student Portal access paused for this student.",
        "info"
      );
    } catch (err: any) {
      pushToast(err?.message || "Could not update portal lock status.", "error");
    } finally {
      setUpdatingPortalPin(false);
    }
  };

  const buildPortalInviteMessage = (pin?: string | null) => {
    if (!activeProfile) return "";
    const portalLink = getStudentUploadPortalUrl();
    const loginId = activeProfile.email || activeProfile.studentId;
    return [
      `Assalam-o-Alaikum ${activeProfile.fullName},`,
      ``,
      `Your Uni Help Consultants Student Portal is ready! You can track your university applications, check case timeline updates, verify your profile, and upload missing documents here:`,
      portalLink,
      ``,
      `Login Details:`,
      `• Student ID: ${activeProfile.studentId}`,
      activeProfile.email ? `• Email: ${activeProfile.email}` : null,
      pin ? `• 6-Digit Access PIN: ${pin}` : `• Use your 6-digit Access PIN shared by your counselor`,
      ``,
      `(Sign in using ${loginId} and your PIN.)`,
      ``,
      `Best regards,`,
      `Uni Help Consultants`,
    ]
      .filter((line) => line !== null)
      .join("\n");
  };

  const handleSaveFollowUp = async (override?: { text: string; scheduledAt: string }) => {
    if (!activeProfile) return;
    const text = (override ? override.text : followUpText).trim();
    const scheduledAt = (override ? override.scheduledAt : followUpScheduled).trim();
    setSavingFollowUp(true);
    try {
      const updated = await vaultApi.saveProfile(activeProfile.studentId, {
        followUp: text || scheduledAt ? { text, scheduledAt } : null,
      });
      syncProfileState(updated);
      pushToast("Follow-up reminder saved.", "success");
    } catch (err: any) {
      pushToast(err?.message || "Failed to save follow-up reminder.", "error");
    } finally {
      setSavingFollowUp(false);
    }
  };

  const handleSnoozeFollowUp = () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    tomorrow.setHours(10, 0, 0, 0);
    const formatted = tomorrow.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    const nextText =
      followUpText.trim() ||
      (kpiStats.nearest
        ? `Follow up on ${kpiStats.nearest.university} deadline (${kpiStats.nearest.deadline}).`
        : "Follow up with student on missing application documents.");
    setFollowUpText(nextText);
    setFollowUpScheduled(formatted);
    handleSaveFollowUp({ text: nextText, scheduledAt: formatted });
  };

  // Copy & Quick Actions
  const copyToClipboard = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      pushToast(`${label} copied to clipboard.`, "success");
    } catch {
      pushToast("Could not access clipboard automatically.", "error");
    }
  };

  const getStudentUploadPortalUrl = () => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return `${origin}/my-documents`;
  };

  const openWhatsAppComposer = () => {
    if (!activeProfile) return;
    const missingLabels = (activeProfile.readiness?.missingCoreTypes || []).map((t) =>
      getVaultDocTypeLabel(t, activeProfile.customDocSlots)
    );
    const portalLink = getStudentUploadPortalUrl();
    const missingSection =
      missingLabels.length > 0
        ? `To proceed with your university applications, please upload the following pending documents:\n${missingLabels
            .map((m) => `• ${m}`)
            .join("\n")}`
        : "Your core application documents are complete! Please let us know if you have any updated documents to share.";
    const body = `Assalam-o-Alaikum ${activeProfile.fullName},\n\nThis is your counselor from UniHelp Consultants.\n\n${missingSection}\n\nUpload directly to your Student Document Portal:\n${portalLink}\n(Use your registered email: ${activeProfile.email || "your email"})\n\nBest regards,\nUniHelp Consultants`;
    const cleanPhone = String(activeProfile.phone || formState.phone || "").replace(/[^\d]/g, "");
    const waHref = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(body)}`
      : `https://wa.me/?text=${encodeURIComponent(body)}`;

    setComposer({
      mode: "whatsapp",
      title: "Request Missing Docs (WhatsApp)",
      recipientLabel: activeProfile.phone || formState.phone || "Student WhatsApp",
      body,
      href: waHref,
    });
  };

  const openEmailComposer = () => {
    if (!activeProfile) return;
    const subject = `Application Status Update — ${activeProfile.fullName} (UniHelp Consultants)`;
    const appLines =
      normalizedApps.length > 0
        ? normalizedApps
            .map(
              (a, i) =>
                `${i + 1}. ${a.university}${a.program ? ` (${a.program})` : ""} — Status: ${a.status}${
                  a.deadline ? ` | Deadline: ${a.deadline}` : ""
                }`
            )
            .join("\n")
        : "We are preparing your university application shortlist and verifying your documents.";
    const body = `Dear ${activeProfile.fullName},\n\nHere is the latest update on your university applications with UniHelp Consultants:\n\n${appLines}\n\nDocument Readiness: ${activeProfile.readiness?.readyCount ?? 0} of ${activeProfile.readiness?.applicableCount ?? CORE_APPLICATION_DOC_TYPES.length} core documents ready.\nStudent Upload Portal: ${getStudentUploadPortalUrl()}\n\nPlease reply if you have any questions.\n\nWarm regards,\nUniHelp Consultants`;
    const mailHref = `mailto:${encodeURIComponent(
      activeProfile.email || formState.email || ""
    )}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

    setComposer({
      mode: "email",
      title: "Send Status Update Email",
      recipientLabel: activeProfile.email || formState.email || "No student email on file",
      subject,
      body,
      href: mailHref,
    });
  };

  const handleExportDossierPdf = () => {
    if (!activeProfile) return;
    try {
      downloadStudentDossierPdf({
        ...activeProfile,
        extractedJson: formState,
      });
      pushToast(`Downloaded Student Dossier PDF for ${activeProfile.fullName}.`, "success");
    } catch (err: any) {
      pushToast(err?.message || "Failed to generate Dossier PDF.", "error");
    }
  };

  const toggleAllGroups = (open: boolean) => {
    const next: Record<string, boolean> = {};
    for (const g of PROFILE_FIELD_GROUPS) next[g.id] = open;
    setExpandedGroups(next);
  };

  // ============================================
  // UNAUTHENTICATED COUNSELOR LOGIN VIEW
  // ============================================
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="bg-gradient-to-r from-[#1E3A8A] to-[#1D4ED8] px-6 py-6 text-white">
            <button
              type="button"
              onClick={() => onNavigate("/admin")}
              className="inline-flex items-center gap-1.5 text-xs text-blue-200 hover:text-white mb-3 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Admin Portal
            </button>
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-[#FACC15]">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight">Counselor Workspace Sign In</h1>
                <p className="text-xs text-blue-100">
                  Access Student Document Vault & Applications Tracker
                </p>
              </div>
            </div>
          </div>
          <form onSubmit={handleLoginSubmit} className="p-6 space-y-4">
            {loginError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{loginError}</span>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Counselor Email
              </label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="admin@unihelpconsultants.com"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100"
              />
            </div>
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white font-semibold text-sm py-2.5 transition disabled:opacity-60"
            >
              {loginLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Sign In to Workspace
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ============================================
  // MAIN COUNSELOR WORKSPACE
  // ============================================
  return (
    <div className="min-h-screen bg-[#F4F6FA] text-slate-900 flex flex-col">
      {/* ==================== TOP BRAND HEADER BAR ==================== */}
      <header className="px-3 sm:px-6 pt-3 sm:pt-4">
        <div className="max-w-[1600px] mx-auto bg-gradient-to-r from-[#1E3A8A] via-[#1E3A8A] to-[#1D4ED8] text-white rounded-2xl shadow-md px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          {/* Left: Breadcrumb & Active Student Identity */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-sm text-blue-200 mb-1">
              <button
                type="button"
                onClick={() => onNavigate("/admin")}
                className="hover:text-white transition inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Admin Dashboard
              </button>
              <span className="opacity-60">/</span>
              <span className="text-white/95 font-medium">Student Document Vault</span>
              <span className="opacity-40 mx-1">·</span>
              <button
                type="button"
                onClick={() => onNavigate("/")}
                className="hover:text-white transition inline-flex items-center gap-1 text-blue-200/90 cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5" />
                Website Home
              </button>
            </div>

            {activeProfile ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">
                  {activeProfile.fullName}
                </h1>
                <span className="text-xs sm:text-sm font-mono bg-white/10 border border-white/15 px-2 py-0.5 rounded-md text-blue-100">
                  {activeProfile.studentId}
                </span>
                {activeProfile.email && (
                  <span className="text-xs sm:text-sm text-blue-100 truncate">
                    {activeProfile.email}
                  </span>
                )}
                <select
                  aria-label="Student verification status"
                  value={statusValue}
                  onChange={(e) =>
                    handleHeaderStatusChange(e.target.value as "draft" | "verified")
                  }
                  className={`text-xs font-semibold rounded-full px-2.5 py-0.5 border focus:outline-none focus:ring-2 focus:ring-[#FACC15] cursor-pointer ${
                    statusValue === "verified"
                      ? "bg-emerald-400/20 text-emerald-200 border-emerald-300/40"
                      : "bg-amber-400/20 text-amber-200 border-amber-300/40"
                  }`}
                >
                  <option value="verified" className="text-slate-900 bg-white">
                    ● Verified
                  </option>
                  <option value="draft" className="text-slate-900 bg-white">
                    ● Draft
                  </option>
                </select>
              </div>
            ) : (
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                Counselor Workspace & Student Vault
              </h1>
            )}
          </div>

          {/* Right: 4 Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              disabled={!activeProfile}
              onClick={openCreateAppModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-semibold shadow-sm transition active:scale-[0.98] disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              Forward New Application
            </button>
            <button
              type="button"
              onClick={() => onNavigate("/admin/extension-settings")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs sm:text-sm font-medium transition"
            >
              <Puzzle className="w-4 h-4 text-blue-200" />
              Extension & Sync
            </button>
            <div className="relative" ref={readMenuRef}>
              <div className="inline-flex items-stretch rounded-xl bg-white shadow-sm overflow-hidden">
                <button
                  type="button"
                  disabled={!activeProfile || quickReading || extractingGemini || localOcrRunning}
                  onClick={() => handleQuickReadCV("cv_and_transcript")}
                  title="Read CV & Academic Transcript (automatically runs built-in OCR engine for scanned / image-based PDFs)"
                  className="inline-flex items-center gap-1.5 pl-3.5 pr-2.5 py-2 hover:bg-blue-50 text-[#1E3A8A] text-xs sm:text-sm font-semibold transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                >
                  {quickReading || localOcrRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                  ) : (
                    <Zap className="w-4 h-4 text-amber-500" />
                  )}
                  {localOcrRunning ? "Scanning OCR..." : "Read CV & Transcript"}
                </button>
                <button
                  type="button"
                  disabled={!activeProfile || quickReading || extractingGemini || localOcrRunning}
                  onClick={() => setShowReadMenu((prev) => !prev)}
                  aria-label="Choose CV or Transcript read option"
                  className="px-2 py-2 border-l border-slate-200 hover:bg-blue-50 text-[#1E3A8A] transition disabled:opacity-50 cursor-pointer"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>

              {showReadMenu && (
                <div className="absolute right-0 mt-2 w-76 rounded-xl bg-white border border-slate-200 shadow-xl py-1.5 z-50 text-left">
                  <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Smart Reader (Digital + Auto Scanned OCR)
                  </div>
                  <button
                    type="button"
                    onClick={() => handleQuickReadCV("cv_and_transcript")}
                    className="w-full px-3 py-2 hover:bg-blue-50 text-left flex items-start gap-2.5 transition cursor-pointer"
                  >
                    <Zap className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Read CV + Transcript
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Reads digital PDFs/DOCX &amp; auto-runs Built-in OCR on image-based PDFs &amp; scans.
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickReadCV("cv")}
                    className="w-full px-3 py-2 hover:bg-slate-50 text-left flex items-start gap-2.5 transition cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-[#1E3A8A] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">Read CV Only</div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Extracts profile fields from digital or scanned CV without modifying transcript.
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickReadCV("transcript")}
                    className="w-full px-3 py-2 hover:bg-slate-50 text-left flex items-start gap-2.5 transition cursor-pointer"
                  >
                    <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">Read Transcript Only</div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Extracts university, CGPA, grade scale, credits &amp; course list into Saved Transcript.
                      </div>
                    </div>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-indigo-500">
                    Built-in Scanned PDF / Image OCR Engine
                  </div>
                  <button
                    type="button"
                    onClick={() => handleLocalOcrScan("cv_and_transcript", { forceOcr: true })}
                    className="w-full px-3 py-2 hover:bg-indigo-50 text-left flex items-start gap-2.5 transition cursor-pointer"
                  >
                    <ScanText className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        OCR Engine: Scanned CV + Transcript
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Renders image-converted PDFs &amp; photos locally with contrast enhancement (no API key needed).
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLocalOcrScan("transcript", { forceOcr: true })}
                    className="w-full px-3 py-2 hover:bg-indigo-50 text-left flex items-start gap-2.5 transition cursor-pointer"
                  >
                    <BookOpen className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        OCR Engine: Scanned Transcript Only
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Force-scan image-based PDF / photo transcripts &amp; DMCs page by page.
                      </div>
                    </div>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => handleGeminiExtract("cv_and_transcript")}
                    className="w-full px-3 py-2 hover:bg-amber-50 text-left flex items-start gap-2.5 transition cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Gemini AI OCR (CV + Transcript)
                      </div>
                      <div className="text-[11px] text-slate-500 leading-snug">
                        Cloud AI multimodal extraction for handwritten or complex multi-column tables.
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={!activeProfile || extractingGemini || quickReading || localOcrRunning}
              onClick={() => handleGeminiExtract("all")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#172554] text-xs sm:text-sm font-bold shadow-sm transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {extractingGemini ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              Gemini AI OCR
            </button>
          </div>
        </div>
      </header>

      {/* Live Built-in Scanned PDF / Image OCR Progress Bar */}
      {localOcrRunning && localOcrProgress && (
        <div className="bg-indigo-50 border-b border-indigo-200 px-4 sm:px-6 py-2.5">
          <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-[#1E3A8A] text-white flex items-center justify-center shrink-0">
                <ScanText className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1E3A8A] truncate">
                  Built-in Scanned PDF &amp; Image OCR Engine · File {localOcrProgress.currentFileIndex}/{localOcrProgress.totalFiles} (Page {localOcrProgress.currentPage}/{localOcrProgress.totalPages})
                </div>
                <div className="text-[11px] text-indigo-700 truncate">
                  {localOcrProgress.detail}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="w-36 sm:w-48 h-2 bg-indigo-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#1E3A8A] rounded-full transition-all duration-200"
                  style={{ width: `${Math.max(4, localOcrProgress.overallPercent)}%` }}
                />
              </div>
              <span className="text-xs font-bold text-[#1E3A8A] tabular-nums w-9 text-right">
                {localOcrProgress.overallPercent}%
              </span>
              <button
                type="button"
                onClick={handleCancelLocalOcr}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-indigo-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-700 text-xs font-semibold transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MAIN WORKSPACE LAYOUT ==================== */}
      <main className="max-w-[1600px] w-full mx-auto px-3 sm:px-6 py-4 flex-1 flex flex-col lg:flex-row gap-4 sm:gap-5">
        {/* ==================== LEFT STICKY SIDEBAR ==================== */}
        <aside className="w-full lg:w-[300px] xl:w-[312px] shrink-0 flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden flex flex-col">
            {/* Sidebar Header */}
            <div className="p-4 border-b border-slate-100">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2 text-slate-800 font-bold text-sm">
                  <Users className="w-4 h-4 text-[#1E3A8A]" />
                  <span>
                    All Students{" "}
                    <span className="text-slate-400 font-medium tabular-nums">
                      ({profilesList.length})
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => loadProfilesList()}
                    title="Refresh students"
                    className="p-1.5 rounded-lg text-slate-500 hover:text-[#1E3A8A] hover:bg-slate-100 transition cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingProfiles ? "animate-spin" : ""}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowImportStudentsCsvModal(true)}
                    title="Bulk import students via CSV"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-[#1E3A8A] border border-slate-200 text-[11px] font-semibold transition cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewStudentModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    New
                  </button>
                </div>
              </div>

              {/* Search Input */}
              <div className="relative mb-3">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Search student name or ID..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 outline-none transition"
                />
              </div>

              {/* Filter Tabs */}
              <div className="grid grid-cols-3 bg-slate-100 p-1 rounded-xl text-xs font-medium">
                {(["all", "verified", "draft"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setStudentFilter(f)}
                    className={`py-1.5 rounded-lg capitalize transition ${
                      studentFilter === f
                        ? "bg-white text-[#1E3A8A] shadow-sm font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {/* Clickable Student List */}
            <div className="divide-y divide-slate-100 max-h-[390px] overflow-y-auto">
              {loadingProfiles && profilesList.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1E3A8A]" />
                  Loading student vaults...
                </div>
              ) : filteredStudents.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                  <p>No matching students found.</p>
                  <button
                    type="button"
                    onClick={() => setShowNewStudentModal(true)}
                    className="text-[#1E3A8A] font-semibold hover:underline"
                  >
                    + Create a student vault
                  </button>
                </div>
              ) : (
                filteredStudents.map((s) => {
                  const isActive =
                    activeProfile?.studentId === s.studentId || activeProfile?.id === s.id;
                  const ready = s.readiness?.readyCount ?? 0;
                  const applicable = s.readiness?.applicableCount ?? CORE_APPLICATION_DOC_TYPES.length;
                  const pct = applicable > 0 ? Math.round((ready / applicable) * 100) : 100;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleSelectStudent(s.studentId)}
                      className={`w-full text-left px-4 py-3 transition border-l-4 ${
                        isActive
                          ? "bg-blue-50/75 border-l-[#1E3A8A]"
                          : "bg-white hover:bg-slate-50 border-l-transparent"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p
                            className={`text-xs font-bold truncate ${
                              isActive ? "text-[#1E3A8A]" : "text-slate-900"
                            }`}
                          >
                            {s.fullName}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                            {s.studentId}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            s.status === "verified"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-amber-50 text-amber-800 border-amber-200"
                          }`}
                        >
                          {s.status === "verified" ? "Verified" : "Draft"}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2 tabular-nums">
                        <span className="font-semibold text-[#1E3A8A]">
                          {s.applicationCount ?? 0} apps
                        </span>
                        <span>
                          {s.docCount} {s.docCount === 1 ? "file" : "files"}
                        </span>
                        <span>
                          Core {ready}/{applicable}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1.5">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct === 100 ? "bg-emerald-500" : "bg-[#1D4ED8]"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Bottom: AutoFill Chrome Extension Card */}
            <div className="p-3.5 bg-slate-50/90 border-t border-slate-200/80">
              <div className="flex items-start gap-2.5 mb-3">
                <div className="w-9 h-9 rounded-xl bg-[#1E3A8A] text-[#FACC15] flex items-center justify-center shrink-0 shadow-sm">
                  <Puzzle className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-slate-800">AutoFill Chrome Extension</h4>
                  <p className="text-[11px] text-slate-500">v2.1.0 · Download & sync with portal</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <a
                  href="/downloads/unihelp-autofill-extension.zip"
                  download="unihelp-autofill-extension.zip"
                  className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#172554] text-xs font-bold shadow-sm transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download .zip
                </a>
                <button
                  type="button"
                  onClick={() => onNavigate("/admin/extension-settings")}
                  className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#FACC15]" />
                  Sync Token
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* ==================== RIGHT MAIN WORKSPACE ==================== */}
        <section className="flex-1 min-w-0 flex flex-col gap-4">
          {loadingDetail && !activeProfile ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-16 text-center flex flex-col items-center gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-[#1E3A8A]" />
              <p className="text-sm font-semibold text-slate-700">Loading student workspace...</p>
            </div>
          ) : !activeProfile ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-14 text-center space-y-3">
              <FolderOpen className="w-10 h-10 text-slate-300 mx-auto" />
              <h2 className="text-base font-bold text-slate-800">No Student Selected</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Select a student from the left sidebar or create a new Student Document Vault to
                manage applications, documents, AI profile fields, and timeline notes.
              </p>
              <button
                type="button"
                onClick={() => setShowNewStudentModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
              >
                <UserPlus className="w-4 h-4" />
                Create New Student Vault
              </button>
            </div>
          ) : (
            <>
              {/* 1. 5-CARD DYNAMIC KPI SUMMARY STRIP */}
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
                {/* Total Forwarded */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-1.5">
                    <span>Total Forwarded</span>
                    <span className="w-7 h-7 rounded-lg bg-blue-50 text-[#1D4ED8] flex items-center justify-center">
                      <Send className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-2xl font-extrabold text-slate-900">
                      {kpiStats.total}
                    </span>
                    <span className="text-xs text-slate-500 font-medium">Total</span>
                  </div>
                  <p className="text-[11px] text-blue-700 font-medium mt-1">
                    {kpiStats.uniqueCountries > 0
                      ? `Across ${kpiStats.uniqueCountries} ${
                          kpiStats.uniqueCountries === 1 ? "country" : "countries"
                        }`
                      : "Log university portals"}
                  </p>
                </div>

                {/* Under Review */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-1.5">
                    <span>Under Review</span>
                    <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                      <Clock className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-2xl font-extrabold text-slate-900">
                      {kpiStats.underReview}
                    </span>
                    <span className="text-xs text-amber-600 font-medium">Pending</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Forwarded / Review</p>
                </div>

                {/* Offers Received */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-1.5">
                    <span>Offers Received</span>
                    <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-2xl font-extrabold text-emerald-700">
                      {kpiStats.offers}
                    </span>
                    <span className="text-xs text-emerald-600 font-medium">Admits</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Cond. / Uncond.</p>
                </div>

                {/* Missing Docs */}
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-1.5">
                    <span>Missing Docs</span>
                    <span className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                      <AlertTriangle className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5 tabular-nums">
                    <span
                      className={`text-2xl font-extrabold ${
                        kpiStats.missingDocs > 0 ? "text-rose-600" : "text-emerald-700"
                      }`}
                    >
                      {kpiStats.missingDocs}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        kpiStats.missingDocs > 0 ? "text-rose-500" : "text-emerald-600"
                      }`}
                    >
                      {kpiStats.missingDocs > 0 ? "Action" : "Ready"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("application_docs")}
                    className="text-left text-[11px] text-rose-600 hover:underline font-medium mt-1"
                  >
                    View checklist →
                  </button>
                </div>

                {/* Nearest Upcoming Deadline */}
                <div className="col-span-2 sm:col-span-1 bg-gradient-to-br from-[#1E3A8A] to-[#1D4ED8] text-white rounded-2xl shadow-sm p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-medium text-blue-200 mb-1.5">
                    <span>Nearest Deadline</span>
                    <span className="w-7 h-7 rounded-lg bg-white/15 text-[#FACC15] flex items-center justify-center">
                      <Calendar className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="text-lg font-extrabold text-[#FACC15] leading-tight truncate tabular-nums">
                    {kpiStats.nearest?.deadline || "No deadlines"}
                  </div>
                  <p className="text-[11px] text-blue-100 truncate mt-1">
                    {kpiStats.nearest
                      ? `${kpiStats.nearest.university}${
                          kpiStats.nearest.program ? ` – ${kpiStats.nearest.program}` : ""
                        }`
                      : "Add application to track"}
                  </p>
                </div>
              </div>

              {/* 2. MAIN WORKSPACE CARD (5 Tabs + Content) */}
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden flex flex-col">
                {/* Tab Bar */}
                <div className="border-b border-slate-200 px-3 sm:px-5 flex flex-wrap items-center justify-between gap-2 bg-white">
                  <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setActiveTab("overview")}
                      className={`whitespace-nowrap px-3 py-3.5 text-xs sm:text-sm flex items-center gap-1.5 border-b-2 transition ${
                        activeTab === "overview"
                          ? "border-[#1E3A8A] text-[#1E3A8A] font-semibold"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <ClipboardList className="w-4 h-4" />
                      Overview & Applications
                      <span className="ml-0.5 text-xs px-1.5 py-0.5 rounded-full bg-blue-50 text-[#1E3A8A] tabular-nums">
                        {normalizedApps.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("application_docs")}
                      className={`whitespace-nowrap px-3 py-3.5 text-xs sm:text-sm flex items-center gap-1.5 border-b-2 transition ${
                        activeTab === "application_docs"
                          ? "border-[#1E3A8A] text-[#1E3A8A] font-semibold"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <FolderOpen className="w-4 h-4" />
                      Application Documents
                      <span className="ml-0.5 text-xs text-slate-400 tabular-nums">
                        ({applicationDocs.length})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("other_docs")}
                      className={`whitespace-nowrap px-3 py-3.5 text-xs sm:text-sm flex items-center gap-1.5 border-b-2 transition ${
                        activeTab === "other_docs"
                          ? "border-[#1E3A8A] text-[#1E3A8A] font-semibold"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <FolderArchive className="w-4 h-4" />
                      Other Important Docs
                      <span className="ml-0.5 text-xs text-slate-400 tabular-nums">
                        ({allOtherDocsCount})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("profile")}
                      className={`whitespace-nowrap px-3 py-3.5 text-xs sm:text-sm flex items-center gap-1.5 border-b-2 transition ${
                        activeTab === "profile"
                          ? "border-[#1E3A8A] text-[#1E3A8A] font-semibold"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <UserCheck className="w-4 h-4" />
                      AI Profile & Details
                      <span className="ml-0.5 text-xs text-slate-400 tabular-nums">
                        ({profileCompletion.filled}/{profileCompletion.total})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("timeline")}
                      className={`whitespace-nowrap px-3 py-3.5 text-xs sm:text-sm flex items-center gap-1.5 border-b-2 transition ${
                        activeTab === "timeline"
                          ? "border-[#1E3A8A] text-[#1E3A8A] font-semibold"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <MessageSquare className="w-4 h-4" />
                      Case Timeline & Notes
                      {(activeProfile.timeline || []).length > 0 && (
                        <span className="ml-0.5 text-xs text-slate-400 tabular-nums">
                          ({activeProfile.timeline?.length})
                        </span>
                      )}
                    </button>
                  </nav>

                  <div className="flex items-center gap-2 shrink-0 py-1.5">
                    <button
                      type="button"
                      onClick={openPortalPinModal}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
                        activeProfile.portalAccess?.locked
                          ? "bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100"
                          : activeProfile.portalAccess?.hasPin
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100"
                          : "bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100"
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {activeProfile.portalAccess?.locked
                        ? "Portal Paused"
                        : activeProfile.portalAccess?.hasPin
                        ? "Student PIN Active"
                        : "Issue Portal PIN"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        copyToClipboard(getStudentUploadPortalUrl(), "Student Portal URL")
                      }
                      className="text-xs font-semibold text-[#1E3A8A] hover:text-[#1D4ED8] inline-flex items-center gap-1 py-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Student Portal Link
                    </button>
                  </div>
                </div>

                {/* Tab Content Panels */}
                <div className="p-4 sm:p-6">
                  {/* ========== TAB 1: OVERVIEW & APPLICATIONS ========== */}
                  {activeTab === "overview" && (
                    <div className="space-y-5">
                      {/* Smart Missing-Docs Readiness Alert + 1-Click Request & ZIP Packet Bar */}
                      {(activeProfile.readiness?.missingCoreTypes?.length || 0) > 0 ? (
                        <div className="rounded-2xl border border-amber-200 bg-amber-50/75 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                              <span>
                                {activeProfile.readiness?.missingCoreTypes.length} Required Core Document
                                {(activeProfile.readiness?.missingCoreTypes.length || 0) > 1 ? "s" : ""} Still Missing
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {(activeProfile.readiness?.missingCoreTypes || []).map((docType) => (
                                <span
                                  key={docType}
                                  className="px-2 py-0.5 rounded-md bg-white border border-amber-200 text-amber-900 text-[11px] font-semibold"
                                >
                                  {getVaultDocTypeLabel(docType, activeProfile.customDocSlots)}
                                </span>
                              ))}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={openWhatsAppComposer}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition cursor-pointer"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Request via WhatsApp
                            </button>
                            <button
                              type="button"
                              onClick={openMissingDocsEmailComposer}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-950 text-xs font-semibold transition cursor-pointer"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              Email Missing List
                            </button>
                            {applicationDocs.length > 0 && (
                              <button
                                type="button"
                                disabled={buildingZipPacket}
                                onClick={handleDownloadApplicationPacketZip}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold transition cursor-pointer"
                              >
                                {buildingZipPacket ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <PackageCheck className="w-3.5 h-3.5 text-[#FACC15]" />
                                )}
                                Packet (.zip)
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        applicationDocs.length > 0 && (
                          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>
                                All required Core Application Documents ({applicationDocs.length} file
                                {applicationDocs.length > 1 ? "s" : ""}) are uploaded and ready for submission.
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={buildingZipPacket}
                              onClick={handleDownloadApplicationPacketZip}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold transition shrink-0 cursor-pointer"
                            >
                              {buildingZipPacket ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <PackageCheck className="w-3.5 h-3.5 text-[#FACC15]" />
                              )}
                              Download Application Packet (.zip)
                            </button>
                          </div>
                        )
                      )}

                      {/* Header & Actions */}
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div>
                          <h2 className="text-base sm:text-lg font-bold text-slate-900">
                            Applications Forwarded Tracker
                          </h2>
                          <p className="text-xs text-slate-500">
                            Track every university submission, portal type, deadline urgency, and update statuses in real time.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowTranscriptQuickModal(true)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold shadow-xs transition cursor-pointer ${
                              activeProfile?.transcriptData
                                ? "bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-[#1E3A8A]"
                                : "bg-white hover:bg-indigo-50 border-slate-200 hover:border-indigo-300 text-slate-700 hover:text-[#1E3A8A]"
                            }`}
                          >
                            <GraduationCap className="w-3.5 h-3.5 text-indigo-600" />
                            {activeProfile?.transcriptData ? (
                              <span>
                                Saved Transcript
                                {activeProfile.transcriptData.overallCgpa
                                  ? ` · ${activeProfile.transcriptData.overallCgpa}`
                                  : ""}
                                {activeProfile.transcriptData.courses?.length
                                  ? ` (${activeProfile.transcriptData.courses.length} courses)`
                                  : ""}
                              </span>
                            ) : (
                              <span>Saved Transcript</span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowImportAppsCsvModal(true)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-blue-50 border border-slate-200 hover:border-[#1E3A8A] text-slate-700 hover:text-[#1E3A8A] text-xs font-semibold shadow-xs transition cursor-pointer"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                            Import CSV
                          </button>
                          <button
                            type="button"
                            onClick={openCreateAppModal}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Log Forwarded Application
                          </button>
                        </div>
                      </div>

                      {/* Search, Filter & Nearest Deadline Sort Toolbar */}
                      <div className="flex flex-col md:flex-row md:items-center gap-2.5 bg-slate-50/80 border border-slate-200/80 rounded-xl p-2.5">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={appSearch}
                            onChange={(e) => setAppSearch(e.target.value)}
                            placeholder="Search university, program, portal, or notes..."
                            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:border-[#1D4ED8] outline-none"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Filter applications by country"
                            value={countryFilter}
                            onChange={(e) => setCountryFilter(e.target.value)}
                            className="text-xs rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 outline-none focus:border-[#1D4ED8]"
                          >
                            <option value="ALL">All Countries</option>
                            {availableCountries.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label="Filter applications by status"
                            value={appStatusFilter}
                            onChange={(e) => setAppStatusFilter(e.target.value)}
                            className="text-xs rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 outline-none focus:border-[#1D4ED8]"
                          >
                            <option value="ALL">All Statuses</option>
                            {APPLICATION_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setSortByDeadline((prev) => !prev)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                              sortByDeadline
                                ? "bg-[#1E3A8A] text-white border-[#1E3A8A]"
                                : "bg-white text-slate-700 border-slate-200 hover:border-[#1E3A8A]"
                            }`}
                          >
                            <ArrowUpDown className="w-3.5 h-3.5" />
                            Nearest Deadline
                          </button>
                        </div>
                      </div>

                      {/* Bulk Selection Action Bar */}
                      {selectedAppIds.length > 0 && (
                        <div className="rounded-xl bg-[#1E3A8A] text-white px-4 py-3 space-y-3 shadow-sm">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="text-xs font-semibold">
                              <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-[#FACC15] text-[#172554] font-bold mr-2 tabular-nums">
                                {selectedAppIds.length}
                              </span>
                              selected program{selectedAppIds.length > 1 ? "s" : ""}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={runningBatchApp}
                                onClick={() => setShowBulkPortalBar((v) => !v)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                                  showBulkPortalBar
                                    ? "bg-[#FACC15] text-[#172554]"
                                    : "bg-white/15 hover:bg-white/25 text-white border border-white/25"
                                }`}
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                Save Portal & Login
                              </button>
                              <select
                                aria-label="Bulk target status"
                                value={batchStatusValue}
                                onChange={(e) =>
                                  setBatchStatusValue(e.target.value as ApplicationStatus)
                                }
                                className="text-xs rounded-lg bg-white text-slate-900 font-semibold px-2.5 py-1.5 outline-none"
                              >
                                {APPLICATION_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={runningBatchApp}
                                onClick={handleBatchApplyStatus}
                                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                              >
                                {runningBatchApp ? "Updating..." : "Apply Status"}
                              </button>
                              {confirmBatchDelete ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={runningBatchApp}
                                    onClick={handleBatchDeleteApps}
                                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                                  >
                                    Confirm Delete ({selectedAppIds.length})
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmBatchDelete(false)}
                                    className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={runningBatchApp}
                                  onClick={() => setConfirmBatchDelete(true)}
                                  className="px-3 py-1.5 rounded-lg bg-rose-500/90 hover:bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedAppIds([]);
                                  setConfirmBatchDelete(false);
                                  setShowBulkPortalBar(false);
                                }}
                                className="px-2 py-1.5 text-xs text-blue-200 hover:text-white cursor-pointer"
                              >
                                Clear
                              </button>
                            </div>
                          </div>

                          {showBulkPortalBar && (
                            <div className="pt-2.5 border-t border-white/15 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  aria-label="Bulk portal type"
                                  value={bulkPortalType}
                                  onChange={(e) => setBulkPortalType(e.target.value)}
                                  className="text-xs rounded-lg bg-white text-slate-900 font-semibold px-2.5 py-1.5 outline-none"
                                >
                                  <option value="">Keep current portal type</option>
                                  {PORTAL_TYPE_OPTIONS.map((pt) => (
                                    <option key={pt} value={pt}>
                                      {pt}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  value={bulkPortalUrl}
                                  onChange={(e) => setBulkPortalUrl(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      handleBatchApplyPortal();
                                    }
                                  }}
                                  placeholder="Portal URL (e.g., https://my.uni-assist.de)..."
                                  className="flex-1 min-w-[200px] text-xs rounded-lg bg-white text-slate-900 placeholder:text-slate-400 px-3 py-1.5 outline-none"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  value={bulkPortalUsername}
                                  onChange={(e) => setBulkPortalUsername(e.target.value)}
                                  placeholder={`Portal email/username (optional${activeProfile.email ? `, e.g. ${activeProfile.email}` : ""})`}
                                  autoComplete="off"
                                  className="flex-1 min-w-[180px] text-xs rounded-lg bg-white text-slate-900 placeholder:text-slate-400 px-3 py-1.5 outline-none"
                                />
                                <div className="relative flex-1 min-w-[170px]">
                                  <input
                                    type={showBulkPortalPassword ? "text" : "password"}
                                    value={bulkPortalPassword}
                                    onChange={(e) => setBulkPortalPassword(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        handleBatchApplyPortal();
                                      }
                                    }}
                                    placeholder="Portal password (optional, encrypted)"
                                    autoComplete="new-password"
                                    className="w-full text-xs rounded-lg bg-white text-slate-900 placeholder:text-slate-400 pl-3 pr-8 py-1.5 outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowBulkPortalPassword((v) => !v)}
                                    title={showBulkPortalPassword ? "Hide password" : "Show password"}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                                  >
                                    {showBulkPortalPassword ? (
                                      <EyeOff className="w-3.5 h-3.5" />
                                    ) : (
                                      <Eye className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  disabled={runningBatchApp}
                                  onClick={handleBatchApplyPortal}
                                  className="px-3.5 py-1.5 rounded-lg bg-[#FACC15] hover:bg-amber-300 disabled:opacity-50 text-[#172554] text-xs font-bold transition cursor-pointer inline-flex items-center gap-1"
                                >
                                  {runningBatchApp ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Check className="w-3.5 h-3.5" />
                                  )}
                                  Save to Selected
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowBulkPortalBar(false)}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="text-blue-200 font-medium mr-1">Quick portals:</span>
                                {PORTAL_URL_PRESETS.map((preset) => (
                                  <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => {
                                      setBulkPortalType(preset.portalType);
                                      setBulkPortalUrl(preset.url);
                                    }}
                                    className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-blue-50 font-medium transition cursor-pointer"
                                  >
                                    {preset.label}
                                  </button>
                                ))}
                                {(activeProfile.email || formState.email) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBulkPortalUsername(activeProfile.email || formState.email || "")
                                    }
                                    className="px-2 py-0.5 rounded-md bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-medium transition cursor-pointer"
                                  >
                                    Use Student Email
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Interactive Applications Table */}
                      <div className="border border-slate-200 rounded-2xl overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse min-w-[880px]">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                                <th className="pl-4 pr-2 py-3 w-9">
                                  <input
                                    type="checkbox"
                                    aria-label="Select all visible applications"
                                    checked={
                                      filteredApps.length > 0 &&
                                      filteredApps.every((a) => selectedAppIds.includes(a.id))
                                    }
                                    onChange={toggleSelectAllFilteredApps}
                                    className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A] cursor-pointer"
                                  />
                                </th>
                                <th className="px-3 py-3">University & Program</th>
                                <th className="px-3 py-3">Country</th>
                                <th className="px-3 py-3">Intake & Portal Link</th>
                                <th className="px-3 py-3">Forwarded / Deadline</th>
                                <th className="px-3 py-3">Application Status</th>
                                <th className="px-4 py-3 text-right">Quick Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-xs">
                              {filteredApps.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={7}
                                    className="px-6 py-10 text-center text-slate-500"
                                  >
                                    <p className="font-semibold text-slate-700 mb-1">
                                      {normalizedApps.length === 0
                                        ? "No university applications forwarded yet"
                                        : "No applications match your active search or filters"}
                                    </p>
                                    <p className="text-xs text-slate-500 mb-3">
                                      Log a forwarded portal application manually, bulk upload a CSV spreadsheet, or sync directly from the UniHelp Chrome Extension.
                                    </p>
                                    <div className="inline-flex flex-wrap items-center justify-center gap-2">
                                      <button
                                        type="button"
                                        onClick={openCreateAppModal}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        Forward First Application
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setShowImportAppsCsvModal(true)}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#1E3A8A] text-slate-700 text-xs font-semibold cursor-pointer"
                                      >
                                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                                        Import from CSV
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              ) : (
                                filteredApps.map((app) => {
                                  const statusStyle =
                                    STATUS_SELECT_STYLES[app.status] ||
                                    STATUS_SELECT_STYLES.Draft;
                                  const isSelected = selectedAppIds.includes(app.id);
                                  const urgency = getDeadlineUrgency(app.deadline, app.status);
                                  const safePortalUrl = normalizeSafePortalUrl(app.portalUrl);
                                  const isEditingPortal = editingPortalRowId === app.id;
                                  return (
                                    <tr
                                      key={app.id}
                                      className={`transition align-top ${
                                        isSelected
                                          ? "bg-blue-50/50"
                                          : "hover:bg-slate-50/70"
                                      }`}
                                    >
                                      <td className="pl-4 pr-2 py-3.5">
                                        <input
                                          type="checkbox"
                                          aria-label={`Select ${app.university}`}
                                          checked={isSelected}
                                          onChange={() => toggleSelectApp(app.id)}
                                          className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A] cursor-pointer mt-0.5"
                                        />
                                      </td>
                                      <td className="px-3 py-3.5">
                                        <div className="font-bold text-slate-900">
                                          {app.university}
                                        </div>
                                        {app.program && (
                                          <div className="text-[11px] text-slate-600 mt-0.5">
                                            {app.program}
                                          </div>
                                        )}
                                        {app.notes && (
                                          <div className="text-[11px] text-slate-400 mt-1 line-clamp-1">
                                            {app.notes}
                                          </div>
                                        )}
                                      </td>

                                      <td className="px-3 py-3.5 whitespace-nowrap">
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium text-[11px]">
                                          {app.country || "International"}
                                        </span>
                                      </td>

                                      <td className="px-3 py-3.5 min-w-[205px]">
                                        <div className="font-semibold text-slate-800 whitespace-nowrap">
                                          {app.intake || "—"}
                                        </div>
                                        <div className="text-[11px] text-slate-500 mt-0.5 whitespace-nowrap">
                                          {app.portalType || "Direct Portal"}
                                        </div>
                                        {isEditingPortal ? (
                                          <div className="mt-1.5 flex items-center gap-1">
                                            <input
                                              type="text"
                                              autoFocus
                                              value={inlinePortalUrl}
                                              onChange={(e) => setInlinePortalUrl(e.target.value)}
                                              onKeyDown={(e) => {
                                                if (e.key === "Enter") {
                                                  e.preventDefault();
                                                  handleSaveInlinePortalLink(app.id);
                                                } else if (e.key === "Escape") {
                                                  setEditingPortalRowId(null);
                                                  setInlinePortalUrl("");
                                                }
                                              }}
                                              placeholder="https://portal-link..."
                                              className="w-40 px-2 py-1 rounded-md border border-[#1D4ED8] bg-white text-[11px] text-slate-900 outline-none"
                                            />
                                            <button
                                              type="button"
                                              disabled={savingInlinePortal}
                                              onClick={() => handleSaveInlinePortalLink(app.id)}
                                              title="Save portal link"
                                              className="p-1 rounded-md bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white disabled:opacity-50 cursor-pointer"
                                            >
                                              {savingInlinePortal ? (
                                                <Loader2 className="w-3 h-3 animate-spin" />
                                              ) : (
                                                <Check className="w-3 h-3" />
                                              )}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingPortalRowId(null);
                                                setInlinePortalUrl("");
                                              }}
                                              title="Cancel"
                                              className="p-1 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-100 cursor-pointer"
                                            >
                                              <X className="w-3 h-3" />
                                            </button>
                                          </div>
                                        ) : safePortalUrl ? (
                                          <div className="mt-1.5 inline-flex items-center gap-1 max-w-[210px]">
                                            <a
                                              href={safePortalUrl}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              title={safePortalUrl}
                                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A] hover:underline truncate"
                                            >
                                              <ExternalLink className="w-3 h-3 shrink-0" />
                                              <span className="truncate">
                                                {getPortalUrlDisplayHost(safePortalUrl)}
                                              </span>
                                            </a>
                                            <button
                                              type="button"
                                              title="Edit portal link"
                                              onClick={() => startEditingRowPortal(app)}
                                              className="p-0.5 rounded text-slate-400 hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer shrink-0"
                                            >
                                              <Pencil className="w-3 h-3" />
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => startEditingRowPortal(app)}
                                            className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-dashed border-slate-300 hover:border-[#1E3A8A] text-[11px] font-medium text-slate-600 hover:text-[#1E3A8A] hover:bg-blue-50/50 transition cursor-pointer"
                                          >
                                            <Link2 className="w-3 h-3" />
                                            Add Portal Link
                                          </button>
                                        )}

                                        {/* Per-Application Portal Login & Password */}
                                        {editingCredRowId === app.id ? (
                                          <div className="mt-2 p-2 rounded-lg border border-blue-200 bg-blue-50/60 space-y-1.5 max-w-[235px]">
                                            <input
                                              type="text"
                                              value={inlineCredUsername}
                                              onChange={(e) => setInlineCredUsername(e.target.value)}
                                              placeholder={activeProfile?.email || "Portal login email / ID"}
                                              autoComplete="off"
                                              className="w-full px-2 py-1 rounded-md border border-slate-200 focus:border-[#1D4ED8] bg-white text-[11px] text-slate-900 outline-none"
                                            />
                                            <div className="relative">
                                              <input
                                                type={showInlineCredPassword ? "text" : "password"}
                                                autoFocus
                                                value={inlineCredPassword}
                                                onChange={(e) => setInlineCredPassword(e.target.value)}
                                                onKeyDown={(e) => {
                                                  if (e.key === "Enter") {
                                                    e.preventDefault();
                                                    handleSaveInlineCreds(app.id);
                                                  } else if (e.key === "Escape") {
                                                    setEditingCredRowId(null);
                                                    setInlineCredUsername("");
                                                    setInlineCredPassword("");
                                                  }
                                                }}
                                                placeholder="Portal password..."
                                                autoComplete="new-password"
                                                className="w-full pl-2 pr-7 py-1 rounded-md border border-slate-200 focus:border-[#1D4ED8] bg-white text-[11px] text-slate-900 outline-none"
                                              />
                                              <button
                                                type="button"
                                                onClick={() => setShowInlineCredPassword((v) => !v)}
                                                title={showInlineCredPassword ? "Hide password" : "Show password"}
                                                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                                              >
                                                {showInlineCredPassword ? (
                                                  <EyeOff className="w-3 h-3" />
                                                ) : (
                                                  <Eye className="w-3 h-3" />
                                                )}
                                              </button>
                                            </div>
                                            <div className="flex items-center gap-1">
                                              <button
                                                type="button"
                                                disabled={savingInlineCred}
                                                onClick={() => handleSaveInlineCreds(app.id)}
                                                className="px-2 py-0.5 rounded-md bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-[10px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                              >
                                                {savingInlineCred ? (
                                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                                ) : (
                                                  <Check className="w-2.5 h-2.5" />
                                                )}
                                                Save
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setEditingCredRowId(null);
                                                  setInlineCredUsername("");
                                                  setInlineCredPassword("");
                                                  setShowInlineCredPassword(false);
                                                }}
                                                className="px-2 py-0.5 rounded-md border border-slate-200 bg-white text-slate-600 text-[10px] font-medium hover:bg-slate-100 cursor-pointer"
                                              >
                                                Cancel
                                              </button>
                                            </div>
                                          </div>
                                        ) : app.portalPassword || app.portalUsername ? (
                                          <div className="mt-1.5 rounded-md border border-slate-200 bg-slate-50/90 px-2 py-1 space-y-0.5 max-w-[235px]">
                                            {app.portalUsername && (
                                              <div className="flex items-center justify-between gap-1 text-[10.5px]">
                                                <button
                                                  type="button"
                                                  title={`Copy portal login: ${app.portalUsername}`}
                                                  onClick={() =>
                                                    copyToClipboard(app.portalUsername || "", "Portal Login")
                                                  }
                                                  className="truncate text-slate-600 hover:text-[#1E3A8A] font-medium text-left cursor-pointer"
                                                >
                                                  {app.portalUsername}
                                                </button>
                                                <button
                                                  type="button"
                                                  title="Copy portal login"
                                                  onClick={() =>
                                                    copyToClipboard(app.portalUsername || "", "Portal Login")
                                                  }
                                                  className="p-0.5 rounded text-slate-400 hover:text-[#1E3A8A] cursor-pointer shrink-0"
                                                >
                                                  <Copy className="w-2.5 h-2.5" />
                                                </button>
                                              </div>
                                            )}
                                            <div className="flex items-center justify-between gap-1 text-[10.5px]">
                                              <div className="inline-flex items-center gap-1 min-w-0">
                                                <KeyRound className="w-3 h-3 text-amber-600 shrink-0" />
                                                {app.portalPassword ? (
                                                  <span className="font-mono text-slate-800 truncate">
                                                    {revealedPasswordRowIds[app.id]
                                                      ? app.portalPassword
                                                      : "••••••••"}
                                                  </span>
                                                ) : (
                                                  <span className="text-slate-400 italic">No password</span>
                                                )}
                                              </div>
                                              <div className="inline-flex items-center gap-0.5 shrink-0">
                                                {app.portalPassword && (
                                                  <>
                                                    <button
                                                      type="button"
                                                      title={
                                                        revealedPasswordRowIds[app.id]
                                                          ? "Hide password"
                                                          : "Reveal password"
                                                      }
                                                      onClick={() =>
                                                        setRevealedPasswordRowIds((prev) => ({
                                                          ...prev,
                                                          [app.id]: !prev[app.id],
                                                        }))
                                                      }
                                                      className="p-0.5 rounded text-slate-400 hover:text-[#1E3A8A] hover:bg-blue-50 cursor-pointer"
                                                    >
                                                      {revealedPasswordRowIds[app.id] ? (
                                                        <EyeOff className="w-3 h-3" />
                                                      ) : (
                                                        <Eye className="w-3 h-3" />
                                                      )}
                                                    </button>
                                                    <button
                                                      type="button"
                                                      title="Copy portal password"
                                                      onClick={() =>
                                                        copyToClipboard(
                                                          app.portalPassword || "",
                                                          "Portal Password"
                                                        )
                                                      }
                                                      className="p-0.5 rounded text-slate-400 hover:text-[#1E3A8A] hover:bg-blue-50 cursor-pointer"
                                                    >
                                                      <Copy className="w-3 h-3" />
                                                    </button>
                                                  </>
                                                )}
                                                <button
                                                  type="button"
                                                  title="Edit portal login & password"
                                                  onClick={() => startEditingRowCreds(app)}
                                                  className="p-0.5 rounded text-slate-400 hover:text-[#1E3A8A] hover:bg-blue-50 cursor-pointer"
                                                >
                                                  <Pencil className="w-3 h-3" />
                                                </button>
                                              </div>
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="mt-1">
                                            <button
                                              type="button"
                                              onClick={() => startEditingRowCreds(app)}
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-dashed border-slate-300 hover:border-amber-500 text-[10.5px] font-medium text-slate-500 hover:text-amber-800 hover:bg-amber-50/70 transition cursor-pointer"
                                            >
                                              <KeyRound className="w-3 h-3" />
                                              Add Password
                                            </button>
                                          </div>
                                        )}
                                      </td>

                                      <td className="px-3 py-3.5 whitespace-nowrap tabular-nums">
                                        <div className="text-slate-600">
                                          Sent:{" "}
                                          <span className="font-medium text-slate-800">
                                            {formatShortDate(app.forwardedDate || app.appliedAt)}
                                          </span>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                          <span className="text-[11px] text-slate-700 font-semibold">
                                            Due: {app.deadline || "Not set"}
                                          </span>
                                          {urgency && (
                                            <span
                                              className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-bold ${urgency.className}`}
                                            >
                                              {urgency.label}
                                            </span>
                                          )}
                                        </div>
                                      </td>

                                      <td className="px-3 py-3.5 whitespace-nowrap">
                                        <select
                                          aria-label={`Status for ${app.university}`}
                                          disabled={updatingAppId === app.id}
                                          value={app.status}
                                          onChange={(e) =>
                                            handleUpdateAppStatus(
                                              app.id,
                                              e.target.value as ApplicationStatus
                                            )
                                          }
                                          className={`text-xs font-semibold rounded-lg px-2.5 py-1.5 border outline-none cursor-pointer transition ${statusStyle}`}
                                        >
                                          {APPLICATION_STATUSES.map((st) => (
                                            <option
                                              key={st}
                                              value={st}
                                              className="bg-white text-slate-900"
                                            >
                                              {st}
                                            </option>
                                          ))}
                                        </select>
                                      </td>

                                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                        {confirmDeleteAppId === app.id ? (
                                          <div className="inline-flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteAppLog(app.id)}
                                              className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700"
                                            >
                                              Remove
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteAppId(null)}
                                              className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-medium hover:bg-slate-100"
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        ) : (
                                          <div className="inline-flex items-center gap-1">
                                            <button
                                              type="button"
                                              title="Edit application details"
                                              onClick={() => openEditAppModal(app)}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer"
                                            >
                                              <Pencil className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              title="Open Document Checklist"
                                              onClick={() => setActiveTab("application_docs")}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer"
                                            >
                                              <FolderOpen className="w-3.5 h-3.5" />
                                            </button>
                                            {safePortalUrl && (
                                              <>
                                                <a
                                                  href={safePortalUrl}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  title={`Open Portal (${safePortalUrl})`}
                                                  className="p-1.5 rounded-lg text-[#1D4ED8] hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer"
                                                >
                                                  <ExternalLink className="w-3.5 h-3.5" />
                                                </a>
                                                <button
                                                  type="button"
                                                  title="Copy Portal URL"
                                                  onClick={() =>
                                                    copyToClipboard(safePortalUrl, "Portal URL")
                                                  }
                                                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer"
                                                >
                                                  <Copy className="w-3.5 h-3.5" />
                                                </button>
                                              </>
                                            )}
                                            <button
                                              type="button"
                                              title="Add Note in Timeline"
                                              onClick={() => {
                                                setNoteTag("Application");
                                                setNoteText(
                                                  `Update on ${app.university}${
                                                    app.program ? ` (${app.program})` : ""
                                                  }: `
                                                );
                                                setActiveTab("timeline");
                                              }}
                                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer"
                                            >
                                              <MessageSquare className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              title="Delete application entry"
                                              onClick={() => setConfirmDeleteAppId(app.id)}
                                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Inline Counselor Quick Widgets: Visa Milestone + Quick Actions */}
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1">
                        {/* Visa & Post-Admit Milestone Readiness Tracker */}
                        <div className="lg:col-span-2 bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 flex flex-col justify-between">
                          <div className="flex items-center justify-between mb-3">
                            <div>
                              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                                Visa & Post-Admit Milestone Readiness
                              </h3>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Click any milestone step to toggle completion.
                              </p>
                            </div>
                            <span className="text-xs font-bold text-[#1E3A8A] bg-blue-100 px-2.5 py-0.5 rounded-full tabular-nums">
                              {milestonePct}% Ready
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {VISA_MILESTONE_STEPS.map((step, idx) => {
                              const done = Boolean(visaMilestones[idx]);
                              return (
                                <button
                                  key={step.label}
                                  type="button"
                                  disabled={savingMilestones}
                                  onClick={() => handleToggleVisaMilestone(idx)}
                                  className={`text-left p-3 rounded-xl border transition ${
                                    done
                                      ? "bg-emerald-50 border-emerald-300 text-emerald-900 shadow-xs"
                                      : "bg-white border-slate-200 text-slate-700 hover:border-[#1D4ED8]"
                                  }`}
                                >
                                  <div className="flex items-center justify-between mb-1.5">
                                    <span
                                      className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                                        done
                                          ? "bg-emerald-600 text-white"
                                          : "bg-slate-100 text-slate-500"
                                      }`}
                                    >
                                      {done ? <Check className="w-3 h-3" /> : idx + 1}
                                    </span>
                                    <span
                                      className={`text-[10px] font-semibold ${
                                        done ? "text-emerald-700" : "text-slate-400"
                                      }`}
                                    >
                                      {done ? "Done" : "Pending"}
                                    </span>
                                  </div>
                                  <div className="text-xs font-bold leading-snug">{step.label}</div>
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {step.sub}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Counselor Quick Actions */}
                        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 flex flex-col justify-between gap-2.5">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                            Counselor Quick Actions
                          </h3>
                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={openWhatsAppComposer}
                              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
                            >
                              <MessageSquare className="w-4 h-4" />
                              Request Missing Docs (WhatsApp)
                            </button>
                            <button
                              type="button"
                              onClick={openEmailComposer}
                              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold transition"
                            >
                              <Mail className="w-4 h-4 text-[#1E3A8A]" />
                              Send Status Update Email
                            </button>
                            <button
                              type="button"
                              onClick={handleExportDossierPdf}
                              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#172554] text-xs font-bold transition"
                            >
                              <FileDown className="w-4 h-4" />
                              Export Student Dossier PDF
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ========== TAB 2: APPLICATION DOCUMENTS (Smart Checklist + Vault) ========== */}
                  {activeTab === "application_docs" && (
                    <div className="space-y-6">
                      {/* Checklist Header & Progress */}
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div>
                          <h2 className="text-base sm:text-lg font-bold text-slate-900">
                            Smart Document Readiness Checklist
                          </h2>
                          <p className="text-xs text-slate-500">
                            All {CORE_APPLICATION_DOC_TYPES.length} core admission documents
                            {(activeProfile.customDocSlots?.length || 0) > 0
                              ? ` + ${activeProfile.customDocSlots?.length} custom placeholder${
                                  activeProfile.customDocSlots?.length === 1 ? "" : "s"
                                }`
                              : " (including Matric SSC & Inter HSSC)"}{" "}
                            mapped for university portals, Student Portal, and AutoFill.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          {(() => {
                            const ocrMap = activeProfile.documentOcrRecords || {};
                            const eligibleDocs = (activeProfile.documents || []).filter(
                              (d) =>
                                isOcrEligibleDocument(d) &&
                                (d.fileSizeBytes === undefined || d.fileSizeBytes > 0)
                            );
                            const savedCount = eligibleDocs.filter((d) => Boolean(ocrMap[d.id])).length;
                            const unreadCount = eligibleDocs.length - savedCount;
                            if (eligibleDocs.length === 0) return null;
                            return (
                              <button
                                type="button"
                                disabled={localOcrRunning}
                                onClick={handleOcrReadAllApplicationDocs}
                                title="Read uploaded PDFs & scanned images with the built-in OCR Auto-Reader so Gemini AI can use every document when filling applications"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100/90 text-indigo-800 text-xs font-semibold transition cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                {localOcrRunning && ocrScanningSlotId === "__ALL__" ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <ScanText className="w-3.5 h-3.5" />
                                )}
                                {localOcrRunning && ocrScanningSlotId === "__ALL__"
                                  ? `OCR Reading ${localOcrProgress?.overallPercent ?? 0}%...`
                                  : unreadCount > 0
                                  ? `Read All Docs OCR (${unreadCount} left)`
                                  : `Re-OCR All (${savedCount}/${eligibleDocs.length})`}
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => {
                              setNewSlotLabel("");
                              setNewSlotDescription("");
                              setNewSlotFormats("PDF, JPG, PNG, DOC, DOCX");
                              setShowAddSlotModal(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#1E3A8A]/25 bg-blue-50/70 hover:bg-blue-100/80 text-[#1E3A8A] text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Placeholder
                          </button>
                          <div className="text-right tabular-nums">
                            <div className="text-xs font-bold text-slate-800">
                              {activeProfile.readiness?.readyCount ?? 0} of{" "}
                              {activeProfile.readiness?.applicableCount ??
                                CORE_APPLICATION_DOC_TYPES.length +
                                  (activeProfile.customDocSlots?.length || 0)}{" "}
                              Ready
                            </div>
                            <div className="w-32 h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1">
                              <div
                                className="h-full bg-[#1D4ED8] rounded-full transition-all"
                                style={{
                                  width: `${
                                    (activeProfile.readiness?.applicableCount ?? 10) > 0
                                      ? Math.round(
                                          ((activeProfile.readiness?.readyCount ?? 0) /
                                            (activeProfile.readiness?.applicableCount ?? 10)) *
                                            100
                                        )
                                      : 100
                                  }%`,
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Live Built-in OCR Progress Banner */}
                      {localOcrRunning && localOcrProgress && (
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-3 space-y-2">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <Loader2 className="w-4 h-4 text-indigo-700 animate-spin shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-indigo-950 truncate">
                                  OCR Auto-Reader ({localOcrProgress.currentFileIndex}/{localOcrProgress.totalFiles}):{" "}
                                  {localOcrProgress.fileName}
                                </p>
                                <p className="text-[11px] text-indigo-700 truncate">
                                  {localOcrProgress.detail}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs font-bold text-indigo-900 tabular-nums">
                                {localOcrProgress.overallPercent}%
                              </span>
                              <button
                                type="button"
                                onClick={handleCancelLocalOcr}
                                className="px-2.5 py-1 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-100 text-indigo-800 text-[11px] font-semibold transition cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                          <div className="w-full h-1.5 bg-indigo-200/80 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 rounded-full transition-all duration-200"
                              style={{ width: `${Math.max(4, localOcrProgress.overallPercent)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {(() => {
                        const brokenLegacyDocs = (activeProfile.documents || []).filter(
                          (d) => !d.fileSizeBytes || d.fileSizeBytes <= 0
                        );
                        if (brokenLegacyDocs.length === 0) return null;
                        return (
                          <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                              <div className="text-xs text-amber-900">
                                <span className="font-bold">
                                  {brokenLegacyDocs.length} older document
                                  {brokenLegacyDocs.length === 1 ? " is" : "s are"} missing file data (0 KB) on the server.
                                </span>{" "}
                                Re-upload them once below using <span className="font-semibold">Add / Replace</span> (or drag &amp; drop) — all new uploads are now saved permanently in PostgreSQL and work automatically with the Chrome Extension.
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={clearingEmptyDocs}
                              onClick={async () => {
                                if (clearingEmptyDocs) return;
                                setClearingEmptyDocs(true);
                                let removedCount = 0;
                                let lastProfile: StudentVaultProfileDetail | null = null;
                                try {
                                  for (const bd of brokenLegacyDocs) {
                                    try {
                                      const res = await vaultApi.deleteCounselorDocument(
                                        activeProfile.studentId,
                                        bd.id
                                      );
                                      removedCount += 1;
                                      if (res?.profile) lastProfile = res.profile;
                                    } catch (singleErr: any) {
                                      // Ignore 404 if already removed
                                      if (singleErr?.code !== "NOT_FOUND") {
                                        throw singleErr;
                                      }
                                    }
                                  }
                                  if (lastProfile) {
                                    syncProfileState(lastProfile);
                                  } else {
                                    const refreshed = await vaultApi.getProfile(activeProfile.studentId);
                                    syncProfileState(refreshed);
                                  }
                                  pushToast(
                                    `Removed ${removedCount} empty 0 KB placeholder(s). Now upload the fresh files.`,
                                    "success"
                                  );
                                } catch (err: any) {
                                  pushToast(err?.message || "Could not remove 0 KB entries.", "error");
                                } finally {
                                  setClearingEmptyDocs(false);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-[11px] font-semibold transition shrink-0 disabled:opacity-50"
                            >
                              {clearingEmptyDocs && <Loader2 className="w-3 h-3 animate-spin" />}
                              {clearingEmptyDocs
                                ? "Clearing..."
                                : `Clear ${brokenLegacyDocs.length} Empty (0 KB) Entries`}
                            </button>
                          </div>
                        );
                      })()}

                      {/* 2-Column Core + Custom Placeholders Checklist Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {[
                          ...CORE_APPLICATION_DOC_TYPES.map((slot) => ({
                            id: slot as string,
                            label: VAULT_DOC_TYPE_META[slot].label,
                            description: VAULT_DOC_TYPE_META[slot].description,
                            acceptedFormats: VAULT_DOC_TYPE_META[slot].acceptedFormats,
                            isCustom: false,
                          })),
                          ...(activeProfile.customDocSlots || []).map((custom) => ({
                            id: custom.id,
                            label: custom.label,
                            description:
                              custom.description ||
                              `Custom required document placeholder (${custom.label})`,
                            acceptedFormats:
                              custom.acceptedFormats || "PDF, JPG, PNG, DOC, DOCX",
                            isCustom: true,
                          })),
                        ].map((slotItem) => {
                          const slot = slotItem.id;
                          const slotDocs = applicationDocs.filter(
                            (d) => String(d.docType).toUpperCase() === slot.toUpperCase()
                          );
                          const isNa = (activeProfile.naDocTypes || []).includes(slot);
                          const isReady = slotDocs.length > 0;
                          const isDragTarget = dragOverSlot === slot;
                          const isBusy = slotUploading === slot;
                          const ocrRecordsMap = activeProfile.documentOcrRecords || {};
                          const slotOcrEligibleDocs = slotDocs.filter(
                            (d) =>
                              isOcrEligibleDocument(d) &&
                              (d.fileSizeBytes === undefined || d.fileSizeBytes > 0)
                          );
                          const savedSlotOcrRecord =
                            slotDocs.map((d) => ocrRecordsMap[d.id]).find(Boolean) || null;
                          const isThisSlotScanning =
                            localOcrRunning &&
                            (ocrScanningSlotId === slot ||
                              (ocrScanningSlotId === "__ALL__" &&
                                Boolean(
                                  localOcrProgress?.fileName &&
                                    slotDocs.some((d) => d.fileName === localOcrProgress.fileName)
                                )));

                          return (
                            <div
                              key={slot}
                              onDragOver={(e) => {
                                e.preventDefault();
                                setDragOverSlot(slot);
                              }}
                              onDragLeave={() => setDragOverSlot(null)}
                              onDrop={(e) => {
                                e.preventDefault();
                                setDragOverSlot(null);
                                if (e.dataTransfer.files?.length) {
                                  uploadFilesForSlot(slot, e.dataTransfer.files);
                                }
                              }}
                              className={`rounded-2xl border p-3.5 transition flex flex-col justify-between gap-2.5 ${
                                isDragTarget
                                  ? "border-[#1D4ED8] bg-blue-50/70"
                                  : isReady
                                  ? "border-emerald-200 bg-emerald-50/30"
                                  : isNa
                                  ? "border-slate-200 bg-slate-50/70 opacity-80"
                                  : "border-slate-200 bg-white"
                              }`}
                            >
                              <input
                                ref={(el) => {
                                  slotFileInputsRef.current[slot] = el;
                                }}
                                type="file"
                                multiple
                                accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
                                className="hidden"
                                onChange={(e) => {
                                  if (e.target.files?.length) {
                                    uploadFilesForSlot(slot, e.target.files);
                                    e.target.value = "";
                                  }
                                }}
                              />

                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                                        isReady
                                          ? "bg-emerald-600 text-white"
                                          : isNa
                                          ? "bg-slate-300 text-white"
                                          : "bg-rose-100 text-rose-600"
                                      }`}
                                    >
                                      {isReady ? (
                                        <Check className="w-3 h-3" />
                                      ) : isNa ? (
                                        <Minus className="w-3 h-3" />
                                      ) : (
                                        <AlertCircle className="w-3 h-3" />
                                      )}
                                    </span>
                                    <h3 className="text-xs font-bold text-slate-900 truncate">
                                      {slotItem.label}
                                    </h3>
                                    {slotItem.isCustom && (
                                      <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-[#1E3A8A] border border-blue-200">
                                        Custom
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">
                                    {isReady
                                      ? `${slotDocs[0].fileName}${
                                          slotDocs.length > 1
                                            ? ` (+${slotDocs.length - 1} more)`
                                            : ""
                                        }`
                                      : isNa
                                      ? "Marked Not Applicable for this student"
                                      : slotItem.description}
                                  </p>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {isReady && savedSlotOcrRecord && (
                                    <button
                                      type="button"
                                      onClick={() => setViewingOcrRecord(savedSlotOcrRecord)}
                                      title="OCR text saved for Gemini AI AutoFill & Applications — click to view or copy"
                                      className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200 transition cursor-pointer"
                                    >
                                      <ScanText className="w-2.5 h-2.5" />
                                      OCR Saved
                                    </button>
                                  )}
                                  <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                      isReady
                                        ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                        : isNa
                                        ? "bg-slate-200 text-slate-700 border-slate-300"
                                        : "bg-rose-50 text-rose-700 border-rose-200"
                                    }`}
                                  >
                                    {isReady ? "Uploaded" : isNa ? "N/A" : "Missing"}
                                  </span>
                                  {slotItem.isCustom &&
                                    (confirmRemoveSlotId === slot ? (
                                      <div className="flex items-center gap-1 ml-1">
                                        <button
                                          type="button"
                                          disabled={savingCustomSlot}
                                          onClick={() => handleRemoveCustomSlot(slot)}
                                          className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                                        >
                                          Remove
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmRemoveSlotId(null)}
                                          className="px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-600 text-[10px] font-medium cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        title={`Remove "${slotItem.label}" placeholder`}
                                        onClick={() => setConfirmRemoveSlotId(slot)}
                                        className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    ))}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                                <span
                                  className={`text-[10px] ${
                                    isReady && !slotDocs[0].fileSizeBytes
                                      ? "font-semibold text-amber-700"
                                      : "text-slate-400"
                                  }`}
                                >
                                  {isReady
                                    ? slotDocs[0].fileSizeBytes
                                      ? formatFileSize(slotDocs[0].fileSizeBytes)
                                      : "Needs 1-time re-upload (pre-update file) · click Add / Replace"
                                    : `Drop file or click upload · ${slotItem.acceptedFormats}`}
                                </span>

                                <div className="flex items-center gap-1.5">
                                  {isReady && confirmDeleteDocId === slotDocs[0].id ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={deletingDocId === slotDocs[0].id}
                                        onClick={() => handleDeleteDoc(slotDocs[0].id)}
                                        className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition disabled:opacity-50"
                                      >
                                        {deletingDocId === slotDocs[0].id ? "Deleting..." : "Confirm"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteDocId(null)}
                                        className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-medium transition"
                                      >
                                        Cancel
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      {isReady && slotOcrEligibleDocs.length > 0 && (
                                        <button
                                          type="button"
                                          disabled={localOcrRunning}
                                          onClick={() =>
                                            handleOcrReadDocuments(slotOcrEligibleDocs, {
                                              slotId: slot,
                                              slotLabel: slotItem.label,
                                              forceOcr: Boolean(savedSlotOcrRecord),
                                            })
                                          }
                                          title={
                                            savedSlotOcrRecord
                                              ? `Re-read ${slotItem.label} with OCR Auto-Reader (updates text saved for Gemini AI)`
                                              : `Read ${slotItem.label} with OCR Auto-Reader so Gemini AI can use it for applications`
                                          }
                                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition cursor-pointer disabled:opacity-50 ${
                                            savedSlotOcrRecord
                                              ? "border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100 text-indigo-700"
                                              : "border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800"
                                          }`}
                                        >
                                          {isThisSlotScanning ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <ScanText className="w-3 h-3" />
                                          )}
                                          {isThisSlotScanning
                                            ? `${localOcrProgress?.overallPercent ?? 0}%`
                                            : savedSlotOcrRecord
                                            ? "Re-OCR"
                                            : "OCR Read"}
                                        </button>
                                      )}
                                      {isReady && (
                                        <button
                                          type="button"
                                          onClick={() => handlePreviewDoc(slotDocs[0])}
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition"
                                        >
                                          <Eye className="w-3 h-3" />
                                          Preview
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => slotFileInputsRef.current[slot]?.click()}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold transition disabled:opacity-50"
                                      >
                                        {isBusy ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <Upload className="w-3 h-3" />
                                        )}
                                        {isBusy
                                          ? "Uploading..."
                                          : isReady
                                          ? "Add / Replace"
                                          : "Upload"}
                                      </button>
                                      {isReady && (
                                        <button
                                          type="button"
                                          title={`Delete ${slotDocs[0].fileName}`}
                                          onClick={() => setConfirmDeleteDocId(slotDocs[0].id)}
                                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 transition"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      )}
                                      {!isReady && (
                                        <button
                                          type="button"
                                          onClick={() => handleToggleNaSlot(slot)}
                                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-medium transition"
                                        >
                                          {isNa ? "Restore" : "N/A"}
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}

                        {/* Add Custom Document Placeholder Card */}
                        <button
                          type="button"
                          onClick={() => {
                            setNewSlotLabel("");
                            setNewSlotDescription("");
                            setNewSlotFormats("PDF, JPG, PNG, DOC, DOCX");
                            setShowAddSlotModal(true);
                          }}
                          className="rounded-2xl border-2 border-dashed border-slate-300 hover:border-[#1E3A8A] bg-slate-50/60 hover:bg-blue-50/40 p-4 transition flex items-center justify-center gap-3 text-left cursor-pointer min-h-[104px] group"
                        >
                          <span className="w-9 h-9 rounded-xl bg-white border border-slate-200 group-hover:border-[#1E3A8A]/40 group-hover:bg-[#1E3A8A] group-hover:text-white text-[#1E3A8A] flex items-center justify-center shrink-0 transition">
                            <Plus className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-800 group-hover:text-[#1E3A8A]">
                              Add Custom Document Placeholder
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Create extra slots like APS, MOI, CNIC, Hope Certificate, Portfolio, or Module Handbook
                            </p>
                          </div>
                        </button>
                      </div>

                      {/* Multi-file Bulk Dropzone */}
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverZone("app");
                        }}
                        onDragLeave={() => setDragOverZone(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverZone(null);
                          if (e.dataTransfer.files?.length) {
                            handleQueueFiles(e.dataTransfer.files, "app");
                          }
                        }}
                        onClick={() => appDropInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition ${
                          dragOverZone === "app"
                            ? "border-[#1D4ED8] bg-blue-50/70"
                            : "border-slate-300 hover:border-[#1D4ED8] hover:bg-blue-50/30"
                        }`}
                      >
                        <input
                          ref={appDropInputRef}
                          type="file"
                          multiple
                          accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files?.length) {
                              handleQueueFiles(e.target.files, "app");
                              e.target.value = "";
                            }
                          }}
                        />
                        <Upload className="w-5 h-5 text-[#1E3A8A] mx-auto mb-2" />
                        <p className="text-xs font-bold text-slate-800">
                          Drop Multiple Application Files Here to Auto-Classify
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Passport, Matric (SSC), Inter (HSSC), Transcript, Degree, IELTS, CV, SOP,
                          LOR, Experience Letter — max 15 MB each
                        </p>
                      </div>

                      {/* Upload Queue Preview */}
                      {queuedFiles.length > 0 && (
                        <div className="rounded-2xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-[#1E3A8A]">
                              Ready to Upload ({queuedFiles.length} file
                              {queuedFiles.length > 1 ? "s" : ""})
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={uploadingQueue}
                                onClick={() => setQueuedFiles([])}
                                className="text-xs text-slate-600 hover:text-slate-900 font-medium disabled:opacity-50"
                              >
                                Clear
                              </button>
                              <button
                                type="button"
                                disabled={uploadingQueue}
                                onClick={handleUploadQueue}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
                              >
                                {uploadingQueue && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                {uploadingQueue && uploadProgress
                                  ? uploadProgress
                                  : "Upload All to Vault"}
                              </button>
                            </div>
                          </div>
                          <div className="space-y-2">
                            {queuedFiles.map((item) => (
                              <div
                                key={item.id}
                                className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-3 py-2 text-xs"
                              >
                                <span className="font-medium text-slate-800 truncate max-w-[260px]">
                                  {item.file.name}
                                </span>
                                <div className="flex items-center gap-2">
                                  <select
                                    value={item.docType}
                                    onChange={(e) =>
                                      setQueuedFiles((prev) =>
                                        prev.map((q) =>
                                          q.id === item.id
                                            ? { ...q, docType: e.target.value }
                                            : q
                                        )
                                      )
                                    }
                                    className="text-xs rounded-lg border border-slate-200 px-2 py-1 bg-slate-50"
                                  >
                                    {Object.entries(VAULT_DOC_TYPE_META).map(([k, m]) => (
                                      <option key={k} value={k}>
                                        {m.label}
                                      </option>
                                    ))}
                                    {(activeProfile.customDocSlots || []).map((cs) => (
                                      <option key={cs.id} value={cs.id}>
                                        {cs.label} (Custom)
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQueuedFiles((prev) => prev.filter((q) => q.id !== item.id))
                                    }
                                    className="text-slate-400 hover:text-rose-600"
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Saved Application Files List */}
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                          <h3 className="text-sm font-bold text-slate-800">
                            Saved Application Documents{" "}
                            <span className="text-slate-500 tabular-nums">
                              ({applicationDocs.length})
                            </span>
                          </h3>
                          {applicationDocs.length > 0 && (
                            <button
                              type="button"
                              disabled={buildingZipPacket}
                              onClick={handleDownloadApplicationPacketZip}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-semibold transition cursor-pointer"
                            >
                              {buildingZipPacket ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <PackageCheck className="w-3.5 h-3.5 text-[#FACC15]" />
                              )}
                              Download Application Packet (.zip)
                            </button>
                          )}
                        </div>
                        {applicationDocs.length === 0 ? (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
                            No core application documents uploaded yet. Upload into any slot above.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {applicationDocs.map((doc) => {
                              const docOcr = activeProfile.documentOcrRecords?.[doc.id] || null;
                              const canOcr =
                                isOcrEligibleDocument(doc) &&
                                (doc.fileSizeBytes === undefined || doc.fileSizeBytes > 0);
                              const rowScanning =
                                localOcrRunning &&
                                (ocrScanningSlotId === `doc:${doc.id}` ||
                                  (ocrScanningSlotId === "__ALL__" &&
                                    localOcrProgress?.fileName === doc.fileName));
                              return (
                                <DocumentRow
                                  key={doc.id}
                                  doc={doc}
                                  customDocSlots={activeProfile.customDocSlots}
                                  ocrRecord={docOcr}
                                  canOcr={canOcr}
                                  ocrScanning={rowScanning}
                                  ocrDisabled={localOcrRunning}
                                  ocrPercent={localOcrProgress?.overallPercent}
                                  isEditing={editingDocId === doc.id}
                                  editingName={editingDocName}
                                  editingType={editingDocType}
                                  savingEdit={savingDocEdit}
                                  confirmDelete={confirmDeleteDocId === doc.id}
                                  deleting={deletingDocId === doc.id}
                                  onEditNameChange={setEditingDocName}
                                  onEditTypeChange={setEditingDocType}
                                  onStartEdit={() => handleStartEditDoc(doc)}
                                  onCancelEdit={() => setEditingDocId(null)}
                                  onSaveEdit={() => handleSaveDocEdit(doc.id)}
                                  onOcrRead={() =>
                                    handleOcrReadDocuments([doc], {
                                      slotId: `doc:${doc.id}`,
                                      slotLabel: getVaultDocTypeLabel(
                                        doc.docType,
                                        activeProfile.customDocSlots
                                      ),
                                      forceOcr: Boolean(docOcr),
                                    })
                                  }
                                  onViewOcr={() => docOcr && setViewingOcrRecord(docOcr)}
                                  onPreview={() => handlePreviewDoc(doc)}
                                  onDownload={() => handleDownloadDoc(doc)}
                                  onRequestDelete={() => setConfirmDeleteDocId(doc.id)}
                                  onCancelDelete={() => setConfirmDeleteDocId(null)}
                                  onConfirmDelete={() => handleDeleteDoc(doc.id)}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ========== TAB 3: OTHER IMPORTANT DOCS ========== */}
                  {activeTab === "other_docs" && (
                    <div className="space-y-5">
                      <div>
                        <h2 className="text-base sm:text-lg font-bold text-slate-900">
                          Other Important & Supporting Documents
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Archive for bank statements, blocked accounts, APS certificates, CNIC,
                          offer letters, visa copies, affidavits, and sponsor records.
                        </p>
                      </div>

                      {localOcrRunning && localOcrProgress && (
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-3 space-y-2">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <Loader2 className="w-4 h-4 text-indigo-700 animate-spin shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-indigo-950 truncate">
                                  OCR Auto-Reader ({localOcrProgress.currentFileIndex}/{localOcrProgress.totalFiles}):{" "}
                                  {localOcrProgress.fileName}
                                </p>
                                <p className="text-[11px] text-indigo-700 truncate">
                                  {localOcrProgress.detail}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs font-bold text-indigo-900 tabular-nums">
                                {localOcrProgress.overallPercent}%
                              </span>
                              <button
                                type="button"
                                onClick={handleCancelLocalOcr}
                                className="px-2.5 py-1 rounded-lg border border-indigo-300 bg-white hover:bg-indigo-100 text-indigo-800 text-[11px] font-semibold transition cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                          <div className="w-full h-1.5 bg-indigo-200/80 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 rounded-full transition-all duration-200"
                              style={{ width: `${Math.max(4, localOcrProgress.overallPercent)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Drag and Drop Zone */}
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverZone("other");
                        }}
                        onDragLeave={() => setDragOverZone(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverZone(null);
                          if (e.dataTransfer.files?.length) {
                            handleQueueFiles(e.dataTransfer.files, "other");
                          }
                        }}
                        onClick={() => otherDropInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition ${
                          dragOverZone === "other"
                            ? "border-[#1D4ED8] bg-blue-50/70"
                            : "border-slate-300 hover:border-[#1D4ED8] hover:bg-blue-50/40"
                        }`}
                      >
                        <input
                          ref={otherDropInputRef}
                          type="file"
                          multiple
                          accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files?.length) {
                              handleQueueFiles(e.target.files, "other");
                              e.target.value = "";
                            }
                          }}
                        />
                        <div className="w-10 h-10 rounded-full bg-blue-50 text-[#1E3A8A] flex items-center justify-center mx-auto mb-2.5">
                          <Upload className="w-5 h-5" />
                        </div>
                        <p className="text-sm font-bold text-slate-800">
                          Drop Bank Statements, Blocked Account, APS, CNIC, Visa, or Other Important
                          Docs
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Files auto-sort into Application Documents or Other Important Docs (PDF,
                          JPG, PNG, DOC, DOCX — max 15 MB each)
                        </p>
                      </div>

                      {/* Queue if files added here */}
                      {queuedFiles.length > 0 && (
                        <div className="rounded-2xl border border-blue-200 bg-blue-50/50 p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-[#1E3A8A]">
                              Ready to Upload ({queuedFiles.length} file
                              {queuedFiles.length > 1 ? "s" : ""})
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={uploadingQueue}
                                onClick={() => setQueuedFiles([])}
                                className="text-xs text-slate-600 hover:text-slate-900 font-medium disabled:opacity-50"
                              >
                                Clear
                              </button>
                              <button
                                type="button"
                                disabled={uploadingQueue}
                                onClick={handleUploadQueue}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
                              >
                                {uploadingQueue && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                {uploadingQueue && uploadProgress ? uploadProgress : "Upload All"}
                              </button>
                            </div>
                          </div>
                          <div className="space-y-2">
                            {queuedFiles.map((item) => (
                              <div
                                key={item.id}
                                className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-3 py-2 text-xs"
                              >
                                <span className="font-medium text-slate-800 truncate max-w-[260px]">
                                  {item.file.name}
                                </span>
                                <div className="flex items-center gap-2">
                                  <select
                                    value={item.docType}
                                    onChange={(e) =>
                                      setQueuedFiles((prev) =>
                                        prev.map((q) =>
                                          q.id === item.id
                                            ? { ...q, docType: e.target.value }
                                            : q
                                        )
                                      )
                                    }
                                    className="text-xs rounded-lg border border-slate-200 px-2 py-1 bg-slate-50"
                                  >
                                    {Object.entries(VAULT_DOC_TYPE_META).map(([k, m]) => (
                                      <option key={k} value={k}>
                                        {m.label}
                                      </option>
                                    ))}
                                    {(activeProfile.customDocSlots || []).map((cs) => (
                                      <option key={cs.id} value={cs.id}>
                                        {cs.label} (Custom)
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQueuedFiles((prev) => prev.filter((q) => q.id !== item.id))
                                    }
                                    className="text-slate-400 hover:text-rose-600"
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Saved Other Files List */}
                      <div>
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
                          <h3 className="text-sm font-bold text-slate-800">
                            Saved Other Important Files{" "}
                            <span className="text-slate-500 tabular-nums">
                              ({otherDocs.length})
                            </span>
                          </h3>
                          <div className="relative w-full sm:w-64">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={otherDocSearch}
                              onChange={(e) => setOtherDocSearch(e.target.value)}
                              placeholder="Filter files..."
                              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                            />
                          </div>
                        </div>

                        {otherDocs.length === 0 ? (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-8 text-center text-xs text-slate-500">
                            No supporting files in this filter yet. Drop bank statements, APS
                            certificates, CNIC, or visa files above.
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {otherDocs.map((doc) => {
                              const docOcr = activeProfile.documentOcrRecords?.[doc.id] || null;
                              const canOcr =
                                isOcrEligibleDocument(doc) &&
                                (doc.fileSizeBytes === undefined || doc.fileSizeBytes > 0);
                              const rowScanning =
                                localOcrRunning &&
                                (ocrScanningSlotId === `doc:${doc.id}` ||
                                  (ocrScanningSlotId === "__ALL__" &&
                                    localOcrProgress?.fileName === doc.fileName));
                              return (
                                <DocumentRow
                                  key={doc.id}
                                  doc={doc}
                                  customDocSlots={activeProfile.customDocSlots}
                                  ocrRecord={docOcr}
                                  canOcr={canOcr}
                                  ocrScanning={rowScanning}
                                  ocrDisabled={localOcrRunning}
                                  ocrPercent={localOcrProgress?.overallPercent}
                                  isEditing={editingDocId === doc.id}
                                  editingName={editingDocName}
                                  editingType={editingDocType}
                                  savingEdit={savingDocEdit}
                                  confirmDelete={confirmDeleteDocId === doc.id}
                                  deleting={deletingDocId === doc.id}
                                  onEditNameChange={setEditingDocName}
                                  onEditTypeChange={setEditingDocType}
                                  onStartEdit={() => handleStartEditDoc(doc)}
                                  onCancelEdit={() => setEditingDocId(null)}
                                  onSaveEdit={() => handleSaveDocEdit(doc.id)}
                                  onOcrRead={() =>
                                    handleOcrReadDocuments([doc], {
                                      slotId: `doc:${doc.id}`,
                                      slotLabel: getVaultDocTypeLabel(
                                        doc.docType,
                                        activeProfile.customDocSlots
                                      ),
                                      forceOcr: Boolean(docOcr),
                                    })
                                  }
                                  onViewOcr={() => docOcr && setViewingOcrRecord(docOcr)}
                                  onPreview={() => handlePreviewDoc(doc)}
                                  onDownload={() => handleDownloadDoc(doc)}
                                  onRequestDelete={() => setConfirmDeleteDocId(doc.id)}
                                  onCancelDelete={() => setConfirmDeleteDocId(null)}
                                  onConfirmDelete={() => handleDeleteDoc(doc.id)}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ========== TAB 4: AI PROFILE & DETAILS (All 54 Europass Fields) ========== */}
                  {activeTab === "profile" && (
                    <div className="space-y-5">
                      {/* Top Completion Banner */}
                      <div className="bg-blue-50/70 border border-blue-200/70 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-[#FACC15] text-[#172554] text-[10px] font-bold uppercase tracking-wider">
                              Gemini AI OCR + Auto-Read
                            </span>
                            <h2 className="text-sm sm:text-base font-bold text-slate-900">
                              Extracted Europass & Admissions Profile
                            </h2>
                          </div>
                          <p className="text-xs text-slate-600 mt-1">
                            All 54 structured fields synced with the AutoFill Chrome Extension.
                            Missing priority admission fields are highlighted in amber.
                          </p>
                        </div>

                        <div className="shrink-0 w-full sm:w-52">
                          <div className="flex justify-between text-xs font-bold mb-1 tabular-nums">
                            <span className="text-[#1E3A8A]">Completion</span>
                            <span className="text-slate-800">
                              {profileCompletion.filled} / {profileCompletion.total} (
                              {profileCompletion.pct}%)
                            </span>
                          </div>
                          <div className="w-full h-2 bg-white rounded-full overflow-hidden border border-blue-200">
                            <div
                              className="h-full bg-[#1D4ED8] rounded-full transition-all"
                              style={{ width: `${profileCompletion.pct}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Saved Academic Transcript Breakdown (For Future Application Forwarding) */}
                      <TranscriptWorkspaceCard
                        studentName={activeProfile.fullName}
                        transcript={activeProfile.transcriptData || null}
                        hasTranscriptDoc={hasTranscriptDocument}
                        quickReading={quickReading}
                        extractingGemini={extractingGemini}
                        savingTranscript={savingTranscript}
                        localOcrRunning={localOcrRunning}
                        localOcrProgress={localOcrProgress}
                        defaultExpanded={
                          transcriptAutoExpanded || Boolean(activeProfile.transcriptData)
                        }
                        onSaveTranscript={handleSaveTranscriptData}
                        onReadTranscript={(mode) => handleQuickReadCV(mode)}
                        onLocalOcrScan={(mode) => handleLocalOcrScan(mode, { forceOcr: true })}
                        onCancelLocalOcr={handleCancelLocalOcr}
                        onGeminiTranscriptOcr={(mode) => handleGeminiExtract(mode)}
                        onNotify={pushToast}
                      />

                      {/* Expand / Collapse toolbar */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleAllGroups(true)}
                            className="text-xs font-semibold text-[#1E3A8A] hover:underline"
                          >
                            Expand All Sections
                          </button>
                          <span className="text-slate-300">|</span>
                          <button
                            type="button"
                            onClick={() => toggleAllGroups(false)}
                            className="text-xs font-semibold text-slate-600 hover:underline"
                          >
                            Collapse All
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingProfile}
                            onClick={() => handleSaveProfile("draft")}
                            className="px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                          >
                            Save Draft
                          </button>
                          <button
                            type="button"
                            disabled={savingProfile}
                            onClick={() => handleSaveProfile("verified")}
                            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
                          >
                            {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            Save & Mark Verified
                          </button>
                        </div>
                      </div>

                      {/* 11 Collapsible Field Groups */}
                      <div className="space-y-3">
                        {PROFILE_FIELD_GROUPS.map((group) => {
                          const isOpen = Boolean(expandedGroups[group.id]);
                          const filledCount = group.fields.filter((f) =>
                            String(formState[f.key] || "").trim()
                          ).length;
                          const hasMissingPriority = group.fields.some(
                            (f) =>
                              PRIORITY_PROFILE_FIELDS.has(f.key) &&
                              !String(formState[f.key] || "").trim()
                          );

                          return (
                            <div
                              key={group.id}
                              className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedGroups((prev) => ({
                                    ...prev,
                                    [group.id]: !prev[group.id],
                                  }))
                                }
                                className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-50/70 hover:bg-slate-100/70 transition text-left"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                                      {group.title}
                                    </h3>
                                    {hasMissingPriority && (
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                        Needs review
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                    {group.subtitle}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <span className="text-xs font-semibold text-slate-600 tabular-nums">
                                    {filledCount}/{group.fields.length}
                                  </span>
                                  {isOpen ? (
                                    <ChevronUp className="w-4 h-4 text-slate-500" />
                                  ) : (
                                    <ChevronDown className="w-4 h-4 text-slate-500" />
                                  )}
                                </div>
                              </button>

                              {isOpen && (
                                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 border-t border-slate-100">
                                  {group.fields.map((field) => {
                                    const val = formState[field.key] || "";
                                    const isPriorityMissing =
                                      PRIORITY_PROFILE_FIELDS.has(field.key) && !val.trim();

                                    return (
                                      <div
                                        key={field.key}
                                        className={
                                          field.fullWidth ? "sm:col-span-2 lg:col-span-3" : ""
                                        }
                                      >
                                        <label className="flex items-center justify-between text-[11px] font-semibold text-slate-700 mb-1">
                                          <span>{field.label}</span>
                                          {isPriorityMissing && (
                                            <span className="text-[10px] font-semibold text-amber-700">
                                              Priority
                                            </span>
                                          )}
                                        </label>
                                        {field.multiline ? (
                                          <textarea
                                            rows={field.rows || 3}
                                            value={val}
                                            onChange={(e) =>
                                              setFormState((prev) => ({
                                                ...prev,
                                                [field.key]: e.target.value,
                                              }))
                                            }
                                            placeholder={field.placeholder}
                                            className={`w-full rounded-xl border px-3 py-2 text-xs outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 transition ${
                                              isPriorityMissing
                                                ? "border-amber-300 bg-amber-50/40"
                                                : "border-slate-200 bg-white"
                                            }`}
                                          />
                                        ) : (
                                          <input
                                            type="text"
                                            value={val}
                                            onChange={(e) =>
                                              setFormState((prev) => ({
                                                ...prev,
                                                [field.key]: e.target.value,
                                              }))
                                            }
                                            placeholder={field.placeholder}
                                            className={`w-full rounded-xl border px-3 py-2 text-xs outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 transition ${
                                              isPriorityMissing
                                                ? "border-amber-300 bg-amber-50/40"
                                                : "border-slate-200 bg-white"
                                            }`}
                                          />
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Bottom Save Bar */}
                      <div className="flex justify-end gap-2 pt-2">
                        <button
                          type="button"
                          disabled={savingProfile}
                          onClick={() => handleSaveProfile("draft")}
                          className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                        >
                          Save Profile Draft
                        </button>
                        <button
                          type="button"
                          disabled={savingProfile}
                          onClick={() => handleSaveProfile("verified")}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
                        >
                          {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Save & Mark Verified
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ========== TAB 5: CASE TIMELINE & COUNSELOR NOTES ========== */}
                  {activeTab === "timeline" && (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                      {/* Left: Timeline & Add Note */}
                      <div className="lg:col-span-2 space-y-4">
                        <div>
                          <h2 className="text-base font-bold text-slate-900">
                            Case Timeline & Activity Log
                          </h2>
                          <p className="text-xs text-slate-500">
                            Chronological audit trail of documents, applications, status changes,
                            and counselor notes.
                          </p>
                        </div>

                        {/* Add Note Box */}
                        <form
                          onSubmit={handleAddTimelineNote}
                          className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5"
                        >
                          <textarea
                            rows={2}
                            value={noteText}
                            onChange={(e) => setNoteText(e.target.value)}
                            placeholder="Write a counselor note (e.g., Called student about APS certificate deadline)..."
                            className="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-xs outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-blue-100 resize-none"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-3">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-medium text-slate-500">Tag:</span>
                                <select
                                  value={noteTag}
                                  onChange={(e) => setNoteTag(e.target.value as CaseTimelineTag)}
                                  className="text-xs rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700"
                                >
                                  {CASE_TIMELINE_TAGS.map((t) => (
                                    <option key={t} value={t}>
                                      {t === "General"
                                        ? "Counselor Note"
                                        : t === "Visa"
                                        ? "Visa / APS"
                                        : t}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setNoteStudentVisible(true)}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold transition cursor-pointer ${
                                    noteStudentVisible
                                      ? "bg-[#1E3A8A] text-white"
                                      : "text-slate-600 hover:text-slate-900"
                                  }`}
                                >
                                  <Eye className="w-3 h-3" />
                                  Visible to Student
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setNoteStudentVisible(false)}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold transition cursor-pointer ${
                                    !noteStudentVisible
                                      ? "bg-slate-800 text-white"
                                      : "text-slate-600 hover:text-slate-900"
                                  }`}
                                >
                                  <EyeOff className="w-3 h-3" />
                                  Internal Only
                                </button>
                              </div>
                            </div>
                            <button
                              type="submit"
                              disabled={savingNote || !noteText.trim()}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition disabled:opacity-50"
                            >
                              {savingNote ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plus className="w-3.5 h-3.5" />
                              )}
                              Add Note
                            </button>
                          </div>
                        </form>

                        {/* Timeline List */}
                        {(activeProfile.timeline || []).length === 0 ? (
                          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center text-xs text-slate-500">
                            No timeline events logged yet. Status changes, document uploads,
                            forwarded applications, and counselor notes will appear here
                            automatically.
                          </div>
                        ) : (
                          <div className="space-y-3 pl-4 border-l-2 border-slate-200 ml-2">
                            {(activeProfile.timeline || []).map((entry) => (
                              <div
                                key={entry.id}
                                className="relative bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs"
                              >
                                <span className="w-2.5 h-2.5 rounded-full bg-[#1E3A8A] border-2 border-white ring-2 ring-blue-100 absolute -left-[22px] top-4" />
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                        TIMELINE_TAG_STYLES[entry.tag] || TIMELINE_TAG_STYLES.General
                                      }`}
                                    >
                                      {entry.tag === "General"
                                        ? "Counselor Note"
                                        : entry.tag === "Visa"
                                        ? "Visa / APS"
                                        : entry.tag}
                                    </span>
                                    {entry.studentVisible === false ? (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                                        <EyeOff className="w-3 h-3" />
                                        Internal only
                                      </span>
                                    ) : (
                                      <span className="text-[11px] text-emerald-700 font-medium">
                                        Student visible
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-slate-400 tabular-nums">
                                    {formatDateTime(entry.createdAt)}
                                    {entry.author ? ` · ${entry.author}` : ""}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                                  {entry.text}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Right: Follow-Up Reminder & Direct Student Communication */}
                      <div className="space-y-4">
                        <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-4 space-y-3">
                          <div className="flex items-center gap-2">
                            <span className="w-7 h-7 rounded-lg bg-[#FACC15] text-[#172554] flex items-center justify-center">
                              <Clock className="w-4 h-4" />
                            </span>
                            <h3 className="text-xs font-bold text-slate-900">
                              Next Follow-Up Reminder
                            </h3>
                          </div>

                          <div className="space-y-2">
                            <textarea
                              rows={2}
                              value={followUpText}
                              onChange={(e) => setFollowUpText(e.target.value)}
                              placeholder="e.g., Review APS & submit TU Munich portal before deadline..."
                              className="w-full rounded-xl border border-amber-200 bg-white px-2.5 py-2 text-xs text-slate-800 outline-none focus:border-[#1D4ED8] resize-none"
                            />
                            <input
                              type="text"
                              value={followUpScheduled}
                              onChange={(e) => setFollowUpScheduled(e.target.value)}
                              placeholder="e.g., Dec 28, 2026 · 11:00 AM PKT"
                              className="w-full rounded-xl border border-amber-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-[#1D4ED8]"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={savingFollowUp}
                              onClick={() => handleSaveFollowUp()}
                              className="py-1.5 px-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition disabled:opacity-50"
                            >
                              {savingFollowUp ? "Saving..." : "Save Reminder"}
                            </button>
                            <button
                              type="button"
                              disabled={savingFollowUp}
                              onClick={handleSnoozeFollowUp}
                              className="py-1.5 px-2 rounded-xl bg-white border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100 transition"
                            >
                              Snooze +1 Day
                            </button>
                          </div>
                        </div>

                        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-3">
                          <h3 className="text-xs font-bold text-emerald-900">
                            Direct Student Communication
                          </h3>
                          <p className="text-[11px] text-emerald-800">
                            Prepare instant missing document requests or application status updates
                            for {activeProfile.fullName}.
                          </p>
                          <button
                            type="button"
                            onClick={openWhatsAppComposer}
                            className="w-full inline-flex items-center justify-center gap-2 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            Open WhatsApp Quick Message
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </main>

      {/* ==================== MODAL: FORWARD / EDIT APPLICATION ==================== */}
      {showAddAppModal && activeProfile && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            setShowAddAppModal(false);
            setEditingAppId(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#1E3A8A] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">
                  {editingAppId
                    ? "Edit University Application"
                    : "Log Forwarded University Application"}
                </h3>
                <p className="text-[11px] text-blue-200">
                  Student: <span className="font-semibold text-white">{activeProfile.fullName}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddAppModal(false);
                  setEditingAppId(null);
                }}
                className="text-blue-200 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitNewApplication} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  University Name *
                </label>
                <input
                  required
                  type="text"
                  value={appUni}
                  onChange={(e) => setAppUni(e.target.value)}
                  placeholder="e.g., Technical University of Munich"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Program / Degree *
                </label>
                <input
                  required
                  type="text"
                  value={appProgram}
                  onChange={(e) => setAppProgram(e.target.value)}
                  placeholder="e.g., MSc Informatics"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Country</label>
                  <select
                    value={appCountry}
                    onChange={(e) => setAppCountry(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white outline-none"
                  >
                    {!COUNTRY_OPTIONS.includes(appCountry) && appCountry && (
                      <option value={appCountry}>{appCountry}</option>
                    )}
                    {COUNTRY_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Intake</label>
                  <select
                    value={appIntake}
                    onChange={(e) => setAppIntake(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white outline-none"
                  >
                    {!INTAKE_OPTIONS.includes(appIntake) && appIntake && (
                      <option value={appIntake}>{appIntake}</option>
                    )}
                    {INTAKE_OPTIONS.map((intake) => (
                      <option key={intake} value={intake}>
                        {intake}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Portal Type</label>
                  <select
                    value={appPortalType}
                    onChange={(e) => setAppPortalType(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white outline-none"
                  >
                    {!PORTAL_TYPE_OPTIONS.includes(appPortalType as any) && appPortalType && (
                      <option value={appPortalType}>{appPortalType}</option>
                    )}
                    {PORTAL_TYPE_OPTIONS.map((pt) => (
                      <option key={pt} value={pt}>
                        {pt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {editingAppId ? "Status" : "Initial Status"}
                  </label>
                  <select
                    value={appStatus}
                    onChange={(e) => setAppStatus(e.target.value as ApplicationStatus)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white outline-none"
                  >
                    {APPLICATION_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="font-semibold text-slate-700 inline-flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#1E3A8A]" />
                    Application Portal Link (URL)
                  </label>
                  {normalizeSafePortalUrl(appPortalUrl) && (
                    <a
                      href={normalizeSafePortalUrl(appPortalUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8] hover:underline"
                    >
                      Test Link
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <input
                  type="text"
                  value={appPortalUrl}
                  onChange={(e) => setAppPortalUrl(e.target.value)}
                  placeholder="https://my.uni-assist.de/... or direct university portal URL"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">Quick fill:</span>
                  {PORTAL_URL_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setAppPortalType(preset.portalType);
                        setAppPortalUrl(preset.url);
                      }}
                      className="px-2 py-0.5 rounded-md border border-slate-200 hover:border-[#1E3A8A] bg-slate-50 hover:bg-blue-50 text-[11px] font-medium text-slate-600 hover:text-[#1E3A8A] transition cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                    Saved Portal Login (For Auto-Apply Later)
                  </span>
                  {(activeProfile.email || formState.email) && (
                    <button
                      type="button"
                      onClick={() =>
                        setAppPortalUsername(activeProfile.email || formState.email || "")
                      }
                      className="text-[11px] font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      Use student email
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Portal Email / Username (Optional)
                    </label>
                    <input
                      type="text"
                      value={appPortalUsername}
                      onChange={(e) => setAppPortalUsername(e.target.value)}
                      placeholder={activeProfile.email || "student@email.com or portal ID"}
                      autoComplete="off"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white focus:border-[#1D4ED8] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Portal Password (Optional)
                    </label>
                    <div className="relative">
                      <input
                        type={showAppModalPassword ? "text" : "password"}
                        value={appPortalPassword}
                        onChange={(e) => setAppPortalPassword(e.target.value)}
                        placeholder="Saved password for this portal"
                        autoComplete="new-password"
                        className="w-full pl-3 pr-9 py-1.5 rounded-lg border border-slate-200 bg-white focus:border-[#1D4ED8] outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAppModalPassword((v) => !v)}
                        title={showAppModalPassword ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showAppModalPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
                <p className="text-[10.5px] text-slate-500">
                  Encrypted on the server and available only to counselors &amp; the AutoFill extension (never visible in the Student Portal).
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Deadline (Optional)
                </label>
                <input
                  type="text"
                  value={appDeadline}
                  onChange={(e) => setAppDeadline(e.target.value)}
                  placeholder="e.g., 2026-05-31 or Jan 31, 2027"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Counselor Notes (Optional)
                </label>
                <input
                  type="text"
                  value={appNotes}
                  onChange={(e) => setAppNotes(e.target.value)}
                  placeholder="e.g., VPD requested, waiting on IELTS verification"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddAppModal(false);
                    setEditingAppId(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingApp}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white font-semibold shadow-sm disabled:opacity-50"
                >
                  {savingApp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingAppId ? "Update Application" : "Save Application"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: NEW STUDENT VAULT ==================== */}
      {showNewStudentModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowNewStudentModal(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#1E3A8A] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">Create New Student Vault</h3>
                <p className="text-[11px] text-blue-200">
                  Add a student profile for document storage & AutoFill
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewStudentModal(false)}
                className="text-blue-200 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateStudent} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Student Full Name *
                </label>
                <input
                  required
                  type="text"
                  value={newStudentName}
                  onChange={(e) => setNewStudentName(e.target.value)}
                  placeholder="e.g., Ayesha Khan"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Student ID (Optional — auto-generated if blank)
                </label>
                <input
                  type="text"
                  value={newStudentId}
                  onChange={(e) => setNewStudentId(e.target.value)}
                  placeholder="e.g., STU-AYESHA-2027"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  value={newStudentEmail}
                  onChange={(e) => setNewStudentEmail(e.target.value)}
                  placeholder="student@email.com"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Phone / WhatsApp</label>
                <input
                  type="text"
                  value={newStudentPhone}
                  onChange={(e) => setNewStudentPhone(e.target.value)}
                  placeholder="+92 300 1234567"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:border-[#1D4ED8] outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewStudentModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingStudent}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white font-semibold shadow-sm disabled:opacity-50"
                >
                  {creatingStudent && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Create Vault
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: DOCUMENT PREVIEW ==================== */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            setPreviewDoc(null);
            if (previewUrl) {
              URL.revokeObjectURL(previewUrl);
              setPreviewUrl(null);
            }
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-4xl h-[82vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#1E3A8A] text-white px-5 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">{previewDoc.fileName}</h3>
                <p className="text-[11px] text-blue-200">
                  {getVaultDocTypeLabel(previewDoc.docType, activeProfile?.customDocSlots)}
                  {previewDoc.fileSizeBytes ? ` · ${formatFileSize(previewDoc.fileSizeBytes)}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadDoc(previewDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#172554] text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDoc(null);
                    if (previewUrl) {
                      URL.revokeObjectURL(previewUrl);
                      setPreviewUrl(null);
                    }
                  }}
                  className="text-blue-200 hover:text-white p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-slate-100 flex items-center justify-center overflow-auto p-3">
              {loadingPreview ? (
                <div className="flex flex-col items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="w-6 h-6 animate-spin text-[#1E3A8A]" />
                  Loading secure vault preview...
                </div>
              ) : previewUrl && previewMime.startsWith("image/") ? (
                <img
                  src={previewUrl}
                  alt={previewDoc.fileName}
                  className="max-w-full max-h-full rounded-lg shadow-sm object-contain"
                />
              ) : previewUrl && previewMime.includes("pdf") ? (
                <iframe
                  title={previewDoc.fileName}
                  src={previewUrl}
                  className="w-full h-full rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                <div className="text-center space-y-3 p-8 bg-white rounded-2xl border border-slate-200">
                  <FileText className="w-10 h-10 text-[#1E3A8A] mx-auto" />
                  <p className="text-sm font-bold text-slate-800">{previewDoc.fileName}</p>
                  <p className="text-xs text-slate-500">
                    Inline preview is available for PDF and image files. Use Download to open this
                    document locally.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDownloadDoc(previewDoc)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A8A] text-white text-xs font-semibold hover:bg-[#1D4ED8]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download File
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: WHATSAPP / EMAIL COMPOSER ==================== */}
      {composer && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setComposer(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#1E3A8A] text-white px-5 py-3.5 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">{composer.title}</h3>
                <p className="text-[11px] text-blue-200">To: {composer.recipientLabel}</p>
              </div>
              <button
                type="button"
                onClick={() => setComposer(null)}
                className="text-blue-200 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              {composer.subject && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Subject</label>
                  <input
                    type="text"
                    value={composer.subject}
                    onChange={(e) =>
                      setComposer((prev) => (prev ? { ...prev, subject: e.target.value } : null))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Message</label>
                <textarea
                  rows={9}
                  value={composer.body}
                  onChange={(e) =>
                    setComposer((prev) => (prev ? { ...prev, body: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 outline-none focus:border-[#1D4ED8] leading-relaxed"
                />
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      composer.subject
                        ? `Subject: ${composer.subject}\n\n${composer.body}`
                        : composer.body,
                      composer.mode === "whatsapp" ? "WhatsApp message" : "Email draft"
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Message
                </button>
                {composer.href && (
                  <a
                    href={composer.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white font-semibold ${
                      composer.mode === "whatsapp"
                        ? "bg-emerald-600 hover:bg-emerald-700"
                        : "bg-[#1E3A8A] hover:bg-[#1D4ED8]"
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {composer.mode === "whatsapp" ? "Open WhatsApp" : "Open Email App"}
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: BULK CSV IMPORTS ==================== */}
      {showImportAppsCsvModal && activeProfile && (
        <BulkApplicationsCsvModal
          studentId={activeProfile.studentId}
          studentName={activeProfile.fullName}
          existingLogs={normalizedApps}
          onClose={() => setShowImportAppsCsvModal(false)}
          onImported={(updated, count) => {
            syncProfileState(updated);
            setShowImportAppsCsvModal(false);
            pushToast(
              `Imported ${count} application${count > 1 ? "s" : ""} from CSV.`,
              "success"
            );
          }}
        />
      )}

      {showImportStudentsCsvModal && (
        <BulkStudentsCsvModal
          existingProfiles={profilesList}
          onClose={() => setShowImportStudentsCsvModal(false)}
          onImported={async (count) => {
            setShowImportStudentsCsvModal(false);
            await loadProfilesList();
            pushToast(
              `Imported ${count} student${count > 1 ? "s" : ""} into the vault directory.`,
              "success"
            );
          }}
        />
      )}

      {/* ==================== MODAL: STUDENT PORTAL ACCESS & PIN ==================== */}
      {showPortalPinModal && activeProfile && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="px-5 py-4 bg-[#172554] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-[#FACC15] text-[#172554] flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold">Student Portal Access &amp; PIN</h3>
                  <p className="text-[11px] text-blue-200 truncate">
                    {activeProfile.fullName} · {activeProfile.studentId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPortalPinModal(false);
                  setGeneratedPortalPin(null);
                }}
                className="p-1 text-blue-200 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Current Portal Status Summary */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold text-slate-900">
                    {activeProfile.portalAccess?.locked
                      ? "Portal Access Paused"
                      : activeProfile.portalAccess?.hasPin
                      ? "Access PIN Active"
                      : "No Portal PIN Issued Yet"}
                  </p>
                  <p className="text-slate-500 tabular-nums">
                    {activeProfile.portalAccess?.pinUpdatedAt
                      ? `Last updated ${formatDateTime(activeProfile.portalAccess.pinUpdatedAt)}`
                      : "Generate a 6-digit PIN so this student can sign in to view their dashboard."}
                  </p>
                </div>
                {activeProfile.portalAccess?.hasPin && (
                  <button
                    type="button"
                    disabled={updatingPortalPin}
                    onClick={handleTogglePortalLock}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition shrink-0 cursor-pointer disabled:opacity-50 ${
                      activeProfile.portalAccess?.locked
                        ? "bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white"
                        : "bg-white hover:bg-rose-50 border-slate-200 hover:border-rose-200 text-slate-700 hover:text-rose-700"
                    }`}
                  >
                    {activeProfile.portalAccess?.locked ? (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        Unlock Portal
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        Pause Access
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Login Identifiers */}
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Portal URL</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(getStudentUploadPortalUrl(), "Student Portal URL")
                    }
                    className="font-mono text-[#1E3A8A] hover:underline truncate max-w-[280px] cursor-pointer"
                  >
                    {getStudentUploadPortalUrl()}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                  <span className="text-slate-500">Student Sign-In ID</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {activeProfile.studentId}
                  </span>
                </div>
                {activeProfile.email && (
                  <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                    <span className="text-slate-500">Registered Email</span>
                    <span className="font-mono text-slate-800">{activeProfile.email}</span>
                  </div>
                )}
              </div>

              {/* Newly Generated PIN One-Time Reveal */}
              {generatedPortalPin && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-emerald-900">
                        New 6-Digit Access PIN Ready
                      </p>
                      <p className="text-[11px] text-emerald-700">
                        Shown once for security. Copy or send to the student now — resetting creates a new PIN anytime.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between bg-white border border-emerald-200 rounded-xl px-4 py-3">
                    <span className="font-mono text-2xl font-bold tracking-[0.3em] text-[#172554] tabular-nums">
                      {generatedPortalPin}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(generatedPortalPin, "6-digit Portal PIN")}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy PIN
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        copyToClipboard(
                          buildPortalInviteMessage(generatedPortalPin),
                          "WhatsApp portal invite"
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-emerald-100/70 border border-emerald-300 text-emerald-950 text-xs font-semibold cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy WhatsApp Message
                    </button>
                    <a
                      href={(() => {
                        const cleanPhone = String(
                          activeProfile.phone || formState.phone || ""
                        ).replace(/[^\d]/g, "");
                        const msg = buildPortalInviteMessage(generatedPortalPin);
                        return cleanPhone
                          ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
                          : `https://wa.me/?text=${encodeURIComponent(msg)}`;
                      })()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send on WhatsApp
                    </a>
                  </div>
                </div>
              )}

              {/* Primary Generate / Reset Action */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={updatingPortalPin}
                  onClick={handleGeneratePortalPin}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                >
                  {updatingPortalPin ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5 text-[#FACC15]" />
                  )}
                  {activeProfile.portalAccess?.hasPin
                    ? "Generate / Reset 6-Digit PIN"
                    : "Generate 6-Digit Access PIN"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPortalPinModal(false);
                    setGeneratedPortalPin(null);
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: ADD CUSTOM DOCUMENT PLACEHOLDER ==================== */}
      {showAddSlotModal && activeProfile && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !savingCustomSlot && setShowAddSlotModal(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#172554] text-white px-5 py-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">Add Document Placeholder</h3>
                <p className="text-[11px] text-blue-200 mt-0.5">
                  Adds a new required upload slot to {activeProfile.fullName}&apos;s checklist &amp; Student Portal
                </p>
              </div>
              <button
                type="button"
                disabled={savingCustomSlot}
                onClick={() => setShowAddSlotModal(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-blue-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddCustomSlot} className="p-5 space-y-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Quick-Pick Common Documents
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {CUSTOM_SLOT_PRESETS.map((preset) => {
                    const alreadyAdded = (activeProfile.customDocSlots || []).some(
                      (s) => s.label.toLowerCase() === preset.label.toLowerCase()
                    );
                    const isSelected =
                      newSlotLabel.trim().toLowerCase() === preset.label.toLowerCase();
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        disabled={alreadyAdded}
                        onClick={() => {
                          setNewSlotLabel(preset.label);
                          setNewSlotDescription(preset.description);
                          setNewSlotFormats(preset.acceptedFormats);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          isSelected
                            ? "bg-[#1E3A8A] text-white border-[#1E3A8A]"
                            : "bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-[#1E3A8A] border-slate-200 hover:border-blue-300"
                        }`}
                      >
                        {alreadyAdded ? `✓ ${preset.label}` : `+ ${preset.label}`}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Placeholder Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={newSlotLabel}
                  onChange={(e) => setNewSlotLabel(e.target.value)}
                  placeholder="e.g. APS Certificate, MOI Letter, Research Proposal..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Helper Description <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={newSlotDescription}
                  onChange={(e) => setNewSlotDescription(e.target.value)}
                  placeholder="Short note telling counselor & student what to upload"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Accepted Formats Label
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={newSlotFormats}
                  onChange={(e) => setNewSlotFormats(e.target.value)}
                  placeholder="PDF, JPG, PNG, DOC, DOCX"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={savingCustomSlot}
                  onClick={() => setShowAddSlotModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCustomSlot || !newSlotLabel.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
                >
                  {savingCustomSlot ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  {savingCustomSlot ? "Adding..." : "Add Placeholder"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== SAVED TRANSCRIPT QUICK-REFERENCE MODAL (WHILE FORWARDING APPS) ==================== */}
      {showTranscriptQuickModal && activeProfile && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#1E3A8A] text-white flex items-center justify-center shrink-0">
                  <GraduationCap className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    Saved Academic Transcript · {activeProfile.fullName}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Quick reference for forwarding applications — copy summary, German Bavarian grade{computeBavarianGrade(activeProfile.transcriptData) ? ` (${computeBavarianGrade(activeProfile.transcriptData)})` : ""}, or full course table.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTranscriptQuickModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition cursor-pointer"
                aria-label="Close transcript reference"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto flex-1">
              <TranscriptWorkspaceCard
                studentName={activeProfile.fullName}
                transcript={activeProfile.transcriptData || null}
                hasTranscriptDoc={hasTranscriptDocument}
                quickReading={quickReading}
                extractingGemini={extractingGemini}
                savingTranscript={savingTranscript}
                localOcrRunning={localOcrRunning}
                localOcrProgress={localOcrProgress}
                isModal
                defaultExpanded
                onSaveTranscript={handleSaveTranscriptData}
                onReadTranscript={(mode) => handleQuickReadCV(mode)}
                onLocalOcrScan={(mode) => handleLocalOcrScan(mode, { forceOcr: true })}
                onCancelLocalOcr={handleCancelLocalOcr}
                onGeminiTranscriptOcr={(mode) => handleGeminiExtract(mode)}
                onNotify={pushToast}
              />
            </div>
          </div>
        </div>
      )}

      {/* ==================== SAVED OCR TEXT VIEWER MODAL ==================== */}
      {viewingOcrRecord && activeProfile && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/90 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                  <ScanText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900 truncate">
                      {viewingOcrRecord.slotLabel ||
                        getVaultDocTypeLabel(
                          viewingOcrRecord.docType,
                          activeProfile.customDocSlots
                        )}{" "}
                      · OCR Text
                    </h3>
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                      <Sparkles className="w-2.5 h-2.5" />
                      Active in Gemini AI
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                    {viewingOcrRecord.fileName}
                    {viewingOcrRecord.pagesProcessed
                      ? ` · ${viewingOcrRecord.pagesProcessed} page${
                          viewingOcrRecord.pagesProcessed === 1 ? "" : "s"
                        }`
                      : ""}
                    {typeof viewingOcrRecord.avgConfidence === "number"
                      ? ` · ${Math.round(viewingOcrRecord.avgConfidence)}% confidence`
                      : ""}
                    {viewingOcrRecord.scannedAt
                      ? ` · Scanned ${formatShortDate(viewingOcrRecord.scannedAt)}`
                      : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingOcrRecord(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition cursor-pointer"
                aria-label="Close OCR text viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-3">
              <p className="text-xs text-slate-600 bg-indigo-50/70 border border-indigo-200/80 rounded-xl px-3.5 py-2.5">
                This extracted text is permanently saved with{" "}
                <span className="font-semibold text-slate-900">{activeProfile.fullName}</span>&apos;s
                vault and is automatically sent to Gemini whenever filling university portal forms,
                answering portal questions, or drafting SOPs.
              </p>
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-4 max-h-[52vh] overflow-y-auto select-all">
                {viewingOcrRecord.text}
              </pre>
            </div>

            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 tabular-nums">
                {viewingOcrRecord.text.length.toLocaleString()} characters
              </span>
              <div className="flex items-center gap-2">
                {(() => {
                  const targetDoc = (activeProfile.documents || []).find(
                    (d) => d.id === viewingOcrRecord.docId
                  );
                  if (!targetDoc || !isOcrEligibleDocument(targetDoc)) return null;
                  return (
                    <button
                      type="button"
                      disabled={localOcrRunning}
                      onClick={() =>
                        handleOcrReadDocuments([targetDoc], {
                          slotId: `doc:${targetDoc.id}`,
                          slotLabel: viewingOcrRecord.slotLabel,
                          forceOcr: true,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    >
                      {localOcrRunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ScanText className="w-3.5 h-3.5" />
                      )}
                      {localOcrRunning ? "Re-reading..." : "Re-run Visual OCR"}
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(viewingOcrRecord.text);
                      pushToast("Copied OCR text to clipboard.", "success");
                    } catch {
                      pushToast("Could not copy to clipboard.", "error");
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Text
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TOAST CONTAINER ==================== */}
      <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-3 sm:px-0">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-xl px-4 py-3 shadow-lg border text-xs font-semibold flex items-center gap-2 ${
              t.type === "success"
                ? "bg-emerald-900 text-white border-emerald-700"
                : t.type === "error"
                ? "bg-rose-900 text-white border-rose-700"
                : "bg-slate-900 text-white border-slate-700"
            }`}
          >
            {t.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
            ) : t.type === "error" ? (
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-blue-300 shrink-0" />
            )}
            <span className="leading-snug">{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================
// SUB-COMPONENT: SAVED DOCUMENT ROW
// ============================================
interface DocumentRowProps {
  doc: StudentVaultDocItem;
  customDocSlots?: CustomDocSlot[];
  isEditing: boolean;
  editingName: string;
  editingType: string;
  savingEdit: boolean;
  confirmDelete: boolean;
  deleting: boolean;
  ocrRecord?: DocumentOcrRecord | null;
  canOcr?: boolean;
  ocrScanning?: boolean;
  ocrDisabled?: boolean;
  ocrPercent?: number;
  onEditNameChange: (val: string) => void;
  onEditTypeChange: (val: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onOcrRead?: () => void;
  onViewOcr?: () => void;
  onPreview: () => void;
  onDownload: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

const DocumentRow: React.FC<DocumentRowProps> = ({
  doc,
  customDocSlots,
  ocrRecord,
  canOcr,
  ocrScanning,
  ocrDisabled,
  ocrPercent,
  isEditing,
  editingName,
  editingType,
  savingEdit,
  confirmDelete,
  deleting,
  onEditNameChange,
  onEditTypeChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onOcrRead,
  onViewOcr,
  onPreview,
  onDownload,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}) => {
  const typeLabel = getVaultDocTypeLabel(doc.docType, customDocSlots);

  if (isEditing) {
    return (
      <div className="rounded-xl border border-blue-300 bg-blue-50/40 p-3 flex flex-col sm:flex-row sm:items-center gap-2.5">
        <input
          type="text"
          value={editingName}
          onChange={(e) => onEditNameChange(e.target.value)}
          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium outline-none focus:border-[#1D4ED8]"
        />
        <select
          value={editingType}
          onChange={(e) => onEditTypeChange(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium outline-none"
        >
          {Object.entries(VAULT_DOC_TYPE_META).map(([k, m]) => (
            <option key={k} value={k}>
              {m.label}
            </option>
          ))}
          {(customDocSlots || []).map((cs) => (
            <option key={cs.id} value={cs.id}>
              {cs.label} (Custom)
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={savingEdit}
            onClick={onSaveEdit}
            className="px-3 py-1.5 rounded-lg bg-[#1E3A8A] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {savingEdit ? "Saving..." : "Save"}
          </button>
          <button
            type="button"
            onClick={onCancelEdit}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white hover:border-slate-300 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 transition">
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#1E3A8A] flex items-center justify-center shrink-0">
          <FileText className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-bold text-slate-900 truncate">{doc.fileName}</p>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
              {typeLabel}
            </span>
            {ocrRecord && onViewOcr && (
              <button
                type="button"
                onClick={onViewOcr}
                title="OCR text saved for Gemini AI — click to inspect or copy"
                className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition cursor-pointer"
              >
                <ScanText className="w-2.5 h-2.5" />
                OCR Saved
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {doc.fileSizeBytes ? `${formatFileSize(doc.fileSizeBytes)} · ` : ""}
            Uploaded by {doc.uploadedBy === "student" ? "Student" : "Counselor"} ·{" "}
            {formatShortDate(doc.uploadedAt)}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {confirmDelete ? (
          <>
            <button
              type="button"
              disabled={deleting}
              onClick={onConfirmDelete}
              className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              {deleting ? "Deleting..." : "Confirm Delete"}
            </button>
            <button
              type="button"
              onClick={onCancelDelete}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            {canOcr && onOcrRead && (
              <button
                type="button"
                disabled={ocrDisabled}
                onClick={onOcrRead}
                title={
                  ocrRecord
                    ? "Re-read document with OCR Auto-Reader for Gemini AI"
                    : "Read document with OCR Auto-Reader so Gemini AI can use it for applications"
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
              >
                {ocrScanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanText className="w-3.5 h-3.5" />
                )}
                {ocrScanning ? `${ocrPercent ?? 0}%` : ocrRecord ? "Re-OCR" : "OCR Read"}
              </button>
            )}
            <button
              type="button"
              onClick={onPreview}
              title="Preview document"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </button>
            <button
              type="button"
              onClick={onStartEdit}
              title="Rename or move category"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
            >
              <Pencil className="w-3.5 h-3.5" />
              Move
            </button>
            <button
              type="button"
              onClick={onDownload}
              title="Download document"
              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRequestDelete}
              title="Delete document"
              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-600 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
