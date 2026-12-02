import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  PayPalError,
  cancelSubscription,
  captureOrder,
  createOrder,
  createSubscription,
  getOrder,
  getPayPalBaseUrl,
  getPayPalConfigStatus,
  getPayPalEnvironment,
  getSubscription,
  isPayPalConfigured,
  isPayPalWebhookConfigured,
  resetPayPalTokenCacheForTests,
  verifyWebhookSignature,
} from './paypal';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('PayPal Business Client', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetPayPalTokenCacheForTests();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetPayPalTokenCacheForTests();
  });

  it('reports unconfigured state and throws 503 BILLING_NOT_CONFIGURED when env vars are missing', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', '');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', '');
    vi.stubEnv('PAYPAL_WEBHOOK_ID', '');

    expect(isPayPalConfigured()).toBe(false);
    expect(isPayPalWebhookConfigured()).toBe(false);
    expect(getPayPalConfigStatus()).toEqual({
      configured: false,
      environment: 'sandbox',
      webhookConfigured: false,
      subscriptionPlansConfigured: { monthly: false, annual: false },
    });

    await expect(
      createOrder({
        billingCycle: 'monthly',
        userId: 'guest:test',
        returnUrl: 'http://localhost:8081/billing?status=success',
        cancelUrl: 'http://localhost:8081/billing?status=cancelled',
      }),
    ).rejects.toMatchObject({
      code: 'BILLING_NOT_CONFIGURED',
      status: 503,
    });

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('switches between sandbox and live base URLs dynamically', () => {
    vi.stubEnv('PAYPAL_ENV', 'sandbox');
    expect(getPayPalEnvironment()).toBe('sandbox');
    expect(getPayPalBaseUrl()).toBe('https://api-m.sandbox.paypal.com');

    vi.stubEnv('PAYPAL_ENV', 'live');
    expect(getPayPalEnvironment()).toBe('live');
    expect(getPayPalBaseUrl()).toBe('https://api-m.paypal.com');
  });

  it('caches OAuth2 access tokens and deduplicates concurrent token requests', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_123');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'secret_456');
    vi.stubEnv('PAYPAL_ENV', 'sandbox');

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_abc', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORDER-1',
          status: 'CREATED',
          links: [{ rel: 'payer-action', href: 'https://paypal.test/approve/1' }],
        }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORDER-2',
          status: 'CREATED',
          links: [{ rel: 'payer-action', href: 'https://paypal.test/approve/2' }],
        }),
      );

    const [o1, o2] = await Promise.all([
      createOrder({
        billingCycle: 'monthly',
        userId: 'user_1',
        returnUrl: 'https://app.test/ok',
        cancelUrl: 'https://app.test/cancel',
      }),
      createOrder({
        billingCycle: 'annual',
        userId: 'user_2',
        returnUrl: 'https://app.test/ok',
        cancelUrl: 'https://app.test/cancel',
      }),
    ]);

    expect(o1.orderId).toBe('ORDER-1');
    expect(o2.orderId).toBe('ORDER-2');

    const tokenCalls = mockFetch.mock.calls.filter(([url]) =>
      String(url).endsWith('/v1/oauth2/token'),
    );
    expect(tokenCalls).toHaveLength(1);
  });

  it('retries once with a fresh token if PayPal responds 401', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_123');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'secret_456');

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'stale_tok', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(makeJsonResponse({ error: 'invalid_token' }, 401))
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'fresh_tok', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'I-SUB1234',
          status: 'ACTIVE',
          plan_id: 'P-PLAN-M',
          custom_id: 'user_1',
          billing_info: { next_billing_time: '2026-12-28T00:00:00Z' },
          subscriber: { payer_id: 'PAYER1' },
        }),
      );

    const sub = await getSubscription('I-SUB1234');
    expect(sub.status).toBe('ACTIVE');
    expect(sub.customId).toBe('user_1');
    expect(sub.payerId).toBe('PAYER1');

    const tokenCalls = mockFetch.mock.calls.filter(([url]) =>
      String(url).endsWith('/v1/oauth2/token'),
    );
    expect(tokenCalls).toHaveLength(2);
  });

  it('rejects malformed PayPal IDs with 400 INVALID_PAYPAL_ID before making network calls', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_123');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'secret_456');

    await expect(getSubscription('../etc/passwd')).rejects.toMatchObject({
      code: 'INVALID_PAYPAL_ID',
      status: 400,
    });
    await expect(getOrder('bad id with spaces')).rejects.toBeInstanceOf(PayPalError);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('supports createSubscription, cancelSubscription, getOrder, and captureOrder', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_123');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'secret_456');
    vi.stubEnv('PAYPAL_PRO_MONTHLY_PLAN_ID', 'P-MONTHLY-1');

    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_1', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'I-SUB-999',
          status: 'APPROVAL_PENDING',
          links: [{ rel: 'approve', href: 'https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-1' }],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORD-888',
          status: 'APPROVED',
          purchase_units: [{ custom_id: 'u_abc', reference_id: 'readwell_pro_annual' }],
        }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({
          id: 'ORD-888',
          status: 'COMPLETED',
          payer: { payer_id: 'PAYER_888' },
          purchase_units: [
            {
              custom_id: 'u_abc',
              reference_id: 'readwell_pro_annual',
              payments: { captures: [{ status: 'COMPLETED' }] },
            },
          ],
        }),
      );

    const createdSub = await createSubscription({
      billingCycle: 'monthly',
      userId: 'u_abc',
      returnUrl: 'https://app.test/ok',
      cancelUrl: 'https://app.test/cancel',
    });
    expect(createdSub.subscriptionId).toBe('I-SUB-999');
    expect(createdSub.planId).toBe('P-MONTHLY-1');

    await cancelSubscription('I-SUB-999', 'Testing cancel');

    const order = await getOrder('ORD-888');
    expect(order.status).toBe('APPROVED');
    expect(order.customId).toBe('u_abc');

    const captured = await captureOrder('ORD-888');
    expect(captured.status).toBe('COMPLETED');
    expect(captured.captureStatus).toBe('COMPLETED');
    expect(captured.payerId).toBe('PAYER_888');
  });

  it('verifies webhook signatures via PayPal and fails closed when headers or webhook ID are missing', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'client_123');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'secret_456');
    vi.stubEnv('PAYPAL_WEBHOOK_ID', '');

    const missingHeaders = await verifyWebhookSignature({
      headers: {},
      webhookEvent: { id: 'WH-1' },
    });
    expect(missingHeaders).toEqual({ verified: false, reason: 'missing_headers' });

    const validHeaders = {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/cert.pem',
      'paypal-transmission-id': 'tx-1',
      'paypal-transmission-sig': 'sig-1',
      'paypal-transmission-time': '2026-11-28T00:00:00Z',
    };

    await expect(
      verifyWebhookSignature({ headers: validHeaders, webhookEvent: { id: 'WH-1' } }),
    ).rejects.toMatchObject({ code: 'BILLING_NOT_CONFIGURED', status: 503 });

    vi.stubEnv('PAYPAL_WEBHOOK_ID', 'WH-ID-99');
    mockFetch
      .mockResolvedValueOnce(
        makeJsonResponse({ access_token: 'tok_w', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse({ verification_status: 'SUCCESS' }),
      );

    const verified = await verifyWebhookSignature({
      headers: validHeaders,
      webhookEvent: { id: 'WH-1', event_type: 'BILLING.SUBSCRIPTION.ACTIVATED' },
    });
    expect(verified).toEqual({ verified: true, reason: 'SUCCESS' });
  });
});
