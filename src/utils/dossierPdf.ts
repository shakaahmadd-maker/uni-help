import {
  CORE_APPLICATION_DOC_TYPES,
  StudentVaultProfileDetail,
  VAULT_DOC_TYPE_META,
} from "../api/vault";

interface PdfLine {
  text: string;
  size: number;
  bold?: boolean;
  color?: [number, number, number];
  spaceAfter?: number;
  indent?: number;
}

const VISA_MILESTONE_LABELS = [
  "Offer Letter Received",
  "Blocked Account / Funding",
  "Health Insurance Arranged",
  "Embassy Appointment Booked",
];

function sanitizePdfText(input: string): string {
  return String(input || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, "*")
    .replace(/→/g, "->")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapePdfString(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function buildPdfBlob(lines: PdfLine[], studentName: string): Blob {
  const pageWidth = 595.28; // A4 pt
  const pageHeight = 841.89;
  const marginLeft = 44;
  const topStart = pageHeight - 48;
  const bottomLimit = 52;

  const pages: string[] = [];
  let stream = "";
  let y = topStart;

  const startNewPage = (isFirst: boolean) => {
    if (stream) {
      pages.push(stream);
    }
    stream = "";
    y = topStart;

    if (isFirst) {
      // Top Royal Blue Header Band
      stream += "0.118 0.227 0.541 rg\n";
      stream += `0 ${pageHeight - 76} ${pageWidth} 76 re f\n`;
      // Gold accent bar
      stream += "0.980 0.800 0.082 rg\n";
      stream += `0 ${pageHeight - 80} ${pageWidth} 4 re f\n`;

      stream += "BT\n/F2 16 Tf\n1 1 1 rg\n";
      stream += `${marginLeft} ${pageHeight - 36} Td\n(${escapePdfString("UNIHELP CONSULTANTS — STUDENT APPLICATION DOSSIER")}) Tj\nET\n`;

      const subtitle = sanitizePdfText(
        `Prepared for ${studentName || "Student Applicant"}  |  Generated ${new Date().toLocaleDateString("en-US", {
          year: "numeric",
          month: "short",
          day: "numeric",
        })}`
      );
      stream += "BT\n/F1 9.5 Tf\n0.85 0.90 0.98 rg\n";
      stream += `${marginLeft} ${pageHeight - 56} Td\n(${escapePdfString(subtitle)}) Tj\nET\n`;
      y = pageHeight - 102;
    } else {
      stream += "0.94 0.96 0.98 rg\n";
      stream += `0 ${pageHeight - 34} ${pageWidth} 34 re f\n`;
      stream += "BT\n/F2 9 Tf\n0.118 0.227 0.541 rg\n";
      stream += `${marginLeft} ${pageHeight - 22} Td\n(${escapePdfString(
        sanitizePdfText(`UniHelp Consultants — Student Dossier: ${studentName}`)
      )}) Tj\nET\n`;
      y = pageHeight - 54;
    }
  };

  startNewPage(true);

  for (const item of lines) {
    const leading = item.size * 1.38;
    const indent = item.indent || 0;
    const maxChars = Math.max(36, Math.floor((pageWidth - marginLeft * 2 - indent) / (item.size * 0.52)));
    const wrapped = item.text === "" ? [""] : wrapText(item.text, maxChars);

    for (const line of wrapped) {
      if (y - leading < bottomLimit) {
        startNewPage(false);
      }
      if (line) {
        const font = item.bold ? "/F2" : "/F1";
        const [r, g, b] = item.color || [0.06, 0.09, 0.16];
        stream += `BT\n${font} ${item.size} Tf\n${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg\n`;
        stream += `${(marginLeft + indent).toFixed(1)} ${y.toFixed(1)} Td\n(${escapePdfString(line)}) Tj\nET\n`;
      }
      y -= leading;
    }
    if (item.spaceAfter) {
      y -= item.spaceAfter;
    }
  }

  if (stream) {
    pages.push(stream);
  }

  // Add page numbers at bottom
  const numberedPages = pages.map((content, idx) => {
    const footer = `Page ${idx + 1} of ${pages.length}  |  Confidential Counselor Dossier — UniHelp Consultants`;
    return (
      content +
      `0.88 0.90 0.94 RG\n0.6 w\n${marginLeft} 36 m ${pageWidth - marginLeft} 36 l S\n` +
      `BT\n/F1 8 Tf\n0.40 0.45 0.54 rg\n${marginLeft} 22 Td\n(${escapePdfString(footer)}) Tj\nET\n`
    );
  });

  // Assemble PDF 1.4 objects
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  const pageObjStart = 5;
  const pageIds: number[] = [];
  for (let i = 0; i < numberedPages.length; i++) {
    pageIds.push(pageObjStart + i * 2);
  }
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>\nendobj\n`
  );
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n"
  );
  objects.push(
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n"
  );

  numberedPages.forEach((pageContent, idx) => {
    const pageObjId = pageObjStart + idx * 2;
    const contentObjId = pageObjId + 1;
    const byteLength = new TextEncoder().encode(pageContent).length;
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${byteLength} >>\nstream\n${pageContent}endstream\nendobj\n`
    );
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += obj;
  }
  const xrefStart = new TextEncoder().encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: "application/pdf" });
}

export function downloadStudentDossierPdf(profile: StudentVaultProfileDetail): void {
  const ex = profile.extractedJson;
  const lines: PdfLine[] = [];

  const addSection = (title: string) => {
    lines.push({
      text: title.toUpperCase(),
      size: 11,
      bold: true,
      color: [0.118, 0.227, 0.541],
      spaceAfter: 3,
    });
  };

  const addKv = (label: string, value?: string | null) => {
    const clean = String(value || "").trim();
    lines.push({
      text: `${label}: ${clean || "Not provided"}`,
      size: 9.5,
      color: clean ? [0.06, 0.09, 0.16] : [0.45, 0.50, 0.58],
      indent: 6,
      spaceAfter: 1,
    });
  };

  // 1. Student Identity & Contact
  addSection("1. Student Identity & Contact Details");
  addKv("Full Name", ex.fullName || profile.fullName);
  addKv("Student Vault ID", profile.studentId);
  addKv("Vault Status", profile.status === "verified" ? "Verified" : "Draft");
  addKv("Email", ex.email || profile.email);
  addKv("Phone", ex.phone || profile.phone);
  addKv("Date of Birth", ex.dob);
  addKv("Nationality", ex.nationality);
  addKv("Passport Number", ex.passportNumber ? `${ex.passportNumber}${ex.passportExpiry ? ` (Exp: ${ex.passportExpiry})` : ""}` : "");
  addKv("National ID / CNIC", ex.nationalId);
  addKv("Address", [ex.address, ex.city, ex.postalCode, ex.country].filter(Boolean).join(", "));
  lines.push({ text: "", size: 6 });

  // 2. Academic & Language Summary
  addSection("2. Academic Profile & Target Program");
  addKv("Target Degree / Program", ex.targetDegree);
  addKv("Research Interests", ex.researchInterests);
  if (ex.mastersDegree || ex.mastersUniversity) {
    addKv(
      "Postgraduate / Master's",
      [ex.mastersDegree, ex.mastersUniversity, ex.mastersCgpa, ex.mastersDates].filter(Boolean).join(" | ")
    );
  }
  addKv(
    "Bachelor's Degree",
    [ex.bachelorDegree, ex.bachelorUniversity, ex.bachelorDates].filter(Boolean).join(" | ")
  );
  addKv("CGPA / Final Grade", [ex.cgpa, ex.creditHours, ex.eqfLevel].filter(Boolean).join(" | "));
  addKv("Thesis / Project", ex.thesisTitle);
  addKv("Intermediate (HSSC)", ex.highSchool);
  addKv("Matric (SSC)", ex.matricSsc);
  addKv("IELTS / English Score", [ex.ieltsOverall, ex.ieltsBands, ex.otherTestScores].filter(Boolean).join(" | "));
  if (ex.publications) {
    addKv("Publications", ex.publications.slice(0, 320));
  }
  lines.push({ text: "", size: 6 });

  // 3. Core Document Readiness Checklist
  const naSet = new Set((profile.naDocTypes || []).map((d) => String(d).toUpperCase()));
  const docMap = new Map<string, string[]>();
  for (const doc of profile.documents || []) {
    const key = String(doc.docType || "OTHER").toUpperCase();
    const list = docMap.get(key) || [];
    list.push(doc.fileName);
    docMap.set(key, list);
  }
  const readiness = profile.readiness;
  addSection(
    `3. Core Application Document Readiness (${readiness ? `${readiness.readyCount}/${readiness.applicableCount}` : `${profile.documents.length} files`})`
  );
  const allChecklistSlots: Array<{ id: string; label: string }> = [
    ...CORE_APPLICATION_DOC_TYPES.map((slot) => ({
      id: slot as string,
      label: VAULT_DOC_TYPE_META[slot].label,
    })),
    ...(profile.customDocSlots || []).map((cs) => ({
      id: cs.id.toUpperCase(),
      label: cs.label,
    })),
  ];
  for (const slot of allChecklistSlots) {
    const files = docMap.get(slot.id) || [];
    const statusText = files.length > 0
      ? `[UPLOADED] ${files.join(", ")}`
      : naSet.has(slot.id)
      ? "[NOT APPLICABLE]"
      : "[MISSING]";
    lines.push({
      text: `- ${slot.label}: ${statusText}`,
      size: 9.2,
      color:
        files.length > 0
          ? [0.02, 0.45, 0.25]
          : naSet.has(slot.id)
          ? [0.42, 0.46, 0.54]
          : [0.75, 0.12, 0.22],
      indent: 6,
      spaceAfter: 1,
    });
  }
  lines.push({ text: "", size: 6 });

  // 4. Applications Forwarded Tracker
  const apps = profile.applicationLogs || [];
  addSection(`4. University Applications Tracker (${apps.length})`);
  if (apps.length === 0) {
    lines.push({
      text: "No university applications logged yet.",
      size: 9.5,
      color: [0.45, 0.50, 0.58],
      indent: 6,
      spaceAfter: 3,
    });
  } else {
    for (const app of apps) {
      const header = `${app.university}${app.program ? ` — ${app.program}` : ""}  [${app.status}]`;
      const metaParts = [
        app.country ? `Country: ${app.country}` : "",
        app.intake ? `Intake: ${app.intake}` : "",
        app.portalType ? `Portal: ${app.portalType}` : "",
        app.deadline ? `Deadline: ${app.deadline}` : "",
      ].filter(Boolean);
      lines.push({ text: `* ${header}`, size: 9.5, bold: true, indent: 6 });
      if (metaParts.length > 0) {
        lines.push({
          text: metaParts.join("  |  "),
          size: 8.8,
          color: [0.35, 0.40, 0.48],
          indent: 14,
          spaceAfter: app.notes ? 1 : 3,
        });
      }
      if (app.notes) {
        lines.push({
          text: `Notes: ${app.notes}`,
          size: 8.8,
          color: [0.25, 0.30, 0.38],
          indent: 14,
          spaceAfter: 3,
        });
      }
    }
  }
  lines.push({ text: "", size: 6 });

  // 5. Visa & Post-Admit Milestones
  const milestones = profile.visaMilestones || [false, false, false, false];
  const doneCount = milestones.filter(Boolean).length;
  addSection(`5. Visa & Post-Admit Milestone Readiness (${Math.round((doneCount / 4) * 100)}%)`);
  VISA_MILESTONE_LABELS.forEach((label, idx) => {
    const done = Boolean(milestones[idx]);
    lines.push({
      text: `${done ? "[DONE]" : "[PENDING]"}  ${label}`,
      size: 9.2,
      color: done ? [0.02, 0.45, 0.25] : [0.40, 0.45, 0.54],
      indent: 6,
      spaceAfter: 1,
    });
  });
  lines.push({ text: "", size: 6 });

  // 6. Recent Case Timeline & Notes
  const timeline = (profile.timeline || []).slice(0, 12);
  if (timeline.length > 0) {
    addSection(`6. Recent Case Timeline & Counselor Notes (${timeline.length})`);
    for (const item of timeline) {
      const dateStr = item.createdAt
        ? new Date(item.createdAt).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })
        : "";
      lines.push({
        text: `[${item.tag}] ${dateStr}: ${item.text}`,
        size: 9,
        color: [0.15, 0.20, 0.28],
        indent: 6,
        spaceAfter: 2,
      });
    }
  }

  const blob = buildPdfBlob(lines, ex.fullName || profile.fullName);
  const url = URL.createObjectURL(blob);
  const safeSlug = (ex.fullName || profile.fullName || profile.studentId || "Student")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
  const a = document.createElement("a");
  a.href = url;
  a.download = `UniHelp_Dossier_${safeSlug}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
