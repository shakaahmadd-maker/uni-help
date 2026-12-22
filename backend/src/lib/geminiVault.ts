import { GoogleGenAI } from "@google/genai";
import {
  ExtractedStudentProfile,
  EMPTY_EXTRACTED_PROFILE,
  normalizeExtractedJson,
} from "./vaultTypes.js";

const DEFAULT_VAULT_MODEL = "gemini-3.5-flash-lite";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in your backend environment settings."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function getModelName(): string {
  const envModel = process.env.GEMINI_VAULT_MODEL?.trim();
  return envModel || DEFAULT_VAULT_MODEL;
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      const status = err?.status || err?.code;
      const isTransient = status === 429 || status === 503 || status === 500;
      if (!isTransient || attempt === maxRetries) {
        break;
      }
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

const EXTRACTED_PROFILE_SCHEMA = {
  type: "object",
  properties: {
    fullName: { type: "string", description: "Full legal name of the student." },
    surname: { type: "string", description: "Family name / last name as shown on passport or CV." },
    givenNames: { type: "string", description: "Given / first & middle names as shown on passport or CV." },
    dob: { type: "string", description: "Date of birth in YYYY-MM-DD format if available." },
    placeOfBirth: { type: "string", description: "City and country of birth (e.g. Swat, Pakistan)." },
    gender: { type: "string", description: "Gender (e.g. Male, Female, Other)." },
    nationality: { type: "string", description: "Nationality / citizenship country." },
    nationalId: { type: "string", description: "National ID card / CNIC number if listed (e.g. 15604-0427978-9)." },
    passportNumber: { type: "string", description: "Passport number exactly as printed." },
    passportExpiry: { type: "string", description: "Passport expiry date in YYYY-MM-DD format if available." },
    fatherName: { type: "string", description: "Father's full name." },
    motherName: { type: "string", description: "Mother's full name." },
    email: { type: "string", description: "Student primary email address." },
    phone: { type: "string", description: "Student phone number including country code if available." },
    address: { type: "string", description: "Street residential address." },
    city: { type: "string", description: "Residential city." },
    postalCode: { type: "string", description: "Postal / ZIP code." },
    country: { type: "string", description: "Country of residence." },
    linkedinOrPortfolio: { type: "string", description: "LinkedIn, ORCID, Google Scholar, GitHub, or portfolio URL." },
    aboutMe: { type: "string", description: "Personal summary / About Me / academic objective from CV." },
    targetDegree: { type: "string", description: "Target degree level or program (e.g. Master's in Commerce, Ph.D. in Mathematics)." },
    researchInterests: { type: "string", description: "Research focus areas or academic specialization topics." },
    mastersDegree: { type: "string", description: "Postgraduate / M.Phil. / Master's degree title if completed or in progress." },
    mastersUniversity: { type: "string", description: "University awarding the M.Phil. or Master's degree." },
    mastersCgpa: { type: "string", description: "Master's / M.Phil. CGPA, grade, or percentage." },
    mastersDates: { type: "string", description: "Master's / M.Phil. study date range." },
    additionalDegrees: { type: "string", description: "Additional degrees/diplomas such as B.Ed., postgraduate diplomas, with institution, dates, and CGPA." },
    bachelorDegree: { type: "string", description: "Bachelor's degree title / major (e.g. BS Commerce, BS Botany, BS Mathematics)." },
    bachelorUniversity: { type: "string", description: "University awarding the bachelor's degree." },
    bachelorDates: { type: "string", description: "Bachelor's study date range (e.g. 15 Aug 2019 – 3 Aug 2023)." },
    bachelorWebsite: { type: "string", description: "University official website URL if listed on CV." },
    cgpa: { type: "string", description: "Bachelor's CGPA / percentage / grade scale (e.g. 3.66/4.0)." },
    graduationYear: { type: "string", description: "Year of latest university graduation (YYYY)." },
    creditHours: { type: "string", description: "Total academic credit hours / ECTS credits completed (e.g. 133 Credits)." },
    eqfLevel: { type: "string", description: "European Qualifications Framework level (e.g. EQF level 6, EQF level 7)." },
    mainSubjects: { type: "string", description: "Key university major subjects / coursework listed on CV or transcript." },
    thesisTitle: { type: "string", description: "Bachelor's or Master's research thesis / capstone project title." },
    highSchool: { type: "string", description: "Intermediate / HSSC / FSc / A-Level qualification, school/college, dates, subjects, and final percentage/grade." },
    matricSsc: { type: "string", description: "Matric / Secondary School Certificate (SSC) / O-Level qualification, school, dates, and final percentage/grade." },
    motherTongue: { type: "string", description: "Native / mother tongue language (e.g. Pashto, Urdu)." },
    otherLanguages: { type: "string", description: "Other languages with CEFR proficiency breakdown (Listening, Reading, Speaking, Writing)." },
    ieltsOverall: { type: "string", description: "IELTS / TOEFL / PTE overall score (e.g. 7.5)." },
    ieltsBands: { type: "string", description: "Individual English test sub-scores (e.g. L: 8.0, R: 7.5, W: 7.0, S: 7.5)." },
    otherTestScores: { type: "string", description: "Other standardized test scores (GRE, GMAT, SAT, TestDaF, Goethe, Duolingo, MOI)." },
    workExperience: { type: "string", description: "Structured summary of all work / teaching / lab experience with roles, employers, dates, locations, and key responsibilities." },
    publications: { type: "string", description: "Academic publications, journal articles, preprints, and submitted manuscripts with year, title, status, authors, journal, and publisher/DOI." },
    honoursAndAwards: { type: "string", description: "Scholarships, merit awards, laptop schemes, gold medals, dean's list, and academic honours." },
    certifications: { type: "string", description: "Online/offline certifications, training courses, and diplomas with issuer and dates." },
    conferencesAndSeminars: { type: "string", description: "Conferences, workshops, camps, and seminars attended or presented at, with dates and venues." },
    volunteering: { type: "string", description: "Volunteering, community service, and extracurricular leadership activities." },
    softSkills: { type: "string", description: "Interpersonal and soft skills (e.g. Communication, Leadership, Problem Solving, Time Management)." },
    digitalSkills: { type: "string", description: "Technical, digital, lab, software, and programming skills (e.g. Python, C++, MS Office, CRM, Research Tools)." },
    recommendations: { type: "string", description: "Academic or professional referees with Name, Title/Department, Email, Phone, and brief recommendation note." },
    otherAchievements: { type: "string", description: "Any additional projects, competitions, patents, grants, or notable achievements." },
  },
  required: Object.keys(EMPTY_EXTRACTED_PROFILE),
};

export interface DocumentForExtraction {
  docType: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

export async function extractStudentProfileWithGemini(
  docs: DocumentForExtraction[],
  existingProfile?: Partial<ExtractedStudentProfile>
): Promise<ExtractedStudentProfile> {
  if (!docs || docs.length === 0) {
    throw new Error("Upload at least one student document before running Gemini AI extraction.");
  }

  const ai = getGeminiClient();
  const model = getModelName();

  const inputBlocks: any[] = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const mime = (doc.mimeType || "").toLowerCase().split(";")[0].trim();

    inputBlocks.push({
      type: "text",
      text: `Document ${i + 1}: [docType=${doc.docType}] [fileName=${doc.fileName}]`,
    });

    if (mime === "image/jpeg" || mime === "image/jpg" || mime === "image/png" || mime === "image/webp") {
      inputBlocks.push({
        type: "image",
        mime_type: mime === "image/jpg" ? "image/jpeg" : mime,
        data: doc.buffer.toString("base64"),
      });
    } else if (mime === "application/pdf") {
      inputBlocks.push({
        type: "document",
        mime_type: "application/pdf",
        data: doc.buffer.toString("base64"),
      });
    } else if (mime === "text/plain") {
      const textContent = doc.buffer.toString("utf-8").slice(0, 25000);
      inputBlocks.push({
        type: "text",
        text: textContent,
      });
    } else {
      inputBlocks.push({
        type: "text",
        text: `(Binary document "${doc.fileName}" of type ${mime} attached; rely on other readable documents if content cannot be parsed directly.)`,
      });
    }
  }

  const existingHint = existingProfile
    ? `\nExisting known fields (preserve if not contradicted by official documents, override with authoritative passport/transcript values when found):\n${JSON.stringify(existingProfile)}`
    : "";

  inputBlocks.push({
    type: "text",
    text: `Extract a comprehensive standardized student admissions profile JSON (Europass + international university admissions format) from all attached student documents (passports, CNIC/ID, Matric SSC, Inter HSSC, transcripts, degrees, IELTS/language reports, CVs, SOPs, LORs, experience letters).
Rules:
- Treat PASSPORT as authoritative for surname, givenNames, fullName, dob, placeOfBirth, gender, nationality, passportNumber, passportExpiry, fatherName/motherName if listed.
- Treat TRANSCRIPT / DEGREE / MATRIC_SSC / INTER_HSSC as authoritative for mastersDegree, mastersUniversity, mastersCgpa, additionalDegrees, bachelorDegree, bachelorUniversity, cgpa, graduationYear, creditHours, highSchool (Inter/HSSC), and matricSsc (Matric/SSC).
- Treat IELTS as authoritative for ieltsOverall, ieltsBands, and otherTestScores.
- Treat CV / EXPERIENCE_LETTER / LOR as authoritative for email, phone, address, city, postalCode, country, nationalId, aboutMe, targetDegree, researchInterests, bachelorDates, bachelorWebsite, eqfLevel, mainSubjects, thesisTitle, motherTongue, otherLanguages, workExperience, publications, honoursAndAwards, certifications, conferencesAndSeminars, volunteering, softSkills, digitalSkills, recommendations, and otherAchievements.
- Format dates as YYYY-MM-DD whenever unambiguous.
- If a field is not present in any document, return an empty string "" — never fabricate or guess values.${existingHint}`,
  });

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model,
      system_instruction:
        "You are an expert international university admissions document extraction engine for Uni Help Consultants. Return strictly valid JSON matching the schema with accurate values extracted directly from the student's uploaded documents.",
      input: inputBlocks,
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: EXTRACTED_PROFILE_SCHEMA,
      },
    })
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error("Gemini returned an empty response during document extraction.");
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Gemini returned invalid JSON during document extraction.");
  }

  return normalizeExtractedJson(parsed);
}

// ==========================================
// CHROME EXTENSION FORM MAPPING WITH GEMINI
// ==========================================
export interface FormFieldDescriptor {
  uid: string;
  label?: string;
  name?: string;
  id?: string;
  placeholder?: string;
  type?: string;
  options?: string[];
  required?: boolean;
}

export interface FileInputDescriptor {
  uid: string;
  label?: string;
  name?: string;
  id?: string;
  accept?: string;
  required?: boolean;
}

export interface MissingDocEntry {
  uid: string;
  label: string;
  suggestedDocType: string;
  reason: string;
}

export interface FormMapResult {
  fieldMappings: Array<{
    uid: string;
    value: string;
    confidence: "high" | "medium";
  }>;
  fileMappings: Array<{
    uid: string;
    docId: string;
    fileName: string;
    mimeType: string;
  }>;
  missingDocs: MissingDocEntry[];
}

const FORM_MAPPING_SCHEMA = {
  type: "object",
  properties: {
    fieldMappings: {
      type: "array",
      description: "Mapped values for text, date, email, phone, radio, and select inputs.",
      items: {
        type: "object",
        properties: {
          uid: { type: "string", description: "Exact uid of the target form field." },
          value: { type: "string", description: "Exact string value to populate into the field." },
          confidence: {
            type: "string",
            enum: ["high", "medium"],
            description: "Confidence level for this mapping.",
          },
        },
        required: ["uid", "value", "confidence"],
      },
    },
    fileMappings: {
      type: "array",
      description:
        "Strictly verified document matches for file upload inputs. Never attach an unrelated document.",
      items: {
        type: "object",
        properties: {
          uid: { type: "string", description: "Exact uid of the target file input element." },
          docId: { type: "string", description: "Exact id of the matching StudentVaultDoc." },
          fileName: { type: "string", description: "Exact fileName of the matched document." },
          mimeType: { type: "string", description: "Exact mimeType of the matched document." },
        },
        required: ["uid", "docId", "fileName", "mimeType"],
      },
    },
    missingDocs: {
      type: "array",
      description:
        "Every file upload input that lacks a genuinely matching document in the student's vault.",
      items: {
        type: "object",
        properties: {
          uid: { type: "string", description: "Exact uid of the unmapped file input element." },
          label: { type: "string", description: "Clean human-readable label of the file upload slot." },
          suggestedDocType: {
            type: "string",
            description:
              "Standard vault tag needed: PASSPORT, MATRIC_SSC, INTER_HSSC, TRANSCRIPT, DEGREE, IELTS, CV, SOP, LOR, EXPERIENCE_LETTER, BANK_STATEMENT, or OTHER.",
          },
          reason: {
            type: "string",
            description:
              "Concise explanation of why the document is missing (e.g. No Experience Letter found in student vault).",
          },
        },
        required: ["uid", "label", "suggestedDocType", "reason"],
      },
    },
  },
  required: ["fieldMappings", "fileMappings", "missingDocs"],
};

function inferSuggestedDocTypeFromLabel(input: FileInputDescriptor): string {
  const hay = `${input.label || ""} ${input.name || ""} ${input.id || ""}`.toLowerCase();
  if (/passport|travel\s*doc|identity\s*card|\bid\b/.test(hay)) return "PASSPORT";
  if (/\bhssc\b|inter(mediate)?|\bfsc\b|higher\s*secondary|high\s*school|a[\s-]*level|12th/.test(hay))
    return "INTER_HSSC";
  if (/\bssc\b|matric|o[\s-]*level|10th|secondary\s*school/.test(hay)) return "MATRIC_SSC";
  if (/transcript|grade\s*sheet|mark\s*sheet|academic\s*record/.test(hay)) return "TRANSCRIPT";
  if (/degree|diploma|bachelor|graduation\s*cert/.test(hay)) return "DEGREE";
  if (/ielts|toefl|pte|duolingo|english|language\s*prof|testdaf|goethe/.test(hay)) return "IELTS";
  if (/\bcv\b|resume|curriculum\s*vitae|lebenslauf/.test(hay)) return "CV";
  if (/sop|statement\s*of\s*purpose|motivation|lom|personal\s*statement|motivationsschreiben/.test(hay))
    return "SOP";
  if (/lor|recommendation|reference\s*letter|referee/.test(hay)) return "LOR";
  if (/experience|employment|work\s*letter|employer\s*cert|arbeitszeugnis/.test(hay))
    return "EXPERIENCE_LETTER";
  if (/bank|funding|blocked\s*account|sperrkonto|financial|sponsor/.test(hay))
    return "BANK_STATEMENT";
  return "OTHER";
}

function isClearlyIncompatibleMapping(input: FileInputDescriptor, docType: string): boolean {
  const expected = inferSuggestedDocTypeFromLabel(input);
  if (expected === "OTHER") return false;
  const normalizedDoc = String(docType || "OTHER").toUpperCase();
  if (normalizedDoc === expected) return false;
  // Allow TRANSCRIPT <-> DEGREE or MATRIC_SSC <-> INTER_HSSC only when the slot asks broadly
  const hay = `${input.label || ""} ${input.name || ""} ${input.id || ""}`.toLowerCase();
  if (
    (expected === "TRANSCRIPT" && normalizedDoc === "DEGREE" && /degree|diploma/.test(hay)) ||
    (expected === "DEGREE" && normalizedDoc === "TRANSCRIPT" && /transcript|marks|grades/.test(hay)) ||
    ((expected === "MATRIC_SSC" || expected === "INTER_HSSC") &&
      (normalizedDoc === "MATRIC_SSC" || normalizedDoc === "INTER_HSSC") &&
      /high\s*school|secondary\s*school/.test(hay))
  ) {
    return false;
  }
  // Never cross-attach completely distinct document classes (e.g. PASSPORT into EXPERIENCE_LETTER)
  if (normalizedDoc !== "OTHER") {
    return true;
  }
  return false;
}

export async function mapFormWithGemini(params: {
  pageUrl: string;
  pageTitle?: string;
  programHeading?: string;
  extractedJson: ExtractedStudentProfile;
  documents: Array<{ id: string; docType: string; fileName: string; mimeType: string }>;
  fields: FormFieldDescriptor[];
  fileInputs: FileInputDescriptor[];
}): Promise<FormMapResult> {
  const ai = getGeminiClient();
  const model = getModelName();

  const prompt = `You are mapping a student's verified admissions profile and vault documents onto an external university/visa application web form.

Page Context:
- Page URL: ${params.pageUrl}
- Document Title: ${params.pageTitle || "(not provided)"}
- Visible Program / Portal Heading: ${params.programHeading || "(not provided)"}

Student Profile JSON:
${JSON.stringify(params.extractedJson, null, 2)}

Available Student Vault Documents:
${JSON.stringify(params.documents, null, 2)}

Target Web Form Fields:
${JSON.stringify(params.fields, null, 2)}

Target Web File Upload Inputs:
${JSON.stringify(params.fileInputs, null, 2)}

Strict Mapping Rules:
1. Only include entries in fieldMappings when you have a genuine non-empty value from the Student Profile JSON. Never invent or hallucinate missing data.
2. When a field has "options", choose the closest exact matching option string from "options".
3. Format dates to match the field's expected type (e.g. YYYY-MM-DD for type="date", or placeholder format).
4. Use "high" confidence for exact direct matches (e.g. passportNumber -> Passport Number, email -> Email, dob -> Date of Birth) and "medium" for inferred/formatted matches.
5. For fileMappings, ONLY select documents from the provided "Available Student Vault Documents" array using their exact id, fileName, and mimeType.
6. NEVER GUESS OR ATTACH AN UNRELATED DOCUMENT: For example, NEVER attach a PASSPORT into an EXPERIENCE_LETTER, SOP, LOR, IELTS, or BANK_STATEMENT slot, and NEVER attach a CV into a TRANSCRIPT slot. If no genuinely matching document exists in the vault for a file input slot, omit that slot from fileMappings and report it in missingDocs with { uid, label, suggestedDocType, reason }.
7. UNIVERSITY-SPECIFIC SOP / LOM PRIORITY: Inspect Page URL, Document Title, and Visible Program Heading to identify the target university and program. When filling a Motivation Letter / Statement of Purpose (SOP / LOM) slot, ALWAYS prioritize a student document whose fileName or tag references that specific university or program (e.g. "SOP_Frankfurt.pdf" or "LOM_Fulda.pdf") BEFORE falling back to a generic SOP/LOM file. If the student has only an SOP clearly named for a DIFFERENT university (e.g. SOP_Munich.pdf while applying to Fulda) and no generic SOP, report the slot in missingDocs explaining that a university-specific SOP is missing.
8. Never include a uid that was not present in the input arrays, and never list the same file input uid in both fileMappings and missingDocs.`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model,
      system_instruction:
        "You are a precision form-autofill mapping engine for university admissions portals. Never guess unrelated file attachments; flag missing documents clearly in missingDocs. Output strictly valid JSON matching the provided schema.",
      input: prompt,
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: FORM_MAPPING_SCHEMA,
      },
    })
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error("Gemini returned an empty response while mapping form fields.");
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Gemini returned invalid JSON while mapping form fields.");
  }

  // Strictly validate returned UIDs and docIds against actual inputs & student documents
  const validFieldUids = new Set((params.fields || []).map((f) => f.uid));
  const fileInputByUid = new Map((params.fileInputs || []).map((f) => [f.uid, f]));
  const docById = new Map(params.documents.map((d) => [d.id, d]));

  const fieldMappings = Array.isArray(parsed.fieldMappings)
    ? parsed.fieldMappings
        .filter(
          (m: any) =>
            m &&
            typeof m.uid === "string" &&
            validFieldUids.has(m.uid) &&
            typeof m.value === "string" &&
            m.value.trim().length > 0
        )
        .map((m: any) => ({
          uid: m.uid,
          value: m.value.trim(),
          confidence: (m.confidence === "medium" ? "medium" : "high") as "high" | "medium",
        }))
    : [];

  const fileMappings: FormMapResult["fileMappings"] = [];
  const mappedFileUids = new Set<string>();
  const rejectedMismatchReasons = new Map<string, string>();

  if (Array.isArray(parsed.fileMappings)) {
    for (const m of parsed.fileMappings) {
      if (
        !m ||
        typeof m.uid !== "string" ||
        !fileInputByUid.has(m.uid) ||
        mappedFileUids.has(m.uid) ||
        typeof m.docId !== "string" ||
        !docById.has(m.docId)
      ) {
        continue;
      }
      const inputDesc = fileInputByUid.get(m.uid)!;
      const actualDoc = docById.get(m.docId)!;

      // Hard safety guard: never allow an unrelated docType into a clearly mismatched slot
      if (isClearlyIncompatibleMapping(inputDesc, actualDoc.docType)) {
        const expected = inferSuggestedDocTypeFromLabel(inputDesc);
        rejectedMismatchReasons.set(
          m.uid,
          `No matching ${expected} found in vault (blocked unrelated ${actualDoc.docType} attachment).`
        );
        continue;
      }

      mappedFileUids.add(m.uid);
      fileMappings.push({
        uid: m.uid,
        docId: actualDoc.id,
        fileName: actualDoc.fileName,
        mimeType: actualDoc.mimeType,
      });
    }
  }

  const missingByUid = new Map<string, MissingDocEntry>();

  if (Array.isArray(parsed.missingDocs)) {
    for (const item of parsed.missingDocs) {
      if (
        !item ||
        typeof item.uid !== "string" ||
        !fileInputByUid.has(item.uid) ||
        mappedFileUids.has(item.uid)
      ) {
        continue;
      }
      const inputDesc = fileInputByUid.get(item.uid)!;
      const label =
        (typeof item.label === "string" && item.label.trim()) ||
        inputDesc.label ||
        inputDesc.name ||
        inputDesc.id ||
        "Document Upload";
      const suggestedDocType =
        (typeof item.suggestedDocType === "string" && item.suggestedDocType.trim().toUpperCase()) ||
        inferSuggestedDocTypeFromLabel(inputDesc);
      const reason =
        (typeof item.reason === "string" && item.reason.trim()) ||
        `No ${suggestedDocType} document found in student vault.`;

      missingByUid.set(item.uid, {
        uid: item.uid,
        label,
        suggestedDocType,
        reason,
      });
    }
  }

  // Ensure every unmapped file input slot is surfaced in missingDocs so counselors never miss a slot
  for (const inputDesc of params.fileInputs || []) {
    if (mappedFileUids.has(inputDesc.uid) || missingByUid.has(inputDesc.uid)) {
      continue;
    }
    const suggestedDocType = inferSuggestedDocTypeFromLabel(inputDesc);
    const label = inputDesc.label || inputDesc.name || inputDesc.id || "Document Upload";
    missingByUid.set(inputDesc.uid, {
      uid: inputDesc.uid,
      label,
      suggestedDocType,
      reason:
        rejectedMismatchReasons.get(inputDesc.uid) ||
        `No matching ${suggestedDocType} found in student vault — upload to Vault or attach manually.`,
    });
  }

  return {
    fieldMappings,
    fileMappings,
    missingDocs: Array.from(missingByUid.values()),
  };
}

// ==========================================
// OPTIONAL TAILORED SOP / MOTIVATION LETTER DRAFTER
// ==========================================
export interface DraftSopResult {
  title: string;
  university: string;
  program: string;
  draftText: string;
  wordCount: number;
}

const DRAFT_SOP_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Document heading, e.g. Statement of Purpose — MSc Computer Science." },
    university: { type: "string", description: "Detected or target university name." },
    program: { type: "string", description: "Detected or target degree program name." },
    draftText: {
      type: "string",
      description:
        "Well-structured, publication-ready Statement of Purpose / Letter of Motivation draft (450-650 words) with clear paragraphs.",
    },
  },
  required: ["title", "university", "program", "draftText"],
};

export async function draftSopWithGemini(params: {
  extractedJson: ExtractedStudentProfile;
  fullName: string;
  universityName?: string;
  programName?: string;
  pageUrl?: string;
  pageTitle?: string;
  programHeading?: string;
  slotLabel?: string;
  additionalNotes?: string;
}): Promise<DraftSopResult> {
  const ai = getGeminiClient();
  const model = getModelName();

  const prompt = `Draft a tailored, authentic Statement of Purpose / Letter of Motivation for an international university applicant being advised by Uni Help Consultants.

Target Application Context:
- Target University (explicit): ${params.universityName || "(infer from page title/heading/URL if visible)"}
- Target Program (explicit): ${params.programName || "(infer from page title/heading/URL if visible)"}
- Portal Page URL: ${params.pageUrl || "(not provided)"}
- Portal Page Title: ${params.pageTitle || "(not provided)"}
- Visible Program Heading: ${params.programHeading || "(not provided)"}
- Upload Slot Label: ${params.slotLabel || "Statement of Purpose / Motivation Letter"}
- Counselor Notes: ${params.additionalNotes || "(none)"}

Student Verified Profile JSON:
${JSON.stringify(params.extractedJson, null, 2)}

Drafting Guidelines:
1. Write 450–650 words in crisp, formal academic prose (first person, ready for counselor and student review).
2. Ground all academic credentials (mastersDegree, bachelorDegree, bachelorUniversity, cgpa, thesisTitle, mainSubjects, graduationYear, highSchool, matricSsc), publications, honoursAndAwards, certifications, conferencesAndSeminars, volunteering, skills, English/language scores, and workExperience strictly in the provided Student Profile JSON. Never invent fictional employers, publications, or grades.
3. Where specific university modules or research labs should be confirmed by the student before final submission, insert a clear bracketed placeholder like [Insert specific faculty/course interest] rather than fabricating facts.
4. Structure cleanly: Opening motivation & fit for target program -> Academic background, thesis & research/publications -> Practical experience, awards & certifications -> Why this specific university & country -> Post-graduation career vision & closing.
5. Sign off with the student's fullName (${params.fullName || params.extractedJson.fullName || "Applicant"}).`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model,
      system_instruction:
        "You are a senior international university admissions counselor drafting tailored Motivation Letters and Statements of Purpose strictly grounded in verified student records. Return valid JSON matching the schema.",
      input: prompt,
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: DRAFT_SOP_SCHEMA,
      },
    })
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error("Gemini returned an empty response while drafting the SOP.");
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Gemini returned invalid JSON while drafting the SOP.");
  }

  const draftText = String(parsed.draftText || "").trim();
  const words = draftText ? draftText.split(/\s+/).filter(Boolean).length : 0;

  return {
    title: String(parsed.title || "Statement of Purpose / Letter of Motivation").trim(),
    university: String(parsed.university || params.universityName || "Target University").trim(),
    program: String(parsed.program || params.programName || "Target Program").trim(),
    draftText,
    wordCount: words,
  };
}

