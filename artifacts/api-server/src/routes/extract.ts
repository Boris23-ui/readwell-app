import { Router, type Response } from "express";
import { randomUUID } from "crypto";
import multer from "multer";
import { logger } from "../lib/logger";
import { aiGateway } from "../lib/aiGateway";
import { ObjectStorageService } from "../lib/objectStorage";
import { optionalAuth, type AuthenticatedRequest } from "../middlewares/auth";
import {
  buildUpgradeRequiredPayload,
  checkQuota,
  consumeUsage,
  getEntitlements,
} from "../lib/entitlements";
import { assertSafeUrl, UrlSafetyError } from "../lib/urlSafety";

const router = Router();
const objectStorage = new ObjectStorageService();

const MAX_EXTRACTED_HTML_BYTES = 300 * 1024; // 300 KB

function resolveImageExtension(mimeType: string, filename: string): string {
  const mimeLower = mimeType.toLowerCase();
  if (mimeLower === "image/png") return "png";
  if (mimeLower === "image/webp") return "webp";
  if (mimeLower === "image/jpeg" || mimeLower === "image/jpg") return "jpg";
  const extMatch = filename.toLowerCase().match(/\.(png|jpg|jpeg|webp)$/);
  if (extMatch) return extMatch[1] === "jpeg" ? "jpg" : extMatch[1];
  return "png";
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
}

export function renderPageWithParagraphs(pageData: any): Promise<string> {
  return pageData
    .getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
    .then((textContent: any) => {
      let lastY: number | null = null;
      let lastEndX: number | null = null;
      let lastHeight = 12;
      let prevLineStartX: number | null = null;
      let currentLineStartX: number | null = null;
      const items: Array<{ str: string; x: number; y: number; w: number; h: number }> = [];

      for (const item of textContent.items || []) {
        const str = typeof item.str === "string" ? item.str : "";
        if (!str) continue;
        const x = Array.isArray(item.transform) ? Number(item.transform[4]) || 0 : 0;
        const y = Array.isArray(item.transform) ? Number(item.transform[5]) || 0 : 0;
        const w = Number(item.width) || 0;
        const h = Number(item.height) || Math.abs(Number(item.transform?.[3])) || 12;
        items.push({ str, x, y, w, h });
      }

      // Estimate median body glyph height on the page so larger-font titles/headings
      // get clean paragraph breaks instead of being glued to adjacent body lines.
      const sortedHeights = items
        .filter((it) => it.str.trim().length > 0 && it.h > 0)
        .map((it) => it.h)
        .sort((a, b) => a - b);
      const medianHeight =
        sortedHeights.length > 0
          ? sortedHeights[Math.floor(sortedHeights.length / 2)]
          : 12;

      let pageText = "";
      for (const item of items) {
        if (lastY === null) {
          pageText += item.str;
          currentLineStartX = item.x;
        } else {
          const dy = Math.abs(item.y - lastY);
          const refHeight = Math.max(8, Math.min(24, (lastHeight + item.h) / 2));
          if (dy < 2) {
            // Same line: only insert a space if there is an actual horizontal word gap
            // so kerned glyph fragments of the same word ("Pro" + "positional") stay joined.
            const hasHorizontalWordGap =
              lastEndX !== null && item.x - lastEndX > Math.max(1.5, refHeight * 0.16);
            const needsSpace =
              hasHorizontalWordGap &&
              pageText.length > 0 &&
              !/\s$/.test(pageText) &&
              !/^\s/.test(item.str);
            pageText += (needsSpace ? " " : "") + item.str;
          } else {
            prevLineStartX = currentLineStartX;
            currentLineStartX = item.x;
            const isIndentedNewParagraph =
              prevLineStartX !== null &&
              item.x - prevLineStartX >= 10 &&
              item.x - prevLineStartX <= 60 &&
              /[.!?:"”’)]$/.test(pageText.trimEnd());
            const isHeadingFontTransition =
              sortedHeights.length >= 4 &&
              Math.abs(item.h - lastHeight) >= 1.5 &&
              (item.h >= medianHeight * 1.16 || lastHeight >= medianHeight * 1.16);

            if (dy > refHeight * 1.48 || isIndentedNewParagraph || isHeadingFontTransition) {
              // Paragraph or heading break (larger vertical gap, font-size transition, or indented line)
              pageText += "\n\n" + item.str;
            } else {
              // Normal line wrap within a paragraph
              pageText += "\n" + item.str;
            }
          }
        }
        lastY = item.y;
        lastHeight = item.h;
        lastEndX = item.w > 0 ? item.x + item.w : null;
      }
      return pageText + "\n\n";
    });
}

export interface PdfTextResult {
  text: string;
  title: string | null;
  author: string | null;
  totalPages: number;
  pagesRead: number;
  truncated: boolean;
}

/**
 * Paragraph-aware text extraction from PDF bytes, reading at most `maxPages`.
 * Used by URL imports (browser extension "save this PDF"), where the caller
 * has already enforced SSRF-safe fetching and byte limits.
 */
export async function extractTextFromPdfBuffer(
  buffer: Uint8Array | Buffer,
  maxPages: number | null,
): Promise<PdfTextResult> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;

  try {
    const totalPages: number = doc.numPages;
    const limit = maxPages === null ? totalPages : Math.min(totalPages, Math.max(1, maxPages));
    const parts: string[] = [];
    for (let p = 1; p <= limit; p++) {
      const page = await doc.getPage(p);
      parts.push(await renderPageWithParagraphs(page));
    }

    let title: string | null = null;
    let author: string | null = null;
    try {
      const meta = await doc.getMetadata();
      const info = (meta?.info ?? {}) as Record<string, unknown>;
      if (typeof info.Title === "string" && info.Title.trim()) title = info.Title.trim();
      if (typeof info.Author === "string" && info.Author.trim()) author = info.Author.trim();
    } catch {
      // Metadata is best-effort.
    }

    const text = parts
      .join("\n\n")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]{3,}/g, "  ")
      .replace(/\n{4,}/g, "\n\n\n")
      .trim();

    return { text, title, author, totalPages, pagesRead: limit, truncated: limit < totalPages };
  } finally {
    await doc.destroy().catch(() => {});
  }
}

export function sanitizeOriginalHtml(rawHtml: string): string {
  return rawHtml
    // Strip executable or frame-embedding elements
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*\/?>/gi, "")
    .replace(/<(iframe|object|embed|applet|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(iframe|object|embed|applet|base)\b[^>]*\/?>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, "")
    // Strip inline event handlers (onclick=, onload=, onerror=, etc.)
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    // Neutralize javascript:/vbscript:/data:text/html URIs
    .replace(
      /(\b(?:href|src|action|formaction)\s*=\s*["'])\s*(?:javascript:|vbscript:|data\s*:\s*text\/html)[^"']*/gi,
      "$1#",
    )
    .trim();
}

// Keep files in memory (no disk I/O needed)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB max
  fileFilter(_req, file, cb) {
    const allowed = ["application/pdf", "text/plain", "text/markdown", "text/html", "image/png", "image/jpeg", "image/jpg", "image/webp"];
    const extOk = /\.(pdf|txt|md|markdown|html|htm|png|jpg|jpeg|webp)$/i.test(file.originalname);
    if (allowed.includes(file.mimetype) || extOk) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}`));
    }
  },
});

router.post(
  "/extract-text",
  optionalAuth,
  upload.single("file"),
  async (req: AuthenticatedRequest, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: "No file uploaded" });
      return;
    }

    const userId = req.user!.id;
    const quota = await checkQuota(userId, "dailyExtracts", 1);
    if (!quota.allowed) {
      res.status(402).json(
        buildUpgradeRequiredPayload({
          feature: "dailyExtracts",
          tier: quota.entitlement.tier,
          limit: quota.limit ?? 3,
          used: quota.used,
        }),
      );
      return;
    }

    const { originalname, mimetype, buffer } = req.file;
    logger.info({ filename: originalname, mimetype, size: buffer.length }, "Extracting text from file");

  try {
    let text = "";
    let originalHtml: string | undefined;
    const isImageUpload =
      mimetype.startsWith("image/") || /\.(png|jpg|jpeg|webp)$/i.test(originalname);

    if (isImageUpload) {
      const imgExt = resolveImageExtension(mimetype, originalname);
      const normalizedMime =
        mimetype && mimetype.startsWith("image/")
          ? mimetype.toLowerCase() === "image/jpg"
            ? "image/jpeg"
            : mimetype.toLowerCase()
          : imgExt === "jpg"
            ? "image/jpeg"
            : `image/${imgExt}`;

      const originalFileUrl = await objectStorage.uploadBuffer(
        `uploads/images/${randomUUID()}.${imgExt}`,
        buffer,
        normalizedMime,
      );

      const textOnly =
        typeof aiGateway.getModelConfig === "function"
          ? aiGateway.getModelConfig().textOnly
          : true;

      let ocrSkipped = false;
      let ocrText = "";

      if (textOnly) {
        ocrSkipped = true;
      } else {
        try {
          const base64Data = buffer.toString("base64");
          const aiResponse = await aiGateway.generate({
            purpose: "ocr",
            priority: "standard",
            prompt:
              "Extract all the text from this image exactly as it is written. Only return the text, no other comments.",
            systemInstruction:
              "You are an OCR expert. Extract the text perfectly from the image.",
            maxOutputTokens: 2048,
            image: {
              mimeType: normalizedMime,
              data: base64Data,
            },
            fallbackFn: () => {
              throw new Error("Cannot extract text from image without AI");
            },
          });
          ocrText = (aiResponse.text ?? "")
            .replace(/\r\n/g, "\n")
            .replace(/\r/g, "\n")
            .replace(/[ \t]{3,}/g, "  ")
            .replace(/\n{4,}/g, "\n\n\n")
            .trim();
          if (!ocrText) {
            ocrSkipped = true;
          }
        } catch (ocrErr) {
          logger.warn({ err: ocrErr, filename: originalname }, "Image OCR failed; preserving original image");
          ocrSkipped = true;
        }
      }

      const finalText = ocrSkipped
        ? `[Image document: ${originalname}]\n\nView the original image in full fidelity using Original View.`
        : ocrText;

      const rawName = originalname.replace(/\.[^.]+$/, "");
      const suggestedTitle = rawName.replace(/[-_]/g, " ").replace(/\s{2,}/g, " ").trim();
      const wordCount = countWords(finalText);

      await consumeUsage(userId, "extracts", 1);

      res.status(200).json({
        text: finalText,
        wordCount,
        chars: finalText.length,
        title: suggestedTitle,
        suggestedTitle,
        originalFileUrl,
        originalFormat: "image",
        originalMimeType: normalizedMime,
        originalFileName: originalname,
        ...(ocrSkipped ? { ocrSkipped: true } : {}),
      });
      return;
    }

    if (mimetype === "application/pdf" || originalname.toLowerCase().endsWith(".pdf")) {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const doc = await pdfjs.getDocument({
          data: new Uint8Array(buffer),
          useSystemFonts: true,
          isEvalSupported: false,
          verbosity: 0,
        }).promise;
        try {
          const parts: string[] = [];
          for (let p = 1; p <= doc.numPages; p++) {
            const pageData = await doc.getPage(p);
            parts.push(await renderPageWithParagraphs(pageData));
          }
          text = parts.join("\n\n");
        } finally {
          await doc.destroy().catch(() => {});
        }
      } catch {
        // Fallback to pdf-parse if pdfjs-dist is unavailable
        const pdfParse = (await import("pdf-parse")).default;
        try {
          const data = await pdfParse(buffer, { pagerender: renderPageWithParagraphs });
          text = data.text;
        } catch {
          const fallbackData = await pdfParse(buffer);
          text = fallbackData.text;
        }
      }
    } else if (mimetype === "text/html" || /\.(html|htm)$/i.test(originalname)) {
      const rawHtml = buffer.toString("utf-8");
      originalHtml = sanitizeOriginalHtml(rawHtml).slice(0, 500_000);
      // Strip script and style blocks
      const withoutScripts = rawHtml
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
        .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
        .replace(/<!--[\s\S]*?-->/g, "");
      // Convert block elements to newlines
      const withBlockSpacing = withoutScripts
        .replace(/<\/(p|div|h[1-6]|li|article|section|blockquote)>/gi, "\n\n")
        .replace(/<br\s*\/?>/gi, "\n");
      // Strip all remaining tags
      const stripped = withBlockSpacing.replace(/<[^>]+>/g, "");
      // Decode basic HTML entities
      text = stripped
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
    } else {
      // Plain text / markdown — decode directly
      text = buffer.toString("utf-8");
    }

    // Clean up the extracted text
    text = text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[ \t]{3,}/g, "  ")  // collapse excessive spaces/tabs
      .replace(/\n{4,}/g, "\n\n\n") // max 3 consecutive newlines
      .trim();

    if (text.length < 30) {
      res.status(422).json({ error: "Could not extract readable text from this file." });
      return;
    }

    // Derive a clean title from the filename (strip extension, replace separators)
    const rawName = originalname.replace(/\.[^.]+$/, "");
    const suggestedTitle = rawName.replace(/[-_]/g, " ").replace(/\s{2,}/g, " ").trim();

    await consumeUsage(userId, "extracts", 1);

    res.json({
      text,
      suggestedTitle,
      chars: text.length,
      ...(originalHtml ? { originalHtml } : {}),
    });
  } catch (err) {
    logger.error({ err, filename: originalname }, "Text extraction failed");
    res.status(500).json({ error: "Failed to extract text from file." });
  }
});

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 12_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB, same cap as /extract-text uploads

function isPdfMime(mime: string, url: string): boolean {
  if (mime === "application/pdf" || mime === "application/x-pdf") return true;
  // Many hosts serve PDFs as octet-stream (e.g. arXiv, repositories); check path/query hints.
  if (mime === "application/octet-stream") {
    try {
      const u = new URL(url);
      return (
        /\.pdf$/i.test(u.pathname) ||
        /\/pdf(?:\/|$)/i.test(u.pathname) ||
        /(?:^|[?&])(?:format|type)=pdf(?:&|$)/i.test(u.search)
      );
    } catch {
      return false;
    }
  }
  return false;
}

async function readResponseBytesWithLimit(
  response: globalThis.Response,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; tooLarge: boolean }> {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { bytes: new Uint8Array(0), tooLarge: true };
        }
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes: merged, tooLarge: false };
  }
  const buf = await response.arrayBuffer();
  if (buf.byteLength > maxBytes) return { bytes: new Uint8Array(0), tooLarge: true };
  return { bytes: new Uint8Array(buf), tooLarge: false };
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201d",
  ldquo: "\u201c",
  copy: "\u00a9",
  reg: "\u00ae",
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&([a-zA-Z0-9]+);/g, (full, name) => {
      if (name === "#39") return "'";
      return NAMED_HTML_ENTITIES[name.toLowerCase()] ?? full;
    });
}

function extractMetaContent(html: string, attrName: string, attrValue: string): string | null {
  const escapedVal = attrValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern1 = new RegExp(
    `<meta\\b[^>]*\\b${attrName}=["']${escapedVal}["'][^>]*\\bcontent=["']([^"']*)["'][^>]*>`,
    "i",
  );
  const pattern2 = new RegExp(
    `<meta\\b[^>]*\\bcontent=["']([^"']*)["'][^>]*\\b${attrName}=["']${escapedVal}["'][^>]*>`,
    "i",
  );
  const match = html.match(pattern1) || html.match(pattern2);
  if (!match || !match[1]) return null;
  const decoded = decodeHtmlEntities(match[1]).replace(/\s+/g, " ").trim();
  return decoded || null;
}

function stripTagsToReadableText(fragment: string): string {
  const cleaned = fragment
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");

  const withBreaks = cleaned
    .replace(/<\/(p|div|h[1-6]|li|blockquote|section|article|tr|pre)>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n");

  const withoutTags = withBreaks.replace(/<[^>]+>/g, " ");
  const decoded = decodeHtmlEntities(withoutTags);

  return decoded
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const ALLOWED_ARTICLE_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "figure", "img", "figcaption", "blockquote",
  "ul", "ol", "li",
  "table", "thead", "tbody", "tr", "th", "td",
  "pre", "code", "br", "hr",
  "a", "strong", "b", "em", "i",
  "picture", "source",
]);

const VOID_ARTICLE_TAGS = new Set(["br", "hr", "img", "source"]);

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function isPlaceholderOrBlockedUrl(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return true;
  if (
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("vbscript:") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return true;
  }
  return false;
}

function resolveSafeHttpUrl(raw: string | undefined, baseUrl: string): string | null {
  if (!raw) return null;
  const decoded = decodeHtmlEntities(raw).trim();
  if (isPlaceholderOrBlockedUrl(decoded)) return null;
  try {
    const resolved = new URL(decoded, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

function resolveSafeSrcset(raw: string | undefined, baseUrl: string): string | null {
  if (!raw) return null;
  const decoded = decodeHtmlEntities(raw).trim();
  if (!decoded) return null;
  const candidates = decoded
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const resolvedParts: string[] = [];
  for (const part of candidates) {
    const match = part.match(/^(\S+)(\s+\S+)?$/);
    if (!match) continue;
    const absUrl = resolveSafeHttpUrl(match[1], baseUrl);
    if (!absUrl) continue;
    resolvedParts.push(match[2] ? `${absUrl}${match[2]}` : absUrl);
  }
  return resolvedParts.length > 0 ? resolvedParts.join(", ") : null;
}

function parseTagAttributes(attrString: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const key = match[1].toLowerCase();
    // Never retain inline event handlers
    if (key.startsWith("on")) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (!attrs.has(key)) {
      attrs.set(key, value);
    }
  }
  return attrs;
}

function truncateUtf8Safe(html: string, maxBytes: number): string {
  if (Buffer.byteLength(html, "utf-8") <= maxBytes) return html;
  let sliced = Buffer.from(html, "utf-8").subarray(0, maxBytes).toString("utf-8");
  // Drop a potentially half-decoded trailing replacement char or open tag
  sliced = sliced.replace(/\uFFFD+$/, "").replace(/<[^>]*$/, "");
  return sliced.trim();
}

export function sanitizeArticleHtml(
  fragment: string,
  baseUrl: string,
  maxBytes: number = MAX_EXTRACTED_HTML_BYTES,
): string {
  const withoutDangerous = fragment
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|iframe|object|embed|form|noscript|applet|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(
      /<(script|style|iframe|object|embed|form|noscript|applet|template|base|meta|link)\b[^>]*\/?>/gi,
      "",
    );

  const sanitized = withoutDangerous.replace(
    /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g,
    (_full, closingSlash: string, rawTag: string, attrString: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_ARTICLE_TAGS.has(tag)) {
        return "";
      }

      if (closingSlash) {
        return VOID_ARTICLE_TAGS.has(tag) ? "" : `</${tag}>`;
      }

      const attrs = parseTagAttributes(attrString);
      const outAttrs: string[] = [];

      if (tag === "img") {
        const rawSrc = attrs.get("src");
        let resolvedSrc = resolveSafeHttpUrl(rawSrc, baseUrl);
        if (!resolvedSrc) {
          for (const lazyAttr of ["data-src", "data-lazy-src", "data-original", "data-url"]) {
            resolvedSrc = resolveSafeHttpUrl(attrs.get(lazyAttr), baseUrl);
            if (resolvedSrc) break;
          }
        }
        if (!resolvedSrc) {
          return "";
        }
        outAttrs.push(`src="${escapeHtmlAttr(resolvedSrc)}"`);
        for (const safeAttr of ["alt", "title", "width", "height"]) {
          const val = attrs.get(safeAttr);
          if (val !== undefined && val !== "") {
            outAttrs.push(`${safeAttr}="${escapeHtmlAttr(decodeHtmlEntities(val))}"`);
          }
        }
        outAttrs.push(`loading="lazy"`);
      } else if (tag === "source") {
        const resolvedSrc = resolveSafeHttpUrl(attrs.get("src"), baseUrl);
        const resolvedSrcset = resolveSafeSrcset(
          attrs.get("srcset") || attrs.get("data-srcset"),
          baseUrl,
        );
        if (!resolvedSrc && !resolvedSrcset) {
          return "";
        }
        if (resolvedSrc) {
          outAttrs.push(`src="${escapeHtmlAttr(resolvedSrc)}"`);
        }
        if (resolvedSrcset) {
          outAttrs.push(`srcset="${escapeHtmlAttr(resolvedSrcset)}"`);
        }
        for (const safeAttr of ["type", "media"]) {
          const val = attrs.get(safeAttr);
          if (val) {
            outAttrs.push(`${safeAttr}="${escapeHtmlAttr(decodeHtmlEntities(val))}"`);
          }
        }
      } else if (tag === "a") {
        const resolvedHref = resolveSafeHttpUrl(attrs.get("href"), baseUrl);
        if (resolvedHref) {
          outAttrs.push(`href="${escapeHtmlAttr(resolvedHref)}"`);
          outAttrs.push(`rel="noopener noreferrer"`);
        }
        const title = attrs.get("title");
        if (title) {
          outAttrs.push(`title="${escapeHtmlAttr(decodeHtmlEntities(title))}"`);
        }
      } else if (tag === "td" || tag === "th") {
        for (const numAttr of ["colspan", "rowspan"]) {
          const val = attrs.get(numAttr);
          if (val && /^\d+$/.test(val.trim())) {
            outAttrs.push(`${numAttr}="${val.trim()}"`);
          }
        }
        const scope = attrs.get("scope");
        if (scope && /^(row|col|rowgroup|colgroup)$/i.test(scope.trim())) {
          outAttrs.push(`scope="${scope.trim().toLowerCase()}"`);
        }
      } else if (tag === "ol") {
        const start = attrs.get("start");
        if (start && /^\d+$/.test(start.trim())) {
          outAttrs.push(`start="${start.trim()}"`);
        }
        const type = attrs.get("type");
        if (type && /^[1aAiI]$/.test(type.trim())) {
          outAttrs.push(`type="${type.trim()}"`);
        }
      }

      const attrSuffix = outAttrs.length > 0 ? ` ${outAttrs.join(" ")}` : "";
      if (VOID_ARTICLE_TAGS.has(tag)) {
        return `<${tag}${attrSuffix} />`;
      }
      return `<${tag}${attrSuffix}>`;
    },
  );

  const normalized = sanitized
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return truncateUtf8Safe(normalized, maxBytes);
}

export function extractArticleFromHtml(
  rawContent: string,
  sourceUrl: string,
  contentType = "text/html",
): {
  title: string;
  author: string | null;
  text: string;
  wordCount: number;
  originalHtml?: string;
} {
  const normalizedType = contentType.split(";")[0].trim().toLowerCase();
  const hostnameFallback = (() => {
    try {
      return new URL(sourceUrl).hostname;
    } catch {
      return "Imported Article";
    }
  })();

  if (normalizedType === "text/plain") {
    const plainText = rawContent
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\n{4,}/g, "\n\n\n")
      .trim();
    const wordCount = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
    return {
      title: hostnameFallback,
      author: null,
      text: plainText,
      wordCount,
    };
  }

  const ogTitle =
    extractMetaContent(rawContent, "property", "og:title") ||
    extractMetaContent(rawContent, "name", "twitter:title");
  const titleTagMatch = rawContent.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const h1Match = rawContent.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const rawTitle =
    ogTitle ||
    (titleTagMatch ? decodeHtmlEntities(titleTagMatch[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() : "") ||
    (h1Match ? decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() : "") ||
    hostnameFallback;

  const authorRelMatch = rawContent.match(
    /<a\b[^>]*\brel=["'][^"']*\bauthor\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
  );
  const author =
    extractMetaContent(rawContent, "name", "author") ||
    extractMetaContent(rawContent, "property", "article:author") ||
    extractMetaContent(rawContent, "name", "twitter:creator") ||
    (authorRelMatch
      ? decodeHtmlEntities(authorRelMatch[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() || null
      : null);

  const withoutHead = rawContent.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, " ");
  const articleMatch = withoutHead.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = withoutHead.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const bodyMatch = withoutHead.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  let text = "";
  let selectedFragment = "";
  if (articleMatch?.[1]) {
    const candidate = stripTagsToReadableText(articleMatch[1]);
    if (candidate.length >= 200) {
      text = candidate;
      selectedFragment = articleMatch[1];
    }
  }
  if (!text && mainMatch?.[1]) {
    const candidate = stripTagsToReadableText(mainMatch[1]);
    if (candidate.length >= 200) {
      text = candidate;
      selectedFragment = mainMatch[1];
    }
  }
  if (!text) {
    selectedFragment = bodyMatch?.[1] ?? withoutHead;
    text = stripTagsToReadableText(selectedFragment);
  }

  const originalHtml = sanitizeArticleHtml(
    selectedFragment,
    sourceUrl,
    MAX_EXTRACTED_HTML_BYTES,
  );

  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
  return {
    title: rawTitle,
    author,
    text,
    wordCount,
    originalHtml,
  };
}

async function readResponseWithByteLimit(
  response: globalThis.Response,
  maxBytes: number,
): Promise<{ text: string; tooLarge: boolean }> {
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { text: "", tooLarge: true };
        }
        chunks.push(value);
      }
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return {
      text: new TextDecoder("utf-8", { fatal: false }).decode(merged),
      tooLarge: false,
    };
  }

  const buf = await response.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { text: "", tooLarge: true };
  }
  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(buf),
    tooLarge: false,
  };
}

router.post(
  "/extract-url",
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as { url?: unknown; source?: unknown };
    const userId = req.user!.id;
    const isExtensionSource =
      body.source === "extension" ||
      String(req.headers["x-readwell-source"] || "").toLowerCase() === "extension";

    let currentUrl: string;
    try {
      const parsed = await assertSafeUrl(body.url);
      currentUrl = parsed.toString();
    } catch (err) {
      if (err instanceof UrlSafetyError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({ error: "Invalid URL.", code: "INVALID_URL" });
      return;
    }

    const extractQuota = await checkQuota(userId, "dailyExtracts", 1);
    if (!extractQuota.allowed) {
      res.status(402).json(
        buildUpgradeRequiredPayload({
          feature: "dailyExtracts",
          tier: extractQuota.entitlement.tier,
          limit: extractQuota.limit ?? 3,
          used: extractQuota.used,
        }),
      );
      return;
    }

    if (isExtensionSource) {
      const extQuota = await checkQuota(userId, "extensionMonthlySaves", 1);
      if (!extQuota.allowed) {
        res.status(402).json(
          buildUpgradeRequiredPayload({
            feature: "extensionMonthlySaves",
            tier: extQuota.entitlement.tier,
            limit: extQuota.limit ?? 5,
            used: extQuota.used,
          }),
        );
        return;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      let response: globalThis.Response | null = null;

      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        await assertSafeUrl(currentUrl);

        response = await fetch(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent": "ReadWellBot/1.0 (+https://readwell.app)",
            Accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9",
          },
        });

        if (
          response.status === 301 ||
          response.status === 302 ||
          response.status === 303 ||
          response.status === 307 ||
          response.status === 308
        ) {
          await response.body?.cancel().catch(() => {});
          if (hop === MAX_REDIRECTS) {
            res.status(400).json({
              error: "Too many redirects while fetching URL.",
              code: "TOO_MANY_REDIRECTS",
            });
            return;
          }
          const location = response.headers.get("location");
          if (!location) {
            res.status(502).json({
              error: "Redirect response missing Location header.",
              code: "UPSTREAM_FETCH_ERROR",
            });
            return;
          }
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }

        break;
      }

      if (!response) {
        res.status(502).json({
          error: "Failed to fetch URL.",
          code: "UPSTREAM_FETCH_ERROR",
        });
        return;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        res.status(422).json({
          error: `Upstream returned HTTP ${response.status}.`,
          code: "UPSTREAM_HTTP_ERROR",
        });
        return;
      }

      const rawContentType = response.headers.get("content-type") || "";
      const mime = rawContentType.split(";")[0].trim().toLowerCase();

      if (isPdfMime(mime, currentUrl)) {
        const declared = Number(response.headers.get("content-length"));
        if (Number.isFinite(declared) && declared > MAX_PDF_BYTES) {
          await response.body?.cancel().catch(() => {});
          res.status(413).json({
            error: "The PDF exceeds the 20 MB import limit.",
            code: "CONTENT_TOO_LARGE",
          });
          return;
        }

        const { bytes, tooLarge } = await readResponseBytesWithLimit(response, MAX_PDF_BYTES);
        if (tooLarge) {
          res.status(413).json({
            error: "The PDF exceeds the 20 MB import limit.",
            code: "CONTENT_TOO_LARGE",
          });
          return;
        }
        // Real PDFs start with %PDF; reject mislabeled payloads before parsing.
        const magic = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
        if (!magic.includes("%PDF-")) {
          res.status(422).json({
            error: "The URL did not return a valid PDF.",
            code: "INVALID_PDF",
          });
          return;
        }

        const entitlement = await getEntitlements(userId);
        let pdf: PdfTextResult;
        try {
          pdf = await extractTextFromPdfBuffer(bytes, entitlement.limits.maxPdfPages);
        } catch (pdfErr) {
          logger.warn({ err: pdfErr, url: currentUrl }, "PDF URL extraction failed");
          res.status(422).json({
            error: "Could not read this PDF. It may be encrypted or corrupted.",
            code: "INVALID_PDF",
          });
          return;
        }

        if (pdf.text.length < 30) {
          res.status(422).json({
            error:
              "This PDF has no selectable text (it may be a scan). Import it in the ReadWell app to use OCR.",
            code: "EXTRACTION_EMPTY",
          });
          return;
        }

        await consumeUsage(userId, "extracts", 1);
        if (isExtensionSource) {
          await consumeUsage(userId, "extensionSavesMonth", 1);
        }

        const pathName = (() => {
          try {
            const last = decodeURIComponent(new URL(currentUrl).pathname.split("/").pop() || "");
            return last.replace(/\.pdf$/i, "").replace(/[-_]+/g, " ").trim();
          } catch {
            return "";
          }
        })();

        res.json({
          title: pdf.title || pathName || new URL(currentUrl).hostname,
          author: pdf.author,
          text: pdf.text,
          wordCount: pdf.text.split(/\s+/).filter(Boolean).length,
          sourceUrl: currentUrl,
          kind: "pdf",
          totalPages: pdf.totalPages,
          pagesRead: pdf.pagesRead,
          truncated: pdf.truncated,
        });
        return;
      }

      if (
        mime &&
        mime !== "text/html" &&
        mime !== "application/xhtml+xml" &&
        mime !== "text/plain"
      ) {
        await response.body?.cancel().catch(() => {});
        res.status(415).json({
          error: `Unsupported content type: ${mime}`,
          code: "UNSUPPORTED_CONTENT_TYPE",
        });
        return;
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredSize = Number(contentLengthHeader);
        if (Number.isFinite(declaredSize) && declaredSize > MAX_HTML_BYTES) {
          await response.body?.cancel().catch(() => {});
          res.status(413).json({
            error: "The target page exceeds the 2 MB extraction limit.",
            code: "CONTENT_TOO_LARGE",
          });
          return;
        }
      }

      const { text: rawHtml, tooLarge } = await readResponseWithByteLimit(
        response,
        MAX_HTML_BYTES,
      );
      if (tooLarge) {
        res.status(413).json({
          error: "The target page exceeds the 2 MB extraction limit.",
          code: "CONTENT_TOO_LARGE",
        });
        return;
      }

      const extracted = extractArticleFromHtml(rawHtml, currentUrl, mime || "text/html");
      if (extracted.text.length < 30) {
        res.status(422).json({
          error: "Could not extract readable article text from this URL.",
          code: "EXTRACTION_EMPTY",
        });
        return;
      }

      await consumeUsage(userId, "extracts", 1);
      if (isExtensionSource) {
        await consumeUsage(userId, "extensionSavesMonth", 1);
      }

      res.json({
        title: extracted.title,
        author: extracted.author,
        text: extracted.text,
        wordCount: extracted.wordCount,
        sourceUrl: currentUrl,
        ...(extracted.originalHtml !== undefined
          ? { originalFormat: "html", originalHtml: extracted.originalHtml }
          : {}),
      });
    } catch (err: any) {
      if (err instanceof UrlSafetyError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      if (
        err?.name === "AbortError" ||
        err?.name === "TimeoutError" ||
        controller.signal.aborted
      ) {
        res.status(504).json({
          error: "Timed out while fetching the target URL.",
          code: "UPSTREAM_TIMEOUT",
        });
        return;
      }
      logger.warn({ err, url: currentUrl }, "URL extraction failed");
      res.status(502).json({
        error: "Failed to fetch article from the target URL.",
        code: "UPSTREAM_FETCH_ERROR",
      });
    } finally {
      clearTimeout(timer);
    }
  },
);

export default router;
