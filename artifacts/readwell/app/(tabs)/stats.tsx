import React from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Platform,
  Image,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp, Layout, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useApp } from '@/context/CloudAppContext';
import { useFamily } from '@/context/FamilyContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import { APP_ART } from '@/constants/appArt';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import { StatCard } from '@/components/StatCard';
import { BadgeItem } from '@/components/BadgeItem';
import { WeeklyChart } from '@/components/WeeklyChart';
import { ReadingHeatmap } from '@/components/ReadingHeatmap';
import { BadgeKey, BADGE_INFO } from '@/types';

const ALL_BADGES: BadgeKey[] = [
  'first-book', 'streak-7', 'streak-30', 'perfect-quiz',
  'night-owl', 'early-bird', 'comeback', 'bookworm',
];

export default function StatsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { tabBar, horizontalPadding, maxContentWidth } = useResponsive();
  const { profile, books, sessions, dailyActivities } = useApp();
  const { effectiveRole, kids, sharedBooks, activeKidProfile } = useFamily();
  const { isDark, culturalTheme } = useThemeMode();
  const { isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const { hasFeature, openUpgradeModal } = useEntitlements();
  const freezeCount = profile?.streakFreezeCount ?? 0;
  const hasFreezeFeature = hasFeature('streakFreeze');
  const roleCardShape = {
    borderRadius: colors.radius,
    borderWidth: colors.roleStyle.borderWidth,
  };

  const topPad = Platform.OS === 'web' ? 24 : insets.top + 12;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const totalMinutesRead = Number.isFinite(profile?.totalMinutesRead)
    ? Math.max(0, profile.totalMinutesRead)
    : 0;
  const totalHours = Math.floor(totalMinutesRead / 60);
  const totalMins = totalMinutesRead % 60;
  const hoursStr = totalHours > 0 ? `${totalHours}h ${totalMins}m` : `${totalMinutesRead}m`;

  const finishedBooks = (books || []).filter(b => b?.status === 'finished').length;

  const validSessions = (sessions || []).filter(
    s => typeof s?.comprehensionScore === 'number' && Number.isFinite(s.comprehensionScore) && s.comprehensionScore > 0
  );
  const avgScore =
    validSessions.length > 0
      ? Math.round(
          validSessions.reduce((sum, s) => sum + Math.max(0, s.comprehensionScore), 0) /
            validSessions.length
        )
      : 0;
  const earnedBadges = Array.isArray(profile?.badges) ? profile.badges : [];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientArtBackdrop
        source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
        opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'hero')}
        height={440}
      />
      <ScrollView
        style={[styles.container, { backgroundColor: 'transparent' }]}
        contentContainerStyle={{
          paddingBottom: Math.max(botPad, tabBar.clearance) + 24,
          width: '100%',
          maxWidth: maxContentWidth,
          alignSelf: 'center',
        }}
        showsVerticalScrollIndicator={false}
      >
      <View style={[styles.header, { paddingTop: topPad, paddingHorizontal: horizontalPadding }]}>
        <EditorialRoleBar
          sectionLabel={
            effectiveRole === 'parent'
              ? t('stats.familyProgress')
              : effectiveRole === 'kid'
                ? t('stats.myReadingJourney')
                : t('stats.yourProgress')
          }
          themePickerTestID="stats-theme-picker-btn"
        />
        <Text style={[styles.title, { color: colors.foreground }, dirStyle]}>
          {effectiveRole === 'parent'
            ? t('stats.familyStats')
            : effectiveRole === 'kid'
              ? t('stats.kidStatsTitle')
              : t('stats.readingStats')}
        </Text>
        <Text style={[styles.subtitle, { color: colors.mutedForeground }, dirStyle]}>
          {effectiveRole === 'parent'
            ? t('stats.familyStatsSub')
            : effectiveRole === 'kid'
              ? t('stats.kidStatsSub')
              : t('stats.readingStatsSub')}
        </Text>
      </View>

      {effectiveRole === 'parent' && (
        <View
          testID="stats-parent-overview"
          style={[
            styles.section,
            styles.feltCard,
          roleCardShape,
            { backgroundColor: colors.card, borderColor: `${colors.terracotta}55`, shadowColor: colors.shadow, gap: 12 },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 46, height: 46, borderRadius: 14, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: colors.border }}>
              <Image source={APP_ART.parentHub} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t('stats.familyOverview')}</Text>
              <Text style={{ fontSize: 12.5, fontFamily: 'Inter_400Regular', color: colors.mutedForeground }}>
                {kids.length} · {t('home.readingNowCount', { count: kids.filter((k) => k.isOnline && k.isReading).length })}
              </Text>
            </View>
            <Image source={APP_ART.rewardStar} style={{ width: 32, height: 32, borderRadius: 10 }} resizeMode="cover" />
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1, backgroundColor: colors.cardFelt, borderRadius: 14, padding: 12, alignItems: 'center' }}>
              <Text style={{ fontSize: 20, fontFamily: 'Newsreader_600SemiBold', color: colors.honeyDeep }}>
                {kids.reduce((sum, k) => sum + (k.rewardStars || 0), 0)}
              </Text>
              <Text style={{ fontSize: 11, fontFamily: 'Inter_600SemiBold', color: colors.mutedForeground }}>{t('stats.totalStars')}</Text>
            </View>
            <View style={{ flex: 1, backgroundColor: colors.cardFelt, borderRadius: 14, padding: 12, alignItems: 'center' }}>
              <Text style={{ fontSize: 20, fontFamily: 'Newsreader_600SemiBold', color: colors.sageDeep }}>
                {sharedBooks.length}
              </Text>
              <Text style={{ fontSize: 11, fontFamily: 'Inter_600SemiBold', color: colors.mutedForeground }}>{t('stats.sharedBooks')}</Text>
            </View>
            <View style={{ flex: 1, backgroundColor: colors.cardFelt, borderRadius: 14, padding: 12, alignItems: 'center' }}>
              <Text style={{ fontSize: 20, fontFamily: 'Newsreader_600SemiBold', color: colors.terracotta }}>
                {kids.reduce((sum, k) => sum + (k.tokenBalance || 0), 0)}
              </Text>
              <Text style={{ fontSize: 11, fontFamily: 'Inter_600SemiBold', color: colors.mutedForeground }}>{t('stats.kidTokens')}</Text>
            </View>
          </View>
        </View>
      )}

      {effectiveRole === 'kid' && (
        <View
          testID="stats-kid-starjar"
          style={[
            styles.section,
            styles.feltCard,
          roleCardShape,
            { backgroundColor: colors.card, borderColor: `${colors.honeyDeep}55`, shadowColor: colors.shadow, flexDirection: 'row', alignItems: 'center', gap: 12 },
          ]}
        >
          <View style={{ width: 52, height: 52, borderRadius: 16, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: colors.border }}>
            <Image source={APP_ART.rewardStar} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>
              {t('stats.starsEarned', { stars: activeKidProfile?.rewardStars ?? 0 })}
            </Text>
            <Text style={{ fontSize: 12.5, fontFamily: 'Inter_400Regular', color: colors.mutedForeground }}>
              {t('stats.tokensReady', { tokens: activeKidProfile?.tokenBalance ?? 0 })}
            </Text>
          </View>
          <View style={{ width: 42, height: 42, borderRadius: 13, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: colors.border }}>
            <Image source={APP_ART.tokenVault} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          </View>
        </View>
      )}

      {/* Stat cards */}
      <Animated.View entering={ZoomIn.springify()} layout={Layout.springify()} style={styles.section}>
        <View style={styles.statRow}>
          <StatCard
            label={t('stats.timeRead')}
            value={hoursStr}
            accent={colors.terracotta}
            icon={<Feather name="clock" size={18} color={colors.terracotta} />}
          />
          <StatCard
            label={t('stats.booksFinished')}
            value={finishedBooks}
            accent={colors.sageDeep}
            icon={<Feather name="check-circle" size={18} color={colors.sageDeep} />}
          />
          <StatCard
            label={t('stats.avgScore')}
            value={avgScore > 0 ? `${avgScore}%` : '—'}
            accent={colors.slateDeep}
            icon={<Feather name="bar-chart-2" size={18} color={colors.slateDeep} />}
          />
        </View>
      </Animated.View>

      {/* Weekly chart — felt card */}
      <Animated.View
        entering={FadeInDown.delay(100).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
          { backgroundColor: colors.card, borderColor: `${colors.honey}55`, shadowColor: colors.shadow },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t('stats.thisWeek')}</Text>
        <WeeklyChart activities={dailyActivities} goalMinutes={profile.dailyGoalMinutes} />
      </Animated.View>

      {/* 28-Day Consistency Heatmap — felt card */}
      <Animated.View
        entering={FadeInDown.delay(125).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
          { backgroundColor: colors.card, borderColor: `${colors.sage}55`, shadowColor: colors.shadow },
        ]}
      >
        <ReadingHeatmap activities={dailyActivities} goalMinutes={profile.dailyGoalMinutes} />
      </Animated.View>

      {/* Comprehension Score — felt card */}
      <Animated.View
        entering={FadeInDown.delay(150).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
          { backgroundColor: colors.card, borderColor: `${colors.slateDeep}55`, shadowColor: colors.shadow },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t('stats.comprehension')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <View style={{ alignItems: 'center', minWidth: 68 }}>
            <Text style={{ fontSize: 34, fontFamily: 'Newsreader_700Bold', color: colors.slateDeep }}>
              {profile.comprehensionScore > 0 ? `${profile.comprehensionScore}%` : '—'}
            </Text>
            <Text style={{ fontSize: 10, fontFamily: 'Inter_700Bold', color: colors.mutedForeground, letterSpacing: 0.8 }}>{t('stats.scoreUpper')}</Text>
          </View>
          <View style={{ flex: 1, paddingLeft: 16, borderLeftWidth: 1, borderLeftColor: colors.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              {profile.comprehensionTrend === 'up' && <Feather name="trending-up" size={16} color={colors.sageDeep} />}
              {profile.comprehensionTrend === 'down' && <Feather name="trending-down" size={16} color={colors.terracotta} />}
              {profile.comprehensionTrend === 'flat' && <Feather name="minus" size={16} color={colors.mutedForeground} />}
              <Text style={{ fontSize: 14, fontFamily: 'Inter_600SemiBold', color: colors.foreground }}>
                {profile.comprehensionScore === 0
                  ? t('stats.notMeasured')
                  : profile.comprehensionTrend === 'up'
                  ? t('stats.growingStrong')
                  : profile.comprehensionTrend === 'down'
                  ? t('stats.needsFocus')
                  : t('stats.steadyProgress')}
              </Text>
            </View>
            <Text style={{ fontSize: 13, fontFamily: 'Inter_400Regular', color: colors.mutedForeground, lineHeight: 18 }}>
              {profile.comprehensionScore === 0
                ? t('stats.comprehensionEmptySub')
                : t('stats.comprehensionWeightedSub')}
            </Text>
          </View>
        </View>
      </Animated.View>

      {/* Streak info — felt card */}
      <Animated.View
        entering={FadeInDown.delay(200).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
          { backgroundColor: colors.card, borderColor: `${colors.terracotta}55`, shadowColor: colors.shadow },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t('stats.streakTitle')}</Text>
        <View style={styles.streakRow}>
          <View style={styles.streakItem}>
            <Text style={[styles.streakNum, { color: colors.terracotta }]}>
              {profile?.streakCurrent ?? 0}
            </Text>
            <Text style={[styles.streakLabelMono, { color: colors.mutedForeground }]}>{t('stats.currentUpper')}</Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.streakItem}>
            <Text style={[styles.streakNum, { color: colors.honeyDeep }]}>
              {profile?.streakBest ?? 0}
            </Text>
            <Text style={[styles.streakLabelMono, { color: colors.mutedForeground }]}>{t('stats.bestUpper')}</Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.streakItem}>
            <Text style={[styles.streakNum, { color: colors.slateDeep }]}>
              {(sessions || []).length}
            </Text>
            <Text style={[styles.streakLabelMono, { color: colors.mutedForeground }]}>{t('stats.sessionsUpper')}</Text>
          </View>
        </View>

        <View
          testID="stats-streak-freeze-card"
          style={[
            styles.freezeStrip,
            { backgroundColor: colors.cardFelt, borderColor: colors.border },
          ]}
        >
          <View style={[styles.freezeIconWrap, { backgroundColor: `${colors.slateDeep}18` }]}>
            <Feather name="shield" size={16} color={colors.slateDeep} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.freezeTitle, { color: colors.foreground }]}>
              {t('stats.streakFreezeTitle', { count: freezeCount })}
            </Text>
            <Text style={[styles.freezeSub, { color: colors.mutedForeground }]}>
              {hasFreezeFeature
                ? t('stats.streakFreezeProSub')
                : t('stats.streakFreezeFreeSub')}
            </Text>
          </View>
          {!hasFreezeFeature && effectiveRole !== 'kid' && (
            <TouchableOpacity
              onPress={() => openUpgradeModal({ feature: 'streakFreeze' })}
              style={[styles.freezeUpgradeBtn, { backgroundColor: `${colors.honey}33` }]}
            >
              <Text style={[styles.freezeUpgradeText, { color: colors.honeyDeep }]}>{t('common.pro')}</Text>
            </TouchableOpacity>
          )}
        </View>
      </Animated.View>

      {/* Badges — felt card */}
      <Animated.View entering={FadeInUp.delay(300).springify()} layout={Layout.springify()} style={styles.section}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>{t('stats.badgesTitle')}</Text>
        <View
          style={[
            styles.badgesGrid,
            styles.feltCard,
          roleCardShape,
            { backgroundColor: colors.card, borderColor: `${colors.sage}55`, shadowColor: colors.shadow },
          ]}
        >
          {ALL_BADGES.map(key => (
            <View key={key} style={styles.badgeCell}>
              <BadgeItem badgeKey={key} earned={earnedBadges.includes(key)} />
            </View>
          ))}
        </View>
      </Animated.View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 16, gap: 6 },
  circuitPill: {
    alignSelf: 'flex-start',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    marginBottom: 4,
  },
  circuitPillText: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.9,
  },
  title: { fontSize: 28, fontFamily: 'Newsreader_700Bold', letterSpacing: -0.3 },
  subtitle: { fontSize: 13, fontFamily: 'Inter_400Regular', lineHeight: 18 },
  section: { paddingHorizontal: 20, marginBottom: 16 },
  statRow: { flexDirection: 'row', gap: 10 },
  feltCard: {
    borderRadius: 22,
    borderWidth: 2,
    padding: 18,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 3,
  },
  cardTitle: { fontSize: 16, fontFamily: 'Newsreader_700Bold', marginBottom: 16 },
  sectionTitle: { fontSize: 18, fontFamily: 'Newsreader_700Bold', marginBottom: 14 },
  streakRow: { flexDirection: 'row', alignItems: 'center' },
  streakItem: { flex: 1, alignItems: 'center', gap: 4 },
  streakNum: { fontSize: 30, fontFamily: 'Newsreader_700Bold', lineHeight: 34 },
  streakLabelMono: { fontSize: 9.5, fontFamily: 'Inter_700Bold', letterSpacing: 0.8 },
  divider: { width: 1, height: 36 },
  freezeStrip: {
    marginTop: 16,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  freezeIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  freezeTitle: { fontSize: 13.5, fontFamily: 'Inter_600SemiBold' },
  freezeSub: { fontSize: 12, fontFamily: 'Inter_400Regular', lineHeight: 17 },
  freezeUpgradeBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  freezeUpgradeText: { fontSize: 11.5, fontFamily: 'Inter_700Bold' },
  badgesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 10,
    paddingTop: 18,
    paddingBottom: 4,
  },
  badgeCell: {
    width: '25%',
    alignItems: 'center',
    marginBottom: 16,
  },
  footerNote: {
    paddingHorizontal: 30,
    paddingTop: 10,
    paddingBottom: 20,
  },
  footerNoteText: {
    fontSize: 10.5,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
    letterSpacing: 1.2,
    lineHeight: 16,
    opacity: 0.7,
  },
});
