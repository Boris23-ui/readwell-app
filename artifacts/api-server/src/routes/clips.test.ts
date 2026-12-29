import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import { resetClipsForTest } from "./clips";

const SAMPLE_TEXT =
  "Active recall and spaced repetition dramatically improve reading comprehension.\n\nWhen readers pause to answer targeted questions, they build stronger mental models.";

describe("Web Clip Handoff API (/api/clips)", () => {
  beforeEach(() => {
    resetClipsForTest();
  });

  it("stages a clip and retrieves the full text across guest sessions via its capability ID", async () => {
    const createRes = await request(app)
      .post("/api/clips")
      .set("X-ReadWell-Guest-Id", "ext_sender_1")
      .send({
        title: "Deep Reading Notes",
        author: "Ada Reader",
        url: "https://example.com/essays/deep-reading",
        text: SAMPLE_TEXT,
        kind: "article",
        language: "en",
      })
      .expect(201);

    expect(createRes.body.id).toMatch(/^rwc_[A-Za-z0-9_-]{24,}$/);
    expect(createRes.body.title).toBe("Deep Reading Notes");
    expect(createRes.body.author).toBe("Ada Reader");
    expect(createRes.body.kind).toBe("article");
    expect(createRes.body.wordCount).toBeGreaterThan(15);
    expect(createRes.headers["cache-control"]).toBe("no-store");

    // A different guest session in the ReadWell web app can redeem the capability token.
    const fetchRes = await request(app)
      .get(`/api/clips/${createRes.body.id}`)
      .set("X-ReadWell-Guest-Id", "webapp_reader_2")
      .expect(200);

    expect(fetchRes.body.id).toBe(createRes.body.id);
    expect(fetchRes.body.text).toBe(SAMPLE_TEXT);
    expect(fetchRes.body.url).toBe("https://example.com/essays/deep-reading");
  });

  it("preserves PDF metadata (totalPages, pagesRead, truncated)", async () => {
    const createRes = await request(app)
      .post("/api/clips")
      .set("X-ReadWell-Guest-Id", "ext_pdf_user")
      .send({
        title: "Attention Paper",
        url: "https://arxiv.org/pdf/1706.03762",
        text: SAMPLE_TEXT,
        kind: "pdf",
        totalPages: 40,
        pagesRead: 25,
        truncated: true,
      })
      .expect(201);

    const fetchRes = await request(app)
      .get(`/api/clips/${createRes.body.id}`)
      .expect(200);

    expect(fetchRes.body).toMatchObject({
      kind: "pdf",
      totalPages: 40,
      pagesRead: 25,
      truncated: true,
    });
  });

  it("rejects short text (< 30 chars) and strips unsafe URL schemes", async () => {
    await request(app)
      .post("/api/clips")
      .send({ title: "Too Short", text: "short text" })
      .expect(400);

    const res = await request(app)
      .post("/api/clips")
      .send({
        title: "Sanitized",
        url: "javascript:alert(1)",
        text: SAMPLE_TEXT,
      })
      .expect(201);

    expect(res.body.url).toBeNull();
  });

  it("handles large articles (> 100 KB) without hitting Express JSON body limits", async () => {
    const largeText = `${SAMPLE_TEXT}\n\n`.repeat(900); // ~145 KB
    const res = await request(app)
      .post("/api/clips")
      .send({ title: "Long Book Chapter", text: largeText, kind: "pdf" })
      .expect(201);

    const fetched = await request(app)
      .get(`/api/clips/${res.body.id}`)
      .expect(200);
    expect(fetched.body.text.length).toBe(largeText.trim().length);
  });

  it("lists only the caller's own clips and restricts deletion to the owner", async () => {
    const a = await request(app)
      .post("/api/clips")
      .set("X-ReadWell-Guest-Id", "owner_a")
      .send({ title: "Clip A", text: SAMPLE_TEXT })
      .expect(201);

    await request(app)
      .post("/api/clips")
      .set("X-ReadWell-Guest-Id", "owner_b")
      .send({ title: "Clip B", text: SAMPLE_TEXT })
      .expect(201);

    const listA = await request(app)
      .get("/api/clips")
      .set("X-ReadWell-Guest-Id", "owner_a")
      .expect(200);
    expect(listA.body.clips).toHaveLength(1);
    expect(listA.body.clips[0].title).toBe("Clip A");
    expect(listA.body.clips[0].text).toBeUndefined();

    // Non-owner cannot delete Clip A
    await request(app)
      .delete(`/api/clips/${a.body.id}`)
      .set("X-ReadWell-Guest-Id", "owner_b")
      .expect(404);

    // Owner can delete Clip A
    await request(app)
      .delete(`/api/clips/${a.body.id}`)
      .set("X-ReadWell-Guest-Id", "owner_a")
      .expect(200);

    await request(app)
      .get(`/api/clips/${a.body.id}`)
      .expect(404);
  });

  it("returns 404 for malformed or unknown clip IDs", async () => {
    await request(app).get("/api/clips/not-a-valid-id").expect(404);
    await request(app).get("/api/clips/rwc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").expect(404);
  });
});
