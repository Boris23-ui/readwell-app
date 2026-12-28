import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, LayoutAnimation, Image } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { useCoach } from '@/context/CoachContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { useLanguage } from '@/context/LanguageContext';
import { getDueReviews, ReviewItem, processReviewResult } from '@/utils/reviewQueue';
import { FlashcardDeckModal } from './FlashcardDeckModal';
import { APP_ART } from '@/constants/appArt';

export function ReviewQueueCard() {
  const colors = useColors();
  const { t } = useLanguage();
  const { user } = useAuth();
  const userId = user?.uid || 'guest_user';
  const { dueFlashcards, flashcards } = useCoach();
  const { hasFeature, openUpgradeModal } = useEntitlements();

  const [items, setItems] = useState<ReviewItem[]>([]);
  const [activeItem, setActiveItem] = useState<ReviewItem | null>(null);
  const [showAnswer, setShowAnswer] = useState(false);
  const [showFlashcardDeck, setShowFlashcardDeck] = useState(false);

  const loadItems = useCallback(async () => {
    const due = await getDueReviews(3, userId);
    setItems(due);
    setActiveItem((prev) => {
      if (due.length === 0) return null;
      if (prev && due.some((d) => d.id === prev.id)) return prev;
      return due[0];
    });
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      loadItems();
    }, [loadItems]),
  );

  const handleReveal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setShowAnswer(true);
  };

  const handleScore = async (correct: boolean) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (!activeItem) return;

    await processReviewResult(activeItem.id, correct, userId);
    setShowAnswer(false);

    const due = await getDueReviews(3, userId);
    setItems(due);
    if (due.length > 0) {
      setActiveItem(due[0]);
    } else {
      setActiveItem(null);
    }
  };

  const handleOpenFlashcards = () => {
    if (!hasFeature('sm2Flashcards')) {
      openUpgradeModal({ feature: 'sm2Flashcards' });
      return;
    }
    setShowFlashcardDeck(true);
  };

  const hasFlashcardAccess = hasFeature('sm2Flashcards');
  const dueCardsCount = hasFlashcardAccess ? dueFlashcards.length : 0;

  if (items.length === 0 && dueCardsCount === 0 && (!hasFlashcardAccess || flashcards.length === 0)) {
    return null;
  }

  return (
    <View
      testID="review-queue-card"
      style={[
        styles.container,
        { backgroundColor: colors.card, borderColor: `${colors.honey}66`, shadowColor: colors.shadow },
      ]}
    >
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 28, height: 28, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, backgroundColor: '#FFFDF8' }}>
            <Image source={APP_ART.flashcards} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          </View>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {items.length > 0 ? t('home.spacedRepetition') : t('home.conceptFlashcards')}
          </Text>
        </View>
        <Text style={[styles.count, { color: colors.mutedForeground }]}>
          {items.length > 0
            ? t('home.questionsDue', { count: items.length })
            : t('home.dueCount', { count: dueCardsCount })}
        </Text>
      </View>

      {activeItem && (
        <View style={styles.cardContent}>
          <Text style={[styles.bookTitle, { color: colors.primary }]}>{activeItem.bookTitle}</Text>
          <Text style={[styles.prompt, { color: colors.foreground }]}>{activeItem.question.prompt}</Text>

          {showAnswer ? (
            <View style={{ gap: 16 }}>
              <View style={[styles.answerBox, { backgroundColor: `${colors.sage}15`, borderColor: `${colors.sageDeep}40` }]}>
                <Text style={[styles.correctAnswerLabel, { color: colors.sageDeep }]}>{t('home.correctAnswer')}</Text>
                <Text style={[styles.correctAnswerText, { color: colors.foreground }]}>
                  {activeItem.question.options?.[activeItem.question.correctIndex!]}
                </Text>
              </View>

              {activeItem.question.evidenceQuote && (
                <View style={[styles.answerBox, { backgroundColor: `${colors.primary}10`, borderColor: `${colors.primary}30` }]}>
                  <Text style={[styles.correctAnswerLabel, { color: colors.primary }]}>{t('home.originalEvidence')}</Text>
                  <Text style={[styles.evidenceText, { color: colors.foreground }]}>
                    "{activeItem.question.evidenceQuote}"
                  </Text>
                </View>
              )}

              <View style={styles.actionRow}>
                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.destructive }]} onPress={() => handleScore(false)}>
                  <Feather name="x" size={16} color="#FFF" />
                  <Text style={styles.btnText}>{t('home.stillMissed')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.sageDeep }]} onPress={() => handleScore(true)}>
                  <Feather name="check" size={16} color="#FFF" />
                  <Text style={styles.btnText}>{t('home.gotIt')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              onPress={handleReveal}
              style={[styles.revealBtn, { backgroundColor: colors.honey }]}
              activeOpacity={0.8}
            >
              <Text style={styles.revealText}>{t('home.revealAnswer')}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Unified SM-2 Flashcard Bridge */}
      <TouchableOpacity
        testID="review-queue-flashcards-btn"
        onPress={handleOpenFlashcards}
        style={[
          styles.flashcardsStrip,
          { backgroundColor: colors.cardFelt, borderColor: colors.border },
        ]}
        activeOpacity={0.85}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
          <Feather name="layers" size={15} color={colors.primary} />
          <Text style={[styles.flashcardsStripText, { color: colors.foreground }]} numberOfLines={1}>
            {hasFlashcardAccess
              ? t('home.sm2FlashcardsDue', { count: dueCardsCount })
              : t('home.unlockSm2Pro')}
          </Text>
        </View>
        <Feather name="chevron-right" size={15} color={colors.mutedForeground} />
      </TouchableOpacity>

      <FlashcardDeckModal
        visible={showFlashcardDeck}
        onClose={() => setShowFlashcardDeck(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 22,
    borderWidth: 2,
    padding: 20,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 3,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 16,
    fontFamily: 'Newsreader_700Bold',
  },
  count: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  cardContent: {
    gap: 12,
  },
  bookTitle: {
    fontSize: 12,
    fontFamily: 'Inter_700Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  prompt: {
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 24,
  },
  revealBtn: {
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  revealText: {
    color: '#1F1C18',
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  answerBox: {
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
  },
  correctAnswerLabel: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  correctAnswerText: {
    fontSize: 16,
    fontFamily: 'Inter_500Medium',
  },
  evidenceText: {
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
    fontStyle: 'italic',
    lineHeight: 22,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  btn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    gap: 8,
  },
  btnText: {
    color: '#FFF',
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  flashcardsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  flashcardsStripText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
});
