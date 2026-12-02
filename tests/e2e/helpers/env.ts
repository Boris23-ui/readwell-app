import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const E2E_ROOT = path.resolve(__dirname, "..");
export const REPO_ROOT = path.resolve(E2E_ROOT, "..", "..");
export const E2E_TMP_ROOT = path.resolve(E2E_ROOT, "tmp");

export type E2EMode = "baseline" | "full";

export const TEST_E2E_MODE: E2EMode =
  (process.env.TEST_E2E_MODE || "full").trim().toLowerCase() === "baseline"
    ? "baseline"
    : "full";

export const isBaselineMode = TEST_E2E_MODE === "baseline";
export const isFullMode = TEST_E2E_MODE === "full";

/**
 * Gates M2-M5 target contract tests ([F]):
 * - In TEST_E2E_MODE=baseline, cleanly skipped so pre-completion harness checks pass.
 * - In TEST_E2E_MODE=full (default), identical to `it` (0 tests skipped).
 */
export const itFull = isFullMode ? it : it.skip;
export const describeFull = isFullMode ? describe : describe.skip;

export function getApiUrl(): string {
  const url = process.env.TEST_E2E_API_URL?.trim();
  if (!url) {
    throw new Error("TEST_E2E_API_URL is not set; ensure globalSetup ran.");
  }
  return url.replace(/\/+$/, "");
}

export function getWebUrl(): string {
  const url = process.env.TEST_E2E_WEB_URL?.trim();
  if (!url) {
    throw new Error("TEST_E2E_WEB_URL is not set; ensure globalSetup ran.");
  }
  return url.replace(/\/+$/, "");
}

export function getLandingUrl(): string {
  const url = process.env.TEST_E2E_LANDING_URL?.trim();
  if (!url) {
    throw new Error("TEST_E2E_LANDING_URL is not set; ensure globalSetup ran.");
  }
  return url.replace(/\/+$/, "");
}

export async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Failed to resolve ephemeral port")));
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

export function uniqueGuestId(prefix = "e2e"): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "e2e";
  return `${safePrefix}-${randomUUID().slice(0, 12)}`;
}

export const VALID_READING_PASSAGE =
  "Deep reading requires deliberate patience and active questioning. When readers slow down to trace an author's reasoning across paragraphs, they build durable mental models that outlast quick skimming. Cognitive research on the testing effect shows that pausing after a short section to recall key ideas strengthens memory far more reliably than passively highlighting sentences on a page.";
