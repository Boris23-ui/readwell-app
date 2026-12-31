import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useApp } from '@/context/CloudAppContext';
import { useFamily } from '@/context/FamilyContext';
import { useThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { APP_ART } from '@/constants/appArt';
import { fetchParentAiDigestApi, type ParentAiDigestResponse } from '@/utils/api';
import { showToast } from '@/utils/alert';
import { CulturalThemeModal } from './CulturalThemeModal';
import { AmbientArtBackdrop } from './AmbientArtBackdrop';
import { LivePresenceDot, LiveReadingBadge } from './LiveReadingBadge';
import { ShareBookModal } from './ShareBookModal';
import { TokenPurchaseModal } from './TokenPurchaseModal';
import type { KidProfile, SharedBookAssignment } from '@/types';

const QUICK_TOKEN_AMOUNTS = [1, 2, 5, 10];
const REWARD_STAR_OPTIONS = [10, 25, 50];
const REWARD_BONUS_TOKEN_OPTIONS = [0, 2, 5];
const REWARD_PRESET_KEYS = [
  'family.presetGreatReading',
  'family.presetMovieNight',
  'family.presetExtraStory',
] as const;

function getInitials(name: string): string {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'K'
  );
}

export function ParentHomeDashboard() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width, horizontalPadding, tabBar } = useResponsive();
  const isTwoCol = width >= 760;

  const { profile } = useApp();
  const { culturalTheme, isDark } = useThemeMode();
  const { t } = useLanguage();
  const {
    family,
    kids,
    sharedBooks,
    messages,
    addKid,
    allocateTokens,
    sendReward,
    sendMessage,
    shareInvite,
    enterKidMode,
    refreshFamily,
    isRefreshing,
  } = useFamily();

  // Gemini Parent AI Digest state
  const [aiDigest, setAiDigest] = useState<ParentAiDigestResponse | null>(null);
  const [isLoadingDigest, setIsLoadingDigest] = useState(false);

  const handleLoadAiDigest = async () => {
    if (isLoadingDigest) return;
    setIsLoadingDigest(true);
    try {
      const res = await fetchParentAiDigestApi();
      setAiDigest(res);
    } catch {
      showToast('Could not generate reading pulse right now.', 'error');
    } finally {
      setIsLoadingDigest(false);
    }
  };

  const handleAskQuestionInChat = async (question: string) => {
    const targetKid = kids[0];
    if (!targetKid) {
      showToast('Add a child profile first to send a prompt.', 'info');
      return;
    }
    try {
      await sendMessage({
        kidId: targetKid.id,
        body: question,
        senderRole: 'parent',
        senderName: parentName,
        messageType: 'text',
      });
      showToast(`Sent to ${targetKid.name}'s chat!`, 'success');
    } catch {
      showToast('Could not send prompt right now.', 'error');
    }
  };

  // Modals
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [sharePreselectedKidId, setSharePreselectedKidId] = useState<string | null>(null);

  // Quick Give Tokens Modal
  const [tokenTargetKid, setTokenTargetKid] = useState<KidProfile | null>(null);
  const [selectedGiveAmount, setSelectedGiveAmount] = useState<number>(2);
  const [isGivingTokens, setIsGivingTokens] = useState(false);
  const [giveError, setGiveError] = useState<string | null>(null);

  // Quick Reward Modal
  const [rewardTarget, setRewardTarget] = useState<{
    kid: KidProfile;
    sharedBook?: SharedBookAssignment;
  } | null>(null);
  const [rewardTitle, setRewardTitle] = useState('Great reading!');
  const [rewardStars, setRewardStars] = useState<number>(25);
  const [rewardBonusTokens, setRewardBonusTokens] = useState<number>(0);
  const [isSendingReward, setIsSendingReward] = useState(false);
  const [rewardError, setRewardError] = useState<string | null>(null);

  // Inline Add Kid & Invite feedback
  const [newKidName, setNewKidName] = useState('');
  const [isAddingKid, setIsAddingKid] = useState(false);
  const [copiedKidId, setCopiedKidId] = useState<string | null>(null);

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? t('home.goodMorning') : hour < 17 ? t('home.goodAfternoon') : t('home.goodEvening');
  const parentName =
    (family?.parentName || profile?.parentName || profile?.name || 'Parent')
      .trim()
      .split(' ')[0] || 'Parent';

  const vaultBalance = family?.tokenBalance ?? 0;

  const readingCount = useMemo(
    () => kids.filter((k) => k.isOnline && k.isReading).length,
    [kids],
  );
  const onlineCount = useMemo(
    () => kids.filter((k) => k.isOnline).length,
    [kids],
  );

  const unreadByKidMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of messages) {
      if (m.senderRole === 'kid' && !m.readByParent) {
        map.set(m.kidId, (map.get(m.kidId) || 0) + 1);
      }
    }
    return map;
  }, [messages]);

  const sharedCountByKidMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const sb of sharedBooks) {
      map.set(sb.kidId, (map.get(sb.kidId) || 0) + 1);
    }
    return map;
  }, [sharedBooks]);

  const sortedFeed = useMemo(() => {
    return [...sharedBooks].sort(
      (a, b) =>
        new Date(b.updatedAt || b.createdAt).getTime() -
        new Date(a.updatedAt || a.createdAt).getTime(),
    );
  }, [sharedBooks]);

  const kidsById = useMemo(() => {
    const map = new Map<string, KidProfile>();
    for (const k of kids) map.set(k.id, k);
    return map;
  }, [kids]);

  const topPad = Platform.OS === 'web' ? 24 : insets.top + 10;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const triggerHaptic = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const openShareForKid = (kidId?: string) => {
    triggerHaptic();
    setSharePreselectedKidId(kidId || null);
    setShowShareModal(true);
  };

  const openGiveTokens = (kid: KidProfile) => {
    triggerHaptic();
    setGiveError(null);
    setSelectedGiveAmount(2);
    setTokenTargetKid(kid);
  };

  const handleConfirmGiveTokens = async () => {
    if (!tokenTargetKid || isGivingTokens) return;
    if (selectedGiveAmount > vaultBalance) {
      setGiveError(`Need ${selectedGiveAmount} tokens, but your vault has ${vaultBalance}.`);
      return;
    }
    setIsGivingTokens(true);
    setGiveError(null);
    try {
      await allocateTokens({
        kidId: tokenTargetKid.id,
        amount: selectedGiveAmount,
        note: `Sent ${selectedGiveAmount} reading tokens`,
      });
      showToast(`Sent ${selectedGiveAmount} tokens to ${tokenTargetKid.name}`, 'success');
      setTokenTargetKid(null);
    } catch (err: any) {
      setGiveError(err?.message || 'Could not send tokens right now.');
    } finally {
      setIsGivingTokens(false);
    }
  };

  const openRewardModal = (kid: KidProfile, sharedBook?: SharedBookAssignment) => {
    triggerHaptic();
    setRewardError(null);
    setRewardTitle(
      sharedBook?.rewardGoal?.trim() ||
        (sharedBook ? `Finished ${sharedBook.bookSnapshot?.title || 'reading'}` : 'Great reading!'),
    );
    setRewardStars(sharedBook?.rewardStars || 25);
    setRewardBonusTokens(0);
    setRewardTarget({ kid, sharedBook });
  };

  const handleConfirmReward = async () => {
    if (!rewardTarget || isSendingReward) return;
    const cleanTitle = rewardTitle.trim() || 'Great reading!';
    if (rewardBonusTokens > vaultBalance) {
      setRewardError(`Bonus requires ${rewardBonusTokens} tokens, vault has ${vaultBalance}.`);
      return;
    }

    setIsSendingReward(true);
    setRewardError(null);
    try {
      await sendReward({
        kidId: rewardTarget.kid.id,
        title: cleanTitle,
        stars: rewardStars,
        bonusTokens: rewardBonusTokens,
        bookTitle: rewardTarget.sharedBook?.bookSnapshot?.title,
        quizScore: rewardTarget.sharedBook?.lastQuizScore ?? undefined,
        sharedBookId: rewardTarget.sharedBook?.id,
      });
      showToast(`Reward sent to ${rewardTarget.kid.name}!`, 'success');
      setRewardTarget(null);
    } catch (err: any) {
      setRewardError(err?.message || 'Could not send reward right now.');
    } finally {
      setIsSendingReward(false);
    }
  };

  const handleAddKid = async () => {
    const cleanName = newKidName.trim();
    if (!cleanName || isAddingKid) return;
    setIsAddingKid(true);
    try {
      const created = await addKid({ name: cleanName });
      setNewKidName('');
      if (created) {
        showToast(`${created.name} added to your family!`, 'success');
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not add child profile', 'error');
    } finally {
      setIsAddingKid(false);
    }
  };

  const handleShareInvite = async (kid?: KidProfile) => {
    triggerHaptic();
    const res = await shareInvite(kid);
    if (res.shared) {
      setCopiedKidId(kid?.id || 'family');
      showToast(
        res.method === 'clipboard' ? 'Invite link copied!' : 'Invite ready to share!',
        'success',
      );
      setTimeout(() => setCopiedKidId(null), 2200);
    } else {
      showToast(`Invite code: ${kid?.inviteCode || family?.inviteCode || ''}`, 'info');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientArtBackdrop
        source={culturalTheme.parentBannerArt}
        opacity={isDark ? 0.20 : 0.16}
      />
      <ScrollView
        style={[styles.container, { backgroundColor: 'transparent' }]}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: topPad,
            paddingBottom: Math.max(botPad, tabBar.clearance) + 28,
            paddingHorizontal: horizontalPadding,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Minimal Parent Salon Header over Ambient Backdrop ── */}
        <Animated.View
          entering={FadeInDown.duration(280)}
          style={[
            styles.header,
            {
              gap: 16,
              backgroundColor: `${colors.card}D9`,
              borderColor: `${colors.honeyDeep}38`,
              borderWidth: 1,
              borderRadius: 20,
              padding: 16,
            },
          ]}
        >
          <View testID="parent-salon-banner" style={{ gap: 8 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
                <View
                  style={{
                    backgroundColor: `${colors.card}EB`,
                    borderColor: `${colors.honeyDeep}55`,
                    borderWidth: 1,
                    borderRadius: 999,
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <Feather name="shield" size={11} color={colors.honeyDeep} />
                  <Text style={{ color: colors.honeyDeep, fontSize: 10, fontFamily: 'Inter_700Bold', letterSpacing: 0.9 }}>
                    {t('home.roleSalon')} · {culturalTheme.nativeLabel}
                  </Text>
                </View>

                <TouchableOpacity
                  testID="parent-theme-picker-btn"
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

              <TouchableOpacity
                onPress={() => refreshFamily()}
                disabled={isRefreshing}
                accessibilityLabel="Refresh family status"
                style={[
                  styles.refreshBtn,
                  { backgroundColor: `${colors.card}E0`, borderColor: colors.border },
                ]}
              >
                {isRefreshing ? (
                  <ActivityIndicator size="small" color={colors.mutedForeground} />
                ) : (
                  <Feather name="refresh-cw" size={15} color={colors.mutedForeground} />
                )}
              </TouchableOpacity>
            </View>

            <View style={{ gap: 2, paddingTop: 4 }}>
              <Text style={{ color: colors.mutedForeground, fontSize: 12.5, fontFamily: 'Inter_500Medium' }}>
                {culturalTheme.parentGreeting} · {greeting}
              </Text>
              <Text style={{ color: colors.foreground, fontSize: 28, fontFamily: 'Newsreader_700Bold', lineHeight: 34, letterSpacing: -0.3 }} numberOfLines={1}>
                {t('family.salonTitle', { name: parentName })}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12, fontFamily: 'Inter_400Regular' }} numberOfLines={1}>
                {culturalTheme.title} · {culturalTheme.artTradition}
              </Text>
            </View>
          </View>

          <View style={styles.headerActionsRow}>
            {/* Token Vault Pill */}
            <TouchableOpacity
              testID="parent-token-vault-btn"
              onPress={() => {
                triggerHaptic();
                setShowTokenModal(true);
              }}
              activeOpacity={0.85}
              style={[
                styles.tokenVaultPill,
                {
                  backgroundColor: colors.card,
                  borderColor: `${colors.honeyDeep}66`,
                  shadowColor: colors.shadow,
                },
              ]}
            >
              <View style={{ width: 24, height: 24, borderRadius: 8, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: `${colors.honeyDeep}44` }}>
                <Image source={APP_ART.tokenVault} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </View>
              <Text style={[styles.tokenVaultText, { color: colors.foreground }]}>
                {t('family.tokensCount', { count: vaultBalance })}
              </Text>
              <View style={[styles.tokenPlusCircle, { backgroundColor: colors.honey }]}>
                <Feather name="plus" size={12} color="#1F1C18" />
              </View>
            </TouchableOpacity>

            {/* Share Book Primary CTA */}
            <TouchableOpacity
              testID="parent-share-book-btn"
              onPress={() => openShareForKid()}
              activeOpacity={0.85}
              style={[styles.shareBookCta, { backgroundColor: colors.honey }]}
            >
              <Feather name="book-open" size={15} color="#1F1C18" />
              <Text style={styles.shareBookCtaText}>{t('home.shareBook')}</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>

        {/* ── Live Family Reading Pulse ── */}
        <Animated.View entering={FadeInDown.delay(40).duration(280)} style={styles.section}>
          <View
            testID="parent-ai-digest-card"
            style={{
              backgroundColor: colors.card,
              borderColor: `${colors.terracotta}45`,
              borderWidth: 1.5,
              borderRadius: 22,
              padding: 16,
              gap: 10,
              shadowColor: colors.shadow,
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.08,
              shadowRadius: 12,
              elevation: 2,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 38, height: 38, borderRadius: 12, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: colors.border }}>
                <Image source={APP_ART.familyChat} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 10, fontFamily: 'Inter_700Bold', letterSpacing: 0.9, color: colors.terracotta }}>
                  {t('family.aiDigestEyebrow')}
                </Text>
                <Text style={{ fontSize: 16, fontFamily: 'Newsreader_600SemiBold', color: colors.foreground }}>
                  {aiDigest ? aiDigest.headline : t('family.digestHeadline')}
                </Text>
              </View>
              <TouchableOpacity
                testID="parent-ai-digest-btn"
                onPress={handleLoadAiDigest}
                disabled={isLoadingDigest}
                activeOpacity={0.85}
                style={{ backgroundColor: colors.honey, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 5 }}
              >
                {isLoadingDigest ? (
                  <ActivityIndicator size="small" color="#1F1C18" />
                ) : (
                  <>
                    <Feather name="zap" size={12} color="#1F1C18" />
                    <Text style={{ color: '#1F1C18', fontSize: 12, fontFamily: 'Inter_700Bold' }}>
                      {aiDigest ? t('home.refreshPulse') : t('home.generatePulse')}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 13, fontFamily: 'Inter_400Regular', lineHeight: 19, color: colors.mutedForeground }}>
              {aiDigest
                ? aiDigest.summary
                : t('family.digestEmptySub')}
            </Text>

            {aiDigest && aiDigest.discussionQuestions.length > 0 && (
              <View style={{ gap: 8, marginTop: 2 }}>
                {aiDigest.discussionQuestions.map((q, idx) => (
                  <View
                    key={`dq-${idx}`}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      backgroundColor: colors.cardFelt,
                      borderColor: colors.border,
                      borderWidth: 1,
                      borderRadius: 14,
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                    }}
                  >
                    <Text style={{ flex: 1, fontSize: 12.5, fontFamily: 'Inter_500Medium', color: colors.foreground, lineHeight: 18 }}>
                      “{q}”
                    </Text>
                    <TouchableOpacity
                      onPress={() => handleAskQuestionInChat(q)}
                      style={{ backgroundColor: `${colors.sage}28`, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 }}
                    >
                      <Text style={{ fontSize: 11, fontFamily: 'Inter_700Bold', color: colors.sageDeep }}>
                        {t('family.askInChat')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </View>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(60).duration(300)} style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('family.liveReadingPulse')}
            </Text>
            <View
              style={[
                styles.pulseSummaryPill,
                {
                  backgroundColor:
                    readingCount > 0 || onlineCount > 0
                      ? 'rgba(34, 197, 94, 0.12)'
                      : colors.muted,
                  borderColor:
                    readingCount > 0 || onlineCount > 0
                      ? 'rgba(34, 197, 94, 0.35)'
                      : colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.pulseSummaryDot,
                  {
                    backgroundColor:
                      readingCount > 0 || onlineCount > 0 ? '#22C55E' : colors.mutedForeground,
                  },
                ]}
              />
              <Text
                style={[
                  styles.pulseSummaryText,
                  {
                    color:
                      readingCount > 0 || onlineCount > 0 ? '#15803D' : colors.mutedForeground,
                  },
                ]}
              >
                {t('family.readingAndOnline', { reading: readingCount, online: onlineCount })}
              </Text>
            </View>
          </View>

          {kids.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <View style={[styles.emptyIconWrap, { backgroundColor: `${colors.sage}28` }]}>
                <Feather name="users" size={22} color={colors.sageDeep} />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
                {t('family.addFirstReader')}
              </Text>
              <Text style={[styles.emptySub, { color: colors.mutedForeground }]}>
                {t('family.addFirstReaderSub')}
              </Text>
            </View>
          ) : (
            <View style={[styles.kidsGrid, isTwoCol && styles.kidsGridTwoCol]}>
              {kids.map((kid) => {
                const unread = unreadByKidMap.get(kid.id) || 0;
                const sharedCount = sharedCountByKidMap.get(kid.id) || 0;
                return (
                  <View
                    key={kid.id}
                    testID={`parent-kid-card-${kid.id}`}
                    style={[
                      styles.kidCard,
                      isTwoCol && styles.kidCardTwoCol,
                      {
                        backgroundColor: colors.card,
                        borderColor:
                          kid.isOnline && kid.isReading
                            ? 'rgba(34, 197, 94, 0.45)'
                            : colors.border,
                        shadowColor: colors.shadow,
                      },
                    ]}
                  >
                    {/* Top Row: Avatar + Name + Live Badge */}
                    <View style={styles.kidTopRow}>
                      <View style={styles.avatarWrap}>
                        <View
                          style={[
                            styles.avatar,
                            { backgroundColor: kid.avatarColor || colors.terracotta },
                          ]}
                        >
                          <Text style={styles.avatarText}>{getInitials(kid.name)}</Text>
                        </View>
                        <View style={styles.avatarDot}>
                          <LivePresenceDot
                            isOnline={kid.isOnline}
                            isReading={kid.isReading}
                            size={19}
                            borderColor={colors.card}
                          />
                        </View>
                      </View>

                      <View style={styles.kidIdentity}>
                        <View style={styles.kidNameRow}>
                          <Text
                            style={[styles.kidName, { color: colors.foreground }]}
                            numberOfLines={1}
                          >
                            {kid.name}
                          </Text>
                          <TouchableOpacity
                            onPress={() => {
                              enterKidMode(kid.id);
                              router.replace('/(tabs)');
                            }}
                            style={[styles.previewPill, { backgroundColor: colors.muted }]}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          >
                            <Feather name="eye" size={11} color={colors.mutedForeground} />
                          </TouchableOpacity>
                        </View>
                        <LiveReadingBadge
                          isOnline={kid.isOnline}
                          isReading={kid.isReading}
                          currentBookTitle={kid.currentBookTitle}
                          currentPage={kid.currentPage}
                          lastSeenAt={kid.lastSeenAt}
                        />
                      </View>
                    </View>

                    {/* Compact Stat Pills */}
                    <View style={styles.kidStatsRow}>
                      <View style={[styles.miniStatPill, { backgroundColor: `${colors.honey}26` }]}>
                        <Feather name="disc" size={11} color={colors.honeyDeep} />
                        <Text style={[styles.miniStatText, { color: colors.honeyDeep }]}>
                          {t('family.tokensLower', { count: kid.tokenBalance })}
                        </Text>
                      </View>
                      <View
                        style={[styles.miniStatPill, { backgroundColor: `${colors.terracotta}16` }]}
                      >
                        <Feather name="star" size={11} color={colors.terracotta} />
                        <Text style={[styles.miniStatText, { color: colors.terracotta }]}>
                          {t('family.starsLower', { count: kid.rewardStars })}
                        </Text>
                      </View>
                      <View style={[styles.miniStatPill, { backgroundColor: `${colors.sage}22` }]}>
                        <Feather name="book" size={11} color={colors.sageDeep} />
                        <Text style={[styles.miniStatText, { color: colors.sageDeep }]}>
                          {sharedCount === 1
                            ? t('family.bookSingular', { count: sharedCount })
                            : t('family.booksPlural', { count: sharedCount })}
                        </Text>
                      </View>
                    </View>

                    {/* Clean Action Row */}
                    <View style={[styles.kidActionsRow, { borderTopColor: colors.border }]}>
                      <TouchableOpacity
                        testID={`kid-action-message-${kid.id}`}
                        onPress={() =>
                          router.push({
                            pathname: '/(tabs)/messages',
                            params: { kidId: kid.id },
                          })
                        }
                        style={[styles.kidActionBtn, { backgroundColor: colors.cardFelt }]}
                        activeOpacity={0.8}
                      >
                        <Feather name="message-circle" size={13} color={colors.foreground} />
                        <Text style={[styles.kidActionText, { color: colors.foreground }]}>
                          {t('family.actionMessage')}
                        </Text>
                        {unread > 0 && (
                          <View style={styles.actionBadge}>
                            <Text style={styles.actionBadgeText}>{unread}</Text>
                          </View>
                        )}
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => openShareForKid(kid.id)}
                        style={[styles.kidActionBtn, { backgroundColor: colors.cardFelt }]}
                        activeOpacity={0.8}
                      >
                        <Feather name="share" size={13} color={colors.foreground} />
                        <Text style={[styles.kidActionText, { color: colors.foreground }]}>
                          {t('common.share')}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => openGiveTokens(kid)}
                        style={[styles.kidActionBtn, { backgroundColor: colors.cardFelt }]}
                        activeOpacity={0.8}
                      >
                        <Feather name="disc" size={13} color={colors.honeyDeep} />
                        <Text style={[styles.kidActionText, { color: colors.foreground }]}>
                          {t('family.actionTokens')}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        onPress={() => openRewardModal(kid)}
                        style={[styles.kidActionBtn, { backgroundColor: `${colors.honey}33` }]}
                        activeOpacity={0.8}
                      >
                        <Image source={APP_ART.rewardStar} style={{ width: 15, height: 15, borderRadius: 4 }} resizeMode="cover" />
                        <Text style={[styles.kidActionText, { color: colors.honeyDeep }]}>
                          {t('home.rewardBtn')}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </Animated.View>

        {/* ── Real-Time Reading & Quiz Feed ── */}
        <Animated.View entering={FadeInDown.delay(120).duration(300)} style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('family.readingQuizFeed')}
            </Text>
            <Text style={[styles.feedCount, { color: colors.mutedForeground }]}>
              {t('family.sharedCount', { count: sortedFeed.length })}
            </Text>
          </View>

          {sortedFeed.length === 0 ? (
            <View
              style={[
                styles.emptyFeedCard,
                { backgroundColor: colors.cardFelt, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.emptySub, { color: colors.mutedForeground }]}>
                {t('family.emptyFeedSub')}
              </Text>
            </View>
          ) : (
            <View style={styles.feedList}>
              {sortedFeed.map((item) => {
                const kid = kidsById.get(item.kidId);
                const progressPct = Math.min(100, Math.max(0, Math.round(item.progressPct || 0)));
                const isReadyToReward =
                  !item.rewardClaimed &&
                  (item.lastQuizScore != null ||
                    Boolean(item.completedAt) ||
                    progressPct >= 100);

                return (
                  <View
                    key={item.id}
                    style={[
                      styles.feedCard,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        shadowColor: colors.shadow,
                      },
                    ]}
                  >
                    <View style={styles.feedTopRow}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text
                          style={[styles.feedBookTitle, { color: colors.foreground }]}
                          numberOfLines={1}
                        >
                          {item.bookSnapshot?.title || t('family.sharedBook')}
                        </Text>
                        <Text style={[styles.feedMeta, { color: colors.mutedForeground }]}>
                          {kid?.name || t('onboarding.readerWord')} · {t('family.pctRead', { pct: progressPct })}
                        </Text>
                      </View>

                      {item.lastQuizScore != null && (
                        <View
                          style={[
                            styles.quizScorePill,
                            {
                              backgroundColor: `${colors.sage}26`,
                              borderColor: `${colors.sageDeep}44`,
                            },
                          ]}
                        >
                          <Text style={[styles.quizScoreText, { color: colors.sageDeep }]}>
                            {t('family.quizPct', { score: Math.round(item.lastQuizScore) })}
                          </Text>
                        </View>
                      )}
                    </View>

                    {/* Progress bar */}
                    <View style={[styles.progressTrack, { backgroundColor: colors.muted }]}>
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${progressPct}%` as any,
                            backgroundColor:
                              progressPct >= 100 ? colors.sageDeep : colors.terracotta,
                          },
                        ]}
                      />
                    </View>

                    <View style={styles.feedBottomRow}>
                      <Text
                        style={[styles.rewardGoalText, { color: colors.mutedForeground }]}
                        numberOfLines={1}
                      >
                        {item.rewardGoal
                          ? t('family.goalWithStars', { goal: item.rewardGoal, stars: item.rewardStars })
                          : t('family.rewardStarsOnly', { stars: item.rewardStars })}
                      </Text>

                      {item.rewardClaimed ? (
                        <View
                          style={[
                            styles.rewardedBadge,
                            { backgroundColor: 'rgba(34, 197, 94, 0.12)' },
                          ]}
                        >
                          <Feather name="check" size={12} color="#15803D" />
                          <Text style={styles.rewardedBadgeText}>{t('family.rewarded')}</Text>
                        </View>
                      ) : isReadyToReward && kid ? (
                        <TouchableOpacity
                          onPress={() => openRewardModal(kid, item)}
                          style={[styles.rewardNowBtn, { backgroundColor: colors.honey }]}
                          activeOpacity={0.85}
                        >
                          <Feather name="award" size={12} color="#1F1C18" />
                          <Text style={styles.rewardNowText}>{t('family.rewardNow')}</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </Animated.View>

        {/* ── Add Kid & Share Invite Strip ── */}
        <Animated.View entering={FadeInDown.delay(180).duration(300)} style={styles.section}>
          <View
            style={[
              styles.inviteStripCard,
              {
                backgroundColor: colors.cardFelt,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.inviteStripHeader}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.inviteTitle, { color: colors.foreground }]}>
                  {t('family.addChildShareInvite')}
                </Text>
                <Text style={[styles.inviteSub, { color: colors.mutedForeground }]}>
                  {t('family.familyCode')}{' '}
                  <Text style={[styles.inviteCode, { color: colors.foreground }]}>
                    {family?.inviteCode || 'READY'}
                  </Text>
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => handleShareInvite()}
                style={[
                  styles.shareInvitePill,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
                activeOpacity={0.85}
              >
                <Feather
                  name={copiedKidId === 'family' ? 'check' : 'share-2'}
                  size={13}
                  color={copiedKidId === 'family' ? '#16A34A' : colors.foreground}
                />
                <Text
                  style={[
                    styles.shareInviteText,
                    { color: copiedKidId === 'family' ? '#16A34A' : colors.foreground },
                  ]}
                >
                  {copiedKidId === 'family' ? t('common.copied') : t('family.shareInvite')}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.addKidRow}>
              <TextInput
                testID="parent-add-kid-input"
                value={newKidName}
                onChangeText={setNewKidName}
                placeholder={t('family.childExamplePlaceholder')}
                placeholderTextColor={colors.mutedForeground}
                onSubmitEditing={handleAddKid}
                style={[
                  styles.addKidInput,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    color: colors.foreground,
                  },
                ]}
              />
              <TouchableOpacity
                testID="parent-add-kid-btn"
                onPress={handleAddKid}
                disabled={isAddingKid || !newKidName.trim()}
                activeOpacity={0.85}
                style={[
                  styles.addKidBtn,
                  {
                    backgroundColor: newKidName.trim() ? colors.terracotta : colors.muted,
                  },
                ]}
              >
                {isAddingKid ? (
                  <ActivityIndicator size="small" color="#FFFDF8" />
                ) : (
                  <Text
                    style={[
                      styles.addKidBtnText,
                      { color: newKidName.trim() ? '#FFFDF8' : colors.mutedForeground },
                    ]}
                  >
                    + {t('common.add')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            {kids.length > 0 && (
              <View style={styles.kidInvitesRow}>
                {kids.map((kid) => {
                  const isCopied = copiedKidId === kid.id;
                  return (
                    <TouchableOpacity
                      key={kid.id}
                      onPress={() => handleShareInvite(kid)}
                      style={[
                        styles.kidInviteChip,
                        { backgroundColor: colors.card, borderColor: colors.border },
                      ]}
                      activeOpacity={0.8}
                    >
                      <Feather
                        name={isCopied ? 'check' : 'copy'}
                        size={11}
                        color={isCopied ? '#16A34A' : colors.mutedForeground}
                      />
                      <Text
                        style={[
                          styles.kidInviteChipText,
                          { color: isCopied ? '#16A34A' : colors.foreground },
                        ]}
                      >
                        {isCopied ? t('family.kidCopied', { name: kid.name }) : t('family.inviteKid', { name: kid.name })}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        </Animated.View>
      </ScrollView>

      {/* ── Quick Give Tokens Modal ── */}
      <Modal
        visible={Boolean(tokenTargetKid)}
        transparent
        animationType="fade"
        onRequestClose={() => setTokenTargetKid(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setTokenTargetKid(null)}>
          <Pressable
            style={[
              styles.smallModalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.smallModalTitle, { color: colors.foreground }]}>
              {t('family.giveTokensTo', { name: tokenTargetKid?.name || '' })}
            </Text>
            <Text style={[styles.smallModalSub, { color: colors.mutedForeground }]}>
              {t('family.vaultBalanceTokens', { count: vaultBalance })}
            </Text>

            <View style={styles.quickPickRow}>
              {QUICK_TOKEN_AMOUNTS.map((amt) => {
                const active = selectedGiveAmount === amt;
                return (
                  <TouchableOpacity
                    key={amt}
                    onPress={() => {
                      setGiveError(null);
                      setSelectedGiveAmount(amt);
                    }}
                    style={[
                      styles.quickPickPill,
                      {
                        backgroundColor: active ? colors.honey : colors.muted,
                        borderColor: active ? colors.honeyDeep : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickPickText,
                        { color: active ? '#1F1C18' : colors.foreground },
                      ]}
                    >
                      +{amt}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {giveError && (
              <Text style={[styles.modalError, { color: colors.destructive }]}>{giveError}</Text>
            )}

            <View style={styles.modalBtnsRow}>
              <TouchableOpacity
                onPress={() => setTokenTargetKid(null)}
                style={[styles.modalCancelBtn, { backgroundColor: colors.muted }]}
              >
                <Text style={[styles.modalCancelText, { color: colors.foreground }]}>{t('common.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleConfirmGiveTokens}
                disabled={isGivingTokens}
                style={[styles.modalPrimaryBtn, { backgroundColor: colors.honey }]}
              >
                {isGivingTokens ? (
                  <ActivityIndicator size="small" color="#1F1C18" />
                ) : (
                  <Text style={styles.modalPrimaryText}>{t('family.sendAmount', { amount: selectedGiveAmount })}</Text>
                )}
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Quick Reward Modal ── */}
      <Modal
        visible={Boolean(rewardTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setRewardTarget(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setRewardTarget(null)}>
          <Pressable
            style={[
              styles.smallModalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.smallModalTitle, { color: colors.foreground }]}>
              {t('family.rewardKidTitle', { name: rewardTarget?.kid.name || '' })}
            </Text>

            <View style={styles.presetWrap}>
              {REWARD_PRESET_KEYS.map((presetKey) => {
                const preset = t(presetKey);
                return (
                <TouchableOpacity
                  key={presetKey}
                  onPress={() => setRewardTitle(preset)}
                  style={[
                    styles.presetChip,
                    {
                      backgroundColor:
                        rewardTitle === preset ? `${colors.honey}35` : colors.muted,
                      borderColor: rewardTitle === preset ? colors.honeyDeep : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.presetChipText,
                      { color: rewardTitle === preset ? colors.honeyDeep : colors.foreground },
                    ]}
                  >
                    {preset}
                  </Text>
                </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              value={rewardTitle}
              onChangeText={setRewardTitle}
              placeholder={t('family.rewardNotePlaceholder')}
              placeholderTextColor={colors.mutedForeground}
              style={[
                styles.modalInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.foreground,
                },
              ]}
            />

            <Text style={[styles.modalFieldLabel, { color: colors.mutedForeground }]}>
              {t('family.starsUpper')}
            </Text>
            <View style={styles.quickPickRow}>
              {REWARD_STAR_OPTIONS.map((stars) => {
                const active = rewardStars === stars;
                return (
                  <TouchableOpacity
                    key={stars}
                    onPress={() => setRewardStars(stars)}
                    style={[
                      styles.quickPickPill,
                      {
                        backgroundColor: active ? `${colors.honey}35` : colors.muted,
                        borderColor: active ? colors.honeyDeep : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickPickText,
                        { color: active ? colors.honeyDeep : colors.foreground },
                      ]}
                    >
                      +{stars} ★
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.modalFieldLabel, { color: colors.mutedForeground }]}>
              {t('family.bonusTokensUpper')}
            </Text>
            <View style={styles.quickPickRow}>
              {REWARD_BONUS_TOKEN_OPTIONS.map((tok) => {
                const active = rewardBonusTokens === tok;
                return (
                  <TouchableOpacity
                    key={tok}
                    onPress={() => {
                      setRewardError(null);
                      setRewardBonusTokens(tok);
                    }}
                    style={[
                      styles.quickPickPill,
                      {
                        backgroundColor: active ? `${colors.sage}30` : colors.muted,
                        borderColor: active ? colors.sageDeep : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickPickText,
                        { color: active ? colors.sageDeep : colors.foreground },
                      ]}
                    >
                      {tok === 0 ? t('common.none') : `+${tok}`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {rewardError && (
              <Text style={[styles.modalError, { color: colors.destructive }]}>{rewardError}</Text>
            )}

            <View style={styles.modalBtnsRow}>
              <TouchableOpacity
                onPress={() => setRewardTarget(null)}
                style={[styles.modalCancelBtn, { backgroundColor: colors.muted }]}
              >
                <Text style={[styles.modalCancelText, { color: colors.foreground }]}>{t('common.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleConfirmReward}
                disabled={isSendingReward}
                style={[styles.modalPrimaryBtn, { backgroundColor: colors.honey }]}
              >
                {isSendingReward ? (
                  <ActivityIndicator size="small" color="#1F1C18" />
                ) : (
                  <Text style={styles.modalPrimaryText}>{t('family.sendReward')}</Text>
                )}
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ── Share Book & Token Purchase Modals ── */}
      <ShareBookModal
        visible={showShareModal}
        onClose={() => setShowShareModal(false)}
        preselectedKidId={sharePreselectedKidId}
        onOpenTokenStore={() => setShowTokenModal(true)}
      />

      <TokenPurchaseModal
        visible={showTokenModal}
        onClose={() => setShowTokenModal(false)}
      />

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
    width: '100%',
    maxWidth: 1080,
    alignSelf: 'center',
    gap: 22,
  },
  header: {
    gap: 14,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  eyebrow: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  greetingTitle: {
    fontSize: 30,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 35,
    letterSpacing: -0.4,
  },
  refreshBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  tokenVaultPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: 1.5,
    paddingLeft: 8,
    paddingRight: 7,
    paddingVertical: 6,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  tokenIconDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenVaultText: {
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  tokenPlusCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareBookCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  shareBookCtaText: {
    color: '#1F1C18',
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  section: {
    gap: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 21,
    fontFamily: 'Newsreader_700Bold',
    letterSpacing: -0.2,
  },
  pulseSummaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  pulseSummaryDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  pulseSummaryText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  feedCount: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  emptyCard: {
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 22,
    alignItems: 'center',
    gap: 8,
  },
  emptyIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 18,
    fontFamily: 'Newsreader_700Bold',
  },
  emptySub: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    lineHeight: 19,
    textAlign: 'center',
  },
  emptyFeedCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
  },
  kidsGrid: {
    gap: 14,
  },
  kidsGridTwoCol: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  kidCard: {
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 16,
    gap: 13,
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 2,
  },
  kidCardTwoCol: {
    width: '48.8%' as any,
    flexGrow: 1,
    minWidth: 320,
  },
  kidTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  avatarWrap: {
    position: 'relative',
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#FFFDF8',
    fontSize: 19,
    fontFamily: 'Newsreader_700Bold',
  },
  avatarDot: {
    position: 'absolute',
    right: -3,
    bottom: -3,
  },
  kidIdentity: {
    flex: 1,
    gap: 5,
  },
  kidNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  kidName: {
    fontSize: 19,
    fontFamily: 'Newsreader_700Bold',
    flexShrink: 1,
  },
  previewPill: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kidStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  miniStatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  miniStatText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  kidActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  kidActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    flexGrow: 1,
  },
  kidActionText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  actionBadge: {
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#22C55E',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  actionBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
  },
  feedList: {
    gap: 10,
  },
  feedCard: {
    borderRadius: 18,
    borderWidth: 1.5,
    padding: 15,
    gap: 10,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 1,
  },
  feedTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  feedBookTitle: {
    fontSize: 16,
    fontFamily: 'Newsreader_700Bold',
  },
  feedMeta: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  quizScorePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  quizScoreText: {
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  feedBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rewardGoalText: {
    flex: 1,
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
  },
  rewardNowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
  },
  rewardNowText: {
    color: '#1F1C18',
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
  rewardedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  rewardedBadgeText: {
    color: '#15803D',
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
  inviteStripCard: {
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 16,
    gap: 12,
  },
  inviteStripHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  inviteTitle: {
    fontSize: 17,
    fontFamily: 'Newsreader_700Bold',
  },
  inviteSub: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
  },
  inviteCode: {
    fontFamily: 'Inter_700Bold',
    letterSpacing: 1,
  },
  shareInvitePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  shareInviteText: {
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
  addKidRow: {
    flexDirection: 'row',
    gap: 8,
  },
  addKidInput: {
    flex: 1,
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  addKidBtn: {
    borderRadius: 12,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 76,
  },
  addKidBtnText: {
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  kidInvitesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  kidInviteChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  kidInviteChipText: {
    fontSize: 11.5,
    fontFamily: 'Inter_500Medium',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 16, 12, 0.48)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  smallModalCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 20,
    gap: 12,
  },
  smallModalTitle: {
    fontSize: 20,
    fontFamily: 'Newsreader_700Bold',
  },
  smallModalSub: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  quickPickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  quickPickPill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  quickPickText: {
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  presetWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  presetChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  presetChipText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  modalInput: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  modalFieldLabel: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.8,
    marginTop: 2,
  },
  modalError: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  modalBtnsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 13.5,
    fontFamily: 'Inter_600SemiBold',
  },
  modalPrimaryBtn: {
    flex: 1.3,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPrimaryText: {
    color: '#1F1C18',
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
});
