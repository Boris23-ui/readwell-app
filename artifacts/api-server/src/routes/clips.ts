import crypto from "node:crypto";
import { Router, type Response } from "express";
import { optionalAuth, type AuthenticatedRequest } from "../middlewares/auth";

const router = Router();

export type ClipKind = "article" | "pdf" | "selection" | "page";

export interface StoredWebClip {
  id: string;
  ownerId: string;
  title: string;
  author: string | null;
  url: string | null;
  text: string;
  textPreview: string;
  kind: ClipKind;
  language: string;
  wordCount: number;
  totalPages?: number;
  pagesRead?: number;
  truncated?: boolean;
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
}

const CLIP_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CLIPS = 500;
const MIN_TEXT_CHARS = 30;
const MAX_TEXT_CHARS = 250_000;
const CLIP_ID_RE = /^rwc_[A-Za-z0-9_-]{16,64}$/;

const clipStore = new Map<string, StoredWebClip>();

function pruneExpired(now = Date.now()): void {
  for (const [id, clip] of clipStore) {
    if (clip.expiresAtMs <= now) {
      clipStore.delete(id);
    }
  }
}

function enforceCapacity(): void {
  if (clipStore.size < MAX_CLIPS) return;
  pruneExpired();
  while (clipStore.size >= MAX_CLIPS) {
    const oldestKey = clipStore.keys().next().value;
    if (!oldestKey) break;
    clipStore.delete(oldestKey);
  }
}

function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, 2048);
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeKind(raw: unknown): ClipKind {
  if (raw === "pdf" || raw === "selection" || raw === "page" || raw === "article") {
    return raw;
  }
  return "article";
}

function makePreview(text: string, maxLen = 180): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  return `${flat.slice(0, maxLen - 1)}…`;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function titleFromUrl(url: string | null): string {
  if (!url) return "Web Reading";
  try {
    return new URL(url).hostname.replace(/^www\./, "") || "Web Reading";
  } catch {
    return "Web Reading";
  }
}

function toPublicSummary(clip: StoredWebClip) {
  return {
    id: clip.id,
    title: clip.title,
    author: clip.author,
    url: clip.url,
    textPreview: clip.textPreview,
    kind: clip.kind,
    language: clip.language,
    wordCount: clip.wordCount,
    ...(typeof clip.totalPages === "number" ? { totalPages: clip.totalPages } : {}),
    ...(typeof clip.pagesRead === "number" ? { pagesRead: clip.pagesRead } : {}),
    ...(typeof clip.truncated === "boolean" ? { truncated: clip.truncated } : {}),
    createdAt: clip.createdAt,
    expiresAt: clip.expiresAt,
  };
}

/**
 * POST /api/clips
 * Stages an extracted web article, PDF, or highlighted selection for instant,
 * zero-double-extraction handoff from the browser extension into the ReadWell app.
 */
router.post("/clips", optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawText = typeof body.text === "string" ? body.text.trim() : "";

  if (rawText.length < MIN_TEXT_CHARS) {
    res.status(400).json({
      error: `Clip text must be at least ${MIN_TEXT_CHARS} characters.`,
      code: "TEXT_TOO_SHORT",
    });
    return;
  }

  const text = rawText.slice(0, MAX_TEXT_CHARS);
  const url = sanitizeHttpUrl(body.url);
  const rawTitle = typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "";
  const title = (rawTitle || titleFromUrl(url)).slice(0, 300);
  const rawAuthor = typeof body.author === "string" ? body.author.replace(/\s+/g, " ").trim() : "";
  const author = rawAuthor ? rawAuthor.slice(0, 160) : null;
  const language =
    typeof body.language === "string" && body.language.trim()
      ? body.language.trim().slice(0, 32)
      : "en";
  const kind = normalizeKind(body.kind);

  const totalPages =
    typeof body.totalPages === "number" && Number.isInteger(body.totalPages) && body.totalPages > 0
      ? body.totalPages
      : undefined;
  const pagesRead =
    typeof body.pagesRead === "number" && Number.isInteger(body.pagesRead) && body.pagesRead > 0
      ? body.pagesRead
      : undefined;
  const truncated = typeof body.truncated === "boolean" ? body.truncated : undefined;

  enforceCapacity();

  const now = Date.now();
  const id = `rwc_${crypto.randomBytes(24).toString("base64url")}`;
  const clip: StoredWebClip = {
    id,
    ownerId: req.user!.id,
    title,
    author,
    url,
    text,
    textPreview: makePreview(text),
    kind,
    language,
    wordCount: countWords(text),
    totalPages,
    pagesRead,
    truncated,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + CLIP_TTL_MS).toISOString(),
    expiresAtMs: now + CLIP_TTL_MS,
  };

  clipStore.set(id, clip);
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json(toPublicSummary(clip));
});

/**
 * GET /api/clips
 * Lists recent non-expired clips staged by the caller's identity.
 */
router.get("/clips", optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  pruneExpired();
  const ownerId = req.user!.id;
  const items = Array.from(clipStore.values())
    .filter((c) => c.ownerId === ownerId)
    .reverse()
    .slice(0, 25)
    .map(toPublicSummary);

  res.setHeader("Cache-Control", "no-store");
  res.json({ clips: items });
});

/**
 * GET /api/clips/:id
 * Fetches a staged clip by its 192-bit capability ID so the ReadWell app can
 * open full articles & login-gated PDFs directly without re-extracting.
 */
router.get("/clips/:id", optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  if (!CLIP_ID_RE.test(id)) {
    res.status(404).json({ error: "Clip not found or expired.", code: "CLIP_NOT_FOUND" });
    return;
  }

  const clip = clipStore.get(id);
  if (!clip || clip.expiresAtMs <= Date.now()) {
    if (clip) clipStore.delete(id);
    res.status(404).json({ error: "Clip not found or expired.", code: "CLIP_NOT_FOUND" });
    return;
  }

  res.setHeader("Cache-Control", "no-store");
  res.json({
    ...toPublicSummary(clip),
    text: clip.text,
  });
});

/**
 * DELETE /api/clips/:id
 * Removes a staged clip owned by the caller.
 */
router.delete("/clips/:id", optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const clip = clipStore.get(id);
  if (!clip || clip.ownerId !== req.user!.id) {
    res.status(404).json({ error: "Clip not found.", code: "CLIP_NOT_FOUND" });
    return;
  }
  clipStore.delete(id);
  res.json({ ok: true, id });
});

export function resetClipsForTest(): void {
  clipStore.clear();
}

export default router;
