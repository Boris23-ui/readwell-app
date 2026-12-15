import { describe, expect, it } from "vitest";
import request from "supertest";
import app from "./app";

describe("Express app security & structured error handling", () => {
  it("sets hardened security headers and omits X-Powered-By", async () => {
    const res = await request(app).get("/api/healthz");
    expect(res.status).toBe(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
  });

  it("returns structured JSON 404 for unknown /api routes instead of raw HTML", async () => {
    const res = await request(app).get("/api/non-existent-route");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.body).toEqual({
      error: "API route not found",
      code: "NOT_FOUND",
    });
  });

  it("returns structured JSON 400 INVALID_JSON for malformed JSON bodies", async () => {
    const res = await request(app)
      .post("/api/simplify")
      .set("Content-Type", "application/json")
      .send("{bad json");

    expect(res.status).toBe(400);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.body).toEqual({
      error: "Invalid JSON request body.",
      code: "INVALID_JSON",
    });
  });

  it("exposes /api/readyz readiness probe", async () => {
    const res = await request(app).get("/api/readyz");
    expect([200, 503]).toContain(res.status);
    expect(res.body).toHaveProperty("status");
    expect(res.body).toHaveProperty("checks.supabase");
    expect(res.body).toHaveProperty("checks.ai");
    expect(res.body).toHaveProperty("checks.paypal");
  });
});
