import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { AuthenticatedRequest } from "./auth";

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  message?: string;
}

export interface RateLimiterInstance {
  middleware: RequestHandler;
  reset: () => void;
}

const MAX_TRACKED_KEYS = 5_000;

export function createRateLimiter(options: RateLimiterOptions): RateLimiterInstance {
  const {
    windowMs,
    maxRequests,
    keyPrefix = "rl",
    message = "Too many requests. Please wait a moment and try again.",
  } = options;

  const history = new Map<string, number[]>();

  const pruneIfNeeded = (now: number) => {
    if (history.size < MAX_TRACKED_KEYS) return;
    for (const [k, timestamps] of history.entries()) {
      const active = timestamps.filter((t) => now - t < windowMs);
      if (active.length === 0) {
        history.delete(k);
      } else {
        history.set(k, active);
      }
    }
  };

  const middleware: RequestHandler = (
    req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    const now = Date.now();
    pruneIfNeeded(now);

    const authReq = req as AuthenticatedRequest;
    const identity =
      authReq.user?.id ||
      req.ip ||
      req.socket?.remoteAddress ||
      "unknown";
    const bucketKey = `${keyPrefix}:${identity}`;

    const recent = (history.get(bucketKey) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= maxRequests) {
      history.set(bucketKey, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.setHeader("X-RateLimit-Limit", String(maxRequests));
      res.setHeader("X-RateLimit-Remaining", "0");
      res.status(429).json({
        error: message,
        code: "RATE_LIMITED",
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    recent.push(now);
    history.set(bucketKey, recent);
    res.setHeader("X-RateLimit-Limit", String(maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, maxRequests - recent.length)));
    next();
  };

  return {
    middleware,
    reset: () => history.clear(),
  };
}
