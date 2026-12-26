import { GoogleGenAI } from "@google/genai";
import {
  ExtractedStudentProfile,
  ExtractedTranscriptData,
  DocumentOcrRecord,
  EMPTY_EXTRACTED_PROFILE,
  normalizeExtractedJson,
  normalizeTranscriptData,
  normalizeDocumentOcrRecords,
  mergeTranscriptData,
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

function getLowCostGenerationConfig(model: string): { thinking_level: "minimal" | "low" } {
  const normalized = model.trim().toLowerCase();
  if (normalized === "gemini-3.5-flash-lite" || normalized === "gemini-helium") {
    return { thinking_level: "minimal" };
  }
  return { thinking_level: "low" };
}

function compactProfileForPrompt(
  profile?: Partial<ExtractedStudentProfile>
): Record<string, string> {
  if (!profile) return {};
  const compact: Record<string, string> = {};
  for (const [key, val] of Object.entries(profile)) {
    if (typeof val === "string" && val.trim().length > 0) {
      compact[key] = val.trim();
    }
  }
  return compact;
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

  const compactedExisting = compactProfileForPrompt(existingProfile);
  const existingHint =
    Object.keys(compactedExisting).length > 0
      ? `\nExisting known fields (preserve if not contradicted by official documents, override with authoritative passport/transcript values when found):\n${JSON.stringify(compactedExisting)}`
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
      generation_config: getLowCostGenerationConfig(model),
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

const TRANSCRIPT_EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    institution: { type: "string", description: "Awarding university or institution full name." },
    degreeTitle: { type: "string", description: "Full degree title (e.g. Bachelor of Science in Computer Science)." },
    major: { type: "string", description: "Academic major or specialization." },
    studentRegNo: { type: "string", description: "Registration number, roll number, or student ID on the transcript." },
    studyDates: { type: "string", description: "Study session / start-to-end dates (e.g. 2019–2023)." },
    graduationDate: { type: "string", description: "Date of graduation, completion, or degree award." },
    overallCgpa: { type: "string", description: "Overall / cumulative GPA or CGPA (e.g. 3.66 or 3.66/4.0)." },
    overallPercentage: { type: "string", description: "Overall percentage if listed (e.g. 84.5%)." },
    maxGrade: { type: "string", description: "Maximum achievable grade on the scale (e.g. 4.0 or 100)." },
    minPassingGrade: { type: "string", description: "Minimum passing grade on the scale (e.g. 2.0 or 50)." },
    gradingSystem: { type: "string", description: "Description of grading scale (e.g. 4.0 GPA Scale, Percentage, ECTS)." },
    totalCredits: { type: "string", description: "Total earned credit hours or ECTS credits (e.g. 133 Credit Hours)." },
    mediumOfInstruction: { type: "string", description: "Language/medium of instruction if stated (e.g. English)." },
    notes: { type: "string", description: "Any distinction, honours, thesis title, or grading remarks on the transcript." },
    courses: {
      type: "array",
      description: "Every course/subject listed on the transcript in chronological semester order.",
      items: {
        type: "object",
        properties: {
          semester: { type: "string", description: "Semester, term, or academic year (e.g. Semester 1, Fall 2020)." },
          courseCode: { type: "string", description: "Course/module code if printed (e.g. CS-101)." },
          courseTitle: { type: "string", description: "Full official subject/course title." },
          credits: { type: "string", description: "Credit hours or ECTS value (e.g. 3, 4.0)." },
          grade: { type: "string", description: "Letter grade or grade point (e.g. A, B+, 3.7)." },
          marks: { type: "string", description: "Numeric marks or percentage if printed (e.g. 88/100 or 86%)." },
        },
        required: ["courseTitle"],
      },
    },
  },
  required: ["institution", "degreeTitle", "overallCgpa", "totalCredits", "courses"],
};

export async function extractTranscriptWithGemini(
  docs: DocumentForExtraction[],
  existingTranscript?: ExtractedTranscriptData | null
): Promise<ExtractedTranscriptData | null> {
  if (!docs || docs.length === 0) return normalizeTranscriptData(existingTranscript);

  const ai = getGeminiClient();
  const model = getModelName();
  const inputBlocks: any[] = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const mime = (doc.mimeType || "").toLowerCase().split(";")[0].trim();
    inputBlocks.push({
      type: "text",
      text: `Transcript Document ${i + 1}: [docType=${doc.docType}] [fileName=${doc.fileName}]`,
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
      inputBlocks.push({
        type: "text",
        text: doc.buffer.toString("utf-8").slice(0, 30000),
      });
    }
  }

  inputBlocks.push({
    type: "text",
    text: `Read the attached academic transcript(s) / marksheet(s) / degree record(s) thoroughly and extract a complete structured academic transcript record for future university application forwarding (uni-assist, module/credit matching, grade conversion, and admissions portals).
Rules:
- Extract the institution name, full degree title, major, registration/roll number, study dates, graduation date, overall CGPA, overall percentage, maximum possible grade (maxGrade), minimum passing grade (minPassingGrade), grading system description, total earned credits/ECTS, and medium of instruction.
- Extract EVERY course/subject row visible across all semesters with its semester/term, course code, full course title, credit hours/ECTS, letter/numeric grade, and marks/percentage (if shown).
- Never invent or guess courses or grades. Leave unavailable fields as empty string "".`,
  });

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model,
      system_instruction:
        "You are an expert international academic transcript OCR and credit-evaluation engine for Uni Help Consultants. Return strictly valid JSON matching the schema with accurate course-by-course records extracted directly from the attached transcript documents.",
      input: inputBlocks,
      store: false,
      generation_config: getLowCostGenerationConfig(model),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: TRANSCRIPT_EXTRACTION_SCHEMA,
      },
    })
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) return normalizeTranscriptData(existingTranscript);

  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return normalizeTranscriptData(existingTranscript);
  }

  const incoming = normalizeTranscriptData({
    ...parsed,
    sourceDocuments: docs.map((d) => d.fileName),
    extractedBy: "gemini",
    extractedAt: new Date().toISOString(),
  });

  return mergeTranscriptData(existingTranscript, incoming, true);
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
  maxLength?: number;
  isEssay?: boolean;
  surroundingText?: string;
  isCustomSelect?: boolean;
  formatHint?: string;
}

export interface FileInputDescriptor {
  uid: string;
  label?: string;
  name?: string;
  id?: string;
  accept?: string;
  required?: boolean;
  isModalUploadTrigger?: boolean;
  surroundingText?: string;
}

export interface MissingDocEntry {
  uid: string;
  label: string;
  englishLabel?: string;
  suggestedDocType: string;
  reason: string;
}

export interface EssayDraftEntry {
  uid: string;
  questionLabel: string;
  englishTranslation?: string;
  maxLength?: number;
  draftText: string;
  wordCount: number;
}

export interface FormMapResult {
  detectedLanguage: string;
  fieldMappings: Array<{
    uid: string;
    value: string;
    confidence: "high" | "medium";
    englishLabel?: string;
    reason?: string;
  }>;
  essayDrafts: EssayDraftEntry[];
  fileMappings: Array<{
    uid: string;
    docId: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes?: number;
  }>;
  missingDocs: MissingDocEntry[];
}

const FORM_MAPPING_SCHEMA = {
  type: "object",
  properties: {
    detectedLanguage: {
      type: "string",
      description: "Primary ISO language code of the portal form (e.g. en, de, it, fr, es).",
    },
    fieldMappings: {
      type: "array",
      description:
        "Mapped values for structured inputs (text, date, email, phone, radio, checkbox, native select, custom combobox). Do NOT put long open-ended essays/motivation questions here.",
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
          englishLabel: {
            type: "string",
            description: "Short English translation of the field label if the portal is non-English.",
          },
          reason: {
            type: "string",
            description:
              "Short counselor-facing rationale when confidence is 'medium' (e.g. 'Recent graduate with no ongoing employment' or 'Bank statement in vault; self-funded').",
          },
        },
        required: ["uid", "value", "confidence"],
      },
    },
    essayDrafts: {
      type: "array",
      description:
        "Tailored written answers for open-ended portal questions, motivation prompts, research summaries, or visa purpose boxes (isEssay=true or textarea prompts). Returned for counselor review before insertion.",
      items: {
        type: "object",
        properties: {
          uid: { type: "string", description: "Exact uid of the target textarea/essay field." },
          questionLabel: { type: "string", description: "Original question or prompt label." },
          englishTranslation: {
            type: "string",
            description: "English translation of the question if the portal is non-English.",
          },
          draftText: {
            type: "string",
            description:
              "Authentic, tailored answer grounded strictly in the student's profile, respecting maxLength if provided.",
          },
        },
        required: ["uid", "questionLabel", "draftText"],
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
          englishLabel: {
            type: "string",
            description: "English translation of the upload slot label if the portal is non-English.",
          },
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
  required: ["detectedLanguage", "fieldMappings", "essayDrafts", "fileMappings", "missingDocs"],
};

function inferSuggestedDocTypeFromLabel(input: FileInputDescriptor): string {
  const hay = `${input.label || ""} ${input.name || ""} ${input.id || ""} ${input.surroundingText || ""}`.toLowerCase();
  if (/passport|reisepass|passaporto|passeport|travel\s*doc|identity\s*card|personalausweis|\bid\b/.test(hay))
    return "PASSPORT";
  if (/\bhssc\b|inter(mediate)?|\bfsc\b|higher\s*secondary|high\s*school|hochschulzugangsberechtigung|\bhzb\b|abitur|maturit[aà]|baccalaur[eé]at|a[\s-]*level|12th/.test(hay))
    return "INTER_HSSC";
  if (/\bssc\b|matric|o[\s-]*level|10th|secondary\s*school|realschulabschluss/.test(hay))
    return "MATRIC_SSC";
  if (/transcript|notenspiegel|leistungsübersicht|grade\s*sheet|mark\s*sheet|relev[eé]\s*de\s*notes|certificato\s*esami|academic\s*record/.test(hay))
    return "TRANSCRIPT";
  if (/degree|diploma|urkunde|abschlusszeugnis|laurea|dipl[oô]me|bachelor|graduation\s*cert/.test(hay))
    return "DEGREE";
  if (/ielts|toefl|pte|duolingo|english|sprachnachweis|language\s*(prof|test|cert|result|level|score|diploma)|testdaf|goethe|certificat\s*de\s*langue/.test(hay))
    return "IELTS";
  if (/\bcv\b|resume|curriculum\s*vitae|lebenslauf/.test(hay)) return "CV";
  if (/sop|statement\s*of\s*purpose|motivation|lom|personal\s*statement|motivationsschreiben|lettera\s*di\s*motivazione|lettre\s*de\s*motivation/.test(hay))
    return "SOP";
  if (/lor|recommendation|reference\s*letter|empfehlungsschreiben|lettera\s*di\s*referenza|lettre\s*de\s*recommandation|referee/.test(hay))
    return "LOR";
  if (/experience|employment|work\s*letter|employer\s*cert|arbeitszeugnis|attestation\s*de\s*travail/.test(hay))
    return "EXPERIENCE_LETTER";
  if (/bank|funding|blocked\s*account|sperrkonto|finanzierungsnachweis|financial|sponsor/.test(hay))
    return "BANK_STATEMENT";
  return "OTHER";
}

function isClearlyIncompatibleMapping(input: FileInputDescriptor, docType: string): boolean {
  const expected = inferSuggestedDocTypeFromLabel(input);
  if (expected === "OTHER") return false;
  const normalizedDoc = String(docType || "OTHER").toUpperCase();
  if (normalizedDoc === expected) return false;
  const hay = `${input.label || ""} ${input.name || ""} ${input.id || ""}`.toLowerCase();
  if (
    (expected === "TRANSCRIPT" && normalizedDoc === "DEGREE" && /degree|diploma|urkunde/.test(hay)) ||
    (expected === "DEGREE" && normalizedDoc === "TRANSCRIPT" && /transcript|marks|grades|noten/.test(hay)) ||
    ((expected === "MATRIC_SSC" || expected === "INTER_HSSC") &&
      (normalizedDoc === "MATRIC_SSC" || normalizedDoc === "INTER_HSSC") &&
      /high\s*school|secondary\s*school|hzb/.test(hay))
  ) {
    return false;
  }
  if (normalizedDoc !== "OTHER") {
    return true;
  }
  return false;
}

function computeBavarianGradeForPrompt(t?: ExtractedTranscriptData | null): string | null {
  if (!t) return null;
  const parseNum = (raw?: string) => {
    if (!raw) return null;
    const m = String(raw).match(/(\d+(?:\.\d+)?)/);
    if (!m) return null;
    const n = parseFloat(m[1]);
    return Number.isFinite(n) ? n : null;
  };
  const nd = parseNum(t.overallCgpa) ?? parseNum(t.overallPercentage);
  if (nd === null) return null;
  let nmax = parseNum(t.maxGrade);
  let nmin = parseNum(t.minPassingGrade);
  if (nmax === null) nmax = nd > 5 ? 100 : 4.0;
  if (nmin === null) nmin = nmax === 100 ? 50 : 2.0;
  if (nmax <= nmin || nd > nmax) return null;
  const raw = 1 + 3 * ((nmax - nd) / (nmax - nmin));
  return Math.max(1.0, Math.min(4.0, raw)).toFixed(2);
}

/**
 * Formats the student's complete saved Academic Transcript (metadata, grading scale,
 * German Bavarian converted grade, full course-by-course table, and raw OCR text)
 * so Gemini can read every single course, credit/ECTS, and grade during form filling,
 * portal question answering, and SOP drafting.
 */
export function formatTranscriptForGeminiPrompt(
  transcript?: ExtractedTranscriptData | null
): string {
  const t = normalizeTranscriptData(transcript);
  if (!t) return "";

  const bavarian = computeBavarianGradeForPrompt(t);
  const metaLines = [
    t.institution ? `- Institution: ${t.institution}` : "",
    t.degreeTitle ? `- Degree Title: ${t.degreeTitle}` : "",
    t.major ? `- Major / Specialization: ${t.major}` : "",
    t.studentRegNo ? `- Registration / Roll No.: ${t.studentRegNo}` : "",
    t.studyDates ? `- Study Dates: ${t.studyDates}` : "",
    t.graduationDate ? `- Graduation / Award Date: ${t.graduationDate}` : "",
    t.overallCgpa ? `- Overall CGPA: ${t.overallCgpa}` : "",
    t.overallPercentage ? `- Overall Percentage: ${t.overallPercentage}` : "",
    t.gradingSystem ? `- Grading System: ${t.gradingSystem}` : "",
    t.maxGrade ? `- Maximum Grade (Best Possible): ${t.maxGrade}` : "",
    t.minPassingGrade ? `- Minimum Passing Grade: ${t.minPassingGrade}` : "",
    bavarian ? `- Pre-computed German Bavarian Grade: ${bavarian}` : "",
    t.totalCredits ? `- Total Credits / ECTS: ${t.totalCredits}` : "",
    t.mediumOfInstruction ? `- Medium of Instruction: ${t.mediumOfInstruction}` : "",
    t.notes ? `- Transcript Notes: ${t.notes}` : "",
  ].filter(Boolean);

  const courseLines = (t.courses || []).map((c, idx) =>
    `${idx + 1}. ${[
      c.semester || "",
      c.courseCode || "",
      c.courseTitle,
      c.credits ? `Credits:${c.credits}` : "",
      c.grade ? `Grade:${c.grade}` : "",
      c.marks ? `Marks:${c.marks}` : "",
    ]
      .filter(Boolean)
      .join(" | ")}`
  );

  const sections: string[] = [];
  if (metaLines.length > 0) {
    sections.push(metaLines.join("\n"));
  }
  if (courseLines.length > 0) {
    sections.push(
      `Course-by-Course Transcript Table (${courseLines.length} courses):\n${courseLines.join("\n")}`
    );
  }
  if (t.rawOcrText && t.rawOcrText.trim().length > 0) {
    // Include raw scanned OCR text so Gemini can also read any unparsed courses, footnotes, or credit legends
    const rawLimit = courseLines.length < 10 ? 8000 : 4000;
    sections.push(
      `Raw Scanned Transcript OCR Text (use as supplemental verification for any subjects/grades/notes not in the table above):\n${t.rawOcrText
        .trim()
        .slice(0, rawLimit)}`
    );
  }

  return sections.join("\n\n");
}

/**
 * Formats all saved per-document OCR texts (Passport, Matric SSC, Inter HSSC,
 * Degree Certificate, IELTS, CV, LORs, Experience Letters, SOP, and Custom Placeholders)
 * so Gemini can reference authoritative facts from ANY scanned student document
 * during form autofill, portal question answering, and SOP drafting.
 */
export function formatDocumentOcrForGeminiPrompt(
  records?: Record<string, DocumentOcrRecord> | null
): string {
  const normalized = normalizeDocumentOcrRecords(records);
  const allEntries = Object.values(normalized);
  if (allEntries.length === 0) return "";

  const priorityRank = (docType: string): number => {
    const t = String(docType || "").toUpperCase();
    if (t === "PASSPORT") return 1;
    if (t === "IELTS") return 2;
    if (t === "DEGREE") return 3;
    if (t === "INTER_HSSC") return 4;
    if (t === "MATRIC_SSC") return 5;
    if (t === "TRANSCRIPT") return 6;
    if (t === "CV") return 7;
    if (t === "LOR") return 8;
    if (t === "EXPERIENCE_LETTER") return 9;
    if (t === "SOP") return 10;
    return 11;
  };

  const sorted = [...allEntries].sort((a, b) => priorityRank(a.docType) - priorityRank(b.docType));
  const MAX_TOTAL_CHARS = 28_000;
  const perDocCap = Math.max(1600, Math.min(5000, Math.floor(MAX_TOTAL_CHARS / sorted.length)));

  const blocks: string[] = [];
  let totalUsed = 0;

  for (const rec of sorted) {
    if (totalUsed >= MAX_TOTAL_CHARS) break;
    const remaining = MAX_TOTAL_CHARS - totalUsed;
    const limit = Math.min(perDocCap, remaining);
    const snippet = rec.text.trim().slice(0, limit);
    if (!snippet) continue;
    const label = rec.slotLabel ? `${rec.slotLabel} (${rec.docType})` : rec.docType;
    const block = `--- [${label}] File: ${rec.fileName} ---\n${snippet}`;
    blocks.push(block);
    totalUsed += block.length;
  }

  return blocks.join("\n\n");
}

export async function mapFormWithGemini(params: {
  pageUrl: string;
  pageTitle?: string;
  programHeading?: string;
  extractedJson: ExtractedStudentProfile;
  transcriptData?: ExtractedTranscriptData | null;
  documentOcrRecords?: Record<string, DocumentOcrRecord> | null;
  documents: Array<{
    id: string;
    docType: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes?: number;
  }>;
  fields: FormFieldDescriptor[];
  fileInputs: FileInputDescriptor[];
}): Promise<FormMapResult> {
  const ai = getGeminiClient();
  const model = getModelName();
  const transcriptBlock = formatTranscriptForGeminiPrompt(params.transcriptData);
  const ocrDocsBlock = formatDocumentOcrForGeminiPrompt(params.documentOcrRecords);

  const prompt = `You are mapping a student's verified 48-field Europass/admissions profile, full Saved Academic Transcript (including course-by-course grades/credits & OCR scan text), all OCR-Read Vault Documents (Passport, Matric SSC, Inter HSSC, Degree, IELTS, LORs, Experience Letters, Custom Docs), and vault file list onto an external international university, scholarship, or embassy/Schengen visa web form (such as KIT/CAS Campus, HISinOne, uni-assist, Universitaly, DreamApply, Studyinfo.fi, UCAS, Erasmus Mundus, or visa portals).

Page Context:
- Page URL: ${params.pageUrl}
- Document Title: ${params.pageTitle || "(not provided)"}
- Visible Program / Portal Heading: ${params.programHeading || "(not provided)"}

Student Profile JSON:
${JSON.stringify(compactProfileForPrompt(params.extractedJson))}
${transcriptBlock ? `\nSaved Academic Transcript (Authoritative for CGPA, Grading Scale, Credits/ECTS, Courses & Subject Grades):\n${transcriptBlock}\n` : ""}${ocrDocsBlock ? `\nOCR-Read Student Vault Documents (Authoritative raw text read from Passport, Matric SSC, Inter HSSC, Degree, IELTS, LORs, Experience Letters & Custom Placeholders — USE these facts whenever a portal asks for passport issue date/authority, HZB/high-school board/date/marks, degree award date/serial/HEC attestation, IELTS TRF number/test date/sub-scores, referee names/titles/emails, APS/MOI details, etc.):\n${ocrDocsBlock}\n` : ""}
Available Student Vault Documents:
${JSON.stringify(params.documents)}

Target Web Form Fields:
${JSON.stringify(params.fields)}

Target Web File Upload Inputs:
${JSON.stringify(params.fileInputs)}

Strict Mapping & Writing Rules:
1. MULTI-LANGUAGE PORTAL SUPPORT: Understand German (Vorname, Nachname, Geburtsdatum, Staatsangehörigkeit, Straße, Postleitzahl, Motivationsschreiben, Lebenslauf, Hochschulzugangsberechtigung), Italian (Nome, Cognome, Data di nascita, Cittadinanza, Laurea, Codice Fiscale), French (Prénom, Nom, Date de naissance, Nationalité, Lettre de motivation), Spanish, and English labels seamlessly. Set "detectedLanguage" to the portal's primary ISO code (e.g. "de", "it", "fr", "en"). When the portal is non-English, include a short "englishLabel" or "englishTranslation" so counselors can verify quickly.
2. STRUCTURED FIELDS -> fieldMappings (Instant Fill):
   - For hard factual identity fields (passport number, issue/expiry date, issuing authority, national ID, exact dates, exact grades/marks/test scores, IELTS TRF number, referee contact info, street address), ONLY include entries when present in the Student Profile JSON, Saved Academic Transcript, or OCR-Read Student Vault Documents. Never invent or hallucinate missing IDs, scores, or dates.
   - ACADEMIC TRANSCRIPT & OCR-READ VAULT DOCUMENTS: Actively consult BOTH the Saved Academic Transcript AND the OCR-Read Student Vault Documents to fill:
     * CGPA, overall percentage, maximum possible grade (Nmax), minimum passing grade (Nmin), grading scale description, German Bavarian converted grade, total credits/credit hours, medium of instruction, student registration/roll number, and study/graduation dates.
     * Subject / Module / Prerequisite Credit tables (e.g., German/EU Master's portals asking for completed Mathematics, Computer Science, Engineering, Lab, or Thesis courses, course codes, credit hours/ECTS, and grades): match exact courses, credits, and grades strictly from the Saved Academic Transcript!
     * High School / HZB / Matric & Inter details (school/college name, board, completion date, marks/percentage), Passport issuing country/authority/issue date, IELTS TRF number/test date/listening-reading-writing-speaking bands, Referee names/titles/institutions/emails from LORs, and any custom document details (APS, MOI, CNIC, etc.).
   - When a field has "options" (select, custom-select, radio-group, or checkbox-group), ALWAYS choose the closest exact matching option string from "options" (including translated values like "Männlich" for Male on German forms or "Maschio" on Italian forms).
   - LOOKUP PICKERS & POPUP SEARCH FIELDS (type="lookup-picker" or type="custom-select" without preloaded options — common on KIT / CAS Campus, HISinOne, SAP, DevExpress, PrimeFaces): Return the clean, concise searchable entity name (e.g. "Pakistan", "Germany", "Master", "Computer Science") so the extension can open the dropdown/popup, search, and select the matching option automatically.
   - GERMAN ENTERPRISE PORTALS (KIT / CAS Campus / HISinOne / TUMonline / RWTHonline / uni-assist):
     * Understand German admissions fields accurately: "Hochschulzugangsberechtigung" / "HZB" (High School / Inter HSSC qualification date, country, and grade), "Abschlussart" (e.g. "Master an Universitäten" or "Bachelor an Universitäten" based on targetDegree), "Fachsemester" (default "1" unless transferring), "Bewerbungssemester" (target semester), "Prüfungsanspruch verloren" / "Endgültig nicht bestanden" -> "Nein" / "No" (confidence="medium"), "Staatsangehörigkeit" (nationality), "Geburtsort" (placeOfBirth), "Geburtsland" (country of birth), "Anschrift / Straße / PLZ / Ort" (address, postalCode, city).
     * Respect "formatHint" strictly: if formatHint is "DD.MM.YYYY" (or German text date input), output DD.MM.YYYY (e.g. "14.05.2001"); if formatHint is "GERMAN_DECIMAL_COMMA", output comma decimal (e.g. "1,8"); if type="date", ALWAYS output YYYY-MM-DD.
   - CIVILITY / SALUTATION / TITLE / GENDER (radio-group or select): Map student "gender" directly to the portal's civility/salutation option (e.g. Male -> "Mr" / "Monsieur" / "Herr" / "Signor"; Female -> "Mrs" / "Ms" / "Madame" / "Frau" / "Signora") with confidence="high".
   - SPLIT DATE DROPDOWNS (Day / Month / Year): When Date of Birth or Passport Expiry is split into separate Day, Month, and Year selects, ALWAYS fill ALL THREE selects using the exact option string from each select's "options" (for example Day -> "5" or "05", Month -> "October", Year -> "2003").
   - COUNTRY OF BIRTH: If "placeOfBirth" includes a country (e.g. "Swat, Pakistan"), extract the country name ("Pakistan") for "Country of birth" dropdowns (and match the exact country option in "options"). If "placeOfBirth" only lists a city, use "country" or "nationality" country name if unambiguous.
   - SITUATIONAL & QUESTIONNAIRE CHOICES (radio-group, checkbox-group, or select — e.g. "You are currently", "Upon entering training, you will", "Means of financing / funding method", "Previous study in this country", "Visa required", "EU/Non-EU status", "Degree level", "Study mode"):
     * DO deduce the best matching option from the student's full profile (workExperience dates, bachelorDates/mastersDates/graduationYear, nationality, country, honoursAndAwards, targetDegree) AND Available Student Vault Documents (e.g. presence of BANK_STATEMENT) AND portal context:
       - Current status ("You are currently"): If workExperience clearly shows an active/ongoing job ("Present", "Current", or current year end date), pick "Employee" / "Employed"; if currently studying or recently graduated without an active job listed, pick "Student"; if clearly between jobs for <1yr or >1yr based on graduation/job end dates, pick the matching option.
       - Status upon entering program ("Upon entering training, you will"): For international degree applicants applying from abroad for full-time university study, pick "Continuation of study" / "Initial training" / "Full-time student" unless profile explicitly states an employer apprenticeship/sponsorship contract.
       - Financing / Funding method ("Please indicate your funding method"): If a BANK_STATEMENT is in Available Student Vault Documents or no external scholarship/employer sponsor is specified in the profile, pick "Personal resources" / "Self-funded" / "Family funds"; if applying on a scholarship portal or profile states a confirmed external scholarship/grant, pick the scholarship/grant option.
       - Residency / Visa / Prior study / EU status: Deduce accurately from nationality, country of residence, and university countries in the profile (e.g., non-EU citizen -> Non-EU / Visa required = Yes; no university in target country -> Previously studied there = No).
     * ALWAYS mark deduced/situational choices with confidence="medium" AND include a brief 4-10 word "reason" so the counselor sees an amber highlight to double-check in 1 second!
     * For multi-select "checkbox-group" fields where more than one option applies, join exact option labels with " || " (e.g. "English || Urdu").
     * SAFETY GUARD — NEVER auto-tick legal consent, privacy/GDPR acceptance, honor-code, accuracy certification, or final submission declaration checkboxes ("I agree to Terms", "I certify all data is accurate", "GDPR consent"). Always leave legal/consent checkboxes untouched for the counselor.
   - Format single-box dates to match the field's type or placeholder: YYYY-MM-DD for type="date", DD.MM.YYYY for German portals if placeholder indicates it, DD/MM/YYYY for UK/EU text inputs.
   - If a form splits country calling code and local phone number into two fields, split phone cleanly (e.g. "+92" and "3444245705").
   - Do NOT put open-ended essay / motivation / study-plan / visa-purpose questions in fieldMappings — put those in essayDrafts!
3. OPEN-ENDED QUESTIONS & ESSAYS -> essayDrafts (Counselor Review Box):
   - For any field where isEssay=true OR a textarea/prompt asking a qualitative question (e.g. "Why do you want to study this program?", "List relevant coursework / modules / credits", "Describe your research experience / thesis", "Career goals", "Purpose of travel / study in Germany/Italy", "Additional achievements / scholarship justification"):
     * Write a tailored, authentic first-person answer strictly grounded in the Student Profile JSON and Saved Academic Transcript (degrees, CGPA, exact completed courses/grades/credits, thesisTitle, publications, workExperience, skills, awards, volunteering, certifications).
     * Never invent fictional employers, courses, papers, or grades.
     * Respect maxLength strictly if provided (leave a small buffer so it never gets truncated).
     * Write the answer in the language requested by the prompt (default English unless the portal explicitly asks for German/Italian/French).
     * Never place the same uid in both fieldMappings and essayDrafts.
4. DOCUMENT MATCHING -> fileMappings & missingDocs:
   - ONLY select documents from "Available Student Vault Documents" using their exact id, fileName, and mimeType.
   - NEVER attach an unrelated document (e.g. never attach PASSPORT into SOP/LOR/EXPERIENCE_LETTER/IELTS/BANK_STATEMENT, and never attach CV into TRANSCRIPT).
   - UNIVERSITY-SPECIFIC SOP PRIORITY: Inspect Page URL, Document Title, and Program Heading. For SOP/Motivation Letter slots, prioritize a document whose fileName matches that target university/program (e.g. "SOP_Frankfurt.pdf") before falling back to a generic SOP. If only an SOP for a DIFFERENT university exists, report the slot in missingDocs.
   - Every unmapped file input MUST appear in missingDocs (never in both fileMappings and missingDocs).
5. Never return any uid that was not in the input arrays.`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model,
      system_instruction:
        "You are a precision multilingual admissions & visa form-autofill and essay-drafting engine for Uni Help Consultants. Separate structured form entries (fieldMappings) from open-ended written prompts (essayDrafts). Never guess unrelated file attachments. Output strictly valid JSON matching the provided schema.",
      input: prompt,
      store: false,
      generation_config: getLowCostGenerationConfig(model),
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

  const fieldByUid = new Map((params.fields || []).map((f) => [f.uid, f]));
  const fileInputByUid = new Map((params.fileInputs || []).map((f) => [f.uid, f]));
  const docById = new Map(params.documents.map((d) => [d.id, d]));

  const essayUids = new Set<string>();
  const essayDrafts: EssayDraftEntry[] = [];

  if (Array.isArray(parsed.essayDrafts)) {
    for (const item of parsed.essayDrafts) {
      if (
        !item ||
        typeof item.uid !== "string" ||
        !fieldByUid.has(item.uid) ||
        essayUids.has(item.uid) ||
        typeof item.draftText !== "string" ||
        !item.draftText.trim()
      ) {
        continue;
      }
      const fieldDesc = fieldByUid.get(item.uid)!;
      let text = item.draftText.trim();
      if (fieldDesc.maxLength && fieldDesc.maxLength > 20 && text.length > fieldDesc.maxLength) {
        text = text.slice(0, fieldDesc.maxLength).trim();
      }
      essayUids.add(item.uid);
      essayDrafts.push({
        uid: item.uid,
        questionLabel:
          (typeof item.questionLabel === "string" && item.questionLabel.trim()) ||
          fieldDesc.label ||
          fieldDesc.placeholder ||
          "Portal Essay Question",
        englishTranslation:
          typeof item.englishTranslation === "string" && item.englishTranslation.trim()
            ? item.englishTranslation.trim()
            : undefined,
        maxLength: fieldDesc.maxLength,
        draftText: text,
        wordCount: text.split(/\s+/).filter(Boolean).length,
      });
    }
  }

  const fieldMappings = Array.isArray(parsed.fieldMappings)
    ? parsed.fieldMappings
        .filter(
          (m: any) =>
            m &&
            typeof m.uid === "string" &&
            fieldByUid.has(m.uid) &&
            !essayUids.has(m.uid) &&
            typeof m.value === "string" &&
            m.value.trim().length > 0
        )
        .map((m: any) => ({
          uid: m.uid,
          value: m.value.trim(),
          confidence: (m.confidence === "medium" ? "medium" : "high") as "high" | "medium",
          ...(typeof m.englishLabel === "string" && m.englishLabel.trim()
            ? { englishLabel: m.englishLabel.trim() }
            : {}),
          ...(typeof m.reason === "string" && m.reason.trim()
            ? { reason: m.reason.trim().slice(0, 160) }
            : {}),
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
        fileSizeBytes: actualDoc.fileSizeBytes || 0,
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
        ...(typeof item.englishLabel === "string" && item.englishLabel.trim()
          ? { englishLabel: item.englishLabel.trim() }
          : {}),
        suggestedDocType,
        reason,
      });
    }
  }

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
    detectedLanguage:
      typeof parsed.detectedLanguage === "string" && parsed.detectedLanguage.trim()
        ? parsed.detectedLanguage.trim().toLowerCase().slice(0, 10)
        : "en",
    fieldMappings,
    essayDrafts,
    fileMappings,
    missingDocs: Array.from(missingByUid.values()),
  };
}

// ==========================================
// SINGLE-QUESTION / REWRITE GEMINI ANSWER WRITER
// ==========================================
export type AnswerQuestionMode = "default" | "shorten" | "formal" | "research" | "regenerate";

export interface AnswerQuestionResult {
  answerText: string;
  englishTranslation?: string;
  wordCount: number;
  charCount: number;
}

const ANSWER_QUESTION_SCHEMA = {
  type: "object",
  properties: {
    englishTranslation: {
      type: "string",
      description: "English translation of the portal question if it was written in a non-English language.",
    },
    answerText: {
      type: "string",
      description: "The tailored, publication-ready answer to insert into the portal input box.",
    },
  },
  required: ["answerText"],
};

export async function answerPortalQuestionWithGemini(params: {
  extractedJson: ExtractedStudentProfile;
  transcriptData?: ExtractedTranscriptData | null;
  documentOcrRecords?: Record<string, DocumentOcrRecord> | null;
  fullName: string;
  questionLabel: string;
  surroundingText?: string;
  pageUrl?: string;
  pageTitle?: string;
  programHeading?: string;
  maxLength?: number;
  currentDraft?: string;
  mode?: AnswerQuestionMode;
  customInstruction?: string;
}): Promise<AnswerQuestionResult> {
  const ai = getGeminiClient();
  const model = getModelName();
  const mode: AnswerQuestionMode = params.mode || "default";
  const transcriptBlock = formatTranscriptForGeminiPrompt(params.transcriptData);
  const ocrDocsBlock = formatDocumentOcrForGeminiPrompt(params.documentOcrRecords);

  const modeDirectives: Record<AnswerQuestionMode, string> = {
    default:
      "Write a clear, authentic, well-structured first-person response tailored to this university/visa/scholarship prompt.",
    shorten:
      "Significantly tighten and shorten the previous draft (roughly 35–45% shorter) while keeping the strongest verified academic/career facts intact.",
    formal:
      "Rewrite the response in polished, formal European academic / embassy admissions tone with crisp transitions and strong clarity.",
    research:
      "Emphasize the student's academic foundation, thesis, research interests, publications, lab/technical skills, and scholarly fit.",
    regenerate:
      "Write a fresh, distinct alternative angle answering this prompt from the student's verified background.",
  };

  const limitRule =
    params.maxLength && params.maxLength > 20
      ? `STRICT CHARACTER LIMIT: Maximum ${params.maxLength} characters (aim for ${Math.max(
          40,
          Math.floor(params.maxLength * 0.88)
        )} characters or fewer so it never overflows the portal box).`
      : "Keep length concise and appropriate to the portal prompt (typically 80–220 words for standard portal essay boxes, or 1–3 crisp sentences for short-answer boxes).";

  const prompt = `Write or refine a response for a single international admissions, scholarship, or visa portal question using ONLY verified details from the student's profile, Saved Academic Transcript, and OCR-Read Student Vault Documents.

Portal Context:
- Page URL: ${params.pageUrl || "(not provided)"}
- Page Title: ${params.pageTitle || "(not provided)"}
- Program / Heading: ${params.programHeading || "(not provided)"}
- Question / Field Label: ${params.questionLabel}
- Nearby Instructions / Context: ${params.surroundingText || "(none)"}
- Mode: ${mode} — ${modeDirectives[mode]}
- ${limitRule}
${params.currentDraft ? `- Current Draft to Refine:\n${params.currentDraft}` : ""}
${params.customInstruction ? `- Additional Counselor Note: ${params.customInstruction}` : ""}

Verified Student Profile JSON (${params.fullName || params.extractedJson.fullName || "Applicant"}):
${JSON.stringify(compactProfileForPrompt(params.extractedJson))}
${transcriptBlock ? `\nSaved Academic Transcript (Full Courses, Credits/ECTS, Grades, Grading Scale & OCR Text):\n${transcriptBlock}\n` : ""}${ocrDocsBlock ? `\nOCR-Read Student Vault Documents (Passport, Matric/Inter, Degree, IELTS, LORs, Experience Letters & Custom Docs):\n${ocrDocsBlock}\n` : ""}
Rules:
1. Ground every fact (degrees, university, CGPA, grading scale, exact course titles/codes/credits/grades from the Saved Academic Transcript, LOR/Experience/IELTS/Passport/Custom document details from OCR-Read Vault Documents, thesisTitle, publications, workExperience, awards, certifications, volunteering, language scores, skills) strictly in the provided records. Never invent fictional grades, courses, employers, or papers.
2. When the portal asks about prerequisite modules, subject credits/ECTS, specific course grades, or grading scale / German Bavarian conversion, cite the exact matching courses, credit hours, and grades directly from the Saved Academic Transcript.
3. If the question is in German, Italian, French, or another foreign language, include an English translation in "englishTranslation" and write the answer in English unless the prompt explicitly instructs replying in that local language.
4. Return clean plain text ready to paste directly into a web form input (no markdown headings or bullet asterisks unless appropriate).`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model,
      system_instruction:
        "You are an expert international university admissions and visa counselor writing authentic, tailored form responses grounded strictly in verified student profiles. Output valid JSON matching the schema.",
      input: prompt,
      store: false,
      generation_config: getLowCostGenerationConfig(model),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: ANSWER_QUESTION_SCHEMA,
      },
    })
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error("Gemini returned an empty response while writing the answer.");
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Gemini returned invalid JSON while writing the answer.");
  }

  let answerText = String(parsed.answerText || "").trim();
  if (params.maxLength && params.maxLength > 20 && answerText.length > params.maxLength) {
    answerText = answerText.slice(0, params.maxLength).trim();
  }

  return {
    answerText,
    englishTranslation:
      typeof parsed.englishTranslation === "string" && parsed.englishTranslation.trim()
        ? parsed.englishTranslation.trim()
        : undefined,
    wordCount: answerText ? answerText.split(/\s+/).filter(Boolean).length : 0,
    charCount: answerText.length,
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
  transcriptData?: ExtractedTranscriptData | null;
  documentOcrRecords?: Record<string, DocumentOcrRecord> | null;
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
  const transcriptBlock = formatTranscriptForGeminiPrompt(params.transcriptData);
  const ocrDocsBlock = formatDocumentOcrForGeminiPrompt(params.documentOcrRecords);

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
${JSON.stringify(compactProfileForPrompt(params.extractedJson))}
${transcriptBlock ? `\nSaved Academic Transcript (Full Courses, Credits, Grades & Grading Scale):\n${transcriptBlock}\n` : ""}${ocrDocsBlock ? `\nOCR-Read Student Vault Documents (LORs, Experience Letters, Degree, IELTS, Custom Docs):\n${ocrDocsBlock}\n` : ""}
Drafting Guidelines:
1. Write 450–650 words in crisp, formal academic prose (first person, ready for counselor and student review).
2. Ground all academic credentials (mastersDegree, bachelorDegree, bachelorUniversity, cgpa, thesisTitle, mainSubjects, graduationYear, highSchool, matricSsc), relevant high-performing coursework/subjects/credits from the Saved Academic Transcript, details from OCR-Read Vault Documents (recommendation highlights, employment projects, honors, certificates), publications, honoursAndAwards, certifications, conferencesAndSeminars, volunteering, skills, English/language scores, and workExperience strictly in the provided records. Never invent fictional employers, courses, publications, or grades.
3. Where specific university modules or research labs should be confirmed by the student before final submission, insert a clear bracketed placeholder like [Insert specific faculty/course interest] rather than fabricating facts.
4. Structure cleanly: Opening motivation & fit for target program -> Academic background, relevant completed coursework from transcript, thesis & research/publications -> Practical experience, awards & certifications -> Why this specific university & country -> Post-graduation career vision & closing.
5. Sign off with the student's fullName (${params.fullName || params.extractedJson.fullName || "Applicant"}).`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model,
      system_instruction:
        "You are a senior international university admissions counselor drafting tailored Motivation Letters and Statements of Purpose strictly grounded in verified student records. Return valid JSON matching the schema.",
      input: prompt,
      store: false,
      generation_config: getLowCostGenerationConfig(model),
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

