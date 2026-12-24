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
import { APP_ART } from '@/constants/appArt';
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
  const { hasFeature, openUpgradeModal } = useEntitlements();
  const freezeCount = profile?.streakFreezeCount ?? 0;
  const hasFreezeFeature = hasFeature('streakFreeze');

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
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{
        paddingBottom: Math.max(botPad, tabBar.clearance) + 24,
        width: '100%',
        maxWidth: maxContentWidth,
        alignSelf: 'center',
      }}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.header, { paddingTop: topPad, paddingHorizontal: horizontalPadding }]}>
        <View style={[styles.circuitPill, { borderColor: `${colors.honeyDeep}66`, backgroundColor: `${colors.honey}18` }]}>
          <Text style={[styles.circuitPillText, { color: colors.honeyDeep }]}>
            {effectiveRole === 'parent'
              ? 'FAMILY PROGRESS'
              : effectiveRole === 'kid'
                ? 'MY READING JOURNEY'
                : 'YOUR PROGRESS'}
          </Text>
        </View>
        <Text style={[styles.title, { color: colors.foreground }]}>
          {effectiveRole === 'parent'
            ? 'Family Stats'
            : effectiveRole === 'kid'
              ? 'My Star Jar & Stats'
              : 'Reading Stats'}
        </Text>
        <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
          {effectiveRole === 'parent'
            ? 'See your family’s shared books, rewards, live reading, and quiz scores.'
            : effectiveRole === 'kid'
              ? 'Watch your stars, tokens, and reading streak grow every day!'
              : 'Track your daily habit, comprehension growth, and milestones over time.'}
        </Text>
      </View>

      {effectiveRole === 'parent' && (
        <View
          testID="stats-parent-overview"
          style={[
            styles.section,
            styles.feltCard,
            { backgroundColor: colors.card, borderColor: `${colors.terracotta}55`, shadowColor: colors.shadow, gap: 12 },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 46, height: 46, borderRadius: 14, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: colors.border }}>
              <Image source={APP_ART.parentHub} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>Family Reading Overview</Text>
              <Text style={{ fontSize: 12.5, fontFamily: 'Inter_400Regular', color: colors.mutedForeground }}>
                {kids.length} reader{kids.length === 1 ? '' : 's'} · {kids.filter((k) => k.isOnline && k.isReading).length} reading now
              </Text>
            </View>
            <Image source={APP_ART.rewardStar} style={{ width: 32, height: 32, borderRadius: 10 }} resizeMode="cover" />
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1, backgroundColor: colors.cardFelt, borderRadius: 14, padding: 12, alignItems: 'center' }}>
              <Text style={{ fontSize: 20, fontFamily: 'Newsreader_600SemiBold', color: colors.honeyDeep }}>
                {kids.reduce((sum, k) => sum + (k.rewardStars || 0), 0)}
              </Text>
              <Text style={{ fontSize: 11, fontFamily: 'Inter_600SemiBold', color: colors.mutedForeground }}>TOTAL STARS</Text>
            </View>
            <View style={{ flex: 1, backgroundColor: colors.cardFelt, borderRadius: 14, padding: 12, alignItems: 'center' }}>
              <Text style={{ fontSize: 20, fontFamily: 'Newsreader_600SemiBold', color: colors.sageDeep }}>
                {sharedBooks.length}
              </Text>
              <Text style={{ fontSize: 11, fontFamily: 'Inter_600SemiBold', color: colors.mutedForeground }}>SHARED BOOKS</Text>
            </View>
            <View style={{ flex: 1, backgroundColor: colors.cardFelt, borderRadius: 14, padding: 12, alignItems: 'center' }}>
              <Text style={{ fontSize: 20, fontFamily: 'Newsreader_600SemiBold', color: colors.terracotta }}>
                {kids.reduce((sum, k) => sum + (k.tokenBalance || 0), 0)}
              </Text>
              <Text style={{ fontSize: 11, fontFamily: 'Inter_600SemiBold', color: colors.mutedForeground }}>KID TOKENS</Text>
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
            { backgroundColor: colors.card, borderColor: `${colors.honeyDeep}55`, shadowColor: colors.shadow, flexDirection: 'row', alignItems: 'center', gap: 12 },
          ]}
        >
          <View style={{ width: 52, height: 52, borderRadius: 16, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: colors.border }}>
            <Image source={APP_ART.rewardStar} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>
              {activeKidProfile?.rewardStars ?? 0} Stars Earned
            </Text>
            <Text style={{ fontSize: 12.5, fontFamily: 'Inter_400Regular', color: colors.mutedForeground }}>
              {activeKidProfile?.tokenBalance ?? 0} tokens ready for new books & quizzes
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
            label="Time read"
            value={hoursStr}
            accent={colors.terracotta}
            icon={<Feather name="clock" size={18} color={colors.terracotta} />}
          />
          <StatCard
            label="Books finished"
            value={finishedBooks}
            accent={colors.sageDeep}
            icon={<Feather name="check-circle" size={18} color={colors.sageDeep} />}
          />
          <StatCard
            label="Avg score"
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
          { backgroundColor: colors.card, borderColor: `${colors.honey}55`, shadowColor: colors.shadow },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>This week</Text>
        <WeeklyChart activities={dailyActivities} goalMinutes={profile.dailyGoalMinutes} />
      </Animated.View>

      {/* 28-Day Consistency Heatmap — felt card */}
      <Animated.View
        entering={FadeInDown.delay(125).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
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
          { backgroundColor: colors.card, borderColor: `${colors.slateDeep}55`, shadowColor: colors.shadow },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>Comprehension</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <View style={{ alignItems: 'center', minWidth: 68 }}>
            <Text style={{ fontSize: 34, fontFamily: 'Newsreader_700Bold', color: colors.slateDeep }}>
              {profile.comprehensionScore > 0 ? `${profile.comprehensionScore}%` : '—'}
            </Text>
            <Text style={{ fontSize: 10, fontFamily: 'Inter_700Bold', color: colors.mutedForeground, letterSpacing: 0.8 }}>SCORE</Text>
          </View>
          <View style={{ flex: 1, paddingLeft: 16, borderLeftWidth: 1, borderLeftColor: colors.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              {profile.comprehensionTrend === 'up' && <Feather name="trending-up" size={16} color={colors.sageDeep} />}
              {profile.comprehensionTrend === 'down' && <Feather name="trending-down" size={16} color={colors.terracotta} />}
              {profile.comprehensionTrend === 'flat' && <Feather name="minus" size={16} color={colors.mutedForeground} />}
              <Text style={{ fontSize: 14, fontFamily: 'Inter_600SemiBold', color: colors.foreground }}>
                {profile.comprehensionScore === 0
                  ? 'Not measured yet'
                  : profile.comprehensionTrend === 'up'
                  ? 'Growing strong'
                  : profile.comprehensionTrend === 'down'
                  ? 'Needs focus'
                  : 'Steady progress'}
              </Text>
            </View>
            <Text style={{ fontSize: 13, fontFamily: 'Inter_400Regular', color: colors.mutedForeground, lineHeight: 18 }}>
              {profile.comprehensionScore === 0
                ? 'Complete your first reading quiz to establish a comprehension baseline.'
                : 'Weighted across your last 20 quizzes so recent growth matters most.'}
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
          { backgroundColor: colors.card, borderColor: `${colors.terracotta}55`, shadowColor: colors.shadow },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>Streak</Text>
        <View style={styles.streakRow}>
          <View style={styles.streakItem}>
            <Text style={[styles.streakNum, { color: colors.terracotta }]}>
              {profile?.streakCurrent ?? 0}
            </Text>
            <Text style={[styles.streakLabelMono, { color: colors.mutedForeground }]}>CURRENT</Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.streakItem}>
            <Text style={[styles.streakNum, { color: colors.honeyDeep }]}>
              {profile?.streakBest ?? 0}
            </Text>
            <Text style={[styles.streakLabelMono, { color: colors.mutedForeground }]}>BEST</Text>
          </View>
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <View style={styles.streakItem}>
            <Text style={[styles.streakNum, { color: colors.slateDeep }]}>
              {(sessions || []).length}
            </Text>
            <Text style={[styles.streakLabelMono, { color: colors.mutedForeground }]}>SESSIONS</Text>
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
              Streak Freeze ({freezeCount} available)
            </Text>
            <Text style={[styles.freezeSub, { color: colors.mutedForeground }]}>
              {hasFreezeFeature
                ? 'Pro earns 1 freeze every week and auto-protects 1 missed day.'
                : 'ReadWell Pro includes 1 Streak Freeze per week to protect your streak.'}
            </Text>
          </View>
          {!hasFreezeFeature && (
            <TouchableOpacity
              onPress={() => openUpgradeModal({ feature: 'streakFreeze' })}
              style={[styles.freezeUpgradeBtn, { backgroundColor: `${colors.honey}33` }]}
            >
              <Text style={[styles.freezeUpgradeText, { color: colors.honeyDeep }]}>Pro</Text>
            </TouchableOpacity>
          )}
        </View>
      </Animated.View>

      {/* Badges — felt card */}
      <Animated.View entering={FadeInUp.delay(300).springify()} layout={Layout.springify()} style={styles.section}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Badges</Text>
        <View
          style={[
            styles.badgesGrid,
            styles.feltCard,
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
