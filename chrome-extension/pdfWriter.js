(() => {
  /**
   * Zero-dependency pure-JS PDF 1.4 generator for clean A4 Statement of Purpose / Motivation Letter PDFs.
   * Uses standard built-in Type1 Helvetica & Helvetica-Bold fonts (universally supported by all PDF readers & portals).
   */

  function sanitizeWinAnsi(text) {
    return String(text || "")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\u2026/g, "...")
      .replace(/\u00A0/g, " ")
      .replace(/[^\x20-\x7E\n\r]/g, (ch) => {
        const code = ch.charCodeAt(0);
        if (code >= 0xa0 && code <= 0xff) return ch;
        return " ";
      });
  }

  function escapePdfString(str) {
    return str.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  }

  function wrapParagraph(text, maxCharsPerLine) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const lines = [];
    let current = "";
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxCharsPerLine) {
        current += " " + word;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function encodeLatin1ToBase64(str) {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      bytes[i] = str.charCodeAt(i) & 0xff;
    }
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return {
      base64Data: btoa(binary),
      byteLength: bytes.length,
    };
  }

  function createSopPdfBase64({ title, subtitle, bodyText, studentName }) {
    const cleanTitle = sanitizeWinAnsi(title || "Statement of Purpose").trim();
    const cleanSubtitle = sanitizeWinAnsi(subtitle || "").trim();
    const cleanStudent = sanitizeWinAnsi(studentName || "").trim();
    const cleanBody = sanitizeWinAnsi(bodyText || "").replace(/\r\n/g, "\n");

    // A4 dimensions in points: 595 x 842
    const pageWidth = 595;
    const pageHeight = 842;
    const marginX = 56;
    const topY = 786;
    const bottomY = 62;

    // Build structured lines with font/size metadata
    const renderLines = [];
    if (cleanTitle) {
      for (const l of wrapParagraph(cleanTitle, 56)) {
        renderLines.push({ text: l, font: "F2", size: 15, leading: 20, color: "0.118 0.227 0.541" });
      }
    }
    if (cleanSubtitle) {
      for (const l of wrapParagraph(cleanSubtitle, 78)) {
        renderLines.push({ text: l, font: "F1", size: 10, leading: 14, color: "0.39 0.45 0.55" });
      }
    }
    if (cleanStudent) {
      renderLines.push({
        text: `Applicant: ${cleanStudent}`,
        font: "F2",
        size: 10.5,
        leading: 16,
        color: "0.06 0.09 0.16",
      });
    }
    renderLines.push({ rule: true, leading: 14 });

    const paragraphs = cleanBody.split(/\n\s*\n/);
    for (const para of paragraphs) {
      const subLines = para.split("\n");
      for (const sub of subLines) {
        const trimmed = sub.trim();
        if (!trimmed) continue;
        for (const wrapped of wrapParagraph(trimmed, 84)) {
          renderLines.push({
            text: wrapped,
            font: "F1",
            size: 11,
            leading: 16,
            color: "0.08 0.11 0.18",
          });
        }
      }
      renderLines.push({ spacer: true, leading: 9 });
    }

    // Paginate renderLines
    const pages = [];
    let currentOps = [];
    let cursorY = topY;

    function flushPage() {
      if (currentOps.length > 0) {
        pages.push(currentOps.join("\n"));
        currentOps = [];
      }
      cursorY = topY;
    }

    for (const item of renderLines) {
      if (cursorY - item.leading < bottomY) {
        flushPage();
      }
      if (item.spacer) {
        cursorY -= item.leading;
        continue;
      }
      if (item.rule) {
        const ruleY = cursorY - 2;
        currentOps.push(
          `0.88 0.91 0.94 RG 0.8 w ${marginX} ${ruleY.toFixed(1)} m ${(pageWidth - marginX).toFixed(1)} ${ruleY.toFixed(1)} l S`
        );
        cursorY -= item.leading;
        continue;
      }
      const escaped = escapePdfString(item.text);
      currentOps.push(
        `BT /${item.font} ${item.size} Tf ${item.color} rg 1 0 0 1 ${marginX} ${cursorY.toFixed(1)} Tm (${escaped}) Tj ET`
      );
      cursorY -= item.leading;
    }
    flushPage();

    if (pages.length === 0) {
      pages.push(`BT /F1 11 Tf 0 0 0 rg 1 0 0 1 ${marginX} ${topY} Tm (Statement of Purpose) Tj ET`);
    }

    // Add subtle page footer numbers when multi-page
    const totalPages = pages.length;
    const finalizedStreams = pages.map((ops, idx) => {
      const footer = `BT /F1 9 Tf 0.45 0.50 0.58 rg 1 0 0 1 ${marginX} 34 Tm (Page ${idx + 1} of ${totalPages}) Tj ET`;
      return `${ops}\n${footer}`;
    });

    // Assemble PDF objects:
    // 1: Catalog, 2: Pages, 3: Helvetica (F1), 4: Helvetica-Bold (F2), then pairs of (Page, Content)
    const objects = [];
    const pageObjNums = [];
    const firstPageObjNum = 5;

    for (let i = 0; i < finalizedStreams.length; i++) {
      pageObjNums.push(firstPageObjNum + i * 2);
    }

    objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj`);
    objects.push(
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>\nendobj`
    );
    objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj`);
    objects.push(
      `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj`
    );

    for (let i = 0; i < finalizedStreams.length; i++) {
      const pageNum = firstPageObjNum + i * 2;
      const contentNum = pageNum + 1;
      const stream = finalizedStreams[i];
      objects.push(
        `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj`
      );
      objects.push(
        `${contentNum} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`
      );
    }

    let pdf = "%PDF-1.4\n";
    const offsets = [0];
    for (const obj of objects) {
      offsets.push(pdf.length);
      pdf += obj + "\n";
    }

    const xrefStart = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += "0000000000 65535 f \n";
    for (let i = 1; i < offsets.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }

    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

    return encodeLatin1ToBase64(pdf);
  }

  window.UniHelpPdfWriter = {
    createSopPdfBase64,
  };
})();
