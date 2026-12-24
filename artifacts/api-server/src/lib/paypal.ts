import { logger } from './logger';

export type PayPalEnvironment = 'sandbox' | 'live';
export type PayPalBillingCycle = 'monthly' | 'annual';

export type PayPalErrorCode =
  | 'BILLING_NOT_CONFIGURED'
  | 'PAYPAL_AUTH_ERROR'
  | 'PAYPAL_API_ERROR'
  | 'PAYPAL_NETWORK_ERROR'
  | 'INVALID_PAYPAL_ID';

export class PayPalError extends Error {
  public readonly code: PayPalErrorCode;
  public readonly status: number;
  public readonly debugId?: string;

  constructor(
    message: string,
    code: PayPalErrorCode,
    status: number,
    debugId?: string,
  ) {
    super(message);
    this.name = 'PayPalError';
    this.code = code;
    this.status = status;
    this.debugId = debugId;
  }
}

const PAYPAL_ID_REGEX = /^[A-Za-z0-9_-]{4,64}$/;
const TOKEN_EXPIRY_BUFFER_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

const PLAN_AMOUNTS: Record<PayPalBillingCycle, string> = {
  monthly: '4.99',
  annual: '47.88',
};

interface CachedToken {
  accessToken: string;
  expiresAt: number;
  cacheKey: string;
}

let cachedToken: CachedToken | null = null;
let inFlightTokenPromise: Promise<string> | null = null;

export function resetPayPalTokenCacheForTests(): void {
  cachedToken = null;
  inFlightTokenPromise = null;
}

export function getPayPalEnvironment(): PayPalEnvironment {
  return process.env.PAYPAL_ENV?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
}

export function getPayPalBaseUrl(): string {
  const override = process.env.PAYPAL_API_BASE_URL?.trim();
  if (override) {
    return override.replace(/\/+$/, '');
  }
  return getPayPalEnvironment() === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';
}

function getClientCredentials(): { clientId: string; clientSecret: string } {
  return {
    clientId: process.env.PAYPAL_CLIENT_ID?.trim() || '',
    clientSecret: process.env.PAYPAL_CLIENT_SECRET?.trim() || '',
  };
}

export function isPayPalConfigured(): boolean {
  const { clientId, clientSecret } = getClientCredentials();
  return Boolean(clientId && clientSecret);
}

export function isPayPalWebhookConfigured(): boolean {
  return isPayPalConfigured() && Boolean(process.env.PAYPAL_WEBHOOK_ID?.trim());
}

export function getPayPalPlanId(cycle: PayPalBillingCycle): string | null {
  const raw =
    cycle === 'annual'
      ? process.env.PAYPAL_PRO_ANNUAL_PLAN_ID
      : process.env.PAYPAL_PRO_MONTHLY_PLAN_ID;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export function getPayPalConfigStatus() {
  return {
    configured: isPayPalConfigured(),
    environment: getPayPalEnvironment(),
    webhookConfigured: isPayPalWebhookConfigured(),
    subscriptionPlansConfigured: {
      monthly: Boolean(getPayPalPlanId('monthly')),
      annual: Boolean(getPayPalPlanId('annual')),
    },
  };
}

export function assertValidPayPalId(id: unknown, label = 'PayPal ID'): string {
  if (typeof id !== 'string' || !PAYPAL_ID_REGEX.test(id.trim())) {
    throw new PayPalError(`Invalid ${label} format.`, 'INVALID_PAYPAL_ID', 400);
  }
  return id.trim();
}

async function fetchAccessToken(): Promise<string> {
  const { clientId, clientSecret } = getClientCredentials();
  if (!clientId || !clientSecret) {
    throw new PayPalError(
      'PayPal billing is not configured on the server.',
      'BILLING_NOT_CONFIGURED',
      503,
    );
  }

  const env = getPayPalEnvironment();
  const baseUrl = getPayPalBaseUrl();
  const cacheKey = `${env}:${clientId}`;

  if (
    cachedToken &&
    cachedToken.cacheKey === cacheKey &&
    Date.now() < cachedToken.expiresAt - TOKEN_EXPIRY_BUFFER_MS
  ) {
    return cachedToken.accessToken;
  }

  if (inFlightTokenPromise) {
    return inFlightTokenPromise;
  }

  inFlightTokenPromise = (async () => {
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    let res: Response;
    try {
      res = await fetch(`${baseUrl}/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: 'grant_type=client_credentials',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      logger.warn({ err, env }, 'PayPal OAuth2 token request network error');
      throw new PayPalError(
        'Unable to reach PayPal authentication service.',
        'PAYPAL_NETWORK_ERROR',
        502,
      );
    }

    let data: any = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok || !data?.access_token) {
      logger.warn(
        {
          status: res.status,
          env,
          errorName: data?.error || data?.name,
        },
        'PayPal OAuth2 authentication failed',
      );
      throw new PayPalError(
        'Failed to authenticate with PayPal.',
        'PAYPAL_AUTH_ERROR',
        502,
        data?.debug_id,
      );
    }

    const expiresInSec = Number(data.expires_in) || 3600;
    cachedToken = {
      accessToken: String(data.access_token),
      expiresAt: Date.now() + expiresInSec * 1000,
      cacheKey,
    };

    return cachedToken.accessToken;
  })();

  try {
    return await inFlightTokenPromise;
  } finally {
    inFlightTokenPromise = null;
  }
}

async function paypalRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  retryOnAuthFailure = true,
): Promise<T> {
  if (!isPayPalConfigured()) {
    throw new PayPalError(
      'PayPal billing is not configured on the server.',
      'BILLING_NOT_CONFIGURED',
      503,
    );
  }

  const token = await fetchAccessToken();
  const baseUrl = getPayPalBaseUrl();

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn({ err, method, path }, 'PayPal API network error');
    throw new PayPalError(
      'Unable to communicate with PayPal.',
      'PAYPAL_NETWORK_ERROR',
      502,
    );
  }

  if (res.status === 401 && retryOnAuthFailure) {
    cachedToken = null;
    return paypalRequest<T>(method, path, body, false);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const debugId = typeof data?.debug_id === 'string' ? data.debug_id : undefined;
    const errorName = typeof data?.name === 'string' ? data.name : 'PAYPAL_ERROR';
    const message =
      typeof data?.message === 'string' && data.message.trim()
        ? data.message
        : `PayPal API returned status ${res.status}`;
    logger.warn(
      { method, path, status: res.status, errorName, debugId },
      'PayPal API request failed',
    );
    throw new PayPalError(message, 'PAYPAL_API_ERROR', 502, debugId);
  }

  return data as T;
}

export interface CreateSubscriptionInput {
  billingCycle: PayPalBillingCycle;
  userId: string;
  returnUrl: string;
  cancelUrl: string;
  subscriberEmail?: string;
}

export interface CreateSubscriptionResult {
  subscriptionId: string;
  status: string;
  approvalUrl: string;
  planId: string;
}

export async function createSubscription(
  input: CreateSubscriptionInput,
): Promise<CreateSubscriptionResult> {
  if (!isPayPalConfigured()) {
    throw new PayPalError(
      'PayPal billing is not configured on the server.',
      'BILLING_NOT_CONFIGURED',
      503,
    );
  }

  const planId = getPayPalPlanId(input.billingCycle);
  if (!planId) {
    throw new PayPalError(
      `PayPal subscription plan ID for ${input.billingCycle} is not configured.`,
      'BILLING_NOT_CONFIGURED',
      503,
    );
  }

  const payload: Record<string, unknown> = {
    plan_id: planId,
    custom_id: input.userId.slice(0, 127),
    application_context: {
      brand_name: 'ReadWell',
      locale: 'en-US',
      shipping_preference: 'NO_SHIPPING',
      user_action: 'SUBSCRIBE_NOW',
      return_url: input.returnUrl,
      cancel_url: input.cancelUrl,
    },
  };

  if (input.subscriberEmail) {
    payload.subscriber = { email_address: input.subscriberEmail };
  }

  const data = await paypalRequest<any>('POST', '/v1/billing/subscriptions', payload);
  const approvalUrl = Array.isArray(data?.links)
    ? data.links.find((l: any) => l?.rel === 'approve')?.href
    : undefined;

  if (!data?.id || typeof approvalUrl !== 'string') {
    throw new PayPalError(
      'PayPal subscription response missing approval link.',
      'PAYPAL_API_ERROR',
      502,
      data?.debug_id,
    );
  }

  return {
    subscriptionId: String(data.id),
    status: String(data.status || 'APPROVAL_PENDING'),
    approvalUrl,
    planId,
  };
}

export interface PayPalSubscriptionDetails {
  id: string;
  status: string;
  planId: string | null;
  customId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  payerId: string | null;
}

export async function getSubscription(
  subscriptionId: string,
): Promise<PayPalSubscriptionDetails> {
  const cleanId = assertValidPayPalId(subscriptionId, 'subscriptionId');
  const data = await paypalRequest<any>(
    'GET',
    `/v1/billing/subscriptions/${encodeURIComponent(cleanId)}`,
  );

  return {
    id: String(data?.id || cleanId),
    status: String(data?.status || 'UNKNOWN'),
    planId: typeof data?.plan_id === 'string' ? data.plan_id : null,
    customId: typeof data?.custom_id === 'string' ? data.custom_id : null,
    currentPeriodStart:
      typeof data?.start_time === 'string' ? data.start_time : null,
    currentPeriodEnd:
      typeof data?.billing_info?.next_billing_time === 'string'
        ? data.billing_info.next_billing_time
        : null,
    payerId:
      typeof data?.subscriber?.payer_id === 'string'
        ? data.subscriber.payer_id
        : null,
  };
}

export async function cancelSubscription(
  subscriptionId: string,
  reason = 'Cancelled by user in ReadWell',
): Promise<void> {
  const cleanId = assertValidPayPalId(subscriptionId, 'subscriptionId');
  await paypalRequest<void>(
    'POST',
    `/v1/billing/subscriptions/${encodeURIComponent(cleanId)}/cancel`,
    { reason: reason.slice(0, 128) },
  );
}

export interface CreateOrderInput {
  billingCycle: PayPalBillingCycle;
  userId: string;
  returnUrl: string;
  cancelUrl: string;
}

export interface CreateOrderResult {
  orderId: string;
  status: string;
  approvalUrl: string;
}

export interface CreateCustomOrderInput {
  userId: string;
  referenceId: string;
  description: string;
  amountUsd: number;
  returnUrl: string;
  cancelUrl: string;
}

export async function createCustomOrder(
  input: CreateCustomOrderInput,
): Promise<CreateOrderResult> {
  if (!isPayPalConfigured()) {
    throw new PayPalError(
      'PayPal billing is not configured on the server.',
      'BILLING_NOT_CONFIGURED',
      503,
    );
  }

  const amountValue = Number.isFinite(input.amountUsd) && input.amountUsd > 0
    ? input.amountUsd.toFixed(2)
    : '0.00';

  const payload = {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: input.referenceId.slice(0, 127),
        custom_id: input.userId.slice(0, 127),
        description: input.description.slice(0, 127),
        amount: {
          currency_code: 'USD',
          value: amountValue,
        },
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: 'ReadWell',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'PAY_NOW',
          return_url: input.returnUrl,
          cancel_url: input.cancelUrl,
        },
      },
    },
  };

  const data = await paypalRequest<any>('POST', '/v2/checkout/orders', payload);
  const approvalUrl = Array.isArray(data?.links)
    ? data.links.find(
        (l: any) => l?.rel === 'payer-action' || l?.rel === 'approve',
      )?.href
    : undefined;

  if (!data?.id || typeof approvalUrl !== 'string') {
    throw new PayPalError(
      'PayPal order response missing approval link.',
      'PAYPAL_API_ERROR',
      502,
      data?.debug_id,
    );
  }

  return {
    orderId: String(data.id),
    status: String(data.status || 'CREATED'),
    approvalUrl,
  };
}

export async function createOrder(
  input: CreateOrderInput,
): Promise<CreateOrderResult> {
  if (!isPayPalConfigured()) {
    throw new PayPalError(
      'PayPal billing is not configured on the server.',
      'BILLING_NOT_CONFIGURED',
      503,
    );
  }

  const amount = PLAN_AMOUNTS[input.billingCycle];
  const payload = {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: `readwell_pro_${input.billingCycle}`,
        custom_id: input.userId.slice(0, 127),
        description: `ReadWell Pro (${input.billingCycle})`,
        amount: {
          currency_code: 'USD',
          value: amount,
        },
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: 'ReadWell',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'PAY_NOW',
          return_url: input.returnUrl,
          cancel_url: input.cancelUrl,
        },
      },
    },
  };

  const data = await paypalRequest<any>('POST', '/v2/checkout/orders', payload);
  const approvalUrl = Array.isArray(data?.links)
    ? data.links.find(
        (l: any) => l?.rel === 'payer-action' || l?.rel === 'approve',
      )?.href
    : undefined;

  if (!data?.id || typeof approvalUrl !== 'string') {
    throw new PayPalError(
      'PayPal order response missing approval link.',
      'PAYPAL_API_ERROR',
      502,
      data?.debug_id,
    );
  }

  return {
    orderId: String(data.id),
    status: String(data.status || 'CREATED'),
    approvalUrl,
  };
}

export interface PayPalOrderDetails {
  id: string;
  status: string;
  customId: string | null;
  referenceId: string | null;
  captureStatus: string | null;
  payerId: string | null;
}

function normalizeOrderResponse(data: any, fallbackId: string): PayPalOrderDetails {
  const unit = Array.isArray(data?.purchase_units) ? data.purchase_units[0] : null;
  const capture = Array.isArray(unit?.payments?.captures)
    ? unit.payments.captures[0]
    : null;

  return {
    id: String(data?.id || fallbackId),
    status: String(data?.status || 'UNKNOWN'),
    customId: typeof unit?.custom_id === 'string' ? unit.custom_id : null,
    referenceId: typeof unit?.reference_id === 'string' ? unit.reference_id : null,
    captureStatus: typeof capture?.status === 'string' ? capture.status : null,
    payerId: typeof data?.payer?.payer_id === 'string' ? data.payer.payer_id : null,
  };
}

export async function getOrder(orderId: string): Promise<PayPalOrderDetails> {
  const cleanId = assertValidPayPalId(orderId, 'orderId');
  const data = await paypalRequest<any>(
    'GET',
    `/v2/checkout/orders/${encodeURIComponent(cleanId)}`,
  );
  return normalizeOrderResponse(data, cleanId);
}

export async function captureOrder(orderId: string): Promise<PayPalOrderDetails> {
  const cleanId = assertValidPayPalId(orderId, 'orderId');
  const data = await paypalRequest<any>(
    'POST',
    `/v2/checkout/orders/${encodeURIComponent(cleanId)}/capture`,
    {},
  );
  return normalizeOrderResponse(data, cleanId);
}

export interface VerifyWebhookSignatureInput {
  headers: Record<string, string | string[] | undefined>;
  webhookEvent: unknown;
}

export interface VerifyWebhookSignatureResult {
  verified: boolean;
  reason: string;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return (direct[0] ?? '').trim();
  if (typeof direct === 'string') return direct.trim();
  return '';
}

export const REQUIRED_PAYPAL_WEBHOOK_HEADERS = [
  'paypal-auth-algo',
  'paypal-cert-url',
  'paypal-transmission-id',
  'paypal-transmission-sig',
  'paypal-transmission-time',
] as const;

export function hasRequiredPayPalWebhookHeaders(
  headers: Record<string, string | string[] | undefined>,
): boolean {
  return REQUIRED_PAYPAL_WEBHOOK_HEADERS.every((h) => Boolean(getHeader(headers, h)));
}

export async function verifyWebhookSignature(
  input: VerifyWebhookSignatureInput,
): Promise<VerifyWebhookSignatureResult> {
  const authAlgo = getHeader(input.headers, 'paypal-auth-algo');
  const certUrl = getHeader(input.headers, 'paypal-cert-url');
  const transmissionId = getHeader(input.headers, 'paypal-transmission-id');
  const transmissionSig = getHeader(input.headers, 'paypal-transmission-sig');
  const transmissionTime = getHeader(input.headers, 'paypal-transmission-time');

  if (
    !authAlgo ||
    !certUrl ||
    !transmissionId ||
    !transmissionSig ||
    !transmissionTime
  ) {
    return { verified: false, reason: 'missing_headers' };
  }

  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim();
  if (!isPayPalConfigured() || !webhookId) {
    throw new PayPalError(
      'PayPal webhook verification is not configured on the server.',
      'BILLING_NOT_CONFIGURED',
      503,
    );
  }

  const data = await paypalRequest<any>(
    'POST',
    '/v1/notifications/verify-webhook-signature',
    {
      auth_algo: authAlgo,
      cert_url: certUrl,
      transmission_id: transmissionId,
      transmission_sig: transmissionSig,
      transmission_time: transmissionTime,
      webhook_id: webhookId,
      webhook_event: input.webhookEvent,
    },
  );

  const status = String(data?.verification_status || 'FAILURE');
  return {
    verified: status === 'SUCCESS',
    reason: status,
  };
}
