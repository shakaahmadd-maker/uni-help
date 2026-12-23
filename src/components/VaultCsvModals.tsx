import React, { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  ApplicationLogEntry,
  ApplicationStatus,
  ExtractedStudentProfile,
  StudentVaultProfileDetail,
  StudentVaultSummary,
  vaultApi,
} from "../api/vault";
import {
  downloadSampleApplicationsCsv,
  downloadSampleStudentsCsv,
  parseApplicationsCsv,
  ParsedApplicationCsvRow,
  ParsedStudentCsvRow,
  parseStudentsCsv,
} from "../utils/csvTools";

interface BulkApplicationsCsvModalProps {
  studentId: string;
  studentName: string;
  existingLogs: ApplicationLogEntry[];
  onClose: () => void;
  onImported: (updatedProfile: StudentVaultProfileDetail, count: number) => void;
}

export const BulkApplicationsCsvModal: React.FC<BulkApplicationsCsvModalProps> = ({
  studentId,
  studentName,
  existingLogs,
  onClose,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ParsedApplicationCsvRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setParseError(null);
    setFileName(file.name);
    try {
      const text = await file.text();
      const { rows: parsed } = parseApplicationsCsv(text, existingLogs);
      if (parsed.length === 0) {
        setRows([]);
        setParseError(
          "No application rows found. Ensure your CSV has a header row (e.g., University, Program, Country, Intake, Deadline, Status) followed by at least one data row."
        );
        return;
      }
      setRows(parsed);
    } catch (err: any) {
      setParseError(err?.message || "Could not read CSV file.");
    }
  };

  const selectedCount = rows.filter((r) => r.selected && !r.error).length;
  const duplicateCount = rows.filter((r) => r.isDuplicate).length;
  const errorCount = rows.filter((r) => Boolean(r.error)).length;

  const toggleRow = (rowNumber: number) => {
    setRows((prev) =>
      prev.map((r) => (r.rowNumber === rowNumber && !r.error ? { ...r, selected: !r.selected } : r))
    );
  };

  const toggleAllValid = (checked: boolean) => {
    setRows((prev) => prev.map((r) => (r.error ? r : { ...r, selected: checked })));
  };

  const handleImport = async () => {
    const toImport = rows.filter((r) => r.selected && !r.error);
    if (toImport.length === 0) return;
    setImporting(true);
    setParseError(null);
    try {
      const updated = await vaultApi.bulkAddApplicationLogs(
        studentId,
        toImport.map((r) => ({
          university: r.university,
          program: r.program,
          country: r.country,
          intake: r.intake,
          portalType: r.portalType,
          deadline: r.deadline,
          status: r.status as ApplicationStatus,
          portalUrl: r.portalUrl,
          notes: r.notes,
        }))
      );
      onImported(updated, toImport.length);
    } catch (err: any) {
      setParseError(err?.message || "Bulk import failed. Please try again.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#1E3A8A] text-white px-6 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="h-5 w-5 text-[#EAB308]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold truncate">
                Bulk Import Applications via CSV
              </h3>
              <p className="text-xs text-blue-100 truncate">
                Add multiple university applications to {studentName}&apos;s tracker in one upload
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-blue-100 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1">
          {/* Template + Upload Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-800">
                Step 1: Prepare your spreadsheet (.csv)
              </p>
              <p className="text-[11px] text-slate-600">
                Columns auto-detected: <span className="font-mono">University, Program, Country, Intake, Portal Type, Deadline, Status, Portal URL, Notes</span>
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleApplicationsCsv}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:border-[#1E3A8A] text-slate-800 hover:text-[#1E3A8A] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Sample CSV</span>
            </button>
          </div>

          {/* Dropzone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-[#1E3A8A] bg-slate-50/70 hover:bg-blue-50/30 rounded-xl p-6 text-center transition cursor-pointer"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <Upload className="h-7 w-7 text-[#1E3A8A] mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-800">
              {fileName ? `Loaded: ${fileName}` : "Click to choose a .csv file or drag & drop here"}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Supports Excel CSV (UTF-8), Google Sheets export, and quoted commas (up to 100 rows per upload)
            </p>
          </div>

          {parseError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Preview Table */}
          {rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-full bg-blue-50 text-[#1E3A8A] font-bold">
                    {rows.length} rows parsed
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-bold">
                    {selectedCount} selected to import
                  </span>
                  {duplicateCount > 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 font-semibold">
                      {duplicateCount} duplicate{duplicateCount > 1 ? "s" : ""} (unchecked by default)
                    </span>
                  )}
                  {errorCount > 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 font-semibold">
                      {errorCount} invalid
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => toggleAllValid(true)}
                    className="text-[#1E3A8A] font-semibold hover:underline cursor-pointer"
                  >
                    Select all valid
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => toggleAllValid(false)}
                    className="text-slate-600 font-semibold hover:underline cursor-pointer"
                  >
                    Unselect all
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-100 text-slate-600 sticky top-0 z-10">
                      <tr>
                        <th className="py-2.5 px-3 w-10">Add</th>
                        <th className="py-2.5 px-3">University &amp; Program</th>
                        <th className="py-2.5 px-3">Country / Intake</th>
                        <th className="py-2.5 px-3">Portal</th>
                        <th className="py-2.5 px-3">Deadline</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Check</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {rows.map((r) => (
                        <tr
                          key={r.rowNumber}
                          className={
                            r.error
                              ? "bg-rose-50/50"
                              : r.isDuplicate
                              ? "bg-amber-50/40"
                              : r.selected
                              ? "bg-white"
                              : "bg-slate-50/60 opacity-70"
                          }
                        >
                          <td className="py-2.5 px-3">
                            <input
                              type="checkbox"
                              disabled={Boolean(r.error)}
                              checked={r.selected}
                              onChange={() => toggleRow(r.rowNumber)}
                              className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A] cursor-pointer"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">
                              {r.university || <span className="text-rose-600 italic">Missing</span>}
                            </div>
                            {r.program && <div className="text-[11px] text-slate-600">{r.program}</div>}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            <div>{r.country}</div>
                            <div className="text-[11px] text-slate-500">{r.intake}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{r.portalType}</td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                            {r.deadline || "—"}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold text-[11px]">
                              {r.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            {r.error ? (
                              <span className="text-rose-700 font-semibold">{r.error}</span>
                            ) : r.isDuplicate ? (
                              <span className="text-amber-700 font-semibold">Duplicate</span>
                            ) : (
                              <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Imported applications are saved immediately and logged to the Case Timeline.
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedCount === 0 || importing}
              onClick={handleImport}
              className="px-5 py-2 rounded-lg bg-[#1E3A8A] hover:bg-blue-900 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer"
            >
              {importing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Importing...</span>
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5 text-[#EAB308]" />
                  <span>
                    Import {selectedCount} Application{selectedCount === 1 ? "" : "s"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface BulkStudentsCsvModalProps {
  existingProfiles: StudentVaultSummary[];
  onClose: () => void;
  onImported: (count: number) => void;
}

export const BulkStudentsCsvModal: React.FC<BulkStudentsCsvModalProps> = ({
  existingProfiles,
  onClose,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ParsedStudentCsvRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setParseError(null);
    setFileName(file.name);
    try {
      const text = await file.text();
      const { rows: parsed } = parseStudentsCsv(text, existingProfiles);
      if (parsed.length === 0) {
        setRows([]);
        setParseError(
          "No student rows found. Ensure your CSV has a header row (e.g., Full Name, Email, Phone, Nationality, Target Degree, Target Country) followed by at least one student row."
        );
        return;
      }
      setRows(parsed);
    } catch (err: any) {
      setParseError(err?.message || "Could not read CSV file.");
    }
  };

  const selectedCount = rows.filter((r) => r.selected && !r.error).length;
  const duplicateCount = rows.filter((r) => r.isDuplicate).length;

  const toggleRow = (rowNumber: number) => {
    setRows((prev) =>
      prev.map((r) => (r.rowNumber === rowNumber && !r.error ? { ...r, selected: !r.selected } : r))
    );
  };

  const toggleAllValid = (checked: boolean) => {
    setRows((prev) => prev.map((r) => (r.error ? r : { ...r, selected: checked })));
  };

  const handleImport = async () => {
    const toImport = rows.filter((r) => r.selected && !r.error);
    if (toImport.length === 0) return;
    setImporting(true);
    setParseError(null);
    try {
      const payload = toImport.map((r) => {
        const extracted: Partial<ExtractedStudentProfile> = {};
        if (r.nationality) extracted.nationality = r.nationality;
        if (r.targetDegree) extracted.targetDegree = r.targetDegree;
        if (r.country) extracted.country = r.country;
        if (r.passportNumber) extracted.passportNumber = r.passportNumber;
        if (r.cgpa) extracted.cgpa = r.cgpa;
        if (r.ieltsOverall) extracted.ieltsOverall = r.ieltsOverall;
        if (r.notes) extracted.aboutMe = r.notes;
        return {
          studentId: r.studentId,
          fullName: r.fullName,
          email: r.email || undefined,
          phone: r.phone || undefined,
          extractedJson: Object.keys(extracted).length > 0 ? extracted : undefined,
        };
      });
      const res = await vaultApi.bulkCreateProfiles(payload);
      onImported(res.importedCount || toImport.length);
    } catch (err: any) {
      setParseError(err?.message || "Could not import students. Please try again.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#1E3A8A] text-white px-6 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <Users className="h-5 w-5 text-[#EAB308]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold truncate">Bulk Import Students via CSV</h3>
              <p className="text-xs text-blue-100 truncate">
                Onboard a whole batch of student workspaces in one upload
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-blue-100 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-800">
                Step 1: Prepare your students spreadsheet (.csv)
              </p>
              <p className="text-[11px] text-slate-600">
                Columns auto-detected: <span className="font-mono">Full Name, Email, Phone, Nationality, Target Degree, Target Country, Passport Number, CGPA, IELTS, Notes</span>
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleStudentsCsv}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:border-[#1E3A8A] text-slate-800 hover:text-[#1E3A8A] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Sample CSV</span>
            </button>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-[#1E3A8A] bg-slate-50/70 hover:bg-blue-50/30 rounded-xl p-6 text-center transition cursor-pointer"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <Upload className="h-7 w-7 text-[#1E3A8A] mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-800">
              {fileName ? `Loaded: ${fileName}` : "Click to select a student list (.csv) or drag & drop"}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Creates a workspace vault for each student and pre-fills contact, nationality, CGPA &amp; IELTS
            </p>
          </div>

          {parseError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-full bg-blue-50 text-[#1E3A8A] font-bold">
                    {rows.length} students parsed
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-bold">
                    {selectedCount} selected to create
                  </span>
                  {duplicateCount > 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 font-semibold">
                      {duplicateCount} already exist (unchecked)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => toggleAllValid(true)}
                    className="text-[#1E3A8A] font-semibold hover:underline cursor-pointer"
                  >
                    Select all valid
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => toggleAllValid(false)}
                    className="text-slate-600 font-semibold hover:underline cursor-pointer"
                  >
                    Unselect all
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-100 text-slate-600 sticky top-0 z-10">
                      <tr>
                        <th className="py-2.5 px-3 w-10">Add</th>
                        <th className="py-2.5 px-3">Student &amp; ID</th>
                        <th className="py-2.5 px-3">Contact</th>
                        <th className="py-2.5 px-3">Target</th>
                        <th className="py-2.5 px-3">Stats</th>
                        <th className="py-2.5 px-3">Check</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {rows.map((r) => (
                        <tr
                          key={r.rowNumber}
                          className={
                            r.error
                              ? "bg-rose-50/50"
                              : r.isDuplicate
                              ? "bg-amber-50/40"
                              : r.selected
                              ? "bg-white"
                              : "bg-slate-50/60 opacity-70"
                          }
                        >
                          <td className="py-2.5 px-3">
                            <input
                              type="checkbox"
                              disabled={Boolean(r.error)}
                              checked={r.selected}
                              onChange={() => toggleRow(r.rowNumber)}
                              className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A] cursor-pointer"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">
                              {r.fullName || <span className="text-rose-600 italic">Missing</span>}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500">{r.studentId}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            <div>{r.email || "—"}</div>
                            <div className="text-[11px] text-slate-500">{r.phone || "—"}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            <div>{r.targetDegree || "—"}</div>
                            <div className="text-[11px] text-slate-500">
                              {[r.country, r.nationality].filter(Boolean).join(" · ") || "—"}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-700">
                            {r.cgpa && <div>CGPA: {r.cgpa}</div>}
                            {r.ieltsOverall && <div>IELTS: {r.ieltsOverall}</div>}
                            {!r.cgpa && !r.ieltsOverall && "—"}
                          </td>
                          <td className="py-2.5 px-3">
                            {r.error ? (
                              <span className="text-rose-700 font-semibold">{r.error}</span>
                            ) : r.isDuplicate ? (
                              <span className="text-amber-700 font-semibold">Existing</span>
                            ) : (
                              <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5" /> New
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Up to 200 students can be imported in a single upload.
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedCount === 0 || importing}
              onClick={handleImport}
              className="px-5 py-2 rounded-lg bg-[#1E3A8A] hover:bg-blue-900 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer"
            >
              {importing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Importing...</span>
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5 text-[#EAB308]" />
                  <span>
                    Import {selectedCount} Student{selectedCount === 1 ? "" : "s"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
