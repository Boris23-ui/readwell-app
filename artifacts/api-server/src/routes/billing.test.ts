import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import app from '../app';
import {
  activateProSubscription,
  resetEntitlementsForTest,
  upsertSubscription,
} from '../lib/entitlements';
import { resetPayPalTokenCacheForTests } from '../lib/paypal';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Billing Routes (/api/billing/*)', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetEntitlementsForTest();
    resetPayPalTokenCacheForTests();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetEntitlementsForTest();
    resetPayPalTokenCacheForTests();
  });

  it('serves GET /api/billing/plans with canonical pricing and zero secrets', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'pub_client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'SECRET_DO_NOT_LEAK_CLIENT');
    vi.stubEnv('PAYPAL_WEBHOOK_ID', 'SECRET_DO_NOT_LEAK_WEBHOOK');
    vi.stubEnv('GEMINI_API_KEY', 'SECRET_DO_NOT_LEAK_GEMINI');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'SECRET_DO_NOT_LEAK_SUPABASE');
    vi.stubEnv('PAYPAL_ENV', 'sandbox');

    const res = await request(app).get('/api/billing/plans').expect(200);
    expect(res.body).toMatchObject({
      provider: 'paypal',
      environment: 'sandbox',
      paypalConfigured: true,
      currency: 'USD',
    });
    expect(res.body.plans).toHaveLength(2);
    expect(res.body.plans[0].id).toBe('free');
    expect(res.body.plans[1]).toMatchObject({
      id: 'pro',
      monthlyPrice: 4.99,
      annualPrice: 47.88,
      annualMonthlyEquivalent: 3.99,
      savingsPercent: 20,
    });

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('SECRET_DO_NOT_LEAK_CLIENT');
    expect(serialized).not.toContain('SECRET_DO_NOT_LEAK_WEBHOOK');
    expect(serialized).not.toContain('SECRET_DO_NOT_LEAK_GEMINI');
    expect(serialized).not.toContain('SECRET_DO_NOT_LEAK_SUPABASE');
  });

  it('returns 503 BILLING_NOT_CONFIGURED on checkout routes when PayPal is unconfigured', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', '');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', '');

    const res = await request(app)
      .post('/api/billing/paypal/create-subscription')
      .set('X-ReadWell-Guest-Id', 'buyer_1')
      .send({ billingCycle: 'monthly' })
      .expect(503);

    expect(res.body.code).toBe('BILLING_NOT_CONFIGURED');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('supports subscription mode when plan IDs are set and order fallback mode when plan IDs are unset', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'client_secret');
    vi.stubEnv('PAYPAL_PRO_MONTHLY_PLAN_ID', 'P-MONTH-PLAN');

    // Mode 1: Subscription
    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_1', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'I-SUB-100',
          status: 'APPROVAL_PENDING',
          links: [{ rel: 'approve', href: 'https://sandbox.paypal.com/approve/sub' }],
        }),
      );

    const subRes = await request(app)
      .post('/api/billing/paypal/create-subscription')
      .set('X-ReadWell-Guest-Id', 'buyer_sub')
      .send({ billingCycle: 'monthly' })
      .expect(200);

    expect(subRes.body).toEqual({
      mode: 'subscription',
      subscriptionId: 'I-SUB-100',
      approvalUrl: 'https://sandbox.paypal.com/approve/sub',
      status: 'APPROVAL_PENDING',
    });

    // Mode 2: Order fallback when annual plan ID is unset
    vi.stubEnv('PAYPAL_PRO_ANNUAL_PLAN_ID', '');
    mockFetch.mockResolvedValueOnce(
      makeJsonResponse({
        id: 'ORD-200',
        status: 'CREATED',
        links: [{ rel: 'payer-action', href: 'https://sandbox.paypal.com/approve/ord' }],
      }),
    );

    const ordRes = await request(app)
      .post('/api/billing/paypal/create-subscription')
      .set('X-ReadWell-Guest-Id', 'buyer_ord')
      .send({ billingCycle: 'annual' })
      .expect(200);

    expect(ordRes.body).toEqual({
      mode: 'order',
      orderId: 'ORD-200',
      approvalUrl: 'https://sandbox.paypal.com/approve/ord',
      status: 'CREATED',
    });
  });

  it('verifies ownership BEFORE capturing/activating on /confirm and blocks cross-user hijacking with 403', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'client_secret');

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_c', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORD-OTHER-USER',
          status: 'APPROVED',
          purchase_units: [
            {
              custom_id: 'guest:legitimate_owner',
              reference_id: 'readwell_pro_monthly',
            },
          ],
        }),
      );

    const hijackRes = await request(app)
      .post('/api/billing/paypal/confirm')
      .set('X-ReadWell-Guest-Id', 'attacker')
      .send({ orderId: 'ORD-OTHER-USER' })
      .expect(403);

    expect(hijackRes.body.code).toBe('FORBIDDEN');
    // Crucial: captureOrder must NOT have been called
    const captureCalls = mockFetch.mock.calls.filter(([url]) =>
      String(url).includes('/capture'),
    );
    expect(captureCalls).toHaveLength(0);
  });

  it('rejects unapproved orders with 402 and activates Pro on verified order capture & cancel', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'client_secret');

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_v', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORD-UNAPPROVED',
          status: 'CREATED',
          purchase_units: [{ custom_id: 'guest:alice' }],
        }),
      );

    const unapproved = await request(app)
      .post('/api/billing/paypal/confirm')
      .set('X-ReadWell-Guest-Id', 'alice')
      .send({ orderId: 'ORD-UNAPPROVED' })
      .expect(402);

    expect(unapproved.body.code).toBe('PAYMENT_NOT_VERIFIED');

    // Now confirm an APPROVED order -> captures -> activates Pro
    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORD-GOOD',
          status: 'APPROVED',
          purchase_units: [
            {
              custom_id: 'guest:alice',
              reference_id: 'readwell_pro_annual',
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORD-GOOD',
          status: 'COMPLETED',
          payer: { payer_id: 'PAYER_ALICE' },
          purchase_units: [
            {
              custom_id: 'guest:alice',
              reference_id: 'readwell_pro_annual',
              payments: { captures: [{ status: 'COMPLETED' }] },
            },
          ],
        }),
      );

    const confirmed = await request(app)
      .post('/api/billing/paypal/confirm')
      .set('X-ReadWell-Guest-Id', 'alice')
      .send({ orderId: 'ORD-GOOD' })
      .expect(200);

    expect(confirmed.body.tier).toBe('pro');
    expect(confirmed.body.status).toBe('active');
    expect(confirmed.body.billingCycle).toBe('annual');
    expect(confirmed.body.features.sm2Flashcards).toBe(true);

    // Cancel keeps Pro through paid period end with cancelAtPeriodEnd: true
    const cancelled = await request(app)
      .post('/api/billing/paypal/cancel')
      .set('X-ReadWell-Guest-Id', 'alice')
      .send({ reason: 'Testing' })
      .expect(200);

    expect(cancelled.body.tier).toBe('pro');
    expect(cancelled.body.status).toBe('cancelled');
    expect(cancelled.body.cancelAtPeriodEnd).toBe(true);
  });

  it('rejects missing/invalid webhook signatures with 401 and processes valid webhooks idempotently', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'client_secret');
    vi.stubEnv('PAYPAL_WEBHOOK_ID', 'WH-READWELL');
    vi.stubEnv('PAYPAL_PRO_MONTHLY_PLAN_ID', 'P-MONTH');

    // Missing headers -> 401
    await request(app)
      .post('/api/billing/paypal/webhook')
      .send({ id: 'EVT-1', event_type: 'BILLING.SUBSCRIPTION.ACTIVATED' })
      .expect(401);

    const webhookHeaders = {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/cert.pem',
      'paypal-transmission-id': 'tx-123',
      'paypal-transmission-sig': 'sig-123',
      'paypal-transmission-time': '2026-11-28T12:00:00Z',
    };

    // Invalid signature -> 401
    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_wh', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({ verification_status: 'FAILURE' }),
      );

    await request(app)
      .post('/api/billing/paypal/webhook')
      .set(webhookHeaders)
      .send({ id: 'EVT-1', event_type: 'BILLING.SUBSCRIPTION.ACTIVATED' })
      .expect(401);

    // Valid signature -> activates Pro
    const eventPayload = {
      id: 'EVT-ACTIVATE-1',
      event_type: 'BILLING.SUBSCRIPTION.ACTIVATED',
      resource_type: 'subscription',
      resource: {
        id: 'I-SUB-WH-1',
        plan_id: 'P-MONTH',
        custom_id: 'guest:webhook_user',
        billing_info: {
          next_billing_time: '2099-01-01T00:00:00Z',
        },
        subscriber: { payer_id: 'PAYER_WH' },
      },
    };

    mockFetch.mockResolvedValueOnce(
      makeJsonResponse({ verification_status: 'SUCCESS' }),
    );

    const firstDelivery = await request(app)
      .post('/api/billing/paypal/webhook')
      .set(webhookHeaders)
      .send(eventPayload)
      .expect(200);

    expect(firstDelivery.body).toEqual({
      received: true,
      eventId: 'EVT-ACTIVATE-1',
      status: 'processed',
    });

    const entAfterActivate = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'webhook_user')
      .expect(200);
    expect(entAfterActivate.body.tier).toBe('pro');

    // Duplicate delivery -> returns duplicate: true and does not re-process
    mockFetch.mockResolvedValueOnce(
      makeJsonResponse({ verification_status: 'SUCCESS' }),
    );

    const duplicateDelivery = await request(app)
      .post('/api/billing/paypal/webhook')
      .set(webhookHeaders)
      .send(eventPayload)
      .expect(200);

    expect(duplicateDelivery.body).toEqual({
      received: true,
      duplicate: true,
      eventId: 'EVT-ACTIVATE-1',
    });

    // Suspended event -> downgrades user back to free
    mockFetch.mockResolvedValueOnce(
      makeJsonResponse({ verification_status: 'SUCCESS' }),
    );

    await request(app)
      .post('/api/billing/paypal/webhook')
      .set(webhookHeaders)
      .send({
        id: 'EVT-SUSPEND-1',
        event_type: 'BILLING.SUBSCRIPTION.SUSPENDED',
        resource_type: 'subscription',
        resource: { id: 'I-SUB-WH-1' },
      })
      .expect(200);

    const entAfterSuspend = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'webhook_user')
      .expect(200);
    expect(entAfterSuspend.body.tier).toBe('free');
    expect(entAfterSuspend.body.status).toBe('suspended');
  });

  it('enforces 5/month Free limit on POST /api/billing/usage/extension-save', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/billing/usage/extension-save')
        .set('X-ReadWell-Guest-Id', 'ext_saver')
        .expect(200);
      expect(res.body.allowed).toBe(true);
      expect(res.body.used).toBe(i + 1);
    }

    const blocked = await request(app)
      .post('/api/billing/usage/extension-save')
      .set('X-ReadWell-Guest-Id', 'ext_saver')
      .expect(402);

    expect(blocked.body).toEqual({
      code: 'UPGRADE_REQUIRED',
      feature: 'extensionMonthlySaves',
      tier: 'free',
      limit: 5,
      used: 5,
      message: expect.any(String),
    });
  });

  it('blocks PayPal orderId replay after expiry/cancellation with 409 ORDER_ALREADY_REDEEMED', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'client_secret');

    await upsertSubscription('guest:replay_user', {
      tier: 'free',
      status: 'expired',
      billingCycle: 'monthly',
      paypalOrderId: 'ORD-OLD-1',
      currentPeriodEnd: '2026-01-01T00:00:00Z',
    });

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_replay', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORD-OLD-1',
          status: 'COMPLETED',
          purchase_units: [
            {
              custom_id: 'guest:replay_user',
              reference_id: 'readwell_pro_monthly',
              payments: { captures: [{ status: 'COMPLETED' }] },
            },
          ],
        }),
      );

    const replayRes = await request(app)
      .post('/api/billing/paypal/confirm')
      .set('X-ReadWell-Guest-Id', 'replay_user')
      .send({ orderId: 'ORD-OLD-1' })
      .expect(409);

    expect(replayRes.body.code).toBe('ORDER_ALREADY_REDEEMED');

    const entRes = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'replay_user')
      .expect(200);
    expect(entRes.body.tier).toBe('free');
  });

  it('renews an expired subscription on PAYMENT.SALE.COMPLETED with a new future currentPeriodEnd', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'client_secret');
    vi.stubEnv('PAYPAL_WEBHOOK_ID', 'WH-READWELL');
    vi.stubEnv('PAYPAL_PRO_MONTHLY_PLAN_ID', 'P-MONTH');

    const pastIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    await activateProSubscription({
      userId: 'guest:renew_user',
      billingCycle: 'monthly',
      subscriptionId: 'I-SUB-RENEW-1',
      planId: 'P-MONTH',
      currentPeriodEnd: pastIso,
    });

    // Confirm expired state before webhook
    const before = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'renew_user')
      .expect(200);
    expect(before.body.tier).toBe('free');

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_renew', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({ verification_status: 'SUCCESS' }),
      );

    await request(app)
      .post('/api/billing/paypal/webhook')
      .set({
        'paypal-auth-algo': 'SHA256withRSA',
        'paypal-cert-url': 'https://api.sandbox.paypal.com/cert.pem',
        'paypal-transmission-id': 'tx-renew-1',
        'paypal-transmission-sig': 'sig-renew-1',
        'paypal-transmission-time': '2026-11-28T12:00:00Z',
      })
      .send({
        id: 'EVT-SALE-RENEW-1',
        event_type: 'PAYMENT.SALE.COMPLETED',
        resource_type: 'sale',
        resource: {
          id: 'SALE-1',
          billing_agreement_id: 'I-SUB-RENEW-1',
        },
      })
      .expect(200);

    const after = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'renew_user')
      .expect(200);
    expect(after.body.tier).toBe('pro');
    expect(after.body.status).toBe('active');
    expect(Date.parse(after.body.currentPeriodEnd)).toBeGreaterThan(Date.now());
  });

  it('handles double-cancel during grace period idempotently without re-calling PayPal cancel API', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'client_secret');

    await activateProSubscription({
      userId: 'guest:dbl_cancel_user',
      billingCycle: 'monthly',
      subscriptionId: 'I-SUB-DBL-1',
      currentPeriodEnd: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString(),
    });

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_cancel', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const firstCancel = await request(app)
      .post('/api/billing/paypal/cancel')
      .set('X-ReadWell-Guest-Id', 'dbl_cancel_user')
      .send({ reason: 'First cancel' })
      .expect(200);

    expect(firstCancel.body.tier).toBe('pro');
    expect(firstCancel.body.status).toBe('cancelled');
    expect(firstCancel.body.cancelAtPeriodEnd).toBe(true);

    const cancelCallsBefore = mockFetch.mock.calls.filter(([url]) =>
      String(url).includes('/cancel'),
    ).length;
    expect(cancelCallsBefore).toBe(1);

    const secondCancel = await request(app)
      .post('/api/billing/paypal/cancel')
      .set('X-ReadWell-Guest-Id', 'dbl_cancel_user')
      .send({ reason: 'Second cancel' })
      .expect(200);

    expect(secondCancel.body.tier).toBe('pro');
    expect(secondCancel.body.status).toBe('cancelled');
    expect(secondCancel.body.cancelAtPeriodEnd).toBe(true);

    const cancelCallsAfter = mockFetch.mock.calls.filter(([url]) =>
      String(url).includes('/cancel'),
    ).length;
    expect(cancelCallsAfter).toBe(1);
  });

  describe('GET /api/billing/mobile-return', () => {
    it('redirects valid readwell://billing URLs forwarding allowed checkout params', async () => {
      const res = await request(app)
        .get('/api/billing/mobile-return')
        .query({
          appRedirect: 'readwell://billing',
          status: 'success',
          token: 'EC-12345',
          PayerID: 'PAYER99',
          cycle: 'annual',
          plan: 'pro',
          subscription_id: 'I-SUB-77',
        })
        .expect(302);

      const location = res.headers.location;
      expect(location).toBeDefined();
      const target = new URL(location);
      expect(target.protocol).toBe('readwell:');
      expect(target.host).toBe('billing');
      expect(target.searchParams.get('status')).toBe('success');
      expect(target.searchParams.get('token')).toBe('EC-12345');
      expect(target.searchParams.get('PayerID')).toBe('PAYER99');
      expect(target.searchParams.get('cycle')).toBe('annual');
      expect(target.searchParams.get('plan')).toBe('pro');
      expect(target.searchParams.get('subscription_id')).toBe('I-SUB-77');
    });

    it('preserves pre-existing query params on exp:// redirects and ignores non-allowlisted params', async () => {
      const res = await request(app)
        .get('/api/billing/mobile-return')
        .query({
          appRedirect: 'exp://127.0.0.1:8081/--/billing?source=mobile&existing=1',
          tokenPack: 'family_40',
          cancel: '1',
          status: 'cancelled',
          evil: 'drop_me',
          access_token: 'never_forward',
          redirect: 'https://evil.example',
        })
        .expect(302);

      const target = new URL(res.headers.location);
      expect(target.protocol).toBe('exp:');
      expect(target.host).toBe('127.0.0.1:8081');
      expect(target.pathname).toBe('/--/billing');
      expect(target.searchParams.get('source')).toBe('mobile');
      expect(target.searchParams.get('existing')).toBe('1');
      expect(target.searchParams.get('tokenPack')).toBe('family_40');
      expect(target.searchParams.get('cancel')).toBe('1');
      expect(target.searchParams.get('status')).toBe('cancelled');
      expect(target.searchParams.has('evil')).toBe(false);
      expect(target.searchParams.has('access_token')).toBe(false);
      expect(target.searchParams.has('redirect')).toBe(false);
    });

    it('rejects invalid, non-app-scheme, protocol-relative, and missing appRedirect with 400', async () => {
      const invalidRedirects = [
        'https://evil.example',
        'http://localhost:8081',
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        '//evil.example',
        'readwell://billing\r\nX-Injected: 1',
      ];

      for (const bad of invalidRedirects) {
        const res = await request(app)
          .get('/api/billing/mobile-return')
          .query({ appRedirect: bad, status: 'success' })
          .expect(400);
        expect(res.body).toEqual({
          code: 'INVALID_APP_REDIRECT',
          error: 'appRedirect must use an allowed app scheme (readwell://, exp://, or exps://).',
        });
      }

      const missing = await request(app)
        .get('/api/billing/mobile-return')
        .query({ status: 'success' })
        .expect(400);
      expect(missing.body).toEqual({
        code: 'INVALID_APP_REDIRECT',
        error: 'appRedirect must use an allowed app scheme (readwell://, exp://, or exps://).',
      });
    });
  });
});
