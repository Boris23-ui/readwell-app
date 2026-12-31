import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { useColors } from '@/hooks/useColors';
import { useEntitlements } from '@/context/EntitlementContext';
import { useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
import { getProPlan, parsePayPalReturnParams } from '@/context/entitlementHelpers';
import {
  ApiRequestError,
  cancelPayPalSubscription,
  confirmPayPalCheckout,
  createPayPalOrder,
  createPayPalSubscription,
  getBaseUrl,
} from '@/utils/api';
import {
  buildMobileBillingBridgeUrls,
  getNativeRedirectUrl,
  parseUrlParams,
} from '@/utils/deepLink';
import { confirmAction, showToast } from '@/utils/alert';
import type { BillingCycle } from '@/types';

const FREE_HIGHLIGHT_KEYS = [
  'billing.freeHighlight1',
  'billing.freeHighlight2',
  'billing.freeHighlight3',
  'billing.freeHighlight4',
  'billing.freeHighlight5',
  'billing.freeHighlight6',
] as const;

const PRO_HIGHLIGHT_KEYS = [
  'billing.proBenefit1',
  'billing.proBenefit2',
  'billing.proBenefit3',
  'billing.proBenefit4',
  'billing.proBenefit5',
] as const;

export default function BillingScreen() {
  const colors = useColors();
  const { languageMeta, isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const { isDark, culturalTheme } = useThemeMode();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    plan?: string;
    cycle?: string;
    status?: string;
    cancel?: string;
    subscription_id?: string;
    subscriptionId?: string;
    orderId?: string;
    token?: string;
    tokenPack?: string;
    ba_token?: string;
    PayerID?: string;
  }>();

  const {
    plansCatalog,
    entitlement,
    isPro,
    isLoading,
    refreshEntitlements,
    refreshPlans,
    applyEntitlementSnapshot,
    getQuota,
  } = useEntitlements();

  const {
    effectiveRole,
    family,
    tokenPacks,
    startTokenCheckout,
    purchaseTokens,
  } = useFamily();
  const [buyingPackId, setBuyingPackId] = useState<string | null>(null);
  const handledTokenReturnRef = useRef<string | null>(null);

  const handleBuyTokenPack = async (packId: string, packName: string, tokens: number) => {
    if (buyingPackId) return;
    setBuyingPackId(packId);
    setNotice(null);
    try {
      const webOrigin =
        Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : null;
      const isHttpOrigin = Boolean(webOrigin && /^https?:\/\//i.test(webOrigin));
      const bridge =
        Platform.OS !== 'web'
          ? buildMobileBillingBridgeUrls({
              serverBaseUrl: getBaseUrl(),
              appRedirectUrl: getNativeRedirectUrl('/billing'),
              params: { tokenPack: packId },
              isTokenCheckout: true,
            })
          : null;

      const session = await startTokenCheckout(
        packId,
        isHttpOrigin
          ? {
              returnUrl: `${webOrigin}/billing?tokenPack=${encodeURIComponent(packId)}&status=success`,
              cancelUrl: `${webOrigin}/billing?tokenPack=${encodeURIComponent(packId)}&cancel=1`,
            }
          : bridge?.returnUrl && bridge?.cancelUrl
          ? { returnUrl: bridge.returnUrl, cancelUrl: bridge.cancelUrl }
          : undefined,
      );

      if (session.mode === 'paypal') {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.location.assign(session.approvalUrl);
          return;
        }
        const authRes = await WebBrowser.openAuthSessionAsync(
          session.approvalUrl,
          bridge?.appRedirectUrl,
        );
        if (authRes.type !== 'success') {
          setNotice({
            kind: 'warning',
            title: 'PayPal checkout cancelled',
            body: 'No payment was taken for the token pack.',
          });
          return;
        }
        let returnedOrderId = session.orderId;
        if (authRes.url) {
          const parsedParams = parseUrlParams(authRes.url);
          if (parsedParams.cancel === '1' || parsedParams.status === 'cancelled') {
            setNotice({
              kind: 'warning',
              title: 'PayPal checkout cancelled',
              body: 'No payment was taken for the token pack.',
            });
            return;
          }
          returnedOrderId =
            parsedParams.token || parsedParams.orderId || session.orderId;
        }
        await purchaseTokens({ packId, paypalOrderId: returnedOrderId });
        setNotice({
          kind: 'success',
          title: `+${tokens} Family Tokens added`,
          body: `${packName} is now available in your Family Token Vault to share with your kids.`,
        });
        showToast(`+${tokens} tokens added!`, 'success');
      } else {
        await purchaseTokens({ packId });
        setNotice({
          kind: 'success',
          title: `+${tokens} Family Tokens added`,
          body: `${packName} is now available in your Family Token Vault to share with your kids. (Test credit added in sandbox mode.)`,
        });
        showToast(`+${tokens} tokens added!`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to purchase tokens right now.';
      setNotice({
        kind: 'error',
        title: 'Token purchase failed',
        body: msg,
      });
    } finally {
      setBuyingPackId(null);
    }
  };

  useEffect(() => {
    const tokenPackId = typeof params.tokenPack === 'string' ? params.tokenPack.trim() : '';
    if (!tokenPackId) return;
    const isCancel = params.cancel === '1' || params.status === 'cancelled';
    const orderId =
      (typeof params.token === 'string' && params.token.trim()) ||
      (typeof params.orderId === 'string' && params.orderId.trim()) ||
      '';
    const returnKey = `${tokenPackId}:${isCancel ? 'cancel' : orderId}`;
    if (handledTokenReturnRef.current === returnKey) return;

    if (isCancel) {
      handledTokenReturnRef.current = returnKey;
      setNotice({
        kind: 'warning',
        title: 'Token checkout cancelled',
        body: 'No payment was taken. Your Family Token Vault was not changed.',
      });
      return;
    }

    if (!orderId) return;
    handledTokenReturnRef.current = returnKey;
    setIsConfirming(true);
    purchaseTokens({ packId: tokenPackId, paypalOrderId: orderId })
      .then(() => {
        const pack = tokenPacks.find((p) => p.id === tokenPackId);
        setNotice({
          kind: 'success',
          title: pack ? `+${pack.tokens} Family Tokens added` : 'Family Tokens added',
          body: 'Your PayPal payment was verified and tokens are ready to share with your kids.',
        });
        showToast('Family tokens added!', 'success');
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Could not verify PayPal token order.';
        setNotice({
          kind: 'error',
          title: 'Token verification pending',
          body: msg,
        });
      })
      .finally(() => {
        setIsConfirming(false);
      });
  }, [params.tokenPack, params.cancel, params.status, params.token, params.orderId, purchaseTokens, tokenPacks]);

  const parsedReturn = parsePayPalReturnParams(params as Record<string, string | undefined>);
  const [cycle, setCycle] = useState<BillingCycle>(parsedReturn.cycle);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [notice, setNotice] = useState<{
    kind: 'info' | 'success' | 'warning' | 'error';
    title: string;
    body: string;
  } | null>(null);
  const handledReturnKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (params.cycle === 'monthly' || params.cycle === 'annual') {
      setCycle(params.cycle);
    }
  }, [params.cycle]);

  useEffect(() => {
    refreshPlans().catch(() => {});
    refreshEntitlements().catch(() => {});
  }, [refreshPlans, refreshEntitlements]);

  useEffect(() => {
    const returnKey = `${parsedReturn.action}:${parsedReturn.subscriptionId || ''}:${parsedReturn.orderId || ''}`;
    if (handledReturnKeyRef.current === returnKey) return;

    if (parsedReturn.action === 'cancelled') {
      handledReturnKeyRef.current = returnKey;
      setNotice({
        kind: 'warning',
        title: 'PayPal checkout cancelled',
        body: 'No payment was taken. You remain on your current plan and can upgrade anytime.',
      });
      return;
    }

    if (parsedReturn.action === 'confirm' && (parsedReturn.subscriptionId || parsedReturn.orderId)) {
      handledReturnKeyRef.current = returnKey;
      setIsConfirming(true);
      confirmPayPalCheckout({
        subscriptionId: parsedReturn.subscriptionId,
        orderId: parsedReturn.orderId,
        billingCycle: parsedReturn.cycle,
      })
        .then((snapshot) => {
          applyEntitlementSnapshot(snapshot);
          setNotice({
            kind: 'success',
            title: 'Lire Pro is active',
            body: 'Your PayPal payment was verified server-side and all Pro features are now unlocked.',
          });
          showToast('Welcome to Lire Pro!', 'success');
        })
        .catch((err) => {
          const msg =
            err instanceof ApiRequestError
              ? err.message
              : 'Could not verify PayPal payment status yet.';
          setNotice({
            kind: 'error',
            title: 'Payment verification pending',
            body: msg,
          });
        })
        .finally(() => {
          setIsConfirming(false);
        });
    }
  }, [
    parsedReturn.action,
    parsedReturn.subscriptionId,
    parsedReturn.orderId,
    parsedReturn.cycle,
    applyEntitlementSnapshot,
  ]);

  const proPlan = getProPlan(plansCatalog);
  const monthlyPrice = proPlan.monthlyPrice ?? 4.99;
  const annualPrice = proPlan.annualPrice ?? 47.88;
  const annualMonthly = proPlan.annualMonthlyEquivalent ?? 3.99;
  const savingsPercent = proPlan.savingsPercent ?? 20;

  const quizQuota = getQuota('dailyQuizzes');
  const coachQuota = getQuota('dailyCoachMessages');
  const extractQuota = getQuota('dailyExtracts');

  const handleCheckout = async () => {
    setIsSubmitting(true);
    setNotice(null);

    try {
      const webOrigin =
        Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : null;
      const isHttpOrigin = Boolean(webOrigin && /^https?:\/\//i.test(webOrigin));
      const bridge =
        Platform.OS !== 'web'
          ? buildMobileBillingBridgeUrls({
              serverBaseUrl: getBaseUrl(),
              appRedirectUrl: getNativeRedirectUrl('/billing'),
              params: { plan: 'pro', cycle },
            })
          : null;

      const payload = {
        billingCycle: cycle,
        ...(isHttpOrigin
          ? {
              returnUrl: `${webOrigin}/billing?plan=pro&cycle=${cycle}`,
              cancelUrl: `${webOrigin}/billing?plan=pro&cycle=${cycle}&status=cancelled`,
            }
          : bridge?.returnUrl && bridge?.cancelUrl
          ? { returnUrl: bridge.returnUrl, cancelUrl: bridge.cancelUrl }
          : {}),
      };

      let session;
      try {
        session = await createPayPalSubscription(payload);
      } catch (err) {
        if (
          err instanceof ApiRequestError &&
          err.code !== 'BILLING_NOT_CONFIGURED' &&
          err.status !== 503
        ) {
          session = await createPayPalOrder(payload);
        } else {
          throw err;
        }
      }

      if (!session.approvalUrl) {
        throw new Error('PayPal did not return an approval URL.');
      }

      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.location.assign(session.approvalUrl);
        return;
      }

      const result = await WebBrowser.openAuthSessionAsync(
        session.approvalUrl,
        bridge?.appRedirectUrl,
      );
      if (result.type === 'success' && result.url) {
        try {
          const parsedParams = parseUrlParams(result.url);
          const nativeReturn = parsePayPalReturnParams({
            cycle,
            status: parsedParams.status,
            cancel: parsedParams.cancel,
            subscription_id: parsedParams.subscription_id,
            subscriptionId: parsedParams.subscriptionId,
            orderId: parsedParams.orderId,
            token: parsedParams.token,
            ba_token: parsedParams.ba_token,
            PayerID: parsedParams.PayerID,
          });
          if (nativeReturn.action === 'confirm') {
            const snapshot = await confirmPayPalCheckout({
              subscriptionId: nativeReturn.subscriptionId || session.subscriptionId,
              orderId: nativeReturn.orderId || session.orderId,
              billingCycle: cycle,
            });
            applyEntitlementSnapshot(snapshot);
            setNotice({
              kind: 'success',
              title: 'Lire Pro is active',
              body: 'Your PayPal payment has been verified and Pro features are unlocked.',
            });
          } else if (nativeReturn.action === 'cancelled') {
            setNotice({
              kind: 'warning',
              title: 'PayPal checkout cancelled',
              body: 'No payment was processed.',
            });
          }
        } catch {
          await refreshEntitlements();
        }
      }
    } catch (err) {
      if (err instanceof ApiRequestError && (err.code === 'BILLING_NOT_CONFIGURED' || err.status === 503)) {
        setNotice({
          kind: 'warning',
          title: 'PayPal checkout is not configured on this server',
          body: 'Server-side PayPal Business credentials are not configured in this environment yet. Free reading features remain available, and Pro is never activated without verified payment.',
        });
      } else {
        const message =
          err instanceof Error ? err.message : 'Unable to start PayPal checkout right now.';
        setNotice({
          kind: 'error',
          title: 'Checkout error',
          body: message,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelSubscription = async () => {
    const confirmed = await confirmAction({
      title: 'Cancel Lire Pro?',
      message:
        'Your Pro features remain active until the end of your current billing period. You will return to Lire Free afterward.',
      confirmText: 'Cancel Subscription',
      cancelText: 'Keep Pro',
      destructive: true,
    });
    if (!confirmed) return;

    setIsCancelling(true);
    setNotice(null);
    try {
      const updated = await cancelPayPalSubscription('User requested cancellation via Lire app');
      applyEntitlementSnapshot(updated);
      setNotice({
        kind: 'info',
        title: 'Subscription cancellation scheduled',
        body: updated.currentPeriodEnd
          ? `Pro access remains active until ${new Date(updated.currentPeriodEnd).toLocaleDateString()}.`
          : 'Your subscription has been cancelled.',
      });
      showToast('Subscription updated', 'info');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not cancel subscription right now.';
      setNotice({
        kind: 'error',
        title: 'Cancellation failed',
        body: msg,
      });
    } finally {
      setIsCancelling(false);
    }
  };

  const topPad = Platform.OS === 'web' ? 20 : insets.top + 10;
  const botPad = Platform.OS === 'web' ? 36 : insets.bottom + 20;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientArtBackdrop
        source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
        opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'utility')}
        height={420}
      />
      <View
        style={[
          styles.header,
          {
            paddingTop: topPad,
            borderBottomColor: colors.border,
            backgroundColor: `${colors.background}D8`,
          },
        ]}
      >
        <TouchableOpacity
          testID="billing-back-btn"
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(tabs)/profile');
            }
          }}
          style={styles.backBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>
          {t('billing.headerTitle')}
        </Text>
        <View style={{ width: 32 }} />
      </View>

      <ScrollView
        style={{ flex: 1, backgroundColor: 'transparent' }}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: botPad }]}
        showsVerticalScrollIndicator={false}
      >
        <EditorialRoleBar
          sectionLabel={
            effectiveRole === 'parent'
              ? t('billing.sectionParent')
              : effectiveRole === 'kid'
                ? t('billing.sectionKid')
                : t('billing.sectionIndividual')
          }
          themePickerTestID="billing-theme-picker-btn"
        />

        {isConfirming && (
          <View style={[styles.noticeCard, { backgroundColor: colors.card, borderColor: colors.primary }]}>
            <ActivityIndicator color={colors.primary} size="small" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.noticeTitle, { color: colors.foreground }, dirStyle]}>
                {t('billing.verifyingPaypal')}
              </Text>
              <Text style={[styles.noticeBody, { color: colors.mutedForeground }, dirStyle]}>
                {t('billing.confirmingPaypal')}
              </Text>
            </View>
          </View>
        )}

        {notice && (
          <View
            testID="billing-notice"
            style={[
              styles.noticeCard,
              {
                backgroundColor: colors.card,
                borderColor:
                  notice.kind === 'success'
                    ? colors.sageDeep
                    : notice.kind === 'error'
                    ? colors.destructive
                    : notice.kind === 'warning'
                    ? colors.honeyDeep
                    : colors.primary,
              },
            ]}
          >
            <Feather
              name={
                notice.kind === 'success'
                  ? 'check-circle'
                  : notice.kind === 'error'
                  ? 'alert-circle'
                  : notice.kind === 'warning'
                  ? 'alert-triangle'
                  : 'info'
              }
              size={18}
              color={
                notice.kind === 'success'
                  ? colors.sageDeep
                  : notice.kind === 'error'
                  ? colors.destructive
                  : notice.kind === 'warning'
                  ? colors.honeyDeep
                  : colors.primary
              }
            />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.noticeTitle, { color: colors.foreground }]}>{notice.title}</Text>
              <Text style={[styles.noticeBody, { color: colors.mutedForeground }]}>{notice.body}</Text>
            </View>
          </View>
        )}

        {effectiveRole === 'kid' ? (
          <View
            testID="billing-kid-managed-card"
            style={[
              styles.card,
              {
                backgroundColor: `${colors.card}F0`,
                borderColor: `${colors.sageDeep}66`,
                borderRadius: colors.radius,
                shadowColor: colors.shadow,
                alignItems: 'center',
                paddingVertical: 28,
              },
            ]}
          >
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: 24,
                backgroundColor: `${colors.sage}28`,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Feather name="shield" size={22} color={colors.sageDeep} />
            </View>
            <Text style={[styles.familyTokensTitle, { color: colors.foreground, textAlign: 'center' }, dirStyle]}>
              Managed by Your Parent
            </Text>
            <Text style={[styles.noticeBody, { color: colors.mutedForeground, textAlign: 'center' }, dirStyle]}>
              Your books, tokens, and reading quests are shared directly from your parent&apos;s Family Salon. No purchase is needed on your account.
            </Text>
            <TouchableOpacity
              testID="billing-kid-back-btn"
              onPress={() => router.replace('/(tabs)')}
              style={[styles.paypalBtn, { backgroundColor: colors.sageDeep, marginTop: 6, width: '100%' }]}
              activeOpacity={0.85}
            >
              <Text style={[styles.paypalBtnText, { color: '#FFFFFF' }]}>Back to Quests</Text>
            </TouchableOpacity>
          </View>
        ) : (
        <>
        {/* Family Book Tokens (Parent Mode) */}
        {effectiveRole === 'parent' && (
          <View
            testID="billing-family-tokens-card"
            style={[
              styles.card,
              {
                backgroundColor: `${colors.card}F0`,
                borderColor: `${colors.honeyDeep}77`,
                borderRadius: colors.radius,
                shadowColor: colors.shadow,
              },
            ]}
          >
            <View style={styles.planTopRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Feather name="disc" size={17} color={colors.honeyDeep} />
                <Text style={[styles.familyTokensTitle, { color: colors.foreground }, dirStyle]}>
                  {t('billing.familyBookTokens')}
                </Text>
              </View>
              <View
                style={[styles.tierPill, { backgroundColor: `${colors.honey}33` }]}
              >
                <Text style={[styles.tierPillText, { color: colors.honeyDeep }]}>
                  {t('billing.inVaultUpper', { count: family?.tokenBalance ?? 0 })}
                </Text>
              </View>
            </View>
            <Text style={[styles.noticeBody, { color: colors.mutedForeground }, dirStyle]}>
              {t('tokens.subtitle')}
            </Text>
            <View style={styles.tokenPacksList}>
              {(tokenPacks || []).map((pack) => {
                const isBusy = buyingPackId === pack.id;
                return (
                  <View
                    key={pack.id}
                    style={[
                      styles.tokenPackRow,
                      {
                        backgroundColor: colors.background,
                        borderColor: pack.badge ? colors.honeyDeep : colors.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={[styles.tokenPackName, { color: colors.foreground }]}>
                          {pack.name}
                        </Text>
                        {pack.badge && (
                          <View style={[styles.savePill, { backgroundColor: `${colors.honey}38` }]}>
                            <Text style={[styles.savePillText, { color: colors.honeyDeep }]}>
                              {pack.badge}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.tokenPackMeta, { color: colors.mutedForeground }]}>
                        {pack.tokens} tokens · {pack.description}
                      </Text>
                    </View>
                    <TouchableOpacity
                      testID={`billing-buy-token-${pack.id}`}
                      onPress={() => handleBuyTokenPack(pack.id, pack.name, pack.tokens)}
                      disabled={Boolean(buyingPackId)}
                      style={[
                        styles.tokenPackBtn,
                        { backgroundColor: pack.badge ? colors.honey : colors.secondary },
                      ]}
                      activeOpacity={0.85}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color={pack.badge ? '#1F1C18' : colors.foreground} />
                      ) : (
                        <Text style={[styles.tokenPackBtnText, { color: pack.badge ? '#1F1C18' : colors.foreground }]}>
                          ${pack.priceUsd.toFixed(2)}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Current Plan & Quota Card */}
        <View
          testID="billing-current-plan-card"
          style={[
            styles.card,
            {
              backgroundColor: `${colors.card}F0`,
              borderRadius: colors.radius,
              borderColor: isPro ? `${colors.honeyDeep}88` : colors.border,
              shadowColor: colors.shadow,
            },
          ]}
        >
          <View style={styles.planTopRow}>
            <View
              style={[
                styles.tierPill,
                { backgroundColor: isPro ? `${colors.honey}33` : colors.muted },
              ]}
            >
              <Feather
                name={isPro ? 'award' : 'book-open'}
                size={13}
                color={isPro ? colors.honeyDeep : colors.mutedForeground}
              />
              <Text
                style={[
                  styles.tierPillText,
                  { color: isPro ? colors.honeyDeep : colors.mutedForeground },
                ]}
              >
                {isPro ? 'LIRE PRO' : 'LIRE FREE'}
              </Text>
            </View>
            {isLoading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={[styles.statusMeta, { color: colors.mutedForeground }]}>
                {isPro
                  ? entitlement.cancelAtPeriodEnd
                    ? t('billing.cancelsPeriodEnd')
                    : `${t('profile.activeUpper')} (${entitlement.billingCycle || 'pro'})`
                  : t('billing.defaultFreePlan')}
              </Text>
            )}
          </View>

          {isPro && entitlement.currentPeriodEnd && (
            <Text style={[styles.periodText, { color: colors.mutedForeground }]}>
              {entitlement.cancelAtPeriodEnd ? t('billing.cancelsPeriodEnd') : t('profile.activeUpper')}{' · '}
              {new Date(entitlement.currentPeriodEnd).toLocaleDateString(languageMeta.locale)}
            </Text>
          )}

          <View style={styles.usageGrid}>
            <View style={[styles.usageCell, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <Text style={[styles.usageValue, { color: colors.foreground }]}>
                {quizQuota.unlimited ? t('billing.unlimited') : `${quizQuota.used}/${quizQuota.limit}`}
              </Text>
              <Text style={[styles.usageLabel, { color: colors.mutedForeground }]}>{t('billing.quizzesToday')}</Text>
            </View>
            <View style={[styles.usageCell, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <Text style={[styles.usageValue, { color: colors.foreground }]}>
                {coachQuota.unlimited ? t('billing.unlimited') : `${coachQuota.used}/${coachQuota.limit}`}
              </Text>
              <Text style={[styles.usageLabel, { color: colors.mutedForeground }]}>{t('billing.coachChats')}</Text>
            </View>
            <View style={[styles.usageCell, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <Text style={[styles.usageValue, { color: colors.foreground }]}>
                {extractQuota.unlimited ? t('billing.unlimited') : `${extractQuota.used}/${extractQuota.limit}`}
              </Text>
              <Text style={[styles.usageLabel, { color: colors.mutedForeground }]}>URL / OCR</Text>
            </View>
          </View>
        </View>

        {!isPro && (
          <View
            testID="billing-try-local-ai-card"
            style={[
              styles.localAiBannerCard,
              { backgroundColor: `${colors.sageDeep}12`, borderColor: `${colors.sageDeep}45` },
            ]}
          >
            <View style={[styles.localAiBannerIcon, { backgroundColor: `${colors.sageDeep}20` }]}>
              <Feather name="cpu" size={18} color={colors.sageDeep} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.localAiBannerTitle, { color: colors.foreground }, dirStyle]}>
                {t('billing.localAiBannerTitle')}
              </Text>
              <Text style={[styles.localAiBannerSub, { color: colors.mutedForeground }, dirStyle]}>
                {t('billing.localAiBannerSub')}
              </Text>
            </View>
            <TouchableOpacity
              testID="billing-try-local-ai-btn"
              onPress={() => router.push('/(tabs)/profile?openLocalAi=1' as any)}
              style={[styles.localAiBannerBtn, { backgroundColor: colors.sageDeep }]}
              activeOpacity={0.85}
            >
              <Text style={styles.localAiBannerBtnText}>{t('billing.setUpLocalAi')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Billing Cycle Toggle */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
            {t('billing.chooseCycle')}
          </Text>
          <Text style={[styles.sectionSub, { color: colors.mutedForeground }]}>
            {t('billing.chooseCycleSub')}
          </Text>
        </View>

        <View
          style={[
            styles.cycleToggle,
            { backgroundColor: colors.muted, borderColor: colors.border },
          ]}
        >
          <TouchableOpacity
            testID="billing-cycle-monthly"
            onPress={() => setCycle('monthly')}
            style={[
              styles.cycleOption,
              cycle === 'monthly' && { backgroundColor: colors.card },
            ]}
            activeOpacity={0.85}
          >
            <Text
              style={[
                styles.cycleOptionTitle,
                { color: cycle === 'monthly' ? colors.foreground : colors.mutedForeground },
              ]}
            >
              {t('billing.monthly')}
            </Text>
            <Text
              style={[
                styles.cycleOptionPrice,
                { color: cycle === 'monthly' ? colors.primary : colors.mutedForeground },
              ]}
            >
              ${monthlyPrice.toFixed(2)} / month
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="billing-cycle-annual"
            onPress={() => setCycle('annual')}
            style={[
              styles.cycleOption,
              cycle === 'annual' && { backgroundColor: colors.card },
            ]}
            activeOpacity={0.85}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text
                style={[
                  styles.cycleOptionTitle,
                  { color: cycle === 'annual' ? colors.foreground : colors.mutedForeground },
                ]}
              >
                {t('billing.annual')}
              </Text>
              <View style={[styles.savePill, { backgroundColor: `${colors.sage}33` }]}>
                <Text style={[styles.savePillText, { color: colors.sageDeep }]}>
                  {t('billing.savePercent', { percent: savingsPercent })}
                </Text>
              </View>
            </View>
            <Text
              style={[
                styles.cycleOptionPrice,
                { color: cycle === 'annual' ? colors.primary : colors.mutedForeground },
              ]}
            >
              ${annualMonthly.toFixed(2)}/mo (${annualPrice.toFixed(2)}/yr)
            </Text>
          </TouchableOpacity>
        </View>

        {/* Plan Comparison Cards */}
        <View style={styles.plansRow}>
          {/* Pro Plan */}
          <View
            style={[
              styles.planCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.honeyDeep,
                shadowColor: colors.shadow,
              },
            ]}
          >
            <View style={styles.planHeaderRow}>
              <Text style={[styles.planName, { color: colors.foreground }]}>Lire Pro</Text>
              <View style={[styles.recommendedPill, { backgroundColor: `${colors.honey}33` }]}>
                <Text style={[styles.recommendedText, { color: colors.honeyDeep }]}>
                  {t('billing.mostPopular')}
                </Text>
              </View>
            </View>
            <View style={styles.priceLine}>
              <Text style={[styles.priceBig, { color: colors.foreground }]}>
                ${cycle === 'annual' ? annualMonthly.toFixed(2) : monthlyPrice.toFixed(2)}
              </Text>
              <Text style={[styles.priceUnit, { color: colors.mutedForeground }]}>
                {t('billing.perMonth')}{cycle === 'annual' ? ` ($${annualPrice.toFixed(2)})` : ''}
              </Text>
            </View>

            <View style={styles.featureList}>
              {PRO_HIGHLIGHT_KEYS.map((key) => (
                <View key={key} style={styles.featureRow}>
                  <Feather name="check" size={14} color={colors.sageDeep} />
                  <Text style={[styles.featureText, { color: colors.foreground }, dirStyle]}>{t(key)}</Text>
                </View>
              ))}
            </View>

            {!isPro ? (
              <TouchableOpacity
                testID="billing-checkout-btn"
                onPress={handleCheckout}
                disabled={isSubmitting}
                style={[styles.paypalBtn, { backgroundColor: colors.honey }]}
                activeOpacity={0.85}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#1F1C18" />
                ) : (
                  <>
                    <Feather name="lock" size={16} color="#1F1C18" />
                    <Text style={styles.paypalBtnText}>
                      {t('billing.continueWithPaypal', {
                        price: cycle === 'annual' ? `$${annualPrice.toFixed(2)}/yr` : `$${monthlyPrice.toFixed(2)}/mo`,
                      })}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            ) : !entitlement.cancelAtPeriodEnd ? (
              <TouchableOpacity
                testID="billing-cancel-btn"
                onPress={handleCancelSubscription}
                disabled={isCancelling}
                style={[styles.cancelSubBtn, { borderColor: colors.destructive }]}
                activeOpacity={0.8}
              >
                {isCancelling ? (
                  <ActivityIndicator size="small" color={colors.destructive} />
                ) : (
                  <Text style={[styles.cancelSubBtnText, { color: colors.destructive }]}>
                    {t('billing.cancelSubscription')}
                  </Text>
                )}
              </TouchableOpacity>
            ) : (
              <View style={[styles.cancelledBadge, { backgroundColor: colors.muted }]}>
                <Text style={[styles.cancelledBadgeText, { color: colors.mutedForeground }]}>
                  {t('billing.cancellationScheduled')}
                </Text>
              </View>
            )}

            <Text style={[styles.paypalFootnote, { color: colors.mutedForeground }]}>
              PayPal · {plansCatalog.environment}
            </Text>
          </View>

          {/* Free Plan */}
          <View
            style={[
              styles.planCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                shadowColor: colors.shadow,
              },
            ]}
          >
            <Text style={[styles.planName, { color: colors.foreground }]}>Lire Free</Text>
            <View style={styles.priceLine}>
              <Text style={[styles.priceBig, { color: colors.foreground }]}>$0</Text>
              <Text style={[styles.priceUnit, { color: colors.mutedForeground }]}>{t('billing.perForever')}</Text>
            </View>
            <View style={styles.featureList}>
              {FREE_HIGHLIGHT_KEYS.map((key) => (
                <View key={key} style={styles.featureRow}>
                  <Feather name="check" size={14} color={colors.mutedForeground} />
                  <Text style={[styles.featureText, { color: colors.mutedForeground }, dirStyle]}>{t(key)}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>
        </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
  },
  scrollContent: {
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
    padding: 20,
    gap: 18,
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 14,
  },
  noticeTitle: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  noticeBody: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    lineHeight: 19,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 18,
    gap: 12,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 3,
  },
  planTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  tierPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  tierPillText: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.8,
  },
  statusMeta: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  periodText: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
  },
  usageGrid: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  usageCell: {
    flex: 1,
    minWidth: 95,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 2,
  },
  usageValue: {
    fontSize: 16,
    fontFamily: 'Newsreader_700Bold',
  },
  usageLabel: {
    fontSize: 11.5,
    fontFamily: 'Inter_500Medium',
  },
  localAiBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    borderWidth: 1.5,
    borderRadius: 18,
    padding: 14,
  },
  localAiBannerIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  localAiBannerTitle: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  localAiBannerSub: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 17,
  },
  localAiBannerBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  localAiBannerBtnText: {
    color: '#FFFDF8',
    fontSize: 12.5,
    fontFamily: 'Inter_700Bold',
  },
  sectionHeader: {
    gap: 4,
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 22,
    fontFamily: 'Newsreader_700Bold',
  },
  sectionSub: {
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 19,
  },
  cycleToggle: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  cycleOption: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
    gap: 3,
  },
  cycleOptionTitle: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  cycleOptionPrice: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  savePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  savePillText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
  },
  plansRow: {
    gap: 16,
  },
  planCard: {
    borderRadius: 22,
    borderWidth: 2,
    padding: 20,
    gap: 14,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 3,
  },
  planHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  planName: {
    fontSize: 22,
    fontFamily: 'Newsreader_700Bold',
  },
  recommendedPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  recommendedText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.7,
  },
  priceLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flexWrap: 'wrap',
  },
  priceBig: {
    fontSize: 32,
    fontFamily: 'Newsreader_700Bold',
  },
  priceUnit: {
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
  },
  featureList: {
    gap: 9,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  featureText: {
    flex: 1,
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 19,
  },
  paypalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    paddingHorizontal: 18,
    borderRadius: 14,
    marginTop: 4,
  },
  paypalBtnText: {
    color: '#1F1C18',
    fontSize: 14.5,
    fontFamily: 'Inter_700Bold',
    textAlign: 'center',
  },
  cancelSubBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  cancelSubBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  cancelledBadge: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelledBadgeText: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  paypalFootnote: {
    fontSize: 11.5,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
  },
  familyTokensTitle: {
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
  },
  tokenPacksList: {
    gap: 10,
    marginTop: 2,
  },
  tokenPackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    padding: 12,
  },
  tokenPackName: {
    fontSize: 14.5,
    fontFamily: 'Inter_700Bold',
  },
  tokenPackMeta: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    lineHeight: 16,
  },
  tokenPackBtn: {
    minWidth: 74,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenPackBtnText: {
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
});
