import { APPLICATION_STATUSES, ApplicationLogEntry, ApplicationStatus } from "../api/vault";

/**
 * RFC-4180 compliant CSV parser supporting UTF-8 BOM, quoted commas,
 * escaped quotes (""), and CRLF/LF line endings.
 */
export function parseCsvText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) rows.push(row);
  return rows;
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normHeaders = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const normAlias = normalizeHeader(alias);
    const exact = normHeaders.indexOf(normAlias);
    if (exact !== -1) return exact;
  }
  for (const alias of aliases) {
    const normAlias = normalizeHeader(alias);
    const partial = normHeaders.findIndex(
      (h) => h.includes(normAlias) || (normAlias.length >= 4 && normAlias.includes(h) && h.length >= 4)
    );
    if (partial !== -1) return partial;
  }
  return -1;
}

export function normalizeApplicationStatus(raw: string): ApplicationStatus {
  const clean = (raw || "").trim().toLowerCase();
  if (!clean) return "Forwarded";
  const exact = APPLICATION_STATUSES.find((s) => s.toLowerCase() === clean);
  if (exact) return exact;
  if (clean.includes("unconditional")) return "Unconditional Offer";
  if (clean.includes("conditional") || clean.includes("offer")) return "Conditional Offer";
  if (clean.includes("reject") || clean.includes("declin")) return "Rejected";
  if (clean.includes("visa")) return "Visa Applied";
  if (clean.includes("review") || clean.includes("assess")) return "Under Review";
  if (clean.includes("ready")) return "Ready to Forward";
  if (clean.includes("draft") || clean.includes("plan") || clean.includes("shortlist")) return "Draft";
  if (clean.includes("submit") || clean.includes("forward") || clean.includes("applied")) return "Forwarded";
  return "Forwarded";
}

export interface ParsedApplicationCsvRow {
  rowNumber: number;
  university: string;
  program: string;
  country: string;
  intake: string;
  portalType: string;
  deadline: string;
  status: ApplicationStatus;
  portalUrl: string;
  notes: string;
  isDuplicate: boolean;
  error?: string;
  selected: boolean;
}

export function parseApplicationsCsv(
  rawText: string,
  existingLogs: ApplicationLogEntry[]
): { rows: ParsedApplicationCsvRow[]; headers: string[] } {
  const matrix = parseCsvText(rawText);
  if (matrix.length < 2) {
    return { rows: [], headers: matrix[0] || [] };
  }

  const headers = matrix[0];
  const idxUni = findColumnIndex(headers, ["university", "institution", "school", "uni", "college"]);
  const idxProgram = findColumnIndex(headers, ["program", "course", "degree", "major", "subject"]);
  const idxCountry = findColumnIndex(headers, ["country", "destination", "nation"]);
  const idxIntake = findColumnIndex(headers, ["intake", "semester", "term", "session"]);
  const idxPortal = findColumnIndex(headers, ["portaltype", "portal", "platform", "channel"]);
  const idxDeadline = findColumnIndex(headers, ["deadline", "duedate", "closingdate", "applyby"]);
  const idxStatus = findColumnIndex(headers, ["status", "stage", "state"]);
  const idxUrl = findColumnIndex(headers, ["portalurl", "url", "link", "website", "applicationlink"]);
  const idxNotes = findColumnIndex(headers, ["notes", "remarks", "comment", "comments", "details"]);

  const existingKeys = new Set(
    existingLogs.map(
      (a) =>
        `${(a.university || "").trim().toLowerCase()}|${(a.program || "").trim().toLowerCase()}|${(a.intake || "").trim().toLowerCase()}`
    )
  );
  const seenInCsv = new Set<string>();

  const parsedRows: ParsedApplicationCsvRow[] = [];
  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i];
    const get = (idx: number) => (idx >= 0 && idx < r.length ? (r[idx] || "").trim() : "");
    const university = get(idxUni >= 0 ? idxUni : 0);
    const program = get(idxProgram >= 0 ? idxProgram : 1);
    const country = get(idxCountry) || "Germany";
    const intake = get(idxIntake) || "Winter 2026";
    const portalType = get(idxPortal) || "Direct University Portal";
    const deadline = get(idxDeadline);
    const status = normalizeApplicationStatus(get(idxStatus));
    const portalUrl = get(idxUrl);
    const notes = get(idxNotes);

    const key = `${university.toLowerCase()}|${program.toLowerCase()}|${intake.toLowerCase()}`;
    const isDuplicate = Boolean(university) && (existingKeys.has(key) || seenInCsv.has(key));
    if (university) seenInCsv.add(key);

    const error = !university ? "Missing University name" : undefined;

    parsedRows.push({
      rowNumber: i + 1,
      university,
      program,
      country,
      intake,
      portalType,
      deadline,
      status,
      portalUrl,
      notes,
      isDuplicate,
      error,
      selected: !error && !isDuplicate,
    });
  }

  return { rows: parsedRows, headers };
}

export function downloadSampleApplicationsCsv(): void {
  const sample = [
    "University,Program,Country,Intake,Portal Type,Deadline,Status,Portal URL,Notes",
    '"Technical University of Munich (TUM)","M.Sc. Computer Science","Germany","Winter 2026","uni-assist","2026-05-31","Ready to Forward","https://my.uni-assist.de","Requires VPD certificate"',
    '"University of Padua","M.Sc. Data Science","Italy","Fall 2026","Universitaly","2026-06-15","Draft","https://apply.unipd.it","Fee waiver eligible"',
    '"University of Helsinki","Master\'s in Agricultural Sciences","Finland","Fall 2026","Studyinfo","2026-04-30","Forwarded","https://studyinfo.fi","All core documents attached"',
  ].join("\n");
  triggerCsvDownload(sample, "unihelp_applications_template.csv");
}

export interface ParsedStudentCsvRow {
  rowNumber: number;
  studentId: string;
  fullName: string;
  email: string;
  phone: string;
  nationality: string;
  targetDegree: string;
  country: string;
  passportNumber: string;
  cgpa: string;
  ieltsOverall: string;
  notes: string;
  isDuplicate: boolean;
  error?: string;
  selected: boolean;
}

export function parseStudentsCsv(
  rawText: string,
  existingProfiles: Array<{ studentId: string; email?: string | null; fullName: string }>
): { rows: ParsedStudentCsvRow[]; headers: string[] } {
  const matrix = parseCsvText(rawText);
  if (matrix.length < 2) {
    return { rows: [], headers: matrix[0] || [] };
  }

  const headers = matrix[0];
  const idxName = findColumnIndex(headers, ["fullname", "name", "studentname", "applicant"]);
  const idxId = findColumnIndex(headers, ["studentid", "id", "code", "ref", "rollno"]);
  const idxEmail = findColumnIndex(headers, ["email", "emailaddress", "mail"]);
  const idxPhone = findColumnIndex(headers, ["phone", "mobile", "whatsapp", "contact", "phonenumber"]);
  const idxNationality = findColumnIndex(headers, ["nationality", "citizenship"]);
  const idxTargetDegree = findColumnIndex(headers, ["targetdegree", "degree", "program", "studygoal", "course"]);
  const idxCountry = findColumnIndex(headers, ["country", "targetcountry", "destination"]);
  const idxPassport = findColumnIndex(headers, ["passportnumber", "passport", "passportno"]);
  const idxCgpa = findColumnIndex(headers, ["cgpa", "gpa", "grade"]);
  const idxIelts = findColumnIndex(headers, ["ieltsoverall", "ielts", "englishscore", "englishtest"]);
  const idxNotes = findColumnIndex(headers, ["notes", "aboutme", "remarks", "bio"]);

  const existingIds = new Set(existingProfiles.map((p) => p.studentId.trim().toLowerCase()));
  const existingEmails = new Set(
    existingProfiles
      .map((p) => (p.email || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const seenEmails = new Set<string>();
  const seenIds = new Set<string>();

  const rows: ParsedStudentCsvRow[] = [];
  const baseTs = Date.now().toString().slice(-4);

  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i];
    const get = (idx: number) => (idx >= 0 && idx < r.length ? (r[idx] || "").trim() : "");
    const fullName = get(idxName >= 0 ? idxName : 0);
    const rawId = get(idxId);
    const email = get(idxEmail);
    const phone = get(idxPhone);
    const nationality = get(idxNationality);
    const targetDegree = get(idxTargetDegree);
    const country = get(idxCountry);
    const passportNumber = get(idxPassport);
    const cgpa = get(idxCgpa);
    const ieltsOverall = get(idxIelts);
    const notes = get(idxNotes);

    const slug = fullName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 10) || "STUDENT";
    const studentId = rawId || `STU-${slug}-${baseTs}${i}`;

    const isDupId = existingIds.has(studentId.toLowerCase()) || seenIds.has(studentId.toLowerCase());
    const isDupEmail = Boolean(email) && (existingEmails.has(email.toLowerCase()) || seenEmails.has(email.toLowerCase()));
    const isDuplicate = isDupId || isDupEmail;

    if (studentId) seenIds.add(studentId.toLowerCase());
    if (email) seenEmails.add(email.toLowerCase());

    const error = !fullName ? "Missing Student Full Name" : undefined;

    rows.push({
      rowNumber: i + 1,
      studentId,
      fullName,
      email,
      phone,
      nationality,
      targetDegree,
      country,
      passportNumber,
      cgpa,
      ieltsOverall,
      notes,
      isDuplicate,
      error,
      selected: !error && !isDuplicate,
    });
  }

  return { rows, headers };
}

export function downloadSampleStudentsCsv(): void {
  const sample = [
    "Full Name,Email,Phone,Nationality,Target Degree,Target Country,Passport Number,CGPA,IELTS,Notes",
    '"Ayesha Khan","ayesha.khan@example.com","+923001234567","Pakistani","M.Sc. Data Science","Germany","AB1234567","3.65/4.0","7.0","Winter 2026 applicant"',
    '"Bilal Ahmed","bilal.ahmed@example.com","+923119876543","Pakistani","M.Sc. Mechanical Engineering","Italy","CD7654321","3.40/4.0","6.5","Interested in DSU scholarship"',
  ].join("\n");
  triggerCsvDownload(sample, "unihelp_students_template.csv");
}

function triggerCsvDownload(csvContent: string, fileName: string): void {
  const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
