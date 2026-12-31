import React from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Platform,
  useWindowDimensions,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, { FadeInDown, FadeInRight } from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { useApp } from '@/context/CloudAppContext';
import { useCoach } from '@/context/CoachContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { useFamily } from '@/context/FamilyContext';
import { ProgressRing } from '@/components/ProgressRing';
import { BookCard } from '@/components/BookCard';
import { OwlMascot } from '@/components/OwlMascot';
import { WhileYouWereAwayCard } from '@/components/WhileYouWereAwayCard';
import { ReviewQueueCard } from '@/components/ReviewQueueCard';
import { ParentHomeDashboard } from '@/components/ParentHomeDashboard';
import { KidHomeBanner } from '@/components/KidHomeBanner';
import { KidQuestCard } from '@/components/KidQuestCard';
import { KidHeroAdventureBanner } from '@/components/KidHeroAdventureBanner';
import { CulturalThemeModal } from '@/components/CulturalThemeModal';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { APP_ART, THEME_ART, resolveStarterBookArt } from '@/constants/appArt';
import { getXpProgressInLevel } from '@/utils/xp';
import {
  createStarterBook,
  getRecommendedStarterBooks,
  STARTER_BOOK_ID,
} from '@/utils/content';
import type { Book } from '@/types';

export default function HomeScreen() {
  const colors = useColors();
  const { culturalTheme, isDark } = useThemeMode();
  const { isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const [showThemeModal, setShowThemeModal] = React.useState(false);
  const insets = useSafeAreaInsets();
  const { width, isCompactPhone, horizontalPadding, tabBar } = useResponsive();
  const isWide = width >= 860;
  const isCompact = width < 430;
  const { profile, books, addBook, getTodayActivity } = useApp();
  const { dueFlashcards } = useCoach();
  const { hasFeature } = useEntitlements();
  const { effectiveRole, activeKidId, activeKidProfile, sharedBooks } = useFamily();

  const kidSharedBooks = effectiveRole === 'kid' && activeKidId
    ? sharedBooks.filter((sb) => sb.kidId === activeKidId)
    : [];
  const activeKidSharedBook = kidSharedBooks[0] ?? null;

  if (effectiveRole === 'parent') {
    return <ParentHomeDashboard />;
  }

  const todayActivity = getTodayActivity ? getTodayActivity() : null;
  const todayMinutes = Number.isFinite(todayActivity?.minutesRead)
    ? Math.max(0, todayActivity!.minutesRead)
    : 0;
  const goalMinutes =
    Number.isFinite(profile?.dailyGoalMinutes) && profile.dailyGoalMinutes > 0
      ? profile.dailyGoalMinutes
      : 20;
  const goalProgress = Math.min(1, todayMinutes / goalMinutes);
  const goalMet = todayMinutes >= goalMinutes;

  const currentBooks = (books || []).filter((b) => b && b.status === 'in_progress');
  const primaryBook = currentBooks[0] ?? (books && books.length > 0 ? books[0] : null);
  const otherActiveBooks = currentBooks.slice(1);

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? t('home.goodMorning') : hour < 17 ? t('home.goodAfternoon') : t('home.goodEvening');
  const rawGreetingName =
    effectiveRole === 'kid' && activeKidProfile?.name?.trim()
      ? activeKidProfile.name
      : profile?.name || 'Reader';
  const displayName = rawGreetingName.trim().split(' ')[0] || 'Reader';

  const xp = Number.isFinite(profile?.xp) ? Math.max(0, profile.xp) : 0;
  const xpProgress = getXpProgressInLevel(xp);

  const topPad = Platform.OS === 'web' ? 24 : insets.top + 10;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const triggerHaptic = (style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Medium) => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(style).catch(() => {});
    }
  };

  const handleStartStarterBook = async () => {
    triggerHaptic();
    const existing = books.find((b) => b.id === STARTER_BOOK_ID);
    if (existing) {
      router.push(`/reader/${existing.id}`);
      return;
    }
    const starter = createStarterBook();
    await addBook(starter);
    router.push(`/reader/${starter.id}`);
  };

  const handleOpenStarterPick = async (starterBook: Book) => {
    triggerHaptic();
    const existing = books.find((b) => b.id === starterBook.id);
    if (existing) {
      router.push(`/reader/${existing.id}`);
      return;
    }
    await addBook(starterBook);
    router.push(`/reader/${starterBook.id}`);
  };

  const recommendedStarters = getRecommendedStarterBooks(profile?.interests || [], 3).filter(
    (sb) => !books.some((b) => b.id === sb.id),
  );

  const renderPrimaryReadingCard = () => {
    if (!primaryBook) {
      return (
        <Animated.View
          entering={FadeInDown.duration(350)}
          style={[styles.heroWrapper, isWide && { paddingHorizontal: 0, marginBottom: 0 }]}
        >
          <View
            style={[
              styles.heroCard,
              {
                backgroundColor: colors.card,
                borderColor: `${colors.terracotta}55`,
                shadowColor: colors.shadow,
              },
            ]}
          >
            <View
              style={{
                width: 96,
                height: 72,
                borderRadius: 14,
                overflow: 'hidden',
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: '#FAF5E8',
                marginBottom: 4,
              }}
            >
              <Image
                source={effectiveRole === 'kid' ? culturalTheme.heroArt : APP_ART.readingArmchair}
                style={{ width: '100%', height: '100%' }}
                resizeMode="cover"
              />
            </View>
            <Text style={[styles.heroTitle, { color: colors.foreground }, dirStyle]}>
              {t('home.startHabitTitle')}
            </Text>
            <Text style={[styles.heroSubtitle, { color: colors.mutedForeground }, dirStyle]}>
              {t('home.startHabitSub')}
            </Text>

            <View style={[styles.emptyCtaRow, isCompact && styles.emptyCtaColumn]}>
              <TouchableOpacity
                onPress={() => {
                  triggerHaptic();
                  router.push('/import');
                }}
                style={[styles.primaryCta, isCompact && styles.ctaFullWidth, { backgroundColor: colors.honey }]}
                activeOpacity={0.85}
              >
                <Feather name="plus" size={16} color="#1F1C18" />
                <Text style={styles.primaryCtaText} numberOfLines={1}>{t('home.importABook')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                testID="home-starter-btn"
                onPress={handleStartStarterBook}
                style={[
                  styles.secondaryCta,
                  isCompact && styles.ctaFullWidth,
                  { backgroundColor: colors.cardFelt, borderColor: colors.border },
                ]}
                activeOpacity={0.85}
              >
                <Feather name="play" size={14} color={colors.terracotta} />
                <Text style={[styles.secondaryCtaText, { color: colors.foreground }]} numberOfLines={1}>
                  {t('home.tryStarterRead')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Animated.View>
      );
    }

    const totalSegments =
      primaryBook.segments.length || (primaryBook.pages ? primaryBook.pages.length : 1);
    const completedSegments =
      primaryBook.status === 'finished'
        ? totalSegments
        : Math.min(Math.max(0, primaryBook.currentSegmentIndex || 0), totalSegments);
    const progressPct =
      totalSegments > 0 ? Math.min(100, Math.round((completedSegments / totalSegments) * 100)) : 0;
    const activeSeg =
      primaryBook.segments[Math.min(completedSegments, Math.max(0, totalSegments - 1))];
    const positionLabel =
      primaryBook.status === 'finished'
        ? t('home.completed')
        : primaryBook.sourceType === 'pdf' && primaryBook.pages?.length
        ? t('home.pageOf', { current: activeSeg?.pageStart ?? 1, total: primaryBook.pages.length })
        : t('home.sectionOf', { current: Math.min(completedSegments + 1, totalSegments), total: totalSegments });

    const accent = primaryBook.coverColor || colors.terracotta;

    return (
      <Animated.View
        entering={FadeInDown.duration(350)}
        style={[styles.heroWrapper, isWide && { paddingHorizontal: 0, marginBottom: 0 }]}
      >
        <TouchableOpacity
          testID="home-continue-btn"
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            router.push(`/reader/${primaryBook.id}`);
          }}
          activeOpacity={0.9}
          style={[
            styles.heroCard,
            {
              backgroundColor: colors.card,
              borderColor: `${accent}55`,
              shadowColor: colors.shadow,
            },
          ]}
        >
          <View style={styles.heroTopRow}>
            <View style={[styles.eyebrowPill, { backgroundColor: `${accent}18` }]}>
              <Text style={[styles.eyebrowText, { color: accent }]}>
                {primaryBook.status === 'finished' ? t('home.recentlyFinished') : t('home.continueReadingUpper')}
              </Text>
            </View>
            <Text style={[styles.positionText, { color: colors.mutedForeground }]}>
              {positionLabel}
            </Text>
          </View>

          <View style={styles.heroBookRow}>
            {(() => {
              const primaryArt = resolveStarterBookArt(primaryBook.id);
              if (primaryArt) {
                return (
                  <View
                    style={[
                      styles.heroBookCover,
                      {
                        backgroundColor: '#FAF5E8',
                        overflow: 'hidden',
                        borderWidth: 1,
                        borderColor: `${accent}55`,
                      },
                    ]}
                  >
                    <Image source={primaryArt} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                  </View>
                );
              }
              return (
                <View style={[styles.heroBookCover, { backgroundColor: accent }]}>
                  <Text style={styles.heroBookCoverLetter}>
                    {primaryBook.title[0]?.toUpperCase() ?? 'R'}
                  </Text>
                </View>
              );
            })()}
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.heroBookTitle, { color: colors.foreground }]} numberOfLines={2}>
                {primaryBook.title}
              </Text>
              <Text style={[styles.heroBookAuthor, { color: colors.mutedForeground }]} numberOfLines={1}>
                {primaryBook.author || t('home.importedReading')}
              </Text>
            </View>
          </View>

          <View style={styles.heroProgressWrap}>
            <View style={[styles.heroProgressTrack, { backgroundColor: colors.muted }]}>
              <View
                style={[
                  styles.heroProgressFill,
                  {
                    backgroundColor: primaryBook.status === 'finished' ? colors.sageDeep : accent,
                    width: `${progressPct}%` as any,
                  },
                ]}
              />
            </View>
            <Text style={[styles.heroProgressPct, { color: colors.mutedForeground }]}>
              {progressPct}%
            </Text>
          </View>

          <View style={[styles.primaryCtaFull, { backgroundColor: colors.honey }]}>
            <Text style={styles.primaryCtaText}>
              {primaryBook.status === 'finished'
                ? t('home.readAgain')
                : completedSegments > 0
                ? t('home.continueReading')
                : t('home.startReading')}
            </Text>
            <Feather name="arrow-right" size={16} color="#1F1C18" />
          </View>
        </TouchableOpacity>
      </Animated.View>
    );
  };

  const renderStatsRow = () => (
    <View
      style={[
        styles.statsRow,
        {
          paddingHorizontal: isWide ? 0 : horizontalPadding,
          gap: isCompactPhone ? 8 : 10,
        },
        isWide && { marginBottom: 0 },
      ]}
    >
      {/* Streak Card */}
      <Animated.View style={{ flex: 1 }} entering={FadeInDown.delay(80).springify()}>
        <TouchableOpacity
          onPress={() => router.push('/(tabs)/stats')}
          activeOpacity={0.85}
          style={[
            styles.feltStatCard,
            isCompactPhone && styles.feltStatCardCompact,
            {
              backgroundColor: colors.card,
              borderColor:
                (profile?.streakCurrent ?? 0) > 0 ? `${colors.terracotta}66` : colors.border,
              shadowColor: colors.shadow,
            },
          ]}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 11,
              overflow: 'hidden',
              backgroundColor: '#FFFDF8',
              borderWidth: 1,
              borderColor:
                (profile?.streakCurrent ?? 0) > 0 ? `${colors.terracotta}55` : colors.border,
              opacity: (profile?.streakCurrent ?? 0) > 0 ? 1 : 0.72,
            }}
          >
            <Image
              source={APP_ART.streak}
              style={{ width: '100%', height: '100%' }}
              resizeMode="cover"
            />
          </View>
          <Text style={[styles.statBigNum, isCompactPhone && styles.statBigNumCompact, { color: colors.foreground }]}>
            {profile?.streakCurrent ?? 0}
          </Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>
            {t('home.dayStreak')}
          </Text>
        </TouchableOpacity>
      </Animated.View>

      {/* Daily Goal Ring */}
      <Animated.View style={{ flex: 1 }} entering={FadeInDown.delay(140).springify()}>
        <TouchableOpacity
          onPress={() => router.push('/(tabs)/stats')}
          activeOpacity={0.85}
          style={[
            styles.feltStatCard,
            isCompactPhone && styles.feltStatCardCompact,
            {
              backgroundColor: colors.card,
              borderColor: goalMet ? `${colors.sageDeep}66` : `${colors.honey}66`,
              shadowColor: colors.shadow,
            },
          ]}
        >
          <ProgressRing
            progress={goalProgress}
            size={isCompactPhone ? 58 : 68}
            strokeWidth={6}
            color={goalMet ? colors.sageDeep : colors.honeyDeep}
            trackColor={colors.muted}
          >
            <View style={styles.ringCenter}>
              <Text style={[styles.ringNum, { color: colors.foreground }]}>{todayMinutes}</Text>
              <Text style={[styles.ringMinLabel, { color: colors.mutedForeground }]}>{t('common.min')}</Text>
            </View>
          </ProgressRing>
          <Text
            style={[
              styles.statLabelMono,
              { color: goalMet ? colors.sageDeep : colors.mutedForeground, marginTop: 4 },
            ]}
          >
            {goalMet ? t('home.goalMet') : t('home.goalTarget', { minutes: goalMinutes })}
          </Text>
        </TouchableOpacity>
      </Animated.View>

      {/* Total XP */}
      <Animated.View style={{ flex: 1 }} entering={FadeInDown.delay(200).springify()}>
        <TouchableOpacity
          onPress={() => router.push('/(tabs)/stats')}
          activeOpacity={0.85}
          style={[
            styles.feltStatCard,
            isCompactPhone && styles.feltStatCardCompact,
            {
              backgroundColor: colors.card,
              borderColor: `${colors.slateDeep}55`,
              shadowColor: colors.shadow,
            },
          ]}
        >
          <Text style={[styles.statBigNum, isCompactPhone && styles.statBigNumCompact, { color: colors.slateDeep }]}>{xp}</Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>{t('home.totalXp')}</Text>
          <View style={[styles.xpTrack, { backgroundColor: colors.muted }]}>
            <View
              style={[
                styles.xpFill,
                { width: `${xpProgress.percent * 100}%` as any, backgroundColor: colors.slateDeep },
              ]}
            />
          </View>
          <Text style={[styles.xpNextMono, { color: colors.mutedForeground }]}>
            {t('home.xpToLevel', { xp: xpProgress.required - xpProgress.current, level: (profile?.level ?? 1) + 1 })}
          </Text>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );

  const renderCoachBanner = () => (
    <Animated.View
      entering={FadeInDown.delay(240).springify()}
      style={[styles.section, isWide && { paddingHorizontal: 0, marginBottom: 0 }]}
    >
      <TouchableOpacity
        testID="home-coach-banner"
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          router.push('/(tabs)/messages');
        }}
        activeOpacity={0.85}
      >
        <View
          style={[
            styles.coachBannerFelt,
            {
              backgroundColor: colors.card,
              borderColor: `${colors.terracotta}44`,
              shadowColor: colors.shadow,
            },
          ]}
        >
          <View style={[styles.coachAvatarCircle, { backgroundColor: `${colors.terracotta}18` }]}>
            <OwlMascot size={26} />
          </View>

          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.coachTitle, { color: colors.foreground }, dirStyle]}>
              {t('home.readingCoach')}
            </Text>
            <Text style={[styles.coachSub, { color: colors.mutedForeground }, dirStyle]} numberOfLines={2}>
              {t('home.readingCoachSub')}
            </Text>
          </View>

          <View style={styles.coachRightCol}>
            {hasFeature('sm2Flashcards') && dueFlashcards.length > 0 && (
              <View style={[styles.dueBadge, { backgroundColor: colors.destructive }]}>
                <Text style={styles.dueBadgeText}>{t('home.dueCount', { count: dueFlashcards.length })}</Text>
              </View>
            )}
            <View style={[styles.btnEnterMini, { backgroundColor: `${colors.terracotta}15` }]}>
              <Text style={[styles.btnEnterMiniText, { color: colors.terracotta }]}>{t('home.chatBtn')}</Text>
              <Feather name="chevron-right" size={14} color={colors.terracotta} />
            </View>
          </View>
        </View>
      </TouchableOpacity>
    </Animated.View>
  );

  const renderReviewCard = () => (
    <Animated.View
      entering={FadeInDown.delay(280).springify()}
      style={[isWide ? { paddingHorizontal: 0, marginBottom: 0 } : styles.section]}
    >
      <ReviewQueueCard />
    </Animated.View>
  );

  const renderStarterShelf = () => {
    if (books.length >= 2 || recommendedStarters.length === 0) return null;
    return (
      <Animated.View
        entering={FadeInDown.delay(300).springify()}
        style={[styles.section, isWide && { paddingHorizontal: 0, marginBottom: 0 }]}
      >
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.displayHeading, { color: colors.foreground }, dirStyle]}>
            {t('home.pickedForInterests')}
          </Text>
        </View>
        <View style={{ marginTop: 10, gap: 10 }}>
          {recommendedStarters.map((item) => (
            <TouchableOpacity
              key={item.id}
              testID={`starter-book-card-${item.id}`}
              onPress={() => handleOpenStarterPick(item)}
              activeOpacity={0.85}
              style={[
                styles.starterPickCard,
                { backgroundColor: colors.card, borderColor: colors.border, shadowColor: colors.shadow },
              ]}
            >
              {(() => {
                const starterArt = resolveStarterBookArt(item.id);
                if (starterArt) {
                  return (
                    <View
                      style={[
                        styles.starterCoverDot,
                        {
                          backgroundColor: '#FAF5E8',
                          overflow: 'hidden',
                          borderWidth: 1,
                          borderColor: `${item.coverColor}55`,
                        },
                      ]}
                    >
                      <Image source={starterArt} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                    </View>
                  );
                }
                return (
                  <View style={[styles.starterCoverDot, { backgroundColor: item.coverColor }]}>
                    <Text style={styles.starterCoverLetter}>{item.title[0]}</Text>
                  </View>
                );
              })()}
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.starterPickTitle, { color: colors.foreground }]} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={[styles.starterPickAuthor, { color: colors.mutedForeground }]} numberOfLines={1}>
                  {item.author} · {t('home.sectionsCount', { count: item.segments.length })}
                </Text>
              </View>
              <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
            </TouchableOpacity>
          ))}
        </View>
      </Animated.View>
    );
  };

  const renderUpNextSection = () => {
    if (otherActiveBooks.length === 0) return null;
    return (
      <Animated.View
        entering={FadeInRight.delay(260).springify()}
        style={[styles.section, isWide && { paddingHorizontal: 0, marginBottom: 0 }]}
      >
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.displayHeading, { color: colors.foreground }, dirStyle]}>
            {t('home.alsoInProgress')}
          </Text>
          <TouchableOpacity onPress={() => router.push('/(tabs)/library')}>
            <Text style={[styles.seeAllText, { color: colors.terracotta }]}>{t('home.seeLibrary')}</Text>
          </TouchableOpacity>
        </View>
        <View style={{ marginTop: 12 }}>
          {otherActiveBooks.map((book, idx) => (
            <BookCard
              key={book?.id || `curr-${idx}`}
              book={book}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                if (book?.id) router.push(`/reader/${book.id}`);
              }}
            />
          ))}
        </View>
      </Animated.View>
    );
  };

  const renderKidSharedSection = () => {
    if (effectiveRole !== 'kid' || kidSharedBooks.length === 0) return null;
    return (
      <Animated.View
        entering={FadeInDown.delay(180).springify()}
        style={[styles.section, isWide && { paddingHorizontal: 0, marginBottom: 0 }]}
      >
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.displayHeading, { color: colors.foreground }, dirStyle]}>
            {t('home.fromYourParent')}
          </Text>
          <TouchableOpacity onPress={() => router.push('/(tabs)/library')}>
            <Text style={[styles.seeAllText, { color: colors.terracotta }]}>{t('home.seeLibrary')}</Text>
          </TouchableOpacity>
        </View>
        <View style={{ marginTop: 10, gap: 10 }}>
          {kidSharedBooks.map((item) => {
            const bookId = item.bookSnapshot?.id || item.bookId;
            const accent = item.bookSnapshot?.coverColor || colors.terracotta;
            const progressPct = Math.min(100, Math.max(0, Math.round(item.progressPct || 0)));
            return (
              <TouchableOpacity
                key={item.id}
                onPress={() => {
                  triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
                  if (bookId) router.push(`/reader/${bookId}`);
                }}
                activeOpacity={0.85}
                style={[
                  styles.starterPickCard,
                  {
                    backgroundColor: colors.card,
                    borderColor: `${accent}55`,
                    shadowColor: colors.shadow,
                  },
                ]}
              >
                {(() => {
                  const sharedArt = resolveStarterBookArt(bookId);
                  if (sharedArt) {
                    return (
                      <View
                        style={[
                          styles.starterCoverDot,
                          {
                            backgroundColor: '#FAF5E8',
                            overflow: 'hidden',
                            borderWidth: 1,
                            borderColor: `${accent}55`,
                          },
                        ]}
                      >
                        <Image source={sharedArt} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                      </View>
                    );
                  }
                  return (
                    <View style={[styles.starterCoverDot, { backgroundColor: accent }]}>
                      <Text style={styles.starterCoverLetter}>
                        {(item.bookSnapshot?.title || 'B')[0]?.toUpperCase()}
                      </Text>
                    </View>
                  );
                })()}
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={[styles.starterPickTitle, { color: colors.foreground }]} numberOfLines={1}>
                    {item.bookSnapshot?.title || 'Shared Book'}
                  </Text>
                  <Text style={[styles.starterPickAuthor, { color: colors.mutedForeground }]} numberOfLines={1}>
                    {t('home.starsReward', { pct: progressPct, stars: item.rewardStars })}
                    {item.rewardGoal ? ` · ${item.rewardGoal}` : ''}
                  </Text>
                </View>
                <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
              </TouchableOpacity>
            );
          })}
        </View>
      </Animated.View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientArtBackdrop
        source={effectiveRole === 'kid' ? culturalTheme.heroArt : THEME_ART.individualAtelier}
        opacity={effectiveRole === 'kid' ? undefined : isDark ? 0.14 : 0.10}
      />
      <ScrollView
        style={[styles.container, { backgroundColor: 'transparent' }]}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: topPad,
            paddingBottom: Math.max(botPad, tabBar.clearance) + 24,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {effectiveRole === 'kid' ? (
          <>
            <KidHeroAdventureBanner
              kidName={displayName}
              level={profile?.level ?? 1}
              starBalance={activeKidProfile?.rewardStars ?? 0}
              tokenBalance={activeKidProfile?.tokenBalance ?? 0}
              horizontalPadding={horizontalPadding}
              onOpenThemeModal={() => setShowThemeModal(true)}
              onPressImport={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                router.push('/import');
              }}
            />
            <KidHomeBanner horizontalPadding={horizontalPadding} />
            <KidQuestCard
              kidName={displayName}
              starBalance={activeKidProfile?.rewardStars ?? 0}
              activeSharedBook={activeKidSharedBook}
              horizontalPadding={horizontalPadding}
            />
          </>
        ) : (
          /* ── Individual: Minimal Transparent Reading Atelier Header ── */
          <View
            testID="individual-atelier-banner"
            style={{
              paddingHorizontal: horizontalPadding,
              marginBottom: 24,
              gap: 16,
            }}
          >
            {/* Row 1: Badge + Theme Picker */}
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <View
                style={{
                  backgroundColor: `${colors.card}E0`,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 999,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                }}
              >
                <Text style={{ color: colors.slateDeep, fontSize: 10, fontFamily: 'Inter_700Bold', letterSpacing: 1 }}>
                  {t('home.roleAtelier')}
                </Text>
              </View>

              <TouchableOpacity
                testID="individual-theme-picker-btn"
                onPress={() => setShowThemeModal(true)}
                activeOpacity={0.85}
                style={{
                  backgroundColor: `${colors.card}E6`,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 999,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: culturalTheme.swatches[0] }} />
                <Text style={{ color: colors.foreground, fontSize: 11, fontFamily: 'Inter_600SemiBold' }}>
                  {culturalTheme.shortLabel}
                </Text>
                <Feather name="chevron-down" size={12} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>

            {/* Row 2: Avatar + Greeting + Name + Lv + Import */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 42, height: 42, borderRadius: 12, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: colors.border }}>
                <Image source={APP_ART.individualFocus} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={styles.greetingMetaRow}>
                  <Text style={[styles.greetingEyebrow, { color: colors.mutedForeground }]}>
                    {greeting} · {culturalTheme.title}
                  </Text>
                  <View style={[styles.levelPill, { backgroundColor: `${colors.slateDeep}18` }]}>
                    <Text style={[styles.levelPillText, { color: colors.slateDeep }]}>
                      Lv {profile?.level ?? 1}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.greetingTitle, { color: colors.foreground, fontSize: 28, lineHeight: 34 }]} numberOfLines={1}>
                  {displayName}
                </Text>
              </View>

              <TouchableOpacity
                testID="home-import-btn"
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  router.push('/import');
                }}
                style={[
                  styles.importHeaderBtn,
                  {
                    borderColor: `${colors.slateDeep}55`,
                    backgroundColor: `${colors.card}E0`,
                    borderRadius: 10,
                  },
                ]}
                activeOpacity={0.8}
              >
                <Feather name="plus" size={14} color={colors.slateDeep} />
                <Text style={[styles.importHeaderBtnText, { color: colors.slateDeep }]}>{t('common.import')}</Text>
              </TouchableOpacity>
            </View>

            {/* Row 3: Verified Native Literary Motto + Translation + Attribution */}
            <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: `${colors.border}CC`, paddingTop: 12 }}>
              <Text
                style={{
                  fontSize: 15,
                  fontFamily: 'Newsreader_400Regular_Italic',
                  color: colors.foreground,
                  lineHeight: 22,
                  textAlign: 'left',
                  writingDirection: 'auto',
                }}
              >
                {culturalTheme.literaryMottoNative}
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  fontFamily: 'Inter_400Regular',
                  color: colors.mutedForeground,
                  lineHeight: 19,
                }}
              >
                {culturalTheme.literaryMotto}
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  fontFamily: 'Inter_500Medium',
                  color: colors.mutedForeground,
                }}
              >
                — {culturalTheme.mottoAttribution}
              </Text>
            </View>
          </View>
        )}

      {/* ── Responsive Dashboard Area ── */}
      {effectiveRole === 'kid' ? (
        isWide ? (
          <View style={[styles.dashboardRow, { paddingHorizontal: horizontalPadding }]}>
            <View style={styles.dashboardLeftCol}>
              {renderPrimaryReadingCard()}
              {renderKidSharedSection()}
              {kidSharedBooks.length === 0 && renderStarterShelf()}
              {renderUpNextSection()}
            </View>

            <View style={styles.dashboardRightCol}>
              {renderStatsRow()}
              {kidSharedBooks.length === 0 && renderCoachBanner()}
            </View>
          </View>
        ) : (
          <>
            {renderPrimaryReadingCard()}
            {renderKidSharedSection()}
            {renderStatsRow()}
            {kidSharedBooks.length === 0 && renderStarterShelf()}
            {kidSharedBooks.length === 0 && renderCoachBanner()}
            {renderUpNextSection()}
          </>
        )
      ) : isWide ? (
        <View style={[styles.dashboardRow, { paddingHorizontal: horizontalPadding }]}>
          <View style={styles.dashboardLeftCol}>
            {renderPrimaryReadingCard()}
            {renderStarterShelf()}
            <WhileYouWereAwayCard
              style={{ paddingHorizontal: 0, marginBottom: 0 }}
              onOpenCoach={() => router.push('/(tabs)/messages')}
            />
            {renderUpNextSection()}
          </View>

          <View style={styles.dashboardRightCol}>
            {renderStatsRow()}
            {renderCoachBanner()}
            {renderReviewCard()}
          </View>
        </View>
      ) : (
        <>
          {renderPrimaryReadingCard()}
          {renderStatsRow()}
          {renderStarterShelf()}
          <WhileYouWereAwayCard onOpenCoach={() => router.push('/(tabs)/messages')} />
          {renderReviewCard()}
          {renderCoachBanner()}
          {renderUpNextSection()}
        </>
      )}
    </ScrollView>
    <CulturalThemeModal
      visible={showThemeModal}
      onClose={() => setShowThemeModal(false)}
    />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: {
    maxWidth: 1200,
    width: '100%',
    marginHorizontal: 'auto',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 18,
    gap: 12,
  },
  greetingMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  greetingEyebrow: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  levelPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  levelPillText: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
  },
  greetingTitle: {
    fontSize: 28,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 34,
    letterSpacing: -0.3,
  },
  importHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  importHeaderBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  dashboardRow: {
    flexDirection: 'row',
    gap: 24,
    paddingHorizontal: 20,
    alignItems: 'flex-start',
    marginBottom: 24,
  },
  dashboardLeftCol: {
    flex: 1.15,
    gap: 20,
  },
  dashboardRightCol: {
    flex: 0.85,
    gap: 20,
  },
  heroWrapper: {
    paddingHorizontal: 20,
    marginBottom: 18,
  },
  heroCard: {
    borderRadius: 24,
    borderWidth: 1.5,
    padding: 20,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 16,
    elevation: 4,
    gap: 14,
  },
  heroIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: 24,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 30,
  },
  heroSubtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    lineHeight: 21,
  },
  emptyCtaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  emptyCtaColumn: {
    flexDirection: 'column',
  },
  ctaFullWidth: {
    flex: 0,
    width: '100%',
  },
  primaryCta: {
    flex: 1,
    minWidth: 140,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 14,
  },
  primaryCtaFull: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    marginTop: 2,
  },
  primaryCtaText: {
    color: '#1F1C18',
    fontSize: 14.5,
    fontFamily: 'Inter_700Bold',
  },
  secondaryCta: {
    flex: 1,
    minWidth: 140,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  secondaryCtaText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  eyebrowPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  eyebrowText: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.8,
  },
  positionText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  heroBookRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  heroBookCover: {
    width: 54,
    height: 72,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBookCoverLetter: {
    color: '#FFFDF8',
    fontSize: 26,
    fontFamily: 'Newsreader_700Bold',
  },
  heroBookTitle: {
    fontSize: 20,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 25,
  },
  heroBookAuthor: {
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
  },
  heroProgressWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  heroProgressTrack: {
    flex: 1,
    height: 7,
    borderRadius: 3.5,
    overflow: 'hidden',
  },
  heroProgressFill: {
    height: '100%',
    borderRadius: 3.5,
  },
  heroProgressPct: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    minWidth: 34,
    textAlign: 'right',
  },
  statsRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    gap: 10,
    marginBottom: 18,
  },
  feltStatCard: {
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 13,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 118,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 2,
  },
  feltStatCardCompact: {
    borderRadius: 16,
    padding: 10,
    minHeight: 108,
  },
  statBigNum: {
    fontSize: 24,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 28,
  },
  statBigNumCompact: {
    fontSize: 21,
    lineHeight: 24,
  },
  statLabelMono: {
    fontSize: 9.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.7,
    textAlign: 'center',
  },
  ringCenter: { alignItems: 'center' },
  ringNum: { fontSize: 17, fontFamily: 'Newsreader_700Bold' },
  ringMinLabel: { fontSize: 10, fontFamily: 'Inter_500Medium', marginTop: -3 },
  xpTrack: {
    width: '100%',
    height: 5,
    borderRadius: 2.5,
    overflow: 'hidden',
    marginTop: 2,
  },
  xpFill: {
    height: '100%',
    borderRadius: 2.5,
  },
  xpNextMono: {
    fontSize: 9.5,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
  },
  section: {
    paddingHorizontal: 20,
    marginBottom: 18,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  displayHeading: {
    fontSize: 20,
    fontFamily: 'Newsreader_700Bold',
    letterSpacing: -0.2,
  },
  seeAllText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  coachBannerFelt: {
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 2,
  },
  coachAvatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starterPickCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 13,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  starterCoverDot: {
    width: 38,
    height: 46,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starterCoverLetter: {
    color: '#FFFDF8',
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
  },
  starterPickTitle: {
    fontSize: 15,
    fontFamily: 'Newsreader_700Bold',
  },
  starterPickAuthor: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
  },
  coachTitle: {
    fontSize: 16,
    fontFamily: 'Newsreader_700Bold',
  },
  coachSub: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 17,
  },
  coachRightCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dueBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
  },
  dueBadgeText: {
    color: '#FFF',
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
  },
  btnEnterMini: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  btnEnterMiniText: {
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
});
