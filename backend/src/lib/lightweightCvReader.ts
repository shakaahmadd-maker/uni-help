import zlib from "zlib";
import {
  ExtractedStudentProfile,
  EMPTY_EXTRACTED_PROFILE,
  normalizeExtractedJson,
} from "./vaultTypes.js";

export interface QuickReadDocumentInput {
  docType: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface QuickReadResult {
  extractedProfile: ExtractedStudentProfile;
  documentsProcessed: number;
  fieldsExtracted: number;
  fieldsUpdated: string[];
  skippedScannedFiles: string[];
}

// ============================================================
// 1. LIGHTWEIGHT PURE-TS PDF TEXT EXTRACTOR (ZERO EXTERNAL DEPS)
// Supports FlateDecode streams, ToUnicode CMaps (bfchar/bfrange),
// visual (Y, X) sorting for Europass/Cairo/Word PDFs, and ligatures.
// ============================================================

function decodeUnicodeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length === 0) return "";
  let out = "";
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    if (chunk.length < 4) break;
    const code = parseInt(chunk, 16);
    if (code === 0xfb00) out += "ff";
    else if (code === 0xfb01) out += "fi";
    else if (code === 0xfb02) out += "fl";
    else if (code === 0xfb03) out += "ffi";
    else if (code === 0xfb04) out += "ffl";
    else if (code === 0x2018 || code === 0x2019) out += "'";
    else if (code === 0x201c || code === 0x201d) out += '"';
    else if (code === 0x00a0) out += " ";
    else if (code >= 32 || code === 10 || code === 9) out += String.fromCharCode(code);
  }
  return out;
}

function parseCMap(cmapText: string): Map<string, string> {
  const map = new Map<string, string>();

  const charBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of charBlocks) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const src = m[1].toLowerCase();
      const decoded = decodeUnicodeHex(m[2]);
      if (decoded) map.set(src, decoded);
    }
  }

  const rangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of rangeBlocks) {
    for (const m of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/g
    )) {
      const start = parseInt(m[1], 16);
      const end = parseInt(m[2], 16);
      const keyLen = m[1].length;
      if (end < start || end - start > 1024) continue;

      if (m[3]) {
        let code = parseInt(m[3], 16);
        for (let k = start; k <= end; k++, code++) {
          const hexKey = k.toString(16).padStart(keyLen, "0");
          const val = decodeUnicodeHex(code.toString(16).padStart(4, "0"));
          if (val) map.set(hexKey, val);
        }
      } else if (m[4]) {
        const items = [...m[4].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]);
        for (let k = start; k <= end && k - start < items.length; k++) {
          const hexKey = k.toString(16).padStart(keyLen, "0");
          const val = decodeUnicodeHex(items[k - start]);
          if (val) map.set(hexKey, val);
        }
      }
    }
  }

  return map;
}

function inflatePdfObjectStream(body: string): string | null {
  // Never waste CPU trying to parse embedded raster images or huge binary fonts
  if (/\/Subtype\s*\/Image\b/.test(body)) return null;

  const streamStartIdx = body.indexOf("stream");
  if (streamStartIdx === -1) return null;
  let dataStart = streamStartIdx + 6;
  if (body[dataStart] === "\r" && body[dataStart + 1] === "\n") dataStart += 2;
  else if (body[dataStart] === "\n" || body[dataStart] === "\r") dataStart += 1;

  const streamEndIdx = body.lastIndexOf("endstream");
  if (streamEndIdx === -1 || streamEndIdx <= dataStart) return null;

  const rawSlice = body.slice(dataStart, streamEndIdx).replace(/\r?\n$/, "");
  if (rawSlice.length > 1_500_000) return null;

  if (/\/FlateDecode\b/.test(body)) {
    try {
      return zlib.inflateSync(Buffer.from(rawSlice, "latin1")).toString("latin1");
    } catch {
      try {
        return zlib.inflateRawSync(Buffer.from(rawSlice, "latin1")).toString("latin1");
      } catch {
        return null;
      }
    }
  }
  return rawSlice;
}

function normalizeLigaturesAndGlyphs(text: string): string {
  return text
    .replace(/\ufb00/g, "ff")
    .replace(/\ufb01/g, "fi")
    .replace(/\ufb02/g, "fl")
    .replace(/\ufb03/g, "ffi")
    .replace(/\ufb04/g, "ffl")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00a0/g, " ");
}

export function extractTextFromPdfBuffer(buffer: Buffer): string {
  const str = buffer.toString("latin1");
  const objs = new Map<string, string>();
  const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)\bendobj\b/g;
  let om: RegExpExecArray | null;
  while ((om = objRe.exec(str)) !== null) {
    objs.set(om[1], om[2]);
  }

  // 1. Collect Font -> ToUnicode CMap mappings
  const fontIdToCMap = new Map<string, Map<string, string>>();
  for (const [id, body] of objs.entries()) {
    const tu = body.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
    if (tu && objs.has(tu[1])) {
      const cmapStr = inflatePdfObjectStream(objs.get(tu[1])!);
      if (cmapStr) {
        const parsed = parseCMap(cmapStr);
        if (parsed.size > 0) fontIdToCMap.set(id, parsed);
      }
    }
  }

  const aliasToCMap = new Map<string, Map<string, string>>();
  for (const [, body] of objs.entries()) {
    for (const fm of body.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
      for (const entry of fm[1].matchAll(/\/([^\s/<>]+)\s+(\d+)\s+0\s+R/g)) {
        const alias = entry[1];
        const refId = entry[2];
        if (fontIdToCMap.has(refId)) {
          aliasToCMap.set(alias, fontIdToCMap.get(refId)!);
        }
      }
    }
  }

  const fallbackCMap = new Map<string, string>();
  for (const map of fontIdToCMap.values()) {
    for (const [k, v] of map.entries()) {
      if (!fallbackCMap.has(k)) fallbackCMap.set(k, v);
    }
  }

  // 2. Discover page content stream ordering via /Type /Page objects
  const orderedContentObjIds: string[] = [];
  const seenContentIds = new Set<string>();
  for (const [, body] of objs.entries()) {
    if (/\/Type\s*\/Page\b(?!s)/.test(body)) {
      const single = body.match(/\/Contents\s+(\d+)\s+0\s+R/);
      if (single && objs.has(single[1]) && !seenContentIds.has(single[1])) {
        seenContentIds.add(single[1]);
        orderedContentObjIds.push(single[1]);
      } else {
        const arrMatch = body.match(/\/Contents\s*\[([\s\S]*?)\]/);
        if (arrMatch) {
          for (const ref of arrMatch[1].matchAll(/(\d+)\s+0\s+R/g)) {
            if (objs.has(ref[1]) && !seenContentIds.has(ref[1])) {
              seenContentIds.add(ref[1]);
              orderedContentObjIds.push(ref[1]);
            }
          }
        }
      }
    }
  }

  // Fallback if /Page objects weren't matched
  if (orderedContentObjIds.length === 0) {
    for (const [id] of objs.entries()) {
      orderedContentObjIds.push(id);
    }
  }

  const decodeHex = (hex: string, cmap: Map<string, string> | null): string => {
    const clean = hex.replace(/\s+/g, "").toLowerCase();
    const map = cmap && cmap.size > 0 ? cmap : fallbackCMap;
    let keyLen = 2;
    if (map.size > 0) {
      const firstKey = map.keys().next().value;
      if (firstKey) keyLen = firstKey.length;
    }
    let out = "";
    for (let i = 0; i < clean.length; i += keyLen) {
      const chunk = clean.slice(i, i + keyLen);
      if (map.has(chunk)) {
        out += map.get(chunk)!;
      } else if (keyLen === 2 && chunk.length === 2) {
        const code = parseInt(chunk, 16);
        if (code >= 32 && code <= 126) out += String.fromCharCode(code);
      } else if (keyLen === 4 && chunk.length === 4) {
        const code = parseInt(chunk, 16);
        if (code >= 32 && code <= 126) out += String.fromCharCode(code);
      }
    }
    return out;
  };

  const decodeLiteral = (lit: string, cmap: Map<string, string> | null): string => {
    const bytes: number[] = [];
    for (let i = 0; i < lit.length; i++) {
      if (lit[i] === "\\" && i + 1 < lit.length) {
        const next = lit[++i];
        if (next === "n") bytes.push(10);
        else if (next === "r") bytes.push(13);
        else if (next === "t") bytes.push(9);
        else if (next === "(" || next === ")" || next === "\\") bytes.push(next.charCodeAt(0));
        else if (/[0-7]/.test(next)) {
          let oct = next;
          if (/[0-7]/.test(lit[i + 1] || "")) oct += lit[++i];
          if (/[0-7]/.test(lit[i + 1] || "")) oct += lit[++i];
          bytes.push(parseInt(oct, 8));
        } else {
          bytes.push(next.charCodeAt(0));
        }
      } else {
        bytes.push(lit.charCodeAt(i) & 0xff);
      }
    }

    if (cmap && cmap.size > 0) {
      const firstKey = cmap.keys().next().value;
      const step = firstKey && firstKey.length === 4 ? 2 : 1;
      let out = "";
      for (let i = 0; i < bytes.length; i += step) {
        const hex =
          step === 2
            ? (((bytes[i] || 0) << 8) | (bytes[i + 1] || 0)).toString(16).padStart(4, "0")
            : bytes[i].toString(16).padStart(2, "0");
        if (cmap.has(hex)) {
          out += cmap.get(hex)!;
        } else if (bytes[i] >= 32 && bytes[i] <= 126) {
          out += String.fromCharCode(bytes[i]);
        }
      }
      return out;
    }

    return bytes.map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : " ")).join("");
  };

  const pageOutputs: string[] = [];

  for (const objId of orderedContentObjIds) {
    const body = objs.get(objId);
    if (!body) continue;
    const content = inflatePdfObjectStream(body);
    if (!content || !content.includes("BT") || (!content.includes("Tj") && !content.includes("TJ"))) {
      continue;
    }

    // Detect Cairo / wkhtmltopdf top-down Y flip (`1 0 0 -1 0 841 cm`)
    const isFlippedY = /1\s+0\s+0\s+-1\s+0\s+[\d.]+\s+cm/.test(content.slice(0, 200));

    interface PositionedSpan {
      y: number;
      x: number;
      seq: number;
      text: string;
    }

    const spans: PositionedSpan[] = [];
    let seq = 0;
    let currentCMap: Map<string, string> | null = null;

    const btBlocks = content.matchAll(/BT\b([\s\S]*?)\bET\b/g);
    for (const blk of btBlocks) {
      const b = blk[1];
      let curX = 0;
      let curY = 0;
      let tmD = 1;
      let chunk = "";
      let chunkX = 0;
      let chunkY = 0;

      const flushChunk = () => {
        const cleaned = normalizeLigaturesAndGlyphs(chunk).replace(/\s+/g, " ").trim();
        if (cleaned) {
          spans.push({ y: chunkY, x: chunkX, seq: seq++, text: cleaned });
        }
        chunk = "";
      };

      const tokenRe =
        /\/([^\s/<>]+)\s+[\d.]+\s+Tf|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|(-?[\d.]+)\s+(-?[\d.]+)\s+T[dD]|T\*|\[((?:[^\]\\]|\\.|(?:\((?:[^()\\]|\\.)*\)))*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*Tj|<([0-9a-fA-F\s]+)>\s*Tj/g;

      let tm: RegExpExecArray | null;
      while ((tm = tokenRe.exec(b)) !== null) {
        if (tm[1]) {
          currentCMap = aliasToCMap.get(tm[1]) || currentCMap;
        } else if (tm[6] !== undefined && tm[7] !== undefined) {
          // Absolute text matrix Tm: a b c d e f Tm
          const nextD = parseFloat(tm[5]);
          const nextX = parseFloat(tm[6]);
          const nextY = parseFloat(tm[7]);
          if (chunk.trim() && (Math.abs(nextY - curY) > 2.0 || Math.abs(nextX - curX) > 40)) {
            flushChunk();
          }
          tmD = Number.isFinite(nextD) && nextD !== 0 ? nextD : 1;
          curX = nextX;
          curY = nextY;
          if (!chunk) {
            chunkX = nextX;
            chunkY = nextY;
          }
        } else if (tm[8] !== undefined && tm[9] !== undefined) {
          const dx = parseFloat(tm[8]);
          const dy = parseFloat(tm[9]);
          const stepY = dy * tmD;
          if (Math.abs(stepY) > 2.0) {
            flushChunk();
          } else if (dx > 6 && chunk && !chunk.endsWith(" ")) {
            chunk += " ";
          }
          curX += dx;
          curY += stepY;
          if (!chunk) {
            chunkX = curX;
            chunkY = curY;
          }
        } else if (tm[0] === "T*") {
          flushChunk();
          curY += (isFlippedY ? 12 : -12) * Math.sign(tmD || 1);
          chunkX = curX;
          chunkY = curY;
        } else if (tm[10] !== undefined) {
          if (!chunk) {
            chunkX = curX;
            chunkY = curY;
          }
          const arr = tm[10];
          const itemRe = /\(((?:[^()\\]|\\.)*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
          let im: RegExpExecArray | null;
          while ((im = itemRe.exec(arr)) !== null) {
            if (im[1] !== undefined) chunk += decodeLiteral(im[1], currentCMap);
            else if (im[2] !== undefined) chunk += decodeHex(im[2], currentCMap);
            else if (im[3] !== undefined && parseFloat(im[3]) < -160) chunk += " ";
          }
        } else if (tm[11] !== undefined) {
          if (!chunk) {
            chunkX = curX;
            chunkY = curY;
          }
          chunk += decodeLiteral(tm[11], currentCMap);
        } else if (tm[12] !== undefined) {
          if (!chunk) {
            chunkX = curX;
            chunkY = curY;
          }
          chunk += decodeHex(tm[12], currentCMap);
        }
      }
      flushChunk();
    }

    if (spans.length === 0) continue;

    // Sort spans into visual top-to-bottom, left-to-right reading order
    spans.sort((a, b) => {
      const yDiff = isFlippedY ? a.y - b.y : b.y - a.y;
      if (Math.abs(yDiff) > 4.0) return yDiff;
      const xDiff = a.x - b.x;
      if (Math.abs(xDiff) > 2) return xDiff;
      return a.seq - b.seq;
    });

    // Group spans sharing the same visual line (within 4.0pt)
    const lines: string[] = [];
    let currentLine: PositionedSpan[] = [];
    for (const sp of spans) {
      if (currentLine.length === 0) {
        currentLine.push(sp);
      } else {
        const refY = currentLine[0].y;
        if (Math.abs(sp.y - refY) <= 4.0) {
          currentLine.push(sp);
        } else {
          currentLine.sort((a, b) => a.x - b.x);
          lines.push(currentLine.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim());
          currentLine = [sp];
        }
      }
    }
    if (currentLine.length > 0) {
      currentLine.sort((a, b) => a.x - b.x);
      lines.push(currentLine.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim());
    }

    pageOutputs.push(lines.filter(Boolean).join("\n"));
  }

  return pageOutputs.join("\n").trim();
}

// ============================================================
// 2. LIGHTWEIGHT PURE-TS DOCX TEXT EXTRACTOR (ZIP + XML)
// ============================================================
export function extractTextFromDocxBuffer(buffer: Buffer): string {
  // Scan ZIP Local File Headers (PK\x03\x04) to locate word/document.xml
  let offset = 0;
  while (offset + 30 < buffer.length) {
    if (
      buffer[offset] === 0x50 &&
      buffer[offset + 1] === 0x4b &&
      buffer[offset + 2] === 0x03 &&
      buffer[offset + 3] === 0x04
    ) {
      const compressionMethod = buffer.readUInt16LE(offset + 8);
      const compressedSize = buffer.readUInt32LE(offset + 18);
      const fileNameLen = buffer.readUInt16LE(offset + 26);
      const extraLen = buffer.readUInt16LE(offset + 28);
      const nameStart = offset + 30;
      const fileName = buffer.toString("utf8", nameStart, nameStart + fileNameLen);
      const dataStart = nameStart + fileNameLen + extraLen;

      if (fileName === "word/document.xml") {
        let dataEnd = compressedSize > 0 ? dataStart + compressedSize : buffer.length;
        if (compressedSize === 0) {
          const nextSig = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart);
          const nextCd = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dataStart);
          const candidates = [nextSig, nextCd].filter((i) => i > dataStart);
          if (candidates.length > 0) dataEnd = Math.min(...candidates);
        }
        const slice = buffer.subarray(dataStart, dataEnd);
        let xml = "";
        if (compressionMethod === 0) {
          xml = slice.toString("utf8");
        } else if (compressionMethod === 8) {
          try {
            xml = zlib.inflateRawSync(slice).toString("utf8");
          } catch {
            return "";
          }
        }
        return xml
          .replace(/<w:tab\/>/g, " ")
          .replace(/<w:br\/>/g, "\n")
          .replace(/<\/w:p>/g, "\n")
          .replace(/<\/w:tr>/g, "\n")
          .replace(/<\/w:tc>/g, " | ")
          .replace(/<[^>]+>/g, "")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#39;|&apos;/g, "'")
          .replace(/[ \t]+/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
      }

      if (compressedSize > 0) {
        offset = dataStart + compressedSize;
      } else {
        offset = dataStart;
      }
    } else {
      offset++;
    }
  }
  return "";
}

export function extractRawTextFromDocument(doc: QuickReadDocumentInput): string {
  const mime = (doc.mimeType || "").toLowerCase().split(";")[0].trim();
  const ext = (doc.fileName || "").toLowerCase();

  if (mime === "application/pdf" || ext.endsWith(".pdf")) {
    return extractTextFromPdfBuffer(doc.buffer);
  }
  if (
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ext.endsWith(".docx")
  ) {
    return extractTextFromDocxBuffer(doc.buffer);
  }
  if (mime === "text/plain" || ext.endsWith(".txt")) {
    return doc.buffer.toString("utf-8").trim();
  }
  return "";
}

// ============================================================
// 3. EUROPASS + INTERNATIONAL ADMISSIONS CV STRUCTURED PARSER
// ============================================================

const MONTH_MAP: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

function normalizeDateToIso(raw: string): string {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;

  const dmyText = clean.match(/^(\d{1,2})[\s/-]+([A-Za-z]+)[\s,/-]+(\d{4})$/);
  if (dmyText) {
    const m = MONTH_MAP[dmyText[2].toLowerCase()];
    if (m) return `${dmyText[3]}-${m}-${dmyText[1].padStart(2, "0")}`;
  }

  const mdyText = clean.match(/^([A-Za-z]+)[\s]+(\d{1,2})[\s,]+(\d{4})$/);
  if (mdyText) {
    const m = MONTH_MAP[mdyText[1].toLowerCase()];
    if (m) return `${mdyText[3]}-${m}-${mdyText[2].padStart(2, "0")}`;
  }

  const dmyNum = clean.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dmyNum) {
    return `${dmyNum[3]}-${dmyNum[2].padStart(2, "0")}-${dmyNum[1].padStart(2, "0")}`;
  }

  return clean;
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

type SectionKey =
  | "HEADER"
  | "ABOUT_ME"
  | "EDUCATION"
  | "WORK"
  | "LANGUAGES"
  | "PUBLICATIONS"
  | "HONOURS"
  | "CERTIFICATIONS"
  | "CONFERENCES"
  | "VOLUNTEERING"
  | "SKILLS"
  | "RECOMMENDATIONS"
  | "ACHIEVEMENTS";

const SECTION_HEADING_PATTERNS: Array<{ key: SectionKey; pattern: RegExp }> = [
  { key: "ABOUT_ME", pattern: /^(?:ABOUT\s+ME|PROFILE|PERSONAL\s+STATEMENT|CAREER\s+OBJECTIVE|SUMMARY)$/i },
  { key: "EDUCATION", pattern: /^(?:EDUCATION\s+AND\s+TRAINING|EDUCATION|ACADEMIC\s+BACKGROUND|QUALIFICATIONS)$/i },
  { key: "WORK", pattern: /^(?:WORK\s+EXPERIENCE|EMPLOYMENT\s+HISTORY|PROFESSIONAL\s+EXPERIENCE|EXPERIENCE)$/i },
  { key: "LANGUAGES", pattern: /^(?:LANGUAGE\s+SKILLS?|LANGUAGES)$/i },
  { key: "PUBLICATIONS", pattern: /^(?:PUBLICATIONS?|RESEARCH\s+PUBLICATIONS?|RESEARCH\s+OUTPUT)$/i },
  { key: "HONOURS", pattern: /^(?:HONOURS?\s+AND\s+AWARDS?|AWARDS?\s+AND\s+HONOURS?|SCHOLARSHIPS?\s+AND\s+AWARDS?|AWARDS?)$/i },
  { key: "CERTIFICATIONS", pattern: /^(?:CERTIFICATIONS?|CERTIFICATES?|COURSES?\s+AND\s+CERTIFICATIONS?|LICENSES?\s+AND\s+CERTIFICATIONS?)$/i },
  { key: "CONFERENCES", pattern: /^(?:CONFERENCES?\s+AND\s+SEMINARS?|CONFERENCES?|SEMINARS?\s+AND\s+WORKSHOPS?|WORKSHOPS?)$/i },
  { key: "VOLUNTEERING", pattern: /^(?:VOLUNTEERING|VOLUNTEER\s+EXPERIENCE|EXTRACURRICULAR\s+ACTIVITIES?|COMMUNITY\s+SERVICE)$/i },
  { key: "SKILLS", pattern: /^(?:SKILLS?|TECHNICAL\s+AND\s+SOFT\s+SKILLS?|CORE\s+COMPETENCIES)$/i },
  { key: "RECOMMENDATIONS", pattern: /^(?:RECOMMENDATIONS?|REFERENCES?|REFEREES?)$/i },
  { key: "ACHIEVEMENTS", pattern: /^(?:OTHER\s+ACHIEVEMENTS?|ACHIEVEMENTS?|PROJECTS?|NOTABLE\s+PROJECTS?)$/i },
];

function detectSectionHeading(line: string): SectionKey | null {
  const cleaned = line
    .replace(/^[\u2022•·\-–—*]+\s*/, "")
    .replace(/:$/, "")
    .trim();
  if (!cleaned || cleaned.length > 52) return null;
  for (const item of SECTION_HEADING_PATTERNS) {
    if (item.pattern.test(cleaned)) return item.key;
  }
  return null;
}

function splitIntoSections(rawText: string): Record<SectionKey, string[]> {
  const sections: Record<SectionKey, string[]> = {
    HEADER: [],
    ABOUT_ME: [],
    EDUCATION: [],
    WORK: [],
    LANGUAGES: [],
    PUBLICATIONS: [],
    HONOURS: [],
    CERTIFICATIONS: [],
    CONFERENCES: [],
    VOLUNTEERING: [],
    SKILLS: [],
    RECOMMENDATIONS: [],
    ACHIEVEMENTS: [],
  };

  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0 && !/^europass$/i.test(l));

  let current: SectionKey = "HEADER";
  for (const line of rawLines) {
    const heading = detectSectionHeading(line);
    if (heading) {
      current = heading;
      continue;
    }
    sections[current].push(line);
  }
  return sections;
}

function cleanBullets(lines: string[]): string {
  return lines
    .map((l) => l.replace(/^[\u2022•·\-–—*]\s*/, "• ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function parseHeaderFields(headerLines: string[], fullText: string, out: Partial<ExtractedStudentProfile>) {
  const headerBlob = headerLines.join("\n");

  const firstLine = headerLines.find(
    (l) =>
      !/^(date of birth|place of birth|nationality|gender|phone|email|passport|id card|cnic|address|europass)/i.test(
        l
      ) &&
      !l.includes("@") &&
      l.length >= 3 &&
      l.length <= 70
  );
  if (firstLine) {
    const cleanName = firstLine.replace(/\|.*$/, "").trim();
    if (cleanName && /^[A-Za-z][A-Za-z.\s'-]{2,60}$/.test(cleanName)) {
      out.fullName = cleanName;
      const parts = cleanName.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        out.surname = parts[parts.length - 1];
        out.givenNames = parts.slice(0, -1).join(" ");
      } else {
        out.givenNames = cleanName;
      }
    }
  }

  const dobMatch = headerBlob.match(/Date of birth:\s*([^|\n]+?)(?=\s*(?:Place of birth:|Nationality:|Gender:|\||$))/i);
  if (dobMatch) out.dob = normalizeDateToIso(dobMatch[1].trim());

  const pobMatch = headerBlob.match(/Place of birth:\s*([^|\n]+?)(?=\s*(?:Nationality:|Gender:|Phone|\||$))/i);
  if (pobMatch) out.placeOfBirth = pobMatch[1].trim();

  const natMatch = headerBlob.match(/Nationality:\s*([^|\n]+?)(?=\s*(?:Gender:|Phone|Email|\||$))/i);
  if (natMatch) out.nationality = natMatch[1].trim();

  const genderMatch = headerBlob.match(/Gender:\s*(Male|Female|Non-binary|Other)/i);
  if (genderMatch) out.gender = toTitleCase(genderMatch[1]);

  const phoneMatch =
    headerBlob.match(/Phone(?:\s*number)?:\s*([^|\n]+?)(?=\s*(?:Email|Passport|ID Card|Address|\||$))/i) ||
    fullText.match(/(\+?\(?\d{2,3}\)?[\s-]?\d{3}[\s-]?\d{6,8})/);
  if (phoneMatch) {
    out.phone = phoneMatch[1].replace(/\((?:Mobile|Home|Work)\)/gi, "").trim();
  }

  const emailMatch =
    headerBlob.match(/Email(?:\s*address)?:\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i) ||
    headerBlob.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (emailMatch) out.email = emailMatch[1].trim().toLowerCase();

  const passportMatch = headerBlob.match(
    /Passport(?:\s*(?:No|Number))?:\s*([A-Z0-9]{5,15})(?:\s*\(\s*Expiry:\s*([^)]+)\))?/i
  );
  if (passportMatch) {
    out.passportNumber = passportMatch[1].trim().toUpperCase();
    if (passportMatch[2]) {
      out.passportExpiry = normalizeDateToIso(passportMatch[2].trim());
    }
  }

  const idCardMatch = headerBlob.match(/(?:ID Card|CNIC|National ID):\s*([0-9A-Z-]{5,25})/i);
  if (idCardMatch) out.nationalId = idCardMatch[1].trim();

  const fatherMatch = fullText.match(/Father(?:'s)?\s*Name:\s*([A-Za-z.\s'-]{3,60})/i);
  if (fatherMatch) out.fatherName = fatherMatch[1].trim();

  const motherMatch = fullText.match(/Mother(?:'s)?\s*Name:\s*([A-Za-z.\s'-]{3,60})/i);
  if (motherMatch) out.motherName = motherMatch[1].trim();

  // Extract residential Address cleanly (do NOT match "Email address:")
  const addrMatch =
    headerBlob.match(/(?:^|\n|\|)\s*Address:\s*([\s\S]+?\((?:Home|Work|Permanent)\))/i) ||
    headerBlob.match(/(?:^|\n|\|)\s*Address:\s*([^\n]+(?:\n[^\n]{1,65})?)/i);
  if (addrMatch) {
    const cleanAddr = addrMatch[1]
      .replace(/\s*\((?:Home|Work|Permanent)\)\s*/gi, "")
      .replace(/\n+/g, ", ")
      .replace(/,\s*,/g, ",")
      .replace(/\s+/g, " ")
      .trim();
    out.address = cleanAddr;

    // Postal code inside address (typically 5 digits e.g. 19200, 19060)
    const postalMatch = cleanAddr.match(/\b(\d{5,6})\b/) || cleanAddr.match(/,\s*(\d{4})\s*,/);
    if (postalMatch) out.postalCode = postalMatch[1];

    const parts = cleanAddr
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      if (/^[A-Za-z\s]{3,35}$/.test(last)) {
        out.country = last;
        const prev = parts[parts.length - 2];
        if (prev && !/^\d+$/.test(prev) && prev.length <= 40) {
          out.city = prev.replace(/^\d+\s+/, "").trim();
        } else if (parts.length >= 3) {
          out.city = parts[parts.length - 3].replace(/^\d+\s+/, "").trim();
        }
      }
    }
  }

  const linkMatch = fullText.match(
    /(https?:\/\/(?:www\.)?(?:linkedin\.com|github\.com|orcid\.org|scholar\.google\.com)[^\s,)]+)/i
  );
  if (linkMatch) out.linkedinOrPortfolio = linkMatch[1].trim();
}

function parseAboutMeSection(lines: string[], out: Partial<ExtractedStudentProfile>) {
  if (lines.length === 0) return;
  const text = lines.join(" ").replace(/\s+/g, " ").trim();
  out.aboutMe = text;

  const targetMatch = text.match(
    /(?:pursue|looking to pursue|seeking|applying for)\s+(?:a|an)?\s*((?:Ph\.?D\.?|Master'?s|M\.?Phil\.?|M\.?Sc\.?|MS|Bachelor'?s|BS)[^.,;]{0,60})/i
  );
  if (targetMatch) {
    out.targetDegree = targetMatch[1].replace(/\s+where\b.*$/i, "").trim();
  }

  const researchMatch = text.match(
    /(?:research interests?(?:\s+are)?(?:\s+particularly)?\s+focused on|focusing on|specializing in)\s+([^.]{4,140})/i
  );
  if (researchMatch) {
    out.researchInterests = researchMatch[1].replace(/\s+and\s+I\s+have\b.*$/i, "").trim();
  }
}

interface EducationEntry {
  dates: string;
  location: string;
  headline: string;
  degree: string;
  institution: string;
  subjects: string[];
  website: string;
  finalGrade: string;
  eqfLevel: string;
  credits: string;
  thesis: string;
}

const DATE_LINE_RE =
  /^(\d{1,2}\s+[A-Z]{3,9}\s+\d{4}[\s–—-]+(?:\d{1,2}\s+[A-Z]{3,9}\s+\d{4}|CURRENT|PRESENT)|\d{4}\s*[–—-]\s*(?:\d{4}|CURRENT|PRESENT))\b(.*)$/i;

function formatDateRange(raw: string): string {
  const twoDates = raw.match(
    /^(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})[\s–—-]+(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|Current|Present)$/i
  );
  if (twoDates) return `${twoDates[1]} – ${twoDates[2]}`;
  return raw.trim();
}

function splitDegreeAndInstitution(headline: string): { degree: string; institution: string } {
  // Handle SSC / HSSC / Intermediate headlines where the degree itself ends with a parenthetical group
  const parenDegreeMatch = headline.match(
    /^((?:HIGHER\s+SECONDARY\s+SCHOOL|SECONDARY\s+SCHOOL\s+CERTIFICATE|INTERMEDIATE)\s*(?:\([^)]+\))?)\s+(.+)$/i
  );
  if (parenDegreeMatch) {
    return {
      degree: parenDegreeMatch[1].trim(),
      institution: parenDegreeMatch[2].trim(),
    };
  }

  const instAnchor = headline.match(
    /\b(University\b|Allama\s+Iqbal\b|International\s+Public\b|Govt\.?\b|Government\b|Garland\b|National\s+University\b|COMSATS\b|NUST\b|FAST\b|LUMS\b|UET\b|College\b|Institute\b|Academy\b)/i
  );
  if (instAnchor && instAnchor.index !== undefined && instAnchor.index > 3) {
    return {
      degree: headline.slice(0, instAnchor.index).replace(/[-–—,|:\s]+$/, "").trim(),
      institution: headline.slice(instAnchor.index).trim(),
    };
  }
  const dashSplit = headline.split(/\s+[–—-]\s+/);
  if (dashSplit.length >= 2) {
    return { degree: dashSplit[0].trim(), institution: dashSplit.slice(1).join(" - ").trim() };
  }
  return { degree: headline.trim(), institution: "" };
}

function parseEducationSection(lines: string[], out: Partial<ExtractedStudentProfile>) {
  if (lines.length === 0) return;

  const entries: EducationEntry[] = [];
  let cur: EducationEntry | null = null;
  let inSubjects = false;

  for (const line of lines) {
    const dm = line.match(DATE_LINE_RE);
    if (dm) {
      if (cur) entries.push(cur);
      cur = {
        dates: formatDateRange(dm[1]),
        location: dm[2].trim(),
        headline: "",
        degree: "",
        institution: "",
        subjects: [],
        website: "",
        finalGrade: "",
        eqfLevel: "",
        credits: "",
        thesis: "",
      };
      inSubjects = false;
      continue;
    }

    if (!cur) continue;

    if (!cur.headline) {
      cur.headline = line;
      continue;
    }

    if (/^Main\s+Subjects?:/i.test(line)) {
      inSubjects = true;
      const inline = line.replace(/^Main\s+Subjects?:/i, "").trim();
      if (inline) cur.subjects.push(inline);
      continue;
    }

    if (
      /\b(Website|Final\s+grade|Level\s+in\s+EQF|Type\s+of\s+credits|Number\s+of\s+credits|Field\s+of\s+study|Thesis)\b/i.test(
        line
      )
    ) {
      inSubjects = false;
      const webM = line.match(/Website\s+(https?:\/\/[^\s|]+|www\.[^\s|]+)/i);
      if (webM) cur.website = webM[1].trim();

      const gradeM = line.match(
        /Final\s+grade\s+(.+?)(?=\s*(?:Level\s+in\s+EQF|Type\s+of\s+credits|Number\s+of\s+credits|Field\s+of\s+study|Website|Thesis|\||$))/i
      );
      if (gradeM) cur.finalGrade = gradeM[1].replace(/^CGPA=\(([^)]+)\)/i, "$1").trim();

      const eqfM = line.match(
        /Level\s+in\s+EQF\s+(EQF\s+level\s+\d+)(?=\s*(?:Type\s+of|Number\s+of|Final\s+grade|Thesis|\||$))/i
      );
      if (eqfM) cur.eqfLevel = eqfM[1].trim();

      const credM = line.match(
        /Number\s+of\s+credits\s+(.+?)(?=\s*(?:Thesis|Website|Final\s+grade|Level\s+in\s+EQF|\||$))/i
      );
      if (credM) cur.credits = credM[1].trim();

      const thesisM = line.match(/\bThesis\s+(.+)$/i);
      if (thesisM) cur.thesis = thesisM[1].trim();
      continue;
    }

    if (inSubjects) {
      if (/^[\u2022•·\-*]/.test(line) || line.length < 75) {
        cur.subjects.push(line.replace(/^[\u2022•·\-*]\s*/, "").trim());
        continue;
      }
    }

    if (cur.subjects.length === 0 && !cur.finalGrade && !cur.thesis) {
      cur.headline = `${cur.headline} ${line}`.trim();
    } else if (cur.thesis) {
      cur.thesis = `${cur.thesis} ${line}`.trim();
    }
  }
  if (cur) entries.push(cur);

  const additionalList: string[] = [];

  for (const e of entries) {
    const split = splitDegreeAndInstitution(e.headline);
    e.degree = split.degree;
    e.institution = split.institution;
    const upper = `${e.degree} ${e.headline}`.toUpperCase();

    const endYearMatch = e.dates.match(/(\d{4})\s*$/);
    const endYear = endYearMatch ? endYearMatch[1] : "";

    if (
      /\b(M\.?\s*PHIL|MASTER\s+OF|M\.?\s*SC|MS\s+IN|MBA|POSTGRADUATE)\b/.test(upper) &&
      !out.mastersDegree
    ) {
      out.mastersDegree = e.degree;
      out.mastersUniversity = e.institution;
      out.mastersDates = e.dates;
      out.mastersCgpa = e.finalGrade;
      if (endYear && !out.graduationYear) out.graduationYear = endYear;
      if (e.eqfLevel && !out.eqfLevel) out.eqfLevel = e.eqfLevel;
      if (e.thesis && !out.thesisTitle) out.thesisTitle = e.thesis;
      continue;
    }

    if (/\b(B\.?\s*ED|BACHELOR\s+OF\s+EDUCATION|DIPLOMA)\b/.test(upper)) {
      const summary = [
        e.degree,
        e.institution,
        e.dates ? `(${e.dates})` : "",
        e.finalGrade ? `Grade: ${e.finalGrade}` : "",
      ]
        .filter(Boolean)
        .join(" — ");
      additionalList.push(summary);
      continue;
    }

    if (/\b(INTERMEDIATE|HIGHER\s+SECONDARY|HSSC|F\.?SC|A[\s-]*LEVEL|ICS|I\.?COM)\b/.test(upper)) {
      const summary = [
        e.degree,
        e.institution,
        e.dates ? `(${e.dates})` : "",
        e.finalGrade ? `Final Grade: ${e.finalGrade}` : "",
      ]
        .filter(Boolean)
        .join(" — ");
      out.highSchool = summary;
      continue;
    }

    if (/\b(SECONDARY\s+SCHOOL|MATRIC|SSC|O[\s-]*LEVEL)\b/.test(upper)) {
      const summary = [
        e.degree,
        e.institution,
        e.dates ? `(${e.dates})` : "",
        e.finalGrade ? `Final Grade: ${e.finalGrade}` : "",
      ]
        .filter(Boolean)
        .join(" — ");
      out.matricSsc = summary;
      continue;
    }

    if (/\b(BS|B\.?\s*SC|BACHELOR|BBA|BE|B\.?\s*TECH|LLB|MBBS|UNDERGRADUATE)\b/.test(upper)) {
      if (!out.bachelorDegree) {
        out.bachelorDegree = e.degree;
        out.bachelorUniversity = e.institution;
        out.bachelorDates = e.dates;
        if (e.website) out.bachelorWebsite = e.website;
        if (e.finalGrade) out.cgpa = e.finalGrade;
        if (endYear && !out.graduationYear) out.graduationYear = endYear;
        if (e.credits) out.creditHours = e.credits;
        if (e.eqfLevel && !out.eqfLevel) out.eqfLevel = e.eqfLevel;
        if (e.subjects.length > 0) out.mainSubjects = e.subjects.join(", ");
        if (e.thesis && !out.thesisTitle) out.thesisTitle = e.thesis;
      } else {
        additionalList.push(`${e.degree} — ${e.institution} (${e.dates})`);
      }
      continue;
    }

    additionalList.push([e.degree, e.institution, e.dates].filter(Boolean).join(" — "));
  }

  if (additionalList.length > 0) {
    out.additionalDegrees = additionalList.join("\n");
  }
}

function parseLanguageSection(lines: string[], fullText: string, out: Partial<ExtractedStudentProfile>) {
  const blob = lines.join("\n");
  const mtMatch = blob.match(/Mother\s+tongue(?:\(s\))?:\s*([A-Za-z,\s]+?)(?=\s*(?:Other\s+language|\n|$))/i);
  if (mtMatch) {
    out.motherTongue = toTitleCase(mtMatch[1].trim());
  }

  const langEntries: string[] = [];
  const seenLangs = new Set<string>();
  const cefrGlobalRe =
    /\b(ENGLISH|URDU|GERMAN|FRENCH|SPANISH|ARABIC|CHINESE|TURKISH|ITALIAN|PERSIAN|HINDI|PASHTO|PUNJABI|DUTCH|RUSSIAN|KOREAN|JAPANESE)\s+(A1|A2|B1|B2|C1|C2)\s+(A1|A2|B1|B2|C1|C2)\s+(A1|A2|B1|B2|C1|C2)\s+(A1|A2|B1|B2|C1|C2)\s+(A1|A2|B1|B2|C1|C2)\b/gi;
  for (const m of blob.matchAll(cefrGlobalRe)) {
    const lang = toTitleCase(m[1]);
    if (seenLangs.has(lang)) continue;
    seenLangs.add(lang);
    const levels = m.slice(2, 7).map((x) => x.toUpperCase());
    if (levels.every((l) => l === levels[0])) {
      langEntries.push(`${lang} (${levels[0]} across all skills)`);
    } else {
      langEntries.push(
        `${lang} (Listening: ${levels[0]}, Reading: ${levels[1]}, Spoken Prod: ${levels[2]}, Spoken Inter: ${levels[3]}, Writing: ${levels[4]})`
      );
    }
  }
  if (langEntries.length > 0) {
    out.otherLanguages = langEntries.join("; ");
  }

  const ieltsOverall = fullText.match(/IELTS(?:\s+Academic)?[^0-9\n]{0,20}(?:Overall|Band|Score)?[:\s-]*([4-9](?:\.[05])?)/i);
  if (ieltsOverall) out.ieltsOverall = ieltsOverall[1];

  const ieltsSub = fullText.match(
    /(?:L(?:istening)?[:\s-]*([4-9](?:\.[05])?)[\s,;]+R(?:eading)?[:\s-]*([4-9](?:\.[05])?)[\s,;]+W(?:riting)?[:\s-]*([4-9](?:\.[05])?)[\s,;]+S(?:peaking)?[:\s-]*([4-9](?:\.[05])?))/i
  );
  if (ieltsSub) {
    out.ieltsBands = `L: ${ieltsSub[1]}, R: ${ieltsSub[2]}, W: ${ieltsSub[3]}, S: ${ieltsSub[4]}`;
  }

  const otherTests: string[] = [];
  const toefl = fullText.match(/TOEFL(?:\s*iBT)?[:\s-]*(\d{2,3})/i);
  if (toefl) otherTests.push(`TOEFL: ${toefl[1]}`);
  const pte = fullText.match(/PTE(?:\s*Academic)?[:\s-]*(\d{2})/i);
  if (pte) otherTests.push(`PTE: ${pte[1]}`);
  const gre = fullText.match(/GRE[:\s-]*(\d{3})/i);
  if (gre) otherTests.push(`GRE: ${gre[1]}`);
  const duolingo = fullText.match(/Duolingo(?:\s*English\s*Test)?[:\s-]*(\d{2,3})/i);
  if (duolingo) otherTests.push(`Duolingo: ${duolingo[1]}`);
  if (otherTests.length > 0) out.otherTestScores = otherTests.join("; ");
}

function parseSkillsSection(lines: string[], out: Partial<ExtractedStudentProfile>) {
  if (lines.length === 0) return;
  const soft: string[] = [];
  const digital: string[] = [];
  let mode: "soft" | "digital" | "unknown" = "unknown";

  for (const line of lines) {
    if (/^Soft\s+Skills?:?$/i.test(line) || /^Interpersonal\s+Skills?:?$/i.test(line)) {
      mode = "soft";
      continue;
    }
    if (
      /^(Digital|Technical|Computer|IT|Software)\s+Skills?:?$/i.test(line)
    ) {
      mode = "digital";
      continue;
    }
    const clean = line.replace(/^[\u2022•·\-*]\s*/, "").trim();
    if (!clean) continue;
    if (mode === "soft") soft.push(clean);
    else if (mode === "digital") digital.push(clean);
    else digital.push(clean);
  }

  if (soft.length > 0) out.softSkills = soft.join(", ");
  if (digital.length > 0) out.digitalSkills = digital.join(", ");
}

function parseRecommendationsSection(lines: string[], out: Partial<ExtractedStudentProfile>) {
  if (lines.length === 0) return;
  const blocks: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    // New referee header typically starts with Dr./Prof./Mr./Ms. or has Email/Phone ending previous block
    const isRefereeHeading =
      /^(?:Dr\.?|Prof\.?|Professor|Mr\.?|Ms\.?|Engr\.?)\s+[A-Z]/i.test(line) ||
      (/^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}\s+(?:Chairman|Associate|Assistant|Professor|Lecturer|Director|Manager|Head|Dean)/i.test(
        line
      ));

    if (isRefereeHeading && current.length > 0) {
      blocks.push(current.join("\n"));
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current.join("\n"));

  out.recommendations = blocks.join("\n\n").trim();
}

export function parseCvTextToProfile(rawText: string): Partial<ExtractedStudentProfile> {
  const out: Partial<ExtractedStudentProfile> = {};
  if (!rawText || rawText.trim().length < 40) return out;

  const sections = splitIntoSections(rawText);

  parseHeaderFields(sections.HEADER, rawText, out);
  parseAboutMeSection(sections.ABOUT_ME, out);
  parseEducationSection(sections.EDUCATION, out);
  parseLanguageSection(sections.LANGUAGES, rawText, out);
  parseSkillsSection(sections.SKILLS, out);
  parseRecommendationsSection(sections.RECOMMENDATIONS, out);

  if (sections.WORK.length > 0) {
    out.workExperience = cleanBullets(sections.WORK);
  }
  if (sections.PUBLICATIONS.length > 0) {
    out.publications = cleanBullets(sections.PUBLICATIONS);
  }
  if (sections.HONOURS.length > 0) {
    out.honoursAndAwards = cleanBullets(sections.HONOURS);
  }
  if (sections.CERTIFICATIONS.length > 0) {
    out.certifications = cleanBullets(sections.CERTIFICATIONS);
  }
  if (sections.CONFERENCES.length > 0) {
    out.conferencesAndSeminars = cleanBullets(sections.CONFERENCES);
  }
  if (sections.VOLUNTEERING.length > 0) {
    out.volunteering = cleanBullets(sections.VOLUNTEERING);
  }
  if (sections.ACHIEVEMENTS.length > 0) {
    out.otherAchievements = cleanBullets(sections.ACHIEVEMENTS);
  }

  return out;
}

// ============================================================
// 4. PUBLIC QUICK-READ ORCHESTRATOR FOR VAULT DOCUMENTS
// ============================================================
export function quickReadStudentDocuments(
  docs: QuickReadDocumentInput[],
  existingProfile?: Partial<ExtractedStudentProfile>,
  options?: { overwrite?: boolean }
): QuickReadResult {
  const overwrite = Boolean(options?.overwrite);
  const base = normalizeExtractedJson(existingProfile || {});
  const mergedExtracted: Partial<ExtractedStudentProfile> = {};
  const skippedScannedFiles: string[] = [];
  let documentsProcessed = 0;

  // Process CVs first so their rich structured fields take priority, then other readable text docs
  const orderedDocs = [...docs].sort((a, b) => {
    const aIsCv = String(a.docType).toUpperCase() === "CV" ? 0 : 1;
    const bIsCv = String(b.docType).toUpperCase() === "CV" ? 0 : 1;
    return aIsCv - bIsCv;
  });

  for (const doc of orderedDocs) {
    const text = extractRawTextFromDocument(doc);
    if (!text || text.replace(/\s+/g, "").length < 40) {
      skippedScannedFiles.push(doc.fileName);
      continue;
    }

    documentsProcessed++;
    const parsed = parseCvTextToProfile(text);
    for (const key of Object.keys(EMPTY_EXTRACTED_PROFILE) as Array<keyof ExtractedStudentProfile>) {
      const incoming = parsed[key];
      if (typeof incoming === "string" && incoming.trim().length > 0) {
        if (!mergedExtracted[key]) {
          mergedExtracted[key] = incoming.trim();
        }
      }
    }
  }

  const finalProfile: ExtractedStudentProfile = { ...base };
  const fieldsUpdated: string[] = [];

  for (const key of Object.keys(EMPTY_EXTRACTED_PROFILE) as Array<keyof ExtractedStudentProfile>) {
    const incoming = mergedExtracted[key];
    if (!incoming) continue;
    const existingVal = String(finalProfile[key] || "").trim();
    if (overwrite || !existingVal) {
      if (existingVal !== incoming) {
        finalProfile[key] = incoming;
        fieldsUpdated.push(key);
      }
    }
  }

  return {
    extractedProfile: normalizeExtractedJson(finalProfile),
    documentsProcessed,
    fieldsExtracted: Object.keys(mergedExtracted).length,
    fieldsUpdated,
    skippedScannedFiles,
  };
}
