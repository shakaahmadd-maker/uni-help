import React, { useState, useRef } from "react";
import {
  ArrowLeft,
  Upload,
  FileText,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  ShieldCheck,
} from "lucide-react";
import {
  vaultApi,
  VAULT_DOC_TYPES,
  VAULT_DOC_TYPE_META,
  VaultDocType,
  StudentVaultDocItem,
  fileToBase64,
  resolveFileMimeType,
} from "../api/vault";

interface MyDocumentsPageProps {
  onNavigateHome: () => void;
}

interface StagedFile {
  id: string;
  file: File;
  docType: VaultDocType;
}

export default function MyDocumentsPage({ onNavigateHome }: MyDocumentsPageProps) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [studentIdInput, setStudentIdInput] = useState("");

  const [sessionProfile, setSessionProfile] = useState<{
    id: string;
    studentId: string;
    fullName: string;
    email: string;
    status: string;
    documents: StudentVaultDocItem[];
  } | null>(null);

  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024;
  const MAX_BATCH_RAW_BYTES = 3.5 * 1024 * 1024;

  const formatFileSize = (bytes?: number) => {
    if (!bytes || bytes <= 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleOpenVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setFeedback(null);
    const normalizedEmail = email.trim().toLowerCase();
    try {
      const data = await vaultApi.studentLookup({
        fullName: fullName.trim(),
        email: normalizedEmail,
        phone: phone.trim() || undefined,
        studentId: studentIdInput.trim() || undefined,
      });
      setSessionProfile({
        ...data,
        email: data.email || normalizedEmail,
      });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Unable to access your document vault." });
    } finally {
      setLoading(false);
    }
  };

  const guessStudentDocType = (fileName: string): VaultDocType => {
    const lower = fileName.toLowerCase();
    if (lower.includes("bank") || lower.includes("blocked") || lower.includes("sponsor")) return "BANK_STATEMENT";
    if (/\bhssc\b|\binter(mediate)?\b|\bf\.?sc\b|\bics\b|\bi\.?com\b|\b12th\b|a[\s_-]*level/.test(lower)) return "INTER_HSSC";
    if (/\bmatric|\bssc\b|\b10th\b|o[\s_-]*level/.test(lower)) return "MATRIC_SSC";
    if (lower.includes("passport")) return "PASSPORT";
    if (lower.includes("transcript") || lower.includes("marksheet") || /\bdmc\b/.test(lower)) return "TRANSCRIPT";
    if (lower.includes("degree") || lower.includes("diploma")) return "DEGREE";
    if (lower.includes("ielts") || lower.includes("toefl") || lower.includes("pte") || lower.includes("duolingo")) return "IELTS";
    if (/\bcv\b/.test(lower) || lower.includes("resume")) return "CV";
    if (/\bsop\b|\blom\b/.test(lower) || lower.includes("motivation") || lower.includes("statement of purpose")) return "SOP";
    if (/\blor\b/.test(lower) || lower.includes("recommend")) return "LOR";
    if (lower.includes("experience") || lower.includes("employment")) return "EXPERIENCE_LETTER";
    return "OTHER";
  };

  const handleFilePick = (files: FileList | File[]) => {
    const items = Array.from(files).map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      docType: guessStudentDocType(file.name),
    }));
    setStagedFiles((prev) => [...prev, ...items]);
  };

  const handleUpload = async () => {
    if (!sessionProfile || stagedFiles.length === 0) return;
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
        const res = await vaultApi.uploadStudentDocuments(
          sessionProfile.studentId,
          sessionProfile.email,
          encoded
        );
        uploadedTotal += res.uploaded.length;
        const doneIds = new Set(batch.map((b) => b.id));
        setStagedFiles((prev) => prev.filter((item) => !doneIds.has(item.id)));
        setSessionProfile((prev) =>
          prev
            ? {
                ...prev,
                documents: res.documents ? res.documents : [...res.uploaded, ...prev.documents],
              }
            : prev
        );
      }

      setFeedback({
        type: "success",
        text: `${uploadedTotal} document${uploadedTotal === 1 ? "" : "s"} securely uploaded to your Uni Help Consultants admissions vault.`,
      });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Document upload failed." });
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleDelete = async (doc: StudentVaultDocItem) => {
    if (!sessionProfile || deletingDocId) return;
    setDeletingDocId(doc.id);
    setFeedback(null);
    try {
      const res = await vaultApi.deleteStudentDocument(
        sessionProfile.studentId,
        doc.id,
        sessionProfile.email
      );
      setConfirmDeleteId(null);
      setSessionProfile((prev) =>
        prev
          ? {
              ...prev,
              documents: res.documents
                ? res.documents
                : prev.documents.filter((d) => d.id !== doc.id),
            }
          : prev
      );
      setFeedback({
        type: "success",
        text: `Removed "${doc.fileName}" from your document vault.`,
      });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Could not remove file." });
    } finally {
      setDeletingDocId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pt-32 sm:pt-36 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="bg-[#1E3A8A] text-white rounded-xl border border-blue-900 shadow-sm p-6 sm:p-8">
          <button
            type="button"
            onClick={onNavigateHome}
            className="inline-flex items-center gap-1.5 text-xs text-blue-200 hover:text-[#EAB308] font-medium mb-3 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Uni Help Consultants
          </button>
          <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-white">
            My Admissions Document Vault
          </h1>
          <p className="text-sm text-blue-100 mt-1.5 max-w-2xl">
            Upload your passport, transcripts, degree certificates, IELTS report, CV, and SOP directly to your counselor&apos;s verified admissions folder.
          </p>
        </div>

        <div className="space-y-6">
        {feedback && (
          <div
            className={`p-4 rounded-xl border text-sm flex items-start justify-between gap-3 ${
              feedback.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-red-50 border-red-200 text-red-900"
            }`}
          >
            <div className="flex items-start gap-2">
              {feedback.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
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

        {!sessionProfile ? (
          <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-xs space-y-5">
            <div>
              <h2 className="font-display font-bold text-lg text-slate-900">
                Open Your Document Folder
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Enter your full name and email address to create or access your Uni Help document vault.
              </p>
            </div>

            <form onSubmit={handleOpenVault} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Legal Name *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="As shown on your passport"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@example.com"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    WhatsApp / Phone
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+92 300 0000000"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Student ID (if assigned)
                  </label>
                  <input
                    type="text"
                    value={studentIdInput}
                    onChange={(e) => setStudentIdInput(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-sm font-bold transition cursor-pointer disabled:opacity-60"
              >
                {loading ? "Opening Vault..." : "Continue to Document Upload"}
              </button>
            </form>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Upload Panel */}
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-start justify-between border-b border-slate-100 pb-4">
                <div>
                  <h2 className="font-display font-bold text-base text-slate-900">
                    {sessionProfile.fullName}
                  </h2>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    {sessionProfile.studentId} · {sessionProfile.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSessionProfile(null)}
                  className="text-xs font-semibold text-slate-500 hover:text-[#1E3A8A] cursor-pointer"
                >
                  Switch Student
                </button>
              </div>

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
                    handleFilePick(e.dataTransfer.files);
                  }
                }}
                onClick={() => inputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition ${
                  dragActive
                    ? "border-[#1E3A8A] bg-blue-50/70"
                    : "border-slate-300 hover:border-[#1E3A8A] bg-slate-50/70"
                }`}
              >
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.txt"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      handleFilePick(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />
                <Upload className="h-7 w-7 text-[#1E3A8A] mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-800">
                  Drag &amp; drop or click to select documents
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  PDF, JPG, PNG, DOC, DOCX up to 15 MB per file
                </p>
              </div>

              {stagedFiles.length > 0 && (
                <div className="space-y-2.5 pt-2">
                  {stagedFiles.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200"
                    >
                      <FileText className="h-4 w-4 text-[#1E3A8A] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <span className="text-xs font-medium text-slate-800 truncate block">
                          {s.file.name}
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {formatFileSize(s.file.size) || "0 B"}
                        </span>
                      </div>
                      <select
                        value={s.docType}
                        disabled={uploading}
                        onChange={(e) =>
                          setStagedFiles((prev) =>
                            prev.map((item) =>
                              item.id === s.id
                                ? { ...item, docType: e.target.value as VaultDocType }
                                : item
                            )
                          )
                        }
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-xs text-slate-800"
                      >
                        {VAULT_DOC_TYPES.map((dt) => (
                          <option key={dt} value={dt}>
                            {VAULT_DOC_TYPE_META[dt].label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() =>
                          setStagedFiles((prev) => prev.filter((item) => item.id !== s.id))
                        }
                        className="text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={handleUpload}
                    disabled={uploading}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#1E3A8A] text-sm font-bold transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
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

            {/* Uploaded Documents List */}
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="font-display font-bold text-base text-slate-900">
                    Your Uploaded Checklist
                  </h2>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {sessionProfile.documents.length} file
                    {sessionProfile.documents.length === 1 ? "" : "s"} on file with Uni Help Consultants
                  </p>
                </div>
                <ShieldCheck className="h-5 w-5 text-[#1E3A8A]" />
              </div>

              {sessionProfile.documents.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  You haven&apos;t uploaded any documents yet. Start with your Passport, Transcript, and IELTS score report.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {sessionProfile.documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="px-6 py-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {doc.fileName}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                          <span className="font-mono font-semibold text-[#1E3A8A]">
                            {VAULT_DOC_TYPE_META[doc.docType as VaultDocType]?.label || doc.docType}
                          </span>
                          {doc.fileSizeBytes ? ` · ${formatFileSize(doc.fileSizeBytes)}` : ""} ·{" "}
                          {doc.uploadedBy === "student" ? "Uploaded by You" : "Added by Counselor"} ·{" "}
                          {new Date(doc.uploadedAt).toLocaleDateString()}
                        </p>
                      </div>
                      {doc.uploadedBy === "student" && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {confirmDeleteId === doc.id ? (
                            <>
                              <button
                                type="button"
                                disabled={deletingDocId === doc.id}
                                onClick={() => handleDelete(doc)}
                                className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {deletingDocId === doc.id ? "Removing..." : "Delete"}
                              </button>
                              <button
                                type="button"
                                disabled={deletingDocId === doc.id}
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(doc.id)}
                              className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                              title="Remove document"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
