#!/usr/bin/env node
/**
 * Provision ReadWell Pro Catalog Product and Monthly/Annual Billing Plans
 * in PayPal Business (Sandbox or Live) without exposing any secrets or tokens.
 *
 * Usage (from artifacts/api-server):
 *   node --env-file-if-exists=.env ./scripts/setup-paypal-plans.mjs
 */

const paypalEnv = process.env.PAYPAL_ENV?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
const baseUrl =
  paypalEnv === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

const clientId = process.env.PAYPAL_CLIENT_ID?.trim() || '';
const clientSecret = process.env.PAYPAL_CLIENT_SECRET?.trim() || '';

if (!clientId || !clientSecret) {
  console.error(
    'Missing PAYPAL_CLIENT_ID or PAYPAL_CLIENT_SECRET in environment. Add them to artifacts/api-server/.env first.',
  );
  process.exit(1);
}

async function getAccessToken() {
  const credentials = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
  const res = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const debugId = res.headers.get('paypal-debug-id') || 'unknown';
    throw new Error(`PayPal OAuth2 failed (${res.status}, debug_id=${debugId}). Check PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, and PAYPAL_ENV.`);
  }

  const data = await res.json();
  if (!data?.access_token) {
    throw new Error('PayPal OAuth2 response did not include an access token.');
  }
  return data.access_token;
}

async function paypalPost(token, path, body, requestId) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': requestId,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const debugId = res.headers.get('paypal-debug-id') || data?.debug_id || 'unknown';
    throw new Error(`PayPal POST ${path} failed (${res.status}, debug_id=${debugId}): ${data?.message || 'Unknown error'}`);
  }
  return data;
}

async function createPlan(token, productId, { name, description, intervalUnit, price, requestId }) {
  return paypalPost(
    token,
    '/v1/billing/plans',
    {
      product_id: productId,
      name,
      description,
      status: 'ACTIVE',
      billing_cycles: [
        {
          frequency: {
            interval_unit: intervalUnit,
            interval_count: 1,
          },
          tenure_type: 'REGULAR',
          sequence: 1,
          total_cycles: 0,
          pricing_scheme: {
            fixed_price: {
              value: price,
              currency_code: 'USD',
            },
          },
        },
      ],
      payment_preferences: {
        auto_bill_outstanding: true,
        setup_fee_failure_action: 'CONTINUE',
        payment_failure_threshold: 3,
      },
    },
    requestId,
  );
}

async function main() {
  const runSuffix = Date.now().toString(36);
  const token = await getAccessToken();

  const product = await paypalPost(
    token,
    '/v1/catalogs/products',
    {
      name: 'ReadWell Pro',
      description: 'Unlimited AI comprehension quizzes, Socratic coach, SM-2 flashcards, Audio Listen Mode, OCR/URL imports, and browser extension.',
      type: 'SERVICE',
      category: 'SOFTWARE',
    },
    `readwell-product-${runSuffix}`,
  );

  const monthlyPlan = await createPlan(token, product.id, {
    name: 'ReadWell Pro Monthly',
    description: 'ReadWell Pro monthly subscription ($4.99/month)',
    intervalUnit: 'MONTH',
    price: '4.99',
    requestId: `readwell-monthly-${runSuffix}`,
  });

  const annualPlan = await createPlan(token, product.id, {
    name: 'ReadWell Pro Annual',
    description: 'ReadWell Pro annual subscription ($47.88/year, save 20%)',
    intervalUnit: 'YEAR',
    price: '47.88',
    requestId: `readwell-annual-${runSuffix}`,
  });

  console.log(`Created PayPal Catalog Product: ${product.id}`);
  console.log('');
  console.log('Add these non-secret IDs to artifacts/api-server/.env:');
  console.log(`PAYPAL_ENV=${paypalEnv}`);
  console.log(`PAYPAL_PRO_MONTHLY_PLAN_ID=${monthlyPlan.id}`);
  console.log(`PAYPAL_PRO_ANNUAL_PLAN_ID=${annualPlan.id}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
