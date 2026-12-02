import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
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
  TABLET_VIEWPORT,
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
} from "./_helpers.js";

describe("Tier 2 — Boundaries, Corner Cases & Adversarial Inputs (E1–E8)", () => {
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
        PAYPAL_CLIENT_SECRET: "mock-paypal-client-secret-bva",
        PAYPAL_WEBHOOK_ID: mockPayPal.webhookId,
        PAYPAL_PRO_MONTHLY_PLAN_ID: "P-READWELL-MONTHLY",
        PAYPAL_PRO_ANNUAL_PLAN_ID: "P-READWELL-ANNUAL",
        ADMIN_SECRET: "e2e-strict-admin-secret",
      },
    });
  });

  afterAll(async () => {
    if (billingApi) await billingApi.stop();
    if (mockPayPal) await mockPayPal.close();
  });

  // ── E1 Boundaries ─────────────────────────────────────────────────────────
  describe("E1 Boundaries — Security, Auth & Input Validation", () => {
    itFull("[F] E1.B1 /api/admin/* rejects missing/wrong ADMIN_SECRET (401/403) and accepts valid secret", async () => {
      const noHeader = await apiFetch(billingApi!.url, "/api/admin/token-usage");
      expect([401, 403]).toContain(noHeader.status);

      const wrongHeader = await apiFetch(billingApi!.url, "/api/admin/token-usage", {
        headers: { "x-admin-secret": "wrong-secret" },
      });
      expect([401, 403]).toContain(wrongHeader.status);

      const storageNoHeader = await apiFetch(billingApi!.url, "/api/admin/storage-stats");
      expect([401, 403]).toContain(storageNoHeader.status);

      const validHeader = await apiFetch(billingApi!.url, "/api/admin/token-usage", {
        headers: { "x-admin-secret": "e2e-strict-admin-secret" },
      });
      expect(validHeader.status).toBe(200);
      expect(typeof validHeader.json?.aiAvailable).toBe("boolean");
    });

    it("[B] E1.B2 DELETE /api/pdf/pages/:bookId rejects invalid UUID with 400", async () => {
      const res = await apiFetch(getApiUrl(), "/api/pdf/pages/not-a-valid-uuid", {
        method: "DELETE",
      });
      expect([400, 401]).toContain(res.status);
    });

    itFull("[F] E1.B2b DELETE /api/pdf/pages/:bookId rejects unauthenticated request with 401", async () => {
      const res = await apiFetch(
        billingApi!.url,
        `/api/pdf/pages/${randomUUID()}`,
        { method: "DELETE" },
      );
      expect(res.status).toBe(401);
    });

    it("[B] E1.B3 POST /api/quiz/generate rejects <50 chars and garbled OCR gibberish with 400 TEXT_TOO_SHORT", async () => {
      const shortRes = await apiFetch(getApiUrl(), "/api/quiz/generate", {
        method: "POST",
        guestId: uniqueGuestId("e1-short"),
        body: { segmentText: "Too short text." },
      });
      expect(shortRes.status).toBe(400);
      expect(shortRes.json?.code).toBe("TEXT_TOO_SHORT");

      const gibberish = "xkcdq rrrt pppz qqqm zzzn bbbv cccx dddw fffs gggk hhhj jjjk kkkp llln mmmq";
      const blurRes = await apiFetch(getApiUrl(), "/api/quiz/generate", {
        method: "POST",
        guestId: uniqueGuestId("e1-blur"),
        body: { segmentText: gibberish },
      });
      expect(blurRes.status).toBe(400);
      expect(blurRes.json?.code).toBe("TEXT_TOO_SHORT");
    });

    it("[B] E1.B4 POST /api/quiz/generate rejects >12,000 chars with 413 TEXT_TOO_LONG", async () => {
      const longPassage = `${VALID_READING_PASSAGE} `.repeat(45).slice(0, 12_050);
      const res = await apiFetch(getApiUrl(), "/api/quiz/generate", {
        method: "POST",
        guestId: uniqueGuestId("e1-long"),
        body: { segmentText: longPassage },
      });
      expect(res.status).toBe(413);
      expect(res.json?.code).toBe("TEXT_TOO_LONG");
    });

    it("[B] E1.B5 POST /api/simplify rejects empty/oversized input & forged Bearer token leaks no secrets", async () => {
      const emptyRes = await apiFetch(getApiUrl(), "/api/simplify", {
        method: "POST",
        body: { segmentText: "   " },
      });
      expect(emptyRes.status).toBe(400);
      expect(emptyRes.json?.code).toBe("TEXT_REQUIRED");

      const tooLongRes = await apiFetch(getApiUrl(), "/api/simplify", {
        method: "POST",
        body: { segmentText: "a".repeat(12_050) },
      });
      expect(tooLongRes.status).toBe(413);
      expect(tooLongRes.json?.code).toBe("TEXT_TOO_LONG");

      const forged = await apiFetch(getApiUrl(), "/api/coach/profile/attacker", {
        bearerToken: "forged.jwt.token",
      });
      expect([200, 401]).toContain(forged.status);
      expect(forged.text).not.toMatch(/stack|SECRET|GEMINI_API_KEY/i);
    });
  });

  // ── E2 Boundaries ─────────────────────────────────────────────────────────
  describe("E2 Boundaries — PayPal Checkout Error & Validation Paths", () => {
    itFull("[F] E2.B1 Unconfigured PayPal returns 503 BILLING_NOT_CONFIGURED (never fakes approval)", async () => {
      const guestId = uniqueGuestId("e2-unconf");
      const subRes = await apiFetch(getApiUrl(), "/api/billing/paypal/create-subscription", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "monthly",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(subRes.status).toBe(503);
      expect(subRes.json?.code).toBe("BILLING_NOT_CONFIGURED");
      expect(subRes.json?.approvalUrl).toBeUndefined();

      const ordRes = await apiFetch(getApiUrl(), "/api/billing/paypal/create-order", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "annual",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(ordRes.status).toBe(503);
      expect(ordRes.json?.code).toBe("BILLING_NOT_CONFIGURED");
    });

    itFull("[F] E2.B2 Invalid billingCycle ('weekly', empty) is rejected with 400", async () => {
      const guestId = uniqueGuestId("e2-cycle");
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "weekly",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(res.status).toBe(400);

      const ordRes = await apiFetch(billingApi!.url, "/api/billing/paypal/create-order", {
        method: "POST",
        guestId,
        body: { billingCycle: "" },
      });
      expect(ordRes.status).toBe(400);
    });

    itFull("[F] E2.B3 Confirming unapproved PayPal subscription or order is rejected (400/402) and stays Free", async () => {
      const guestId = uniqueGuestId("e2-unapproved");
      const subRes = await apiFetch(billingApi!.url, "/api/billing/paypal/create-subscription", {
        method: "POST",
        guestId,
        body: {
          billingCycle: "monthly",
          returnUrl: `${getWebUrl()}/billing?status=success`,
          cancelUrl: `${getWebUrl()}/billing?status=cancel`,
        },
      });
      expect(subRes.status).toBe(200);
      // Do NOT call mockPayPal.approveSubscription -> remains APPROVAL_PENDING
      const confirmRes = await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
        method: "POST",
        guestId,
        body: { subscriptionId: subRes.json.subscriptionId },
      });
      expect([400, 402, 409, 422]).toContain(confirmRes.status);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
      expect(ent.json?.tier).toBe("free");
    });

    itFull("[F] E2.B4 Cancelling without an active subscription returns 400/404 cleanly", async () => {
      const guestId = uniqueGuestId("e2-nocancel");
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/cancel", {
        method: "POST",
        guestId,
        body: {},
      });
      expect([400, 404]).toContain(res.status);
    });

    itFull("[F] E2.B5 Confirming nonexistent subscriptionId or empty body fails cleanly without upgrading tier", async () => {
      const guestId = uniqueGuestId("e2-missing");
      const res1 = await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
        method: "POST",
        guestId,
        body: {},
      });
      expect(res1.status).toBe(400);

      const res2 = await apiFetch(billingApi!.url, "/api/billing/paypal/confirm", {
        method: "POST",
        guestId,
        body: { subscriptionId: "I-DOES-NOT-EXIST-999" },
      });
      expect([400, 402, 404, 502]).toContain(res2.status);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
      expect(ent.json?.tier).toBe("free");
    });
  });

  // ── E3 Boundaries ─────────────────────────────────────────────────────────
  describe("E3 Boundaries — PayPal Webhook Signature & Payload Guards", () => {
    itFull("[F] E3.B1 Missing PayPal transmission headers rejected with 401", async () => {
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        body: {
          id: "EVT-NO-HDR",
          event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
          resource: { id: "I-FAKE", custom_id: `guest:${uniqueGuestId("nohdr")}` },
        },
      });
      expect(res.status).toBe(401);
    });

    itFull("[F] E3.B2 Invalid PayPal webhook signature rejected with 401", async () => {
      const guestId = uniqueGuestId("e3-badsig");
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: {
          "paypal-transmission-id": `tx-bad-${guestId}`,
          "paypal-transmission-time": new Date().toISOString(),
          "paypal-cert-url": "https://api.sandbox.paypal.com/cert",
          "paypal-auth-algo": "SHA256withRSA",
          "paypal-transmission-sig": "forged-invalid-signature",
        },
        body: {
          id: `EVT-BADSIG-${guestId}`,
          event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
          resource: { id: "I-BADSIG", custom_id: `guest:${guestId}` },
        },
      });
      expect(res.status).toBe(401);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
      expect(ent.json?.tier).toBe("free");
    });

    itFull("[F] E3.B3 Tampered raw JSON body after signing rejected with 401", async () => {
      const victimId = uniqueGuestId("e3-victim");
      const attackerId = uniqueGuestId("e3-attacker");
      const signed = mockPayPal!.signWebhook({
        id: `EVT-TAMPER-${victimId}`,
        event_type: "BILLING.SUBSCRIPTION.ACTIVATED",
        resource: { id: `I-TAMPER-${victimId}`, custom_id: `guest:${victimId}`, status: "ACTIVE" },
      });
      // Tamper custom_id while reusing valid headers/signature
      const tamperedBody = signed.rawBody.replace(victimId, attackerId);

      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: signed.headers,
        rawBody: tamperedBody,
      });
      expect(res.status).toBe(401);

      const entAttacker = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        guestId: attackerId,
      });
      expect(entAttacker.json?.tier).toBe("free");
    });

    itFull("[F] E3.B4 Malformed non-JSON webhook payload rejected with 400/401 (never 500)", async () => {
      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "paypal-transmission-id": "tx-malformed",
          "paypal-transmission-time": new Date().toISOString(),
          "paypal-cert-url": "https://api.sandbox.paypal.com/cert",
          "paypal-auth-algo": "SHA256withRSA",
          "paypal-transmission-sig": "valid-sig-for-bad-json",
        },
        rawBody: "{not-valid-json",
      });
      expect([400, 401]).toContain(res.status);
    });

    itFull("[F] E3.B5 Valid signed unknown webhook event_type is a safe 200 no-op", async () => {
      const guestId = uniqueGuestId("e3-unknown");
      const signed = mockPayPal!.signWebhook({
        id: `EVT-UNK-${guestId}`,
        event_type: "CUSTOMER.DISPUTE.CREATED",
        resource: { custom_id: `guest:${guestId}` },
      });

      const res = await apiFetch(billingApi!.url, "/api/billing/paypal/webhook", {
        method: "POST",
        headers: signed.headers,
        rawBody: signed.rawBody,
      });
      expect(res.status).toBe(200);

      const ent = await apiFetch(billingApi!.url, "/api/billing/entitlements", { guestId });
      expect(ent.json?.tier).toBe("free");
    });
  });

  // ── E4 Boundaries ─────────────────────────────────────────────────────────
  describe("E4 Boundaries — Quota Exhaustion (402 UPGRADE_REQUIRED)", () => {
    itFull("[F] E4.B1 Free user 3rd /api/simplify call (N+1) returns 402 UPGRADE_REQUIRED", async () => {
      const guestId = uniqueGuestId("e4-b-simp");
      for (let i = 0; i < 2; i++) {
        expect(
          (
            await apiFetch(billingApi!.url, "/api/simplify", {
              method: "POST",
              guestId,
              body: { segmentText: VALID_READING_PASSAGE },
            })
          ).status,
        ).toBe(200);
      }

      const blocked = await apiFetch(billingApi!.url, "/api/simplify", {
        method: "POST",
        guestId,
        body: { segmentText: VALID_READING_PASSAGE },
      });
      expect(blocked.status).toBe(402);
      expect(blocked.json?.code).toBe("UPGRADE_REQUIRED");
      expect(blocked.json?.feature).toBe("dailySimplifications");
      expect(blocked.json?.limit).toBe(2);
      expect(blocked.json?.used).toBe(2);
    });

    itFull("[F] E4.B2 Free user 6th /api/coach/chat call (N+1) returns 402 UPGRADE_REQUIRED", async () => {
      const guestId = uniqueGuestId("e4-b-coach");
      for (let i = 0; i < 5; i++) {
        expect(
          (
            await apiFetch(billingApi!.url, "/api/coach/chat", {
              method: "POST",
              guestId,
              body: { message: `Question ${i + 1}` },
            })
          ).status,
        ).toBe(200);
      }

      const blocked = await apiFetch(billingApi!.url, "/api/coach/chat", {
        method: "POST",
        guestId,
        body: { message: "Question 6" },
      });
      expect(blocked.status).toBe(402);
      expect(blocked.json?.code).toBe("UPGRADE_REQUIRED");
      expect(blocked.json?.feature).toBe("dailyCoachMessages");
      expect(blocked.json?.limit).toBe(5);
    });

    itFull("[F] E4.B3 Free user 4th /api/extract-text call (N+1) returns 402 UPGRADE_REQUIRED", async () => {
      const guestId = uniqueGuestId("e4-b-ext");
      for (let i = 0; i < 3; i++) {
        const form = new FormData();
        form.append(
          "file",
          new Blob([VALID_READING_PASSAGE], { type: "text/plain" }),
          `doc-${i}.txt`,
        );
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

      const form4 = new FormData();
      form4.append(
        "file",
        new Blob([VALID_READING_PASSAGE], { type: "text/plain" }),
        "doc-4.txt",
      );
      const blocked = await apiFetch(billingApi!.url, "/api/extract-text", {
        method: "POST",
        guestId,
        body: form4,
      });
      expect(blocked.status).toBe(402);
      expect(blocked.json?.code).toBe("UPGRADE_REQUIRED");
      expect(blocked.json?.feature).toBe("dailyExtracts");
      expect(blocked.json?.limit).toBe(3);
    });

    itFull("[F] E4.B4 Free user blocked from Pro-only /api/coach/flashcards with 402 UPGRADE_REQUIRED", async () => {
      const guestId = uniqueGuestId("e4-b-flash");
      const res = await apiFetch(billingApi!.url, `/api/coach/flashcards/guest:${guestId}`, {
        method: "GET",
        guestId,
      });
      expect(res.status).toBe(402);
      expect(res.json?.code).toBe("UPGRADE_REQUIRED");
    });

    itFull("[F] E4.B5 Malicious X-ReadWell-Guest-Id characters are sanitized without privilege escalation", async () => {
      const res = await apiFetch(billingApi!.url, "/api/billing/entitlements", {
        headers: { "X-ReadWell-Guest-Id": "../admin; DROP TABLE users;--" },
      });
      expect(res.status).toBe(200);
      expect(res.json?.tier).toBe("free");
      expect(String(res.json?.userId || "")).not.toContain("..");
      expect(String(res.json?.userId || "")).not.toContain(";");
    });
  });

  // ── E5 Boundaries ─────────────────────────────────────────────────────────
  describe("E5 Boundaries — SSRF Guards & Extraction Rejections", () => {
    itFull("[F] E5.B1 /api/extract-url rejects non-HTTP(S) schemes (file, ftp, javascript) with 400", async () => {
      const guestId = uniqueGuestId("e5-scheme");
      for (const badUrl of [
        "file:///etc/passwd",
        "ftp://example.com/book.txt",
        "javascript:alert(1)",
      ]) {
        const res = await apiFetch(billingApi!.url, "/api/extract-url", {
          method: "POST",
          guestId,
          body: { url: badUrl },
        });
        expect([400, 403], `Expected 400/403 for ${badUrl}`).toContain(res.status);
      }
    });

    itFull("[F] E5.B2 /api/extract-url SSRF guard rejects loopback targets (127.0.0.1, localhost, [::1])", async () => {
      const guestId = uniqueGuestId("e5-loop");
      for (const target of [
        `${billingApi!.url}/api/healthz`,
        "http://localhost:3000/api/healthz",
        "http://[::1]:3000/",
      ]) {
        const res = await apiFetch(billingApi!.url, "/api/extract-url", {
          method: "POST",
          guestId,
          body: { url: target },
        });
        expect([400, 403], `Expected SSRF block for ${target}`).toContain(res.status);
      }
    });

    itFull("[F] E5.B3 /api/extract-url SSRF guard rejects cloud metadata IP 169.254.169.254", async () => {
      const res = await apiFetch(billingApi!.url, "/api/extract-url", {
        method: "POST",
        guestId: uniqueGuestId("e5-meta"),
        body: { url: "http://169.254.169.254/latest/meta-data/" },
      });
      expect([400, 403]).toContain(res.status);
    });

    itFull("[F] E5.B4 /api/extract-url SSRF guard rejects RFC1918 private IPs (10.x, 192.168.x, 172.16.x)", async () => {
      const guestId = uniqueGuestId("e5-rfc1918");
      for (const ip of [
        "http://10.0.0.1/secret",
        "http://192.168.1.1/admin",
        "http://172.16.0.1/internal",
      ]) {
        const res = await apiFetch(billingApi!.url, "/api/extract-url", {
          method: "POST",
          guestId,
          body: { url: ip },
        });
        expect([400, 403], `Expected SSRF block for ${ip}`).toContain(res.status);
      }
    });

    itFull("[F] E5.B5 /api/extract-url rejects empty/malformed URLs & /api/extract-text rejects empty/short files", async () => {
      const guestId = uniqueGuestId("e5-empty");
      for (const bad of ["", "   ", "not-a-url"]) {
        const res = await apiFetch(billingApi!.url, "/api/extract-url", {
          method: "POST",
          guestId,
          body: { url: bad },
        });
        expect(res.status).toBe(400);
      }

      const noFile = await apiFetch(billingApi!.url, "/api/extract-text", {
        method: "POST",
        guestId,
        body: new FormData(),
      });
      expect(noFile.status).toBe(400);

      const tinyForm = new FormData();
      tinyForm.append("file", new Blob(["too short"], { type: "text/plain" }), "tiny.txt");
      const tinyRes = await apiFetch(billingApi!.url, "/api/extract-text", {
        method: "POST",
        guestId,
        body: tinyForm,
      });
      expect(tinyRes.status).toBe(422);
    });
  });

  // ── E6 Boundaries ─────────────────────────────────────────────────────────
  describe("E6 Boundaries — Web Auth Guards, Corrupt Storage & Edge Routes", () => {
    it("[B] E6.B1 Unauthenticated access to /(tabs) redirects cleanly to /login", async () => {
      const audit = await auditPage({
        url: `${getWebUrl()}/(tabs)`,
        viewport: DESKTOP_VIEWPORT,
        waitForText: "Continue as Guest Reader",
      });
      assertCleanPageAudit(audit);
      expect(audit.finalUrl).toContain("/login");
    });

    itFull("[F] E6.B2 Empty email/password submit on /login shows web-compatible validation without uncaught crash", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.goto(`${getWebUrl()}/login`);
        await session.clickByText("Sign in with Email & Password");
        await session.waitForSelector('input[placeholder="Email address"]');
        await session.clickByText("Log In", { exact: true });
        await session.waitFor(
          `(document.body?.innerText || '').match(/email|password|missing|required|enter/i) !== null`,
          8_000,
          "validation message for empty email/password",
        );
        expect(session.exceptions).toEqual([]);
      } finally {
        await session.close();
      }
    });

    it("[B] E6.B3 Corrupted/truncated localStorage JSON recovers gracefully without app crash", async () => {
      const truncatedBooks =
        '[{"id":"recovered-book-1","title":"Recovered Passage","author":"E2E","content":"Deep reading helps comprehension.","segments":[{"index":0,"paragraphs":["Deep reading helps comprehension across pages."]}],"status":"in_progress","createdAt":"2026-11-28T00:00:00.000Z","wordCount":50,"currentSegmentIndex":0,"coverColor":"#CF6D4D","sourceType":"text"},{"id":"corrupt-tail"';

      const audit = await auditPage({
        url: `${getWebUrl()}/(tabs)`,
        viewport: DESKTOP_VIEWPORT,
        beforeNavigate: async (s) => {
          await s.addInitScript(
            buildGuestSeedInitScript({
              rawProfile: "{broken-json-tail",
              rawBooks: truncatedBooks,
              extraKeys: {
                "@readwell/sessions::guest_user": "{not-an-array",
                "@readwell/daily::guest_user": "null-broken",
              },
            }),
          );
        },
      });
      expect(audit.exceptions).toEqual([]);
      expect(audit.overflow).toBe(false);
      expect(audit.bodyText.trim().length).toBeGreaterThan(20);
    });

    it("[B] E6.B4 Unknown route /nonexistent-e2e-route renders +not-found cleanly", async () => {
      const audit = await auditPage({
        url: `${getWebUrl()}/nonexistent-e2e-route`,
        viewport: DESKTOP_VIEWPORT,
        beforeNavigate: async (s) => {
          await s.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
        },
        waitForText: "This screen doesn't exist.",
      });
      assertCleanPageAudit(audit);
      expect(audit.bodyText).toContain("Go to home screen!");
    });

    itFull("[F] E6.B5 /billing?status=cancel renders friendly cancellation state cleanly", async () => {
      const audit = await auditPage({
        url: `${getWebUrl()}/billing?status=cancel`,
        viewport: MOBILE_VIEWPORT,
        beforeNavigate: async (s) => {
          await s.addInitScript(buildGuestSeedInitScript({ onboardingComplete: true }));
        },
      });
      assertCleanPageAudit(audit);
      expect(audit.bodyText).toMatch(/cancel|free|pro/i);
    });
  });

  // ── E7 Boundaries ─────────────────────────────────────────────────────────
  describe("E7 Boundaries — Landing Page Responsive, Links & Visibility", () => {
    itFull("[F] E7.B1 Zero dead href='#' placeholders on actionable nav, hero, pricing, or footer CTAs", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.goto(getLandingUrl());
        const deadLinks = await session.evaluate<string[]>(`(() => {
          const anchors = [...document.querySelectorAll('a')];
          return anchors
            .filter((a) => {
              const href = (a.getAttribute('href') || '').trim();
              const id = a.id || '';
              // Logo anchor #top or empty logo link allowed only if non-CTA; all CTAs & footer links must not be '#'
              if (id === 'nav-logo') return false;
              return href === '#' || href === '';
            })
            .map((a) => (a.id ? '#' + a.id : '') + ':' + (a.textContent || '').trim());
        })()`);
        expect(deadLinks).toEqual([]);
      } finally {
        await session.close();
      }
    });

    it("[B] E7.B2 Mobile nav drawer opens and closes cleanly without trapping body overflow", async () => {
      const session = await CdpPageSession.launch(MOBILE_VIEWPORT);
      try {
        await session.goto(getLandingUrl());
        await session.waitForSelector("#nav-mobile-toggle");
        await session.clickSelector("#nav-mobile-toggle");

        const opened = await session.evaluate<boolean>(
          `document.getElementById('mobile-nav-overlay')?.classList.contains('active') || false`,
        );
        expect(opened).toBe(true);

        await session.clickSelector("#nav-mobile-toggle");
        const closedOverflow = await session.evaluate<string>(
          `document.body.style.overflow || ''`,
        );
        expect(closedOverflow).toBe("");
        expect(session.exceptions).toEqual([]);
      } finally {
        await session.close();
      }
    });

    itFull("[F] E7.B3 Zero horizontal overflow on desktop (1440), tablet (768), and mobile (375)", async () => {
      for (const vp of [DESKTOP_VIEWPORT, TABLET_VIEWPORT, MOBILE_VIEWPORT]) {
        const audit = await auditPage({
          url: getLandingUrl(),
          viewport: vp,
          waitForSelector: "#pricing",
        });
        assertCleanPageAudit(audit);
      }
    });

    itFull("[F] E7.B4 All feature cards and .step-visual elements become visible on mobile scroll", async () => {
      const session = await CdpPageSession.launch(MOBILE_VIEWPORT);
      try {
        await session.goto(getLandingUrl());
        await session.scrollFullPage();
        const hiddenInfo = await session.evaluate<{
          hiddenCards: number;
          hiddenStepVisuals: number;
        }>(`(() => {
          const cards = [...document.querySelectorAll('.feature-card')];
          const hiddenCards = cards.filter((c) => {
            const st = getComputedStyle(c);
            const r = c.getBoundingClientRect();
            return parseFloat(st.opacity) < 0.9 || r.height === 0;
          }).length;
          const visuals = [...document.querySelectorAll('.step-visual')];
          const hiddenStepVisuals = visuals.filter((v) => {
            const st = getComputedStyle(v);
            const r = v.getBoundingClientRect();
            return st.display === 'none' || parseFloat(st.opacity) < 0.9 || r.height === 0;
          }).length;
          return { hiddenCards, hiddenStepVisuals };
        })()`);
        expect(hiddenInfo.hiddenCards).toBe(0);
        expect(hiddenInfo.hiddenStepVisuals).toBe(0);
      } finally {
        await session.close();
      }
    });

    itFull("[F] E7.B5 Switching Monthly -> Annual -> Monthly updates price and deep-link cycle deterministically", async () => {
      const session = await CdpPageSession.launch(DESKTOP_VIEWPORT);
      try {
        await session.goto(getLandingUrl());
        await session.waitForSelector("#btn-billing-annual");
        await session.clickSelector("#btn-billing-annual");
        const annualHref = await session.evaluate<string>(
          `document.getElementById('btn-pricing-pro')?.getAttribute('href') || ''`,
        );
        expect(annualHref).toContain("cycle=annual");

        await session.clickSelector("#btn-billing-monthly");
        const monthlyHref = await session.evaluate<string>(
          `document.getElementById('btn-pricing-pro')?.getAttribute('href') || ''`,
        );
        expect(monthlyHref).toContain("cycle=monthly");
      } finally {
        await session.close();
      }
    });
  });

  // ── E8 Boundaries ─────────────────────────────────────────────────────────
  describe("E8 Boundaries — Browser Extension Error & Security Bounds", () => {
    const extDistDir = path.join(REPO_ROOT, "artifacts", "browser-extension", "dist");

    it("[B] E8.B1 Extension popup survives empty/error chrome.storage without crashing", async () => {
      const extServer = await startStaticDirServer(extDistDir, { spaFallback: false });
      try {
        const audit = await auditPage({
          url: `${extServer.url}/index.html`,
          viewport: { width: 360, height: 600 },
          beforeNavigate: async (s) => {
            await s.addInitScript(`(() => {
              window.chrome = {
                storage: {
                  local: {
                    get: (_k, cb) => { if (cb) cb({}); return Promise.resolve({}); },
                    set: (_v, cb) => { if (cb) cb(); return Promise.resolve(); },
                  },
                },
                runtime: { id: "e2e-ext", sendMessage: () => Promise.resolve({}) },
              };
            })();`);
          },
          waitForText: "ReadWell",
        });
        assertCleanPageAudit(audit);
      } finally {
        await extServer.stop();
      }
    });

    it("[B] E8.B2 Extension manifest.json enforces MV3 and omits unsafe eval CSP", () => {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(extDistDir, "manifest.json"), "utf8"),
      );
      expect(manifest.manifest_version).toBe(3);
      const csp = JSON.stringify(manifest.content_security_policy || {});
      expect(csp).not.toContain("unsafe-eval");
    });

    itFull("[F] E8.B3 Extension content script guards short (<50 char) selections", () => {
      const contentSrc = fs.readFileSync(
        path.join(REPO_ROOT, "artifacts", "browser-extension", "src", "content.ts"),
        "utf8",
      );
      expect(contentSrc).toMatch(/length\s*(?:<|<=|>=|>)\s*(?:49|50)/);
    });

    itFull("[F] E8.B4 Extension handles 402 UPGRADE_REQUIRED inline without window.alert()", () => {
      const extSrcDir = path.join(REPO_ROOT, "artifacts", "browser-extension", "src");
      const files = fs
        .readdirSync(extSrcDir)
        .filter((f) => (f.endsWith(".ts") || f.endsWith(".tsx")) && !f.includes(".test."))
        .map((f) => fs.readFileSync(path.join(extSrcDir, f), "utf8"))
        .join("\n");
      expect(files).not.toMatch(/\balert\s*\(/);
      expect(files).toMatch(/402|UPGRADE_REQUIRED/);
    });

    itFull("[F] E8.B5 Extension popup handles offline/503 API cleanly with zero uncaught exceptions", async () => {
      const extServer = await startStaticDirServer(extDistDir, { spaFallback: false });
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
                      const val = { readwell_api_url: "http://127.0.0.1:1" };
                      if (cb) cb(val);
                      return Promise.resolve(val);
                    },
                    set: (_v, cb) => { if (cb) cb(); return Promise.resolve(); },
                  },
                },
                runtime: {
                  id: "e2e-ext",
                  sendMessage: () => Promise.resolve({ error: "API unavailable" }),
                },
                tabs: {
                  query: (_q, cb) => {
                    const tabs = [{ id: 1, url: "https://example.com", title: "Offline Check" }];
                    if (cb) cb(tabs);
                    return Promise.resolve(tabs);
                  },
                },
              };
            })();`);
          },
          waitForText: "ReadWell",
        });
        expect(audit.exceptions).toEqual([]);
        expect(audit.overflow).toBe(false);
      } finally {
        await extServer.stop();
      }
    });
  });
});
