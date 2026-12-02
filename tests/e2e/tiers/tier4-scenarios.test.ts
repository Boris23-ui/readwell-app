import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  E2E_TMP_ROOT,
  REPO_ROOT,
  VALID_READING_PASSAGE,
  getLandingUrl,
  getWebUrl,
  isFullMode,
  itFull,
  uniqueGuestId,
} from "../helpers/env.js";
import { CdpPageSession, DESKTOP_VIEWPORT, auditPage } from "../helpers/cdpBrowser.js";
import { startPayPalMockServer, type PayPalMockServer } from "../helpers/paypalMock.js";
import { runCommandSync } from "../helpers/processTree.js";
import {
  startApiServer,
  startStaticDirServer,
  type RunningServer,
} from "../helpers/servers.js";
import {
  apiFetch,
  assertCleanPageAudit,
  buildGuestSeedInitScript,
  filterUnexpectedLogErrors,
  findSecretLeaksInDir,
} from "./_helpers.js";

function runWorkspaceCmd(command: string): { status: number; output: string } {
  const cleanEnv: Record<string, string | undefined> = { ...process.env };
  delete cleanEnv.NODE_ENV;
  delete cleanEnv.VITEST;
  delete cleanEnv.VITEST_POOL_ID;
  delete cleanEnv.VITEST_WORKER_ID;
  delete cleanEnv.VITEST_MODE;
  delete cleanEnv.TEST;

  const res =
    process.platform === "win32"
      ? runCommandSync("cmd", ["/c", command], {
          cwd: REPO_ROOT,
          env: cleanEnv,
          timeoutMs: 600_000,
        })
      : runCommandSync("sh", ["-c", command], {
          cwd: REPO_ROOT,
          env: cleanEnv,
          timeoutMs: 600_000,
        });
  return {
    status: res.status,
    output: `${res.stdout}\n${res.stderr}`,
  };
}

describe("Tier 4 — Real-World End-to-End Application Scenarios", () => {
  let mockPayPal: PayPalMockServer | null = null;
  let billingApi: RunningServer | null = null;

  beforeAll(async () => {
    if (!isFullMode) return;
    mockPayPal = await startPayPalMockServer();
    billingApi = await startApiServer({
      env: {
        PAYPAL_API_BASE_URL: mockPayPal.baseUrl,
        PAYPAL_ENV: "sandbox",
        PAYPAL_CLIENT_ID: "mock-paypal-client-id",
        PAYPAL_CLIENT_SECRET: "mock-paypal-client-secret-t4",
        PAYPAL_WEBHOOK_ID: mockPayPal.webhookId,
        PAYPAL_PRO_MONTHLY_PLAN_ID: "P-READWELL-MONTHLY",
        PAYPAL_PRO_ANNUAL_PLAN_ID: "P-READWELL-ANNUAL",
      },
    });
  });

  afterAll(async () => {
    if (billingApi) await billingApi.stop();
    if (mockPayPal) await mockPayPal.close();
  });

  itFull("[F] Scenario 1: Visitor -> Landing Annual Toggle -> /billing?plan=pro&cycle=annual -> PayPal Checkout -> Pro Entitlements", async () => {
    const guestId = uniqueGuestId("scn1");
    const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
    let billingHref = "";

    try {
      await session.goto(getLandingUrl());
      await session.waitForSelector("#btn-billing-annual");
      await session.clickSelector("#btn-billing-annual");

      const price = await session.evaluate<string>(
        `document.getElementById('price-pro-val')?.textContent?.trim() || ''`,
      );
      expect(price).toBe("3.99");

      billingHref = await session.evaluate<string>(
        `document.getElementById('btn-pricing-pro')?.getAttribute('href') || ''`,
      );
      expect(billingHref).toContain("/billing?plan=pro&cycle=annual");

      await session.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
      await session.goto(billingHref);
      await session.waitForText("Pro");
      const layout = await session.inspectLayoutAndMedia(DESKTOP_VIEWPORT.width);
      expect(session.exceptions).toEqual([]);
      expect(session.consoleErrors).toEqual([]);
      expect(filterUnexpectedLogErrors(session.logErrors)).toEqual([]);
      expect(layout.overflow).toBe(false);
    } finally {
      await session.close();
    }

    // Complete PayPal subscription checkout on billing API
    const createRes = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
      method: "POST",
      guestId,
      body: {
        billingCycle: "annual",
        returnUrl: `${getWebUrl()}/billing?status=success`,
        cancelUrl: `${getWebUrl()}/billing?status=cancel`,
      },
    });
    expect(createRes.status).toBe(200);
    mockPayPal!.approveSubscription(createRes.json.subscriptionId);

    const confirmRes = await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
      method: "POST",
      guestId,
      body: { subscriptionId: createRes.json.subscriptionId, billingCycle: "annual" },
    });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.json?.tier).toBe("pro");
    expect(confirmRes.json?.billingCycle).toBe("annual");

    const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
    expect(ent.status).toBe(200);
    expect(ent.json?.tier).toBe("pro");
    expect(ent.json?.features).toMatchObject({
      ttsListen: true,
      sm2Flashcards: true,
      notesExport: true,
      streakFreeze: true,
      unlimitedBooks: true,
    });
  });

  itFull("[F] Scenario 2: Free Quota Exhaustion (402 UPGRADE_REQUIRED) -> PayPal Upgrade -> Unlocked Retry", async () => {
    const guestId = uniqueGuestId("scn2");

    // 1. Exhaust Free dailySimplifications (2)
    for (let i = 0; i < 2; i++) {
      const ok = await apiFetch(billingApi!.url, "/api/simplify", {
        method: "POST",
        guestId,
        body: { segmentText: VALID_READING_PASSAGE, targetLevel: "beginner" },
      });
      expect(ok.status).toBe(200);
    }

    // 2. Hit 402 UPGRADE_REQUIRED
    const blocked = await apiFetch(billingApi!.url, "/api/simplify", {
      method: "POST",
      guestId,
      body: { segmentText: VALID_READING_PASSAGE, targetLevel: "beginner" },
    });
    expect(blocked.status).toBe(402);
    expect(blocked.json?.code).toBe("UPGRADE_REQUIRED");
    expect(blocked.json?.feature).toBe("dailySimplifications");

    // 3. Upgrade via PayPal order v2 fallback pass
    const order = await apiFetch(billingApi!.url, "/api/billing/paypal/create-order", {
      method: "POST",
      guestId,
      body: {
        billingCycle: "monthly",
        returnUrl: `${getWebUrl()}/billing?status=success`,
        cancelUrl: `${getWebUrl()}/billing?status=cancel`,
      },
    });
    expect(order.status).toBe(200);
    mockPayPal!.approveOrder(order.json.orderId);

    const confirm = await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
      method: "POST",
      guestId,
      body: { orderId: order.json.orderId, billingCycle: "monthly" },
    });
    expect(confirm.status).toBe(200);
    expect(confirm.json?.tier).toBe("pro");

    // 4. Retry previously blocked /api/simplify and Pro-only /api/coach/flashcards
    const unlockedSimplify = await apiFetch(billingApi!.url, "/api/simplify", {
      method: "POST",
      guestId,
      body: { segmentText: VALID_READING_PASSAGE, targetLevel: "beginner" },
    });
    expect(unlockedSimplify.status).toBe(200);

    const unlockedFlashcards = await apiFetch(
      billingApi!.url,
      `/api/coach/flashcards/guest:${guestId}`,
      { guestId },
    );
    expect(unlockedFlashcards.status).toBe(200);
  });

  it("[B] Scenario 3: Corrupt Local Storage Recovery -> Starter Read -> Progress & Stats", async () => {
    const recoveredBook = {
      id: "recovered-e2e-book",
      title: "Recovered Habits",
      author: "E2E Author",
      content: `${VALID_READING_PASSAGE}\n\n${VALID_READING_PASSAGE}`,
      segments: [
        { index: 0, paragraphs: [VALID_READING_PASSAGE] },
        { index: 1, paragraphs: [VALID_READING_PASSAGE] },
      ],
      status: "in_progress",
      createdAt: "2026-11-28T00:00:00.000Z",
      wordCount: 120,
      currentSegmentIndex: 0,
      coverColor: "#CF6D4D",
      sourceType: "text",
    };
    const corruptBooksPayload = `${JSON.stringify([recoveredBook]).slice(0, -1)},{"id":"broken-tail"`;

    const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
    try {
      await session.addInitScript(
        buildGuestSeedInitScript({
          onboardingComplete: true,
          name: "Resilient Reader",
          rawBooks: corruptBooksPayload,
        }),
      );

      await session.goto(`${getWebUrl()}/(tabs)`);
      await session.waitForText("Recovered Habits");
      await session.clickByText("Start Reading");
      await session.waitForText("Page 1 of 2");
      await session.waitForText("I've finished reading this page");
      await session.clickByText("I've finished reading this page");
      await session.waitForText("Skip & continue");
      await session.clickByText("Skip & continue");
      await session.waitForText("Page 2 of 2");

      await session.goto(`${getWebUrl()}/(tabs)/stats`);
      await session.waitForText("Reading Stats");
      const layout = await session.inspectLayoutAndMedia(DESKTOP_VIEWPORT.width);

      expect(session.exceptions).toEqual([]);
      expect(session.consoleErrors).toEqual([]);
      expect(filterUnexpectedLogErrors(session.logErrors)).toEqual([]);
      expect(layout.overflow).toBe(false);
    } finally {
      await session.close();
    }
  });

  itFull("[F] Scenario 4: Browser Extension Popup & Quiz Me Contract against Live API & Gating", async () => {
    const extDistDir = path.join(REPO_ROOT, "artifacts", "browser-extension", "dist");
    const extServer = await startStaticDirServer(extDistDir, { spaFallback: false });
    const guestId = uniqueGuestId("scn4-ext");

    try {
      const audit = await auditPage({
        url: `${extServer.url}/index.html`,
        viewport: { width: 360, height: 600 },
        beforeNavigate: async (s) => {
          await s.addInitScript(`(() => {
            window.chrome = {
              storage: {
                local: {
                  get: (_k, cb) => {
                    const data = { readwell_guest_id: ${JSON.stringify(guestId)}, readwell_api_url: ${JSON.stringify(billingApi!.url)} };
                    if (cb) cb(data);
                    return Promise.resolve(data);
                  },
                  set: (_v, cb) => { if (cb) cb(); return Promise.resolve(); },
                  remove: (_k, cb) => { if (cb) cb(); return Promise.resolve(); },
                },
              },
              runtime: {
                id: "readwell-ext-scn4",
                lastError: null,
                sendMessage: (_m, cb) => { if (cb) cb({ ok: true }); return Promise.resolve({ ok: true }); },
                onMessage: { addListener: () => {}, removeListener: () => {} },
              },
              tabs: {
                query: (_q, cb) => {
                  const tabs = [{ id: 1, url: "https://example.com/essay", title: "Deep Reading Essay" }];
                  if (cb) cb(tabs);
                  return Promise.resolve(tabs);
                },
              },
            };
          })();`);
        },
        waitForText: "ReadWell",
      });
      assertCleanPageAudit(audit);

      // Verify live API quiz contract + entitlement gating for extension caller identity
      const quizRes = await apiFetch(billingApi!.url, "/api/quiz/generate", {
        method: "POST",
        guestId,
        body: { segmentText: VALID_READING_PASSAGE },
      });
      expect([200, 503]).toContain(quizRes.status);

      for (let i = 0; i < 3; i++) {
        const form = new FormData();
        form.append("file", new Blob([VALID_READING_PASSAGE], { type: "text/plain" }), `save-${i}.txt`);
        expect(
          (
            await apiFetch(billingApi!.url, "/api/extract-text", {
              method: "POST",
              guestId,
              body: form,
            })
          ).status,
        ).toBe(200);
      }

      const gated = await apiFetch(billingApi!.url, "/api/extract-url", {
        method: "POST",
        guestId,
        body: { url: "https://example.com/essay" },
      });
      expect(gated.status).toBe(402);
      expect(gated.json?.code).toBe("UPGRADE_REQUIRED");
    } finally {
      await extServer.stop();
    }
  });

  it("[B] Scenario 5: E9 Monorepo Workspace Checks (typecheck, api-server test, readwell test, build) & Secret-Leak Audit", () => {
    const typecheckRes = runWorkspaceCmd("pnpm run typecheck");
    expect(typecheckRes.status, `pnpm run typecheck failed:\n${typecheckRes.output}`).toBe(0);

    const apiTestRes = runWorkspaceCmd("pnpm --filter @workspace/api-server test");
    expect(apiTestRes.status, `api-server test failed:\n${apiTestRes.output}`).toBe(0);

    const readwellTestRes = runWorkspaceCmd("pnpm --filter @workspace/readwell test");
    expect(readwellTestRes.status, `readwell test failed:\n${readwellTestRes.output}`).toBe(0);

    const buildRes = runWorkspaceCmd("pnpm run build");
    expect(buildRes.status, `pnpm run build failed:\n${buildRes.output}`).toBe(0);

    const scanTargets = [
      path.join(REPO_ROOT, "artifacts", "landing-page", "dist"),
      path.join(REPO_ROOT, "artifacts", "browser-extension", "dist"),
      path.join(E2E_TMP_ROOT, "readwell-web"),
    ];
    const leaks: string[] = [];
    for (const target of scanTargets) {
      if (fs.existsSync(target)) {
        leaks.push(...findSecretLeaksInDir(target));
      }
    }
    expect(leaks).toEqual([]);
  }, 600_000);
});
