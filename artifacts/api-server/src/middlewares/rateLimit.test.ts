import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { createRateLimiter } from "./rateLimit";

describe("createRateLimiter", () => {
  it("allows requests within the window and blocks bursts with 429 + Retry-After", async () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      keyPrefix: "test-burst",
      message: "Slow down.",
    });

    const app = express();
    app.get("/ping", limiter.middleware, (_req, res) => {
      res.json({ ok: true });
    });

    const first = await request(app).get("/ping");
    expect(first.status).toBe(200);
    expect(first.headers["x-ratelimit-limit"]).toBe("2");
    expect(first.headers["x-ratelimit-remaining"]).toBe("1");

    const second = await request(app).get("/ping");
    expect(second.status).toBe(200);
    expect(second.headers["x-ratelimit-remaining"]).toBe("0");

    const third = await request(app).get("/ping");
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("RATE_LIMITED");
    expect(third.body.error).toBe("Slow down.");
    expect(Number(third.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    limiter.reset();
    const afterReset = await request(app).get("/ping");
    expect(afterReset.status).toBe(200);
  });
});
