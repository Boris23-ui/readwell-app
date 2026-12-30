import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Platform,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { buildBookFromSnapshot, useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import { BadgeItem } from '@/components/BadgeItem';
import { OwlMascot } from '@/components/OwlMascot';
import { APP_ART } from '@/constants/appArt';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
import { BadgeKey } from '@/types';
import { calculateReadingMinutes, calculateSessionXp } from '@/utils/xp';

export default function SessionSummaryScreen() {
  const params = useLocalSearchParams<{
    bookId: string;
    segmentIndex: string;
    score: string;
    total: string;
    xpEarned: string;
    secondsRead: string;
    complexityIndex?: string;
    skipped?: string;
    breakdown?: string;
  }>();

  const {
    bookId,
    segmentIndex: segIdxStr,
    score: scoreStr,
    total: totalStr,
    xpEarned: xpStr,
    secondsRead: secStr,
    complexityIndex: compStr,
    skipped,
    breakdown: breakdownStr,
  } = params;

  const segmentIndex = parseInt(segIdxStr ?? '0', 10);
  const score = parseInt(scoreStr ?? '0', 10);
  const total = parseInt(totalStr ?? '5', 10);
  const xpEarned = parseInt(xpStr ?? '0', 10);
  const secondsRead = parseInt(secStr ?? '0', 10);
  const complexityIndex = parseFloat(compStr ?? '1.0');
  const wasSkipped = skipped === 'true';

  const colors = useColors();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const { getBookById, addBook, updateBook, completeSession, profile, getTodayActivity } = useApp();
  const { effectiveRole, sharedBooks } = useFamily();
  const { isDark, culturalTheme } = useThemeMode();
  const roleCardShape = {
    borderRadius: colors.radius,
    borderWidth: colors.roleStyle.borderWidth,
  };
  const rawBook = getBookById(bookId ?? '');
  const fallbackBook = useMemo(() => {
    if (rawBook || !bookId) return undefined;
    const matched = sharedBooks.find(
      (sb) => sb.bookId === bookId || sb.bookSnapshot?.id === bookId,
    );
    return matched ? buildBookFromSnapshot(matched) ?? undefined : undefined;
  }, [rawBook, bookId, sharedBooks]);
  const book = rawBook ?? fallbackBook;

  useEffect(() => {
    if (!rawBook && fallbackBook) {
      addBook(fallbackBook).catch(() => {});
    }
  }, [rawBook, fallbackBook, addBook]);

  const computedMinutes = calculateReadingMinutes(secondsRead);
  const initialTodayMinutes = getTodayActivity()?.minutesRead ?? 0;
  const fallbackSkippedXp = calculateSessionXp(
    computedMinutes,
    0,
    0,
    initialTodayMinutes < profile.dailyGoalMinutes &&
      initialTodayMinutes + computedMinutes >= profile.dailyGoalMinutes,
    book ? segmentIndex + 1 >= book.segments.length : false,
  );
  const effectiveXpEarned =
    xpEarned > 0 ? xpEarned : wasSkipped ? fallbackSkippedXp : 0;

  const [newBadges, setNewBadges] = useState<BadgeKey[]>([]);
  const sessionSavedRef = useRef(false);
  const [showStreak, setShowStreak] = useState(false);

  const xpAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.8)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!book || sessionSavedRef.current) return;
    sessionSavedRef.current = true;

    const save = async () => {

      const nextIndex = segmentIndex + 1;
      const isLastSegment = nextIndex >= (book.segments.length ?? 0);

      if (isLastSegment) {
        await updateBook(book.id, {
          status: 'finished',
          currentSegmentIndex: nextIndex,
          ...(Number.isFinite(complexityIndex) && complexityIndex > 0
            ? { complexityIndex }
            : {}),
        });
      } else {
        await updateBook(book.id, {
          currentSegmentIndex: nextIndex,
          ...(Number.isFinite(complexityIndex) && complexityIndex > 0
            ? { complexityIndex }
            : {}),
        });
      }

      const comprehensionScore = total > 1 ? Math.round((score / Math.max(total - 1, 1)) * 100) : 0;
      const isPerfectQuiz = !wasSkipped && total > 1 && score === total - 1;

      const result = await completeSession({
        bookId: book.id,
        startedAt: new Date().toISOString(),
        secondsRead,
        segmentsCompleted: 1,
        comprehensionScore,
        xpEarned: effectiveXpEarned,
      }, { bookFinished: isLastSegment, isPerfectQuiz });

      setNewBadges(result.newBadges);
      if (result.newBadges.length > 0 || profile.streakCurrent >= 0) {
        setShowStreak(true);
      }
    };

    save();

    // Entrance animations
    const useNative = Platform.OS !== 'web';
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        useNativeDriver: useNative,
        damping: 12,
        stiffness: 120,
      }),
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 400,
        useNativeDriver: useNative,
      }),
    ]).start();

    // XP count-up
    Animated.timing(xpAnim, {
      toValue: effectiveXpEarned,
      duration: 1200,
      useNativeDriver: false,
    }).start();

    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  }, [book]);

  if (!book) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <TouchableOpacity onPress={() => router.replace('/(tabs)')}>
          <Text style={[styles.link, { color: colors.terracotta }]}>{t('summary.backToHome')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const minutesRead = Math.floor(secondsRead / 60);
  const comprScore = total > 1 ? Math.round((score / (total - 1)) * 100) : (wasSkipped ? 0 : 100);
  const isBookFinished = segmentIndex + 1 >= book.segments.length;
  const nextSegmentIndex = segmentIndex + 1;

  const topPad = Platform.OS === 'web' ? 28 : insets.top + 20;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom + 16;

  // Determine score-tier accent
  const scoreAccent = comprScore >= 80 ? colors.sageDeep : comprScore >= 60 ? colors.honeyDeep : colors.terracotta;
  const scoreAccentBg = comprScore >= 80 ? `${colors.sage}30` : comprScore >= 60 ? `${colors.honey}30` : `${colors.terracotta}30`;

  const parsedBreakdown = !wasSkipped && typeof breakdownStr === 'string' && breakdownStr.trim()
    ? breakdownStr
        .split(',')
        .map((pair) => {
          const [rawType, rawPassed] = pair.split(':');
          const label =
            rawType === 'recall'
              ? t('quiz.recall')
              : rawType === 'vocabulary'
                ? t('quiz.vocabulary')
                : rawType === 'inference'
                  ? t('quiz.inference')
                  : t('quiz.reflect');
          return {
            label,
            isReflection: rawType === 'reflect',
            passed: rawPassed === '1',
          };
        })
        .filter((item) => Boolean(item.label))
    : [];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientArtBackdrop
        source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
        opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'hero')}
        height={460}
      />
      <ScrollView
        style={[styles.container, { backgroundColor: 'transparent' }]}
        contentContainerStyle={{
          paddingTop: topPad,
          paddingBottom: botPad + 20,
          width: '100%',
          maxWidth: 680,
          alignSelf: 'center',
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ paddingHorizontal: 20, marginBottom: 14 }}>
          <EditorialRoleBar
            sectionLabel={
              effectiveRole === 'parent'
                ? t('summary.readingFolio')
                : effectiveRole === 'kid'
                  ? t('summary.questComplete')
                  : t('summary.sessionFolio')
            }
            themePickerTestID="summary-theme-picker-btn"
          />
        </View>
      <Animated.View style={{ opacity: fadeAnim, transform: [{ scale: scaleAnim }] }}>
        {/* Score hero — Felt circle instead of gradient */}
        <View style={styles.hero}>
          {wasSkipped ? (
            <View style={[styles.scoreCircle, { backgroundColor: colors.muted }]}>
              <Feather name="skip-forward" size={36} color={colors.mutedForeground} />
            </View>
          ) : (
            <View
              style={[
                styles.scoreCircle,
                {
                  backgroundColor: scoreAccentBg,
                  borderColor: `${scoreAccent}66`,
                  borderWidth: 3,
                },
              ]}
            >
              <Text style={[styles.scoreNum, { color: scoreAccent }]}>{wasSkipped ? '—' : score}/{total > 0 ? total - 1 : 0}</Text>
              <Text style={[styles.scoreLabelMono, { color: `${scoreAccent}99` }]}>{t('summary.scoreUpper')}</Text>
            </View>
          )}

          <Text style={[styles.summaryTitle, { color: colors.foreground }]}>
            {wasSkipped
              ? t('summary.segmentComplete')
              : comprScore >= 80
              ? t('summary.excellentWork')
              : comprScore >= 60
              ? t('summary.goodReading')
              : t('summary.keepGoing')}
          </Text>

          {isBookFinished && (
            <View style={[styles.finishedBadge, { backgroundColor: `${colors.sage}22`, borderColor: `${colors.sageDeep}66` }]}>
              <Feather name="check-circle" size={14} color={colors.sageDeep} />
              <Text style={[styles.finishedBadgeText, { color: colors.sageDeep }]}>{t('summary.bookFinishedUpper')}</Text>
            </View>
          )}

          {effectiveRole === 'kid' && !wasSkipped && (
            <View
              testID="summary-family-shared-pill"
              style={{
                backgroundColor: `${colors.honey}26`,
                borderColor: `${colors.honeyDeep}66`,
                borderWidth: 1,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <Image
                source={APP_ART.rewardStar}
                style={{ width: 18, height: 18, borderRadius: 5 }}
                resizeMode="cover"
              />
              <Text style={{ fontSize: 11.5, fontFamily: 'Inter_700Bold', color: colors.honeyDeep }}>
                {t('summary.sharedWithSalon')}
              </Text>
            </View>
          )}

          {showStreak && (profile?.streakCurrent ?? 0) > 0 && (
            <View style={[styles.finishedBadge, { backgroundColor: `${colors.terracotta}18`, borderColor: `${colors.terracotta}55` }]}>
              <Feather name="zap" size={14} color={colors.terracotta} />
              <Text style={[styles.finishedBadgeText, { color: colors.terracotta }]}>
                {t('summary.dayReadingStreak', { count: profile.streakCurrent })}
              </Text>
            </View>
          )}
        </View>

        {/* Stats cards — felt cards */}
        <View style={styles.statsRow}>
          <View style={[styles.feltStatCard, roleCardShape, { backgroundColor: colors.card, borderColor: `${colors.terracotta}55`, shadowColor: colors.shadow }]}>
            <Feather name="clock" size={18} color={colors.terracotta} />
            <Text style={[styles.statVal, { color: colors.foreground }]}>
              {minutesRead > 0 ? `${minutesRead}m` : `${secondsRead}s`}
            </Text>
            <Text style={[styles.statLblMono, { color: colors.mutedForeground }]}>{t('summary.timeUpper')}</Text>
          </View>

          {!wasSkipped && (
            <View style={[styles.feltStatCard, roleCardShape, { backgroundColor: colors.card, borderColor: `${colors.slateDeep}55`, shadowColor: colors.shadow }]}>
              <Feather name="bar-chart-2" size={18} color={colors.slateDeep} />
              <Text style={[styles.statVal, { color: colors.foreground }]}>{comprScore}%</Text>
              <Text style={[styles.statLblMono, { color: colors.mutedForeground }]}>{t('summary.comprUpper')}</Text>
            </View>
          )}



          <View style={[styles.feltStatCard, roleCardShape, { backgroundColor: colors.card, borderColor: `${colors.sage}55`, shadowColor: colors.shadow }]}>
            <Feather name="zap" size={18} color={colors.sageDeep} />
            <Animated.Text style={[styles.statVal, { color: colors.sageDeep }]}>
              {effectiveXpEarned > 0 ? `+${effectiveXpEarned}` : '0'}
            </Animated.Text>
            <Text style={[styles.statLblMono, { color: colors.mutedForeground }]}>XP</Text>
          </View>
          

        </View>

        {/* Comprehension Skill Breakdown */}
        {parsedBreakdown.length > 0 && (
          <View
            testID="summary-breakdown-card"
            style={[
              styles.section,
              styles.feltCardLg,
              roleCardShape,
              { backgroundColor: colors.card, borderColor: `${colors.slateDeep}44`, shadowColor: colors.shadow },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('summary.skillsChecked')}
            </Text>
            <View style={styles.breakdownList}>
              {parsedBreakdown.map((item, idx) => (
                <View
                  key={`${item.label}-${idx}`}
                  style={[
                    styles.breakdownRow,
                    {
                      backgroundColor: item.passed ? `${colors.sage}16` : `${colors.honey}20`,
                      borderColor: item.passed ? `${colors.sageDeep}38` : `${colors.honeyDeep}44`,
                    },
                  ]}
                >
                  <Feather
                    name={item.passed ? 'check-circle' : 'rotate-cw'}
                    size={15}
                    color={item.passed ? colors.sageDeep : colors.honeyDeep}
                  />
                  <Text style={[styles.breakdownLabel, { color: colors.foreground }]}>
                    {item.label}
                  </Text>
                  <Text
                    style={[
                      styles.breakdownStatus,
                      { color: item.passed ? colors.sageDeep : colors.honeyDeep },
                    ]}
                  >
                    {item.isReflection
                      ? t('summary.reflected')
                      : item.passed
                        ? t('summary.nailedIt')
                        : t('summary.queuedForReview')}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* New badges — felt card */}
        {newBadges.length > 0 && (
          <View
            style={[
              styles.section,
              styles.feltCardLg,
              roleCardShape,
              { backgroundColor: colors.card, borderColor: `${colors.honey}55`, shadowColor: colors.shadow },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {newBadges.length > 1 ? t('summary.newBadges') : t('summary.newBadge')}
            </Text>
            <View style={styles.badgesRow}>
              {newBadges.map(k => (
                <BadgeItem key={k} badgeKey={k} earned />
              ))}
            </View>
          </View>
        )}

        {/* Actions */}
        <View style={styles.actions}>
          {!isBookFinished && (
            <TouchableOpacity
              testID="summary-continue-btn"
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                }
                router.replace(`/reader/${book.id}`);
              }}
              style={[styles.primaryBtn, { backgroundColor: colors.honey }]}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>{t('summary.continueReading')}</Text>
              <Feather name="arrow-right" size={18} color="#1F1C18" />
            </TouchableOpacity>
          )}

          <TouchableOpacity
            testID="summary-coach-btn"
            onPress={() => {
              if (Platform.OS !== 'web') {
                Haptics.selectionAsync();
              }
              router.replace('/(tabs)/messages' as any);
            }}
            style={[styles.secondaryBtn, { backgroundColor: colors.card, borderColor: `${colors.primary}55` }]}
            activeOpacity={0.85}
          >
            <OwlMascot size={17} />
            <Text style={[styles.secondaryBtnText, { color: colors.primary }]}>
              {t('summary.discussWithCoach')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="summary-home-btn"
            onPress={() => router.replace('/(tabs)')}
            style={[styles.secondaryBtn, { backgroundColor: colors.card, borderColor: `${colors.terracotta}55` }]}
            activeOpacity={0.85}
          >
            <Feather name="home" size={17} color={colors.foreground} />
            <Text style={[styles.secondaryBtnText, { color: colors.foreground }]}>
              {t('summary.backToHome')}
            </Text>
          </TouchableOpacity>
        </View>
      </Animated.View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  link: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  hero: { alignItems: 'center', paddingHorizontal: 20, gap: 12, marginBottom: 28 },
  scoreCircle: {
    width: 120,
    height: 120,
    borderRadius: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  scoreNum: { fontSize: 30, fontFamily: 'Newsreader_700Bold' },
  scoreLabelMono: { fontSize: 10, fontFamily: 'Inter_700Bold', letterSpacing: 1.2 },
  summaryTitle: { fontSize: 26, fontFamily: 'Newsreader_700Bold', textAlign: 'center' },
  finishedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1.5,
  },
  finishedBadgeText: { fontSize: 11, fontFamily: 'Inter_700Bold', letterSpacing: 0.8 },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 20,
    marginBottom: 20,
    flexWrap: 'wrap',
  },
  feltStatCard: {
    flex: 1,
    minWidth: 70,
    borderRadius: 22,
    borderWidth: 2,
    padding: 14,
    alignItems: 'center',
    gap: 4,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 3,
  },
  statVal: { fontSize: 20, fontFamily: 'Newsreader_700Bold', lineHeight: 24 },
  statLblMono: { fontSize: 9, fontFamily: 'Inter_700Bold', letterSpacing: 0.8 },
  section: { marginHorizontal: 20, marginBottom: 16 },
  feltCardLg: {
    borderRadius: 22,
    borderWidth: 2,
    padding: 18,
    gap: 14,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 3,
  },
  sectionTitle: { fontSize: 16, fontFamily: 'Newsreader_700Bold' },
  breakdownList: { gap: 8 },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  breakdownLabel: { flex: 1, fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  breakdownStatus: { fontSize: 12, fontFamily: 'Inter_600SemiBold' },
  badgesRow: { flexDirection: 'row', gap: 16, flexWrap: 'wrap' },
  actions: { paddingHorizontal: 20, gap: 12, marginTop: 8 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 16,
  },
  primaryBtnText: {
    color: '#1F1C18',
    fontSize: 13,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 1.1,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 22,
    paddingVertical: 14,
    borderWidth: 2,
  },
  secondaryBtnText: {
    fontSize: 12,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.9,
  },
});
