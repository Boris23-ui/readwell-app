import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const { mockGetSupabaseAdmin } = vi.hoisted(() => ({
  mockGetSupabaseAdmin: vi.fn<() => any>(() => null),
}));

vi.mock('./supabase', () => ({
  getSupabaseAdmin: mockGetSupabaseAdmin,
  isSupabaseConfigured: () => mockGetSupabaseAdmin() !== null,
}));

import { logger } from './logger';
import {
  FREE_PLAN_FEATURES,
  FREE_PLAN_LIMITS,
  PRO_PLAN_FEATURES,
  PRO_PLAN_LIMITS,
  activateProOrder,
  activateProSubscription,
  buildUpgradeRequiredPayload,
  checkFeatureAccess,
  checkQuota,
  claimWebhookEvent,
  consumeUsage,
  getEntitlements,
  getPlansCatalog,
  markSubscriptionCancelled,
  recordPendingCheckout,
  resetEntitlementsForTest,
  upsertSubscription,
} from './entitlements';

describe('Entitlements & Quota Engine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    mockGetSupabaseAdmin.mockReturnValue(null);
    resetEntitlementsForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    mockGetSupabaseAdmin.mockReturnValue(null);
    resetEntitlementsForTest();
  });

  it('returns canonical Free and Pro plans catalog with zero secrets', () => {
    const catalog = getPlansCatalog();
    expect(catalog.provider).toBe('paypal');
    expect(catalog.currency).toBe('USD');
    expect(catalog.plans).toHaveLength(2);
    expect(catalog.plans[0]).toMatchObject({
      id: 'free',
      monthlyPrice: 0,
      annualPrice: 0,
      limits: FREE_PLAN_LIMITS,
    });
    expect(catalog.plans[1]).toMatchObject({
      id: 'pro',
      monthlyPrice: 4.99,
      annualPrice: 47.88,
      annualMonthlyEquivalent: 3.99,
      savingsPercent: 20,
      limits: PRO_PLAN_LIMITS,
    });
  });

  it('defaults guest and new users to Free tier limits and zero usage', async () => {
    const ent = await getEntitlements('guest:reader_1');
    expect(ent.tier).toBe('free');
    expect(ent.status).toBe('inactive');
    expect(ent.limits).toEqual(FREE_PLAN_LIMITS);
    expect(ent.features).toEqual(FREE_PLAN_FEATURES);
    expect(ent.usage).toEqual({
      date: '2026-11-28',
      quizzesGenerated: 0,
      coachMessages: 0,
      simplifications: 0,
      extracts: 0,
      extensionSavesMonth: 0,
    });
  });

  it('isolates quotas per user and resets daily/monthly counters on UTC rollover', async () => {
    for (let i = 0; i < 5; i++) {
      await consumeUsage('guest:alice', 'quizzesGenerated', 1);
    }

    const aliceQuota = await checkQuota('guest:alice', 'dailyQuizzes');
    expect(aliceQuota.allowed).toBe(false);
    expect(aliceQuota.used).toBe(5);
    expect(aliceQuota.limit).toBe(5);

    const bobQuota = await checkQuota('guest:bob', 'dailyQuizzes');
    expect(bobQuota.allowed).toBe(true);
    expect(bobQuota.used).toBe(0);

    // Also consume monthly extension save on Nov 28
    await consumeUsage('guest:alice', 'extensionSavesMonth', 5);
    expect((await checkQuota('guest:alice', 'extensionMonthlySaves')).allowed).toBe(
      false,
    );

    // Advance 1 day -> daily resets, monthly stays at 5
    vi.setSystemTime(new Date('2026-11-29T00:05:00Z'));
    expect((await checkQuota('guest:alice', 'dailyQuizzes')).allowed).toBe(true);
    expect((await checkQuota('guest:alice', 'extensionMonthlySaves')).allowed).toBe(
      false,
    );

    // Advance to Dec 1 -> monthly resets too
    vi.setSystemTime(new Date('2026-12-01T00:05:00Z'));
    expect((await checkQuota('guest:alice', 'extensionMonthlySaves')).allowed).toBe(
      true,
    );
  });

  it('grants Pro features & unlimited AI quotas when subscription is active', async () => {
    await activateProSubscription({
      userId: 'guest:pro_user',
      billingCycle: 'monthly',
      subscriptionId: 'I-SUB-1',
    });

    const ent = await getEntitlements('guest:pro_user');
    expect(ent.tier).toBe('pro');
    expect(ent.status).toBe('active');
    expect(ent.limits).toEqual(PRO_PLAN_LIMITS);
    expect(ent.features).toEqual(PRO_PLAN_FEATURES);

    expect((await checkFeatureAccess('guest:pro_user', 'sm2Flashcards')).allowed).toBe(
      true,
    );
    expect((await checkQuota('guest:pro_user', 'maxPdfPages', 150)).allowed).toBe(true);
    expect((await checkQuota('guest:pro_user', 'maxPdfPages', 151)).allowed).toBe(
      false,
    );
  });

  it('preserves Pro through grace period after cancel, and downgrades on expiry or past_due', async () => {
    const futureEnd = new Date('2026-12-20T00:00:00Z').toISOString();
    await activateProSubscription({
      userId: 'guest:cancel_user',
      billingCycle: 'monthly',
      subscriptionId: 'I-SUB-2',
      currentPeriodEnd: futureEnd,
    });

    const cancelled = await markSubscriptionCancelled('guest:cancel_user');
    expect(cancelled.cancelAtPeriodEnd).toBe(true);

    // Still Pro while currentPeriodEnd is in the future
    const duringGrace = await getEntitlements('guest:cancel_user');
    expect(duringGrace.tier).toBe('pro');
    expect(duringGrace.status).toBe('cancelled');
    expect(duringGrace.cancelAtPeriodEnd).toBe(true);

    // After currentPeriodEnd passes -> downgrades to free
    vi.setSystemTime(new Date('2026-12-21T00:00:00Z'));
    const afterExpiry = await getEntitlements('guest:cancel_user');
    expect(afterExpiry.tier).toBe('free');

    // Order activation -> active Pro, then suspended -> free
    await activateProOrder({
      userId: 'guest:order_user',
      billingCycle: 'annual',
      orderId: 'ORD-1',
    });
    expect((await getEntitlements('guest:order_user')).tier).toBe('pro');

    await upsertSubscription('guest:order_user', { status: 'past_due' });
    expect((await getEntitlements('guest:order_user')).tier).toBe('free');
  });

  it('builds standard 402 UPGRADE_REQUIRED payload', () => {
    expect(
      buildUpgradeRequiredPayload({
        feature: 'dailyQuizzes',
        tier: 'free',
        limit: 5,
        used: 5,
      }),
    ).toEqual({
      code: 'UPGRADE_REQUIRED',
      feature: 'dailyQuizzes',
      tier: 'free',
      limit: 5,
      used: 5,
      message: expect.stringContaining('Upgrade to ReadWell Pro'),
    });
  });

  it('sends ?on_conflict=user_id and ?on_conflict=id via real Supabase client across multi-step subscription lifecycle without 23505', async () => {
    const subRows = new Map<string, any>();
    const usageRows = new Map<string, any>();
    const observedUrls: string[] = [];

    const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.toString()
          : input.url;
      observedUrls.push(`${init?.method || 'GET'} ${urlStr}`);
      const parsed = new URL(urlStr);
      const method = (init?.method || 'GET').toUpperCase();

      if (parsed.pathname.endsWith('/rest/v1/user_subscriptions')) {
        if (method === 'GET') {
          const userFilter = parsed.searchParams.get('user_id');
          const userId = userFilter?.replace(/^eq\./, '') || '';
          const row = subRows.get(userId);
          if (!row) {
            return new Response(
              JSON.stringify({ code: 'PGRST116', message: '0 rows' }),
              { status: 406, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify(row), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'POST') {
          const onConflict = parsed.searchParams.get('on_conflict');
          const body = JSON.parse(String(init?.body || '{}'));
          // Enforce real Postgres schema: PK is id, UNIQUE is user_id
          if (onConflict !== 'user_id' && subRows.has(body.user_id)) {
            return new Response(
              JSON.stringify({
                code: '23505',
                message: 'duplicate key value violates unique constraint "user_subscriptions_user_id_key"',
              }),
              { status: 409, headers: { 'Content-Type': 'application/json' } },
            );
          }
          subRows.set(body.user_id, { id: 'generated-uuid', ...body });
          return new Response(null, { status: 201 });
        }
      }

      if (parsed.pathname.endsWith('/rest/v1/usage_counters')) {
        if (method === 'GET') {
          const idFilter = parsed.searchParams.get('id');
          const id = idFilter?.replace(/^eq\./, '') || '';
          const row = usageRows.get(id);
          if (!row) {
            return new Response(
              JSON.stringify({ code: 'PGRST116', message: '0 rows' }),
              { status: 406, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify(row), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'POST') {
          const onConflict = parsed.searchParams.get('on_conflict');
          const body = JSON.parse(String(init?.body || '{}'));
          if (onConflict !== 'id' && usageRows.has(body.id)) {
            return new Response(
              JSON.stringify({ code: '23505', message: 'duplicate key on usage_counters' }),
              { status: 409, headers: { 'Content-Type': 'application/json' } },
            );
          }
          usageRows.set(body.id, body);
          return new Response(null, { status: 201 });
        }
      }

      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const client = createClient('https://example.supabase.co', 'service-role-key', {
      global: { fetch: fakeFetch as unknown as typeof fetch },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);

    const userId = '11111111-1111-4111-8111-111111111111';
    await recordPendingCheckout({
      userId,
      billingCycle: 'monthly',
      subscriptionId: 'I-SUB-PG-1',
      planId: 'P-MONTH',
    });
    await activateProSubscription({
      userId,
      billingCycle: 'monthly',
      subscriptionId: 'I-SUB-PG-1',
      planId: 'P-MONTH',
      currentPeriodEnd: '2026-12-28T12:00:00Z',
    });
    await markSubscriptionCancelled(userId);
    await consumeUsage(userId, 'quizzesGenerated', 1);

    expect(warnSpy).not.toHaveBeenCalled();
    expect(subRows.get(userId)).toMatchObject({
      user_id: userId,
      tier: 'pro',
      status: 'cancelled',
      cancel_at_period_end: true,
    });
    expect(
      observedUrls.filter((u) => u.startsWith('POST ') && u.includes('user_subscriptions')),
    ).toEqual([
      'POST https://example.supabase.co/rest/v1/user_subscriptions?on_conflict=user_id',
      'POST https://example.supabase.co/rest/v1/user_subscriptions?on_conflict=user_id',
      'POST https://example.supabase.co/rest/v1/user_subscriptions?on_conflict=user_id',
    ]);
    expect(
      observedUrls.some(
        (u) =>
          u === 'POST https://example.supabase.co/rest/v1/usage_counters?on_conflict=id',
      ),
    ).toBe(true);
  });

  it('logs logger.warn when Supabase upsert returns an error object', async () => {
    const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase();
      if (method === 'GET') {
        return new Response(
          JSON.stringify({ code: 'PGRST116', message: '0 rows' }),
          { status: 406, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ code: '42501', message: 'permission denied' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = createClient('https://example.supabase.co', 'service-role-key', {
      global: { fetch: fakeFetch as unknown as typeof fetch },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);

    await upsertSubscription('22222222-2222-4222-8222-222222222222', {
      tier: 'pro',
      status: 'active',
    });

    expect(warnSpy).toHaveBeenCalled();
  });

  it('claims webhook events atomically for concurrent calls and handles Postgres 23505 cleanly', async () => {
    const webhookRows = new Set<string>();
    const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.toString()
          : input.url;
      const parsed = new URL(urlStr);
      if (parsed.pathname.endsWith('/rest/v1/billing_webhook_events')) {
        const body = JSON.parse(String(init?.body || '{}'));
        if (webhookRows.has(body.event_id)) {
          return new Response(
            JSON.stringify({
              code: '23505',
              message: 'duplicate key value violates unique constraint "billing_webhook_events_pkey"',
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          );
        }
        webhookRows.add(body.event_id);
        return new Response(null, { status: 201 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const client = createClient('https://example.supabase.co', 'service-role-key', {
      global: { fetch: fakeFetch as unknown as typeof fetch },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    mockGetSupabaseAdmin.mockReturnValue(client);

    // 1. Concurrent same-process race -> only 1 non-duplicate
    const [first, second] = await Promise.all([
      claimWebhookEvent({
        eventId: 'EVT-CONCURRENT-1',
        eventType: 'PAYMENT.SALE.COMPLETED',
        payload: {},
      }),
      claimWebhookEvent({
        eventId: 'EVT-CONCURRENT-1',
        eventType: 'PAYMENT.SALE.COMPLETED',
        payload: {},
      }),
    ]);

    expect([first.duplicate, second.duplicate].sort()).toEqual([false, true]);
    expect(fakeFetch).toHaveBeenCalledTimes(1);

    // 2. Cross-instance duplicate (memory cleared, DB still has row -> 23505 -> duplicate: true)
    resetEntitlementsForTest();
    const crossInstance = await claimWebhookEvent({
      eventId: 'EVT-CONCURRENT-1',
      eventType: 'PAYMENT.SALE.COMPLETED',
      payload: {},
    });
    expect(crossInstance).toEqual({ duplicate: true });
  });
});
