import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import {
  containsRTLScript,
  ensureReadableAccent,
  readableTextOnFill,
} from '@/utils/colorContrast';
import { useCoach } from '@/context/CoachContext';
import { useApp } from '@/context/CloudAppContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { exportReaderNotes } from '@/utils/exportNotes';
import { showAlert, showToast } from '@/utils/alert';
import { Flashcard } from '@/types';

interface Props {
  visible: boolean;
  onClose: () => void;
}

export function FlashcardDeckModal({ visible, onClose }: Props) {
  const colors = useColors();
  const { t, isRTL } = useLanguage();
  const insets = useSafeAreaInsets();
  const rateAgain = ensureReadableAccent(colors.destructive, colors.card, 4.5);
  const rateHard = ensureReadableAccent(colors.terracotta, colors.card, 4.5);
  const rateGood = ensureReadableAccent(colors.slateDeep, colors.card, 4.5);
  const rateEasy = ensureReadableAccent(colors.sageDeep, colors.card, 4.5);
  const onPrimaryText = readableTextOnFill(colors.primary);
  const { flashcards, dueFlashcards, reviewCard, addCard } = useCoach();
  const { books, profile } = useApp();
  const { hasFeature, openUpgradeModal } = useEntitlements();

  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');
  const [newType, setNewType] = useState<Flashcard['cardType']>('concept');

  const deck = dueFlashcards.length > 0 ? dueFlashcards : flashcards;
  const safeIndex = deck.length > 0 ? Math.min(currentIndex, deck.length - 1) : 0;
  const currentCard = deck[safeIndex];

  const handleFlip = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    setIsFlipped(prev => !prev);
  };

  const handleRate = async (quality: number) => {
    if (!currentCard) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    try {
      await reviewCard(currentCard.id, quality, currentCard.front);
      setIsFlipped(false);
      if (safeIndex >= deck.length - 1) {
        setCurrentIndex(0);
      } else {
        setCurrentIndex(safeIndex + 1);
      }
    } catch {
      // 402 upgrade modal already triggered by CoachContext/api
    }
  };

  const handleCreate = async () => {
    if (!newFront.trim() || !newBack.trim()) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    try {
      await addCard({
        front: newFront.trim(),
        back: newBack.trim(),
        cardType: newType,
      });
      setNewFront('');
      setNewBack('');
      setShowAddForm(false);
    } catch {
      // 402 upgrade modal already triggered by CoachContext/api
    }
  };

  const handleExportDeck = async (format: 'markdown' | 'csv') => {
    if (!hasFeature('notesExport')) {
      openUpgradeModal({ feature: 'notesExport' });
      return;
    }
    try {
      const result = await exportReaderNotes(format, {
        userName: profile?.name,
        books,
        flashcards,
      });
      showToast(`Exported ${result.filename}`, 'success');
    } catch {
      showAlert('Export Error', 'Unable to export flashcards right now.');
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.modalCard,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              paddingBottom: Platform.OS === 'web' ? 0 : insets.bottom,
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <View style={styles.headerLeft}>
              <View style={[styles.iconWrap, { backgroundColor: `${colors.primary}18` }]}>
                <Feather name="layers" size={20} color={colors.primary} />
              </View>
              <View>
                <Text style={[styles.title, { color: colors.foreground }]}>{t('fc.title')}</Text>
                <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                  {dueFlashcards.length} due for review • SM-2 Spaced Repetition
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TouchableOpacity
                onPress={() => handleExportDeck('csv')}
                style={[styles.closeBtn, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}
                accessibilityLabel="Export flashcards as CSV"
              >
                <Feather name="download" size={16} color={colors.primary} />
              </TouchableOpacity>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <Feather name="x" size={20} color={colors.foreground} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Toggle Add Form */}
          <View style={styles.tabRow}>
            <TouchableOpacity
              onPress={() => setShowAddForm(false)}
              style={[
                styles.tabBtn,
                !showAddForm && [styles.tabBtnActive, { backgroundColor: `${colors.primary}15`, borderColor: colors.primary }],
              ]}
            >
              <Text style={[styles.tabBtnText, { color: !showAddForm ? colors.primary : colors.mutedForeground }]}>
                Review Deck ({deck.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setShowAddForm(true)}
              style={[
                styles.tabBtn,
                showAddForm && [styles.tabBtnActive, { backgroundColor: `${colors.primary}15`, borderColor: colors.primary }],
              ]}
            >
              <Feather name="plus" size={14} color={showAddForm ? colors.primary : colors.mutedForeground} />
              <Text style={[styles.tabBtnText, { color: showAddForm ? colors.primary : colors.mutedForeground }]}>
                {t('fc.newCard')}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Content Area */}
          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {showAddForm ? (
              <Animated.View entering={FadeInDown.springify()} style={styles.formWrap}>
                <Text style={[styles.formLabel, { color: colors.foreground }]}>{t('fc.front')}</Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      color: colors.foreground,
                      borderColor: colors.border,
                      backgroundColor: colors.card,
                      writingDirection: isRTL || containsRTLScript(newFront) ? 'rtl' : 'ltr',
                      textAlign: isRTL || containsRTLScript(newFront) ? 'right' : 'left',
                    },
                  ]}
                  placeholder={t('fc.frontPlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={newFront}
                  onChangeText={setNewFront}
                />

                <Text style={[styles.formLabel, { color: colors.foreground, marginTop: 14 }]}>{t('fc.back')}</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.multilineInput,
                    {
                      color: colors.foreground,
                      borderColor: colors.border,
                      backgroundColor: colors.card,
                      writingDirection: isRTL || containsRTLScript(newBack) ? 'rtl' : 'ltr',
                      textAlign: isRTL || containsRTLScript(newBack) ? 'right' : 'left',
                    },
                  ]}
                  placeholder={t('fc.backPlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={newBack}
                  onChangeText={setNewBack}
                  multiline
                  numberOfLines={4}
                />

                <Text style={[styles.formLabel, { color: colors.foreground, marginTop: 14 }]}>{t('fc.cardType')}</Text>
                <View style={styles.typeRow}>
                  {(['concept', 'vocabulary', 'theme', 'quote'] as const).map(cardType => (
                    <TouchableOpacity
                      key={cardType}
                      onPress={() => setNewType(cardType)}
                      style={[
                        styles.typeChip,
                        { borderColor: colors.border },
                        newType === cardType && { backgroundColor: colors.primary, borderColor: colors.primary },
                      ]}
                    >
                      <Text style={[styles.typeChipText, { color: newType === cardType ? onPrimaryText : colors.foreground }]}>
                        {cardType}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TouchableOpacity
                  onPress={handleCreate}
                  disabled={!newFront.trim() || !newBack.trim()}
                  style={[
                    styles.primaryBtn,
                    { backgroundColor: newFront.trim() && newBack.trim() ? colors.primary : colors.muted },
                  ]}
                >
                  <Text
                    style={[
                      styles.primaryBtnText,
                      { color: newFront.trim() && newBack.trim() ? onPrimaryText : colors.mutedForeground },
                    ]}
                  >
                    {t('fc.save')}
                  </Text>
                </TouchableOpacity>
              </Animated.View>
            ) : deck.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Animated.View entering={ZoomIn.springify()} style={[styles.emptyCircle, { backgroundColor: `${colors.primary}12` }]}>
                  <Feather name="check-circle" size={40} color={colors.primary} />
                </Animated.View>
                <Text style={[styles.emptyTitle, { color: colors.foreground }]}>{t('fc.caughtUp')}</Text>
                <Text style={[styles.emptySubtitle, { color: colors.mutedForeground }]}>
                  {t('fc.emptySub')}
                </Text>
                <TouchableOpacity
                  onPress={() => setShowAddForm(true)}
                  style={[styles.secondaryBtn, { borderColor: colors.primary }]}
                >
                  <Text style={[styles.secondaryBtnText, { color: colors.primary }]}>{t('fc.create')}</Text>
                </TouchableOpacity>
              </View>
            ) : currentCard ? (
              <View style={styles.deckWrap}>
                <View style={styles.cardHeader}>
                  <View style={[styles.badgePill, { backgroundColor: `${colors.primary}15` }]}>
                    <Text style={[styles.badgePillText, { color: colors.primary }]}>
                      {currentCard.cardType.toUpperCase()}
                    </Text>
                  </View>
                  <Text style={[styles.cardCounter, { color: colors.mutedForeground }]}>
                    {safeIndex + 1} of {deck.length}
                  </Text>
                </View>

                {/* Flip Card */}
                <TouchableOpacity
                  onPress={handleFlip}
                  activeOpacity={0.9}
                  style={[
                    styles.flashcard,
                    {
                      backgroundColor: colors.card,
                      borderColor: isFlipped ? colors.primary : colors.border,
                      borderWidth: isFlipped ? 1.5 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.cardSideHint, { color: colors.mutedForeground }]}>
                    {isFlipped ? 'ANSWER / INSIGHT' : 'QUESTION / CONCEPT (Tap to flip)'}
                  </Text>
                  <Text
                    style={[
                      styles.cardText,
                      {
                        color: colors.foreground,
                        writingDirection:
                          isRTL || containsRTLScript(isFlipped ? currentCard.back : currentCard.front)
                            ? 'rtl'
                            : 'ltr',
                        textAlign:
                          isRTL || containsRTLScript(isFlipped ? currentCard.back : currentCard.front)
                            ? 'right'
                            : 'left',
                      },
                    ]}
                  >
                    {isFlipped ? currentCard.back : currentCard.front}
                  </Text>
                  {currentCard.bookTitle ? (
                    <Text style={[styles.cardSource, { color: colors.mutedForeground }]}>
                      From: {currentCard.bookTitle} {currentCard.chapter ? `• Ch. ${currentCard.chapter}` : ''}
                    </Text>
                  ) : null}
                </TouchableOpacity>

                {/* SM-2 Quality Rating Buttons (visible once flipped) */}
                {isFlipped ? (
                  <Animated.View entering={FadeInDown.springify()} style={styles.ratingSection}>
                    <Text style={[styles.ratePrompt, { color: colors.mutedForeground }]}>{t('fc.rate')}</Text>
                    <View style={styles.ratingButtonsRow}>
                      <TouchableOpacity
                        testID="fc-rate-again"
                        onPress={() => handleRate(0)}
                        style={[styles.rateBtn, { backgroundColor: `${rateAgain}1A`, borderColor: rateAgain }]}
                      >
                        <Text style={[styles.rateBtnNum, { color: rateAgain }]}>{t('fc.again')}</Text>
                        <Text style={[styles.rateBtnSub, { color: rateAgain }]}>1 day</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        testID="fc-rate-hard"
                        onPress={() => handleRate(2)}
                        style={[styles.rateBtn, { backgroundColor: `${rateHard}1A`, borderColor: rateHard }]}
                      >
                        <Text style={[styles.rateBtnNum, { color: rateHard }]}>{t('fc.hard')}</Text>
                        <Text style={[styles.rateBtnSub, { color: rateHard }]}>2 days</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        testID="fc-rate-good"
                        onPress={() => handleRate(4)}
                        style={[styles.rateBtn, { backgroundColor: `${rateGood}1A`, borderColor: rateGood }]}
                      >
                        <Text style={[styles.rateBtnNum, { color: rateGood }]}>{t('fc.good')}</Text>
                        <Text style={[styles.rateBtnSub, { color: rateGood }]}>
                          {Math.max(3, currentCard.intervalDays * 2)}d
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        testID="fc-rate-easy"
                        onPress={() => handleRate(5)}
                        style={[styles.rateBtn, { backgroundColor: `${rateEasy}1A`, borderColor: rateEasy }]}
                      >
                        <Text style={[styles.rateBtnNum, { color: rateEasy }]}>{t('fc.easy')}</Text>
                        <Text style={[styles.rateBtnSub, { color: rateEasy }]}>
                          {Math.max(5, currentCard.intervalDays * 3)}d
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </Animated.View>
                ) : (
                  <TouchableOpacity
                    onPress={handleFlip}
                    style={[styles.revealBtn, { backgroundColor: `${colors.primary}15` }]}
                  >
                    <Feather name="eye" size={16} color={colors.primary} />
                    <Text style={[styles.revealBtnText, { color: colors.primary }]}>{t('fc.reveal')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  modalCard: {
    width: '100%',
    maxWidth: 640,
    height: '84%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    paddingTop: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
  },
  subtitle: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 10,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabBtnActive: {
    borderWidth: 1,
  },
  tabBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  body: {
    padding: 20,
    paddingBottom: 40,
  },
  deckWrap: {
    gap: 16,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  badgePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgePillText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
  },
  cardCounter: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  flashcard: {
    borderRadius: 24,
    minHeight: 220,
    padding: 24,
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
  },
  cardSideHint: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.8,
  },
  cardText: {
    fontSize: 20,
    fontFamily: 'Newsreader_600SemiBold',
    lineHeight: 28,
    marginVertical: 16,
  },
  cardSource: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
  },
  revealBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 18,
    gap: 8,
  },
  revealBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  ratingSection: {
    alignItems: 'center',
    gap: 12,
  },
  ratePrompt: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  ratingButtonsRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 8,
  },
  rateBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    gap: 2,
  },
  rateBtnNum: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  rateBtnSub: {
    fontSize: 10,
    fontFamily: 'Inter_400Regular',
  },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: 40,
    paddingHorizontal: 20,
    gap: 12,
  },
  emptyCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 22,
    fontFamily: 'Newsreader_700Bold',
  },
  emptySubtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 22,
  },
  secondaryBtn: {
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 20,
    marginTop: 12,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  formWrap: {
    gap: 8,
  },
  formLabel: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  input: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  multilineInput: {
    minHeight: 90,
    textAlignVertical: 'top',
  },
  typeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  typeChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
  typeChipText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  primaryBtn: {
    paddingVertical: 14,
    borderRadius: 18,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
});
