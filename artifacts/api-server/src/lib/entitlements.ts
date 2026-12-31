import { getSupabaseAdmin } from './supabase';
import { logger } from './logger';
import { getPayPalEnvironment, isPayPalConfigured } from './paypal';

export type PlanTier = 'free' | 'pro';
export type SubscriptionStatus =
  | 'inactive'
  | 'approval_pending'
  | 'active'
  | 'cancelled'
  | 'suspended'
  | 'expired'
  | 'past_due';
export type BillingCycle = 'monthly' | 'annual' | null;

export type QuotaFeature =
  | 'dailyQuizzes'
  | 'dailyCoachMessages'
  | 'dailySimplifications'
  | 'dailyExtracts'
  | 'extensionMonthlySaves'
  | 'maxPdfPages';

export type BooleanFeature =
  | 'ttsListen'
  | 'readAloud'
  | 'sm2Flashcards'
  | 'notesExport'
  | 'streakFreeze'
  | 'priorityAi'
  | 'unlimitedBooks';

export interface PlanLimits {
  maxBooks: number | null;
  maxPdfPages: number | null;
  dailyQuizzes: number | null;
  dailyCoachMessages: number | null;
  dailySimplifications: number | null;
  dailyExtracts: number | null;
  extensionMonthlySaves: number | null;
}

export interface PlanFeatures {
  ttsListen: boolean;
  readAloud: boolean;
  sm2Flashcards: boolean;
  notesExport: boolean;
  streakFreeze: boolean;
  priorityAi: boolean;
  unlimitedBooks: boolean;
}

export interface UsageSnapshot {
  date: string;
  quizzesGenerated: number;
  coachMessages: number;
  simplifications: number;
  extracts: number;
  extensionSavesMonth: number;
}

export interface EntitlementSnapshot {
  userId: string;
  tier: PlanTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  limits: PlanLimits;
  usage: UsageSnapshot;
  features: PlanFeatures;
}

export interface SubscriptionRecord {
  userId: string;
  provider: 'paypal';
  tier: PlanTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  paypalPlanId: string | null;
  paypalSubscriptionId: string | null;
  paypalOrderId: string | null;
  paypalPayerId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  redeemedOrderIds: string[];
  updatedAt: string;
}

export interface UpgradeRequiredPayload {
  code: 'UPGRADE_REQUIRED';
  feature: QuotaFeature | BooleanFeature;
  tier: PlanTier;
  limit: number;
  used: number;
  message: string;
}

export const FREE_PLAN_LIMITS: PlanLimits = {
  maxBooks: 3,
  maxPdfPages: 25,
  dailyQuizzes: 5,
  dailyCoachMessages: 5,
  dailySimplifications: 2,
  dailyExtracts: 3,
  extensionMonthlySaves: 5,
};

export const PRO_PLAN_LIMITS: PlanLimits = {
  maxBooks: null,
  maxPdfPages: 150,
  dailyQuizzes: null,
  dailyCoachMessages: null,
  dailySimplifications: null,
  dailyExtracts: null,
  extensionMonthlySaves: null,
};

export const FREE_PLAN_FEATURES: PlanFeatures = {
  ttsListen: false,
  readAloud: false,
  sm2Flashcards: false,
  notesExport: false,
  streakFreeze: false,
  priorityAi: false,
  unlimitedBooks: false,
};

export const PRO_PLAN_FEATURES: PlanFeatures = {
  ttsListen: true,
  readAloud: true,
  sm2Flashcards: true,
  notesExport: true,
  streakFreeze: true,
  priorityAi: true,
  unlimitedBooks: true,
};

export const PLANS_CATALOG = {
  free: {
    id: 'free' as const,
    name: 'Lire Free',
    monthlyPrice: 0,
    annualPrice: 0,
    limits: { ...FREE_PLAN_LIMITS },
  },
  pro: {
    id: 'pro' as const,
    name: 'Lire Pro',
    monthlyPrice: 4.99,
    annualPrice: 47.88,
    annualMonthlyEquivalent: 3.99,
    savingsPercent: 20,
    limits: { ...PRO_PLAN_LIMITS },
  },
};

export function getPlansCatalog() {
  return {
    provider: 'paypal' as const,
    environment: getPayPalEnvironment(),
    paypalConfigured: isPayPalConfigured(),
    currency: 'USD' as const,
    plans: [
      {
        ...PLANS_CATALOG.free,
        limits: { ...PLANS_CATALOG.free.limits },
      },
      {
        ...PLANS_CATALOG.pro,
        limits: { ...PLANS_CATALOG.pro.limits },
      },
    ],
  };
}

const MAX_IN_MEMORY_RECORDS = 2000;

interface DailyUsageCounters {
  quizzesGenerated: number;
  coachMessages: number;
  simplifications: number;
  extracts: number;
}

interface MonthlyUsageCounters {
  extensionSavesMonth: number;
}

const memSubscriptions = new Map<string, SubscriptionRecord>();
const memSubByPayPalSubId = new Map<string, string>();
const memSubByPayPalOrderId = new Map<string, string>();
const memRedeemedOrders = new Map<string, string>();
const memDailyUsage = new Map<string, DailyUsageCounters>();
const memMonthlyUsage = new Map<string, MonthlyUsageCounters>();
const memWebhookEvents = new Set<string>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (!map.has(key) && map.size >= MAX_IN_MEMORY_RECORDS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export function resetEntitlementsForTest(): void {
  memSubscriptions.clear();
  memSubByPayPalSubId.clear();
  memSubByPayPalOrderId.clear();
  memRedeemedOrders.clear();
  memDailyUsage.clear();
  memMonthlyUsage.clear();
  memWebhookEvents.clear();
}

function getCloudSupabase(userId: string) {
  if (userId.startsWith('guest:')) return null;
  return getSupabaseAdmin();
}

function getUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function getUtcMonthPeriodKey(now = new Date()): string {
  return `month:${now.toISOString().slice(0, 7)}`;
}

function makeDefaultSubscription(userId: string): SubscriptionRecord {
  return {
    userId,
    provider: 'paypal',
    tier: 'free',
    status: 'inactive',
    billingCycle: null,
    paypalPlanId: null,
    paypalSubscriptionId: null,
    paypalOrderId: null,
    paypalPayerId: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    redeemedOrderIds: [],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim() && !seen.has(item.trim())) {
      seen.add(item.trim());
      out.push(item.trim());
    }
  }
  return out;
}

function mapSupabaseSubRow(row: any, fallbackUserId: string): SubscriptionRecord {
  return {
    userId: String(row.user_id || fallbackUserId),
    provider: 'paypal',
    tier: row.tier === 'pro' ? 'pro' : 'free',
    status: (row.status as SubscriptionStatus) || 'inactive',
    billingCycle:
      row.billing_cycle === 'monthly' || row.billing_cycle === 'annual'
        ? row.billing_cycle
        : null,
    paypalPlanId: row.paypal_plan_id ?? null,
    paypalSubscriptionId: row.paypal_subscription_id ?? null,
    paypalOrderId: row.paypal_order_id ?? null,
    paypalPayerId: row.paypal_payer_id ?? null,
    currentPeriodStart: row.current_period_start ?? null,
    currentPeriodEnd: row.current_period_end ?? null,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    cancelledAt: row.cancelled_at ?? null,
    redeemedOrderIds: normalizeStringArray(row.metadata?.redeemedOrderIds),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export function computeEffectiveTier(record: SubscriptionRecord): PlanTier {
  if (record.tier !== 'pro') return 'free';
  const periodEndMs = record.currentPeriodEnd ? Date.parse(record.currentPeriodEnd) : NaN;
  const hasFuturePeriod = Number.isFinite(periodEndMs) ? periodEndMs > Date.now() : false;

  if (record.status === 'active') {
    if (!record.currentPeriodEnd || hasFuturePeriod) {
      return 'pro';
    }
    return 'free';
  }

  if (record.status === 'cancelled' && record.cancelAtPeriodEnd && hasFuturePeriod) {
    return 'pro';
  }

  return 'free';
}

export async function getSubscriptionRecord(userId: string): Promise<SubscriptionRecord> {
  const supabase = getCloudSupabase(userId);
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('user_subscriptions')
        .select('*')
        .eq('user_id', userId)
        .single();
      if (!error && data) {
        const mapped = mapSupabaseSubRow(data, userId);
        setBounded(memSubscriptions, userId, mapped);
        if (mapped.paypalSubscriptionId) {
          setBounded(memSubByPayPalSubId, mapped.paypalSubscriptionId, userId);
        }
        if (mapped.paypalOrderId) {
          setBounded(memSubByPayPalOrderId, mapped.paypalOrderId, userId);
        }
        return mapped;
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Entitlements: Supabase subscription lookup failed; using memory');
    }
  }

  return memSubscriptions.get(userId) ?? makeDefaultSubscription(userId);
}

export async function upsertSubscription(
  userId: string,
  patch: Partial<Omit<SubscriptionRecord, 'userId' | 'provider'>>,
): Promise<SubscriptionRecord> {
  const current = await getSubscriptionRecord(userId);
  const redeemedOrderIds = normalizeStringArray(
    patch.redeemedOrderIds ?? current.redeemedOrderIds,
  );
  const next: SubscriptionRecord = {
    ...current,
    ...patch,
    userId,
    provider: 'paypal',
    redeemedOrderIds,
    updatedAt: new Date().toISOString(),
  };

  setBounded(memSubscriptions, userId, next);
  if (next.paypalSubscriptionId) {
    setBounded(memSubByPayPalSubId, next.paypalSubscriptionId, userId);
  }
  if (next.paypalOrderId) {
    setBounded(memSubByPayPalOrderId, next.paypalOrderId, userId);
  }
  for (const redeemedId of next.redeemedOrderIds) {
    setBounded(memRedeemedOrders, redeemedId, userId);
  }

  const supabase = getCloudSupabase(userId);
  if (supabase) {
    try {
      const { error } =
        (await supabase.from('user_subscriptions').upsert(
          {
            user_id: next.userId,
            provider: next.provider,
            tier: next.tier,
            status: next.status,
            billing_cycle: next.billingCycle,
            paypal_plan_id: next.paypalPlanId,
            paypal_subscription_id: next.paypalSubscriptionId,
            paypal_order_id: next.paypalOrderId,
            paypal_payer_id: next.paypalPayerId,
            current_period_start: next.currentPeriodStart,
            current_period_end: next.currentPeriodEnd,
            cancel_at_period_end: next.cancelAtPeriodEnd,
            cancelled_at: next.cancelledAt,
            metadata: {
              redeemedOrderIds: next.redeemedOrderIds,
            },
            updated_at: next.updatedAt,
          },
          { onConflict: 'user_id' },
        )) ?? {};

      if (error) {
        logger.warn(
          { err: error, userId },
          'Entitlements: Supabase subscription upsert returned error (kept in memory)',
        );
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Entitlements: Supabase subscription upsert failed (kept in memory)');
    }
  }

  return next;
}

export async function recordPendingCheckout(input: {
  userId: string;
  billingCycle: 'monthly' | 'annual';
  subscriptionId?: string;
  orderId?: string;
  planId?: string | null;
}): Promise<void> {
  const existing = await getSubscriptionRecord(input.userId);
  const effective = computeEffectiveTier(existing);
  // Do not overwrite an already-active Pro tier if user opens another checkout session
  const preserveTier = effective === 'pro' ? existing.tier : 'free';
  const preserveStatus = effective === 'pro' ? existing.status : 'approval_pending';

  if (effective === 'pro') {
    if (input.subscriptionId) {
      setBounded(memSubByPayPalSubId, input.subscriptionId, input.userId);
    }
    if (input.orderId) {
      setBounded(memSubByPayPalOrderId, input.orderId, input.userId);
    }
  }

  await upsertSubscription(input.userId, {
    tier: preserveTier,
    status: preserveStatus,
    billingCycle: effective === 'pro' ? existing.billingCycle : input.billingCycle,
    paypalPlanId: input.planId ?? existing.paypalPlanId,
    paypalSubscriptionId:
      effective === 'pro'
        ? existing.paypalSubscriptionId
        : (input.subscriptionId ?? existing.paypalSubscriptionId),
    paypalOrderId:
      effective === 'pro'
        ? existing.paypalOrderId
        : (input.orderId ?? existing.paypalOrderId),
  });
}

export async function getOwnerBySubscriptionId(
  subscriptionId: string,
): Promise<string | null> {
  const memOwner = memSubByPayPalSubId.get(subscriptionId);
  if (memOwner) return memOwner;

  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('user_subscriptions')
        .select('*')
        .eq('paypal_subscription_id', subscriptionId)
        .single();
      if (!error && data?.user_id) {
        const owner = String(data.user_id);
        setBounded(memSubByPayPalSubId, subscriptionId, owner);
        return owner;
      }
    } catch {
      // Ignore lookup failures
    }
  }

  return null;
}

export async function getOwnerByOrderId(orderId: string): Promise<string | null> {
  const memOwner = memSubByPayPalOrderId.get(orderId);
  if (memOwner) return memOwner;

  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('user_subscriptions')
        .select('*')
        .eq('paypal_order_id', orderId)
        .single();
      if (!error && data?.user_id) {
        const owner = String(data.user_id);
        setBounded(memSubByPayPalOrderId, orderId, owner);
        return owner;
      }
    } catch {
      // Ignore lookup failures
    }
  }

  return null;
}

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export async function activateProSubscription(input: {
  userId: string;
  billingCycle: 'monthly' | 'annual';
  subscriptionId: string;
  planId?: string | null;
  payerId?: string | null;
  currentPeriodEnd?: string | null;
}): Promise<SubscriptionRecord> {
  return upsertSubscription(input.userId, {
    tier: 'pro',
    status: 'active',
    billingCycle: input.billingCycle,
    paypalPlanId: input.planId ?? null,
    paypalSubscriptionId: input.subscriptionId,
    paypalPayerId: input.payerId ?? null,
    currentPeriodStart: new Date().toISOString(),
    currentPeriodEnd:
      input.currentPeriodEnd ?? addDaysIso(input.billingCycle === 'annual' ? 365 : 31),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
  });
}

export async function isOrderRedeemed(
  userId: string,
  orderId: string,
): Promise<boolean> {
  if (memRedeemedOrders.has(orderId)) {
    return true;
  }

  const existingRecord = await getSubscriptionRecord(userId);
  if (existingRecord.redeemedOrderIds.includes(orderId)) {
    setBounded(memRedeemedOrders, orderId, userId);
    return true;
  }

  if (
    existingRecord.paypalOrderId === orderId &&
    existingRecord.status !== 'approval_pending'
  ) {
    setBounded(memRedeemedOrders, orderId, userId);
    return true;
  }

  return false;
}

export async function activateProOrder(input: {
  userId: string;
  billingCycle: 'monthly' | 'annual';
  orderId: string;
  payerId?: string | null;
}): Promise<SubscriptionRecord> {
  const existing = await getSubscriptionRecord(input.userId);
  const redeemedOrderIds = normalizeStringArray([
    ...existing.redeemedOrderIds,
    input.orderId,
  ]);
  setBounded(memRedeemedOrders, input.orderId, input.userId);

  const days = input.billingCycle === 'annual' ? 365 : 31;
  return upsertSubscription(input.userId, {
    tier: 'pro',
    status: 'active',
    billingCycle: input.billingCycle,
    paypalOrderId: input.orderId,
    paypalPayerId: input.payerId ?? null,
    currentPeriodStart: new Date().toISOString(),
    currentPeriodEnd: addDaysIso(days),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    redeemedOrderIds,
  });
}

export async function markSubscriptionCancelled(
  userId: string,
): Promise<SubscriptionRecord> {
  const current = await getSubscriptionRecord(userId);
  const periodEndMs = current.currentPeriodEnd
    ? Date.parse(current.currentPeriodEnd)
    : NaN;
  const hasFuturePeriod = Number.isFinite(periodEndMs) && periodEndMs > Date.now();

  return upsertSubscription(userId, {
    tier: hasFuturePeriod ? 'pro' : 'free',
    status: 'cancelled',
    cancelAtPeriodEnd: hasFuturePeriod,
    cancelledAt: new Date().toISOString(),
  });
}

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: unknown; message?: unknown };
  if (errObj.code === '23505') return true;
  if (
    typeof errObj.message === 'string' &&
    errObj.message.toLowerCase().includes('duplicate key')
  ) {
    return true;
  }
  return false;
}

export async function claimWebhookEvent(input: {
  eventId: string;
  eventType: string;
  resourceType?: string | null;
  resourceId?: string | null;
  userId?: string | null;
  payload: unknown;
}): Promise<{ duplicate: boolean }> {
  // Reserve atomically in memory before any await to prevent same-process concurrent races
  if (memWebhookEvents.has(input.eventId)) {
    return { duplicate: true };
  }
  if (memWebhookEvents.size >= MAX_IN_MEMORY_RECORDS) {
    const first = memWebhookEvents.values().next().value;
    if (first !== undefined) memWebhookEvents.delete(first);
  }
  memWebhookEvents.add(input.eventId);

  const supabase = getSupabaseAdmin();
  if (supabase) {
    try {
      const tableBuilder = supabase.from('billing_webhook_events') as any;
      const row = {
        event_id: input.eventId,
        event_type: input.eventType,
        resource_type: input.resourceType ?? null,
        resource_id: input.resourceId ?? null,
        user_id: input.userId ?? null,
        status: 'received',
        payload: input.payload ?? {},
        received_at: new Date().toISOString(),
      };

      if (typeof tableBuilder.insert === 'function') {
        const { error } = (await tableBuilder.insert(row)) ?? {};
        if (error) {
          if (isDuplicateKeyError(error)) {
            return { duplicate: true };
          }
          logger.warn(
            { err: error, eventId: input.eventId },
            'Webhook event claim Supabase insert returned error (kept in memory)',
          );
        }
      } else {
        const { data: existing } = await tableBuilder
          .select('*')
          .eq('event_id', input.eventId)
          .single();
        if (existing) {
          return { duplicate: true };
        }
        const { error } =
          (await tableBuilder.upsert(row, { onConflict: 'event_id' })) ?? {};
        if (error) {
          logger.warn(
            { err: error, eventId: input.eventId },
            'Webhook event claim Supabase upsert returned error (kept in memory)',
          );
        }
      }
    } catch (err) {
      logger.warn({ err, eventId: input.eventId }, 'Webhook event claim Supabase fallback');
    }
  }

  return { duplicate: false };
}

export async function markWebhookEventStatus(input: {
  eventId: string;
  eventType: string;
  status: 'processed' | 'ignored' | 'failed';
  resourceType?: string | null;
  resourceId?: string | null;
  userId?: string | null;
  payload: unknown;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  try {
    const { error } =
      (await supabase.from('billing_webhook_events').upsert(
        {
          event_id: input.eventId,
          event_type: input.eventType,
          resource_type: input.resourceType ?? null,
          resource_id: input.resourceId ?? null,
          user_id: input.userId ?? null,
          status: input.status,
          payload: input.payload ?? {},
          processed_at: new Date().toISOString(),
        },
        { onConflict: 'event_id' },
      )) ?? {};

    if (error) {
      logger.warn(
        { err: error, eventId: input.eventId },
        'Webhook event status update returned error',
      );
    }
  } catch (err) {
    logger.warn({ err, eventId: input.eventId }, 'Webhook event status update failed');
  }
}

async function getDailyUsage(userId: string, dateKey: string): Promise<DailyUsageCounters> {
  const memKey = `${userId}:daily:${dateKey}`;
  const mem = memDailyUsage.get(memKey);
  if (mem) return { ...mem };

  const supabase = getCloudSupabase(userId);
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('usage_counters')
        .select('*')
        .eq('id', memKey)
        .single();
      if (!error && data) {
        const counters: DailyUsageCounters = {
          quizzesGenerated: Number(data.quizzes_generated) || 0,
          coachMessages: Number(data.coach_messages) || 0,
          simplifications: Number(data.simplifications) || 0,
          extracts: Number(data.extracts) || 0,
        };
        setBounded(memDailyUsage, memKey, counters);
        return { ...counters };
      }
    } catch {
      // Fallback to zeroed counters
    }
  }

  return {
    quizzesGenerated: 0,
    coachMessages: 0,
    simplifications: 0,
    extracts: 0,
  };
}

async function getMonthlyUsage(
  userId: string,
  monthPeriodKey: string,
): Promise<MonthlyUsageCounters> {
  const memKey = `${userId}:monthly:${monthPeriodKey}`;
  const mem = memMonthlyUsage.get(memKey);
  if (mem) return { ...mem };

  const supabase = getCloudSupabase(userId);
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('usage_counters')
        .select('*')
        .eq('id', memKey)
        .single();
      if (!error && data) {
        const counters: MonthlyUsageCounters = {
          extensionSavesMonth: Number(data.extension_saves) || 0,
        };
        setBounded(memMonthlyUsage, memKey, counters);
        return { ...counters };
      }
    } catch {
      // Fallback to zeroed counters
    }
  }

  return { extensionSavesMonth: 0 };
}

export async function getUsage(userId: string): Promise<UsageSnapshot> {
  const now = new Date();
  const dateKey = getUtcDateKey(now);
  const monthPeriodKey = getUtcMonthPeriodKey(now);

  const [daily, monthly] = await Promise.all([
    getDailyUsage(userId, dateKey),
    getMonthlyUsage(userId, monthPeriodKey),
  ]);

  return {
    date: dateKey,
    quizzesGenerated: daily.quizzesGenerated,
    coachMessages: daily.coachMessages,
    simplifications: daily.simplifications,
    extracts: daily.extracts,
    extensionSavesMonth: monthly.extensionSavesMonth,
  };
}

export type UsageCounterField =
  | 'quizzesGenerated'
  | 'coachMessages'
  | 'simplifications'
  | 'extracts'
  | 'extensionSavesMonth';

export async function consumeUsage(
  userId: string,
  counter: UsageCounterField,
  delta = 1,
): Promise<UsageSnapshot> {
  const now = new Date();
  const dateKey = getUtcDateKey(now);
  const monthPeriodKey = getUtcMonthPeriodKey(now);
  const supabase = getCloudSupabase(userId);

  if (counter === 'extensionSavesMonth') {
    const monthly = await getMonthlyUsage(userId, monthPeriodKey);
    monthly.extensionSavesMonth += delta;
    const memKey = `${userId}:monthly:${monthPeriodKey}`;
    setBounded(memMonthlyUsage, memKey, monthly);

    if (supabase) {
      try {
        const { error } =
          (await supabase.from('usage_counters').upsert(
            {
              id: memKey,
              user_id: userId,
              period_type: 'monthly',
              period_key: monthPeriodKey,
              quizzes_generated: 0,
              coach_messages: 0,
              simplifications: 0,
              extracts: 0,
              extension_saves: monthly.extensionSavesMonth,
              updated_at: now.toISOString(),
            },
            { onConflict: 'id' },
          )) ?? {};

        if (error) {
          logger.warn(
            { err: error, userId },
            'Entitlements: monthly usage upsert returned error (kept in memory)',
          );
        }
      } catch (err) {
        logger.warn({ err, userId }, 'Entitlements: monthly usage upsert failed (kept in memory)');
      }
    }
  } else {
    const daily = await getDailyUsage(userId, dateKey);
    daily[counter] += delta;
    const memKey = `${userId}:daily:${dateKey}`;
    setBounded(memDailyUsage, memKey, daily);

    if (supabase) {
      try {
        const { error } =
          (await supabase.from('usage_counters').upsert(
            {
              id: memKey,
              user_id: userId,
              period_type: 'daily',
              period_key: dateKey,
              quizzes_generated: daily.quizzesGenerated,
              coach_messages: daily.coachMessages,
              simplifications: daily.simplifications,
              extracts: daily.extracts,
              extension_saves: 0,
              updated_at: now.toISOString(),
            },
            { onConflict: 'id' },
          )) ?? {};

        if (error) {
          logger.warn(
            { err: error, userId },
            'Entitlements: daily usage upsert returned error (kept in memory)',
          );
        }
      } catch (err) {
        logger.warn({ err, userId }, 'Entitlements: daily usage upsert failed (kept in memory)');
      }
    }
  }

  return getUsage(userId);
}

export async function getEntitlements(userId: string): Promise<EntitlementSnapshot> {
  const [sub, usage] = await Promise.all([
    getSubscriptionRecord(userId),
    getUsage(userId),
  ]);

  const effectiveTier = computeEffectiveTier(sub);
  const isPro = effectiveTier === 'pro';

  return {
    userId,
    tier: effectiveTier,
    status: sub.status,
    billingCycle: sub.billingCycle,
    currentPeriodEnd: sub.currentPeriodEnd,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    limits: isPro ? { ...PRO_PLAN_LIMITS } : { ...FREE_PLAN_LIMITS },
    usage,
    features: isPro ? { ...PRO_PLAN_FEATURES } : { ...FREE_PLAN_FEATURES },
  };
}

export async function checkQuota(
  userId: string,
  feature: QuotaFeature,
  amount = 1,
): Promise<{
  allowed: boolean;
  entitlement: EntitlementSnapshot;
  limit: number | null;
  used: number;
  remaining: number | null;
}> {
  const entitlement = await getEntitlements(userId);
  const limit = entitlement.limits[feature];

  let used = 0;
  switch (feature) {
    case 'dailyQuizzes':
      used = entitlement.usage.quizzesGenerated;
      break;
    case 'dailyCoachMessages':
      used = entitlement.usage.coachMessages;
      break;
    case 'dailySimplifications':
      used = entitlement.usage.simplifications;
      break;
    case 'dailyExtracts':
      used = entitlement.usage.extracts;
      break;
    case 'extensionMonthlySaves':
      used = entitlement.usage.extensionSavesMonth;
      break;
    case 'maxPdfPages':
      used = amount;
      break;
  }

  if (limit === null) {
    return {
      allowed: true,
      entitlement,
      limit: null,
      used,
      remaining: null,
    };
  }

  const allowed =
    feature === 'maxPdfPages' ? amount <= limit : used + amount <= limit;
  const remaining =
    feature === 'maxPdfPages'
      ? Math.max(0, limit - amount)
      : Math.max(0, limit - used);

  return {
    allowed,
    entitlement,
    limit,
    used,
    remaining,
  };
}

export async function checkFeatureAccess(
  userId: string,
  feature: BooleanFeature,
): Promise<{ allowed: boolean; entitlement: EntitlementSnapshot }> {
  const entitlement = await getEntitlements(userId);
  return {
    allowed: entitlement.features[feature],
    entitlement,
  };
}

const DEFAULT_UPGRADE_MESSAGES: Record<QuotaFeature | BooleanFeature, string> = {
  dailyQuizzes:
    'Daily free limit reached. Upgrade to Lire Pro for unlimited access.',
  dailyCoachMessages:
    'Daily free Coach message limit reached. Upgrade to Lire Pro for unlimited Socratic coaching.',
  dailySimplifications:
    'Daily free simplification limit reached. Upgrade to Lire Pro for unlimited access.',
  dailyExtracts:
    'Daily free import limit reached. Upgrade to Lire Pro for unlimited URL and document extracts.',
  extensionMonthlySaves:
    'Monthly free extension save limit reached. Upgrade to Lire Pro for unlimited saves.',
  maxPdfPages:
    'This PDF exceeds the Free plan page limit (25 pages). Upgrade to Lire Pro for up to 150 pages.',
  ttsListen:
    'Audio Listen Mode is a Lire Pro feature. Upgrade to unlock TTS listening.',
  readAloud:
    'Read Aloud Fluency Practice is a Lire Pro feature. Upgrade to unlock live pronunciation & fluency feedback.',
  sm2Flashcards:
    'SM-2 Spaced Repetition Flashcards require Lire Pro. Upgrade to unlock your personal deck.',
  notesExport:
    'Notes & flashcard export requires Lire Pro.',
  streakFreeze:
    'Streak Freeze requires Lire Pro.',
  priorityAi:
    'Priority AI processing requires Lire Pro.',
  unlimitedBooks:
    'Unlimited library books require Lire Pro.',
};

export function buildUpgradeRequiredPayload(input: {
  feature: QuotaFeature | BooleanFeature;
  tier: PlanTier;
  limit: number;
  used: number;
  message?: string;
}): UpgradeRequiredPayload {
  return {
    code: 'UPGRADE_REQUIRED',
    feature: input.feature,
    tier: input.tier,
    limit: input.limit,
    used: input.used,
    message:
      input.message ||
      DEFAULT_UPGRADE_MESSAGES[input.feature] ||
      'Upgrade to Lire Pro to unlock this feature.',
  };
}
