import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { createWorker, type Worker as TesseractWorker } from "tesseract.js";

// Bundle PDF.js worker locally via Vite ?url so it works offline & on Dokploy with zero CDN/CORS issues
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface OcrDocumentInput {
  docId?: string;
  docType: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
}

export interface OcrDocumentOutput {
  docId?: string;
  docType: string;
  fileName: string;
  mimeType: string;
  text: string;
  pagesProcessed: number;
  ocrPagesCount: number;
  textLayerPagesCount: number;
  avgConfidence: number;
}

export interface OcrProgressUpdate {
  stage: "initializing" | "rendering" | "recognizing" | "finalizing";
  fileName: string;
  currentFileIndex: number;
  totalFiles: number;
  currentPage: number;
  totalPages: number;
  pageProgress: number; // 0..100
  overallPercent: number; // 0..100
  detail: string;
}

export interface RunOcrOptions {
  /** When true, always rasterize PDF pages and run OCR even if a hidden/broken text layer exists */
  forceOcr?: boolean;
  /** Maximum pages to scan per PDF document (default 8) */
  maxPagesPerPdf?: number;
  /** Optional progress callback for live UI feedback */
  onProgress?: (update: OcrProgressUpdate) => void;
  /** Optional AbortSignal to cancel an in-flight scan */
  signal?: AbortSignal;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("OCR scan cancelled by user", "AbortError");
  }
}

function isPdfDocument(mimeType: string, fileName: string): boolean {
  const m = String(mimeType || "").toLowerCase();
  const n = String(fileName || "").toLowerCase();
  return m.includes("pdf") || n.endsWith(".pdf");
}

function isImageDocument(mimeType: string, fileName: string): boolean {
  const m = String(mimeType || "").toLowerCase();
  const n = String(fileName || "").toLowerCase();
  return (
    m.startsWith("image/") ||
    /\.(jpe?g|png|webp|bmp|gif|tiff?)$/i.test(n)
  );
}

/**
 * Enhances a scanned document canvas for Tesseract LSTM OCR:
 * - Converts to grayscale luminance
 * - Stretches contrast using robust histogram percentiles (2nd..92nd) so gray paper & faint
 *   watermarks/stamps turn clean white while dark course text & grades become sharp
 * - Preserves soft anti-aliased edges (outperforms harsh 1-bit binarization for small transcript fonts)
 */
function preprocessCanvasForOcr(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;

  const { width, height } = canvas;
  if (width <= 0 || height <= 0) return;

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const pixelCount = width * height;

  // Build luminance histogram
  const hist = new Uint32Array(256);
  const lumArr = new Uint8Array(pixelCount);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    // Handle transparent PNGs against white background
    const a = data[i + 3] / 255;
    const r = data[i] * a + 255 * (1 - a);
    const g = data[i + 1] * a + 255 * (1 - a);
    const b = data[i + 2] * a + 255 * (1 - a);
    const lum = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
    lumArr[p] = lum;
    hist[lum]++;
  }

  // Find robust black point (2nd percentile) and white background point (88th percentile)
  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.floor(pixelCount * 0.88);
  let low = 0;
  let high = 255;
  let acc = 0;

  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= lowTarget) {
      low = i;
      break;
    }
  }
  acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= highTarget) {
      high = i;
      break;
    }
  }

  // Ensure sane dynamic range so flat/blank images don't explode noise
  if (high - low < 28) {
    low = Math.max(0, low - 15);
    high = Math.min(255, high + 15);
  }
  const range = Math.max(1, high - low);

  // Build 256-entry lookup table for fast contrast stretch + gentle ink darkening
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let norm = (v - low) / range;
    if (norm <= 0) {
      lut[v] = 0;
    } else if (norm >= 1) {
      lut[v] = 255;
    } else {
      // Gently push mid-light background stamps toward white while keeping dark ink crisp
      if (norm > 0.78) {
        norm = Math.min(1, 0.78 + ((norm - 0.78) / 0.22) * 0.22 * 1.15);
      } else {
        norm = Math.pow(norm, 1.18);
      }
      lut[v] = Math.min(255, Math.max(0, Math.round(norm * 255)));
    }
  }

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const enhanced = lut[lumArr[p]];
    data[i] = enhanced;
    data[i + 1] = enhanced;
    data[i + 2] = enhanced;
    data[i + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Extracts visually sorted lines from a PDF.js page textContent object,
 * preserving tabular row structure for transcripts.
 */
function extractVisualLinesFromTextContent(textContent: { items: unknown[] }): string {
  interface PlacedItem {
    str: string;
    x: number;
    y: number;
    h: number;
  }
  const placed: PlacedItem[] = [];
  for (const rawItem of textContent.items || []) {
    const item = rawItem as { str?: string; transform?: number[]; height?: number };
    const text = String(item?.str || "").replace(/\s+/g, " ");
    if (!text.trim()) continue;
    const tx = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    placed.push({
      str: text,
      x: Number(tx[4] || 0),
      y: Number(tx[5] || 0),
      h: Math.abs(Number(item.height || tx[3] || 10)) || 10,
    });
  }
  if (placed.length === 0) return "";

  // Sort top-to-bottom (higher Y first in PDF coordinate space), then left-to-right
  placed.sort((a, b) => {
    const yDiff = b.y - a.y;
    const tol = Math.max(3, Math.min(a.h, b.h) * 0.45);
    if (Math.abs(yDiff) > tol) return yDiff;
    return a.x - b.x;
  });

  const rows: PlacedItem[][] = [];
  for (const item of placed) {
    const lastRow = rows[rows.length - 1];
    if (!lastRow) {
      rows.push([item]);
      continue;
    }
    const ref = lastRow[0];
    const tol = Math.max(3.5, Math.min(ref.h, item.h) * 0.5);
    if (Math.abs(ref.y - item.y) <= tol) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  return rows
    .map((row) => {
      row.sort((a, b) => a.x - b.x);
      let line = "";
      for (let i = 0; i < row.length; i++) {
        const cur = row[i].str.trim();
        if (!cur) continue;
        if (i === 0) {
          line = cur;
        } else {
          const prev = row[i - 1];
          const gap = row[i].x - prev.x;
          line += gap > 40 ? "  " + cur : " " + cur;
        }
      }
      return line.trim();
    })
    .filter(Boolean)
    .join("\n");
}

function isReadableDigitalText(text: string): boolean {
  const cleaned = text.replace(/\s+/g, "");
  if (cleaned.length < 90) return false;
  // Detect garbled custom-encoding / CID PDFs where most chars aren't normal ASCII/Latin letters
  const readableChars = (cleaned.match(/[A-Za-z0-9.,:;()\-/%+]/g) || []).length;
  return readableChars / cleaned.length >= 0.72;
}

async function loadImageToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Browser Canvas 2D context unavailable");

  const MAX_DIM = 2600;
  const MIN_TARGET_WIDTH = 1800;

  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    try {
      let scale = 1;
      if (bitmap.width < MIN_TARGET_WIDTH) {
        scale = Math.min(2.6, MIN_TARGET_WIDTH / Math.max(1, bitmap.width));
      }
      const maxCur = Math.max(bitmap.width * scale, bitmap.height * scale);
      if (maxCur > MAX_DIM) {
        scale *= MAX_DIM / maxCur;
      }
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  // Fallback via HTMLImageElement
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image file for OCR"));
      el.src = url;
    });
    let scale = 1;
    if (img.naturalWidth < MIN_TARGET_WIDTH) {
      scale = Math.min(2.6, MIN_TARGET_WIDTH / Math.max(1, img.naturalWidth));
    }
    const maxCur = Math.max(img.naturalWidth * scale, img.naturalHeight * scale);
    if (maxCur > MAX_DIM) scale *= MAX_DIM / maxCur;
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function renderPdfPageToCanvas(
  page: Awaited<ReturnType<pdfjsLib.PDFDocumentProxy["getPage"]>>
): Promise<HTMLCanvasElement> {
  const baseViewport = page.getViewport({ scale: 1 });
  // Aim for ~2200px wide for sharp small-font transcript OCR, capped at 2600px max side
  let scale = Math.max(2.0, Math.min(3.0, 2200 / Math.max(1, baseViewport.width)));
  const maxSide = Math.max(baseViewport.width * scale, baseViewport.height * scale);
  if (maxSide > 2600) {
    scale *= 2600 / maxSide;
  }

  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Browser Canvas 2D context unavailable");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    viewport,
    canvas,
  }).promise;

  return canvas;
}

/**
 * Built-in Scanned PDF & Image OCR Engine.
 * Renders image-based PDFs (e.g. image converted to PDF, CamScanner, scanned transcripts/CVs)
 * and direct JPG/PNG/WEBP scans onto an enhanced canvas and recognizes text locally in the browser
 * with Tesseract LSTM — zero external API key required.
 */
export async function runLocalDocumentOcrBatch(
  documents: OcrDocumentInput[],
  options: RunOcrOptions = {}
): Promise<OcrDocumentOutput[]> {
  if (!documents.length) return [];

  const forceOcr = Boolean(options.forceOcr);
  const maxPagesPerPdf = Math.max(1, Math.min(12, options.maxPagesPerPdf ?? 8));
  const totalFiles = documents.length;

  let activeFileName = documents[0].fileName;
  let activeFileIdx = 0;
  let activePage = 1;
  let activeTotalPages = 1;

  const emitProgress = (
    stage: OcrProgressUpdate["stage"],
    pageProgress: number,
    detail: string
  ) => {
    const fileFrac = (activeFileIdx + (activePage - 1 + pageProgress / 100) / Math.max(1, activeTotalPages)) / Math.max(1, totalFiles);
    options.onProgress?.({
      stage,
      fileName: activeFileName,
      currentFileIndex: activeFileIdx + 1,
      totalFiles,
      currentPage: activePage,
      totalPages: activeTotalPages,
      pageProgress: Math.round(Math.max(0, Math.min(100, pageProgress))),
      overallPercent: Math.round(Math.max(1, Math.min(99, fileFrac * 100))),
      detail,
    });
  };

  let worker: TesseractWorker | null = null;
  const ensureWorker = async (): Promise<TesseractWorker> => {
    if (worker) return worker;
    throwIfAborted(options.signal);
    emitProgress("initializing", 5, "Loading built-in OCR engine (English academic model)...");
    const w = await createWorker("eng", 1, {
      logger: (msg) => {
        if (msg.status === "recognizing text" && typeof msg.progress === "number") {
          const pct = Math.round(msg.progress * 100);
          emitProgress(
            "recognizing",
            pct,
            `Reading ${activeFileName} (Page ${activePage}/${activeTotalPages}) — ${pct}%`
          );
        } else if (msg.status === "loading language traineddata" && typeof msg.progress === "number") {
          const pct = Math.round(msg.progress * 100);
          emitProgress("initializing", pct, `Preparing OCR dictionary (${pct}%)...`);
        }
      },
    });
    await w.setParameters({
      preserve_interword_spaces: "1",
    });
    worker = w;
    return w;
  };

  const results: OcrDocumentOutput[] = [];

  try {
    for (let fIdx = 0; fIdx < documents.length; fIdx++) {
      throwIfAborted(options.signal);
      const doc = documents[fIdx];
      activeFileIdx = fIdx;
      activeFileName = doc.fileName;
      activePage = 1;
      activeTotalPages = 1;

      if (isPdfDocument(doc.mimeType, doc.fileName)) {
        emitProgress("rendering", 5, `Opening PDF: ${doc.fileName}...`);
        const arrayBuf = await doc.blob.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(arrayBuf),
          useSystemFonts: true,
        });
        const pdfDoc = await loadingTask.promise;
        const pageCount = Math.min(pdfDoc.numPages, maxPagesPerPdf);
        activeTotalPages = pageCount;

        const pageTexts: string[] = [];
        let ocrPagesCount = 0;
        let textLayerPagesCount = 0;
        let confidenceSum = 0;

        try {
          for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
            throwIfAborted(options.signal);
            activePage = pageNum;
            const page = await pdfDoc.getPage(pageNum);

            // 1. Check embedded text layer first (unless forceOcr is requested)
            if (!forceOcr) {
              try {
                const textContent = await page.getTextContent();
                const digitalText = extractVisualLinesFromTextContent(textContent);
                if (isReadableDigitalText(digitalText)) {
                  pageTexts.push(digitalText);
                  textLayerPagesCount++;
                  confidenceSum += 98;
                  emitProgress(
                    "recognizing",
                    100,
                    `Read digital text from ${doc.fileName} (Page ${pageNum}/${pageCount})`
                  );
                  page.cleanup();
                  continue;
                }
              } catch {
                // Fall through to canvas OCR rendering
              }
            }

            // 2. Scanned / Image-based PDF page -> Render to canvas -> Enhance -> OCR
            emitProgress(
              "rendering",
              10,
              `Rendering scanned PDF page ${pageNum}/${pageCount} (${doc.fileName})...`
            );
            const canvas = await renderPdfPageToCanvas(page);
            page.cleanup();

            try {
              preprocessCanvasForOcr(canvas);
              const ocrWorker = await ensureWorker();
              throwIfAborted(options.signal);
              const { data } = await ocrWorker.recognize(canvas);
              const recognized = String(data?.text || "").trim();
              if (recognized) {
                pageTexts.push(recognized);
              }
              ocrPagesCount++;
              confidenceSum += Number(data?.confidence || 0);
            } finally {
              // Immediately release canvas GPU/RAM buffer
              canvas.width = 0;
              canvas.height = 0;
            }
          }
        } finally {
          await loadingTask.destroy().catch(() => {});
        }

        const combined = pageTexts.join("\n\n").trim();
        results.push({
          docId: doc.docId,
          docType: doc.docType,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          text: combined,
          pagesProcessed: pageCount,
          ocrPagesCount,
          textLayerPagesCount,
          avgConfidence: pageCount > 0 ? Math.round(confidenceSum / pageCount) : 0,
        });
      } else if (isImageDocument(doc.mimeType, doc.fileName)) {
        activeTotalPages = 1;
        activePage = 1;
        emitProgress("rendering", 10, `Enhancing scanned image: ${doc.fileName}...`);
        const canvas = await loadImageToCanvas(doc.blob);
        try {
          preprocessCanvasForOcr(canvas);
          const ocrWorker = await ensureWorker();
          throwIfAborted(options.signal);
          const { data } = await ocrWorker.recognize(canvas);
          const recognized = String(data?.text || "").trim();
          results.push({
            docId: doc.docId,
            docType: doc.docType,
            fileName: doc.fileName,
            mimeType: doc.mimeType,
            text: recognized,
            pagesProcessed: 1,
            ocrPagesCount: 1,
            textLayerPagesCount: 0,
            avgConfidence: Math.round(Number(data?.confidence || 0)),
          });
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      } else {
        // Plain text fallback if passed into OCR batch
        const text = (await doc.blob.text()).trim();
        results.push({
          docId: doc.docId,
          docType: doc.docType,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          text,
          pagesProcessed: 1,
          ocrPagesCount: 0,
          textLayerPagesCount: 1,
          avgConfidence: 100,
        });
      }
    }

    options.onProgress?.({
      stage: "finalizing",
      fileName: activeFileName,
      currentFileIndex: totalFiles,
      totalFiles,
      currentPage: activeTotalPages,
      totalPages: activeTotalPages,
      pageProgress: 100,
      overallPercent: 100,
      detail: "Structuring extracted courses, grades & profile details...",
    });

    return results;
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
      worker = null;
    }
  }
}

export function isOcrEligibleDocument(doc: { mimeType?: string; fileName?: string }): boolean {
  return (
    isPdfDocument(doc.mimeType || "", doc.fileName || "") ||
    isImageDocument(doc.mimeType || "", doc.fileName || "")
  );
}
