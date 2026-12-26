import React, { useState, useMemo, useEffect } from "react";
import {
  BookOpen,
  Copy,
  FileDown,
  Plus,
  Trash2,
  Search,
  Sparkles,
  Zap,
  Loader2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Save,
  GraduationCap,
  ScanText,
  X,
  FileSearch,
} from "lucide-react";
import { ExtractedTranscriptData, TranscriptCourseEntry } from "../api/vault";
import type { OcrProgressUpdate } from "../lib/documentOcrEngine";

interface TranscriptWorkspaceCardProps {
  studentName: string;
  transcript: ExtractedTranscriptData | null;
  hasTranscriptDoc: boolean;
  quickReading: boolean;
  extractingGemini: boolean;
  savingTranscript: boolean;
  localOcrRunning?: boolean;
  localOcrProgress?: OcrProgressUpdate | null;
  defaultExpanded?: boolean;
  isModal?: boolean;
  onSaveTranscript: (next: ExtractedTranscriptData | null) => Promise<void>;
  onReadTranscript: (mode: "transcript" | "cv_and_transcript") => Promise<void>;
  onLocalOcrScan?: (mode: "transcript" | "cv_and_transcript") => Promise<void>;
  onCancelLocalOcr?: () => void;
  onGeminiTranscriptOcr: (mode: "transcript" | "cv_and_transcript") => Promise<void>;
  onNotify: (message: string, type?: "success" | "error" | "info") => void;
}

const EMPTY_TRANSCRIPT: ExtractedTranscriptData = {
  institution: "",
  degreeTitle: "",
  major: "",
  studentRegNo: "",
  studyDates: "",
  graduationDate: "",
  overallCgpa: "",
  overallPercentage: "",
  maxGrade: "4.0",
  minPassingGrade: "2.0",
  gradingSystem: "4.0 GPA Scale",
  totalCredits: "",
  mediumOfInstruction: "",
  notes: "",
  courses: [],
};

function parseNum(raw?: string): number | null {
  if (!raw) return null;
  const m = String(raw).match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function computeBavarianGrade(t?: ExtractedTranscriptData | null): string | null {
  if (!t) return null;
  const nd = parseNum(t.overallCgpa) ?? parseNum(t.overallPercentage);
  if (nd === null) return null;
  let nmax = parseNum(t.maxGrade);
  let nmin = parseNum(t.minPassingGrade);
  if (nmax === null) {
    nmax = nd > 5 ? 100 : 4.0;
  }
  if (nmin === null) {
    nmin = nmax === 100 ? 50 : 2.0;
  }
  if (nmax <= nmin || nd > nmax) return null;
  const raw = 1 + 3 * ((nmax - nd) / (nmax - nmin));
  const clamped = Math.max(1.0, Math.min(4.0, raw));
  return clamped.toFixed(2);
}

function csvEscape(val?: string): string {
  const s = String(val || "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const TranscriptWorkspaceCard: React.FC<TranscriptWorkspaceCardProps> = ({
  studentName,
  transcript,
  hasTranscriptDoc,
  quickReading,
  extractingGemini,
  savingTranscript,
  localOcrRunning = false,
  localOcrProgress = null,
  defaultExpanded = false,
  isModal = false,
  onSaveTranscript,
  onReadTranscript,
  onLocalOcrScan,
  onCancelLocalOcr,
  onGeminiTranscriptOcr,
  onNotify,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded || isModal);
  const [editMode, setEditMode] = useState(false);
  const [showRawOcr, setShowRawOcr] = useState(false);
  const [draft, setDraft] = useState<ExtractedTranscriptData>(() => ({
    ...EMPTY_TRANSCRIPT,
    ...(transcript || {}),
    courses: Array.isArray(transcript?.courses) ? transcript.courses : [],
  }));
  const [courseSearch, setCourseSearch] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setDraft({
      ...EMPTY_TRANSCRIPT,
      ...(transcript || {}),
      courses: Array.isArray(transcript?.courses) ? transcript.courses : [],
    });
    setDirty(false);
  }, [transcript]);

  useEffect(() => {
    if (defaultExpanded) setExpanded(true);
  }, [defaultExpanded]);

  const hasData = Boolean(
    transcript &&
      (transcript.institution ||
        transcript.degreeTitle ||
        transcript.overallCgpa ||
        transcript.overallPercentage ||
        transcript.totalCredits ||
        (transcript.courses && transcript.courses.length > 0))
  );

  const bavarian = useMemo(() => computeBavarianGrade(editMode ? draft : transcript), [
    editMode,
    draft,
    transcript,
  ]);

  const filteredCourses = useMemo(() => {
    const q = courseSearch.trim().toLowerCase();
    const list = draft.courses || [];
    if (!q) return list;
    return list.filter((c) =>
      `${c.semester || ""} ${c.courseCode || ""} ${c.courseTitle || ""} ${c.credits || ""} ${c.grade || ""} ${c.marks || ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [draft.courses, courseSearch]);

  const updateField = (key: keyof ExtractedTranscriptData, val: string) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
    setDirty(true);
  };

  const updateCourse = (id: string, key: keyof TranscriptCourseEntry, val: string) => {
    setDraft((prev) => ({
      ...prev,
      courses: (prev.courses || []).map((c) => (c.id === id ? { ...c, [key]: val } : c)),
    }));
    setDirty(true);
  };

  const addCourseRow = () => {
    const nextRow: TranscriptCourseEntry = {
      id: `crs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      semester: draft.courses.length > 0 ? draft.courses[draft.courses.length - 1].semester || "" : "Semester 1",
      courseCode: "",
      courseTitle: "",
      credits: "3",
      grade: "",
      marks: "",
    };
    setDraft((prev) => ({ ...prev, courses: [...(prev.courses || []), nextRow] }));
    setEditMode(true);
    setDirty(true);
  };

  const removeCourseRow = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      courses: (prev.courses || []).filter((c) => c.id !== id),
    }));
    setDirty(true);
  };

  const handleSave = async () => {
    const cleanedCourses = (draft.courses || []).filter((c) => c.courseTitle.trim().length > 0);
    await onSaveTranscript({
      ...draft,
      courses: cleanedCourses,
      extractedBy: draft.extractedBy || "manual",
    });
    setDirty(false);
    setEditMode(false);
  };

  const handleCopySummary = async () => {
    const d = editMode ? draft : transcript || draft;
    const lines = [
      `Student: ${studentName}`,
      d.institution ? `Institution: ${d.institution}` : "",
      d.degreeTitle ? `Degree: ${d.degreeTitle}${d.major ? ` (${d.major})` : ""}` : "",
      d.studentRegNo ? `Reg / Roll No.: ${d.studentRegNo}` : "",
      d.studyDates ? `Study Period: ${d.studyDates}` : "",
      d.graduationDate ? `Graduation Date: ${d.graduationDate}` : "",
      d.overallCgpa ? `Overall CGPA: ${d.overallCgpa}${d.maxGrade && !d.overallCgpa.includes("/") ? ` / ${d.maxGrade}` : ""}` : "",
      d.overallPercentage ? `Overall Percentage: ${d.overallPercentage}` : "",
      bavarian ? `German Grade (Bavarian Formula): ${bavarian}` : "",
      d.gradingSystem ? `Grading Scale: ${d.gradingSystem}${d.minPassingGrade ? ` (Pass: ${d.minPassingGrade})` : ""}` : "",
      d.totalCredits ? `Total Credits: ${d.totalCredits}` : "",
      d.mediumOfInstruction ? `Medium of Instruction: ${d.mediumOfInstruction}` : "",
      d.courses?.length ? `Courses Recorded: ${d.courses.length}` : "",
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      onNotify("Transcript academic summary copied to clipboard.", "success");
    } catch {
      onNotify("Could not access clipboard.", "error");
    }
  };

  const handleCopyCourses = async () => {
    const list = (editMode ? draft.courses : transcript?.courses) || [];
    if (list.length === 0) {
      onNotify("No courses recorded yet.", "info");
      return;
    }
    const lines = list.map((c) =>
      [c.semester, c.courseCode, c.courseTitle, c.credits ? `${c.credits} cr` : "", c.grade, c.marks]
        .filter(Boolean)
        .join(" | ")
    );
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      onNotify(`Copied ${list.length} transcript course${list.length === 1 ? "" : "s"} to clipboard.`, "success");
    } catch {
      onNotify("Could not access clipboard.", "error");
    }
  };

  const handleDownloadCsv = () => {
    const list = (editMode ? draft.courses : transcript?.courses) || [];
    if (list.length === 0) {
      onNotify("No courses available to export yet.", "info");
      return;
    }
    const header = ["Semester", "Course Code", "Course Title", "Credits / ECTS", "Grade", "Marks"];
    const rows = list.map((c) =>
      [c.semester, c.courseCode, c.courseTitle, c.credits, c.grade, c.marks].map(csvEscape).join(",")
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${studentName.replace(/[^a-zA-Z0-9]+/g, "_")}_Transcript_Courses.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`Downloaded ${list.length} courses as CSV.`, "success");
  };

  const activeData = editMode ? draft : transcript || draft;
  const courseCount = activeData.courses?.length || 0;

  return (
    <div
      className={`rounded-2xl border ${
        isModal
          ? "border-transparent bg-white"
          : "border-indigo-200/90 bg-gradient-to-br from-indigo-50/50 via-white to-white shadow-xs"
      } overflow-hidden`}
    >
      {/* Header Bar */}
      {!isModal && (
        <div className="px-4 py-3.5 border-b border-indigo-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex items-start gap-3 text-left min-w-0 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-[#1E3A8A] text-white flex items-center justify-center shrink-0 mt-0.5">
              <GraduationCap className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Saved Academic Transcript (For Application Forwarding)
                </h3>
                {hasData ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                    <CheckCircle2 className="w-3 h-3" />
                    Saved · {courseCount} {courseCount === 1 ? "course" : "courses"}
                  </span>
                ) : (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                    Not read yet
                  </span>
                )}
                {activeData.extractedBy && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800">
                    {activeData.extractedBy === "local-ocr"
                      ? "Built-in OCR Engine"
                      : activeData.extractedBy === "gemini"
                      ? "Gemini AI OCR"
                      : activeData.extractedBy === "manual"
                      ? "Counselor Edited"
                      : "Digital Read"}
                  </span>
                )}
                {bavarian && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-[#1E3A8A] tabular-nums">
                    German Grade: {bavarian}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                {hasData
                  ? `${activeData.degreeTitle || "Degree"}${activeData.institution ? ` · ${activeData.institution}` : ""}${
                      activeData.overallCgpa ? ` · CGPA ${activeData.overallCgpa}` : ""
                    }${activeData.totalCredits ? ` · ${activeData.totalCredits}` : ""}`
                  : "Reads digital PDFs, scanned image-PDFs, and photo transcripts to save courses, credits, CGPA & Bavarian grade for applications."}
              </p>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={quickReading || extractingGemini || localOcrRunning}
              onClick={() => onReadTranscript("cv_and_transcript")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 hover:border-[#1E3A8A] text-[#1E3A8A] text-xs font-semibold transition cursor-pointer disabled:opacity-50"
            >
              {quickReading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
              ) : (
                <Zap className="w-3.5 h-3.5 text-amber-500" />
              )}
              Read CV + Transcript
            </button>
            {onLocalOcrScan && (
              <button
                type="button"
                disabled={localOcrRunning || quickReading || extractingGemini || !hasTranscriptDoc}
                onClick={() => onLocalOcrScan("transcript")}
                title={
                  hasTranscriptDoc
                    ? "Run built-in OCR engine on scanned / image-converted PDF or photo transcripts (works without API key)"
                    : "Upload a Transcript, Degree, or Marksheet file first"
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
              >
                {localOcrRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ScanText className="w-3.5 h-3.5" />
                )}
                OCR Scan Image/PDF
              </button>
            )}
            <button
              type="button"
              disabled={extractingGemini || quickReading || localOcrRunning || !hasTranscriptDoc}
              onClick={() => onGeminiTranscriptOcr("transcript")}
              title={
                hasTranscriptDoc
                  ? "Use Gemini AI OCR to extract complex scanned transcript tables"
                  : "Upload a Transcript or Degree document first"
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#172554] text-xs font-bold transition cursor-pointer disabled:opacity-50"
            >
              {extractingGemini ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              AI OCR
            </button>
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 transition cursor-pointer"
              aria-label={expanded ? "Collapse transcript" : "Expand transcript"}
            >
              {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}

      {/* Live Local OCR Progress Banner */}
      {localOcrRunning && localOcrProgress && (
        <div className="px-4 py-3 bg-indigo-50 border-b border-indigo-200 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-4 h-4 text-[#1E3A8A] animate-spin shrink-0" />
              <span className="text-xs font-semibold text-[#1E3A8A] truncate">
                {localOcrProgress.detail}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-bold text-indigo-800 tabular-nums">
                {localOcrProgress.overallPercent}%
              </span>
              {onCancelLocalOcr && (
                <button
                  type="button"
                  onClick={onCancelLocalOcr}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-indigo-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  Cancel
                </button>
              )}
            </div>
          </div>
          <div className="w-full h-1.5 bg-indigo-200/80 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#1E3A8A] rounded-full transition-all duration-200"
              style={{ width: `${Math.max(4, localOcrProgress.overallPercent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Body */}
      {expanded && (
        <div className={`${isModal ? "space-y-4" : "p-4 space-y-4"}`}>
          {/* Quick-Use Forwarding Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!hasData && !dirty}
                onClick={handleCopySummary}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 text-slate-700 hover:text-[#1E3A8A] text-xs font-semibold transition cursor-pointer disabled:opacity-50"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Summary
              </button>
              <button
                type="button"
                disabled={courseCount === 0}
                onClick={handleCopyCourses}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 text-slate-700 hover:text-[#1E3A8A] text-xs font-semibold transition cursor-pointer disabled:opacity-50"
              >
                <BookOpen className="w-3.5 h-3.5" />
                Copy Courses ({courseCount})
              </button>
              <button
                type="button"
                disabled={courseCount === 0}
                onClick={handleDownloadCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 hover:text-emerald-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
              >
                <FileDown className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isModal && onLocalOcrScan && (
                <button
                  type="button"
                  disabled={localOcrRunning || quickReading || extractingGemini || !hasTranscriptDoc}
                  onClick={() => onLocalOcrScan("transcript")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1E3A8A] hover:bg-[#172554] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                >
                  {localOcrRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ScanText className="w-3.5 h-3.5" />
                  )}
                  OCR Scan Image/PDF
                </button>
              )}
              {isModal && (
                <button
                  type="button"
                  disabled={extractingGemini || quickReading || localOcrRunning || !hasTranscriptDoc}
                  onClick={() => onGeminiTranscriptOcr("transcript")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#172554] text-xs font-bold transition cursor-pointer disabled:opacity-50"
                >
                  {extractingGemini ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  AI OCR
                </button>
              )}
              {!editMode ? (
                <button
                  type="button"
                  onClick={() => setEditMode(true)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition cursor-pointer"
                >
                  {hasData ? "Edit Transcript" : "Enter Manually"}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft({
                        ...EMPTY_TRANSCRIPT,
                        ...(transcript || {}),
                        courses: Array.isArray(transcript?.courses) ? transcript.courses : [],
                      });
                      setDirty(false);
                      setEditMode(false);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingTranscript}
                    onClick={handleSave}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
                  >
                    {savingTranscript ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    Save Transcript
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Key Academic Metrics Grid */}
          {!editMode ? (
            hasData ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Institution
                  </div>
                  <div className="text-xs font-bold text-slate-900 mt-0.5 truncate" title={activeData.institution}>
                    {activeData.institution || "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Degree / Major
                  </div>
                  <div
                    className="text-xs font-bold text-slate-900 mt-0.5 truncate"
                    title={`${activeData.degreeTitle || ""} ${activeData.major || ""}`}
                  >
                    {activeData.degreeTitle || activeData.major || "—"}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    CGPA / Percentage
                  </div>
                  <div className="text-xs font-bold text-[#1E3A8A] mt-0.5 tabular-nums">
                    {activeData.overallCgpa
                      ? `${activeData.overallCgpa}${
                          activeData.maxGrade && !activeData.overallCgpa.includes("/")
                            ? ` / ${activeData.maxGrade}`
                            : ""
                        }`
                      : activeData.overallPercentage || "—"}
                    {bavarian ? (
                      <span className="ml-1.5 text-[10px] font-semibold text-emerald-700">
                        (DE {bavarian})
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Total Credits & Dates
                  </div>
                  <div className="text-xs font-bold text-slate-900 mt-0.5 tabular-nums truncate">
                    {activeData.totalCredits || "—"}
                    {activeData.graduationDate || activeData.studyDates
                      ? ` · ${activeData.graduationDate || activeData.studyDates}`
                      : ""}
                  </div>
                </div>
                {(activeData.gradingSystem ||
                  activeData.studentRegNo ||
                  activeData.mediumOfInstruction ||
                  activeData.notes) && (
                  <div className="col-span-2 sm:col-span-4 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-600">
                    {activeData.gradingSystem && (
                      <span>
                        <strong className="text-slate-800">Scale:</strong> {activeData.gradingSystem}
                        {activeData.minPassingGrade ? ` (Pass: ${activeData.minPassingGrade})` : ""}
                      </span>
                    )}
                    {activeData.studentRegNo && (
                      <span>
                        <strong className="text-slate-800">Reg No:</strong> {activeData.studentRegNo}
                      </span>
                    )}
                    {activeData.mediumOfInstruction && (
                      <span>
                        <strong className="text-slate-800">MOI:</strong> {activeData.mediumOfInstruction}
                      </span>
                    )}
                    {activeData.sourceDocuments && activeData.sourceDocuments.length > 0 && (
                      <span>
                        <strong className="text-slate-800">Source:</strong>{" "}
                        {activeData.sourceDocuments.join(", ")}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center space-y-2">
                <p className="text-xs font-semibold text-slate-700">
                  No structured transcript saved for {studentName} yet.
                </p>
                <p className="text-[11px] text-slate-500 max-w-lg mx-auto">
                  Upload the student&apos;s Academic Transcript in <strong>Application Documents</strong>, then click{" "}
                  <strong>Read CV + Transcript</strong> (or <strong>AI Read Transcript</strong> for scanned PDFs/images)
                  to extract all courses, credit hours, and grades for future application forwarding.
                </p>
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-slate-50/80 border border-slate-200 rounded-xl p-3">
              {[
                { key: "institution", label: "University / Institution", placeholder: "e.g. University of Punjab" },
                { key: "degreeTitle", label: "Degree Title", placeholder: "e.g. BS Computer Science" },
                { key: "major", label: "Major / Specialization", placeholder: "e.g. Software Engineering" },
                { key: "overallCgpa", label: "Overall CGPA", placeholder: "e.g. 3.66" },
                { key: "overallPercentage", label: "Overall Percentage", placeholder: "e.g. 84.5%" },
                { key: "totalCredits", label: "Total Credits / ECTS", placeholder: "e.g. 133 Credit Hours" },
                { key: "maxGrade", label: "Max Grade (Nmax)", placeholder: "e.g. 4.0 or 100" },
                { key: "minPassingGrade", label: "Min Pass Grade (Nmin)", placeholder: "e.g. 2.0 or 50" },
                { key: "gradingSystem", label: "Grading System", placeholder: "e.g. 4.0 GPA Scale" },
                { key: "studyDates", label: "Study Session / Dates", placeholder: "e.g. 2019–2023" },
                { key: "graduationDate", label: "Graduation / Award Date", placeholder: "e.g. 2023-08-15" },
                { key: "studentRegNo", label: "Registration / Roll No.", placeholder: "e.g. 2019-CS-045" },
                { key: "mediumOfInstruction", label: "Medium of Instruction", placeholder: "e.g. English" },
              ].map((f) => (
                <div key={f.key}>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    {f.label}
                  </label>
                  <input
                    type="text"
                    value={String((draft as any)[f.key] || "")}
                    onChange={(e) => updateField(f.key as keyof ExtractedTranscriptData, e.target.value)}
                    placeholder={f.placeholder}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:border-[#1D4ED8] outline-none"
                  />
                </div>
              ))}
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Transcript Remarks / Notes
                </label>
                <input
                  type="text"
                  value={draft.notes || ""}
                  onChange={(e) => updateField("notes", e.target.value)}
                  placeholder="Distinction, honours, thesis note, or conversion note..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:border-[#1D4ED8] outline-none"
                />
              </div>
            </div>
          )}

          {/* Course-by-Course Breakdown Table */}
          {(courseCount > 0 || editMode) && (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-xs font-bold text-slate-800">
                    Course-by-Course Breakdown ({filteredCourses.length}
                    {courseSearch ? ` of ${courseCount}` : ""})
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={courseSearch}
                      onChange={(e) => setCourseSearch(e.target.value)}
                      placeholder="Filter courses, codes, semesters..."
                      className="pl-8 pr-3 py-1 text-xs rounded-lg border border-slate-200 bg-white focus:border-[#1D4ED8] outline-none w-52"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addCourseRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-[#1E3A8A] text-xs font-semibold transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Course
                  </button>
                </div>
              </div>

              <div className="max-h-72 overflow-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-2.5 py-2">Semester</th>
                      <th className="px-2.5 py-2">Code</th>
                      <th className="px-2.5 py-2">Course / Subject Title</th>
                      <th className="px-2.5 py-2 w-20">Credits</th>
                      <th className="px-2.5 py-2 w-20">Grade</th>
                      <th className="px-2.5 py-2 w-20">Marks</th>
                      {editMode && <th className="px-2 py-2 w-9" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCourses.length === 0 ? (
                      <tr>
                        <td
                          colSpan={editMode ? 7 : 6}
                          className="px-3 py-5 text-center text-xs text-slate-400"
                        >
                          {courseCount === 0
                            ? 'No courses added yet. Click "Add Course" or run AI Read Transcript.'
                            : "No courses match your search filter."}
                        </td>
                      </tr>
                    ) : (
                      filteredCourses.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          {editMode ? (
                            <>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={c.semester || ""}
                                  onChange={(e) => updateCourse(c.id, "semester", e.target.value)}
                                  placeholder="Sem 1"
                                  className="w-full px-2 py-1 rounded border border-slate-200 text-xs outline-none focus:border-[#1D4ED8]"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={c.courseCode || ""}
                                  onChange={(e) => updateCourse(c.id, "courseCode", e.target.value)}
                                  placeholder="CS-101"
                                  className="w-full px-2 py-1 rounded border border-slate-200 text-xs font-mono outline-none focus:border-[#1D4ED8]"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={c.courseTitle}
                                  onChange={(e) => updateCourse(c.id, "courseTitle", e.target.value)}
                                  placeholder="Course Title"
                                  className="w-full px-2 py-1 rounded border border-slate-200 text-xs outline-none focus:border-[#1D4ED8]"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={c.credits || ""}
                                  onChange={(e) => updateCourse(c.id, "credits", e.target.value)}
                                  placeholder="3"
                                  className="w-full px-2 py-1 rounded border border-slate-200 text-xs tabular-nums outline-none focus:border-[#1D4ED8]"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={c.grade || ""}
                                  onChange={(e) => updateCourse(c.id, "grade", e.target.value)}
                                  placeholder="A"
                                  className="w-full px-2 py-1 rounded border border-slate-200 text-xs outline-none focus:border-[#1D4ED8]"
                                />
                              </td>
                              <td className="p-1.5">
                                <input
                                  type="text"
                                  value={c.marks || ""}
                                  onChange={(e) => updateCourse(c.id, "marks", e.target.value)}
                                  placeholder="88%"
                                  className="w-full px-2 py-1 rounded border border-slate-200 text-xs tabular-nums outline-none focus:border-[#1D4ED8]"
                                />
                              </td>
                              <td className="p-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => removeCourseRow(c.id)}
                                  className="p-1 rounded text-rose-500 hover:bg-rose-50 cursor-pointer"
                                  title="Remove course"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-2.5 py-2 text-slate-500 whitespace-nowrap">
                                {c.semester || "—"}
                              </td>
                              <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                                {c.courseCode || "—"}
                              </td>
                              <td className="px-2.5 py-2 font-medium text-slate-900">
                                {c.courseTitle}
                              </td>
                              <td className="px-2.5 py-2 text-slate-700 tabular-nums whitespace-nowrap">
                                {c.credits || "—"}
                              </td>
                              <td className="px-2.5 py-2 font-semibold text-[#1E3A8A] whitespace-nowrap">
                                {c.grade || "—"}
                              </td>
                              <td className="px-2.5 py-2 text-slate-600 tabular-nums whitespace-nowrap">
                                {c.marks || "—"}
                              </td>
                            </>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Raw Scanned OCR Text Inspector (lets counselor inspect/copy every line read from scanned PDFs/images) */}
          {activeData.rawOcrText && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowRawOcr((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#1E3A8A] cursor-pointer"
                >
                  <FileSearch className="w-3.5 h-3.5 text-indigo-600" />
                  {showRawOcr ? "Hide Raw OCR Text" : "Inspect Raw OCR Text (From Scanned Image/PDF)"}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(activeData.rawOcrText || "");
                      onNotify("Raw OCR transcript text copied to clipboard.", "success");
                    } catch {
                      onNotify("Could not copy OCR text.", "error");
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-slate-200 hover:border-[#1E3A8A] text-slate-600 hover:text-[#1E3A8A] text-[11px] font-semibold cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  Copy Raw Text
                </button>
              </div>
              {showRawOcr && (
                <pre className="px-3 pb-3 pt-1 text-[11px] leading-relaxed font-mono text-slate-700 bg-white border-t border-slate-200 max-h-60 overflow-auto whitespace-pre-wrap">
                  {activeData.rawOcrText}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
