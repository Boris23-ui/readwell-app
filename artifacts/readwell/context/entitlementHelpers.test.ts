import { describe, expect, it } from 'vitest';
import {
  buildDefaultEntitlement,
  formatUpgradeReason,
  getQuotaStatus,
  hasEntitlementFeature,
  parsePayPalReturnParams,
  shouldFetchCoachFlashcards,
} from './entitlementHelpers';

describe('entitlementHelpers', () => {
  it('blocks Coach flashcard fetch for Free/Guest users and unloaded state (zero boot 402)', () => {
    const freeEntitlement = buildDefaultEntitlement('guest_user');
    expect(shouldFetchCoachFlashcards(false, freeEntitlement)).toBe(false);
    expect(shouldFetchCoachFlashcards(true, freeEntitlement)).toBe(false);

    const proEntitlement = {
      ...freeEntitlement,
      tier: 'pro' as const,
      status: 'active',
      features: { ...freeEntitlement.features, sm2Flashcards: true },
    };
    expect(shouldFetchCoachFlashcards(false, proEntitlement)).toBe(false);
    expect(shouldFetchCoachFlashcards(true, proEntitlement)).toBe(true);
    expect(hasEntitlementFeature(proEntitlement, 'sm2Flashcards')).toBe(true);
  });

  it('calculates bounded and unlimited quota status accurately', () => {
    const free = buildDefaultEntitlement('u1');
    free.usage.quizzesGenerated = 5;
    expect(getQuotaStatus(free, 'dailyQuizzes')).toEqual({
      limit: 5,
      used: 5,
      remaining: 0,
      unlimited: false,
      exceeded: true,
    });

    const pro = {
      ...free,
      tier: 'pro' as const,
      limits: { ...free.limits, dailyQuizzes: null },
    };
    expect(getQuotaStatus(pro, 'dailyQuizzes')).toEqual({
      limit: null,
      used: 5,
      remaining: null,
      unlimited: true,
      exceeded: false,
    });
  });

  it('parses PayPal return and cancel query parameters cleanly', () => {
    expect(
      parsePayPalReturnParams({ status: 'cancelled', cycle: 'monthly' }),
    ).toEqual({ action: 'cancelled', cycle: 'monthly' });

    expect(
      parsePayPalReturnParams({ subscription_id: 'I-SUB123', cycle: 'annual' }),
    ).toEqual({ action: 'confirm', subscriptionId: 'I-SUB123', cycle: 'annual' });

    expect(
      parsePayPalReturnParams({ token: 'ORD-999', PayerID: 'PAYER1', cycle: 'monthly' }),
    ).toEqual({ action: 'confirm', orderId: 'ORD-999', cycle: 'monthly' });

    expect(parsePayPalReturnParams({})).toEqual({ action: 'idle', cycle: 'annual' });
  });

  it('formats clear upgrade reasons for gated features', () => {
    expect(formatUpgradeReason({ feature: 'ttsListen' })).toContain('Audio Listen Mode');
    expect(formatUpgradeReason({ feature: 'readAloud' })).toContain('Read Aloud');
    expect(formatUpgradeReason({ feature: 'maxPdfPages', limit: 25 })).toContain('25 pages');
    expect(formatUpgradeReason({ message: 'Server custom message' })).toBe('Server custom message');
  });

  it('gates readAloud behind Lire Pro with backward-compatible tier fallback', () => {
    const free = buildDefaultEntitlement('u1');
    expect(hasEntitlementFeature(free, 'readAloud')).toBe(false);

    const proExplicit = {
      ...free,
      tier: 'pro' as const,
      status: 'active',
      features: { ...free.features, readAloud: true },
    };
    expect(hasEntitlementFeature(proExplicit, 'readAloud')).toBe(true);

    const legacyProWithoutFlag = {
      ...free,
      tier: 'pro' as const,
      status: 'active',
      features: { ...free.features, readAloud: undefined as unknown as boolean },
    };
    expect(hasEntitlementFeature(legacyProWithoutFlag, 'readAloud')).toBe(true);
  });
});
