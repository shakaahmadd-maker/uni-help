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
  ExternalLink,
  Check,
  Minus,
  Zap,
  ChevronDown,
  ChevronUp,
  Puzzle,
} from "lucide-react";
import {
  vaultApi,
  VAULT_DOC_TYPE_META,
  VaultDocType,
  ExtractedStudentProfile,
  EMPTY_EXTRACTED_PROFILE,
  StudentVaultProfileDetail,
  StudentVaultSummary,
  StudentVaultDocItem,
  fileToBase64,
} from "../api/vault";
import { authApi } from "../api/auth";
import { getAuthToken, setAuthToken } from "../api/client";

interface StudentVaultPageProps {
  studentId?: string;
  onNavigate: (path: string) => void;
}

type WorkspaceTab = "application_docs" | "other_docs" | "profile";
type StudentFilter = "all" | "verified" | "draft";

interface QueuedUploadFile {
  id: string;
  file: File;
  docType: VaultDocType;
}

const APPLICATION_DOC_TYPES: readonly VaultDocType[] = [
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

const OTHER_IMPORTANT_DOC_TYPES: readonly VaultDocType[] = [
  "BANK_STATEMENT",
  "OTHER",
] as const;

function isApplicationDocType(docType: string): boolean {
  return (APPLICATION_DOC_TYPES as readonly string[]).includes(String(docType || "").toUpperCase());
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

  // Check explicit non-application / financial files first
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

  // Matric (SSC)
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

  // All remaining documents automatically go into Other Important Docs
  return "OTHER";
}

function getStudentInitials(name: string): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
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
      { key: "linkedinOrPortfolio", label: "LinkedIn / ORCID / Scholar URL", placeholder: "https://linkedin.com/in/..." },
      { key: "address", label: "Full Residential Address", placeholder: "House #, Street #, Mohalla, Post Office, Tehsil", fullWidth: true },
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
      { key: "targetDegree", label: "Target Degree / Program Abroad", placeholder: "Master's in Commerce / Ph.D. in Mathematics" },
      { key: "researchInterests", label: "Research Interests / Specialization", placeholder: "Fractional derivatives, plant metabolomics & biodiversity", fullWidth: false },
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
        placeholder: "Bachelor of Education (B.Ed.) 1.5 Year — Allama Iqbal Open University (2023–2025) — CGPA 2.94/4.0",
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
      { key: "bachelorDegree", label: "Bachelor's Degree / Major", placeholder: "BS in Commerce / BS Botany / BS Mathematics" },
      { key: "bachelorUniversity", label: "Bachelor's University", placeholder: "University of Malakand / University of Swat" },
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
        placeholder: "Intermediate (Pre-Engineering) — International Public School & College Kabal (2017–2019) — 66.73% (Grade B)",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
      {
        key: "matricSsc",
        label: "Matric (SSC) / O-Level",
        placeholder: "Secondary School Certificate (SSC) — Garland Model School, Galoch (2015–2017) — 74.36% (Grade A)",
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
        placeholder: "English (Listening: C1, Reading: C1, Spoken: B2, Writing: C1); Urdu (C1 across all skills)",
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
        placeholder: "Lab Assistant — University of Swat (Sep 2023 – Current) — Set up lab practicals, maintain microscopes...",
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
        placeholder: "2025 — Controlling worm propagation in wireless sensor networks (Status: Published) — Journal: PLOS ONE, Vol. 20 Issue 11...",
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
        placeholder: "ADB Institute — Climate Change & Sovereign Risk (Jan 2025); Genomac Bioinformatics Course 201...",
        multiline: true,
        rows: 3,
        fullWidth: true,
      },
      {
        key: "conferencesAndSeminars",
        label: "Conferences, Seminars & Workshops",
        placeholder: "5th International Conference on Advances in Biosciences — University of Swat (May 2022)...",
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
        placeholder: "Python, C++, Math Software, Laboratory Software, MS Office, CRM, SEO, Research Databases",
        multiline: true,
        rows: 2,
        fullWidth: true,
      },
      {
        key: "recommendations",
        label: "Academic / Professional Recommendations & Referees",
        placeholder: "Dr. Faiz Muhammad Khan — Associate Professor (Mathematics) — drfaiz@uswat.edu.pk...",
        multiline: true,
        rows: 5,
        fullWidth: true,
      },
      {
        key: "otherAchievements",
        label: "Other Achievements, Patents, Grants & Projects",
        placeholder: "Additional competitions, leadership roles, capstone projects, or notable accomplishments...",
        multiline: true,
        rows: 3,
        fullWidth: true,
      },
    ],
  },
];

export default function StudentVaultPage({ studentId, onNavigate }: StudentVaultPageProps) {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => Boolean(getAuthToken()));
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [profilesList, setProfilesList] = useState<StudentVaultSummary[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [studentSearch, setStudentSearch] = useState("");
  const [studentFilter, setStudentFilter] = useState<StudentFilter>("all");

  const [activeProfile, setActiveProfile] = useState<StudentVaultProfileDetail | null>(null);
  const [formState, setFormState] = useState<ExtractedStudentProfile>({ ...EMPTY_EXTRACTED_PROFILE });
  const [statusValue, setStatusValue] = useState<"draft" | "verified">("draft");

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("application_docs");
  const [docSearch, setDocSearch] = useState("");
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [quickReading, setQuickReading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const [queuedFiles, setQueuedFiles] = useState<QueuedUploadFile[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [banner, setBanner] = useState<{ type: "success" | "error" | "info"; text: string } | null>(
    null
  );

  // Create New Student Vault modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newStudentId, setNewStudentId] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [creatingVault, setCreatingVault] = useState(false);

  // Document preview modal
  const [previewDoc, setPreviewDoc] = useState<{
    doc: StudentVaultDocItem;
    objectUrl: string;
    contentType: string;
  } | null>(null);

  const loadProfilesList = useCallback(async () => {
    setLoadingProfiles(true);
    try {
      const list = await vaultApi.listProfiles();
      setProfilesList(list);
      return list;
    } catch (err: any) {
      if (err?.code === "UNAUTHORIZED" || err?.code === "INVALID_TOKEN" || err?.code === "HTTP_401") {
        setAuthToken(null);
        setIsAuthenticated(false);
      }
      return [];
    } finally {
      setLoadingProfiles(false);
    }
  }, []);

  const loadStudentVault = useCallback(
    async (targetId: string) => {
      setLoading(true);
      setBanner(null);
      setQueuedFiles([]);
      setConfirmDeleteDocId(null);
      setDocSearch("");
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const profile = await vaultApi.getProfile(targetId, {
          name: searchParams.get("name") || undefined,
          email: searchParams.get("email") || undefined,
          phone: searchParams.get("phone") || undefined,
        });
        setActiveProfile(profile);
        setFormState({ ...EMPTY_EXTRACTED_PROFILE, ...(profile.extractedJson || {}) });
        setStatusValue(profile.status === "verified" ? "verified" : "draft");
        await loadProfilesList();
      } catch (err: any) {
        if (err?.code === "UNAUTHORIZED" || err?.code === "INVALID_TOKEN" || err?.code === "HTTP_401") {
          setAuthToken(null);
          setIsAuthenticated(false);
        } else {
          setBanner({ type: "error", text: err?.message || "Failed to load student document vault." });
        }
      } finally {
        setLoading(false);
      }
    },
    [loadProfilesList]
  );

  useEffect(() => {
    if (!isAuthenticated) return;
    if (studentId) {
      loadStudentVault(studentId);
    } else {
      loadProfilesList().then((list) => {
        if (list.length > 0 && !activeProfile) {
          onNavigate(`/admin/students/${encodeURIComponent(list[0].studentId)}/vault`);
        }
      });
    }
  }, [isAuthenticated, studentId, loadStudentVault, loadProfilesList]);

  useEffect(() => {
    return () => {
      if (previewDoc?.objectUrl) {
        URL.revokeObjectURL(previewDoc.objectUrl);
      }
    };
  }, [previewDoc]);

  const filteredStudents = useMemo(() => {
    const query = studentSearch.trim().toLowerCase();
    return profilesList.filter((student) => {
      if (studentFilter === "verified" && student.status !== "verified") return false;
      if (studentFilter === "draft" && student.status === "verified") return false;
      if (!query) return true;
      return (
        student.fullName.toLowerCase().includes(query) ||
        student.studentId.toLowerCase().includes(query) ||
        (student.email || "").toLowerCase().includes(query)
      );
    });
  }, [profilesList, studentSearch, studentFilter]);

  const applicationDocs = useMemo(
    () => (activeProfile?.documents || []).filter((d) => isApplicationDocType(d.docType)),
    [activeProfile]
  );

  const otherImportantDocs = useMemo(
    () => (activeProfile?.documents || []).filter((d) => !isApplicationDocType(d.docType)),
    [activeProfile]
  );

  const visibleDocs = useMemo(() => {
    const source = activeTab === "other_docs" ? otherImportantDocs : applicationDocs;
    const q = docSearch.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (doc) =>
        doc.fileName.toLowerCase().includes(q) ||
        doc.docType.toLowerCase().includes(q) ||
        (VAULT_DOC_TYPE_META[doc.docType as VaultDocType]?.label || "").toLowerCase().includes(q)
    );
  }, [activeTab, applicationDocs, otherImportantDocs, docSearch]);

  const presentApplicationTypes = useMemo(() => {
    return new Set(applicationDocs.map((d) => String(d.docType || "").toUpperCase()));
  }, [applicationDocs]);

  const completedProfileFields = useMemo(() => {
    const allKeys = PROFILE_FIELD_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
    const filled = allKeys.filter((k) => String(formState[k] || "").trim().length > 0).length;
    return { filled, total: allKeys.length };
  }, [formState]);

  const handleCounselorLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      const res = await authApi.login(loginEmail.trim(), loginPassword);
      setAuthToken(res.token);
      setIsAuthenticated(true);
      setLoginPassword("");
    } catch (err: any) {
      setLoginError(err?.message || "Invalid counselor credentials.");
    } finally {
      setLoginLoading(false);
    }
  };

  const addFilesToQueue = (files: FileList | File[]) => {
    const incoming = Array.from(files).map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      docType: autoClassifyDocType(file.name),
    }));
    setQueuedFiles((prev) => [...prev, ...incoming]);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFilesToQueue(e.dataTransfer.files);
    }
  };

  const handleTabSwitch = (nextTab: WorkspaceTab) => {
    setActiveTab(nextTab);
    setDocSearch("");
    setConfirmDeleteDocId(null);
    if (nextTab === "application_docs" || nextTab === "other_docs") {
      setQueuedFiles([]);
    }
  };

  const handleUploadQueued = async () => {
    if (!activeProfile || queuedFiles.length === 0) return;
    setUploading(true);
    setBanner(null);
    try {
      const payload = await Promise.all(
        queuedFiles.map(async (q) => ({
          docType: q.docType,
          fileName: q.file.name,
          mimeType: q.file.type || "application/octet-stream",
          base64Data: await fileToBase64(q.file),
        }))
      );

      const res = await vaultApi.uploadCounselorDocuments(activeProfile.studentId, payload, {
        fullName: activeProfile.fullName,
        email: activeProfile.email || undefined,
        phone: activeProfile.phone || undefined,
      });

      setActiveProfile(res.profile);
      setQueuedFiles([]);
      const appCount = res.uploaded.filter((d) => isApplicationDocType(d.docType)).length;
      const otherCount = res.uploaded.length - appCount;
      const summaryParts: string[] = [];
      if (appCount > 0) {
        summaryParts.push(`${appCount} Application ${appCount === 1 ? "doc" : "docs"}`);
      }
      if (otherCount > 0) {
        summaryParts.push(`${otherCount} Other Important ${otherCount === 1 ? "doc" : "docs"}`);
      }

      // Automatically run lightweight instant CV reader when a CV or readable PDF/DOCX/TXT is uploaded
      const hasReadableCv = res.uploaded.some((d) => {
        const isCv = String(d.docType || "").toUpperCase() === "CV";
        const nameLower = String(d.fileName || "").toLowerCase();
        return (
          isCv &&
          (nameLower.endsWith(".pdf") || nameLower.endsWith(".docx") || nameLower.endsWith(".txt"))
        );
      });

      let autoReadNote = "";
      if (hasReadableCv) {
        try {
          const qr = await vaultApi.quickReadDocuments(activeProfile.studentId, { overwrite: false });
          setActiveProfile(qr.profile);
          setFormState({ ...EMPTY_EXTRACTED_PROFILE, ...(qr.profile.extractedJson || {}) });
          if (qr.fieldsUpdated.length > 0) {
            autoReadNote = ` Automatic CV Reader filled ${qr.fieldsUpdated.length} profile fields instantly — review them in AI Profile & Details.`;
          }
        } catch {
          // Non-blocking: upload already succeeded
        }
      }

      setBanner({
        type: "success",
        text: `Saved ${summaryParts.join(" and ")} for ${res.profile.fullName}. Files were automatically sorted into their respective tabs.${autoReadNote}`,
      });
      if (activeTab === "application_docs" && appCount === 0 && otherCount > 0) {
        setActiveTab("other_docs");
      } else if (activeTab === "other_docs" && otherCount === 0 && appCount > 0) {
        setActiveTab("application_docs");
      }
      await loadProfilesList();
    } catch (err: any) {
      setBanner({ type: "error", text: err?.message || "Document upload failed." });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDoc = async (doc: StudentVaultDocItem) => {
    if (!activeProfile) return;
    try {
      await vaultApi.deleteCounselorDocument(activeProfile.studentId, doc.id);
      setActiveProfile((prev) =>
        prev ? { ...prev, documents: prev.documents.filter((d) => d.id !== doc.id) } : prev
      );
      setConfirmDeleteDocId(null);
      setBanner({ type: "info", text: `Removed "${doc.fileName}" from vault.` });
      await loadProfilesList();
    } catch (err: any) {
      setBanner({ type: "error", text: err?.message || "Could not remove document." });
    }
  };

  const handlePreviewDoc = async (doc: StudentVaultDocItem) => {
    try {
      const { blob, contentType } = await vaultApi.fetchCounselorDocumentBlob(doc.id);
      const objectUrl = URL.createObjectURL(blob);
      setPreviewDoc({ doc, objectUrl, contentType });
    } catch (err: any) {
      setBanner({ type: "error", text: err?.message || "Could not load document preview." });
    }
  };

  const handleDownloadDoc = async (doc: StudentVaultDocItem) => {
    try {
      const { blob } = await vaultApi.fetchCounselorDocumentBlob(doc.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setBanner({ type: "error", text: err?.message || "Could not download document." });
    }
  };

  const handleQuickReadCv = async (overwrite = false) => {
    if (!activeProfile) return;
    setQuickReading(true);
    setBanner(null);
    try {
      const res = await vaultApi.quickReadDocuments(activeProfile.studentId, { overwrite });
      setActiveProfile(res.profile);
      setFormState({ ...EMPTY_EXTRACTED_PROFILE, ...(res.profile.extractedJson || {}) });
      setStatusValue(res.profile.status);
      setActiveTab("profile");
      if (res.documentsProcessed === 0) {
        setBanner({
          type: "info",
          text:
            res.skippedScannedFiles.length > 0
              ? `No digital text found (${res.skippedScannedFiles.join(", ")} appear to be scanned images). Click "Extract with Gemini AI" for image/passport OCR.`
              : "No readable PDF, DOCX, or TXT files found for Quick Read. Upload a digital CV or use Extract with Gemini AI.",
        });
      } else {
        const skippedNote =
          res.skippedScannedFiles.length > 0
            ? ` (${res.skippedScannedFiles.length} scanned/image file${res.skippedScannedFiles.length === 1 ? "" : "s"} skipped — use Gemini AI for passport/image OCR.)`
            : "";
        setBanner({
          type: "success",
          text: `Instant CV Reader parsed ${res.documentsProcessed} document${res.documentsProcessed === 1 ? "" : "s"} (${res.fieldsExtracted} fields detected, ${res.fieldsUpdated.length} fields updated). Review below and click Save & Mark Verified.${skippedNote}`,
        });
      }
      await loadProfilesList();
    } catch (err: any) {
      setBanner({
        type: "error",
        text: err?.message || "Quick CV Read failed. Try again or use Extract with Gemini AI.",
      });
    } finally {
      setQuickReading(false);
    }
  };

  const handleExtractWithGemini = async () => {
    if (!activeProfile) return;
    setExtracting(true);
    setBanner(null);
    try {
      const res = await vaultApi.extractWithGemini(activeProfile.studentId);
      setActiveProfile(res.profile);
      setFormState({ ...EMPTY_EXTRACTED_PROFILE, ...(res.profile.extractedJson || {}) });
      setStatusValue(res.profile.status);
      setActiveTab("profile");
      setBanner({
        type: "success",
        text: `Gemini extracted structured fields from ${res.documentsProcessed} document${
          res.documentsProcessed === 1 ? "" : "s"
        }. Review the fields below and click Save & Mark Verified.`,
      });
      await loadProfilesList();
    } catch (err: any) {
      setBanner({
        type: "error",
        text: err?.message || "Gemini extraction failed. Verify GEMINI_API_KEY on the server.",
      });
    } finally {
      setExtracting(false);
    }
  };

  const handleSaveProfile = async (nextStatus: "draft" | "verified") => {
    if (!activeProfile) return;
    setSaving(true);
    setBanner(null);
    try {
      const updated = await vaultApi.saveProfile(activeProfile.studentId, {
        fullName: formState.fullName || activeProfile.fullName,
        email: formState.email || activeProfile.email,
        phone: formState.phone || activeProfile.phone,
        extractedJson: formState,
        status: nextStatus,
      });
      setActiveProfile(updated);
      setStatusValue(updated.status);
      setBanner({
        type: "success",
        text:
          nextStatus === "verified"
            ? `${updated.fullName}'s profile is saved and marked Verified for Chrome Extension sync.`
            : `Draft changes saved for ${updated.fullName}.`,
      });
      await loadProfilesList();
    } catch (err: any) {
      setBanner({ type: "error", text: err?.message || "Could not save profile changes." });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNewVault = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newFullName.trim();
    if (!cleanName) return;
    setCreatingVault(true);
    const slugId =
      newStudentId.trim() ||
      `STU-${cleanName.replace(/[^a-z0-9]/gi, "").slice(0, 10).toUpperCase()}-${Date.now().toString().slice(-4)}`;
    try {
      const created = await vaultApi.createProfile({
        studentId: slugId,
        fullName: cleanName,
        email: newEmail.trim() || undefined,
        phone: newPhone.trim() || undefined,
      });
      setShowCreateModal(false);
      setNewStudentId("");
      setNewFullName("");
      setNewEmail("");
      setNewPhone("");
      onNavigate(`/admin/students/${encodeURIComponent(created.studentId)}/vault`);
    } catch (err: any) {
      setBanner({ type: "error", text: err?.message || "Could not create student vault." });
    } finally {
      setCreatingVault(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-slate-50 pt-32 sm:pt-36 pb-16 px-4">
        <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <div className="h-10 w-10 rounded-lg bg-[#1E3A8A] text-[#EAB308] flex items-center justify-center">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display font-bold text-lg text-slate-900">
                Counselor Sign In Required
              </h1>
              <p className="text-xs text-slate-500">
                Authenticate to access the Student Document Vault
              </p>
            </div>
          </div>

          {loginError && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">
              {loginError}
            </div>
          )}

          <form onSubmit={handleCounselorLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Counselor Email
              </label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="shaka.ahmadd@gmail.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter counselor password"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-2.5 px-4 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white font-semibold text-sm transition cursor-pointer disabled:opacity-60"
            >
              {loginLoading ? "Signing in..." : "Sign In to Vault"}
            </button>
          </form>

          <button
            type="button"
            onClick={() => onNavigate("/admin")}
            className="mt-4 w-full text-center text-xs font-medium text-slate-500 hover:text-[#1E3A8A] cursor-pointer"
          >
            Return to Admin Console
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pt-32 sm:pt-36 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-[1440px] mx-auto space-y-5">
        {/* Compact Top Workspace Header */}
        <div className="bg-[#1E3A8A] text-white rounded-xl border border-blue-900 px-6 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs text-blue-200">
              <button
                type="button"
                onClick={() => onNavigate("/admin")}
                className="inline-flex items-center gap-1.5 hover:text-[#EAB308] transition cursor-pointer font-medium whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Admin Dashboard
              </button>
              <span aria-hidden="true">/</span>
              <span className="text-blue-100">Student Document Vault</span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="font-display font-bold text-xl sm:text-2xl tracking-tight text-white truncate">
                {activeProfile ? activeProfile.fullName : "Student Document Vault"}
              </h1>
              {activeProfile && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-blue-200 tabular-nums">
                  <span className="font-mono text-blue-100">{activeProfile.studentId}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeProfile.email || "No email on file"}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      statusValue === "verified" ? "text-[#EAB308] font-semibold" : "text-blue-200"
                    }
                  >
                    {statusValue === "verified" ? "Verified" : "Draft"}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate("/admin/extension-settings")}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 transition cursor-pointer whitespace-nowrap"
            >
              <Puzzle className="h-3.5 w-3.5 text-[#EAB308]" />
              Extension &amp; Sync
            </button>

            <button
              type="button"
              onClick={() => handleQuickReadCv(false)}
              disabled={quickReading || !activeProfile || activeProfile.documents.length === 0}
              title="Instant lightweight CV & PDF/DOCX reader (works immediately with zero API quota)"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#1E3A8A] hover:bg-blue-50 text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {quickReading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5 text-amber-500" />
              )}
              {quickReading ? "Reading CV..." : "Auto-Read CV"}
            </button>

            <button
              type="button"
              onClick={handleExtractWithGemini}
              disabled={extracting || !activeProfile || activeProfile.documents.length === 0}
              title="Deep OCR & multi-document extraction with Gemini AI (best for scanned passports & transcripts)"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#1E3A8A] text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {extracting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {extracting ? "Extracting..." : "Gemini AI OCR"}
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {banner && (
          <div
            className={`px-4 py-3.5 rounded-xl border text-sm flex items-start justify-between gap-3 ${
              banner.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : banner.type === "error"
                ? "bg-red-50 border-red-200 text-red-900"
                : "bg-blue-50 border-blue-200 text-[#1E3A8A]"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {banner.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-current opacity-60 hover:opacity-100 cursor-pointer"
              aria-label="Dismiss message"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Two-Pane SaaS Workspace: Left Student Directory + Right Tabbed Student Workspace */}
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          {/* LEFT PANEL: All Students Directory */}
          <aside className="w-full lg:w-[300px] xl:w-[320px] shrink-0 bg-white border border-slate-200 rounded-xl overflow-hidden lg:sticky lg:top-28">
            <div className="p-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Users className="h-4 w-4 text-[#1E3A8A] shrink-0" />
                  <h2 className="font-display font-bold text-sm text-slate-900 truncate">
                    All Students
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    ({profilesList.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  New
                </button>
              </div>

              {/* Search Input */}
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Search student name or ID..."
                  aria-label="Search students"
                  className="w-full pl-8 pr-8 py-2 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20 focus:border-[#1E3A8A]"
                />
                {studentSearch && (
                  <button
                    type="button"
                    onClick={() => setStudentSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Segmented Filter */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "verified", label: "Verified" },
                    { id: "draft", label: "Draft" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStudentFilter(item.id)}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition cursor-pointer whitespace-nowrap ${
                      studentFilter === item.id
                        ? "bg-white text-[#1E3A8A] font-semibold shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scrollable Student List */}
            <div className="max-h-[300px] lg:max-h-[calc(100vh-300px)] overflow-y-auto divide-y divide-slate-100">
              {loadingProfiles && profilesList.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A]" />
                  <span>Loading students...</span>
                </div>
              ) : filteredStudents.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-xs font-medium text-slate-700">
                    {profilesList.length === 0
                      ? "No students in vault yet"
                      : "No students match your filter"}
                  </p>
                  {profilesList.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => setShowCreateModal(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A8A] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add First Student
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setStudentSearch("");
                        setStudentFilter("all");
                      }}
                      className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              ) : (
                filteredStudents.map((student) => {
                  const isSelected = activeProfile?.studentId === student.studentId;
                  return (
                    <button
                      key={student.id}
                      type="button"
                      onClick={() =>
                        onNavigate(`/admin/students/${encodeURIComponent(student.studentId)}/vault`)
                      }
                      className={`w-full text-left px-4 py-3 flex items-center gap-3 transition cursor-pointer ${
                        isSelected
                          ? "bg-[#1E3A8A]/[0.07]"
                          : "hover:bg-slate-50"
                      }`}
                    >
                      <div
                        className={`h-9 w-9 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                          isSelected
                            ? "bg-[#1E3A8A] text-[#EAB308]"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {getStudentInitials(student.fullName)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm truncate ${
                            isSelected
                              ? "font-bold text-[#1E3A8A]"
                              : "font-semibold text-slate-900"
                          }`}
                        >
                          {student.fullName}
                        </p>
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          <span>
                            {student.docCount} {student.docCount === 1 ? "file" : "files"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              student.status === "verified"
                                ? "text-emerald-700 font-medium"
                                : "text-slate-500"
                            }
                          >
                            {student.status === "verified" ? "Verified" : "Draft"}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Counselor Chrome Extension Download & Portal Sync Footer */}
            <div className="p-3.5 border-t border-slate-200 bg-slate-50 space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="h-7 w-7 rounded-md bg-[#1E3A8A] text-[#EAB308] flex items-center justify-center shrink-0">
                  <Puzzle className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">AutoFill Chrome Extension</p>
                  <p className="text-[11px] text-slate-500 truncate">Download &amp; sync with portal</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <a
                  href="/downloads/unihelp-autofill-extension.zip"
                  download="unihelp-autofill-extension.zip"
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EAB308] hover:bg-amber-400 text-[#1E3A8A] text-[11px] font-bold transition"
                >
                  <Download className="h-3 w-3" />
                  <span>Download .zip</span>
                </a>
                <button
                  type="button"
                  onClick={() => onNavigate("/admin/extension-settings")}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-[11px] font-semibold transition cursor-pointer"
                >
                  <KeyRound className="h-3 w-3 text-[#EAB308]" />
                  <span>Sync Token</span>
                </button>
              </div>
            </div>
          </aside>

          {/* RIGHT MAIN WORKSPACE */}
          <section className="flex-1 min-w-0 w-full">
            {loading ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500 flex flex-col items-center gap-3">
                <Loader2 className="h-6 w-6 animate-spin text-[#1E3A8A]" />
                <span className="text-sm">Loading student vault...</span>
              </div>
            ) : !activeProfile ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
                <FolderOpen className="h-10 w-10 text-slate-400 mx-auto" />
                <div>
                  <h2 className="font-display font-bold text-lg text-slate-900">
                    Select or Create a Student Vault
                  </h2>
                  <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                    Choose a student from the left panel or add a new student to organize their application files, important personal documents, and verified profile details.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-sm font-semibold transition cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Create Student Vault
                </button>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                {/* Workspace Tab Bar */}
                <div className="border-b border-slate-200 px-4 sm:px-6 pt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50/60">
                  <div className="flex items-center gap-1 overflow-x-auto" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "application_docs"}
                      onClick={() => handleTabSwitch("application_docs")}
                      className={`inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
                        activeTab === "application_docs"
                          ? "border-[#1E3A8A] text-[#1E3A8A]"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <FolderOpen className="h-4 w-4" />
                      <span>Application Documents</span>
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        ({applicationDocs.length})
                      </span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "other_docs"}
                      onClick={() => handleTabSwitch("other_docs")}
                      className={`inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
                        activeTab === "other_docs"
                          ? "border-[#1E3A8A] text-[#1E3A8A]"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <FolderArchive className="h-4 w-4" />
                      <span>Other Important Docs</span>
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        ({otherImportantDocs.length})
                      </span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "profile"}
                      onClick={() => handleTabSwitch("profile")}
                      className={`inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
                        activeTab === "profile"
                          ? "border-[#1E3A8A] text-[#1E3A8A]"
                          : "border-transparent text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <UserCheck className="h-4 w-4" />
                      <span>AI Profile & Details</span>
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        ({completedProfileFields.filled}/{completedProfileFields.total})
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate("/my-documents")}
                    className="hidden xl:inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#1E3A8A] pb-2 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Student Upload Portal
                  </button>
                </div>

                {/* TAB 1 & TAB 2: DOCUMENT MANAGEMENT VIEWS */}
                {activeTab === "application_docs" || activeTab === "other_docs" ? (
                  <div className="p-5 sm:p-6 space-y-6">
                    {/* Contextual Explanation & Application Readiness Strip */}
                    <div className="space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <h2 className="font-display font-bold text-base text-slate-900">
                            {activeTab === "application_docs"
                              ? "University Application Documents"
                              : "Other Important & Supporting Documents"}
                          </h2>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {activeTab === "application_docs"
                              ? "Core files used for university portal applications, Gemini AI profile extraction, and Chrome Extension auto-attach."
                              : "Personal archive for bank statements, blocked accounts, APS certificates, offer letters, visa copies, affidavits, and sponsor records."}
                          </p>
                        </div>
                      </div>

                      {activeTab === "application_docs" && (
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                          {APPLICATION_DOC_TYPES.map((code) => {
                            const hasDoc = presentApplicationTypes.has(code);
                            const label = VAULT_DOC_TYPE_META[code].label;
                            return (
                              <div
                                key={code}
                                className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                                  hasDoc
                                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900 font-medium"
                                    : "bg-slate-50 border-slate-200 text-slate-500"
                                }`}
                              >
                                {hasDoc ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                ) : (
                                  <Minus className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                )}
                                <span className="truncate">{label}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Drag & Drop Upload Zone */}
                    <div className="space-y-4">
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDragOver(true);
                        }}
                        onDragLeave={() => setIsDragOver(false)}
                        onDrop={handleDrop}
                        onClick={() => fileInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-xl px-6 py-6 text-center cursor-pointer transition ${
                          isDragOver
                            ? "border-[#1E3A8A] bg-blue-50/70"
                            : "border-slate-300 hover:border-[#1E3A8A] bg-slate-50/60"
                        }`}
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files && e.target.files.length > 0) {
                              addFilesToQueue(e.target.files);
                              e.target.value = "";
                            }
                          }}
                        />
                        <Upload className="h-6 w-6 text-[#1E3A8A] mx-auto mb-2" />
                        <p className="text-sm font-semibold text-slate-800">
                          {activeTab === "application_docs"
                            ? "Drop Passport, Matric (SSC), Inter (HSSC), Transcripts, Degree, IELTS, CV, SOP, or LOR"
                            : "Drop Bank Statements, Blocked Account, APS, CNIC, Visa, or Other Important Docs"}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Files auto-sort into Application Documents or Other Important Docs (PDF, JPG, PNG, DOC, DOCX — max 15 MB each)
                        </p>
                      </div>

                      {/* Staged Upload Queue */}
                      {queuedFiles.length > 0 && (
                        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
                          <div className="flex items-center justify-between text-xs text-slate-700">
                            <span className="font-semibold tabular-nums">
                              Ready to save ({queuedFiles.length}{" "}
                              {queuedFiles.length === 1 ? "file" : "files"})
                            </span>
                            <button
                              type="button"
                              onClick={() => setQueuedFiles([])}
                              className="text-slate-500 hover:text-red-600 font-medium cursor-pointer"
                            >
                              Clear list
                            </button>
                          </div>

                          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                            {queuedFiles.map((item) => {
                              const goesToApp = isApplicationDocType(item.docType);
                              return (
                                <div
                                  key={item.id}
                                  className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-2.5 rounded-lg bg-white border border-slate-200"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <FileText className="h-4 w-4 text-[#1E3A8A] shrink-0" />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-semibold text-slate-900 truncate">
                                        {item.file.name}
                                      </p>
                                      <p className="text-[11px] text-slate-500 tabular-nums">
                                        {(item.file.size / 1024).toFixed(0)} KB ·{" "}
                                        <span
                                          className={
                                            goesToApp
                                              ? "text-[#1E3A8A] font-medium"
                                              : "text-amber-700 font-medium"
                                          }
                                        >
                                          Auto-folder: {goesToApp ? "Application Docs" : "Other Important Docs"}
                                        </span>
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <select
                                      aria-label={`Category for ${item.file.name}`}
                                      value={item.docType}
                                      onChange={(e) =>
                                        setQueuedFiles((prev) =>
                                          prev.map((q) =>
                                            q.id === item.id
                                              ? { ...q, docType: e.target.value as VaultDocType }
                                              : q
                                          )
                                        )
                                      }
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20 focus:border-[#1E3A8A]"
                                    >
                                      <optgroup label="Application Documents">
                                        {APPLICATION_DOC_TYPES.map((dt) => (
                                          <option key={dt} value={dt}>
                                            {VAULT_DOC_TYPE_META[dt].label}
                                          </option>
                                        ))}
                                      </optgroup>
                                      <optgroup label="Other Important Docs">
                                        {OTHER_IMPORTANT_DOC_TYPES.map((dt) => (
                                          <option key={dt} value={dt}>
                                            {VAULT_DOC_TYPE_META[dt].label}
                                          </option>
                                        ))}
                                      </optgroup>
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setQueuedFiles((prev) => prev.filter((q) => q.id !== item.id))
                                      }
                                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                                      aria-label="Remove file from queue"
                                    >
                                      <X className="h-4 w-4" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={handleUploadQueued}
                              disabled={uploading}
                              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-bold transition cursor-pointer disabled:opacity-60"
                            >
                              {uploading ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Upload className="h-4 w-4" />
                              )}
                              {uploading
                                ? "Uploading..."
                                : `Save ${queuedFiles.length} ${
                                    queuedFiles.length === 1 ? "Document" : "Documents"
                                  }`}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Stored Documents Table / List */}
                    <div className="border-t border-slate-200 pt-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <h3 className="text-sm font-bold text-slate-900 tabular-nums">
                          {activeTab === "application_docs"
                            ? `Saved Application Files (${applicationDocs.length})`
                            : `Saved Other Important Files (${otherImportantDocs.length})`}
                        </h3>

                        {(activeTab === "other_docs" ? otherImportantDocs.length : applicationDocs.length) > 0 && (
                          <div className="relative w-full sm:w-64">
                            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={docSearch}
                              onChange={(e) => setDocSearch(e.target.value)}
                              placeholder="Filter files..."
                              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20 focus:border-[#1E3A8A]"
                            />
                          </div>
                        )}
                      </div>

                      {visibleDocs.length === 0 ? (
                        <div className="border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500 bg-slate-50/50">
                          {docSearch ? (
                            <span>No documents match &ldquo;{docSearch}&rdquo;.</span>
                          ) : activeTab === "application_docs" ? (
                            <span>
                              No application documents saved yet. Upload Passport, Transcripts, IELTS, CV, or SOP above—or let the student upload at{" "}
                              <button
                                type="button"
                                onClick={() => onNavigate("/my-documents")}
                                className="text-[#1E3A8A] font-semibold underline cursor-pointer"
                              >
                                /my-documents
                              </button>
                              .
                            </span>
                          ) : (
                            <span>
                              No other important documents saved yet. Use the upload area above to store bank statements, blocked accounts, APS certificates, visa files, or sponsor documents for {activeProfile.fullName}.
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                          {visibleDocs.map((doc) => {
                            const metaLabel =
                              VAULT_DOC_TYPE_META[doc.docType as VaultDocType]?.label || doc.docType;
                            const isConfirming = confirmDeleteDocId === doc.id;
                            return (
                              <div
                                key={doc.id}
                                className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/80 transition"
                              >
                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                  <FileText className="h-4 w-4 text-[#1E3A8A] mt-0.5 shrink-0" />
                                  <div className="min-w-0 flex-1">
                                    <p className="text-sm font-semibold text-slate-900 truncate">
                                      {doc.fileName}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5 tabular-nums">
                                      <span className="font-medium text-[#1E3A8A]">
                                        {metaLabel}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span>
                                        Added by {doc.uploadedBy === "student" ? "Student" : "Counselor"}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span>{new Date(doc.uploadedAt).toLocaleDateString()}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handlePreviewDoc(doc)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition cursor-pointer"
                                  >
                                    <Eye className="h-3.5 w-3.5 text-[#1E3A8A]" />
                                    Preview
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadDoc(doc)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition cursor-pointer"
                                  >
                                    <Download className="h-3.5 w-3.5 text-[#1E3A8A]" />
                                    Download
                                  </button>
                                  {isConfirming ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteDoc(doc)}
                                        className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteDocId(null)}
                                        className="px-2 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteDocId(doc.id)}
                                      title="Delete document"
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* TAB 3: FULL-WIDTH STRUCTURED EUROPASS & ADMISSIONS PROFILE VERIFICATION */
                  <div>
                    <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-slate-50/40">
                      <div>
                        <h2 className="font-display font-bold text-base text-slate-900">
                          Comprehensive Europass &amp; Admissions Profile
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          {completedProfileFields.filled} of {completedProfileFields.total} fields filled · Includes Education, Research, Publications, Awards, Certifications, Skills &amp; Referees
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleQuickReadCv(true)}
                          disabled={quickReading || !activeProfile || activeProfile.documents.length === 0}
                          title="Re-read uploaded CV/PDF/DOCX files and refresh fields instantly"
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {quickReading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Zap className="h-3.5 w-3.5 text-amber-600" />
                          )}
                          Re-Read CV
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveProfile("draft")}
                          disabled={saving}
                          className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          Save Draft
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveProfile("verified")}
                          disabled={saving}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-bold transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          {saving ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#EAB308]" />
                          )}
                          Save &amp; Mark Verified
                        </button>
                      </div>
                    </div>

                    <div className="p-5 sm:p-6 space-y-5">
                      {PROFILE_FIELD_GROUPS.map((group) => {
                        const groupFilled = group.fields.filter(
                          (f) => String(formState[f.key] || "").trim().length > 0
                        ).length;
                        const isCollapsed = Boolean(collapsedGroups[group.id]);

                        return (
                          <div
                            key={group.id}
                            className="border border-slate-200 rounded-xl overflow-hidden bg-white"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedGroups((prev) => ({
                                  ...prev,
                                  [group.id]: !prev[group.id],
                                }))
                              }
                              className="w-full px-4 sm:px-5 py-3.5 bg-slate-50/70 hover:bg-slate-100/70 flex items-center justify-between gap-3 text-left transition cursor-pointer"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2.5 flex-wrap">
                                  <h3 className="text-sm font-bold text-[#1E3A8A]">{group.title}</h3>
                                  <span
                                    className={`text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md ${
                                      groupFilled > 0
                                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold"
                                        : "bg-slate-100 text-slate-500 border border-slate-200"
                                    }`}
                                  >
                                    {groupFilled}/{group.fields.length} filled
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">{group.subtitle}</p>
                              </div>
                              {isCollapsed ? (
                                <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                              ) : (
                                <ChevronUp className="h-4 w-4 text-slate-500 shrink-0" />
                              )}
                            </button>

                            {!isCollapsed && (
                              <div className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-t border-slate-100">
                                {group.fields.map((field) => (
                                  <div
                                    key={field.key}
                                    className={
                                      field.fullWidth ? "sm:col-span-2 lg:col-span-3" : undefined
                                    }
                                  >
                                    <label
                                      htmlFor={`vault-field-${field.key}`}
                                      className="block text-xs font-semibold text-slate-700 mb-1"
                                    >
                                      {field.label}
                                    </label>
                                    {field.multiline ? (
                                      <textarea
                                        id={`vault-field-${field.key}`}
                                        rows={field.rows || 3}
                                        value={formState[field.key] || ""}
                                        onChange={(e) =>
                                          setFormState((prev) => ({
                                            ...prev,
                                            [field.key]: e.target.value,
                                          }))
                                        }
                                        placeholder={field.placeholder}
                                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
                                      />
                                    ) : (
                                      <input
                                        id={`vault-field-${field.key}`}
                                        type="text"
                                        value={formState[field.key] || ""}
                                        onChange={(e) =>
                                          setFormState((prev) => ({
                                            ...prev,
                                            [field.key]: e.target.value,
                                          }))
                                        }
                                        placeholder={field.placeholder}
                                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/25 focus:border-[#1E3A8A]"
                                      />
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <p className="text-xs text-slate-500 tabular-nums">
                          Last updated: {new Date(activeProfile.updatedAt).toLocaleString()}
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveProfile("draft")}
                            disabled={saving}
                            className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer disabled:opacity-60"
                          >
                            Save Draft
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveProfile("verified")}
                            disabled={saving}
                            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-sm font-bold transition cursor-pointer disabled:opacity-60"
                          >
                            <CheckCircle2 className="h-4 w-4 text-[#EAB308]" />
                            Save &amp; Mark Verified
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Create New Student Vault Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display font-bold text-lg text-slate-900">
                Create Student Vault
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateNewVault} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Student Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder="Ayesha Siddiqui"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Student ID (optional — auto-generated if blank)
                </label>
                <input
                  type="text"
                  value={newStudentId}
                  onChange={(e) => setNewStudentId(e.target.value)}
                  placeholder="STU-2026-1042"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="student@email.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="+92 300 0000000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingVault}
                  className="px-4 py-2 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {creatingVault ? "Creating..." : "Create & Open Vault"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Document Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-[60] bg-slate-950/75 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {previewDoc.doc.fileName}
                </p>
                <p className="text-xs text-slate-500">
                  {VAULT_DOC_TYPE_META[previewDoc.doc.docType as VaultDocType]?.label ||
                    previewDoc.doc.docType}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadDoc(previewDoc.doc)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(previewDoc.objectUrl);
                    setPreviewDoc(null);
                  }}
                  className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                  aria-label="Close preview"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 overflow-auto flex items-center justify-center p-4">
              {previewDoc.contentType.startsWith("image/") ? (
                <img
                  src={previewDoc.objectUrl}
                  alt={previewDoc.doc.fileName}
                  className="max-w-full max-h-full object-contain rounded shadow"
                />
              ) : previewDoc.contentType === "application/pdf" ? (
                <iframe
                  src={previewDoc.objectUrl}
                  title={previewDoc.doc.fileName}
                  className="w-full h-full bg-white rounded border border-slate-200"
                />
              ) : (
                <div className="text-center space-y-3">
                  <FileText className="h-12 w-12 text-slate-400 mx-auto" />
                  <p className="text-sm text-slate-600">
                    Inline preview is not available for this file format ({previewDoc.contentType}).
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDownloadDoc(previewDoc.doc)}
                    className="px-4 py-2 rounded-lg bg-[#1E3A8A] text-white text-xs font-bold cursor-pointer"
                  >
                    Download File
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
