import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { REPO_ROOT, isBaselineMode } from "../helpers/env.js";
import type { PageAuditResult } from "../helpers/cdpBrowser.js";

export async function apiFetch(
  baseUrl: string,
  routePath: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    rawBody?: string;
    guestId?: string;
    bearerToken?: string;
  } = {},
): Promise<{ status: number; headers: Headers; text: string; json: any }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.guestId) {
    headers["X-ReadWell-Guest-Id"] = options.guestId;
  }
  if (options.bearerToken) {
    headers["Authorization"] = `Bearer ${options.bearerToken}`;
  }

  let bodyInit: BodyInit | undefined;
  if (options.rawBody !== undefined) {
    bodyInit = options.rawBody;
    if (!headers["content-type"] && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
  } else if (options.body instanceof FormData) {
    bodyInit = options.body;
  } else if (options.body !== undefined) {
    bodyInit = JSON.stringify(options.body);
    if (!headers["content-type"] && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
  }

  const res = await fetch(`${baseUrl}${routePath}`, {
    method: options.method ?? (bodyInit ? "POST" : "GET"),
    headers,
    body: bodyInit,
    signal: AbortSignal.timeout(20_000),
  });

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return { status: res.status, headers: res.headers, text, json };
}

export function buildGuestSeedInitScript(options: {
  onboardingComplete?: boolean;
  name?: string;
  rawBooks?: string;
  rawProfile?: string;
  extraKeys?: Record<string, string>;
} = {}): string {
  const entries: Record<string, string> = {
    "@readwell/guest-mode": "true",
  };

  if (options.rawProfile !== undefined) {
    entries["@readwell/profile::guest_user"] = options.rawProfile;
  } else if (options.onboardingComplete !== false) {
    entries["@readwell/profile::guest_user"] = JSON.stringify({
      name: options.name ?? "E2E Reader",
      ageGroup: "adult",
      readingLevel: "intermediate",
      interests: ["Science", "Fiction"],
      dailyGoalMinutes: 15,
      xp: 40,
      xpDomains: { general: 40, fiction: 0, technical: 0, science: 0 },
      level: 1,
      comprehensionScore: 80,
      comprehensionTrend: "flat",
      streakCurrent: 1,
      streakBest: 1,
      lastReadDate: null,
      badges: [],
      onboardingComplete: true,
      totalMinutesRead: 10,
      totalBooksFinished: 0,
      createdAt: "2026-11-28T00:00:00.000Z",
    });
  }

  if (options.rawBooks !== undefined) {
    entries["@readwell/books::guest_user"] = options.rawBooks;
  }

  if (options.extraKeys) {
    Object.assign(entries, options.extraKeys);
  }

  return `(() => {
    try {
      if (window.localStorage.getItem('__rw_e2e_seeded') === '1') return;
      const entries = ${JSON.stringify(entries)};
      for (const [k, v] of Object.entries(entries)) {
        window.localStorage.setItem(k, v);
      }
      window.localStorage.setItem('__rw_e2e_seeded', '1');
    } catch {}
  })();`;
}

export function filterUnexpectedLogErrors(logErrors: string[]): string[] {
  if (!isBaselineMode) return logErrors;
  // In baseline mode when M2 backend has landed before M3 frontend, CoachContext may probe /api/coach/flashcards/ and receive 402.
  return logErrors.filter(
    (msg) => !/402 \(Payment Required\).*\/api\/coach\/flashcards\//.test(msg),
  );
}

export function assertCleanPageAudit(
  audit: PageAuditResult,
  options: {
    allowConsoleErrors?: boolean;
    checkOverflow?: boolean;
    checkImages?: boolean;
  } = {},
): void {
  expect(audit.exceptions, `Uncaught exceptions on ${audit.finalUrl}`).toEqual([]);
  if (!options.allowConsoleErrors) {
    expect(audit.consoleErrors, `Console errors on ${audit.finalUrl}`).toEqual([]);
    expect(
      filterUnexpectedLogErrors(audit.logErrors),
      `Browser log errors on ${audit.finalUrl}`,
    ).toEqual([]);
  }
  if (options.checkImages !== false) {
    expect(audit.brokenImages, `Broken images on ${audit.finalUrl}`).toEqual([]);
  }
  if (options.checkOverflow !== false) {
    expect(
      audit.overflow,
      `Horizontal overflow on ${audit.finalUrl} (scrollWidth=${audit.scrollWidth}, innerWidth=${audit.innerWidth}, viewport=${audit.viewport.width})`,
    ).toBe(false);
  }
}

export function collectBundleFiles(dirPath: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const results: string[] = [];
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        stack.push(full);
      } else if (/\.(js|mjs|cjs|html|css|json)$/i.test(entry.name)) {
        results.push(full);
      }
    }
  }
  return results;
}

export function collectConfiguredServerSecretValues(): string[] {
  const values = new Set<string>();
  const envFiles = [
    path.join(REPO_ROOT, ".env"),
    path.join(REPO_ROOT, "artifacts", "api-server", ".env"),
  ];
  const secretKeyNames = [
    "GEMINI_API_KEY",
    "PAYPAL_CLIENT_SECRET",
    "PAYPAL_WEBHOOK_ID",
    "SUPABASE_SERVICE_ROLE_KEY",
    "ADMIN_SECRET",
  ];

  for (const file of envFiles) {
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (secretKeyNames.includes(key) && val.length >= 12) {
        values.add(val);
      }
    }
  }
  return Array.from(values);
}

export function findSecretLeaksInDir(dirPath: string): string[] {
  const files = collectBundleFiles(dirPath);
  const literalSecrets = collectConfiguredServerSecretValues();
  const forbiddenPatterns: Array<{ label: string; regex: RegExp }> = [
    { label: "Google AI key pattern", regex: /AIzaSy[0-9A-Za-z_-]{20,}/ },
    { label: "PayPal secret identifier", regex: /PAYPAL_CLIENT_SECRET/ },
    { label: "PayPal webhook secret identifier", regex: /PAYPAL_WEBHOOK_ID/ },
    { label: "Supabase service role identifier", regex: /SUPABASE_SERVICE_ROLE_KEY/ },
    { label: "Gemini API key identifier", regex: /GEMINI_API_KEY/ },
    { label: "Stripe live secret pattern", regex: /sk_live_[0-9A-Za-z]{16,}/ },
  ];

  const findings: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    for (const pat of forbiddenPatterns) {
      if (pat.regex.test(content)) {
        findings.push(`${pat.label} in ${path.relative(REPO_ROOT, file)}`);
      }
    }
    for (const secretVal of literalSecrets) {
      if (content.includes(secretVal)) {
        findings.push(`Configured secret value leaked in ${path.relative(REPO_ROOT, file)}`);
      }
    }
  }
  return findings;
}
