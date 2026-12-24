import React, { useState, useRef, useMemo, useEffect } from "react";
import {
  ArrowLeft,
  Upload,
  FileText,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  KeyRound,
  LogOut,
  RefreshCw,
  Eye,
  EyeOff,
  Download,
  Search,
  Clock,
  GraduationCap,
  FolderOpen,
  MessageSquare,
  UserCheck,
  LayoutDashboard,
  Check,
  Lock,
} from "lucide-react";
import {
  vaultApi,
  VAULT_DOC_TYPES,
  CORE_APPLICATION_DOC_TYPES,
  VAULT_DOC_TYPE_META,
  VaultDocType,
  ApplicationStatus,
  CaseTimelineTag,
  StudentVaultDocItem,
  StudentPortalDashboardData,
  fileToBase64,
  resolveFileMimeType,
  getVaultDocTypeLabel,
} from "../api/vault";

interface MyDocumentsPageProps {
  onNavigateHome: () => void;
}

type PortalTab = "overview" | "applications" | "documents" | "timeline" | "profile";

interface StagedFile {
  id: string;
  file: File;
  docType: string;
}

const VISA_JOURNEY_STEPS = [
  { label: "Offer Letter", detail: "University admission received" },
  { label: "Blocked Account", detail: "Financial proof confirmed" },
  { label: "Health Insurance", detail: "Student coverage arranged" },
  { label: "Embassy Appointment", detail: "Visa application filed" },
] as const;

const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024;
const MAX_BATCH_RAW_BYTES = 3.5 * 1024 * 1024;

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getDeadlineIndicator(
  deadline?: string,
  status?: ApplicationStatus
): { label: string; tone: "danger" | "warn" | "neutral" } | null {
  if (!deadline || !deadline.trim()) return null;
  if (status === "Rejected" || status === "Unconditional Offer" || status === "Visa Applied") {
    return null;
  }
  const parsed = new Date(deadline);
  if (Number.isNaN(parsed.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(parsed);
  target.setHours(0, 0, 0, 0);
  const diffDays = Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  if (diffDays < 0) return { label: `Overdue ${Math.abs(diffDays)}d`, tone: "danger" };
  if (diffDays === 0) return { label: "Due today", tone: "danger" };
  if (diffDays <= 14) return { label: `${diffDays}d left`, tone: "warn" };
  return { label: `${diffDays}d left`, tone: "neutral" };
}

function getStatusTextClass(status: ApplicationStatus): string {
  switch (status) {
    case "Unconditional Offer":
    case "Conditional Offer":
      return "text-emerald-700 font-semibold";
    case "Visa Applied":
      return "text-[#1E3A8A] font-semibold";
    case "Under Review":
    case "Forwarded":
      return "text-blue-700 font-semibold";
    case "Ready to Forward":
      return "text-amber-700 font-semibold";
    case "Rejected":
      return "text-red-700 font-semibold";
    default:
      return "text-slate-600 font-medium";
  }
}

function guessStudentDocType(fileName: string): VaultDocType {
  const lower = fileName.toLowerCase();
  if (lower.includes("bank") || lower.includes("blocked") || lower.includes("sponsor")) {
    return "BANK_STATEMENT";
  }
  if (/\bhssc\b|\binter(mediate)?\b|\bf\.?sc\b|\bics\b|\bi\.?com\b|\b12th\b|a[\s_-]*level/.test(lower)) {
    return "INTER_HSSC";
  }
  if (/\bmatric|\bssc\b|\b10th\b|o[\s_-]*level/.test(lower)) {
    return "MATRIC_SSC";
  }
  if (lower.includes("passport")) return "PASSPORT";
  if (lower.includes("transcript") || lower.includes("marksheet") || /\bdmc\b/.test(lower)) {
    return "TRANSCRIPT";
  }
  if (lower.includes("degree") || lower.includes("diploma")) return "DEGREE";
  if (
    lower.includes("ielts") ||
    lower.includes("toefl") ||
    lower.includes("pte") ||
    lower.includes("duolingo")
  ) {
    return "IELTS";
  }
  if (/\bcv\b/.test(lower) || lower.includes("resume")) return "CV";
  if (
    /\bsop\b|\blom\b/.test(lower) ||
    lower.includes("motivation") ||
    lower.includes("statement of purpose")
  ) {
    return "SOP";
  }
  if (/\blor\b/.test(lower) || lower.includes("recommend")) return "LOR";
  if (lower.includes("experience") || lower.includes("employment")) return "EXPERIENCE_LETTER";
  return "OTHER";
}

export default function MyDocumentsPage({ onNavigateHome }: MyDocumentsPageProps) {
  // Login state — session token is kept strictly in React memory (never localStorage/sessionStorage)
  const [identifier, setIdentifier] = useState("");
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [studentToken, setStudentToken] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<StudentPortalDashboardData | null>(null);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<PortalTab>("overview");
  const [loggingIn, setLoggingIn] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  // Applications filter state
  const [appSearch, setAppSearch] = useState("");
  const [appFilter, setAppFilter] = useState<string>("ALL");

  // Timeline filter state
  const [timelineFilter, setTimelineFilter] = useState<"ALL" | CaseTimelineTag>("ALL");

  // Documents upload, preview & delete state
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<StudentVaultDocItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState("");
  const [loadingPreview, setLoadingPreview] = useState(false);

  const dropInputRef = useRef<HTMLInputElement | null>(null);
  const slotInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleSessionExpiry = (err: any): boolean => {
    if (err?.status === 401 || err?.status === 403) {
      if (err?.code === "FORBIDDEN") return false; // Document-level 403 (e.g., counselor file)
      setStudentToken(null);
      setDashboard(null);
      setStagedFiles([]);
      setFeedback({
        type: "error",
        text: err?.message || "Your session ended. Please sign in again with your PIN.",
      });
      return true;
    }
    return false;
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setFeedback(null);
    try {
      const res = await vaultApi.studentPortalLogin({
        identifier: identifier.trim(),
        pin: pin.trim(),
      });
      setStudentToken(res.token);
      setDashboard(res.student);
      setPin("");
      setActiveTab("overview");
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Invalid Student ID/Email or access PIN.",
      });
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSignOut = () => {
    setStudentToken(null);
    setDashboard(null);
    setStagedFiles([]);
    setConfirmDeleteId(null);
    setFeedback(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewDoc(null);
  };

  const handleRefresh = async () => {
    if (!studentToken || refreshing) return;
    setRefreshing(true);
    setFeedback(null);
    try {
      const latest = await vaultApi.getStudentPortalDashboard(studentToken);
      setDashboard(latest);
    } catch (err: any) {
      if (!handleSessionExpiry(err)) {
        setFeedback({ type: "error", text: err?.message || "Could not refresh portal updates." });
      }
    } finally {
      setRefreshing(false);
    }
  };

  const stageFiles = (files: FileList | File[], forcedDocType?: string) => {
    const items = Array.from(files).map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      docType: forcedDocType || guessStudentDocType(file.name),
    }));
    setStagedFiles((prev) => [...prev, ...items]);
  };

  const handleUploadStaged = async () => {
    if (!studentToken || stagedFiles.length === 0) return;
    setUploading(true);
    setFeedback(null);
    const snapshot = [...stagedFiles];
    try {
      for (const s of snapshot) {
        if (s.file.size === 0) {
          throw new Error(`"${s.file.name}" is empty (0 bytes) and cannot be uploaded.`);
        }
        if (s.file.size > MAX_SINGLE_FILE_BYTES) {
          throw new Error(
            `"${s.file.name}" is ${(s.file.size / (1024 * 1024)).toFixed(1)} MB. Maximum allowed per file is 15 MB.`
          );
        }
      }

      const batches: StagedFile[][] = [];
      let currentBatch: StagedFile[] = [];
      let currentBytes = 0;
      for (const item of snapshot) {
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

      let uploadedTotal = 0;
      for (const batch of batches) {
        setUploadProgress(
          snapshot.length > 1
            ? `Uploading ${Math.min(uploadedTotal + batch.length, snapshot.length)} of ${snapshot.length}...`
            : `Uploading ${batch[0].file.name}...`
        );
        const encoded = await Promise.all(
          batch.map(async (s) => ({
            docType: s.docType,
            fileName: s.file.name.slice(0, 190),
            mimeType: resolveFileMimeType(s.file),
            base64Data: await fileToBase64(s.file),
          }))
        );
        const res = await vaultApi.uploadStudentPortalDocuments(studentToken, encoded);
        uploadedTotal += res.uploaded.length;
        const doneIds = new Set(batch.map((b) => b.id));
        setStagedFiles((prev) => prev.filter((item) => !doneIds.has(item.id)));
        setDashboard(res.student);
      }

      setFeedback({
        type: "success",
        text: `${uploadedTotal} document${uploadedTotal === 1 ? "" : "s"} uploaded to your admissions folder.`,
      });
    } catch (err: any) {
      if (!handleSessionExpiry(err)) {
        setFeedback({ type: "error", text: err?.message || "Document upload failed." });
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleDeleteDoc = async (doc: StudentVaultDocItem) => {
    if (!studentToken || deletingDocId) return;
    setDeletingDocId(doc.id);
    setFeedback(null);
    try {
      const res = await vaultApi.deleteStudentPortalDocument(studentToken, doc.id);
      setConfirmDeleteId(null);
      setDashboard(res.student);
      setFeedback({
        type: "success",
        text: `Removed "${doc.fileName}" from your admissions folder.`,
      });
    } catch (err: any) {
      if (!handleSessionExpiry(err)) {
        setFeedback({ type: "error", text: err?.message || "Could not remove document." });
      }
    } finally {
      setDeletingDocId(null);
    }
  };

  const handlePreviewDoc = async (doc: StudentVaultDocItem) => {
    if (!studentToken) return;
    setPreviewDoc(doc);
    setLoadingPreview(true);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    try {
      const { blob, contentType } = await vaultApi.fetchStudentPortalDocumentBlob(
        studentToken,
        doc.id
      );
      setPreviewUrl(URL.createObjectURL(blob));
      setPreviewMime(contentType || doc.mimeType);
    } catch (err: any) {
      setPreviewDoc(null);
      if (!handleSessionExpiry(err)) {
        setFeedback({ type: "error", text: err?.message || "Could not preview document." });
      }
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownloadDoc = async (doc: StudentVaultDocItem) => {
    if (!studentToken) return;
    try {
      const { blob } = await vaultApi.fetchStudentPortalDocumentBlob(studentToken, doc.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = doc.fileName || "document";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err: any) {
      if (!handleSessionExpiry(err)) {
        setFeedback({ type: "error", text: err?.message || "Download failed." });
      }
    }
  };

  // Derived metrics
  const metrics = useMemo(() => {
    const apps = dashboard?.applications || [];
    const forwarded = apps.filter(
      (a) => a.status !== "Draft" && a.status !== "Ready to Forward"
    ).length;
    const underReview = apps.filter(
      (a) => a.status === "Under Review" || a.status === "Forwarded"
    ).length;
    const offers = apps.filter(
      (a) =>
        a.status === "Conditional Offer" ||
        a.status === "Unconditional Offer" ||
        a.status === "Visa Applied"
    ).length;
    const readyCount = dashboard?.readiness?.readyCount ?? 0;
    const applicableCount = dashboard?.readiness?.applicableCount ?? 10;
    const visaDone = (dashboard?.visaMilestones || [false, false, false, false]).filter(
      Boolean
    ).length;
    return {
      totalApps: apps.length,
      forwarded,
      underReview,
      offers,
      readyCount,
      applicableCount,
      visaDone,
    };
  }, [dashboard]);

  const filteredApplications = useMemo(() => {
    const apps = dashboard?.applications || [];
    const q = appSearch.trim().toLowerCase();
    return apps.filter((a) => {
      if (appFilter === "OFFERS") {
        if (a.status !== "Conditional Offer" && a.status !== "Unconditional Offer") return false;
      } else if (appFilter === "ACTIVE") {
        if (a.status !== "Forwarded" && a.status !== "Under Review") return false;
      } else if (appFilter === "PREPARING") {
        if (a.status !== "Draft" && a.status !== "Ready to Forward") return false;
      } else if (appFilter !== "ALL" && a.status !== appFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${a.university} ${a.program} ${a.country} ${a.intake} ${a.portalType}`.toLowerCase();
      return hay.includes(q);
    });
  }, [dashboard, appSearch, appFilter]);

  const filteredTimeline = useMemo(() => {
    const items = dashboard?.timeline || [];
    if (timelineFilter === "ALL") return items;
    return items.filter((item) => item.tag === timelineFilter);
  }, [dashboard, timelineFilter]);

  const docsBySlot = useMemo(() => {
    const map: Record<string, StudentVaultDocItem[]> = {};
    for (const doc of dashboard?.documents || []) {
      const key = doc.docType || "OTHER";
      if (!map[key]) map[key] = [];
      map[key].push(doc);
    }
    return map;
  }, [dashboard]);

  // ==========================================
  // UNAUTHENTICATED VIEW: PIN SIGN-IN
  // ==========================================
  if (!dashboard || !studentToken) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 pt-28 sm:pt-32 pb-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-lg mx-auto space-y-6">
          <button
            type="button"
            onClick={onNavigateHome}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#1E3A8A] transition cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Uni Help Consultants
          </button>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-[#172554] px-6 py-6 text-white">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#FACC15]">
                Uni Help Consultants
              </p>
              <h1 className="font-display font-bold text-2xl tracking-tight text-white mt-1">
                Student Application Portal
              </h1>
              <p className="text-xs text-blue-100 mt-1.5 leading-relaxed">
                Track your forwarded university applications, check live counselor timeline updates,
                verify your admissions profile, and upload pending documents.
              </p>
            </div>

            <div className="p-6 space-y-5">
              {feedback && (
                <div
                  className={`p-3.5 rounded-lg border text-xs flex items-start justify-between gap-2.5 ${
                    feedback.type === "success"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-red-50 border-red-200 text-red-900"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {feedback.type === "success" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
                    )}
                    <span className="leading-relaxed">{feedback.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    className="opacity-60 hover:opacity-100 cursor-pointer shrink-0"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <form onSubmit={handleSignIn} className="space-y-4">
                <div>
                  <label
                    htmlFor="student-identifier"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Email Address or Student ID
                  </label>
                  <input
                    id="student-identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="student@example.com or STU-XXXX-1234"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="student-pin"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    6-Digit Access PIN
                  </label>
                  <div className="relative">
                    <input
                      id="student-pin"
                      type={showPin ? "text" : "password"}
                      inputMode="numeric"
                      required
                      maxLength={12}
                      autoComplete="one-time-code"
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder="Enter 6-digit PIN from your counselor"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-lg border border-slate-300 text-sm font-mono tracking-widest text-slate-900 placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      aria-label={showPin ? "Hide PIN" : "Show PIN"}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loggingIn || !identifier.trim() || !pin.trim()}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-sm font-semibold transition cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {loggingIn ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="h-4 w-4 text-[#FACC15]" />
                  )}
                  {loggingIn ? "Signing In..." : "Sign In to My Portal"}
                </button>
              </form>

              <div className="border-t border-slate-100 pt-4 text-xs text-slate-500 leading-relaxed flex items-start gap-2.5">
                <Lock className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                <p>
                  Your access PIN is issued directly by your Uni Help counselor to protect your
                  passport, transcripts, and university applications. Don&apos;t have a PIN yet?
                  Message your counselor on WhatsApp to receive yours.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // AUTHENTICATED VIEW: STUDENT PORTAL DASHBOARD
  // ==========================================
  const naSet = new Set(dashboard.naDocTypes || []);
  const profileData = dashboard.profile;

  const profileSections: Array<{
    title: string;
    rows: Array<{ label: string; value: string; mono?: boolean }>;
  }> = [
    {
      title: "Identity & Passport",
      rows: [
        { label: "Full Legal Name", value: profileData.fullName },
        { label: "Surname / Family Name", value: profileData.surname },
        { label: "Given Names", value: profileData.givenNames },
        { label: "Date of Birth", value: profileData.dob, mono: true },
        { label: "Place of Birth", value: profileData.placeOfBirth },
        { label: "Gender", value: profileData.gender },
        { label: "Nationality", value: profileData.nationality },
        { label: "Passport Number", value: profileData.passportNumber, mono: true },
        { label: "Passport Expiry", value: profileData.passportExpiry, mono: true },
      ],
    },
    {
      title: "Contact & Residence",
      rows: [
        { label: "Email Address", value: profileData.email, mono: true },
        { label: "Phone / WhatsApp", value: profileData.phone, mono: true },
        { label: "Street Address", value: profileData.address },
        { label: "City", value: profileData.city },
        { label: "Postal Code", value: profileData.postalCode, mono: true },
        { label: "Country", value: profileData.country },
      ],
    },
    {
      title: "Education & Target Study",
      rows: [
        { label: "Target Degree / Program", value: profileData.targetDegree },
        { label: "Bachelor's Degree", value: profileData.bachelorDegree },
        { label: "Bachelor's University", value: profileData.bachelorUniversity },
        { label: "Study Dates", value: profileData.bachelorDates, mono: true },
        { label: "CGPA / Final Grade", value: profileData.cgpa, mono: true },
        { label: "Graduation Year", value: profileData.graduationYear, mono: true },
        { label: "Master's Degree", value: profileData.mastersDegree },
        { label: "Master's University", value: profileData.mastersUniversity },
        { label: "Intermediate / HSSC", value: profileData.highSchool },
        { label: "Matric / SSC", value: profileData.matricSsc },
      ],
    },
    {
      title: "English & Standardized Tests",
      rows: [
        { label: "IELTS / Test Overall", value: profileData.ieltsOverall, mono: true },
        { label: "Sub-Bands", value: profileData.ieltsBands, mono: true },
        { label: "Other Test Scores", value: profileData.otherTestScores },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pt-24 sm:pt-28 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Top Context Bar */}
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <button
                type="button"
                onClick={onNavigateHome}
                className="inline-flex items-center gap-1 hover:text-[#1E3A8A] font-medium cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Uni Help Consultants
              </button>
              <span className="text-slate-300">/</span>
              <span className="text-slate-700 font-medium">Student Portal</span>
            </div>
            <h1 className="font-display font-bold text-xl sm:text-2xl text-slate-900 truncate">
              {dashboard.fullName}
            </h1>
            <p className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono font-semibold text-[#1E3A8A]">{dashboard.studentId}</span>
              {dashboard.email && (
                <>
                  <span>·</span>
                  <span>{dashboard.email}</span>
                </>
              )}
              <span>·</span>
              <span
                className={
                  dashboard.status === "verified"
                    ? "text-emerald-700 font-semibold"
                    : "text-amber-700 font-semibold"
                }
              >
                {dashboard.status === "verified" ? "Profile Verified" : "Profile Under Review"}
              </span>
              <span>·</span>
              <span>Updated {formatDate(dashboard.updatedAt)}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={refreshing}
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Feedback Notice */}
        {feedback && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
              feedback.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-red-50 border-red-200 text-red-900"
            }`}
          >
            <div className="flex items-start gap-2">
              {feedback.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Primary Tab Navigation + Workspace Surface */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="border-b border-slate-200 px-3 sm:px-5 overflow-x-auto">
            <nav className="flex items-center gap-1 min-w-max">
              {(
                [
                  { id: "overview", label: "Overview", icon: LayoutDashboard },
                  {
                    id: "applications",
                    label: "My Applications",
                    count: metrics.totalApps,
                    icon: GraduationCap,
                  },
                  {
                    id: "documents",
                    label: "Documents & Upload",
                    count: `${metrics.readyCount}/${metrics.applicableCount}`,
                    icon: FolderOpen,
                  },
                  {
                    id: "timeline",
                    label: "Case Timeline",
                    count: dashboard.timeline.length,
                    icon: MessageSquare,
                  },
                  { id: "profile", label: "My Profile", icon: UserCheck },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3 py-3.5 text-xs sm:text-sm inline-flex items-center gap-1.5 border-b-2 transition whitespace-nowrap cursor-pointer ${
                      active
                        ? "border-[#1E3A8A] text-[#1E3A8A] font-semibold"
                        : "border-transparent text-slate-600 hover:text-slate-900 font-medium"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{tab.label}</span>
                    {"count" in tab && (
                      <span className="text-xs text-slate-400 tabular-nums">({tab.count})</span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="p-5 sm:p-6">
            {/* ==================== TAB 1: OVERVIEW ==================== */}
            {activeTab === "overview" && (
              <div className="space-y-6">
                {/* Flat Hairline-Separated KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                  <div className="p-4">
                    <p className="text-xs font-medium text-slate-500">Applications Forwarded</p>
                    <p className="text-2xl font-display font-bold text-slate-900 mt-1 tabular-nums">
                      {metrics.forwarded}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {metrics.totalApps} total tracked
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs font-medium text-slate-500">Active / Under Review</p>
                    <p className="text-2xl font-display font-bold text-[#1E3A8A] mt-1 tabular-nums">
                      {metrics.underReview}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Awaiting university decision</p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs font-medium text-slate-500">Offers Received</p>
                    <p className="text-2xl font-display font-bold text-emerald-700 mt-1 tabular-nums">
                      {metrics.offers}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Conditional, unconditional &amp; visa
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs font-medium text-slate-500">Document Readiness</p>
                    <p className="text-2xl font-display font-bold text-slate-900 mt-1 tabular-nums">
                      {metrics.readyCount}/{metrics.applicableCount}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {dashboard.documents.length} file
                      {dashboard.documents.length === 1 ? "" : "s"} uploaded
                    </p>
                  </div>
                </div>

                {/* Next Step / Follow-Up & Missing Docs Alert */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-7 border border-slate-200 rounded-xl p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display font-bold text-sm text-slate-900">
                          Admission &amp; Visa Journey
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Live milestone progress updated by your counselor
                        </p>
                      </div>
                      <span className="text-xs font-semibold text-[#1E3A8A] tabular-nums">
                        {metrics.visaDone}/4 Completed
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {VISA_JOURNEY_STEPS.map((step, idx) => {
                        const completed = Boolean(dashboard.visaMilestones?.[idx]);
                        return (
                          <div
                            key={step.label}
                            className={`rounded-lg border px-3.5 py-3 flex items-start gap-3 ${
                              completed
                                ? "border-emerald-200 bg-emerald-50/50"
                                : "border-slate-200 bg-slate-50/50"
                            }`}
                          >
                            <span
                              className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5 text-[11px] font-bold tabular-nums ${
                                completed
                                  ? "bg-emerald-600 text-white"
                                  : "bg-white border border-slate-300 text-slate-500"
                              }`}
                            >
                              {completed ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900">{step.label}</p>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {completed ? "Completed" : step.detail}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="lg:col-span-5 border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <Clock className="h-4 w-4 text-[#1E3A8A]" />
                        <h2 className="font-display font-bold text-sm text-slate-900">
                          Next Step &amp; Action Items
                        </h2>
                      </div>

                      {dashboard.followUp &&
                      (dashboard.followUp.text || dashboard.followUp.scheduledAt) ? (
                        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3.5 space-y-1">
                          {dashboard.followUp.scheduledAt && (
                            <p className="text-[11px] font-semibold text-amber-800 tabular-nums">
                              Scheduled: {dashboard.followUp.scheduledAt}
                            </p>
                          )}
                          <p className="text-xs text-slate-800 leading-relaxed">
                            {dashboard.followUp.text || "Counselor follow-up scheduled."}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 leading-relaxed">
                          No urgent follow-up deadline is currently pending. Check your timeline and
                          document checklist below for recent activity.
                        </p>
                      )}

                      {dashboard.readiness.missingCoreTypes.length > 0 ? (
                        <div className="border-t border-slate-100 pt-3 space-y-1.5">
                          <p className="text-xs font-semibold text-amber-800 tabular-nums">
                            {dashboard.readiness.missingCoreTypes.length} pending document
                            {dashboard.readiness.missingCoreTypes.length === 1 ? "" : "s"} needed:
                          </p>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {dashboard.readiness.missingCoreTypes
                              .map((dt) => getVaultDocTypeLabel(dt, dashboard.customDocSlots))
                              .join(" · ")}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs font-semibold text-emerald-700 border-t border-slate-100 pt-3">
                          All required core application documents are on file.
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveTab("documents")}
                      className="w-full py-2 px-3.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold transition inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#FACC15]" />
                      Open Document Checklist &amp; Upload
                    </button>
                  </div>
                </div>

                {/* Recent Applications + Recent Timeline Preview */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-7 border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="font-display font-bold text-sm text-slate-900">
                        Recent Applications
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab("applications")}
                        className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                      >
                        View all ({metrics.totalApps})
                      </button>
                    </div>
                    {dashboard.applications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No university applications logged yet. Once your counselor forwards your
                        applications, each university and status will appear here.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {dashboard.applications.slice(0, 5).map((app) => (
                          <div
                            key={app.id}
                            className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">
                                {app.university}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                                {[app.program, app.country, app.intake].filter(Boolean).join(" · ") ||
                                  "University Application"}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className={`text-xs ${getStatusTextClass(app.status)}`}>
                                {app.status}
                              </p>
                              <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                                {app.deadline
                                  ? `Due ${app.deadline}`
                                  : app.forwardedDate
                                  ? `Sent ${app.forwardedDate}`
                                  : ""}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-5 border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                      <h2 className="font-display font-bold text-sm text-slate-900">
                        Latest Case Updates
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab("timeline")}
                        className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                      >
                        Full timeline
                      </button>
                    </div>
                    {dashboard.timeline.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No timeline updates yet. Document uploads, forwarded applications, and
                        counselor updates will appear here.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {dashboard.timeline.slice(0, 5).map((item) => (
                          <div key={item.id} className="px-4 py-3 space-y-1">
                            <p className="text-[11px] text-slate-400 tabular-nums">
                              <span className="font-semibold text-slate-700">
                                {item.tag === "General"
                                  ? "Counselor Update"
                                  : item.tag === "Visa"
                                  ? "Visa / APS"
                                  : item.tag}
                              </span>
                              {" · "}
                              {formatDateTime(item.createdAt)}
                            </p>
                            <p className="text-xs text-slate-800 leading-relaxed">{item.text}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 2: MY APPLICATIONS ==================== */}
            {activeTab === "applications" && (
              <div className="space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display font-bold text-base text-slate-900">
                      University Applications Forwarded
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Live read-only tracker of every university application submitted or being
                      prepared by your counselor.
                    </p>
                  </div>
                  <div className="relative w-full md:w-72">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={appSearch}
                      onChange={(e) => setAppSearch(e.target.value)}
                      placeholder="Search university, program, country..."
                      className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E3A8A]"
                    />
                  </div>
                </div>

                {/* Filter Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: "ALL", label: "All" },
                    { id: "ACTIVE", label: "Forwarded & Under Review" },
                    { id: "OFFERS", label: "Offers" },
                    { id: "Visa Applied", label: "Visa Applied" },
                    { id: "PREPARING", label: "Preparing" },
                    { id: "Rejected", label: "Unsuccessful" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setAppFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        appFilter === f.id
                          ? "bg-[#1E3A8A] text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {filteredApplications.length === 0 ? (
                  <div className="border border-slate-200 rounded-xl p-10 text-center space-y-2">
                    <GraduationCap className="h-7 w-7 text-slate-300 mx-auto" />
                    <p className="text-sm font-semibold text-slate-800">
                      {dashboard.applications.length === 0
                        ? "No applications forwarded yet"
                        : "No applications match your filter"}
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      {dashboard.applications.length === 0
                        ? "Once your core documents are verified and your counselor begins submitting applications, each university will show up here with its live status."
                        : "Try clearing the search box or switching the status filter above."}
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[680px]">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          <th className="py-2.5 px-4">University &amp; Program</th>
                          <th className="py-2.5 px-4">Country &amp; Intake</th>
                          <th className="py-2.5 px-4">Portal</th>
                          <th className="py-2.5 px-4">Forwarded</th>
                          <th className="py-2.5 px-4">Deadline</th>
                          <th className="py-2.5 px-4 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {filteredApplications.map((app) => {
                          const urgency = getDeadlineIndicator(app.deadline, app.status);
                          return (
                            <tr key={app.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4">
                                <p className="font-semibold text-slate-900">{app.university}</p>
                                {app.program && (
                                  <p className="text-[11px] text-slate-500 mt-0.5">{app.program}</p>
                                )}
                              </td>
                              <td className="py-3 px-4 text-slate-700">
                                {[app.country, app.intake].filter(Boolean).join(" · ") || "—"}
                              </td>
                              <td className="py-3 px-4 text-slate-600">{app.portalType || "—"}</td>
                              <td className="py-3 px-4 text-slate-600 tabular-nums">
                                {app.forwardedDate || "—"}
                              </td>
                              <td className="py-3 px-4 tabular-nums">
                                <span className="text-slate-700">{app.deadline || "—"}</span>
                                {urgency && (
                                  <span
                                    className={`block text-[11px] font-semibold mt-0.5 ${
                                      urgency.tone === "danger"
                                        ? "text-red-700"
                                        : urgency.tone === "warn"
                                        ? "text-amber-700"
                                        : "text-slate-400"
                                    }`}
                                  >
                                    {urgency.label}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <span className={getStatusTextClass(app.status)}>{app.status}</span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* ==================== TAB 3: DOCUMENTS & UPLOAD ==================== */}
            {activeTab === "documents" && (
              <div className="space-y-6">
                {/* 10-Slot Core Checklist */}
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display font-bold text-base text-slate-900">
                        Required Admissions Document Checklist
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Upload missing documents directly to the matching slot — they appear
                        instantly in your counselor&apos;s folder.
                      </p>
                    </div>
                    <p className="text-xs font-semibold text-[#1E3A8A] tabular-nums">
                      {metrics.readyCount} of {metrics.applicableCount} Core Ready
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {[
                      ...CORE_APPLICATION_DOC_TYPES.map((slot) => ({
                        id: slot as string,
                        label: VAULT_DOC_TYPE_META[slot].label,
                        acceptedFormats: VAULT_DOC_TYPE_META[slot].acceptedFormats,
                        isCustom: false,
                      })),
                      ...(dashboard.customDocSlots || []).map((cs) => ({
                        id: cs.id,
                        label: cs.label,
                        acceptedFormats: cs.acceptedFormats || "PDF, JPG, PNG, DOC, DOCX",
                        isCustom: true,
                      })),
                    ].map((slotItem) => {
                      const slot = slotItem.id;
                      const slotDocs = docsBySlot[slot] || [];
                      const isNa = naSet.has(slot);
                      return (
                        <div
                          key={slot}
                          className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${
                            isNa
                              ? "border-slate-200 bg-slate-50/70"
                              : slotDocs.length > 0
                              ? "border-emerald-200 bg-emerald-50/35"
                              : "border-slate-200 bg-white"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900">
                              {slotItem.label}
                              {slotItem.isCustom && (
                                <span className="ml-1.5 text-[10px] font-medium text-[#1E3A8A]">
                                  · Requested by Counselor
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                              {isNa ? (
                                "Marked not required by counselor"
                              ) : slotDocs.length > 0 ? (
                                <>
                                  <span className="text-emerald-700 font-semibold">Uploaded</span>
                                  {" · "}
                                  {slotDocs[0].fileName}
                                  {slotDocs.length > 1 ? ` (+${slotDocs.length - 1} more)` : ""}
                                </>
                              ) : (
                                <>
                                  <span className="text-amber-700 font-semibold">Missing</span>
                                  {" · "}
                                  {slotItem.acceptedFormats}
                                </>
                              )}
                            </p>
                          </div>
                          {!isNa && (
                            <div className="shrink-0">
                              <input
                                ref={(el) => {
                                  slotInputRefs.current[slot] = el;
                                }}
                                type="file"
                                multiple
                                accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
                                className="hidden"
                                onChange={(e) => {
                                  if (e.target.files?.length) {
                                    stageFiles(e.target.files, slot);
                                    e.target.value = "";
                                  }
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => slotInputRefs.current[slot]?.click()}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#1E3A8A] hover:text-[#1E3A8A] text-xs font-semibold text-slate-700 transition cursor-pointer whitespace-nowrap"
                              >
                                {slotDocs.length > 0 ? "Add File" : "Select File"}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Upload Dropzone & Staged Queue */}
                <div className="border border-slate-200 rounded-xl p-5 space-y-4">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      if (e.dataTransfer.files?.length) {
                        stageFiles(e.dataTransfer.files);
                      }
                    }}
                    onClick={() => dropInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition ${
                      dragActive
                        ? "border-[#1E3A8A] bg-blue-50/70"
                        : "border-slate-300 hover:border-[#1E3A8A] bg-slate-50/60"
                    }`}
                  >
                    <input
                      ref={dropInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          stageFiles(e.target.files);
                          e.target.value = "";
                        }
                      }}
                    />
                    <Upload className="h-6 w-6 text-[#1E3A8A] mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-800">
                      Drag &amp; drop files here or click to browse
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      PDF, JPG, PNG, DOC, DOCX · Up to 15 MB per file
                    </p>
                  </div>

                  {stagedFiles.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="text-xs font-semibold text-slate-700 tabular-nums">
                        Ready to Upload ({stagedFiles.length} file
                        {stagedFiles.length === 1 ? "" : "s"})
                      </p>
                      {stagedFiles.map((s) => (
                        <div
                          key={s.id}
                          className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <FileText className="h-4 w-4 text-[#1E3A8A] shrink-0" />
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-800 truncate">
                                {s.file.name}
                              </p>
                              <p className="text-[11px] text-slate-400 tabular-nums">
                                {formatFileSize(s.file.size) || "0 B"}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <select
                              value={s.docType}
                              disabled={uploading}
                              onChange={(e) =>
                                setStagedFiles((prev) =>
                                  prev.map((item) =>
                                    item.id === s.id
                                      ? { ...item, docType: e.target.value }
                                      : item
                                  )
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
                            >
                              {VAULT_DOC_TYPES.map((dt) => (
                                <option key={dt} value={dt}>
                                  {VAULT_DOC_TYPE_META[dt].label}
                                </option>
                              ))}
                              {(dashboard.customDocSlots || []).map((cs) => (
                                <option key={cs.id} value={cs.id}>
                                  {cs.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={uploading}
                              onClick={() =>
                                setStagedFiles((prev) => prev.filter((item) => item.id !== s.id))
                              }
                              className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-40"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={handleUploadStaged}
                        disabled={uploading}
                        className="w-full py-2.5 px-4 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#172554] text-sm font-bold transition cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-2"
                      >
                        {uploading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Upload className="h-4 w-4" />
                        )}
                        {uploading
                          ? uploadProgress || "Uploading..."
                          : `Submit ${stagedFiles.length} File${stagedFiles.length === 1 ? "" : "s"}`}
                      </button>
                    </div>
                  )}
                </div>

                {/* All Documents On File */}
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <h3 className="font-display font-bold text-sm text-slate-900">
                      Documents on File
                    </h3>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {dashboard.documents.length} file
                      {dashboard.documents.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  {dashboard.documents.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No documents uploaded yet. Select files above to submit your Passport,
                      Transcripts, Degree, and IELTS score report.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {dashboard.documents.map((doc) => (
                        <div
                          key={doc.id}
                          className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {doc.fileName}
                            </p>
                            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                              <span className="font-semibold text-[#1E3A8A]">
                                {getVaultDocTypeLabel(doc.docType, dashboard.customDocSlots)}
                              </span>
                              {doc.fileSizeBytes ? ` · ${formatFileSize(doc.fileSizeBytes)}` : ""}
                              {" · "}
                              {doc.uploadedBy === "student"
                                ? "Uploaded by You"
                                : "Added by Counselor"}
                              {" · "}
                              {formatDate(doc.uploadedAt)}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {confirmDeleteId === doc.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={deletingDocId === doc.id}
                                  onClick={() => handleDeleteDoc(doc)}
                                  className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {deletingDocId === doc.id ? "Removing..." : "Confirm Delete"}
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingDocId === doc.id}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handlePreviewDoc(doc)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadDoc(doc)}
                                  title="Download file"
                                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                                {doc.uploadedBy === "student" && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(doc.id)}
                                    title="Remove uploaded file"
                                    className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-500 hover:text-red-600 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ==================== TAB 4: CASE TIMELINE ==================== */}
            {activeTab === "timeline" && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display font-bold text-base text-slate-900">
                      Case Timeline &amp; Counselor Updates
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Chronological history of your application submissions, document uploads, visa
                      milestones, and counselor notes.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "ALL", label: "All" },
                        { id: "Application", label: "Applications" },
                        { id: "Document", label: "Documents" },
                        { id: "Visa", label: "Visa / APS" },
                        { id: "General", label: "Counselor Updates" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTimelineFilter(f.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          timelineFilter === f.id
                            ? "bg-[#1E3A8A] text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredTimeline.length === 0 ? (
                  <div className="border border-slate-200 rounded-xl p-10 text-center space-y-1.5">
                    <MessageSquare className="h-7 w-7 text-slate-300 mx-auto" />
                    <p className="text-sm font-semibold text-slate-800">No timeline entries yet</p>
                    <p className="text-xs text-slate-500">
                      Updates from your counselor and application status changes will appear here
                      automatically.
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {filteredTimeline.map((entry) => (
                      <div key={entry.id} className="px-5 py-4 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                          <span className="font-semibold text-[#1E3A8A]">
                            {entry.tag === "General"
                              ? "Counselor Update"
                              : entry.tag === "Visa"
                              ? "Visa / APS"
                              : entry.tag}
                            {" · "}
                            <span className="font-normal text-slate-500">{entry.author}</span>
                          </span>
                          <span>{formatDateTime(entry.createdAt)}</span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                          {entry.text}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ==================== TAB 5: MY PROFILE (READ-ONLY) ==================== */}
            {activeTab === "profile" && (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="font-display font-bold text-base text-slate-900">
                      My Admissions Profile on File
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Review these details carefully to make sure your legal name, passport number,
                      grades, and test scores are accurate. Message your counselor if anything needs
                      to be corrected.
                    </p>
                  </div>
                  <span
                    className={`text-xs font-semibold shrink-0 ${
                      dashboard.status === "verified" ? "text-emerald-700" : "text-amber-700"
                    }`}
                  >
                    {dashboard.status === "verified" ? "Verified by Counselor" : "Draft — Under Review"}
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {profileSections.map((section) => (
                    <div
                      key={section.title}
                      className="border border-slate-200 rounded-xl overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200">
                        <h3 className="text-xs font-bold text-slate-800">{section.title}</h3>
                      </div>
                      <dl className="divide-y divide-slate-100">
                        {section.rows.map((row) => (
                          <div
                            key={row.label}
                            className="px-4 py-2.5 flex items-baseline justify-between gap-4 text-xs"
                          >
                            <dt className="text-slate-500 shrink-0">{row.label}</dt>
                            <dd
                              className={`text-right truncate ${
                                row.value
                                  ? row.mono
                                    ? "font-mono text-slate-900 font-medium tabular-nums"
                                    : "text-slate-900 font-medium"
                                  : "text-slate-400"
                              }`}
                            >
                              {row.value || "Not provided yet"}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Document Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">{previewDoc.fileName}</p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {getVaultDocTypeLabel(previewDoc.docType, dashboard.customDocSlots)}
                  {previewDoc.fileSizeBytes ? ` · ${formatFileSize(previewDoc.fileSizeBytes)}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadDoc(previewDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (previewUrl) URL.revokeObjectURL(previewUrl);
                    setPreviewUrl(null);
                    setPreviewDoc(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-slate-100 overflow-auto flex items-center justify-center p-4 min-h-[320px]">
              {loadingPreview ? (
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A]" />
                  Loading document preview...
                </div>
              ) : previewUrl && previewMime.startsWith("image/") ? (
                <img
                  src={previewUrl}
                  alt={previewDoc.fileName}
                  className="max-w-full max-h-[70vh] object-contain rounded border border-slate-200 bg-white"
                />
              ) : previewUrl && previewMime === "application/pdf" ? (
                <iframe
                  src={previewUrl}
                  title={previewDoc.fileName}
                  className="w-full h-[70vh] rounded border border-slate-200 bg-white"
                />
              ) : (
                <div className="text-center space-y-2 text-xs text-slate-600">
                  <FileText className="h-8 w-8 text-slate-400 mx-auto" />
                  <p>Inline preview is not available for this file format.</p>
                  <button
                    type="button"
                    onClick={() => handleDownloadDoc(previewDoc)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A8A] text-white font-semibold cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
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
