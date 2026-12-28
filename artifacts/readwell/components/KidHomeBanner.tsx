import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { LiveReadingBadge } from './LiveReadingBadge';

export interface KidHomeBannerProps {
  horizontalPadding?: number;
}

export function KidHomeBanner({ horizontalPadding = 20 }: KidHomeBannerProps) {
  const colors = useColors();
  const { t } = useLanguage();
  const {
    activeKidId,
    activeKidPreviewId,
    activeKidProfile,
    rewards,
    unreadByKid,
    exitKidMode,
  } = useFamily();

  const latestReward = useMemo(() => {
    if (!activeKidId) return null;
    const forKid = rewards.filter((r) => r.kidId === activeKidId);
    if (forKid.length === 0) return null;
    return forKid.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )[0];
  }, [rewards, activeKidId]);

  return (
    <View style={[styles.container, { paddingHorizontal: horizontalPadding }]}>
      {activeKidPreviewId && (
        <View
          style={[
            styles.previewBar,
            {
              backgroundColor: colors.cardFelt,
              borderColor: `${colors.honeyDeep}66`,
            },
          ]}
        >
          <View style={styles.previewLeft}>
            <Feather name="eye" size={14} color={colors.honeyDeep} />
            <Text style={[styles.previewText, { color: colors.foreground }]} numberOfLines={1}>
              {t('home.viewingAs', { name: activeKidProfile?.name || t('tabs.me') })}
            </Text>
          </View>
          <TouchableOpacity
            testID="kid-banner-exit-preview-btn"
            onPress={exitKidMode}
            style={[styles.switchBackBtn, { backgroundColor: colors.honey }]}
            activeOpacity={0.85}
          >
            <Text style={styles.switchBackText}>{t('home.switchBackParent')}</Text>
          </TouchableOpacity>
        </View>
      )}

      <View
        style={[
          styles.statusCard,
          {
            backgroundColor: `${colors.card}EE`,
            borderColor: colors.border,
            shadowColor: colors.shadow,
          },
        ]}
      >
        <View style={styles.pillsRow}>
          <LiveReadingBadge isOnline isReading={false} compact />
        </View>

        <TouchableOpacity
          testID="kid-banner-message-parent-btn"
          onPress={() => router.push('/(tabs)/messages')}
          style={[
            styles.messageBtn,
            { backgroundColor: colors.cardFelt, borderColor: colors.border },
          ]}
          activeOpacity={0.85}
        >
          <Feather name="message-circle" size={14} color={colors.sageDeep} />
          <Text style={[styles.messageBtnText, { color: colors.foreground }]}>
            {t('home.messageParent')}
          </Text>
          {unreadByKid > 0 && (
            <View style={[styles.unreadDot, { backgroundColor: '#22C55E' }]}>
              <Text style={styles.unreadText}>{unreadByKid}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {latestReward && (
        <View
          style={[
            styles.rewardChip,
            {
              backgroundColor: `${colors.honey}24`,
              borderColor: `${colors.honeyDeep}55`,
            },
          ]}
        >
          <Feather name="award" size={15} color={colors.honeyDeep} />
          <Text style={[styles.rewardText, { color: colors.foreground }]} numberOfLines={2}>
            <Text style={styles.rewardTitle}>{t('home.latestReward', { title: latestReward.title })}</Text> (+
            {latestReward.stars}{' '}
            <Feather name="star" size={11} color={colors.honeyDeep} />)
            {latestReward.bonusTokens > 0 ? ` · +${latestReward.bonusTokens}` : ''}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
    marginBottom: 16,
  },
  previewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    borderRadius: 16,
    borderWidth: 1.5,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  previewLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  previewText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  switchBackBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  switchBackText: {
    color: '#1F1C18',
    fontSize: 12,
    fontFamily: 'Inter_700Bold',
  },
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 12,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  pillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statPillText: {
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
  messageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  messageBtnText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  unreadDot: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
  },
  rewardChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  rewardText: {
    flex: 1,
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
    lineHeight: 17,
  },
  rewardTitle: {
    fontFamily: 'Inter_700Bold',
  },
});
