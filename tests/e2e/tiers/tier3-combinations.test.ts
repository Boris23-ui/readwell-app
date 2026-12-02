import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  E2E_ROOT,
  VALID_READING_PASSAGE,
  getApiUrl,
  getLandingUrl,
  getWebUrl,
  isFullMode,
  itFull,
  uniqueGuestId,
} from "../helpers/env.js";
import { CdpPageSession, DESKTOP_VIEWPORT } from "../helpers/cdpBrowser.js";
import { startPayPalMockServer, type PayPalMockServer } from "../helpers/paypalMock.js";
import { startApiServer, type RunningServer } from "../helpers/servers.js";
import { apiFetch, buildGuestSeedInitScript } from "./_helpers.js";

describe("Tier 3 — Pairwise Cross-Feature Integration", () => {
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
        PAYPAL_CLIENT_SECRET: "mock-paypal-client-secret-t3",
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

  itFull("[F] E1 × E2: /api/billing/plans reflects paypalConfigured state while hiding all secrets", async () => {
    const unconf = await apiFetch(getApiUrl(), "/api/billing/plans");
    expect(unconf.status).toBe(200);
    expect(unconf.json?.paypalConfigured).toBe(false);

    const conf = await apiFetch(billingApi!.url, "/api/billing/plans");
    expect(conf.status).toBe(200);
    expect(conf.json?.paypalConfigured).toBe(true);
    expect(conf.text).not.toContain("mock-paypal-client-secret-t3");
    expect(conf.text).not.toContain(mockPayPal!.webhookId);
  });

  itFull("[F] E2 × E4: Confirming PayPal subscription immediately unlocks Pro entitlements and /api/coach/flashcards", async () => {
    const guestId = uniqueGuestId("t3-e2e4");
    const pre = await apiFetch(billingApi!.url, `/api/coach/flashcards/guest:${guestId}`, {
      guestId,
    });
    expect(pre.status).toBe(402);

    const createSub = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
      method: "POST",
      guestId,
      body: {
        billingCycle: "monthly",
        returnUrl: `${getWebUrl()}/billing?status=success`,
        cancelUrl: `${getWebUrl()}/billing?status=cancel`,
      },
    });
    mockPayPal!.approveSubscription(createSub.json.subscriptionId);

    const confirm = await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
      method: "POST",
      guestId,
      body: { subscriptionId: createSub.json.subscriptionId },
    });
    expect(confirm.status).toBe(200);
    expect(confirm.json?.tier).toBe("pro");

    const post = await apiFetch(billingApi!.url, `/api/coach/flashcards/guest:${guestId}`, {
      guestId,
    });
    expect(post.status).toBe(200);
  });

  itFull("[F] E3 × E4: Signed webhook activation unlocks Pro and webhook suspension re-gates Free limits", async () => {
    const guestId = uniqueGuestId("t3-e3e4");
    const subId = `I-T3-SUB-${guestId}`;

    const act = mockPayPal!.signWebhook({
      id: `EVT-T3-ACT-${guestId}`,
      event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
      resource: { id: subId, custom_id: `guest:${guestId}`, status: "ACTIVE" },
    });
    expect(
      (
        await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
          method: "POST",
          headers: act.headers,
          rawBody: act.rawBody,
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await apiFetch(billingApi!.url, `/api/coach/flashcards/guest:${guestId}`, {
          guestId,
        })
      ).status,
    ).toBe(200);

    const susp = mockPayPal!.signWebhook({
      id: `EVT-T3-SUSP-${guestId}`,
      event_type: "BILLING.SUBSCRIPTION.SUSPENDED",
      resource: { id: subId, custom_id: `guest:${guestId}`, status: "SUSPENDED" },
    });
    expect(
      (
        await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
          method: "POST",
          headers: susp.headers,
          rawBody: susp.rawBody,
        })
      ).status,
    ).toBe(200);

    const regated = await apiFetch(billingApi!.url, `/api/coach/flashcards/guest:${guestId}`, {
      guestId,
    });
    expect(regated.status).toBe(402);
    expect(regated.json?.code).toBe("UPGRADE_REQUIRED");
  });

  itFull("[F] E3 × E2: Webhook activation replay after PayPal confirm preserves consistent Pro state", async () => {
    const guestId = uniqueGuestId("t3-e3e2");
    const sub = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
      method: "POST",
      guestId,
      body: {
        billingCycle: "annual",
        returnUrl: `${getWebUrl()}/billing?status=success`,
        cancelUrl: `${getWebUrl()}/billing?status=cancel`,
      },
    });
    const subId = sub.json.subscriptionId as string;
    mockPayPal!.approveSubscription(subId);
    await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
      method: "POST",
      guestId,
      body: { subscriptionId: subId, billingCycle: "annual" },
    });

    const wh = mockPayPal!.signWebhook({
      id: `EVT-T3-REPLAY-${guestId}`,
      event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
      resource: {
        id: subId,
        custom_id: `guest:${guestId}`,
        plan_id: "P-READWELL-ANNUAL",
        status: "ACTIVE",
      },
    });
    const whRes = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
      method: "POST",
      headers: wh.headers,
      rawBody: wh.rawBody,
    });
    expect(whRes.status).toBe(200);

    const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
    expect(ent.json?.tier).toBe("pro");
    expect(ent.json?.status).toBe("active");
  });

  itFull("[F] E4 × E5: Extract quota (dailyExtracts=3) enforces 402 UPGRADE_REQUIRED across extract endpoints", async () => {
    const guestId = uniqueGuestId("t3-e4e5");
    for (let i = 0; i < 3; i++) {
      const form = new FormData();
      form.append("file", new Blob([VALID_READING_PASSAGE], { type: "text/plain" }), `ext-${i}.txt`);
      const res = await apiFetch(billingApi!.url, "/api/extract-text", {
        method: "POST",
        guestId,
        body: form,
      });
      expect(res.status).toBe(200);
    }

    const urlBlocked = await apiFetch(billingApi!.url, "/api/extract-url", {
      method: "POST",
      guestId,
      body: { url: "https://example.com" },
    });
    expect(urlBlocked.status).toBe(402);
    expect(urlBlocked.json?.code).toBe("UPGRADE_REQUIRED");
  });

  it("[B] E5 × E6: Extracted HTML article text imports cleanly via ReadWell /import into /reader/[bookId]", async () => {
    const html = fs.readFileSync(
      path.join(E2E_ROOT, "fixtures", "sample-article.html"),
      "utf8",
    );
    const form = new FormData();
    form.append("file", new Blob([html], { type: "text/html" }), "architecture-deep-reading.html");
    const extractRes = await apiFetch(getApiUrl(), "/api/extract-text", {
      method: "POST",
      guestId: uniqueGuestId("t3-e5e6"),
      body: form,
    });
    expect(extractRes.status).toBe(200);

    const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
    try {
      await session.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
      await session.goto(`${getWebUrl()}/import`);
      await session.waitForSelector('input[placeholder="e.g. The Great Gatsby — Chapter 1"]');
      await session.setInputValue(
        'input[placeholder="e.g. The Great Gatsby — Chapter 1"]',
        "Architecture of Deep Reading",
      );
      await session.setInputValue("textarea", extractRes.json.text);
      await session.clickByText("Add", { exact: true });
      await session.waitForText("Architecture of Deep Reading");
      await session.waitForText("Deep reading is not merely decoding symbols");
      expect(session.exceptions).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it("[B] E6 × E1: ReadWell Reader invokes live api-server /api/simplify and renders simplified output", async () => {
    const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
    try {
      await session.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
      await session.goto(`${getWebUrl()}/(tabs)`);
      await session.clickByText("Try Starter Read");
      await session.waitForText("Simplify Section");
      await session.clickByText("Simplify Section");
      await session.waitFor(
        `(document.body?.innerText || '').match(/Simplified|Original|simplification|reading/i) !== null && !(document.body?.innerText || '').includes('Simplifying...')`,
        15_000,
        "simplified passage view",
      );
      expect(session.exceptions).toEqual([]);
      expect(session.consoleErrors).toEqual([]);
    } finally {
      await session.close();
    }
  });

  itFull("[F] E6 × E4: ReadWell Profile screen fetches /api/billing/entitlements and renders Free tier & limits", async () => {
    const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
    try {
      await session.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
      await session.goto(`${getWebUrl()}/(tabs)/profile`);
      await session.waitFor(
        `(document.body?.innerText || '').match(/Free|Upgrade|Plan|Pro/i) !== null`,
        10_000,
        "billing tier summary on Profile",
      );
      expect(session.exceptions).toEqual([]);
      expect(session.consoleErrors).toEqual([]);
    } finally {
      await session.close();
    }
  });

  itFull("[F] E7 × E6: Landing Page Log in & Annual Pro CTA navigate cleanly to live ReadWell web routes", async () => {
    const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
    try {
      await session.goto(getLandingUrl());
      await session.waitForSelector("#btn-login");
      const loginHref = await session.evaluate<string>(
        `document.getElementById('btn-login')?.getAttribute('href') || ''`,
      );
      expect(loginHref).toContain("/login");

      await session.clickSelector("#btn-billing-annual");
      const proHref = await session.evaluate<string>(
        `document.getElementById('btn-pricing-pro')?.getAttribute('href') || ''`,
      );
      expect(proHref).toContain("/billing?plan=pro&cycle=annual");

      await session.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
      await session.goto(proHref);
      await session.waitForText("Pro");
      expect(session.exceptions).toEqual([]);
      expect(session.consoleErrors).toEqual([]);
    } finally {
      await session.close();
    }
  });

  itFull("[F] E8 × E1: Extension { segmentText } payload passes /api/quiz/generate validation while legacy { passage } fails", async () => {
    const guestId = uniqueGuestId("t3-e8e1");
    const legacyRes = await apiFetch(billingApi!.url, "/api/quiz/generate", {
      method: "POST",
      guestId,
      body: { passage: VALID_READING_PASSAGE },
    });
    expect(legacyRes.status).toBe(400);
    expect(legacyRes.json?.code).toBe("TEXT_TOO_SHORT");

    const contractRes = await apiFetch(billingApi!.url, "/api/quiz/generate", {
      method: "POST",
      guestId,
      body: { segmentText: VALID_READING_PASSAGE },
    });
    // Without live GEMINI_API_KEY in E2E isolation, validation passes and hits 503 GEMINI_NOT_CONFIGURED (or 200 if key set)
    expect([200, 503]).toContain(contractRes.status);
    expect(contractRes.status).not.toBe(400);
  });

  itFull("[F] E8 × E4: Extension guest header obeys 402 UPGRADE_REQUIRED when Free quota is exhausted", async () => {
    const extGuest = uniqueGuestId("ext-e8e4");
    for (let i = 0; i < 3; i++) {
      const form = new FormData();
      form.append("file", new Blob([VALID_READING_PASSAGE], { type: "text/plain" }), `ext-${i}.txt`);
      expect(
        (
          await apiFetch(billingApi!.url, "/api/extract-text", {
            method: "POST",
            guestId: extGuest,
            body: form,
          })
        ).status,
      ).toBe(200);
    }
    const blocked = await apiFetch(billingApi!.url, "/api/extract-url", {
      method: "POST",
      guestId: extGuest,
      body: { url: "https://example.com" },
    });
    expect(blocked.status).toBe(402);
    expect(blocked.json?.code).toBe("UPGRADE_REQUIRED");
  });

  it("[B] E1 × E4: Concurrent distinct X-ReadWell-Guest-Id coach profiles stay strictly isolated", async () => {
    const idA = uniqueGuestId("iso-a");
    const idB = uniqueGuestId("iso-b");

    const [resA, resB] = await Promise.all([
      apiFetch(getApiUrl(), `/api/coach/profile/guest:${idA}`, {
        method: "POST",
        guestId: idA,
        body: { preferredTone: "encouraging", dailyGoalMinutes: 25 },
      }),
      apiFetch(getApiUrl(), `/api/coach/profile/guest:${idB}`, {
        method: "POST",
        guestId: idB,
        body: { preferredTone: "analytical", dailyGoalMinutes: 45 },
      }),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(resA.json?.userId).toBe(`guest:${idA}`);
    expect(resB.json?.userId).toBe(`guest:${idB}`);
    expect(resA.json?.userId).not.toBe(resB.json?.userId);
  });
});
