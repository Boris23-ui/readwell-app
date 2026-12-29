import { describe, expect, it, vi } from "vitest";
import { getImportDeepLink, saveArticle } from "./apiClient.ts";
import type { ExtensionSettings } from "./types.ts";

const settings: ExtensionSettings = {
  apiUrl: "http://localhost:3000",
  appUrl: "http://localhost:8081",
  guestId: "ext_test123456",
  authToken: "",
  userLabel: "",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const pdfBytes = () =>
  new TextEncoder().encode("%PDF-1.4\n% fake but magic-valid\n");

describe("saveArticle: PDFs", () => {
  it("records pdf metadata (kind, pages, truncation) from /api/extract-url", async () => {
    const fetchMock = vi.fn(async () =>
      json(200, {
        title: "Attention Is All You Need",
        author: "Vaswani et al.",
        text: "The dominant sequence transduction models are based on complex recurrent networks.",
        wordCount: 11,
        sourceUrl: "https://arxiv.org/pdf/1706.03762.pdf",
        kind: "pdf",
        totalPages: 40,
        pagesRead: 25,
        truncated: true,
      }),
    );
    const result = await saveArticle(
      settings,
      { mode: "page", url: "https://arxiv.org/pdf/1706.03762.pdf" },
      fetchMock as unknown as typeof fetch,
    );
    expect(result.clip).toMatchObject({
      kind: "pdf",
      pagesRead: 25,
      totalPages: 40,
      truncated: true,
    });
    expect(result.quotaPath).toBe("extract-url");
  });

  it("falls back to a browser-side download + /api/extract-text upload when the server cannot fetch the PDF", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/api/extract-url")) {
        return json(422, {
          error: "Upstream returned HTTP 403.",
          code: "UPSTREAM_HTTP_ERROR",
        });
      }
      if (url === "https://intranet.example.com/reports/q3-plan.pdf") {
        return new Response(pdfBytes(), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (url.endsWith("/api/extract-text")) {
        return json(200, {
          text: "Q3 plan: grow reading habits across the whole org.",
          suggestedTitle: "q3 plan",
          chars: 50,
        });
      }
      if (url.endsWith("/api/billing/usage/extension-save"))
        return json(200, { ok: true });
      throw new Error(`unexpected ${url}`);
    });

    const result = await saveArticle(
      settings,
      { mode: "page", url: "https://intranet.example.com/reports/q3-plan.pdf" },
      fetchMock as unknown as typeof fetch,
    );

    expect(result.clip.kind).toBe("pdf");
    expect(result.clip.title).toBe("q3 plan");
    expect(result.quotaPath).toBe("extension-save");

    // The PDF download must carry the reader's cookies.
    const download = calls.find((c) => c.url.includes("q3-plan.pdf"))!;
    expect(download.init?.credentials).toBe("include");

    // The upload must be multipart, so the JSON content type must be stripped.
    const upload = calls.find((c) => c.url.endsWith("/api/extract-text"))!;
    expect(upload.init?.body).toBeInstanceOf(FormData);
    const uploadHeaders = upload.init?.headers as Record<string, string> | undefined;
    expect(uploadHeaders?.["Content-Type"]).toBeUndefined();
    expect(uploadHeaders?.["X-ReadWell-Guest-Id"]).toBe("ext_test123456");
    expect(
      calls.some((c) => c.url.endsWith("/api/billing/usage/extension-save")),
    ).toBe(true);
  });

  it("never uploads a login page that is served at a .pdf URL", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/api/extract-url")) {
        return json(422, {
          error: "The URL did not return a valid PDF.",
          code: "INVALID_PDF",
        });
      }
      return new Response("<html>Please sign in</html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    });
    await expect(
      saveArticle(
        settings,
        { mode: "page", url: "https://example.com/gated.pdf" },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: "INVALID_PDF" });
    expect(
      fetchMock.mock.calls.some(([u]) =>
        String(u).endsWith("/api/extract-text"),
      ),
    ).toBe(false);
  });

  it("does not try the upload fallback for 402 upgrade-required", async () => {
    const fetchMock = vi.fn(async () =>
      json(402, {
        code: "UPGRADE_REQUIRED",
        feature: "extensionMonthlySaves",
        tier: "free",
        limit: 5,
        used: 5,
        message: "Limit",
      }),
    );
    await expect(
      saveArticle(
        settings,
        { mode: "page", url: "https://example.com/a.pdf" },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ status: 402 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a >20 MB PDF before uploading it", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/api/extract-url"))
        return json(422, { code: "UPSTREAM_HTTP_ERROR", error: "x" });
      return new Response(pdfBytes(), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(25 * 1024 * 1024),
        },
      });
    });
    await expect(
      saveArticle(
        settings,
        { mode: "page", url: "https://example.com/big.pdf" },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: "CONTENT_TOO_LARGE" });
    expect(
      fetchMock.mock.calls.some(([u]) =>
        String(u).endsWith("/api/extract-text"),
      ),
    ).toBe(false);
  });
});

describe("getImportDeepLink", () => {
  it("passes public URLs by reference, with title and author", () => {
    const link = getImportDeepLink("http://localhost:8081", {
      url: "https://example.com/post?a=1&b=2",
      title: "A Post",
      author: "Ada",
      text: "ignored when url is public",
    });
    const parsed = new URL(link);
    expect(parsed.origin + parsed.pathname).toBe(
      "http://localhost:8081/import",
    );
    expect(parsed.searchParams.get("url")).toBe(
      "https://example.com/post?a=1&b=2",
    );
    expect(parsed.searchParams.get("title")).toBe("A Post");
    expect(parsed.searchParams.get("author")).toBe("Ada");
    expect(parsed.searchParams.get("text")).toBeNull();
  });

  it("embeds capped text for private pages instead of a URL the app could not fetch", () => {
    const link = getImportDeepLink("http://localhost:8081/", {
      url: "http://192.168.1.5/wiki/page",
      text: "x".repeat(10_000),
    });
    const parsed = new URL(link);
    expect(parsed.searchParams.get("url")).toBeNull();
    expect(parsed.searchParams.get("text")).toHaveLength(6000);
  });

  it("returns the bare import URL when there is nothing to hand off", () => {
    expect(getImportDeepLink("http://localhost:8081")).toBe(
      "http://localhost:8081/import",
    );
  });
});
