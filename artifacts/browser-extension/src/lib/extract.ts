/**
 * Readability-style article extraction that runs inside the content script.
 *
 * Why not `document.body.textContent`? It drags in nav menus, cookie banners,
 * "related stories" rails, inline <script>/<style> text and hidden elements.
 * This module scores block-level candidates (paragraph length, punctuation,
 * link density, class/id hints) and returns clean, paragraph-separated text.
 *
 * It never mutates the live page: all work happens on a detached clone.
 */

export const MAX_ARTICLE_CHARS = 60_000;
export const MIN_ARTICLE_CHARS = 200;

export interface ExtractedArticle {
  title: string;
  author?: string;
  siteName?: string;
  publishedAt?: string;
  language: string;
  /** Clean paragraphs joined by blank lines. Empty when nothing readable was found. */
  text: string;
  wordCount: number;
  /** How the body was located; useful for debugging and tests. */
  strategy: "semantic" | "scored" | "body" | "none";
}

const UNLIKELY_RE =
  /(^|[\s_-])(comment|comments|disqus|cookie|consent|banner|sidebar|side-bar|advert|ads?|adsbygoogle|sponsor|promo|newsletter|subscribe|signup|share|sharing|social|related|recommend|popular|trending|breadcrumb|pagination|pager|menu|navbar|nav|footer|header|masthead|toolbar|modal|popup|overlay|paywall-gate)([\s_-]|$)/i;
const LIKELY_RE =
  /(article|body|content|entry|main|page|post|story|text|blog|prose|markdown)/i;

const STRIP_SELECTOR = [
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "embed",
  "svg",
  "canvas",
  "form",
  "button",
  "select",
  "input",
  "textarea",
  "nav",
  "footer",
  "aside",
  "dialog",
  "[hidden]",
  '[aria-hidden="true"]',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[role="dialog"]',
  '[role="alert"]',
  '[role="search"]',
  ".sr-only",
  ".visually-hidden",
  ".mw-editsection",
  ".navbox",
  ".reflist",
  "sup.reference",
  "#readwell-extension-host",
].join(",");

const BLOCK_TAGS = new Set([
  "P",
  "PRE",
  "BLOCKQUOTE",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "FIGCAPTION",
  "TD",
  "DD",
  "DT",
]);

function collapse(text: string): string {
  return text
    .replace(/[ \t\f\v\u00a0\u200b]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

function textLen(el: Element): number {
  return (el.textContent || "").replace(/\s+/g, " ").trim().length;
}

function linkDensity(el: Element): number {
  const total = textLen(el);
  if (total === 0) return 0;
  let linked = 0;
  el.querySelectorAll("a").forEach((a) => {
    linked += textLen(a);
  });
  return Math.min(1, linked / total);
}

function classWeight(el: Element): number {
  const sig = `${el.getAttribute("class") || ""} ${el.getAttribute("id") || ""}`;
  if (!sig.trim()) return 0;
  let weight = 0;
  if (UNLIKELY_RE.test(sig)) weight -= 25;
  if (LIKELY_RE.test(sig)) weight += 25;
  return weight;
}

function isInlineHidden(el: Element): boolean {
  const style = el.getAttribute("style") || "";
  return /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
}

function meta(doc: Document, ...selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const value = doc.querySelector(selector)?.getAttribute("content")?.trim();
    if (value) return value;
  }
  return undefined;
}

interface JsonLdInfo {
  author?: string;
  headline?: string;
  datePublished?: string;
}

function readJsonLd(doc: Document): JsonLdInfo {
  const out: JsonLdInfo = {};
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((node) => {
    if (out.author && out.headline) return;
    try {
      const parsed: unknown = JSON.parse(node.textContent || "");
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length) {
        const item = queue.shift();
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        if (Array.isArray(rec["@graph"]))
          queue.push(...(rec["@graph"] as unknown[]));
        const type = String(rec["@type"] || "");
        if (
          !/Article|BlogPosting|NewsArticle|Report|ScholarlyArticle/i.test(type)
        )
          continue;
        if (!out.headline && typeof rec.headline === "string")
          out.headline = rec.headline.trim();
        if (!out.datePublished && typeof rec.datePublished === "string") {
          out.datePublished = rec.datePublished;
        }
        if (!out.author) {
          const a = rec.author;
          const first = Array.isArray(a) ? a[0] : a;
          if (typeof first === "string") out.author = first.trim();
          else if (first && typeof first === "object") {
            const name = (first as Record<string, unknown>).name;
            if (typeof name === "string") out.author = name.trim();
          }
        }
      }
    } catch {
      // Malformed JSON-LD is common; ignore it.
    }
  });
  return out;
}

export function extractMetadata(
  doc: Document,
  url = "",
): Omit<ExtractedArticle, "text" | "wordCount" | "strategy"> {
  const ld = readJsonLd(doc);
  let hostname = "";
  try {
    hostname = new URL(url || doc.location?.href || "").hostname.replace(
      /^www\./,
      "",
    );
  } catch {
    hostname = "";
  }

  const h1 = doc.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim();
  const title =
    meta(doc, 'meta[property="og:title"]', 'meta[name="twitter:title"]') ||
    ld.headline ||
    h1 ||
    doc.title?.trim() ||
    hostname ||
    "Web Reading";

  const author =
    meta(
      doc,
      'meta[name="author"]',
      'meta[property="article:author"]',
      'meta[name="twitter:creator"]',
    ) ||
    ld.author ||
    doc
      .querySelector('a[rel~="author"], [itemprop="author"], .byline, .author')
      ?.textContent?.replace(/\s+/g, " ")
      .trim() ||
    undefined;

  return {
    title: title.slice(0, 300),
    author:
      author && author.length <= 120
        ? author.replace(/^by\s+/i, "")
        : undefined,
    siteName:
      meta(doc, 'meta[property="og:site_name"]') || hostname || undefined,
    publishedAt:
      meta(doc, 'meta[property="article:published_time"]') || ld.datePublished,
    language:
      doc.documentElement?.lang?.trim() ||
      meta(doc, 'meta[property="og:locale"]') ||
      "en",
  };
}

function blocksToText(root: Element): string {
  const parts: string[] = [];
  const seen = new Set<Element>();

  const visit = (el: Element) => {
    if (seen.has(el)) return;
    if (BLOCK_TAGS.has(el.tagName)) {
      // Skip a block that only wraps another block (avoid duplicates for <li><p>…</p></li>).
      const hasBlockChild = Array.from(el.children).some((c) =>
        BLOCK_TAGS.has(c.tagName),
      );
      if (!hasBlockChild || el.tagName === "LI") {
        seen.add(el);
        const txt = collapse(el.textContent || "");
        if (txt) {
          if (/^H[1-6]$/.test(el.tagName)) parts.push(txt);
          else if (el.tagName === "LI") parts.push(`• ${txt}`);
          else parts.push(txt);
        }
        return;
      }
    }
    for (const child of Array.from(el.children)) visit(child);
    // Text that sits directly inside a <div> with no block children still counts.
    if (!BLOCK_TAGS.has(el.tagName) && el.children.length === 0) {
      const txt = collapse(el.textContent || "");
      if (txt.length > 40) parts.push(txt);
    }
  };
  visit(root);

  // De-duplicate consecutive repeats (common with responsive duplicate markup).
  const deduped = parts.filter((p, i) => i === 0 || p !== parts[i - 1]);
  return deduped.join("\n\n");
}

function pruneClone(root: Element): void {
  root.querySelectorAll(STRIP_SELECTOR).forEach((n) => n.remove());
  Array.from(root.querySelectorAll("*")).forEach((el) => {
    // The clone is detached, so test containment against the root (not isConnected);
    // an ancestor removed earlier in this loop takes its descendants with it.
    if (el !== root && !root.contains(el)) return;
    if (isInlineHidden(el)) {
      el.remove();
      return;
    }
    // Only strip by class/id when the node is not itself clearly the article.
    const weight = classWeight(el);
    if (
      weight < 0 &&
      !el.querySelector('article, [itemprop="articleBody"]') &&
      linkDensity(el) > 0.25
    ) {
      el.remove();
    }
  });
}

function scoreCandidates(root: Element): Element | null {
  const scores = new Map<Element, number>();
  const paragraphs = root.querySelectorAll("p, pre, td, blockquote");
  paragraphs.forEach((p) => {
    const text = (p.textContent || "").replace(/\s+/g, " ").trim();
    if (text.length < 25) return;
    const parent = p.parentElement;
    if (!parent) return;
    const grand = parent.parentElement;

    let base = 1;
    base += (text.match(/[,，、]/g) || []).length;
    base += Math.min(3, Math.floor(text.length / 100));

    for (const [node, share] of [
      [parent, 1],
      [grand, 0.5],
    ] as const) {
      if (!node) continue;
      if (!scores.has(node)) scores.set(node, classWeight(node));
      scores.set(node, (scores.get(node) || 0) + base * share);
    }
  });

  let best: Element | null = null;
  let bestScore = 0;
  scores.forEach((score, node) => {
    const adjusted = score * (1 - linkDensity(node));
    if (adjusted > bestScore) {
      bestScore = adjusted;
      best = node;
    }
  });
  return best;
}

export function extractArticle(doc: Document, url = ""): ExtractedArticle {
  const metaInfo = extractMetadata(doc, url);
  const empty: ExtractedArticle = {
    ...metaInfo,
    text: "",
    wordCount: 0,
    strategy: "none",
  };
  if (!doc.body) return empty;

  // Raw text/plain or text/markdown pages rendered in a browser <pre>
  if (doc.contentType === "text/plain" || doc.contentType === "text/markdown") {
    const preText = (doc.body.querySelector("pre")?.textContent || doc.body.textContent || "")
      .replace(/\r\n?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, MAX_ARTICLE_CHARS);
    if (preText.length > 0) {
      return {
        ...metaInfo,
        text: preText,
        wordCount: preText.split(/\s+/).filter(Boolean).length,
        strategy: "body",
      };
    }
    return empty;
  }

  const clone = doc.body.cloneNode(true) as HTMLElement;
  pruneClone(clone);

  const finish = (
    text: string,
    strategy: ExtractedArticle["strategy"],
  ): ExtractedArticle => {
    const clipped = text.slice(0, MAX_ARTICLE_CHARS).trim();
    return {
      ...metaInfo,
      text: clipped,
      wordCount: clipped ? clipped.split(/\s+/).length : 0,
      strategy,
    };
  };

  // 1. Semantic containers — trust them when they hold enough real prose.
  const semanticSelectors = [
    '[itemprop="articleBody"]',
    "article",
    '[role="article"]',
    '[role="main"]',
    "main",
  ];
  for (const selector of semanticSelectors) {
    const nodes = Array.from(clone.querySelectorAll(selector));
    // Prefer the largest match (pages often have several <article> teasers).
    nodes.sort((a, b) => textLen(b) - textLen(a));
    const node = nodes[0];
    if (!node) continue;
    const text = blocksToText(node);
    if (text.length >= MIN_ARTICLE_CHARS && linkDensity(node) < 0.5) {
      return finish(text, "semantic");
    }
  }

  // 2. Scored candidate.
  const candidate = scoreCandidates(clone);
  if (candidate) {
    const text = blocksToText(candidate);
    if (text.length >= MIN_ARTICLE_CHARS) return finish(text, "scored");
  }

  // 3. Whole cleaned body as a last resort.
  const bodyText = blocksToText(clone);
  if (bodyText.length > 0) return finish(bodyText, "body");
  return empty;
}

/** True for URLs that look like PDFs by path or query (including arXiv /pdf/ID). */
export function looksLikePdfUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return (
      /\.pdf$/i.test(u.pathname) ||
      /\/pdf(?:\/|$)/i.test(u.pathname) ||
      /(?:^|[?&])(?:format|type)=pdf(?:&|$)/i.test(u.search)
    );
  } catch {
    return false;
  }
}

/** True for local file:// PDF tabs (requires Chrome's "Allow access to file URLs" toggle). */
export function isLocalPdfUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    return u.protocol === "file:" && /\.pdf$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/**
 * Finds an embedded PDF inside an HTML wrapper page (e.g. LMS portals,
 * <embed type="application/pdf">, <object type="application/pdf">, or <iframe src="*.pdf">).
 */
export function findEmbeddedPdfUrl(doc: Document, baseUrl = ""): string | undefined {
  const resolveHttp = (raw: string | null | undefined): string | undefined => {
    if (!raw) return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      const resolved = new URL(trimmed, baseUrl || doc.location?.href || undefined);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return undefined;
      return resolved.toString();
    } catch {
      return undefined;
    }
  };

  const typed = doc.querySelectorAll('embed[type*="pdf" i], object[type*="pdf" i]');
  for (const el of Array.from(typed)) {
    const url = resolveHttp(el.getAttribute("src") || el.getAttribute("data"));
    if (url) return url;
  }

  const frames = doc.querySelectorAll("iframe[src], embed[src], object[data]");
  for (const el of Array.from(frames)) {
    const url = resolveHttp(el.getAttribute("src") || el.getAttribute("data"));
    if (url && looksLikePdfUrl(url)) return url;
  }

  return undefined;
}
