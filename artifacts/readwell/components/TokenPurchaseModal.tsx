import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { useColors } from '@/hooks/useColors';
import { useFamily } from '@/context/FamilyContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { APP_ART } from '@/constants/appArt';
import { getBaseUrl } from '@/utils/api';
import {
  buildMobileBillingBridgeUrls,
  getNativeRedirectUrl,
  parseUrlParams,
} from '@/utils/deepLink';
import type { FamilyTokenPack } from '@/types';

const FALLBACK_PACKS: FamilyTokenPack[] = [
  {
    id: 'starter_15',
    name: 'Starter Pack',
    tokens: 15,
    priceUsd: 2.99,
    description: 'Great for 3–5 picture or chapter books',
  },
  {
    id: 'family_40',
    name: 'Family Pack',
    tokens: 40,
    priceUsd: 6.99,
    badge: 'Popular',
    description: 'Share across siblings with bonus reading rewards',
  },
  {
    id: 'scholar_100',
    name: 'Scholar Vault',
    tokens: 100,
    priceUsd: 14.99,
    badge: 'Best Value',
    description: 'A full season of books, quizzes & rewards',
  },
];

export interface TokenPurchaseModalProps {
  visible: boolean;
  onClose: () => void;
}

export function TokenPurchaseModal({ visible, onClose }: TokenPurchaseModalProps) {
  const colors = useColors();
  const { family, tokenPacks, startTokenCheckout, purchaseTokens } = useFamily();
  const { plansCatalog } = useEntitlements();

  const [buyingPackId, setBuyingPackId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    packName: string;
    tokens: number;
    isSandbox: boolean;
  } | null>(null);

  useEffect(() => {
    if (visible) {
      setError(null);
      setSuccessInfo(null);
      setBuyingPackId(null);
    }
  }, [visible]);

  const packs =
    Array.isArray(tokenPacks) && tokenPacks.length > 0 ? tokenPacks : FALLBACK_PACKS;
  const vaultBalance = family?.tokenBalance ?? 0;
  const isSandboxMode = !plansCatalog?.paypalConfigured;

  const handleBuyPack = async (pack: FamilyTokenPack) => {
    if (buyingPackId) return;
    setError(null);
    setSuccessInfo(null);
    setBuyingPackId(pack.id);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }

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
              params: { tokenPack: pack.id },
              isTokenCheckout: true,
            })
          : null;

      const session = await startTokenCheckout(
        pack.id,
        isHttpOrigin
          ? {
              returnUrl: `${webOrigin}/billing?tokenPack=${encodeURIComponent(pack.id)}&status=success`,
              cancelUrl: `${webOrigin}/billing?tokenPack=${encodeURIComponent(pack.id)}&cancel=1`,
            }
          : bridge?.returnUrl && bridge?.cancelUrl
          ? { returnUrl: bridge.returnUrl, cancelUrl: bridge.cancelUrl }
          : undefined,
      );

      if (session.mode === 'paypal') {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          onClose();
          window.location.assign(session.approvalUrl);
          return;
        }
        const authRes = await WebBrowser.openAuthSessionAsync(
          session.approvalUrl,
          bridge?.appRedirectUrl,
        );
        if (authRes.type !== 'success') {
          setError('PayPal checkout was cancelled. No charge was made.');
          return;
        }
        let returnedOrderId = session.orderId;
        if (authRes.url) {
          const parsedParams = parseUrlParams(authRes.url);
          if (parsedParams.cancel === '1' || parsedParams.status === 'cancelled') {
            setError('PayPal checkout was cancelled. No charge was made.');
            return;
          }
          returnedOrderId =
            parsedParams.token || parsedParams.orderId || session.orderId;
        }
        await purchaseTokens({ packId: pack.id, paypalOrderId: returnedOrderId });
        setSuccessInfo({
          packName: pack.name,
          tokens: pack.tokens,
          isSandbox: false,
        });
      } else {
        await purchaseTokens({ packId: pack.id });
        setSuccessInfo({
          packName: pack.name,
          tokens: pack.tokens,
          isSandbox: true,
        });
      }

      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to add tokens right now. Please try again.');
    } finally {
      setBuyingPackId(null);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              shadowColor: colors.shadowDeep,
            },
          ]}
          onPress={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <View style={styles.header}>
            <View style={{ width: 46, height: 46, borderRadius: 14, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: `${colors.honeyDeep}55`, marginRight: 10 }}>
              <Image source={APP_ART.tokenVault} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.eyebrow, { color: colors.honeyDeep }]}>
                FAMILY TOKEN VAULT
              </Text>
              <Text style={[styles.title, { color: colors.foreground }]}>
                Buy Reading Tokens
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              accessibilityLabel="Close token store"
              style={[styles.closeBtn, { backgroundColor: colors.muted }]}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Feather name="x" size={18} color={colors.foreground} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            Buy reading tokens and share them with your kids to unlock books & AI quizzes.
          </Text>

          {/* Current Balance Pill */}
          <View
            style={[
              styles.balanceCard,
              { backgroundColor: colors.cardFelt, borderColor: `${colors.honey}77` },
            ]}
          >
            <View style={[styles.coinIconWrap, { backgroundColor: `${colors.honey}44` }]}>
              <Feather name="disc" size={18} color={colors.honeyDeep} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.balanceLabel, { color: colors.mutedForeground }]}>
                Current Vault Balance
              </Text>
              <Text style={[styles.balanceValue, { color: colors.foreground }]}>
                {vaultBalance} {vaultBalance === 1 ? 'Token' : 'Tokens'}
              </Text>
            </View>
          </View>

          {successInfo && (
            <View
              testID="token-purchase-success"
              style={[
                styles.feedbackCard,
                {
                  backgroundColor: 'rgba(34, 197, 94, 0.1)',
                  borderColor: 'rgba(34, 197, 94, 0.35)',
                },
              ]}
            >
              <Feather name="check-circle" size={18} color="#16A34A" />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.feedbackTitle, { color: colors.foreground }]}>
                  +{successInfo.tokens} tokens added!
                </Text>
                <Text style={[styles.feedbackSub, { color: colors.mutedForeground }]}>
                  {successInfo.packName} ready to share with your kids.
                  {successInfo.isSandbox ? ' · Test credit added' : ''}
                </Text>
              </View>
            </View>
          )}

          {error && (
            <View
              style={[
                styles.feedbackCard,
                {
                  backgroundColor: `${colors.destructive}12`,
                  borderColor: `${colors.destructive}44`,
                },
              ]}
            >
              <Feather name="alert-circle" size={18} color={colors.destructive} />
              <Text style={[styles.feedbackSub, { color: colors.destructive, flex: 1 }]}>
                {error}
              </Text>
            </View>
          )}

          <ScrollView
            style={styles.packsScroll}
            contentContainerStyle={styles.packsList}
            showsVerticalScrollIndicator={false}
          >
            {packs.map((pack) => {
              const isBusy = buyingPackId === pack.id;
              const isHighlighted = Boolean(pack.badge);
              return (
                <TouchableOpacity
                  key={pack.id}
                  testID={`token-pack-${pack.id}`}
                  onPress={() => handleBuyPack(pack)}
                  disabled={Boolean(buyingPackId)}
                  activeOpacity={0.85}
                  style={[
                    styles.packCard,
                    {
                      backgroundColor: isHighlighted ? colors.cardFelt : colors.background,
                      borderColor: isHighlighted ? colors.honeyDeep : colors.border,
                      opacity: buyingPackId && !isBusy ? 0.6 : 1,
                    },
                  ]}
                >
                  <View style={styles.packTopRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={styles.packNameRow}>
                        <Text style={[styles.packName, { color: colors.foreground }]}>
                          {pack.name}
                        </Text>
                        {pack.badge && (
                          <View
                            style={[
                              styles.badgePill,
                              { backgroundColor: `${colors.honey}44` },
                            ]}
                          >
                            <Text style={[styles.badgeText, { color: colors.honeyDeep }]}>
                              {pack.badge}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={[styles.packTokens, { color: colors.terracotta }]}>
                        {pack.tokens} Reading Tokens
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.priceBtn,
                        {
                          backgroundColor: isHighlighted ? colors.honey : colors.secondary,
                        },
                      ]}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color="#1F1C18" />
                      ) : (
                        <Text
                          style={[
                            styles.priceBtnText,
                            { color: isHighlighted ? '#1F1C18' : colors.foreground },
                          ]}
                        >
                          ${pack.priceUsd.toFixed(2)}
                        </Text>
                      )}
                    </View>
                  </View>

                  <Text style={[styles.packDesc, { color: colors.mutedForeground }]}>
                    {pack.description}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {isSandboxMode && (
            <Text style={[styles.footnote, { color: colors.mutedForeground }]}>
              PayPal is running in sandbox mode · tapping a pack adds test credit immediately.
            </Text>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 16, 12, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  sheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '88%',
    borderRadius: 24,
    borderWidth: 1.5,
    padding: 20,
    gap: 14,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  eyebrow: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.9,
  },
  title: {
    fontSize: 24,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 28,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 19,
  },
  balanceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 13,
  },
  coinIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  balanceLabel: {
    fontSize: 11.5,
    fontFamily: 'Inter_500Medium',
  },
  balanceValue: {
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
  },
  feedbackCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1.5,
    padding: 12,
  },
  feedbackTitle: {
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  feedbackSub: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 17,
  },
  packsScroll: {
    flexGrow: 0,
  },
  packsList: {
    gap: 10,
    paddingBottom: 2,
  },
  packCard: {
    borderRadius: 18,
    borderWidth: 1.5,
    padding: 14,
    gap: 8,
  },
  packTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  packNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  packName: {
    fontSize: 15.5,
    fontFamily: 'Newsreader_700Bold',
  },
  badgePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  badgeText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.4,
  },
  packTokens: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  priceBtn: {
    minWidth: 74,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  priceBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  packDesc: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 17,
  },
  footnote: {
    fontSize: 11.5,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 16,
  },
});
