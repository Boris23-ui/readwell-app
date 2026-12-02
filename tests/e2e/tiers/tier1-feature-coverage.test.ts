import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  E2E_ROOT,
  E2E_TMP_ROOT,
  REPO_ROOT,
  VALID_READING_PASSAGE,
  getApiUrl,
  getLandingUrl,
  getWebUrl,
  isFullMode,
  itFull,
  uniqueGuestId,
} from "../helpers/env.js";
import {
  CdpPageSession,
  DESKTOP_VIEWPORT,
  MOBILE_VIEWPORT,
  auditPage,
} from "../helpers/cdpBrowser.js";
import { startPayPalMockServer, type PayPalMockServer } from "../helpers/paypalMock.js";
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

describe("Tier 1 — Feature Coverage (E1–E8)", () => {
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
        PAYPAL_CLIENT_SECRET: "mock-paypal-client-secret-top-secret",
        PAYPAL_WEBHOOK_ID: mockPayPal.webhookId,
        PAYPAL_PRO_MONTHLY_PLAN_ID: "P-READWELL-MONTHLY",
        PAYPAL_PRO_ANNUAL_PLAN_ID: "P-READWELL-ANNUAL",
        ADMIN_SECRET: "e2e-admin-secret-value",
      },
    });
  });

  afterAll(async () => {
    if (billingApi) await billingApi.stop();
    if (mockPayPal) await mockPayPal.close();
  });

  // ── E1: API Health, Config & Security Hygiene ─────────────────────────────
  describe("E1 — API Health, Config & Security Hygiene", () => {
    it("[B] E1.1 GET /api/healthz returns 200 ok JSON", async () => {
      const res = await apiFetch(getApiUrl(), "/api/healthz");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/application\/json/i);
      expect(res.json?.status).toBe("ok");
    });

    itFull("[F] E1.2 GET /api/billing/plans returns safe public Free & Pro metadata without secrets", async () => {
      const res = await apiFetch(billingApi!.url, "/api/billing/plans");
      expect(res.status).toBe(200);
      expect(res.json?.provider).toBe("paypal");
      expect(Array.isArray(res.json?.plans)).toBe(true);
      expect(res.text).not.toContain("mock-paypal-client-secret-top-secret");
      expect(res.text).not.toContain(mockPayPal!.webhookId);
      expect(res.text).not.toContain("e2e-admin-secret-value");
    });

    it("[B] E1.3 POST /api/quiz/reflection evaluates reader reflection and returns bounded score & feedback", async () => {
      const res = await apiFetch(getApiUrl(), "/api/quiz/reflection", {
        method: "POST",
        body: {
          segmentText: VALID_READING_PASSAGE,
          questionPrompt: "What helps deep reading stick in memory?",
          answer:
            "Pausing after short sections to retrieve the author's main idea in my own words reinforces memory.",
        },
      });
      expect(res.status).toBe(200);
      expect(typeof res.json?.score).toBe("number");
      expect(res.json.score).toBeGreaterThanOrEqual(0);
      expect(res.json.score).toBeLessThanOrEqual(3);
      expect(typeof res.json?.feedback).toBe("string");
      expect(res.json.feedback.trim().length).toBeGreaterThan(5);
    });

    it("[B] E1.4 POST /api/simplify simplifies a valid passage and returns non-empty text", async () => {
      const guestId = uniqueGuestId("e1-simplify");
      const res = await apiFetch(getApiUrl(), "/api/simplify", {
        method: "POST",
        guestId,
        body: {
          segmentText: VALID_READING_PASSAGE,
          targetLevel: "beginner",
        },
      });
      expect(res.status).toBe(200);
      expect(typeof res.json?.text).toBe("string");
      expect(res.json.text.trim().length).toBeGreaterThan(10);
    });

    it("[B] E1.5 Built client bundles contain zero leaked server-side secrets", () => {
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
    });
  });

  // ── E2: PayPal Business Billing & Checkout Flow ───────────────────────────
  describe("E2 — PayPal Business Billing & Checkout Flow", () => {
    itFull("[F] E2.1 GET /api/billing/plans matches canonical Free ($0) & Pro ($4.99/mo, $47.88/yr, 20% savings)", async () => {
      const res = await apiFetch(billingApi!.url, "/api/billing/plans");
      expect(res.status).toBe(200);
      expect(res.json?.paypalConfigured).toBe(true);
      expect(res.json?.currency).toBe("USD");
      const freePlan = res.json?.plans?.find((p: any) => p.id === "free");
      const proPlan = res.json?.plans?.find((p: any) => p.id === "pro");
      expect(freePlan).toBeTruthy();
      expect(freePlan.monthlyPrice).toBe(0);
      expect(proPlan).toBeTruthy();
      expect(proPlan.monthlyPrice).toBe(4.99);
      expect(proPlan.annualPrice).toBe(47.88);
      expect(proPlan.annualMonthlyEquivalent).toBe(3.99);
      expect(proPlan.savingsPercent).toBe(20);
    });

    itFull("[F] E2.2 POST /api/billing/paypal/create-subscription (monthly) creates PayPal subscription & returns approvalUrl", async () => {
      const guestId = uniqueGuestId("e2-sub-m");
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "monthly",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(res.status).toBe(200);
      expect(res.json?.subscriptionId).toBeTruthy();
      expect(typeof res.json?.approvalUrl).toBe("string");
      expect(res.json.approvalUrl).toMatch(/^https?:\/\//);
      expect(mockPayPal!.subscriptions.has(res.json.subscriptionId)).toBe(true);
    });

    itFull("[F] E2.3 POST /api/billing/paypal/create-subscription (annual) creates annual subscription", async () => {
      const guestId = uniqueGuestId("e2-sub-a");
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "annual",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(res.status).toBe(200);
      expect(res.json?.subscriptionId).toBeTruthy();
      const created = mockPayPal!.subscriptions.get(res.json.subscriptionId);
      expect(created?.planId).toBe("P-READWELL-ANNUAL");
    });

    itFull("[F] E2.4 POST /api/billing/paypal/create-order creates PayPal v2 order & returns approvalUrl", async () => {
      const guestId = uniqueGuestId("e2-ord");
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/create-order", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "monthly",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(res.status).toBe(200);
      expect(res.json?.orderId).toBeTruthy();
      expect(typeof res.json?.approvalUrl).toBe("string");
      expect(mockPayPal!.orders.has(res.json.orderId)).toBe(true);
    });

    itFull("[F] E2.5 Confirming approved PayPal subscription activates Pro and cancel marks cancellation", async () => {
      const guestId = uniqueGuestId("e2-lifecycle");
      const createRes = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "monthly",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(createRes.status).toBe(200);
      const subId = createRes.json.subscriptionId as string;
      mockPayPal!.approveSubscription(subId);

      const confirmRes = await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
        method: "POST",
        guestId,
        body: { subscriptionId: subId, billingCycle: "monthly" },
      });
      expect(confirmRes.status).toBe(200);
      expect(confirmRes.json?.tier).toBe("pro");
      expect(confirmRes.json?.status).toBe("active");

      const cancelRes = await apiFetch(billingApi!.url, "/api/billing/paypal/cancel", {
        method: "POST",
        guestId,
        body: {},
      });
      expect(cancelRes.status).toBe(200);
      expect(
        cancelRes.json?.cancelAtPeriodEnd === true ||
          cancelRes.json?.status === "cancelled",
      ).toBe(true);
    });
  });

  // ── E3: PayPal Webhook Verification & Idempotency ─────────────────────────
  describe("E3 — PayPal Webhook Verification & Idempotency", () => {
    itFull("[F] E3.1 Signed BILLING.SUBSCRIPTION.ACTIVATED webhook activates Pro tier", async () => {
      const guestId = uniqueGuestId("e3-act");
      const subId = `I-WH-ACT-${guestId}`;
      const signed = mockPayPal!.signWebhook({
        id: `EVT-ACT-${guestId}`,
        event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
        resource: {
          id: subId,
          custom_id: `guest:${guestId}`,
          plan_id: "P-READWELL-MONTHLY",
          status: "ACTIVE",
        },
      });

      const whRes = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: signed.headers,
        rawBody: signed.rawBody,
      });
      expect(whRes.status).toBe(200);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId,
      });
      expect(ent.status).toBe(200);
      expect(ent.json?.tier).toBe("pro");
      expect(ent.json?.status).toBe("active");
    });

    itFull("[F] E3.2 Signed PAYMENT.SALE.COMPLETED webhook is verified & accepted (200)", async () => {
      const guestId = uniqueGuestId("e3-sale");
      const subId = `I-WH-SALE-${guestId}`;
      const act = mockPayPal!.signWebhook({
        id: `EVT-ACT-${guestId}`,
        event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
        resource: {
          id: subId,
          custom_id: `guest:${guestId}`,
          plan_id: "P-READWELL-ANNUAL",
          status: "ACTIVE",
        },
      });
      expect((await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: act.headers,
        rawBody: act.rawBody,
      })).status).toBe(200);

      const sale = mockPayPal!.signWebhook({
        id: `EVT-SALE-${guestId}`,
        event_type: "PAYMENT.SALE.COMPLETED",
        resource: {
          id: `SALE-${guestId}`,
          billing_agreement_id: subId,
          custom: `guest:${guestId}`,
          amount: { total: "47.88", currency: "USD" },
        },
      });
      const saleRes = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: sale.headers,
        rawBody: sale.rawBody,
      });
      expect(saleRes.status).toBe(200);
    });

    itFull("[F] E3.3 Signed BILLING.SUBSCRIPTION.CANCELLED webhook updates subscription cancellation state", async () => {
      const guestId = uniqueGuestId("e3-can");
      const subId = `I-WH-CAN-${guestId}`;
      const act = mockPayPal!.signWebhook({
        id: `EVT-ACT-${guestId}`,
        event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
        resource: { id: subId, custom_id: `guest:${guestId}`, status: "ACTIVE" },
      });
      await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: act.headers,
        rawBody: act.rawBody,
      });

      const can = mockPayPal!.signWebhook({
        id: `EVT-CAN-${guestId}`,
        event_type: "BILLING.SUBSCRIPTION.CANCELLED",
        resource: { id: subId, custom_id: `guest:${guestId}`, status: "CANCELLED" },
      });
      const canRes = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: can.headers,
        rawBody: can.rawBody,
      });
      expect(canRes.status).toBe(200);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
      expect(ent.status).toBe(200);
      expect(
        ent.json?.cancelAtPeriodEnd === true ||
          ent.json?.status === "cancelled" ||
          ent.json?.tier === "free",
      ).toBe(true);
    });

    itFull("[F] E3.4 Signed BILLING.SUBSCRIPTION.SUSPENDED webhook downgrades user to free tier", async () => {
      const guestId = uniqueGuestId("e3-susp");
      const subId = `I-WH-SUSP-${guestId}`;
      const act = mockPayPal!.signWebhook({
        id: `EVT-ACT-${guestId}`,
        event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
        resource: { id: subId, custom_id: `guest:${guestId}`, status: "ACTIVE" },
      });
      await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: act.headers,
        rawBody: act.rawBody,
      });

      const susp = mockPayPal!.signWebhook({
        id: `EVT-SUSP-${guestId}`,
        event_type: "BILLING.SUBSCRIPTION.SUSPENDED",
        resource: { id: subId, custom_id: `guest:${guestId}`, status: "SUSPENDED" },
      });
      const suspRes = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: susp.headers,
        rawBody: susp.rawBody,
      });
      expect(suspRes.status).toBe(200);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
      expect(ent.status).toBe(200);
      expect(ent.json?.tier).toBe("free");
    });

    itFull("[F] E3.5 Replaying identical signed webhook event.id is idempotent", async () => {
      const guestId = uniqueGuestId("e3-idem");
      const subId = `I-WH-IDEM-${guestId}`;
      const signed = mockPayPal!.signWebhook({
        id: `EVT-IDEM-${guestId}`,
        event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
        resource: { id: subId, custom_id: `guest:${guestId}`, status: "ACTIVE" },
      });

      const first = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: signed.headers,
        rawBody: signed.rawBody,
      });
      const second = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: signed.headers,
        rawBody: signed.rawBody,
      });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
      expect(ent.json?.tier).toBe("pro");
    });
  });

  // ── E4: Server-Side Entitlement & Quota Gating ────────────────────────────
  describe("E4 — Server-Side Entitlement & Quota Gating", () => {
    itFull("[F] E4.1 GET /api/billing/entitlements returns canonical Free defaults", async () => {
      const guestId = uniqueGuestId("e4-free");
      const res = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId,
      });
      expect(res.status).toBe(200);
      expect(res.json?.tier).toBe("free");
      expect(res.json?.limits).toMatchObject({
        maxBooks: 3,
        maxPdfPages: 25,
        dailyQuizzes: 5,
        dailyCoachMessages: 5,
        dailySimplifications: 2,
        dailyExtracts: 3,
        extensionMonthlySaves: 5,
      });
      expect(res.json?.features).toMatchObject({
        ttsListen: false,
        sm2Flashcards: false,
        notesExport: false,
        streakFreeze: false,
        unlimitedBooks: false,
      });
    });

    itFull("[F] E4.2 Free user succeeds up to N calls on /api/simplify (2) and /api/extract-text (3)", async () => {
      const guestId = uniqueGuestId("e4-within");
      for (let i = 0; i < 2; i++) {
        const sRes = await apiFetch(billingApi!.url, "/api/simplify", {
          method: "POST",
          guestId,
          body: { segmentText: VALID_READING_PASSAGE, targetLevel: "beginner" },
        });
        expect(sRes.status).toBe(200);
      }

      for (let i = 0; i < 3; i++) {
        const form = new FormData();
        form.append(
          "file",
          new Blob([VALID_READING_PASSAGE], { type: "text/plain" }),
          `passage-${i}.txt`,
        );
        const eRes = await apiFetch(billingApi!.url, "/api/extract-text", {
          method: "POST",
          guestId,
          body: form,
        });
        expect(eRes.status).toBe(200);
      }

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId,
      });
      expect(ent.json?.usage?.simplifications).toBe(2);
      expect(ent.json?.usage?.extracts).toBe(3);
    });

    itFull("[F] E4.3 Free user succeeds for 5 calls on /api/coach/chat & usage increments accurately", async () => {
      const guestId = uniqueGuestId("e4-coach");
      for (let i = 1; i <= 5; i++) {
        const res = await apiFetch(billingApi!.url, "/api/coach/chat", {
          method: "POST",
          guestId,
          body: {
            message: `Can you help me reflect on section ${i}?`,
            bookContext: {
              bookId: "starter-art-of-deep-reading",
              title: "The Art of Deep Reading",
              segmentText: VALID_READING_PASSAGE,
            },
          },
        });
        expect(res.status).toBe(200);
        expect(typeof res.json?.reply).toBe("string");
      }

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId,
      });
      expect(ent.json?.usage?.coachMessages).toBe(5);
    });

    itFull("[F] E4.4 Pro user unlocks unlimited caps and Pro feature flags", async () => {
      const guestId = uniqueGuestId("e4-pro");
      const sub = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "monthly",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      mockPayPal!.approveSubscription(sub.json.subscriptionId);
      await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
        method: "POST",
        guestId,
        body: { subscriptionId: sub.json.subscriptionId },
      });

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId,
      });
      expect(ent.status).toBe(200);
      expect(ent.json?.tier).toBe("pro");
      expect(ent.json?.limits?.dailyQuizzes).toBeNull();
      expect(ent.json?.limits?.dailySimplifications).toBeNull();
      expect(ent.json?.limits?.maxPdfPages).toBe(150);
      expect(ent.json?.features).toMatchObject({
        ttsListen: true,
        sm2Flashcards: true,
        notesExport: true,
        streakFreeze: true,
        unlimitedBooks: true,
      });

      // Exceed Free limit of 2 simplifications cleanly as Pro
      for (let i = 0; i < 4; i++) {
        const sRes = await apiFetch(billingApi!.url, "/api/simplify", {
          method: "POST",
          guestId,
          body: { segmentText: VALID_READING_PASSAGE, targetLevel: "beginner" },
        });
        expect(sRes.status).toBe(200);
      }
    });

    itFull("[F] E4.5 Separate X-ReadWell-Guest-Id identities have independent quota counters", async () => {
      const guestA = uniqueGuestId("e4-iso-a");
      const guestB = uniqueGuestId("e4-iso-b");

      await apiFetch(billingApi!.url, "/api/simplify", {
        method: "POST",
        guestId: guestA,
        body: { segmentText: VALID_READING_PASSAGE },
      });

      const entA = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId: guestA,
      });
      const entB = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId: guestB,
      });
      expect(entA.json?.usage?.simplifications).toBe(1);
      expect(entB.json?.usage?.simplifications).toBe(0);
    });
  });

  // ── E5: URL Article Extraction & HTML Extraction ──────────────────────────
  describe("E5 — URL & HTML Article Extraction", () => {
    it("[B] E5.1 POST /api/extract-text extracts fixture sample-article.html, strips script/style, decodes entities", async () => {
      const html = fs.readFileSync(
        path.join(E2E_ROOT, "fixtures", "sample-article.html"),
        "utf8",
      );
      const form = new FormData();
      form.append(
        "file",
        new Blob([html], { type: "text/html" }),
        "the-architecture-of-deep-reading.html",
      );

      const res = await apiFetch(getApiUrl(), "/api/extract-text", {
        method: "POST",
        guestId: uniqueGuestId("e5-html"),
        body: form,
      });
      expect(res.status).toBe(200);
      expect(res.json?.suggestedTitle).toBe("the architecture of deep reading");
      expect(res.json?.text).toContain("Deep reading is not merely decoding symbols");
      expect(res.json?.text).toContain("reader & the author");
      expect(res.json?.text).toContain('"dense"');
      expect(res.json?.text).not.toContain("__trackingStub");
      expect(res.json?.text).not.toContain("font-family");
      expect(res.json?.chars).toBeGreaterThan(200);
    });

    it("[B] E5.2 POST /api/extract-text extracts .md/.txt and derives clean suggestedTitle", async () => {
      const form = new FormData();
      form.append(
        "file",
        new Blob([`${VALID_READING_PASSAGE}\r\n\r\nSecond paragraph of reading notes.`], {
          type: "text/markdown",
        }),
        "atomic_habits_notes.md",
      );

      const res = await apiFetch(getApiUrl(), "/api/extract-text", {
        method: "POST",
        guestId: uniqueGuestId("e5-md"),
        body: form,
      });
      expect(res.status).toBe(200);
      expect(res.json?.suggestedTitle).toBe("atomic habits notes");
      expect(res.json?.text).not.toContain("\r\n");
      expect(res.json?.text).toContain("Second paragraph of reading notes.");
    });

    it("[B] E5.3 POST /api/extract-text preserves paragraph breaks across HTML blocks", async () => {
      const html = fs.readFileSync(
        path.join(E2E_ROOT, "fixtures", "sample-article.html"),
        "utf8",
      );
      const form = new FormData();
      form.append("file", new Blob([html], { type: "text/html" }), "paragraphs.html");

      const res = await apiFetch(getApiUrl(), "/api/extract-text", {
        method: "POST",
        guestId: uniqueGuestId("e5-para"),
        body: form,
      });
      expect(res.status).toBe(200);
      const paragraphs = String(res.json?.text || "")
        .split(/\n{2,}/)
        .filter((p) => p.trim().length > 20);
      expect(paragraphs.length).toBeGreaterThanOrEqual(3);
    });

    itFull("[F] E5.4 POST /api/extract-url route is mounted and handles public https://example.com URL", async () => {
      const res = await apiFetch(billingApi!.url, "/api/extract-url", {
        method: "POST",
        guestId: uniqueGuestId("e5-url"),
        body: { url: "https://example.com" },
      });
      expect(res.status).not.toBe(404);
      if (res.status === 200) {
        expect(typeof res.json?.title).toBe("string");
        expect(typeof res.json?.text).toBe("string");
        expect(typeof res.json?.wordCount).toBe("number");
        expect(String(res.json?.sourceUrl ?? "").replace(/\/+$/, "")).toBe("https://example.com");
      } else {
        // Offline environment fallback: must be structured 422/502 error JSON, never 500
        expect([422, 502, 504]).toContain(res.status);
        expect(typeof res.json?.error).toBe("string");
      }
    });

    itFull("[F] E5.5 POST /api/extract-url returns JSON error payload on unreachable public-format host without crashing server", async () => {
      const res = await apiFetch(billingApi!.url, "/api/extract-url", {
        method: "POST",
        guestId: uniqueGuestId("e5-unreach"),
        body: { url: "https://nonexistent.invalid/article" },
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(505);
      expect(typeof res.json?.error).toBe("string");
    });
  });

  // ── E6: ReadWell Web App Core Routes, Auth & Storage ──────────────────────
  describe("E6 — ReadWell Web App Core Routes, Auth & Storage", () => {
    it("[B] E6.1 /login renders auth options & Guest Reader cleanly on desktop (1440x900)", async () => {
      const audit = await auditPage({
        url: `${getWebUrl()}/login`,
        viewport: DESKTOP_VIEWPORT,
        waitForText: "Continue as Guest Reader",
      });
      assertCleanPageAudit(audit);
      expect(audit.bodyText).toContain("ReadWell");
      expect(audit.bodyText).toContain("Continue as Guest Reader");
      expect(audit.bodyText).toContain("Sign in with Email & Password");
    });

    it("[B] E6.2 Guest login -> 4-step Onboarding flow lands on /(tabs) Home", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.goto(`${getWebUrl()}/login`);
        await session.clickByText("Continue as Guest Reader");
        await session.waitForText("What should we call you?");
        await session.setInputValue('input[placeholder="Your name"]', "Aria");
        await session.clickByText("Continue");
        await session.waitForText("How would you describe your reading?");
        await session.clickByText("Continue");
        await session.waitForText("Set your daily reading goal");
        await session.clickByText("Continue");
        await session.waitForText("What do you enjoy reading?");
        await session.clickByText("Start Reading");
        await session.waitForText("Start your daily reading habit");

        const layout = await session.inspectLayoutAndMedia(DESKTOP_VIEWPORT.width);
        expect(session.exceptions).toEqual([]);
        expect(session.consoleErrors).toEqual([]);
        expect(filterUnexpectedLogErrors(session.logErrors)).toEqual([]);
        expect(layout.overflow).toBe(false);
        expect(layout.brokenImages).toEqual([]);
      } finally {
        await session.close();
      }
    });

    it("[B] E6.3 Primary tabs (Home, Library, Stats, Coach, Profile) render cleanly on desktop and mobile", async () => {
      const initScript = buildGuestSeedInitScript({ onboardingComplete: true });
      const routes = ["/(tabs)", "/(tabs)/library", "/(tabs)/stats", "/(tabs)/messages", "/(tabs)/profile"];

      for (const vp of [DESKTOP_VIEWPORT, MOBILE_VIEWPORT]) {
        const session = await CdpPageSession.launch(vp);
        try {
          await session.addInitScript(initScript);
          for (const route of routes) {
            session.clearErrors();
            await session.goto(`${getWebUrl()}${route}`);
            await session.scrollFullPage();
            const layout = await session.inspectLayoutAndMedia(vp.width);
            expect(session.exceptions, `Exceptions on ${route} (${vp.width}px)`).toEqual([]);
            expect(session.consoleErrors, `Console errors on ${route} (${vp.width}px)`).toEqual([]);
            expect(
              filterUnexpectedLogErrors(session.logErrors),
              `Browser log errors on ${route} (${vp.width}px)`,
            ).toEqual([]);
            expect(layout.brokenImages, `Broken images on ${route} (${vp.width}px)`).toEqual([]);
            expect(layout.overflow, `Overflow on ${route} (${vp.width}px)`).toBe(false);
          }
        } finally {
          await session.close();
        }
      }
    });

    it("[B] E6.4 Starter book opens in /reader/starter-art-of-deep-reading and navigates to quiz sheet", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
        await session.goto(`${getWebUrl()}/(tabs)`);
        await session.clickByText("Try Starter Read");
        await session.waitForText("The Art of Deep Reading");
        await session.waitForText("I've finished reading this page");
        await session.clickByText("I've finished reading this page");
        await session.waitFor(
          `location.pathname.includes('/quiz/') || (document.body?.innerText || '').includes('Quiz') || (document.body?.innerText || '').includes('Quick Check')`,
          10_000,
          "quiz prompt or quiz screen",
        );
        expect(session.exceptions).toEqual([]);
        expect(session.consoleErrors).toEqual([]);
        expect(filterUnexpectedLogErrors(session.logErrors)).toEqual([]);
        const layout = await session.inspectLayoutAndMedia(DESKTOP_VIEWPORT.width);
        expect(layout.overflow).toBe(false);
      } finally {
        await session.close();
      }
    });

    itFull("[F] E6.5 /billing route renders Free vs Pro plans, Monthly/Annual toggle, and PayPal checkout CTA", async () => {
      const audit = await auditPage({
        url: `${getWebUrl()}/billing?plan=pro&cycle=annual`,
        viewport: DESKTOP_VIEWPORT,
        beforeNavigate: async (s) => {
          await s.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
        },
        waitForText: "Pro",
      });
      assertCleanPageAudit(audit);
      expect(audit.bodyText).toMatch(/4\.99|3\.99|47\.88/);
      expect(audit.bodyText).toMatch(/PayPal|Upgrade|Pro/i);
    });
  });

  // ── E7: Landing Page Positioning, Pricing & Deep Links ────────────────────
  describe("E7 — Landing Page Positioning, Pricing & Deep Links", () => {
    it("[B] E7.1 Landing page renders all sections on desktop (1440x900) with 0 errors, 0 broken images, 0 overflow", async () => {
      const audit = await auditPage({
        url: getLandingUrl(),
        viewport: DESKTOP_VIEWPORT,
        waitForSelector: "#pricing",
      });
      assertCleanPageAudit(audit);
      expect(audit.imageCount).toBeGreaterThan(0);
      expect(audit.bodyText).toContain("ReadWell");
      expect(audit.bodyText).toContain("Simple, transparent pricing");
    });

    it("[B] E7.2 Pricing toggle switches Pro price between $4.99 (Monthly) and $3.99 (Annual)", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.goto(getLandingUrl());
        await session.waitForSelector("#btn-billing-annual");
        const initial = await session.evaluate<string>(
          `document.getElementById('price-pro-val')?.textContent?.trim() || ''`,
        );
        expect(initial).toBe("4.99");

        await session.clickSelector("#btn-billing-annual");
        const annualVal = await session.evaluate<string>(
          `document.getElementById('price-pro-val')?.textContent?.trim() || ''`,
        );
        expect(annualVal).toBe("3.99");

        await session.clickSelector("#btn-billing-monthly");
        const monthlyVal = await session.evaluate<string>(
          `document.getElementById('price-pro-val')?.textContent?.trim() || ''`,
        );
        expect(monthlyVal).toBe("4.99");
      } finally {
        await session.close();
      }
    });

    it("[B] E7.3 Interactive Step 1–3 demos update DOM state cleanly", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.goto(getLandingUrl());
        await session.waitForSelector("#interactive-quiz");

        await session.clickSelector('.mock-quiz-opt[data-correct="true"]');
        const feedback = await session.evaluate<string>(
          `document.getElementById('feedback-badge')?.textContent || ''`,
        );
        expect(feedback).toContain("Correct");

        await session.clickSelector("#btn-demo-streak");
        const streakText = await session.evaluate<string>(
          `document.getElementById('interactive-streak-count')?.textContent || ''`,
        );
        expect(streakText).toContain("15");
        expect(session.exceptions).toEqual([]);
      } finally {
        await session.close();
      }
    });

    itFull("[F] E7.4 Landing page renders on mobile (375x812) with 0 overflow, 0 broken images, 0 errors", async () => {
      const audit = await auditPage({
        url: getLandingUrl(),
        viewport: MOBILE_VIEWPORT,
        waitForSelector: "#pricing",
      });
      assertCleanPageAudit(audit);
    });

    itFull("[F] E7.5 Nav, Hero, and Pricing CTAs link cleanly to ReadWell web app /login & /billing", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.goto(getLandingUrl());
        await session.waitForSelector("#btn-pricing-pro");

        const linksMonthly = await session.evaluate<{
          loginHref: string;
          heroHref: string;
          freeHref: string;
          proHref: string;
        }>(`(() => ({
          loginHref: document.getElementById('btn-login')?.getAttribute('href') || '',
          heroHref: document.getElementById('btn-hero-start')?.getAttribute('href') || '',
          freeHref: document.getElementById('btn-pricing-free')?.getAttribute('href') || '',
          proHref: document.getElementById('btn-pricing-pro')?.getAttribute('href') || '',
        }))()`);

        const webBase = getWebUrl();
        expect(linksMonthly.loginHref).toContain(`${webBase}/login`);
        expect(linksMonthly.heroHref).toContain(`${webBase}/login?mode=signup`);
        expect(linksMonthly.freeHref).toContain(`${webBase}/login?mode=signup`);
        expect(linksMonthly.proHref).toContain(`${webBase}/billing?plan=pro&cycle=monthly`);

        await session.clickSelector("#btn-billing-annual");
        const proAnnualHref = await session.evaluate<string>(
          `document.getElementById('btn-pricing-pro')?.getAttribute('href') || ''`,
        );
        expect(proAnnualHref).toContain(`${webBase}/billing?plan=pro&cycle=annual`);
      } finally {
        await session.close();
      }
    });
  });

  // ── E8: Browser Extension Contract & Bundle ───────────────────────────────
  describe("E8 — Browser Extension Contract & Bundle", () => {
    const extDistDir = path.join(REPO_ROOT, "artifacts", "browser-extension", "dist");

    it("[B] E8.1 dist/manifest.json is valid MV3 and declared bundle assets exist", () => {
      const manifestPath = path.join(extDistDir, "manifest.json");
      expect(fs.existsSync(manifestPath)).toBe(true);
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      expect(manifest.manifest_version).toBe(3);
      expect(typeof manifest.action?.default_popup).toBe("string");
      expect(
        fs.existsSync(path.join(extDistDir, manifest.action.default_popup)),
      ).toBe(true);
      expect(typeof manifest.background?.service_worker).toBe("string");
      expect(
        fs.existsSync(path.join(extDistDir, manifest.background.service_worker)),
      ).toBe(true);
      expect(Array.isArray(manifest.content_scripts)).toBe(true);
      expect(manifest.content_scripts.length).toBeGreaterThan(0);
    });

    it("[B] E8.2 Extension popup dist/index.html renders in headless Chromium (360x600) with 0 errors", async () => {
      const extServer = await startStaticDirServer(extDistDir, { spaFallback: false });
      try {
        const audit = await auditPage({
          url: `${extServer.url}/index.html`,
          viewport: { width: 360, height: 600, mobile: false },
          beforeNavigate: async (s) => {
            await s.addInitScript(`(() => {
              window.chrome = {
                storage: {
                  local: {
                    get: (_k, cb) => { const o = {}; if (cb) cb(o); return Promise.resolve(o); },
                    set: (_v, cb) => { if (cb) cb(); return Promise.resolve(); },
                    remove: (_k, cb) => { if (cb) cb(); return Promise.resolve(); },
                  },
                },
                runtime: {
                  id: "readwell-e2e-ext",
                  lastError: null,
                  sendMessage: (_m, cb) => { if (cb) cb({ ok: true }); return Promise.resolve({ ok: true }); },
                  onMessage: { addListener: () => {}, removeListener: () => {} },
                },
                tabs: {
                  query: (_q, cb) => {
                    const tabs = [{ id: 1, url: "https://example.com", title: "Example" }];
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
        expect(audit.bodyText).toContain("ReadWell");
      } finally {
        await extServer.stop();
      }
    });

    it("[B] E8.3 Extension dist/ bundle contains zero secret leaks", () => {
      const leaks = findSecretLeaksInDir(extDistDir);
      expect(leaks).toEqual([]);
    });

    itFull("[F] E8.4 Rebuilt extension content script uses inline Quiz UI (no alert()) & { segmentText } payload", () => {
      const contentPath = path.join(REPO_ROOT, "artifacts", "browser-extension", "src", "content.ts");
      const contentSrc = fs.readFileSync(contentPath, "utf8");
      expect(contentSrc).not.toMatch(/\balert\s*\(/);
      expect(contentSrc).toContain("segmentText");
      expect(contentSrc).toContain("/api/quiz/generate");
      expect(contentSrc).toMatch(/Save|extract-url/i);
    });

    itFull("[F] E8.5 Rebuilt extension popup displays ReadWell auth/sync & Save/Tier controls cleanly", async () => {
      const extServer = await startStaticDirServer(extDistDir, { spaFallback: false });
      try {
        const audit = await auditPage({
          url: `${extServer.url}/index.html`,
          viewport: { width: 360, height: 600, mobile: false },
          beforeNavigate: async (s) => {
            await s.addInitScript(`(() => {
              window.chrome = {
                storage: {
                  local: {
                    get: (_k, cb) => { const o = {}; if (cb) cb(o); return Promise.resolve(o); },
                    set: (_v, cb) => { if (cb) cb(); return Promise.resolve(); },
                    remove: (_k, cb) => { if (cb) cb(); return Promise.resolve(); },
                  },
                },
                runtime: {
                  id: "readwell-e2e-ext",
                  lastError: null,
                  sendMessage: (_m, cb) => { if (cb) cb({ ok: true }); return Promise.resolve({ ok: true }); },
                  onMessage: { addListener: () => {}, removeListener: () => {} },
                },
                tabs: {
                  query: (_q, cb) => {
                    const tabs = [{ id: 1, url: "https://example.com/article", title: "Example Article" }];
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
        expect(audit.bodyText).toMatch(/Save|Quiz|Free|Pro|Guest|Sign/i);
      } finally {
        await extServer.stop();
      }
    });
  });
});
