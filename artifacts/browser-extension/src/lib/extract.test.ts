import { describe, expect, it } from "vitest";
import {
  extractArticle,
  extractMetadata,
  findEmbeddedPdfUrl,
  looksLikePdfUrl,
} from "./extract.ts";

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

const PROSE = (n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `<p>Paragraph ${i + 1}: reading comprehension improves, in measurable ways, when readers pause, reflect, and test themselves on what they just read.</p>`,
  ).join("\n");

describe("extractArticle", () => {
  it("returns only the <article> prose and drops nav, footer, aside and scripts", () => {
    const doc =
      parse(`<html lang="en"><head><title>Fallback</title></head><body>
      <nav><a href="/">Home</a><a href="/about">About</a></nav>
      <script>window.secret = "tracking-code"</script>
      <article><h1>Deep Reading</h1>${PROSE(4)}</article>
      <aside><p>Subscribe to our newsletter for more stories like this one every week!</p></aside>
      <footer>© 2026 Example Corp. All rights reserved.</footer>
    </body></html>`);
    const out = extractArticle(doc, "https://example.com/a");
    expect(out.strategy).toBe("semantic");
    expect(out.text).toContain("Deep Reading");
    expect(out.text).toContain("Paragraph 4");
    expect(out.text).not.toContain("tracking-code");
    expect(out.text).not.toContain("Subscribe to our newsletter");
    expect(out.text).not.toContain("All rights reserved");
    expect(out.text).not.toContain("About");
    expect(out.text.split("\n\n").length).toBeGreaterThanOrEqual(5);
  });

  it("picks the largest <article> when a page has teaser articles", () => {
    const doc = parse(`<body>
      <article><h2>Teaser</h2><p>Short blurb that links elsewhere.</p></article>
      <article><h1>Real story</h1>${PROSE(5)}</article>
    </body>`);
    const out = extractArticle(doc);
    expect(out.text).toContain("Real story");
    expect(out.text).not.toContain("Short blurb");
  });

  it("falls back to scoring on div-soup pages with no semantic tags", () => {
    const doc = parse(`<body>
      <div class="menu"><a href="/1">One</a> <a href="/2">Two</a> <a href="/3">Three</a></div>
      <div class="wrapper"><div class="post-content">${PROSE(5)}</div></div>
      <div class="sidebar-widget"><p>Trending now: ten tips, tricks, hacks, and more that you will never believe.</p></div>
    </body>`);
    const out = extractArticle(doc);
    expect(out.strategy).toBe("scored");
    expect(out.text).toContain("Paragraph 1");
    expect(out.text).not.toContain("Trending now");
  });

  it("ignores elements hidden via aria-hidden or inline display:none", () => {
    const doc = parse(`<body><article>${PROSE(3)}
      <div aria-hidden="true"><p>Hidden duplicate content for screen readers that should vanish entirely.</p></div>
      <div style="display:none"><p>Display none content that must never be saved into the reader library.</p></div>
    </article></body>`);
    const out = extractArticle(doc);
    expect(out.text).not.toContain("Hidden duplicate");
    expect(out.text).not.toContain("Display none");
  });

  it("does not mutate the live document", () => {
    const doc = parse(
      `<body><nav>menu</nav><article>${PROSE(3)}</article><script>1</script></body>`,
    );
    const before = doc.body.innerHTML;
    extractArticle(doc);
    expect(doc.body.innerHTML).toBe(before);
  });

  it("keeps list items as bullets without duplicating nested paragraphs", () => {
    const doc = parse(
      `<body><article>${PROSE(2)}<ul><li><p>First point worth remembering for later review sessions.</p></li><li>Second point</li></ul></article></body>`,
    );
    const out = extractArticle(doc);
    expect(out.text.match(/First point/g)).toHaveLength(1);
    expect(out.text).toContain("• Second point");
  });

  it("returns an empty result (not junk) for pages with no readable content", () => {
    const doc = parse(
      '<body><nav><a href="/">Home</a></nav><script>x()</script></body>',
    );
    const out = extractArticle(doc, "https://example.com/app");
    expect(out.text).toBe("");
    expect(out.strategy).toBe("none");
  });

  it("caps very long articles", () => {
    const doc = parse(`<body><article>${PROSE(2000)}</article></body>`);
    expect(extractArticle(doc).text.length).toBeLessThanOrEqual(60_000);
  });
});

describe("extractMetadata", () => {
  it("prefers og:title, JSON-LD author and reports language and site", () => {
    const doc = parse(`<html lang="fr"><head>
      <title>Raw title | Site</title>
      <meta property="og:title" content="Clean OG Title">
      <meta property="og:site_name" content="The Site">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","headline":"LD headline","author":[{"@type":"Person","name":"Ada Lovelace"}],"datePublished":"2026-01-02"}]}</script>
    </head><body></body></html>`);
    const m = extractMetadata(doc, "https://www.example.com/x");
    expect(m.title).toBe("Clean OG Title");
    expect(m.author).toBe("Ada Lovelace");
    expect(m.siteName).toBe("The Site");
    expect(m.publishedAt).toBe("2026-01-02");
    expect(m.language).toBe("fr");
  });

  it("survives malformed JSON-LD and falls back to <title>, hostname", () => {
    const doc = parse(
      `<head><title>Only Title</title><script type="application/ld+json">{oops</script></head><body></body>`,
    );
    const m = extractMetadata(doc, "https://www.example.org/p");
    expect(m.title).toBe("Only Title");
    expect(m.siteName).toBe("example.org");
    expect(m.author).toBeUndefined();
  });

  it('strips a "By " prefix from bylines', () => {
    const doc = parse(
      `<body><span class="byline">By Grace Hopper</span></body>`,
    );
    expect(extractMetadata(doc).author).toBe("Grace Hopper");
  });
});

describe("looksLikePdfUrl", () => {
  it.each([
    ["https://arxiv.org/pdf/1706.03762.pdf", true],
    ["https://arxiv.org/pdf/2303.08774", true],
    ["https://openreview.net/pdf?id=abc123", true],
    ["https://example.com/report.PDF", true],
    ["https://example.com/dl?format=pdf", true],
    ["https://example.com/article.html", false],
    ["file:///tmp/book.pdf", false],
    ["not a url", false],
    [undefined, false],
  ])("%s -> %s", (url, expected) => {
    expect(looksLikePdfUrl(url as string | undefined)).toBe(expected);
  });
});

describe("findEmbeddedPdfUrl", () => {
  it("detects embedded <embed type=application/pdf> and resolves relative URLs", () => {
    const doc = parse(
      '<body><embed type="application/pdf" src="/files/syllabus.pdf"></body>',
    );
    expect(findEmbeddedPdfUrl(doc, "https://uni.edu/course/101")).toBe(
      "https://uni.edu/files/syllabus.pdf",
    );
  });

  it("detects PDF inside an iframe and ignores javascript: URIs", () => {
    const doc = parse(
      '<body><embed type="application/pdf" src="javascript:alert(1)"><iframe src="https://arxiv.org/pdf/2303.08774"></iframe></body>',
    );
    expect(findEmbeddedPdfUrl(doc, "https://example.com")).toBe(
      "https://arxiv.org/pdf/2303.08774",
    );
  });

  it("strips Wikipedia edit links, citation superscripts, and navboxes", () => {
    const doc = parse(`<body><article>
      <h1>Spaced repetition<span class="mw-editsection">[edit]</span></h1>
      <p>Spaced repetition is an evidence-based learning technique<sup class="reference">[1]</sup> that increases intervals of time between subsequent reviews of previously learned material across study sessions.</p>
      <p>Cognitive psychology research confirms that spacing review intervals improves durable long-term recall significantly compared to cramming.</p>
      <div class="navbox">Related Wikipedia topics</div>
    </article></body>`);
    const out = extractArticle(doc, "https://en.wikipedia.org/wiki/Spaced_repetition");
    expect(out.text).toContain("Spaced repetition is an evidence-based learning technique");
    expect(out.text).not.toContain("[edit]");
    expect(out.text).not.toContain("[1]");
    expect(out.text).not.toContain("Related Wikipedia topics");
  });
});
