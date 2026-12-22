import React, { useState, useEffect, useRef, useCallback } from "react";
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
  UserPlus,
  X,
  Lock,
} from "lucide-react";
import {
  vaultApi,
  VAULT_DOC_TYPES,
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

interface QueuedUploadFile {
  id: string;
  file: File;
  docType: VaultDocType;
}

function guessDocTypeFromName(fileName: string): VaultDocType {
  const lower = fileName.toLowerCase();
  if (lower.includes("passport")) return "PASSPORT";
  if (lower.includes("transcript") || lower.includes("marksheet") || lower.includes("dmc"))
    return "TRANSCRIPT";
  if (lower.includes("degree") || lower.includes("diploma") || lower.includes("certificate"))
    return "DEGREE";
  if (lower.includes("ielts") || lower.includes("toefl") || lower.includes("pte") || lower.includes("duolingo"))
    return "IELTS";
  if (lower.includes("cv") || lower.includes("resume")) return "CV";
  if (lower.includes("sop") || lower.includes("statement") || lower.includes("motivation"))
    return "SOP";
  if (lower.includes("lor") || lower.includes("recommend") || lower.includes("reference"))
    return "LOR";
  if (lower.includes("experience") || lower.includes("employment")) return "EXPERIENCE_LETTER";
  if (lower.includes("bank") || lower.includes("blocked") || lower.includes("sponsor"))
    return "BANK_STATEMENT";
  return "OTHER";
}

interface FieldConfig {
  key: keyof ExtractedStudentProfile;
  label: string;
  placeholder?: string;
  multiline?: boolean;
  fullWidth?: boolean;
}

const PROFILE_FIELD_GROUPS: Array<{ title: string; fields: FieldConfig[] }> = [
  {
    title: "Identity & Passport",
    fields: [
      { key: "fullName", label: "Full Name", placeholder: "Muhammad Ali Khan" },
      { key: "surname", label: "Surname / Family Name", placeholder: "Khan" },
      { key: "givenNames", label: "Given Names", placeholder: "Muhammad Ali" },
      { key: "dob", label: "Date of Birth", placeholder: "YYYY-MM-DD" },
      { key: "gender", label: "Gender", placeholder: "Male / Female" },
      { key: "nationality", label: "Nationality", placeholder: "Pakistani" },
      { key: "passportNumber", label: "Passport Number", placeholder: "AB1234567" },
      { key: "passportExpiry", label: "Passport Expiry", placeholder: "YYYY-MM-DD" },
      { key: "fatherName", label: "Father's Name", placeholder: "Full legal name" },
      { key: "motherName", label: "Mother's Name", placeholder: "Full legal name" },
    ],
  },
  {
    title: "Contact & Residential Address",
    fields: [
      { key: "email", label: "Email Address", placeholder: "student@example.com" },
      { key: "phone", label: "Phone Number", placeholder: "+92 300 1234567" },
      { key: "address", label: "Street Address", placeholder: "House #, Street, Sector", fullWidth: true },
      { key: "city", label: "City", placeholder: "Lahore" },
      { key: "postalCode", label: "Postal Code", placeholder: "54000" },
      { key: "country", label: "Country", placeholder: "Pakistan" },
    ],
  },
  {
    title: "Academic History & Language Scores",
    fields: [
      { key: "highSchool", label: "High School / A-Level / FSc", placeholder: "Institution & Year", fullWidth: true },
      { key: "bachelorDegree", label: "Bachelor's Degree", placeholder: "BS Computer Science" },
      { key: "bachelorUniversity", label: "Bachelor's University", placeholder: "University of the Punjab" },
      { key: "cgpa", label: "CGPA / Percentage", placeholder: "3.65 / 4.00" },
      { key: "graduationYear", label: "Graduation Year", placeholder: "2025" },
      { key: "ieltsOverall", label: "IELTS Overall Band", placeholder: "7.5" },
      { key: "ieltsBands", label: "IELTS Sub-Scores", placeholder: "L: 8.0, R: 7.5, W: 7.0, S: 7.5" },
    ],
  },
  {
    title: "Work & Research Experience",
    fields: [
      {
        key: "workExperience",
        label: "Work Experience Summary",
        placeholder: "Software Engineer at Acme Tech (2024 - Present)...",
        multiline: true,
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
  const [activeProfile, setActiveProfile] = useState<StudentVaultProfileDetail | null>(null);
  const [formState, setFormState] = useState<ExtractedStudentProfile>({ ...EMPTY_EXTRACTED_PROFILE });
  const [statusValue, setStatusValue] = useState<"draft" | "verified">("draft");

  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);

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

  // Document preview modal
  const [previewDoc, setPreviewDoc] = useState<{
    doc: StudentVaultDocItem;
    objectUrl: string;
    contentType: string;
  } | null>(null);

  const loadProfilesList = useCallback(async () => {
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
    }
  }, []);

  const loadStudentVault = useCallback(
    async (targetId: string) => {
      setLoading(true);
      setBanner(null);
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
      docType: guessDocTypeFromName(file.name),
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
      setBanner({
        type: "success",
        text: `Uploaded ${res.uploaded.length} document${res.uploaded.length === 1 ? "" : "s"} to ${res.profile.fullName}'s vault.`,
      });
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

  const handleExtractWithGemini = async () => {
    if (!activeProfile) return;
    setExtracting(true);
    setBanner(null);
    try {
      const res = await vaultApi.extractWithGemini(activeProfile.studentId);
      setActiveProfile(res.profile);
      setFormState({ ...EMPTY_EXTRACTED_PROFILE, ...(res.profile.extractedJson || {}) });
      setStatusValue(res.profile.status);
      setBanner({
        type: "success",
        text: `Gemini extracted structured fields from ${res.documentsProcessed} document${res.documentsProcessed === 1 ? "" : "s"}. Review each field below and click Save & Mark Verified.`,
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
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Top Royal Blue Vault Header Card (positioned cleanly below the fixed site header) */}
        <div className="bg-[#1E3A8A] text-white rounded-xl border border-blue-900 shadow-sm p-6">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-3 text-xs text-blue-200">
                <button
                  type="button"
                  onClick={() => onNavigate("/admin")}
                  className="inline-flex items-center gap-1.5 hover:text-[#EAB308] transition cursor-pointer font-medium"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Admin Dashboard
                </button>
                <span aria-hidden="true">/</span>
                <span>Student Document Vault</span>
              </div>
              <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-white">
                {activeProfile ? activeProfile.fullName : "Student Document Vault"}
              </h1>
              {activeProfile && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-blue-100 tabular-nums">
                  <span className="font-mono">{activeProfile.studentId}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeProfile.email || "No email on file"}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeProfile.documents.length} document
                    {activeProfile.documents.length === 1 ? "" : "s"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      statusValue === "verified" ? "text-[#EAB308] font-semibold" : "text-blue-200"
                    }
                  >
                    {statusValue === "verified" ? "Verified for Extension Sync" : "Draft"}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Student Switcher */}
              {profilesList.length > 0 && (
                <select
                  aria-label="Switch student vault"
                  value={activeProfile?.studentId || ""}
                  onChange={(e) => {
                    if (e.target.value) {
                      onNavigate(`/admin/students/${encodeURIComponent(e.target.value)}/vault`);
                    }
                  }}
                  className="px-3 py-2 rounded-lg bg-blue-950/70 border border-blue-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#EAB308] max-w-[220px]"
                >
                  {profilesList.map((p) => (
                    <option key={p.id} value={p.studentId} className="bg-slate-900 text-white">
                      {p.fullName} ({p.docCount} docs)
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 transition cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                New Student Vault
              </button>

              <button
                type="button"
                onClick={() => onNavigate("/admin/extension-settings")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold border border-white/15 transition cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5 text-[#EAB308]" />
                Extension Access
              </button>

              <button
                type="button"
                onClick={handleExtractWithGemini}
                disabled={extracting || !activeProfile || activeProfile.documents.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#1E3A8A] text-xs font-bold transition shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {extracting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {extracting ? "Extracting with Gemini..." : "Extract AI Profile with Gemini"}
              </button>
            </div>
          </div>
        </div>

        {/* Main Content Container */}
        <div className="space-y-6">
        {banner && (
          <div
            className={`p-4 rounded-xl border text-sm flex items-start justify-between gap-3 ${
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

        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500 flex flex-col items-center gap-3">
            <Loader2 className="h-6 w-6 animate-spin text-[#1E3A8A]" />
            <span className="text-sm">Loading student document vault...</span>
          </div>
        ) : !activeProfile ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
            <FolderOpen className="h-10 w-10 text-slate-400 mx-auto" />
            <div>
              <h2 className="font-display font-bold text-lg text-slate-900">
                No Student Vault Selected
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Create a student vault or open one from Student Inquiries to upload and verify documents.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-sm font-semibold transition cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Create First Student Vault
            </button>
          </div>
        ) : (
          /* Side-by-Side Verification Layout */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN (5 cols): Drag & Drop Uploader + Unified Document Table */}
            <div className="lg:col-span-5 space-y-6">
              {/* Drag & Drop Upload Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display font-bold text-base text-slate-900">
                      Upload Student Documents
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Tag each file by document type. Shared with student uploads from /my-documents.
                    </p>
                  </div>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition ${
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
                  <Upload className="h-7 w-7 text-[#1E3A8A] mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-800">
                    Drop passport, transcripts, IELTS, CV, or SOP here
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Or click to select multiple files (PDF, JPG, PNG, DOC, DOCX — max 15 MB each)
                  </p>
                </div>

                {/* Staged Upload Queue with DocType Selector */}
                {queuedFiles.length > 0 && (
                  <div className="space-y-3 pt-2 border-t border-slate-100">
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span className="font-semibold">
                        Ready to upload ({queuedFiles.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setQueuedFiles([])}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        Clear queue
                      </button>
                    </div>
                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {queuedFiles.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200"
                        >
                          <FileText className="h-4 w-4 text-[#1E3A8A] shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-slate-800 truncate">
                              {item.file.name}
                            </p>
                            <p className="text-[11px] text-slate-400 tabular-nums">
                              {(item.file.size / 1024).toFixed(0)} KB
                            </p>
                          </div>
                          <select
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
                            className="px-2 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#1E3A8A]"
                          >
                            {VAULT_DOC_TYPES.map((dt) => (
                              <option key={dt} value={dt}>
                                {dt}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setQueuedFiles((prev) => prev.filter((q) => q.id !== item.id))
                            }
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            aria-label="Remove from queue"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleUploadQueued}
                      disabled={uploading}
                      className="w-full py-2.5 px-4 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-bold transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                    >
                      {uploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                      {uploading ? "Uploading to Vault..." : `Upload ${queuedFiles.length} Tagged File${queuedFiles.length === 1 ? "" : "s"}`}
                    </button>
                  </div>
                )}
              </div>

              {/* Stored Vault Documents List */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h2 className="font-display font-bold text-base text-slate-900">
                      Stored Vault Documents
                    </h2>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {activeProfile.documents.length} file
                      {activeProfile.documents.length === 1 ? "" : "s"} available to Gemini & Chrome Extension
                    </p>
                  </div>
                </div>

                {activeProfile.documents.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No documents uploaded yet. Upload files above or invite the student to upload at{" "}
                    <button
                      type="button"
                      onClick={() => onNavigate("/my-documents")}
                      className="text-[#1E3A8A] font-semibold underline cursor-pointer"
                    >
                      /my-documents
                    </button>
                    .
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {activeProfile.documents.map((doc) => (
                      <div
                        key={doc.id}
                        className="px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {doc.fileName}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5 tabular-nums">
                            <span className="font-mono font-semibold text-[#1E3A8A]">
                              {doc.docType}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Uploaded by {doc.uploadedBy === "student" ? "Student" : "Counselor"}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{new Date(doc.uploadedAt).toLocaleDateString()}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePreviewDoc(doc)}
                            title="Preview document"
                            className="p-2 rounded-lg text-slate-500 hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadDoc(doc)}
                            title="Download document"
                            className="p-2 rounded-lg text-slate-500 hover:text-[#1E3A8A] hover:bg-blue-50 transition cursor-pointer"
                          >
                            <Download className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDoc(doc)}
                            title="Delete document"
                            className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN (7 cols): Side-by-Side Structured Profile Verification Form */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="font-display font-bold text-base text-slate-900">
                    Structured Admissions Profile Verification
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Review Gemini-extracted fields before marking Verified for one-click portal autofill.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSaveProfile("draft")}
                    disabled={saving}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer disabled:opacity-60"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveProfile("verified")}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-bold transition cursor-pointer disabled:opacity-60"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#EAB308]" />
                    )}
                    Save & Mark Verified
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-8">
                {PROFILE_FIELD_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#1E3A8A] border-b border-slate-100 pb-2">
                      {group.title}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {group.fields.map((field) => (
                        <div
                          key={field.key}
                          className={field.fullWidth ? "sm:col-span-2" : undefined}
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
                              rows={3}
                              value={formState[field.key] || ""}
                              onChange={(e) =>
                                setFormState((prev) => ({ ...prev, [field.key]: e.target.value }))
                              }
                              placeholder={field.placeholder}
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30 focus:border-[#1E3A8A]"
                            />
                          ) : (
                            <input
                              id={`vault-field-${field.key}`}
                              type="text"
                              value={formState[field.key] || ""}
                              onChange={(e) =>
                                setFormState((prev) => ({ ...prev, [field.key]: e.target.value }))
                              }
                              placeholder={field.placeholder}
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30 focus:border-[#1E3A8A]"
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                {/* Bottom Action Footer */}
                <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <p className="text-xs text-slate-500 tabular-nums">
                    Last updated: {new Date(activeProfile.updatedAt).toLocaleString()}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleSaveProfile("verified")}
                    disabled={saving}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-sm font-bold transition cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4 text-[#EAB308]" />
                    Save & Mark Verified
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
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
                  className="px-4 py-2 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-bold cursor-pointer"
                >
                  Create & Open Vault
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
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  {previewDoc.doc.fileName}
                </p>
                <p className="text-xs text-slate-500">
                  {VAULT_DOC_TYPE_META[previewDoc.doc.docType as VaultDocType]?.label ||
                    previewDoc.doc.docType}
                </p>
              </div>
              <div className="flex items-center gap-2">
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
