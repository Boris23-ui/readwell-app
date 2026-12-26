import { Router, type Request, type Response } from "express";
import multer from "multer";
import { existsSync, promises as fs } from "fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import os from "os";
import path from "path";
import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { logger } from "../lib/logger";
import { ObjectStorageService } from "../lib/objectStorage";
import { optionalAuth, type AuthenticatedRequest } from "../middlewares/auth";
import { buildUpgradeRequiredPayload, checkQuota } from "../lib/entitlements";
import { renderPageWithParagraphs } from "./extract";
import {
  clearPdfOwner,
  getPdfOwner,
  isPdfBookSaved,
  markPdfSaved,
  recordPdfOwner,
} from "../lib/pdfOwnership";

const execFileAsync = promisify(execFile);
const router = Router();
const objectStorage = new ObjectStorageService();

/**
 * Corrects common character-level OCR substitution errors.
 *
 * Only applies corrections where the surrounding context makes the intended
 * character unambiguous (e.g. "|" flanked by lowercase letters is almost
 * certainly a misread "l", not a pipe character). Standalone digits and
 * uppercase-surrounded characters are left untouched to avoid corrupting
 * legitimate numeric content.
 */
export function correctOcrSubstitutions(text: string): string {
  return text
    // "|" → "l" between lowercase letters (pipe misread as lowercase L)
    // e.g. "samp|e" → "sample", "on|y" → "only"
    .replace(/(?<=[a-z])\|(?=[a-z])/g, 'l')
    // "|" → "I" when used as a standalone word token (pipe misread as capital I)
    // Matches "|" surrounded by whitespace or at string/line boundaries,
    // e.g. "| went to" → "I went to", "She and | both" → "She and I both"
    .replace(/(?<!\S)\|(?!\S)/g, 'I')
    // "0" → "o" between lowercase letters (zero misread as letter o)
    // e.g. "c0mputer" → "computer", "w0rd" → "word"
    .replace(/(?<=[a-z])0(?=[a-z])/g, 'o')
    // "1" → "l" at the very start of a word followed by 2+ lowercase letters
    // (digit-one misread as lowercase L at word-start; avoids corrupting
    // meaningful numbers like "100" or mid-word digits like "qu1ck")
    // e.g. "1azy" → "lazy", "1ong" → "long"
    .replace(/\b1(?=[a-z]{2,})/g, 'l');
}

/**
 * Light post-processing for OCR-sourced text.
 * Corrects common character-level substitutions, then removes structural noise
 * without touching normal extracted text.
 */
export function sanitizeOcrText(raw: string): string {
  return correctOcrSubstitutions(
    raw
      .split('\n')
      // Remove lines that are a single character (noise glyphs)
      .filter(line => line.trim().length !== 1)
      // Remove lines that are entirely non-alphanumeric (e.g. "--- ---" or "| |")
      .filter(line => line.trim() === '' || /[a-z0-9]/i.test(line))
      // Collapse runs of 3+ repeated identical characters that are not word chars
      // (e.g. "~~~~", "====", "....") — keep ellipsis ("...") intact
      .map(line => line.replace(/([^\w\s])\1{3,}/g, ''))
      .join('\n')
      // Collapse 3+ consecutive blank lines into two (paragraph break)
      .replace(/\n{3,}/g, '\n\n')
      // Fix broken hyphenation: word-\nnextword → wordnextword
      .replace(/(\w)-\n(\w)/g, '$1$2')
      // Collapse excessive internal whitespace (but not newlines)
      .replace(/[^\S\n]{2,}/g, ' ')
      .trim()
  );
}

const MAX_PAGES = 150;
const RENDER_DPI = 150;
const PAGE_CONCURRENCY = 4;

// How often the orphaned-page cleanup may run, in milliseconds.
// Defaults to 10 minutes; override with ORPHAN_CLEANUP_INTERVAL_MS env var.
const ORPHAN_CLEANUP_INTERVAL_MS = process.env.ORPHAN_CLEANUP_INTERVAL_MS
  ? parseInt(process.env.ORPHAN_CLEANUP_INTERVAL_MS, 10)
  : 10 * 60 * 1000; // 10 minutes

// Timestamp of the last time the orphan cleanup was fired on this server instance.
// Uses -Infinity so the first request always triggers a cleanup.
let lastOrphanCleanupAt = -Infinity;

/** Resets the orphan-cleanup rate-limit gate. Exported for use in tests only. */
export function resetOrphanCleanupTimestamp(): void {
  lastOrphanCleanupAt = -Infinity;
}

/**
 * Computes a low-confidence flag for a rendered page based on the word count
 * of its post-sanitisation text.
 *
 * Very few real words after sanitisation is a strong signal that the page
 * image was too blurry for OCR to recover meaningful content, making it
 * unlikely that the quiz generator can produce useful questions from it.
 *
 * Threshold chosen so that a mostly-blank or illegible page (< 20 words)
 * is flagged while a lightly-scanned page with a paragraph or two is not.
 */
const LOW_CONFIDENCE_WORD_THRESHOLD = 20;
const MIN_UNIQUE_WORDS_THRESHOLD = 6;
const MIN_LETTER_RATIO_THRESHOLD = 0.50;
const MAX_SINGLE_CHAR_RATIO = 0.40;

/**
 * Checks if a token looks like a readable, legitimate word rather than
 * gibberish OCR artifacts from a blurry or noisy scan.
 */
function isLegibleWord(token: string): boolean {
  // Strip common leading/trailing punctuation (e.g. quotes, brackets, periods)
  const clean = token.replace(/^[^\w]+|[^\w]+$/g, '');
  
  // Must have at least 2 alphabetic characters
  const letters = clean.match(/[a-zA-Z]/g);
  if (!letters || letters.length < 2) return false;

  // Must contain at least one vowel (a, e, i, o, u, y) — legitimate words have vowels
  if (!/[aeiouy]/i.test(clean)) return false;

  // Must not contain 5 or more consecutive consonants (impossible in natural words, common in OCR blur noise)
  if (/[bcdfghjklmnpqrstvwxz]{5,}/i.test(clean)) return false;

  // Must not repeat the same character 4 or more times consecutively
  if (/(.)\1{3,}/i.test(clean)) return false;

  return true;
}

export function computePageConfidence(sanitisedText: string): boolean {
  const trimmed = sanitisedText.trim();
  if (trimmed.length === 0) return true;

  const rawTokens = trimmed.split(/\s+/).filter(Boolean);
  if (rawTokens.length === 0) return true;

  // 1. Check symbol-to-letter ratio: in real readable text, letters make up >= 50% of non-whitespace characters
  const nonWhitespaceChars = trimmed.replace(/\s+/g, '');
  const letterCount = (trimmed.match(/[a-zA-Z]/g) || []).length;
  if (nonWhitespaceChars.length > 0 && (letterCount / nonWhitespaceChars.length) < MIN_LETTER_RATIO_THRESHOLD) {
    return true; // Too much punctuation/symbol noise (blurry scan artifacts)
  }

  // 2. Filter for legible words
  const legibleWords = rawTokens.filter(isLegibleWord);
  if (legibleWords.length < LOW_CONFIDENCE_WORD_THRESHOLD) {
    return true; // Not enough recognizable words
  }

  // 3. Check vocabulary richness: guard against OCR hallucination loops (e.g. "echo echo echo...")
  const uniqueWords = new Set(legibleWords.map(w => w.toLowerCase()));
  if (uniqueWords.size < MIN_UNIQUE_WORDS_THRESHOLD) {
    return true; // Repetitive pattern/hallucination loop
  }

  // 4. Check fragmented token ratio: if > 40% of tokens are 1-char fragments, text is too broken
  const singleCharTokens = rawTokens.filter(t => t.length === 1);
  if (rawTokens.length >= 10 && (singleCharTokens.length / rawTokens.length) > MAX_SINGLE_CHAR_RATIO) {
    return true; // Fragmented blur
  }

  return false;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max
  fileFilter(_req, file, cb) {
    const extOk = /\.pdf$/i.test(file.originalname);
    if (file.mimetype === "application/pdf" || extOk) cb(null, true);
    else cb(new Error(`Unsupported file type: ${file.mimetype}`));
  },
});

// Read width/height from a JPEG buffer by scanning for the SOF marker.
function readJpegSize(buf: Buffer): { width: number; height: number } | null {
  let offset = 2; // skip SOI
  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1];
    // SOF0..SOF15 (excluding DHT/JPG/DAC markers) carry dimensions
    if (
      (marker >= 0xc0 && marker <= 0xcf) &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    const segLen = buf.readUInt16BE(offset + 2);
    offset += 2 + segLen;
  }
  return null;
}

async function getPageCount(pdfPath: string): Promise<number> {
  const { stdout } = await execFileAsync("pdfinfo", [pdfPath]);
  const match = stdout.match(/^Pages:\s+(\d+)/m);
  return match ? parseInt(match[1], 10) : 0;
}

function isBinaryMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown };
  if (e.code === "ENOENT") return true;
  const msg = typeof e.message === "string" ? e.message : "";
  return /\bENOENT\b|is not recognized as an internal or external command|spawn .* ENOENT/i.test(msg);
}

async function loadNodePdfJs(): Promise<any> {
  const roots = resolvePdfJsAssetRoots();
  for (const root of roots) {
    for (const rel of ["legacy/pdf.mjs", "legacy/build/pdf.mjs"]) {
      const candidate = path.resolve(root, rel);
      if (existsSync(candidate)) {
        return import(pathToFileURL(candidate).href);
      }
    }
  }
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

async function extractPdfPagesPureJs(buffer: Buffer): Promise<{
  pageCount: number;
  pages: Array<{ pageNumber: number; width: number; height: number; text: string }>;
}> {
  // Prefer modern pdfjs-dist v4 (handles PDF 1.4–2.0, XRef streams, and modern fonts)
  try {
    const pdfjs = await loadNodePdfJs();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      isEvalSupported: false,
      verbosity: 0,
    });
    const doc = await loadingTask.promise;
    try {
      const pageCount = Number(doc.numPages) || 0;
      const pages: Array<{ pageNumber: number; width: number; height: number; text: string }> = [];
      for (let p = 1; p <= pageCount; p++) {
        const pageData = await doc.getPage(p);
        let width = 612;
        let height = 792;
        try {
          const vp = pageData.getViewport({ scale: 1.0 });
          if (Number.isFinite(vp?.width) && vp.width > 0) width = Math.round(vp.width);
          if (Number.isFinite(vp?.height) && vp.height > 0) height = Math.round(vp.height);
        } catch {
          // Keep US Letter aspect fallback
        }
        let text = "";
        try {
          text = (await renderPageWithParagraphs(pageData)).replace(/\r/g, "").trim();
        } catch {
          text = "";
        }
        pages.push({ pageNumber: p, width, height, text });
      }
      return { pageCount, pages };
    } finally {
      await doc.destroy().catch(() => {});
    }
  } catch (pdfjsErr) {
    logger.warn({ err: pdfjsErr }, "pdfjs-dist pure-JS extraction failed; falling back to pdf-parse");
  }

  // Secondary fallback: pdf-parse
  const pdfParse = (await import("pdf-parse")).default;
  const collected: Array<{ pageNumber: number; width: number; height: number; text: string }> = [];
  let pageCursor = 0;

  const data = await pdfParse(buffer, {
    pagerender: async (pageData: any) => {
      pageCursor += 1;
      const pageNumber =
        typeof pageData?.pageNumber === "number" && pageData.pageNumber > 0
          ? pageData.pageNumber
          : pageCursor;

      let width = 612;
      let height = 792;
      try {
        if (typeof pageData?.getViewport === "function") {
          const vp = pageData.getViewport(1.0);
          if (vp && Number.isFinite(vp.width) && vp.width > 0) width = Math.round(vp.width);
          if (vp && Number.isFinite(vp.height) && vp.height > 0) height = Math.round(vp.height);
        }
      } catch {
        // Keep US Letter aspect fallback
      }

      let text = "";
      try {
        text = (await renderPageWithParagraphs(pageData)).replace(/\r/g, "").trim();
      } catch {
        text = "";
      }

      collected.push({ pageNumber, width, height, text });
      return text;
    },
  });

  const pageCount = Math.max(Number(data?.numpages) || 0, collected.length);
  if (collected.length < pageCount) {
    const existing = new Set(collected.map((p) => p.pageNumber));
    for (let p = 1; p <= pageCount; p++) {
      if (!existing.has(p)) {
        collected.push({ pageNumber: p, width: 612, height: 792, text: "" });
      }
    }
  }
  collected.sort((a, b) => a.pageNumber - b.pageNumber);

  return { pageCount, pages: collected };
}

function resolvePdfJsAssetRoots(): string[] {
  const candidates: string[] = [];
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  for (const dir of [
    path.resolve(moduleDir, "pdfjs"),
    path.resolve(moduleDir, "..", "..", "dist", "pdfjs"),
    path.resolve(process.cwd(), "dist", "pdfjs"),
  ]) {
    if (existsSync(dir)) candidates.push(dir);
  }
  try {
    const localRequire = createRequire(import.meta.url);
    const pkgJsonPath = localRequire.resolve("pdfjs-dist/package.json");
    const pkgRoot = path.dirname(pkgJsonPath);
    if (existsSync(pkgRoot)) candidates.push(pkgRoot);
  } catch {
    // ignore
  }
  return Array.from(new Set(candidates));
}

const PDFJS_MIME_TYPES: Record<string, string> = {
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
};

router.get("/pdf/pdfjs/*splat", async (req: Request, res: Response) => {
  const splat = (req.params as any).splat;
  const rawRel = Array.isArray(splat) ? splat.join("/") : String(splat ?? "");
  const cleaned = rawRel.replace(/\\/g, "/").replace(/^\/+/, "");

  // Strict allowlist of PDF.js browser runtime files + font/cmap data
  const isAllowed =
    cleaned === "pdf.min.mjs" ||
    cleaned === "pdf.worker.min.mjs" ||
    cleaned === "pdf.mjs" ||
    cleaned === "pdf.worker.mjs" ||
    cleaned.startsWith("cmaps/") ||
    cleaned.startsWith("standard_fonts/");

  if (!isAllowed || cleaned.includes("..") || cleaned.includes("\0")) {
    res.status(404).json({ error: "PDF.js asset not found" });
    return;
  }

  const roots = resolvePdfJsAssetRoots();
  for (const root of roots) {
    const subPaths =
      cleaned.startsWith("cmaps/") || cleaned.startsWith("standard_fonts/")
        ? [cleaned]
        : [cleaned, `build/${cleaned}`];
    for (const rel of subPaths) {
      const normalizedRoot = path.resolve(root);
      const candidate = path.resolve(normalizedRoot, rel);
      const prefix = normalizedRoot.endsWith(path.sep)
        ? normalizedRoot
        : `${normalizedRoot}${path.sep}`;
      if (!candidate.startsWith(prefix)) continue;
      if (existsSync(candidate)) {
        const ext = path.extname(candidate).toLowerCase();
        res.setHeader("Content-Type", PDFJS_MIME_TYPES[ext] || "application/octet-stream");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.sendFile(candidate, { dotfiles: "allow" });
        return;
      }
    }
  }

  res.status(404).json({ error: "PDF.js runtime assets are not installed on this server" });
});

interface RenderedPage {
  pageNumber: number;
  imageUrl: string;
  width: number;
  height: number;
  text: string;
  ocrUsed: boolean;
  /** True when the page has too few recoverable words for reliable quiz generation. */
  lowConfidence: boolean;
}

class PdfImportCancelledError extends Error {
  constructor() {
    super("PDF import cancelled by the client");
    this.name = "PdfImportCancelledError";
  }
}

function assertPdfRequestActive(req: Request, clientAborted: boolean): void {
  if (clientAborted || req.aborted) {
    throw new PdfImportCancelledError();
  }
}

// expiresAt gives clients a hint for when orphaned page images may be
// lazily cleaned up (2 h after upload). Pages should be promoted to a
// saved book before this time, or explicitly deleted by the client.
const PDF_PAGES_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

const OCR_LANGUAGES: Record<string, string> = {
  'english': 'eng',
  'arabic': 'ara',
  'spanish': 'spa',
  'french': 'fra',
  'german': 'deu',
  'italian': 'ita',
  'portuguese': 'por',
  'russian': 'rus',
  'chinese': 'chi_sim',
  'japanese': 'jpn',
};

router.post(
  "/render-pdf",
  optionalAuth,
  upload.single("file"),
  async (req: AuthenticatedRequest, res: Response) => {
    let clientAborted = req.aborted;
  const onRequestAborted = () => {
    clientAborted = true;
  };
  req.once("aborted", onRequestAborted);

  // Fire-and-forget: lazily clean up orphaned pdf-pages folders older than
  // the TTL. Rate-limited to at most once per ORPHAN_CLEANUP_INTERVAL_MS so
  // that concurrent imports don't hammer storage with simultaneous scans.
  // Fail closed: only delete folders explicitly confirmed 'unsaved'.
  const now = Date.now();
  if (now - lastOrphanCleanupAt >= ORPHAN_CLEANUP_INTERVAL_MS) {
    lastOrphanCleanupAt = now;
    const isProtectedBookId = async (candidateBookId: string): Promise<boolean> => {
      try {
        const status = await isPdfBookSaved(candidateBookId);
        return status !== "unsaved";
      } catch {
        return true;
      }
    };
    objectStorage
      .deleteOrphanedPdfPageFolders(PDF_PAGES_TTL_MS, isProtectedBookId)
      .catch((err) => {
        logger.warn({ err }, "Orphaned PDF pages cleanup failed");
      });
  }

  if (!req.file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }

  const { originalname, buffer } = req.file;
  const workDir = path.join(os.tmpdir(), `pdf-${randomUUID()}`);
  const bookId = randomUUID();

  const reqLang = req.body.language?.toLowerCase() ?? 'english';
  const tesseractLang = OCR_LANGUAGES[reqLang] || 'eng';

  logger.info({ filename: originalname, size: buffer.length, language: tesseractLang }, "Rendering PDF pages");

  try {
    assertPdfRequestActive(req, clientAborted);
    await fs.mkdir(workDir, { recursive: true });
    const pdfPath = path.join(workDir, "input.pdf");
    await fs.writeFile(pdfPath, buffer);

    let pageCount = 0;
    let usePureJsFallback = false;
    let pureJsPages: Array<{ pageNumber: number; width: number; height: number; text: string }> = [];

    try {
      pageCount = await getPageCount(pdfPath);
    } catch (err) {
      if (!isBinaryMissingError(err)) throw err;
      logger.info(
        { filename: originalname },
        "Poppler CLI unavailable — preserving original PDF with pure-JS page extraction",
      );
      usePureJsFallback = true;
      const parsed = await extractPdfPagesPureJs(buffer);
      pageCount = parsed.pageCount;
      pureJsPages = parsed.pages;
    }

    if (pageCount === 0) {
      res.status(422).json({ error: "Could not read this PDF." });
      return;
    }
    if (pageCount > MAX_PAGES) {
      res.status(413).json({
        error: `This PDF has ${pageCount} pages. The maximum supported is ${MAX_PAGES} pages. Please split it into smaller documents.`,
      });
      return;
    }

    const userId = req.user!.id;
    const pageQuota = await checkQuota(userId, "maxPdfPages", pageCount);
    if (!pageQuota.allowed) {
      res.status(402).json(
        buildUpgradeRequiredPayload({
          feature: "maxPdfPages",
          tier: pageQuota.entitlement.tier,
          limit: pageQuota.limit ?? 25,
          used: pageCount,
        }),
      );
      return;
    }

    assertPdfRequestActive(req, clientAborted);

    // Always preserve the original PDF binary so the reader can render exact vector pages
    // in the foreground while extracted text powers quizzes, coach, and search in the background.
    const originalFileUrl = await objectStorage.uploadBuffer(
      `pdf-pages/${bookId}/source.pdf`,
      buffer,
      "application/pdf",
    );
    assertPdfRequestActive(req, clientAborted);

    const pages: RenderedPage[] = [];
    let anyOcrUsed = false;

    if (!usePureJsFallback) {
      // Render all pages to JPEGs: <workDir>/page-1.jpg, page-2.jpg, ...
      const prefix = path.join(workDir, "page");
      try {
        await execFileAsync(
          "pdftoppm",
          [
            "-jpeg",
            "-jpegopt",
            "quality=75",
            "-r",
            String(RENDER_DPI),
            pdfPath,
            prefix,
          ],
          { maxBuffer: 1024 * 1024 * 64 },
        );
      } catch (err) {
        if (!isBinaryMissingError(err)) throw err;
        logger.info(
          { filename: originalname },
          "pdftoppm unavailable — switching to pure-JS PDF extraction with original PDF preserved",
        );
        usePureJsFallback = true;
        const parsed = await extractPdfPagesPureJs(buffer);
        pureJsPages = parsed.pages;
      }
      assertPdfRequestActive(req, clientAborted);

      if (!usePureJsFallback) {
        const MIN_TEXT_CHARS = 100;
        const padWidth = String(pageCount).length;
        const workerCount = Math.min(PAGE_CONCURRENCY, pageCount);
        let nextPage = 1;
        let firstError: unknown = null;

        const worker = async (): Promise<void> => {
          while (!firstError) {
            const p = nextPage++;
            if (p > pageCount) break;
            try {
              assertPdfRequestActive(req, clientAborted);
              // pdftoppm zero-pads the page number to the width of the total count
              const padded = String(p).padStart(padWidth, "0");
              let imgPath = `${prefix}-${padded}.jpg`;
              try {
                await fs.access(imgPath);
              } catch {
                // Fallback: some poppler builds do not zero-pad
                imgPath = `${prefix}-${p}.jpg`;
              }

              const imgBuffer = await fs.readFile(imgPath);
              assertPdfRequestActive(req, clientAborted);
              const size = readJpegSize(imgBuffer) ?? { width: 0, height: 0 };

              // Extract text for this page
              let text = "";
              try {
                const { stdout } = await execFileAsync("pdftotext", [
                  "-f",
                  String(p),
                  "-l",
                  String(p),
                  "-enc",
                  "UTF-8",
                  pdfPath,
                  "-",
                ]);
                text = stdout.replace(/\r/g, "").trim();
              } catch (e) {
                logger.warn({ err: e, page: p }, "Per-page text extraction failed");
              }

              assertPdfRequestActive(req, clientAborted);

              // If the page has little or no text, it is likely a scanned image —
              // run Tesseract OCR on the rendered JPEG to recover the text.
              let pageOcrUsed = false;
              if (text.length < MIN_TEXT_CHARS) {
                try {
                  const { stdout: ocrOut } = await execFileAsync(
                    "tesseract",
                    [imgPath, "stdout", "-l", tesseractLang, "--psm", "1"],
                    { maxBuffer: 1024 * 1024 * 8 },
                  );
                  const ocrText = sanitizeOcrText(ocrOut.replace(/\r/g, "").trim());
                  if (ocrText.length > text.length) {
                    logger.info({ page: p, chars: ocrText.length }, "OCR text used for page");
                    text = ocrText;
                    pageOcrUsed = true;
                    anyOcrUsed = true;
                  }
                } catch (e) {
                  logger.warn({ err: e, page: p }, "OCR fallback failed");
                }
              }

              assertPdfRequestActive(req, clientAborted);

              const objectPath = await objectStorage.uploadBuffer(
                `pdf-pages/${bookId}/${padded}.jpg`,
                imgBuffer,
                "image/jpeg",
              );

              assertPdfRequestActive(req, clientAborted);

              pages.push({
                pageNumber: p,
                imageUrl: objectPath,
                width: size.width,
                height: size.height,
                text,
                ocrUsed: pageOcrUsed,
                lowConfidence: computePageConfidence(text),
              });
            } catch (err) {
              if (!firstError) firstError = err;
              break;
            }
          }
        };

        await Promise.all(Array.from({ length: workerCount }, () => worker()));
        if (firstError) {
          throw firstError;
        }
        pages.sort((a, b) => a.pageNumber - b.pageNumber);
      }
    }

    if (usePureJsFallback) {
      for (const parsedPage of pureJsPages) {
        pages.push({
          pageNumber: parsedPage.pageNumber,
          imageUrl: "",
          width: parsedPage.width,
          height: parsedPage.height,
          text: parsedPage.text,
          ocrUsed: false,
          lowConfidence: computePageConfidence(parsedPage.text),
        });
      }
    }
    assertPdfRequestActive(req, clientAborted);

    const rawName = originalname.replace(/\.[^.]+$/, "");
    const suggestedTitle = rawName.replace(/[-_]/g, " ").replace(/\s{2,}/g, " ").trim();

    const expiresAt = new Date(Date.now() + PDF_PAGES_TTL_MS).toISOString();

    recordPdfOwner(bookId, userId);

    res.json({
      bookId,
      suggestedTitle,
      pageCount,
      pages,
      ocrUsed: anyOcrUsed,
      expiresAt,
      originalFileUrl,
    });
  } catch (err) {
    const wasCancelled = err instanceof PdfImportCancelledError || clientAborted || req.aborted;
    if (wasCancelled) {
      logger.warn({ bookId }, "PDF import cancelled; cleaning partial pages");
    } else {
      logger.error({ err, filename: originalname }, "PDF render failed");
    }
    // Best-effort cleanup: delete any page images that were already uploaded
    // before the error occurred so they do not linger in storage indefinitely.
    objectStorage.deletePdfPages(bookId).catch((cleanupErr) => {
      logger.warn({ err: cleanupErr, bookId }, "Partial-import cleanup failed");
    });
    if (!wasCancelled && !res.headersSent) {
      res.status(500).json({ error: "Failed to render PDF pages." });
    }
  } finally {
    req.off("aborted", onRequestAborted);
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
});

// POST /pdf/confirm/:bookId — mark a PDF book's pages as saved so orphan cleanup skips them
router.post(
  "/pdf/confirm/:bookId",
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const bookId = String(req.params.bookId ?? "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookId)) {
      res.status(400).json({ error: "Invalid bookId" });
      return;
    }

    const requester = req.user ?? { id: "guest:session", isGuest: true };
    const ownerId = await getPdfOwner(bookId, requester);
    if (ownerId && ownerId !== requester.id) {
      res.status(403).json({
        error: "You do not have permission to confirm these PDF pages.",
        code: "FORBIDDEN",
      });
      return;
    }

    try {
      markPdfSaved(bookId, req.user?.id);
      await objectStorage.markPdfFolderSaved(bookId);
      logger.info({ bookId }, "Confirmed PDF book pages as saved");
      res.json({ ok: true, bookId });
    } catch (err) {
      logger.error({ err, bookId }, "Failed to confirm PDF book pages");
      res.status(500).json({ error: "Failed to confirm PDF book pages." });
    }
  },
);

// DELETE /pdf/pages/:bookId — remove all rendered page images for a book
router.delete(
  "/pdf/pages/:bookId",
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const bookId = String(req.params.bookId ?? "");
    // Validate: must be a UUID (36 chars, hex + dashes)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookId)) {
      res.status(400).json({ error: "Invalid bookId" });
      return;
    }

    const hasIdentity =
      Boolean(req.headers.authorization?.startsWith("Bearer ")) ||
      Boolean(
        typeof req.headers["x-readwell-guest-id"] === "string" &&
          req.headers["x-readwell-guest-id"].trim().length > 0,
      );
    if (!hasIdentity) {
      res.status(401).json({ error: "Authentication required to delete PDF pages." });
      return;
    }

    const requester = req.user ?? { id: "guest:session", isGuest: true };
    const ownerId = await getPdfOwner(bookId, requester);
    if (ownerId && ownerId !== requester.id) {
      res.status(403).json({
        error: "You do not have permission to delete these PDF pages.",
        code: "FORBIDDEN",
      });
      return;
    }

    try {
      await objectStorage.deletePdfPages(bookId);
      clearPdfOwner(bookId);
      logger.info({ bookId }, "Deleted PDF page images");
      res.status(204).end();
    } catch (err) {
      logger.error({ err, bookId }, "Failed to delete PDF page images");
      res.status(500).json({ error: "Failed to delete PDF page images." });
    }
  },
);

export default router;
