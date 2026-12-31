import type {
  BillingCycle,
  BillingPlansResponse,
  EntitlementFeatureKey,
  EntitlementFeatures,
  EntitlementSnapshot,
  PlanDefinition,
  PlanLimits,
  UpgradePromptContext,
} from '@/types';

export const DEFAULT_FREE_LIMITS: PlanLimits = {
  maxBooks: 3,
  maxPdfPages: 25,
  dailyQuizzes: 5,
  dailyCoachMessages: 5,
  dailySimplifications: 2,
  dailyExtracts: 3,
  extensionMonthlySaves: 5,
};

export const DEFAULT_PRO_LIMITS: PlanLimits = {
  maxBooks: null,
  maxPdfPages: 150,
  dailyQuizzes: null,
  dailyCoachMessages: null,
  dailySimplifications: null,
  dailyExtracts: null,
  extensionMonthlySaves: null,
};

export const DEFAULT_FREE_FEATURES: EntitlementFeatures = {
  ttsListen: false,
  readAloud: false,
  sm2Flashcards: false,
  notesExport: false,
  streakFreeze: false,
  priorityAi: false,
  unlimitedBooks: false,
};

export const DEFAULT_FALLBACK_PLANS: BillingPlansResponse = {
  provider: 'paypal',
  environment: 'sandbox',
  paypalConfigured: false,
  currency: 'USD',
  plans: [
    {
      id: 'free',
      name: 'Lire Free',
      monthlyPrice: 0,
      annualPrice: 0,
      limits: DEFAULT_FREE_LIMITS,
    },
    {
      id: 'pro',
      name: 'Lire Pro',
      monthlyPrice: 4.99,
      annualPrice: 47.88,
      annualMonthlyEquivalent: 3.99,
      savingsPercent: 20,
      limits: DEFAULT_PRO_LIMITS,
    },
  ],
};

export function buildDefaultEntitlement(userId = 'guest_user'): EntitlementSnapshot {
  const today = new Date().toISOString().split('T')[0];
  return {
    userId,
    tier: 'free',
    status: 'inactive',
    billingCycle: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    limits: { ...DEFAULT_FREE_LIMITS },
    usage: {
      date: today,
      quizzesGenerated: 0,
      coachMessages: 0,
      simplifications: 0,
      extracts: 0,
      extensionSavesMonth: 0,
    },
    features: { ...DEFAULT_FREE_FEATURES },
  };
}

export function hasEntitlementFeature(
  entitlement: EntitlementSnapshot | null | undefined,
  feature: EntitlementFeatureKey,
): boolean {
  if (!entitlement) return false;
  const explicit = entitlement.features?.[feature];
  if (typeof explicit === 'boolean') return explicit;
  if (feature === 'readAloud') return entitlement.tier === 'pro';
  return false;
}

export function shouldFetchCoachFlashcards(
  entitlementLoaded: boolean,
  entitlement: EntitlementSnapshot | null | undefined,
): boolean {
  return entitlementLoaded && hasEntitlementFeature(entitlement, 'sm2Flashcards');
}

export interface QuotaStatus {
  limit: number | null;
  used: number;
  remaining: number | null;
  unlimited: boolean;
  exceeded: boolean;
}

export type TrackedQuotaKey =
  | 'dailyQuizzes'
  | 'dailyCoachMessages'
  | 'dailySimplifications'
  | 'dailyExtracts';

export function getQuotaStatus(
  entitlement: EntitlementSnapshot | null | undefined,
  key: TrackedQuotaKey,
): QuotaStatus {
  const snapshot = entitlement ?? buildDefaultEntitlement();
  const limit = snapshot.limits[key];
  let used = 0;
  switch (key) {
    case 'dailyQuizzes':
      used = snapshot.usage.quizzesGenerated || 0;
      break;
    case 'dailyCoachMessages':
      used = snapshot.usage.coachMessages || 0;
      break;
    case 'dailySimplifications':
      used = snapshot.usage.simplifications || 0;
      break;
    case 'dailyExtracts':
      used = snapshot.usage.extracts || 0;
      break;
  }

  if (limit === null || typeof limit !== 'number') {
    return { limit: null, used, remaining: null, unlimited: true, exceeded: false };
  }
  const remaining = Math.max(0, limit - used);
  return {
    limit,
    used,
    remaining,
    unlimited: false,
    exceeded: used >= limit,
  };
}

export function formatUpgradeReason(prompt: Partial<UpgradePromptContext>): string {
  if (prompt.message && prompt.message.trim()) {
    return prompt.message.trim();
  }
  switch (prompt.feature) {
    case 'ttsListen':
      return 'Audio Listen Mode (Text-to-Speech) is included with Lire Pro.';
    case 'readAloud':
      return 'Read Aloud Fluency Practice (on-device speech feedback, WPM & accuracy) is included with Lire Pro.';
    case 'sm2Flashcards':
      return 'SM-2 Concept Flashcards and auto-flashcards from highlights are included with Lire Pro.';
    case 'notesExport':
      return 'Exporting reading notes, highlights, and flashcards to Markdown or CSV is a Lire Pro feature.';
    case 'streakFreeze':
      return 'Weekly Streak Freezes to protect your reading habit are included with Lire Pro.';
    case 'dailyQuizzes':
      return `You've reached today's Free limit (${prompt.limit ?? 5} comprehension quizzes/day). Upgrade to Lire Pro for unlimited quizzes.`;
    case 'dailyCoachMessages':
      return `You've reached today's Free limit (${prompt.limit ?? 5} Coach messages/day). Upgrade to Lire Pro for unlimited coaching.`;
    case 'dailySimplifications':
      return `You've reached today's Free limit (${prompt.limit ?? 2} AI simplifications/day). Upgrade to Lire Pro for unlimited access.`;
    case 'dailyExtracts':
      return `You've reached today's Free limit (${prompt.limit ?? 3} URL/OCR imports/day). Upgrade to Lire Pro for unlimited imports.`;
    case 'maxBooks':
      return `Free libraries hold up to ${prompt.limit ?? 3} active books. Upgrade to Lire Pro for unlimited books.`;
    case 'maxPdfPages':
      return `Free accounts support PDFs up to ${prompt.limit ?? 25} pages. Upgrade to Lire Pro for up to 150 pages per PDF.`;
    default:
      return 'Upgrade to Lire Pro to unlock unlimited quizzes, Coach chats, flashcards, audio listen mode, and more.';
  }
}

export interface ParsedPayPalReturn {
  action: 'confirm' | 'cancelled' | 'idle';
  subscriptionId?: string;
  orderId?: string;
  cycle: BillingCycle;
}

export function parsePayPalReturnParams(
  params: Record<string, string | string[] | undefined>,
): ParsedPayPalReturn {
  const first = (val: string | string[] | undefined): string | undefined =>
    Array.isArray(val) ? val[0] : val;

  const rawCycle = first(params.cycle);
  const cycle: BillingCycle = rawCycle === 'monthly' ? 'monthly' : 'annual';
  const status = first(params.status);
  const cancel = first(params.cancel);

  if (status === 'cancelled' || status === 'cancel' || cancel === '1' || cancel === 'true') {
    return { action: 'cancelled', cycle };
  }

  const subscriptionId =
    first(params.subscription_id) || first(params.subscriptionId) || first(params.ba_token);
  const orderId = first(params.orderId) || (first(params.PayerID) ? first(params.token) : undefined) || first(params.token);

  if (subscriptionId) {
    return { action: 'confirm', subscriptionId, cycle };
  }
  if (orderId) {
    return { action: 'confirm', orderId, cycle };
  }

  return { action: 'idle', cycle };
}

export function getProPlan(plansResp: BillingPlansResponse | null): PlanDefinition {
  return (
    plansResp?.plans?.find((p) => p.id === 'pro') ||
    DEFAULT_FALLBACK_PLANS.plans[1]
  );
}
