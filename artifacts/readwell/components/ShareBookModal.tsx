import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { LivePresenceDot } from './LiveReadingBadge';
import { TokenPurchaseModal } from './TokenPurchaseModal';
import { createStarterBook, getRecommendedStarterBooks } from '@/utils/content';
import type { Book } from '@/types';

const TOKEN_SHARE_OPTIONS = [0, 1, 2, 5, 10];
const STAR_OPTIONS = [10, 25, 50];

export interface ShareBookModalProps {
  visible: boolean;
  onClose: () => void;
  preselectedBook?: Book | null;
  preselectedKidId?: string | null;
  onOpenTokenStore?: () => void;
}

export function ShareBookModal({
  visible,
  onClose,
  preselectedBook,
  preselectedKidId,
  onOpenTokenStore,
}: ShareBookModalProps) {
  const colors = useColors();
  const { books, addBook } = useApp();
  const { family, kids, shareBookWithKids } = useFamily();
  const { isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };

  const starterBooks = useMemo(() => {
    const picks = getRecommendedStarterBooks([], 3);
    if (picks.length > 0) return picks;
    return [createStarterBook()];
  }, []);

  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [selectedKidIds, setSelectedKidIds] = useState<string[]>([]);
  const [tokensPerKid, setTokensPerKid] = useState<number>(2);
  const [rewardGoal, setRewardGoal] = useState<string>('');
  const [rewardStars, setRewardStars] = useState<number>(25);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [showInternalTokenStore, setShowInternalTokenStore] = useState(false);

  const allCandidateBooks = useMemo(() => {
    const byId = new Map<string, { book: Book; isStarter: boolean }>();
    if (preselectedBook) {
      byId.set(preselectedBook.id, { book: preselectedBook, isStarter: false });
    }
    for (const b of books || []) {
      if (b && !byId.has(b.id)) {
        byId.set(b.id, { book: b, isStarter: false });
      }
    }
    for (const sb of starterBooks) {
      if (!byId.has(sb.id)) {
        byId.set(sb.id, { book: sb, isStarter: true });
      }
    }
    return Array.from(byId.values());
  }, [preselectedBook, books, starterBooks]);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setConfirmed(false);
    setRewardGoal('');
    setRewardStars(25);
    setTokensPerKid(2);

    if (preselectedBook?.id) {
      setSelectedBookId(preselectedBook.id);
    } else if (books.length > 0) {
      setSelectedBookId(books[0].id);
    } else if (starterBooks.length > 0) {
      setSelectedBookId(starterBooks[0].id);
    } else {
      setSelectedBookId(null);
    }

    if (preselectedKidId && kids.some((k) => k.id === preselectedKidId)) {
      setSelectedKidIds([preselectedKidId]);
    } else if (kids.length === 1) {
      setSelectedKidIds([kids[0].id]);
    } else {
      setSelectedKidIds(kids.map((k) => k.id));
    }
  }, [visible, preselectedBook, preselectedKidId, books, kids, starterBooks]);

  const selectedEntry = allCandidateBooks.find((item) => item.book.id === selectedBookId) || null;
  const walletBalance = family?.tokenBalance ?? 0;
  const totalTokenCost = tokensPerKid * selectedKidIds.length;
  const insufficientTokens = totalTokenCost > walletBalance;

  const toggleKid = (kidId: string) => {
    setError(null);
    setSelectedKidIds((prev) =>
      prev.includes(kidId) ? prev.filter((id) => id !== kidId) : [...prev, kidId],
    );
  };

  const handleOpenBuyTokens = () => {
    if (onOpenTokenStore) {
      onClose();
      onOpenTokenStore();
    } else {
      setShowInternalTokenStore(true);
    }
  };

  const handleImportNew = () => {
    onClose();
    router.push('/import');
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    setError(null);

    if (!selectedEntry) {
      setError(t('share.errPickBook'));
      return;
    }
    if (selectedKidIds.length === 0) {
      setError(t('share.errSelectKid'));
      return;
    }
    if (insufficientTokens) {
      setError(t('share.errNeedTokens', { need: totalTokenCost, have: walletBalance }));
      return;
    }

    setIsSubmitting(true);
    try {
      let targetBook = selectedEntry.book;
      if (selectedEntry.isStarter && !books.some((b) => b.id === targetBook.id)) {
        await addBook(targetBook).catch(() => {});
      }

      await shareBookWithKids({
        bookSnapshot: targetBook,
        kidIds: selectedKidIds,
        tokensPerKid,
        rewardGoal: rewardGoal.trim() || undefined,
        rewardStars,
      });

      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      setConfirmed(true);
      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err: any) {
      setError(err?.message || 'Could not share this book right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={onClose}
      >
        <Pressable style={styles.backdrop} onPress={onClose}>
          <Pressable
            style={[
              styles.sheet,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                shadowColor: colors.shadowDeep,
              },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <View style={styles.header}>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={[styles.eyebrow, { color: colors.terracotta }, dirStyle]}>
                  {t('share.eyebrow')}
                </Text>
                <Text style={[styles.title, { color: colors.foreground }, dirStyle]}>
                  {t('share.title')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={onClose}
                accessibilityLabel={t('common.close')}
                style={[styles.closeBtn, { backgroundColor: colors.muted }]}
              >
                <Feather name="x" size={18} color={colors.foreground} />
              </TouchableOpacity>
            </View>

            {confirmed ? (
              <View style={styles.confirmedState}>
                <View style={[styles.confirmedCircle, { backgroundColor: 'rgba(34, 197, 94, 0.14)' }]}>
                  <Feather name="check" size={28} color="#16A34A" />
                </View>
                <Text style={[styles.confirmedTitle, { color: colors.foreground }, dirStyle]}>
                  {selectedKidIds.length === 1
                    ? t('share.sharedWithOne')
                    : t('share.sharedWithMany', { count: selectedKidIds.length })}
                </Text>
                <Text style={[styles.confirmedSub, { color: colors.mutedForeground }]}>
                  {selectedEntry?.book.title}
                </Text>
              </View>
            ) : (
              <>
                <ScrollView
                  style={styles.scroll}
                  contentContainerStyle={styles.scrollContent}
                  showsVerticalScrollIndicator={false}
                >
                  {/* Section 1: Book Selection */}
                  <View style={styles.fieldGroup}>
                    <View style={styles.labelRow}>
                      <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                        {t('share.stepChooseBook')}
                      </Text>
                      <TouchableOpacity onPress={handleImportNew} activeOpacity={0.75}>
                        <Text style={[styles.linkText, { color: colors.terracotta }]}>
                          {t('share.importPdfBook')}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.bookChipsRow}
                    >
                      {allCandidateBooks.map(({ book, isStarter }) => {
                        const active = selectedBookId === book.id;
                        const accent = book.coverColor || colors.terracotta;
                        return (
                          <TouchableOpacity
                            key={book.id}
                            testID={`share-book-option-${book.id}`}
                            onPress={() => {
                              setError(null);
                              setSelectedBookId(book.id);
                            }}
                            activeOpacity={0.85}
                            style={[
                              styles.bookChip,
                              {
                                backgroundColor: active ? colors.cardFelt : colors.background,
                                borderColor: active ? accent : colors.border,
                              },
                            ]}
                          >
                            <View style={[styles.miniCover, { backgroundColor: accent }]}>
                              <Text style={styles.miniCoverText}>
                                {book.title[0]?.toUpperCase() || 'R'}
                              </Text>
                            </View>
                            <View style={{ maxWidth: 140, gap: 2 }}>
                              <Text
                                style={[styles.bookChipTitle, { color: colors.foreground }]}
                                numberOfLines={1}
                              >
                                {book.title}
                              </Text>
                              <Text
                                style={[styles.bookChipMeta, { color: colors.mutedForeground }]}
                                numberOfLines={1}
                              >
                                {isStarter ? t('share.starterPick') : book.author || t('tabs.library')}
                              </Text>
                            </View>
                            {active && (
                              <View style={[styles.selectedCheck, { backgroundColor: accent }]}>
                                <Feather name="check" size={10} color="#FFFDF8" />
                              </View>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>

                  {/* Section 2: Kid Selection */}
                  <View style={styles.fieldGroup}>
                    <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                      {t('share.stepSelectKids')}
                    </Text>

                    {kids.length === 0 ? (
                      <View
                        style={[
                          styles.emptyKidsBox,
                          { backgroundColor: colors.cardFelt, borderColor: colors.border },
                        ]}
                      >
                        <Text style={[styles.emptyKidsText, { color: colors.mutedForeground }, dirStyle]}>
                          {t('share.addChildFirst')}
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.kidsWrap}>
                        {kids.map((kid) => {
                          const active = selectedKidIds.includes(kid.id);
                          const initials = kid.name
                            .split(' ')
                            .filter(Boolean)
                            .map((w) => w[0])
                            .join('')
                            .toUpperCase()
                            .slice(0, 2) || 'K';

                          return (
                            <TouchableOpacity
                              key={kid.id}
                              testID={`share-kid-${kid.id}`}
                              onPress={() => toggleKid(kid.id)}
                              activeOpacity={0.85}
                              style={[
                                styles.kidPill,
                                {
                                  backgroundColor: active ? `${colors.sage}22` : colors.background,
                                  borderColor: active ? colors.sageDeep : colors.border,
                                },
                              ]}
                            >
                              <View style={styles.kidAvatarWrap}>
                                <View
                                  style={[
                                    styles.kidAvatar,
                                    { backgroundColor: kid.avatarColor || colors.terracotta },
                                  ]}
                                >
                                  <Text style={styles.kidAvatarText}>{initials}</Text>
                                </View>
                                <View style={styles.dotOverlay}>
                                  <LivePresenceDot
                                    isOnline={kid.isOnline}
                                    isReading={kid.isReading}
                                    size={11}
                                    borderColor={active ? colors.card : colors.background}
                                  />
                                </View>
                              </View>

                              <View style={{ gap: 1 }}>
                                <Text style={[styles.kidName, { color: colors.foreground }]}>
                                  {kid.name}
                                </Text>
                                <Text style={[styles.kidMeta, { color: colors.mutedForeground }]}>
                                  {t('family.tokensLower', { count: kid.tokenBalance })}
                                </Text>
                              </View>

                              {active && (
                                <Feather name="check" size={14} color={colors.sageDeep} />
                              )}
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                  </View>

                  {/* Section 3: Tokens per kid */}
                  <View style={styles.fieldGroup}>
                    <View style={styles.labelRow}>
                      <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                        {t('share.stepTokensPerKid')}
                      </Text>
                      <Text
                        style={[
                          styles.balanceHint,
                          { color: insufficientTokens ? colors.destructive : colors.mutedForeground },
                        ]}
                      >
                        {t('share.costVault', { cost: totalTokenCost, vault: walletBalance })}
                      </Text>
                    </View>

                    <View style={styles.pillRow}>
                      {TOKEN_SHARE_OPTIONS.map((amt) => {
                        const active = tokensPerKid === amt;
                        return (
                          <TouchableOpacity
                            key={amt}
                            onPress={() => {
                              setError(null);
                              setTokensPerKid(amt);
                            }}
                            style={[
                              styles.numPill,
                              {
                                backgroundColor: active ? colors.honey : colors.muted,
                                borderColor: active ? colors.honeyDeep : colors.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.numPillText,
                                { color: active ? '#1F1C18' : colors.foreground },
                              ]}
                            >
                              {amt}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {insufficientTokens && (
                      <TouchableOpacity
                        onPress={handleOpenBuyTokens}
                        style={[
                          styles.buyHintRow,
                          {
                            backgroundColor: `${colors.honey}22`,
                            borderColor: `${colors.honeyDeep}66`,
                          },
                        ]}
                        activeOpacity={0.85}
                      >
                        <Text style={[styles.buyHintText, { color: colors.foreground }]}>
                          {t('share.notEnoughTokens')}
                        </Text>
                        <Text style={[styles.linkText, { color: colors.honeyDeep }]}>
                          {t('share.buyTokensLink')}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {/* Section 4: Reward Goal & Stars */}
                  <View style={styles.fieldGroup}>
                    <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                      {t('share.stepRewardGoal')}
                    </Text>
                    <TextInput
                      value={rewardGoal}
                      onChangeText={setRewardGoal}
                      placeholder={t('share.rewardGoalPlaceholder')}
                      placeholderTextColor={colors.mutedForeground}
                      style={[
                        styles.input,
                        {
                          backgroundColor: colors.background,
                          borderColor: colors.border,
                          color: colors.foreground,
                        },
                      ]}
                    />

                    <View style={styles.starsRow}>
                      <Text style={[styles.starsLabel, { color: colors.mutedForeground }]}>
                        {t('share.rewardStarsLabel')}
                      </Text>
                      {STAR_OPTIONS.map((stars) => {
                        const active = rewardStars === stars;
                        return (
                          <TouchableOpacity
                            key={stars}
                            onPress={() => setRewardStars(stars)}
                            style={[
                              styles.starPill,
                              {
                                backgroundColor: active ? `${colors.honey}35` : colors.muted,
                                borderColor: active ? colors.honeyDeep : colors.border,
                              },
                            ]}
                          >
                            <Feather
                              name="star"
                              size={12}
                              color={active ? colors.honeyDeep : colors.mutedForeground}
                            />
                            <Text
                              style={[
                                styles.starPillText,
                                { color: active ? colors.honeyDeep : colors.foreground },
                              ]}
                            >
                              {stars}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>

                  {error && (
                    <Text style={[styles.errorText, { color: colors.destructive }]}>
                      {error}
                    </Text>
                  )}
                </ScrollView>

                <TouchableOpacity
                  testID="share-book-submit-btn"
                  onPress={handleSubmit}
                  disabled={isSubmitting || kids.length === 0 || !selectedEntry}
                  activeOpacity={0.85}
                  style={[
                    styles.submitBtn,
                    {
                      backgroundColor:
                        kids.length === 0 || !selectedEntry ? colors.muted : colors.honey,
                    },
                  ]}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#1F1C18" />
                  ) : (
                    <>
                      <Feather name="send" size={16} color="#1F1C18" />
                      <Text style={styles.submitBtnText}>
                        {selectedKidIds.length === 0
                          ? t('home.shareBook')
                          : selectedKidIds.length === 1
                          ? t('share.shareWithOneKid')
                          : t('share.shareWithKids', { count: selectedKidIds.length })}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {!onOpenTokenStore && (
        <TokenPurchaseModal
          visible={showInternalTokenStore}
          onClose={() => setShowInternalTokenStore(false)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 16, 12, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 500,
    maxHeight: '90%',
    borderRadius: 24,
    borderWidth: 1.5,
    padding: 20,
    gap: 14,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  eyebrow: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.9,
  },
  title: {
    fontSize: 24,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 28,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    gap: 18,
    paddingBottom: 4,
  },
  fieldGroup: {
    gap: 9,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  fieldLabel: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.8,
  },
  linkText: {
    fontSize: 12.5,
    fontFamily: 'Inter_700Bold',
  },
  balanceHint: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  bookChipsRow: {
    gap: 10,
    paddingRight: 4,
  },
  bookChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 10,
    minWidth: 185,
  },
  miniCover: {
    width: 34,
    height: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniCoverText: {
    color: '#FFFDF8',
    fontSize: 16,
    fontFamily: 'Newsreader_700Bold',
  },
  bookChipTitle: {
    fontSize: 13.5,
    fontFamily: 'Newsreader_700Bold',
  },
  bookChipMeta: {
    fontSize: 11.5,
    fontFamily: 'Inter_400Regular',
  },
  selectedCheck: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
  emptyKidsBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  emptyKidsText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    lineHeight: 18,
  },
  kidsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  kidPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 16,
    borderWidth: 1.5,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  kidAvatarWrap: {
    position: 'relative',
  },
  kidAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kidAvatarText: {
    color: '#FFFDF8',
    fontSize: 12,
    fontFamily: 'Inter_700Bold',
  },
  dotOverlay: {
    position: 'absolute',
    right: -2,
    bottom: -2,
  },
  kidName: {
    fontSize: 13.5,
    fontFamily: 'Inter_600SemiBold',
  },
  kidMeta: {
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
  },
  pillRow: {
    flexDirection: 'row',
    gap: 8,
  },
  numPill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  numPillText: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  buyHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  buyHintText: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  input: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  starsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  starsLabel: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
    marginRight: 2,
  },
  starPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  starPillText: {
    fontSize: 12.5,
    fontFamily: 'Inter_700Bold',
  },
  errorText: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 14,
  },
  submitBtnText: {
    color: '#1F1C18',
    fontSize: 14.5,
    fontFamily: 'Inter_700Bold',
  },
  confirmedState: {
    alignItems: 'center',
    paddingVertical: 28,
    gap: 10,
  },
  confirmedCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmedTitle: {
    fontSize: 20,
    fontFamily: 'Newsreader_700Bold',
  },
  confirmedSub: {
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 19,
  },
});
