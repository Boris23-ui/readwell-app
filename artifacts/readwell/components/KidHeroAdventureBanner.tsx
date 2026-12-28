import React from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { APP_ART } from '@/constants/appArt';

export interface KidHeroAdventureBannerProps {
  kidName: string;
  level: number;
  starBalance: number;
  tokenBalance: number;
  horizontalPadding?: number;
  onOpenThemeModal: () => void;
  onPressImport: () => void;
}

export function KidHeroAdventureBanner({
  kidName,
  level,
  starBalance,
  tokenBalance,
  horizontalPadding = 20,
  onOpenThemeModal,
  onPressImport,
}: KidHeroAdventureBannerProps) {
  const colors = useColors();
  const { culturalTheme } = useThemeMode();
  const { t } = useLanguage();

  return (
    <View style={[styles.container, { paddingHorizontal: horizontalPadding }]}>
      {/* Heritage Hero Adventure Card */}
      <View
        testID="kid-hero-adventure-banner"
        style={[
          styles.heroCard,
          {
            backgroundColor: `${colors.card}EE`,
            borderColor: `${colors.primary}55`,
            shadowColor: colors.shadow,
          },
        ]}
      >
        <View style={styles.heroTopRow}>
          <View style={[styles.questBadge, { backgroundColor: `${colors.primary}1F` }]}>
            <Feather name="compass" size={12} color={colors.primary} />
            <Text style={[styles.questBadgeText, { color: colors.primary }]} numberOfLines={1}>
              {culturalTheme.title.toUpperCase()} · {culturalTheme.nativeLabel}
            </Text>
          </View>

          <TouchableOpacity
            testID="kid-open-theme-modal-btn"
            onPress={onOpenThemeModal}
            activeOpacity={0.82}
            style={[
              styles.allWorldsBtn,
              { backgroundColor: colors.cardFelt, borderColor: `${colors.primary}44` },
            ]}
          >
            <Feather name="grid" size={12} color={colors.primary} />
            <Text style={[styles.allWorldsText, { color: colors.foreground }]}>
              {t('home.tenWorlds')}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.mainRow}>
          <View style={styles.portraitOuter}>
            <View
              style={[
                styles.portraitFrame,
                { borderColor: colors.honey },
              ]}
            >
              <Image
                source={culturalTheme.heroArt}
                style={styles.portraitImg}
                resizeMode="cover"
              />
            </View>
            <View style={[styles.levelStarBadge, { backgroundColor: colors.honey, borderColor: colors.card }]}>
              <Text style={styles.levelStarText}>Lv {level}</Text>
            </View>
          </View>

          <View style={styles.textCol}>
            <Text style={[styles.heroGreeting, { color: colors.foreground }]} numberOfLines={2}>
              {culturalTheme.kidGreeting}, {kidName}!
            </Text>
            <Text style={[styles.heroRoleSub, { color: colors.mutedForeground }]} numberOfLines={2}>
              {culturalTheme.heroTitle}
            </Text>
            <Text style={[styles.heroTradition, { color: colors.mutedForeground }]} numberOfLines={1}>
              {culturalTheme.artTradition}
            </Text>

            <View style={styles.statsChipRow}>
              <View style={[styles.heroChip, { backgroundColor: `${colors.honey}33`, borderColor: `${colors.honeyDeep}55` }]}>
                <Image source={APP_ART.rewardStar} style={styles.chipArt} resizeMode="cover" />
                <Text style={[styles.chipText, { color: colors.honeyDeep }]}>{starBalance}</Text>
              </View>
              <View style={[styles.heroChip, { backgroundColor: `${colors.primary}1A`, borderColor: `${colors.primary}44` }]}>
                <Image source={APP_ART.tokenVault} style={styles.chipArt} resizeMode="cover" />
                <Text style={[styles.chipText, { color: colors.primary }]}>{tokenBalance}</Text>
              </View>
              <TouchableOpacity
                testID="home-import-btn"
                onPress={onPressImport}
                activeOpacity={0.82}
                style={[styles.addBtn, { backgroundColor: colors.primary }]}
              >
                <Feather name="plus" size={14} color="#FFFFFF" />
                <Text style={styles.addBtnText}>{t('home.addBookShort')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
    marginBottom: 14,
  },
  heroCard: {
    borderRadius: 28,
    borderWidth: 2,
    padding: 16,
    gap: 14,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 18,
    elevation: 4,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'nowrap',
    gap: 8,
  },
  questBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    flexShrink: 1,
    minWidth: 0,
  },
  questBadgeText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  allWorldsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  allWorldsText: {
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  portraitOuter: {
    position: 'relative',
  },
  portraitFrame: {
    width: 98,
    height: 98,
    borderRadius: 28,
    borderWidth: 3,
    overflow: 'hidden',
    backgroundColor: '#FFFDF8',
  },
  portraitImg: {
    width: '100%',
    height: '100%',
  },
  levelStarBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    borderRadius: 999,
    borderWidth: 2,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  levelStarText: {
    color: '#1F1C18',
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
  },
  textCol: {
    flex: 1,
    gap: 5,
  },
  heroGreeting: {
    fontSize: 25,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 29,
  },
  heroRoleSub: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
    lineHeight: 17,
  },
  heroTradition: {
    fontSize: 10.5,
    fontFamily: 'Inter_400Regular',
    opacity: 0.85,
  },
  statsChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  heroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  chipArt: {
    width: 16,
    height: 16,
    borderRadius: 5,
  },
  chipText: {
    fontSize: 12,
    fontFamily: 'Inter_700Bold',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
  stripSection: {
    gap: 6,
  },
  stripLabel: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
    paddingHorizontal: 2,
  },
});
