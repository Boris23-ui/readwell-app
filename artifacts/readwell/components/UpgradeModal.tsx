import React, { useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useEntitlements } from '@/context/EntitlementContext';
import { useLanguage } from '@/context/LanguageContext';
import { formatUpgradeReason, getProPlan } from '@/context/entitlementHelpers';
import type { BillingCycle } from '@/types';

const PRO_BENEFITS = [
  'Unlimited active books & up to 150-page PDFs with OCR',
  'Unlimited AI comprehension quizzes & Socratic Coach chats',
  'SM-2 Spaced Repetition Flashcard Deck + auto-cards',
  'Audio Listen Mode (Text-to-Speech) while reading',
  'Weekly Streak Freeze & Markdown/CSV notes export',
];

export function UpgradeModal() {
  const colors = useColors();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const { upgradePrompt, closeUpgradeModal, plansCatalog } = useEntitlements();
  const [cycle, setCycle] = useState<BillingCycle>('annual');

  if (!upgradePrompt.visible) return null;

  const proPlan = getProPlan(plansCatalog);
  const monthlyPrice = proPlan.monthlyPrice ?? 4.99;
  const annualPrice = proPlan.annualPrice ?? 47.88;
  const annualMonthly = proPlan.annualMonthlyEquivalent ?? 3.99;
  const savingsPercent = proPlan.savingsPercent ?? 20;
  const reasonText = formatUpgradeReason(upgradePrompt);

  const handleUpgrade = () => {
    closeUpgradeModal();
    router.push({
      pathname: '/billing',
      params: { plan: 'pro', cycle },
    } as any);
  };

  return (
    <Modal
      visible={upgradePrompt.visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={closeUpgradeModal}
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: Platform.OS === 'web' ? 18 : Math.max(18, insets.top + 12),
            paddingBottom: Platform.OS === 'web' ? 18 : Math.max(18, insets.bottom + 12),
          },
        ]}
        testID="upgrade-modal"
      >
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: `${colors.honeyDeep}66`,
              shadowColor: colors.shadow,
            },
          ]}
        >
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.cardScroll}
          >
          <View style={styles.headerRow}>
            <View style={[styles.eyebrowPill, { backgroundColor: `${colors.honey}33` }]}>
              <Feather name="award" size={13} color={colors.honeyDeep} />
              <Text style={[styles.eyebrowText, { color: colors.honeyDeep }]}>
                LIRE PRO
              </Text>
            </View>
            <TouchableOpacity
              testID="upgrade-modal-close"
              onPress={closeUpgradeModal}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.closeBtn}
            >
              <Feather name="x" size={20} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.title, { color: colors.foreground }]}>
            {t('billing.upgradeTitle')}
          </Text>
          <Text style={[styles.reasonText, { color: colors.mutedForeground }]}>
            {reasonText}
          </Text>

          {/* Billing Cycle Toggle */}
          <View
            style={[
              styles.cycleRow,
              { backgroundColor: colors.muted, borderColor: colors.border },
            ]}
          >
            <TouchableOpacity
              onPress={() => setCycle('monthly')}
              style={[
                styles.cyclePill,
                cycle === 'monthly' && { backgroundColor: colors.card },
              ]}
              activeOpacity={0.85}
            >
              <Text
                style={[
                  styles.cycleLabel,
                  { color: cycle === 'monthly' ? colors.foreground : colors.mutedForeground },
                ]}
              >
                {t('billing.monthly')}
              </Text>
              <Text
                style={[
                  styles.cyclePrice,
                  { color: cycle === 'monthly' ? colors.primary : colors.mutedForeground },
                ]}
              >
                ${monthlyPrice.toFixed(2)}/mo
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setCycle('annual')}
              style={[
                styles.cyclePill,
                cycle === 'annual' && { backgroundColor: colors.card },
              ]}
              activeOpacity={0.85}
            >
              <View style={styles.annualTop}>
                <Text
                  style={[
                    styles.cycleLabel,
                    { color: cycle === 'annual' ? colors.foreground : colors.mutedForeground },
                  ]}
                >
                  {t('billing.annual')}
                </Text>
                <View style={[styles.saveBadge, { backgroundColor: `${colors.sage}33` }]}>
                  <Text style={[styles.saveBadgeText, { color: colors.sageDeep }]}>
                    {t('billing.savePercent', { percent: savingsPercent })}
                  </Text>
                </View>
              </View>
              <Text
                style={[
                  styles.cyclePrice,
                  { color: cycle === 'annual' ? colors.primary : colors.mutedForeground },
                ]}
              >
                ${annualMonthly.toFixed(2)}/mo (${annualPrice.toFixed(2)}/yr)
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.benefitsList}>
            {PRO_BENEFITS.map((item) => (
              <View key={item} style={styles.benefitRow}>
                <View style={[styles.checkCircle, { backgroundColor: `${colors.sage}26` }]}>
                  <Feather name="check" size={12} color={colors.sageDeep} />
                </View>
                <Text style={[styles.benefitText, { color: colors.foreground }]}>
                  {item}
                </Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            testID="upgrade-modal-cta"
            onPress={handleUpgrade}
            style={[styles.ctaBtn, { backgroundColor: colors.honey }]}
            activeOpacity={0.85}
          >
            <Text style={styles.ctaText}>
              Upgrade to Lire Pro
            </Text>
            <Feather name="arrow-right" size={16} color="#1F1C18" />
          </TouchableOpacity>

          <TouchableOpacity
            testID="upgrade-modal-local-ai-cta"
            onPress={() => {
              closeUpgradeModal();
              router.push('/(tabs)/profile?openLocalAi=1' as any);
            }}
            style={styles.laterBtn}
            activeOpacity={0.8}
          >
            <Text style={[styles.laterText, { color: colors.sageDeep }]}>
              Try Local On-Device AI First (Free)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={closeUpgradeModal} style={styles.laterBtn}>
            <Text style={[styles.laterText, { color: colors.mutedForeground }]}>
              Continue on Free plan
            </Text>
          </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(18, 14, 10, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '90%',
    borderRadius: 24,
    borderWidth: 2,
    padding: 22,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 10,
  },
  cardScroll: {
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  eyebrowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  eyebrowText: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.8,
  },
  closeBtn: {
    padding: 4,
  },
  title: {
    fontSize: 22,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 28,
  },
  reasonText: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    lineHeight: 20,
  },
  cycleRow: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    gap: 4,
  },
  cyclePill: {
    flex: 1,
    borderRadius: 11,
    paddingVertical: 9,
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 2,
  },
  annualTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  cycleLabel: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  cyclePrice: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  saveBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  saveBadgeText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
  },
  benefitsList: {
    maxHeight: 190,
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 9,
  },
  checkCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  benefitText: {
    flex: 1,
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 19,
  },
  ctaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    marginTop: 4,
  },
  ctaText: {
    color: '#1F1C18',
    fontSize: 15,
    fontFamily: 'Inter_700Bold',
  },
  laterBtn: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  laterText: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
});
