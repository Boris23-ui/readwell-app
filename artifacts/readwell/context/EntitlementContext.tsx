import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import type {
  BillingPlansResponse,
  EntitlementFeatureKey,
  EntitlementSnapshot,
  UpgradePromptContext,
} from '@/types';
import {
  fetchBillingPlans,
  fetchEntitlements,
  setUpgradeRequiredHandler,
  type UpgradeRequiredPayload,
} from '@/utils/api';
import {
  buildDefaultEntitlement,
  DEFAULT_FALLBACK_PLANS,
  getQuotaStatus,
  hasEntitlementFeature,
  type QuotaStatus,
  type TrackedQuotaKey,
} from './entitlementHelpers';

interface EntitlementContextType {
  plansCatalog: BillingPlansResponse;
  entitlement: EntitlementSnapshot;
  isLoading: boolean;
  isLoaded: boolean;
  isPro: boolean;
  upgradePrompt: UpgradePromptContext;
  refreshEntitlements: () => Promise<EntitlementSnapshot | null>;
  refreshPlans: () => Promise<void>;
  applyEntitlementSnapshot: (snapshot: EntitlementSnapshot) => void;
  hasFeature: (feature: EntitlementFeatureKey) => boolean;
  getQuota: (key: TrackedQuotaKey) => QuotaStatus;
  openUpgradeModal: (context?: Omit<UpgradePromptContext, 'visible'>) => void;
  closeUpgradeModal: () => void;
}

const EntitlementContext = createContext<EntitlementContextType | null>(null);

export function EntitlementProvider({ children }: { children: React.ReactNode }) {
  const { user, isGuest, loading: authLoading } = useAuth();
  const effectiveUserId = user?.uid || (isGuest ? 'guest_user' : 'guest_user');

  const [plansCatalog, setPlansCatalog] = useState<BillingPlansResponse>(DEFAULT_FALLBACK_PLANS);
  const [entitlement, setEntitlement] = useState<EntitlementSnapshot>(() =>
    buildDefaultEntitlement(effectiveUserId),
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isLoaded, setIsLoaded] = useState(false);
  const [upgradePrompt, setUpgradePrompt] = useState<UpgradePromptContext>({ visible: false });

  const openUpgradeModal = useCallback((context: Omit<UpgradePromptContext, 'visible'> = {}) => {
    setUpgradePrompt({
      visible: true,
      feature: context.feature,
      limit: context.limit,
      used: context.used,
      message: context.message,
    });
  }, []);

  const closeUpgradeModal = useCallback(() => {
    setUpgradePrompt({ visible: false });
  }, []);

  useEffect(() => {
    const handleGlobalUpgrade = (payload: UpgradeRequiredPayload) => {
      openUpgradeModal({
        feature: payload.feature,
        limit: payload.limit,
        used: payload.used,
        message: payload.message,
      });
    };
    setUpgradeRequiredHandler(handleGlobalUpgrade);
    return () => {
      setUpgradeRequiredHandler(null);
    };
  }, [openUpgradeModal]);

  const refreshPlans = useCallback(async () => {
    try {
      const data = await fetchBillingPlans();
      if (data && Array.isArray(data.plans)) {
        setPlansCatalog(data);
      }
    } catch {
      // Keep fallback plans catalog silently if API is unreachable
    }
  }, []);

  const refreshEntitlements = useCallback(async (): Promise<EntitlementSnapshot | null> => {
    try {
      const snapshot = await fetchEntitlements(effectiveUserId);
      if (snapshot && snapshot.tier) {
        setEntitlement(snapshot);
        return snapshot;
      }
    } catch {
      // Fall back to default free snapshot silently so offline/local boot stays clean
      setEntitlement((prev) =>
        prev.userId === effectiveUserId ? prev : buildDefaultEntitlement(effectiveUserId),
      );
    } finally {
      setIsLoading(false);
      setIsLoaded(true);
    }
    return null;
  }, [effectiveUserId]);

  useEffect(() => {
    if (authLoading) return;
    let mounted = true;
    setIsLoading(true);
    Promise.allSettled([refreshEntitlements(), refreshPlans()]).finally(() => {
      if (mounted) {
        setIsLoading(false);
        setIsLoaded(true);
      }
    });
    return () => {
      mounted = false;
    };
  }, [authLoading, effectiveUserId, refreshEntitlements, refreshPlans]);

  const applyEntitlementSnapshot = useCallback((snapshot: EntitlementSnapshot) => {
    setEntitlement(snapshot);
    setIsLoaded(true);
  }, []);

  const hasFeature = useCallback(
    (feature: EntitlementFeatureKey) => hasEntitlementFeature(entitlement, feature),
    [entitlement],
  );

  const getQuota = useCallback(
    (key: TrackedQuotaKey) => getQuotaStatus(entitlement, key),
    [entitlement],
  );

  const isPro = entitlement.tier === 'pro';

  return (
    <EntitlementContext.Provider
      value={{
        plansCatalog,
        entitlement,
        isLoading,
        isLoaded,
        isPro,
        upgradePrompt,
        refreshEntitlements,
        refreshPlans,
        applyEntitlementSnapshot,
        hasFeature,
        getQuota,
        openUpgradeModal,
        closeUpgradeModal,
      }}
    >
      {children}
    </EntitlementContext.Provider>
  );
}

export function useEntitlements() {
  const ctx = useContext(EntitlementContext);
  if (!ctx) {
    throw new Error('useEntitlements must be used within an EntitlementProvider');
  }
  return ctx;
}
