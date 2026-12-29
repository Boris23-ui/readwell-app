import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { APP_ART } from '@/constants/appArt';
import { fetchKidStorySparkApi, type KidStorySparkResponse } from '@/utils/api';
import type { SharedBookAssignment } from '@/types';

export interface KidQuestCardProps {
  kidName: string;
  starBalance: number;
  activeSharedBook?: SharedBookAssignment | null;
  horizontalPadding?: number;
}

export function KidQuestCard({
  kidName,
  starBalance,
  activeSharedBook,
  horizontalPadding = 20,
}: KidQuestCardProps) {
  const colors = useColors();
  const { culturalTheme } = useThemeMode();
  const { t } = useLanguage();
  const [spark, setSpark] = useState<KidStorySparkResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bookTitle = activeSharedBook?.bookSnapshot?.title || 'your next story';
  const questBookId = activeSharedBook?.bookSnapshot?.id || activeSharedBook?.bookId || null;
  const progressPct = Math.max(0, Math.min(100, Math.round(activeSharedBook?.progressPct ?? 0)));
  const goalStars = activeSharedBook?.rewardStars ?? 25;

  const handleGetSpark = async () => {
    if (isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetchKidStorySparkApi({
        bookTitle,
        kidName,
        recentScore: activeSharedBook?.lastQuizScore ?? undefined,
      });
      setSpark(res);
    } catch {
      setError(t('home.sparkError'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <View style={[styles.wrap, { paddingHorizontal: horizontalPadding }]}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: `${colors.primary}55`,
            borderRadius: colors.roleStyle.cardRadius,
            borderWidth: colors.roleStyle.borderWidth,
            shadowColor: colors.shadow,
          },
        ]}
      >
        <View style={styles.topRow}>
          <View style={[styles.artWrap, { backgroundColor: '#FFFDF8', borderColor: `${colors.primary}44` }]}>
            <Image source={culturalTheme.heroArt} style={styles.artImg} resizeMode="cover" />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.eyebrow, { color: colors.primary }]}>
              {activeSharedBook
                ? t('home.yourReadingQuest')
                : t('home.questShort', { theme: culturalTheme.shortLabel.toUpperCase() })}
            </Text>
            <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
              {activeSharedBook
                ? bookTitle
                : t('home.questReadyTitle', { name: kidName })}
            </Text>
            <Text style={[styles.sub, { color: colors.mutedForeground }]} numberOfLines={2}>
              {activeSharedBook?.rewardGoal
                ? t('home.questGoal', { goal: activeSharedBook.rewardGoal })
                : t('home.questEarnSub', { stars: goalStars })}
            </Text>
          </View>
          <View style={[styles.starArtBadge, { backgroundColor: `${colors.honey}2E`, borderColor: `${colors.honeyDeep}55` }]}>
            <Image source={APP_ART.rewardStar} style={styles.starImg} resizeMode="cover" />
            <Text style={[styles.starCount, { color: colors.honeyDeep }]}>{starBalance}</Text>
          </View>
        </View>

        {activeSharedBook && (
          <View style={styles.progressSection}>
            <View style={[styles.progressTrack, { backgroundColor: colors.muted }]}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${progressPct}%` as any,
                    backgroundColor: progressPct >= 100 ? '#22C55E' : colors.sageDeep,
                  },
                ]}
              />
            </View>
            <Text style={[styles.progressText, { color: colors.mutedForeground }]}>
              {progressPct}%
            </Text>
          </View>
        )}

        {questBookId && (
          <TouchableOpacity
            testID="kid-quest-open-book-btn"
            onPress={() => router.push(`/reader/${questBookId}`)}
            activeOpacity={0.85}
            style={[
              styles.sparkBtn,
              { backgroundColor: colors.primary },
            ]}
          >
            <Feather name="book-open" size={14} color="#FFFDF8" />
            <Text style={[styles.sparkBtnText, { color: '#FFFDF8' }]}>
              {progressPct > 0 ? t('home.continueReading') : t('home.startReading')}
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          testID="kid-story-spark-btn"
          onPress={handleGetSpark}
          disabled={isLoading}
          activeOpacity={0.85}
          style={[
            styles.sparkBtn,
            { backgroundColor: colors.honey },
          ]}
        >
          {isLoading ? (
            <ActivityIndicator size="small" color="#1F1C18" />
          ) : (
            <>
              <Feather name="zap" size={14} color="#1F1C18" />
              <Text style={styles.sparkBtnText}>
                {spark ? t('home.newStorySpark') : t('home.getStorySpark')}
              </Text>
            </>
          )}
        </TouchableOpacity>

        {error && (
          <Text style={[styles.errorText, { color: colors.destructive }]}>{error}</Text>
        )}

        {spark && (
          <View
            testID="kid-story-spark-result"
            style={[
              styles.sparkBox,
              {
                backgroundColor: colors.cardFelt,
                borderColor: `${colors.honeyDeep}44`,
              },
            ]}
          >
            <View style={styles.sparkBadgeRow}>
              <View style={[styles.badgePill, { backgroundColor: `${colors.sage}33` }]}>
                <Feather name="award" size={11} color={colors.sageDeep} />
                <Text style={[styles.badgePillText, { color: colors.sageDeep }]}>
                  {t('home.nextBadge', { badge: spark.badgeIdea })}
                </Text>
              </View>
            </View>
            <Text style={[styles.sparkText, { color: colors.foreground }]}>
              {spark.spark}
            </Text>
            <Text style={[styles.questionText, { color: colors.terracotta }]}>
              {t('home.wonderQuestion', { question: spark.curiosityQuestion })}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginBottom: 16,
  },
  card: {
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 16,
    gap: 12,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 2,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  artWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  artImg: {
    width: '100%',
    height: '100%',
  },
  eyebrow: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.9,
  },
  title: {
    fontSize: 17,
    fontFamily: 'Newsreader_600SemiBold',
  },
  sub: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 17,
  },
  starArtBadge: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 2,
  },
  starImg: {
    width: 26,
    height: 26,
    borderRadius: 8,
  },
  starCount: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
  },
  progressSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  progressTrack: {
    flex: 1,
    height: 8,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  progressText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    width: 34,
    textAlign: 'right',
  },
  sparkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  sparkBtnText: {
    color: '#1F1C18',
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  errorText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  sparkBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  sparkBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  badgePillText: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
  },
  sparkText: {
    fontSize: 13.5,
    fontFamily: 'Inter_500Medium',
    lineHeight: 19,
  },
  questionText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    lineHeight: 18,
  },
});
