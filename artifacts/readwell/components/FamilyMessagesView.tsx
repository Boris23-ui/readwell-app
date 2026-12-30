import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useFamily } from '@/context/FamilyContext';
import { useApp } from '@/context/CloudAppContext';
import { useLanguage } from '@/context/LanguageContext';
import type { FamilyMessage, KidProfile } from '@/types';

const EMERALD = '#22C55E';
const EMERALD_DARK = '#16A34A';

const PARENT_QUICK_REPLY_KEYS = [
  'family.parentReply1',
  'family.parentReply2',
  'family.parentReply3',
  'family.parentReply4',
] as const;

const KID_QUICK_REPLY_KEYS = [
  'family.kidReply1',
  'family.kidReply2',
  'family.kidReply3',
  'family.kidReply4',
] as const;

const REWARD_PRESET_KEYS = [
  'family.rewardPreset1',
  'family.rewardPreset2',
  'family.rewardPreset3',
] as const;

const STAR_OPTIONS = [10, 25, 50] as const;
const BONUS_TOKEN_OPTIONS = [0, 2, 5] as const;

export interface FamilyMessagesViewProps {
  initialKidId?: string;
}

function getInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatMessageTime(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const timeStr = date.toLocaleTimeString(locale || undefined, { hour: 'numeric', minute: '2-digit' });
  if (isToday) return timeStr;
  const dayStr = date.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric' });
  return `${dayStr}, ${timeStr}`;
}

function PresenceCheckCircle({
  isOnline,
  isReading,
  borderColor,
  size = 14,
}: {
  isOnline: boolean;
  isReading: boolean;
  borderColor: string;
  size?: number;
}) {
  if (!isOnline) return null;
  const iconSize = Math.max(8, Math.round(size * 0.65));
  return (
    <View
      accessibilityLabel={isReading ? 'Online and reading' : 'Online'}
      style={[
        styles.presenceBadge,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderColor,
          backgroundColor: EMERALD,
        },
      ]}
    >
      {isReading ? <Feather name="check" size={iconSize} color="#FFFFFF" /> : null}
    </View>
  );
}

function getKidStatusLabel(kid: KidProfile | null): { text: string; active: boolean } {
  if (!kid) return { text: 'Offline', active: false };
  if (kid.isOnline && kid.isReading) {
    const title = kid.currentBookTitle?.trim() || 'a book';
    const pagePart =
      typeof kid.currentPage === 'number' && kid.currentPage > 0
        ? ` · Page ${kid.currentPage}`
        : '';
    return { text: `Reading '${title}'${pagePart}`, active: true };
  }
  if (kid.isOnline) return { text: 'Online', active: true };
  return { text: 'Offline', active: false };
}

export function FamilyMessagesView({ initialKidId }: FamilyMessagesViewProps) {
  const colors = useColors();
  const { languageMeta, isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const { profile } = useApp();
  const {
    family,
    kids,
    messages,
    sharedBooks,
    effectiveRole,
    activeKidId,
    activeKidProfile,
    sendMessage,
    markThreadRead,
    sendReward,
    shareInvite,
    refreshFamily,
    isRefreshing,
    isLoading,
  } = useFamily();

  const isParent = effectiveRole === 'parent';
  const isKid = effectiveRole === 'kid';

  const [selectedKidId, setSelectedKidId] = useState<string | null>(() => {
    if (isKid) return activeKidProfile?.id || activeKidId || kids[0]?.id || null;
    if (initialKidId && kids.some((k) => k.id === initialKidId)) return initialKidId;
    return kids[0]?.id || initialKidId || null;
  });

  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inviteNote, setInviteNote] = useState<string | null>(null);

  // Parent inline reward sheet state
  const [showRewardSheet, setShowRewardSheet] = useState(false);
  const [rewardTitle, setRewardTitle] = useState('Great reading focus!');
  const [rewardStars, setRewardStars] = useState<number>(25);
  const [rewardBonusTokens, setRewardBonusTokens] = useState<number>(2);
  const [isSendingReward, setIsSendingReward] = useState(false);
  const [rewardedMsgIds, setRewardedMsgIds] = useState<Record<string, boolean>>({});
  const [rewardingMsgId, setRewardingMsgId] = useState<string | null>(null);

  const listRef = useRef<FlatList<FamilyMessage>>(null);
  const lastReadSignatureRef = useRef<string>('');

  // Sync selected kid when role, initialKidId, or kids list changes
  useEffect(() => {
    if (isKid) {
      const target = activeKidProfile?.id || activeKidId || kids[0]?.id || null;
      if (target && target !== selectedKidId) {
        setSelectedKidId(target);
      }
      return;
    }
    if (initialKidId && kids.some((k) => k.id === initialKidId)) {
      setSelectedKidId(initialKidId);
      return;
    }
    if (selectedKidId && kids.some((k) => k.id === selectedKidId)) {
      return;
    }
    setSelectedKidId(kids[0]?.id ?? null);
  }, [isKid, initialKidId, kids, activeKidProfile?.id, activeKidId, selectedKidId]);

  const selectedKid = useMemo(
    () => (selectedKidId ? kids.find((k) => k.id === selectedKidId) ?? null : null),
    [kids, selectedKidId],
  );

  const unreadByKidId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const msg of messages) {
      if (msg.senderRole === 'kid' && !msg.readByParent) {
        map[msg.kidId] = (map[msg.kidId] || 0) + 1;
      }
    }
    return map;
  }, [messages]);

  const threadMessages = useMemo(() => {
    if (!selectedKidId) return [];
    return messages
      .filter((m) => m.kidId === selectedKidId)
      .slice()
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [messages, selectedKidId]);

  // Auto mark active thread as read when opening or receiving new unread messages
  useEffect(() => {
    if (!selectedKidId) return;
    const unreadInThread = threadMessages.filter((m) =>
      isParent
        ? m.senderRole === 'kid' && !m.readByParent
        : m.senderRole === 'parent' && !m.readByKid,
    );
    if (unreadInThread.length === 0) return;

    const latestId = unreadInThread[unreadInThread.length - 1].id;
    const signature = `${selectedKidId}:${unreadInThread.length}:${latestId}:${isParent ? 'parent' : 'kid'}`;
    if (lastReadSignatureRef.current === signature) return;
    lastReadSignatureRef.current = signature;

    markThreadRead(selectedKidId, isParent ? 'parent' : 'kid').catch(() => {
      lastReadSignatureRef.current = '';
    });
  }, [selectedKidId, threadMessages, isParent, markThreadRead]);

  // Auto scroll to bottom on new messages or switching threads
  useEffect(() => {
    if (threadMessages.length === 0) return;
    const timer = setTimeout(() => {
      listRef.current?.scrollToEnd({ animated: true });
    }, 80);
    return () => clearTimeout(timer);
  }, [threadMessages.length, selectedKidId]);

  const handleSendText = useCallback(
    async (textToSend?: string) => {
      const clean = (textToSend ?? draft).trim();
      if (!clean || !selectedKidId || isSending) return;
      setInlineError(null);
      setIsSending(true);
      try {
        if (Platform.OS !== 'web') {
          Haptics.selectionAsync().catch(() => {});
        }
        const senderRole: 'parent' | 'kid' = isParent ? 'parent' : 'kid';
        const senderName = isParent
          ? family?.parentName || profile.parentName || profile.name || 'Parent'
          : activeKidProfile?.name || profile.name || 'Reader';

        await sendMessage({
          kidId: selectedKidId,
          body: clean,
          senderRole,
          senderName,
          messageType: 'text',
        });
        if (!textToSend) {
          setDraft('');
        }
      } catch (err: any) {
        setInlineError(err?.message || 'Could not send message. Please try again.');
      } finally {
        setIsSending(false);
      }
    },
    [
      draft,
      selectedKidId,
      isSending,
      isParent,
      family?.parentName,
      profile.parentName,
      profile.name,
      activeKidProfile?.name,
      sendMessage,
    ],
  );

  const handleSendCustomReward = useCallback(async () => {
    if (!selectedKidId || isSendingReward) return;
    const cleanTitle = rewardTitle.trim() || 'Great reading!';
    setInlineError(null);
    setIsSendingReward(true);
    try {
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      await sendReward({
        kidId: selectedKidId,
        title: cleanTitle,
        stars: rewardStars,
        bonusTokens: rewardBonusTokens,
        bookTitle: selectedKid?.currentBookTitle || undefined,
      });
      setShowRewardSheet(false);
      setRewardTitle('Great reading focus!');
    } catch (err: any) {
      setInlineError(err?.message || 'Could not send reward. Please try again.');
    } finally {
      setIsSendingReward(false);
    }
  }, [
    selectedKidId,
    isSendingReward,
    rewardTitle,
    rewardStars,
    rewardBonusTokens,
    selectedKid?.currentBookTitle,
    sendReward,
  ]);

  const handleQuickQuizReward = useCallback(
    async (msg: FamilyMessage) => {
      if (!selectedKidId || !isParent || rewardingMsgId === msg.id || rewardedMsgIds[msg.id]) return;
      const meta = msg.metadata || {};
      const bookTitle = typeof meta.bookTitle === 'string' ? meta.bookTitle : undefined;
      const quizScore = typeof meta.quizScore === 'number' ? meta.quizScore : undefined;
      const sharedBookId = typeof meta.sharedBookId === 'string' ? meta.sharedBookId : undefined;
      const title =
        quizScore !== undefined
          ? `${quizScore}% Quiz Star!`
          : bookTitle
            ? `Finished ${bookTitle}!`
            : 'Quiz Star Reward!';

      setInlineError(null);
      setRewardingMsgId(msg.id);
      try {
        if (Platform.OS !== 'web') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        }
        await sendReward({
          kidId: selectedKidId,
          title,
          stars: quizScore !== undefined && quizScore >= 90 ? 25 : 10,
          bonusTokens: quizScore !== undefined && quizScore >= 90 ? 2 : 0,
          bookTitle,
          quizScore,
          sharedBookId,
        });
        setRewardedMsgIds((prev) => ({ ...prev, [msg.id]: true }));
      } catch (err: any) {
        setInlineError(err?.message || 'Could not send reward right now.');
      } finally {
        setRewardingMsgId(null);
      }
    },
    [selectedKidId, isParent, rewardingMsgId, rewardedMsgIds, sendReward],
  );

  const handleShareInvite = useCallback(async () => {
    setInviteNote(null);
    const result = await shareInvite();
    if (result.shared) {
      setInviteNote(
        result.method === 'clipboard'
          ? 'Family invite copied to clipboard.'
          : 'Invite ready to share!',
      );
    } else {
      setInviteNote(`Share code: ${family?.inviteCode || 'check Profile'}`);
    }
  }, [shareInvite, family?.inviteCode]);

  const handleOpenSharedBook = useCallback(
    (msg: FamilyMessage) => {
      const meta = msg.metadata || {};
      const directBookId =
        typeof meta.bookId === 'string' && meta.bookId.trim() ? meta.bookId.trim() : null;
      const sharedBookId =
        typeof meta.sharedBookId === 'string' && meta.sharedBookId.trim()
          ? meta.sharedBookId.trim()
          : null;
      const matched = sharedBookId
        ? sharedBooks.find((sb) => sb.id === sharedBookId)
        : undefined;
      const targetBookId = directBookId || matched?.bookId || matched?.bookSnapshot?.id;

      if (targetBookId) {
        router.push(`/reader/${targetBookId}` as any);
      } else {
        router.push('/(tabs)/library' as any);
      }
    },
    [sharedBooks],
  );

  const renderMessage = useCallback(
    ({ item }: { item: FamilyMessage }) => {
      const isMine = isParent ? item.senderRole === 'parent' : item.senderRole === 'kid';
      const timeStr = formatMessageTime(item.createdAt, languageMeta.locale);
      const meta = item.metadata || {};

      if (item.messageType === 'book_share') {
        const sharedMatch =
          typeof meta.sharedBookId === 'string'
            ? sharedBooks.find((sb) => sb.id === meta.sharedBookId)
            : undefined;
        const bookTitle =
          (typeof meta.bookTitle === 'string' && meta.bookTitle.trim()) ||
          sharedMatch?.bookSnapshot?.title ||
          'Shared Book';
        const tokens =
          typeof meta.tokensAllocated === 'number'
            ? meta.tokensAllocated
            : typeof meta.tokens === 'number'
              ? meta.tokens
              : sharedMatch?.tokensAllocated ?? 0;
        const goal =
          (typeof meta.rewardGoal === 'string' && meta.rewardGoal.trim()) ||
          sharedMatch?.rewardGoal ||
          '';

        return (
          <View style={[styles.msgRow, isMine ? styles.msgRowEnd : styles.msgRowStart]}>
            <View
              style={[
                styles.richCard,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.borderFeltHoney,
                },
              ]}
            >
              <View style={styles.richHeaderRow}>
                <View style={[styles.richIconCircle, { backgroundColor: `${colors.honey}33` }]}>
                  <Feather name="book-open" size={16} color={colors.honeyDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.richEyebrow, { color: colors.honeyDeep }]}>
                    {t('family.sharedBook')}
                  </Text>
                  <Text style={[styles.richTitle, { color: colors.foreground }]} numberOfLines={2}>
                    {bookTitle}
                  </Text>
                </View>
              </View>

              {(tokens > 0 || Boolean(goal)) && (
                <View style={styles.richMetaStack}>
                  {tokens > 0 && (
                    <View style={[styles.tokenPill, { backgroundColor: colors.peach }]}>
                      <Text style={[styles.tokenPillText, { color: colors.honeyDeep }]}>
                        {`🪙 ${tokens} tokens`}
                      </Text>
                    </View>
                  )}
                  {Boolean(goal) && (
                    <Text style={[styles.goalLine, { color: colors.mutedForeground }]}>
                      {`⭐ Goal: ${goal}`}
                    </Text>
                  )}
                </View>
              )}

              {Boolean(item.body?.trim()) && item.body.trim() !== bookTitle && (
                <Text style={[styles.richBody, { color: colors.mutedForeground }]}>
                  {item.body}
                </Text>
              )}

              <TouchableOpacity
                testID={`shared-book-open-${item.id}`}
                onPress={() => handleOpenSharedBook(item)}
                activeOpacity={0.85}
                style={[styles.honeyBtn, { backgroundColor: colors.honey }]}
              >
                <Feather name="book" size={14} color="#1F1C18" />
                <Text style={styles.honeyBtnText}>{t('home.startReading')}</Text>
              </TouchableOpacity>
            </View>
            {Boolean(timeStr) && (
              <Text style={[styles.timestamp, { color: colors.mutedForeground }]}>{timeStr}</Text>
            )}
          </View>
        );
      }

      if (item.messageType === 'reward') {
        const title =
          (typeof meta.title === 'string' && meta.title.trim()) || 'Reward Unlocked';
        const stars = typeof meta.stars === 'number' ? meta.stars : 0;
        const bonusTokens = typeof meta.bonusTokens === 'number' ? meta.bonusTokens : 0;

        return (
          <View style={[styles.msgRow, styles.msgRowCenter]}>
            <View
              style={[
                styles.rewardCard,
                {
                  backgroundColor: colors.peach,
                  borderColor: `${colors.honeyDeep}55`,
                },
              ]}
            >
              <View style={styles.richHeaderRow}>
                <View style={[styles.richIconCircle, { backgroundColor: colors.honey }]}>
                  <Feather name="award" size={16} color="#1F1C18" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.richEyebrow, { color: colors.honeyDeep }]}>
                    {t('family.rewardUnlocked')}
                  </Text>
                  <Text style={[styles.richTitle, { color: colors.foreground }]}>{title}</Text>
                </View>
              </View>

              {(stars > 0 || bonusTokens > 0) && (
                <View style={styles.pillRow}>
                  {stars > 0 && (
                    <View style={[styles.rewardPill, { backgroundColor: colors.card }]}>
                      <Text style={[styles.rewardPillText, { color: colors.honeyDeep }]}>
                        {`+${stars} ⭐`}
                      </Text>
                    </View>
                  )}
                  {bonusTokens > 0 && (
                    <View style={[styles.rewardPill, { backgroundColor: colors.card }]}>
                      <Text style={[styles.rewardPillText, { color: colors.terracotta }]}>
                        {`+${bonusTokens} Tokens`}
                      </Text>
                    </View>
                  )}
                </View>
              )}

              {Boolean(item.body?.trim()) && (
                <Text style={[styles.richBody, { color: colors.foreground }]}>{item.body}</Text>
              )}
            </View>
            {Boolean(timeStr) && (
              <Text style={[styles.timestamp, { color: colors.mutedForeground }]}>{timeStr}</Text>
            )}
          </View>
        );
      }

      if (item.messageType === 'quiz_update') {
        const score =
          typeof meta.quizScore === 'number'
            ? Math.round(meta.quizScore)
            : typeof meta.scorePct === 'number'
              ? Math.round(meta.scorePct)
              : null;
        const bookTitle =
          (typeof meta.bookTitle === 'string' && meta.bookTitle.trim()) ||
          'Reading Check';
        const progressPct =
          typeof meta.progressPct === 'number'
            ? Math.max(0, Math.min(100, Math.round(meta.progressPct)))
            : null;
        const alreadyRewarded = Boolean(rewardedMsgIds[item.id] || meta.rewardClaimed);
        const isRewardingThis = rewardingMsgId === item.id;

        return (
          <View style={[styles.msgRow, isMine ? styles.msgRowEnd : styles.msgRowStart]}>
            <View
              style={[
                styles.richCard,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.borderFeltSage,
                },
              ]}
            >
              <View style={styles.richHeaderRow}>
                <View style={[styles.richIconCircle, { backgroundColor: colors.mintWash }]}>
                  <Feather name="check-circle" size={16} color={colors.sageDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.richEyebrow, { color: colors.sageDeep }]}>
                    {t('family.aiQuizUpdate')}
                  </Text>
                  <Text style={[styles.richTitle, { color: colors.foreground }]} numberOfLines={2}>
                    {bookTitle}
                  </Text>
                </View>
                {score !== null && (
                  <View style={[styles.scorePill, { backgroundColor: colors.mintWash }]}>
                    <Text style={[styles.scorePillText, { color: colors.sageDeep }]}>
                      {t('family.quizPct', { score })}
                    </Text>
                  </View>
                )}
              </View>

              {progressPct !== null && (
                <View style={styles.progressWrap}>
                  <View style={styles.progressLabelRow}>
                    <Text style={[styles.progressLabel, { color: colors.mutedForeground }]}>
                      {t('family.progress')}
                    </Text>
                    <Text style={[styles.progressValue, { color: colors.foreground }]}>
                      {`${progressPct}%`}
                    </Text>
                  </View>
                  <View style={[styles.progressTrack, { backgroundColor: colors.muted }]}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${progressPct}%`, backgroundColor: colors.sageDeep },
                      ]}
                    />
                  </View>
                </View>
              )}

              {Boolean(item.body?.trim()) && (
                <Text style={[styles.richBody, { color: colors.mutedForeground }]}>
                  {item.body}
                </Text>
              )}

              {isParent && (
                <TouchableOpacity
                  testID={`quiz-reward-btn-${item.id}`}
                  onPress={() => handleQuickQuizReward(item)}
                  disabled={alreadyRewarded || isRewardingThis}
                  activeOpacity={0.85}
                  style={[
                    styles.honeyBtn,
                    {
                      backgroundColor: alreadyRewarded ? colors.mintWash : colors.honey,
                      opacity: isRewardingThis ? 0.7 : 1,
                    },
                  ]}
                >
                  {isRewardingThis ? (
                    <ActivityIndicator size="small" color="#1F1C18" />
                  ) : (
                    <Feather
                      name={alreadyRewarded ? 'check' : 'award'}
                      size={14}
                      color={alreadyRewarded ? colors.sageDeep : '#1F1C18'}
                    />
                  )}
                  <Text
                    style={[
                      styles.honeyBtnText,
                      alreadyRewarded && { color: colors.sageDeep },
                    ]}
                  >
                    {alreadyRewarded ? t('family.rewardSent') : t('family.sendReward')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
            {Boolean(timeStr) && (
              <Text style={[styles.timestamp, { color: colors.mutedForeground }]}>{timeStr}</Text>
            )}
          </View>
        );
      }

      // Standard text bubble
      return (
        <View style={[styles.msgRow, isMine ? styles.msgRowEnd : styles.msgRowStart]}>
          <View
            style={[
              styles.textBubble,
              isMine
                ? [styles.sentBubble, { backgroundColor: colors.terracotta }]
                : [
                    styles.receivedBubble,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ],
            ]}
          >
            <Text
              style={[
                styles.textBubbleCopy,
                { color: isMine ? '#FFFFFF' : colors.foreground },
              ]}
            >
              {item.body}
            </Text>
          </View>
          {Boolean(timeStr) && (
            <Text style={[styles.timestamp, { color: colors.mutedForeground }]}>{timeStr}</Text>
          )}
        </View>
      );
    },
    [
      isParent,
      sharedBooks,
      colors,
      handleOpenSharedBook,
      handleQuickQuizReward,
      rewardedMsgIds,
      rewardingMsgId,
    ],
  );

  // Avoid flashing the empty state while initial family snapshot is loading
  if (isParent && kids.length === 0 && isLoading) {
    return (
      <View style={[styles.emptyStateWrap, { backgroundColor: 'transparent' }]}>
        <ActivityIndicator size="large" color={colors.terracotta} />
      </View>
    );
  }

  // Parent empty state when no kids exist yet
  if (isParent && kids.length === 0) {
    return (
      <View style={[styles.emptyStateWrap, { backgroundColor: 'transparent' }]}>
        <View style={[styles.emptyIconCircle, { backgroundColor: colors.cardFelt, borderColor: colors.border }]}>
          <Feather name="users" size={28} color={colors.terracotta} />
        </View>
        <Text style={[styles.emptyTitle, { color: colors.foreground }, dirStyle]}>
          {t('family.noReadersYet')}
        </Text>
        <Text style={[styles.emptySub, { color: colors.mutedForeground }, dirStyle]}>
          {t('family.noReadersYetSub')}
        </Text>
        <View style={styles.emptyActions}>
          <TouchableOpacity
            onPress={() => router.push('/(tabs)' as any)}
            activeOpacity={0.85}
            style={[styles.honeyBtn, { backgroundColor: colors.honey, paddingHorizontal: 20 }]}
          >
            <Feather name="home" size={14} color="#1F1C18" />
            <Text style={styles.honeyBtnText}>{t('family.goToHome')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleShareInvite}
            activeOpacity={0.8}
            style={[
              styles.outlineBtn,
              { borderColor: colors.border, backgroundColor: colors.card },
            ]}
          >
            <Feather name="share-2" size={14} color={colors.foreground} />
            <Text style={[styles.outlineBtnText, { color: colors.foreground }]}>{t('family.shareInvite')}</Text>
          </TouchableOpacity>
        </View>
        {Boolean(inviteNote) && (
          <Text style={[styles.inviteNote, { color: colors.sageDeep }]}>{inviteNote}</Text>
        )}
      </View>
    );
  }

  const quickReplies = (isParent ? PARENT_QUICK_REPLY_KEYS : KID_QUICK_REPLY_KEYS).map((k) => t(k));
  const kidStatus = !selectedKid
    ? { text: t('presence.offline'), active: false }
    : selectedKid.isOnline && selectedKid.isReading
    ? {
        text: `${t('presence.readingBook', { title: selectedKid.currentBookTitle?.trim() || t('tabs.books') })}${
          typeof selectedKid.currentPage === 'number' && selectedKid.currentPage > 0
            ? ` · p. ${selectedKid.currentPage}`
            : ''
        }`,
        active: true,
      }
    : selectedKid.isOnline
    ? { text: t('presence.online'), active: true }
    : { text: t('presence.offline'), active: false };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: 'transparent' }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: `${colors.card}DF`, borderBottomColor: colors.border },
        ]}
      >
        {isParent ? (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.kidPillsRow}
            >
              {kids.map((kid) => {
                const isSelected = kid.id === selectedKidId;
                const unread = unreadByKidId[kid.id] || 0;
                return (
                  <TouchableOpacity
                    key={kid.id}
                    testID={`family-kid-pill-${kid.id}`}
                    onPress={() => {
                      setSelectedKidId(kid.id);
                      setShowRewardSheet(false);
                      setInlineError(null);
                    }}
                    activeOpacity={0.8}
                    style={[
                      styles.kidPill,
                      {
                        backgroundColor: isSelected ? colors.cardFelt : colors.background,
                        borderColor: isSelected ? colors.terracotta : colors.border,
                      },
                    ]}
                  >
                    <View style={styles.avatarWrap}>
                      <View
                        style={[
                          styles.avatarCircle,
                          { backgroundColor: kid.avatarColor || colors.terracotta },
                        ]}
                      >
                        <Text style={styles.avatarInitials}>{getInitials(kid.name)}</Text>
                      </View>
                      <PresenceCheckCircle
                        isOnline={kid.isOnline}
                        isReading={kid.isReading}
                        borderColor={isSelected ? colors.cardFelt : colors.background}
                        size={14}
                      />
                    </View>
                    <Text
                      style={[
                        styles.kidPillName,
                        { color: isSelected ? colors.foreground : colors.mutedForeground },
                      ]}
                      numberOfLines={1}
                    >
                      {kid.name}
                    </Text>
                    {unread > 0 && (
                      <View style={[styles.unreadBadge, { backgroundColor: colors.terracotta }]}>
                        <Text style={styles.unreadBadgeText}>
                          {unread > 9 ? '9+' : unread}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {selectedKid && (
              <View style={styles.statusRow}>
                <View style={styles.statusLeft}>
                  {selectedKid.isOnline && selectedKid.isReading ? (
                    <View style={styles.statusCheckCircle}>
                      <Feather name="check" size={9} color="#FFFFFF" />
                    </View>
                  ) : (
                    <View
                      style={[
                        styles.statusDot,
                        { backgroundColor: selectedKid.isOnline ? EMERALD : colors.mutedForeground },
                      ]}
                    />
                  )}
                  <Text
                    style={[
                      styles.statusText,
                      { color: kidStatus.active ? EMERALD_DARK : colors.mutedForeground },
                    ]}
                    numberOfLines={1}
                  >
                    {kidStatus.text}
                  </Text>
                </View>

                <TouchableOpacity
                  testID="family-reward-toggle-btn"
                  onPress={() => setShowRewardSheet((prev) => !prev)}
                  activeOpacity={0.82}
                  style={[
                    styles.quickRewardBtn,
                    {
                      backgroundColor: showRewardSheet ? colors.honey : colors.peach,
                      borderColor: `${colors.honeyDeep}55`,
                    },
                  ]}
                >
                  <Feather name="award" size={13} color="#1F1C18" />
                  <Text style={styles.quickRewardBtnText}>{t('home.rewardBtn')}</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Inline minimalist reward sheet */}
            {showRewardSheet && selectedKid && (
              <View
                style={[
                  styles.rewardSheet,
                  { backgroundColor: colors.cardFelt, borderColor: colors.border },
                ]}
              >
                <View style={styles.rewardSheetHeader}>
                  <Text style={[styles.rewardSheetTitle, { color: colors.foreground }]}>
                    {t('family.sendRewardTo', { name: selectedKid.name })}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setShowRewardSheet(false)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Feather name="x" size={16} color={colors.mutedForeground} />
                  </TouchableOpacity>
                </View>

                <TextInput
                  style={[
                    styles.rewardInput,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      color: colors.foreground,
                    },
                  ]}
                  placeholder={t('family.rewardTitlePlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={rewardTitle}
                  onChangeText={setRewardTitle}
                  maxLength={80}
                />

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipScrollContent}
                >
                  {REWARD_PRESET_KEYS.map((presetKey) => {
                    const preset = t(presetKey);
                    return (
                    <TouchableOpacity
                      key={presetKey}
                      onPress={() => setRewardTitle(preset)}
                      style={[
                        styles.presetChip,
                        {
                          backgroundColor: rewardTitle === preset ? colors.peach : colors.card,
                          borderColor:
                            rewardTitle === preset ? colors.honeyDeep : colors.border,
                        },
                      ]}
                    >
                      <Text style={[styles.presetChipText, { color: colors.foreground }]}>
                        {preset}
                      </Text>
                    </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <View style={styles.rewardOptionRow}>
                  <Text style={[styles.rewardOptionLabel, { color: colors.mutedForeground }]}>
                    {t('family.starsLabel')}
                  </Text>
                  <View style={styles.rewardOptionGroup}>
                    {STAR_OPTIONS.map((stars) => {
                      const active = rewardStars === stars;
                      return (
                        <TouchableOpacity
                          key={stars}
                          onPress={() => setRewardStars(stars)}
                          style={[
                            styles.selectorPill,
                            {
                              backgroundColor: active ? colors.honey : colors.card,
                              borderColor: active ? colors.honeyDeep : colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.selectorPillText,
                              { color: active ? '#1F1C18' : colors.foreground },
                            ]}
                          >
                            {`⭐ ${stars}`}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                <View style={styles.rewardOptionRow}>
                  <Text style={[styles.rewardOptionLabel, { color: colors.mutedForeground }]}>
                    {t('family.bonusLabel')}
                  </Text>
                  <View style={styles.rewardOptionGroup}>
                    {BONUS_TOKEN_OPTIONS.map((tokens) => {
                      const active = rewardBonusTokens === tokens;
                      return (
                        <TouchableOpacity
                          key={tokens}
                          onPress={() => setRewardBonusTokens(tokens)}
                          style={[
                            styles.selectorPill,
                            {
                              backgroundColor: active ? colors.peach : colors.card,
                              borderColor: active ? colors.terracotta : colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.selectorPillText,
                              { color: colors.foreground },
                            ]}
                          >
                            {tokens === 0 ? t('common.none') : `+${tokens} 🪙`}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                <TouchableOpacity
                  testID="family-reward-send-btn"
                  onPress={handleSendCustomReward}
                  disabled={isSendingReward}
                  activeOpacity={0.85}
                  style={[
                    styles.honeyBtn,
                    { backgroundColor: colors.honey, opacity: isSendingReward ? 0.7 : 1 },
                  ]}
                >
                  {isSendingReward ? (
                    <ActivityIndicator size="small" color="#1F1C18" />
                  ) : (
                    <Feather name="award" size={14} color="#1F1C18" />
                  )}
                  <Text style={styles.honeyBtnText}>
                    {isSendingReward ? t('common.sending') : t('family.sendReward')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        ) : (
          <View style={styles.kidHeaderRow}>
            <View style={styles.avatarWrap}>
              <View style={[styles.avatarCircleLg, { backgroundColor: colors.terracotta }]}>
                <Text style={styles.avatarInitialsLg}>
                  {getInitials(family?.parentName || 'Parent')}
                </Text>
              </View>
              <PresenceCheckCircle
                isOnline
                isReading={false}
                borderColor={colors.card}
                size={13}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.parentTitle, { color: colors.foreground }]} numberOfLines={1}>
                {family?.parentName || 'Parent'}
              </Text>
              <View style={styles.kidConnectedRow}>
                <View style={[styles.statusDot, { backgroundColor: EMERALD }]} />
                <Text style={[styles.statusText, { color: EMERALD_DARK }]}>
                  {t('family.connectedToFamily')}
                </Text>
              </View>
            </View>
            {activeKidProfile && (
              <View style={[styles.kidStatPill, { backgroundColor: colors.peach, borderColor: colors.borderFeltHoney }]}>
                <Text style={[styles.kidStatText, { color: colors.honeyDeep }]}>
                  {`⭐ ${activeKidProfile.rewardStars}`}
                </Text>
              </View>
            )}
          </View>
        )}
      </View>

      {/* Message List */}
      <FlatList
        ref={listRef}
        data={threadMessages}
        keyExtractor={(item) => item.id}
        renderItem={renderMessage}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => {
          if (threadMessages.length > 0) {
            listRef.current?.scrollToEnd({ animated: false });
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              refreshFamily();
            }}
            tintColor={colors.terracotta}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyThreadWrap}>
            <View style={[styles.emptyThreadIcon, { backgroundColor: colors.cardFelt }]}>
              <Feather name="message-circle" size={22} color={colors.terracotta} />
            </View>
            <Text style={[styles.emptyThreadTitle, { color: colors.foreground }, dirStyle]}>
              {isParent
                ? t('family.sayHelloTo', { name: selectedKid?.name || t('onboarding.readerWord') })
                : t('family.messageParentName', { name: family?.parentName || t('onboarding.parentWord') })}
            </Text>
            <Text style={[styles.emptyThreadSub, { color: colors.mutedForeground }, dirStyle]}>
              {t('family.emptyThreadSub')}
            </Text>
          </View>
        }
      />

      {/* Inline Error Banner */}
      {Boolean(inlineError) && (
        <View
          style={[
            styles.errorBanner,
            { backgroundColor: `${colors.destructive}14`, borderColor: `${colors.destructive}44` },
          ]}
        >
          <Feather name="alert-circle" size={14} color={colors.destructive} />
          <Text style={[styles.errorBannerText, { color: colors.destructive }]} numberOfLines={2}>
            {inlineError}
          </Text>
          <TouchableOpacity onPress={() => setInlineError(null)} hitSlop={8}>
            <Feather name="x" size={14} color={colors.destructive} />
          </TouchableOpacity>
        </View>
      )}

      {/* Quick Reply Chips */}
      <View style={[styles.chipsBar, { borderTopColor: colors.border }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipScrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {quickReplies.map((chip) => (
            <TouchableOpacity
              key={chip}
              onPress={() => handleSendText(chip)}
              disabled={!selectedKidId || isSending}
              activeOpacity={0.78}
              style={[
                styles.quickChip,
                {
                  backgroundColor: colors.cardFelt,
                  borderColor: colors.border,
                  opacity: !selectedKidId || isSending ? 0.5 : 1,
                },
              ]}
            >
              <Text style={[styles.quickChipText, { color: colors.foreground }]}>{chip}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Composer */}
      <View style={[styles.composerBar, { backgroundColor: colors.card }]}>
        <TextInput
          testID="family-message-input"
          style={[
            styles.composerInput,
            {
              backgroundColor: colors.cardFelt,
              borderColor: colors.border,
              color: colors.foreground,
            },
          ]}
          placeholder={t('family.writeMessagePlaceholder')}
          placeholderTextColor={colors.mutedForeground}
          value={draft}
          onChangeText={setDraft}
          multiline
          maxLength={1000}
          returnKeyType="send"
          onSubmitEditing={() => {
            if (Platform.OS === 'web') handleSendText();
          }}
        />
        <TouchableOpacity
          testID="family-message-send-btn"
          onPress={() => handleSendText()}
          disabled={!draft.trim() || !selectedKidId || isSending}
          activeOpacity={0.85}
          style={[
            styles.sendBtn,
            {
              backgroundColor:
                draft.trim() && selectedKidId ? colors.terracotta : colors.muted,
            },
          ]}
        >
          {isSending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Feather
              name="send"
              size={16}
              color={draft.trim() && selectedKidId ? '#FFFFFF' : colors.mutedForeground}
            />
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    borderBottomWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
  },
  kidPillsRow: {
    gap: 8,
    paddingRight: 8,
  },
  kidPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  avatarWrap: {
    position: 'relative',
  },
  avatarCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    color: '#FFFFFF',
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
  },
  avatarCircleLg: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitialsLg: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  presenceBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kidPillName: {
    fontSize: 13.5,
    fontFamily: 'Inter_600SemiBold',
    maxWidth: 104,
  },
  unreadBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statusLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  statusCheckCircle: {
    width: 15,
    height: 15,
    borderRadius: 8,
    backgroundColor: EMERALD,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
    flexShrink: 1,
  },
  quickRewardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickRewardBtnText: {
    color: '#1F1C18',
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
  rewardSheet: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    gap: 10,
  },
  rewardSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rewardSheetTitle: {
    fontSize: 14,
    fontFamily: 'Newsreader_600SemiBold',
  },
  rewardInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  presetChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  presetChipText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  rewardOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rewardOptionLabel: {
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
    width: 48,
  },
  rewardOptionGroup: {
    flexDirection: 'row',
    gap: 8,
    flex: 1,
    justifyContent: 'flex-end',
  },
  selectorPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  selectorPillText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  kidHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  parentTitle: {
    fontSize: 18,
    fontFamily: 'Newsreader_600SemiBold',
    lineHeight: 22,
  },
  kidConnectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  kidStatPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  kidStatText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  listContent: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
    flexGrow: 1,
  },
  msgRow: {
    maxWidth: '88%',
    gap: 4,
  },
  msgRowEnd: {
    alignSelf: 'flex-end',
    alignItems: 'flex-end',
  },
  msgRowStart: {
    alignSelf: 'flex-start',
    alignItems: 'flex-start',
  },
  msgRowCenter: {
    alignSelf: 'center',
    alignItems: 'center',
    width: '94%',
    maxWidth: 420,
  },
  textBubble: {
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  sentBubble: {
    borderBottomRightRadius: 6,
  },
  receivedBubble: {
    borderWidth: 1,
    borderBottomLeftRadius: 6,
  },
  textBubbleCopy: {
    fontSize: 14.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 20,
  },
  timestamp: {
    fontSize: 10.5,
    fontFamily: 'Inter_400Regular',
    paddingHorizontal: 4,
  },
  richCard: {
    minWidth: 230,
    maxWidth: 320,
    borderWidth: 1,
    borderRadius: 18,
    padding: 13,
    gap: 10,
  },
  rewardCard: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 20,
    padding: 14,
    gap: 10,
  },
  richHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  richIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  richEyebrow: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  richTitle: {
    fontSize: 15.5,
    fontFamily: 'Newsreader_600SemiBold',
    lineHeight: 20,
  },
  richMetaStack: {
    gap: 6,
  },
  tokenPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  tokenPillText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
  },
  goalLine: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  richBody: {
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 19,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  rewardPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  rewardPillText: {
    fontSize: 12.5,
    fontFamily: 'Inter_700Bold',
  },
  scorePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  scorePillText: {
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
  progressWrap: {
    gap: 4,
  },
  progressLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressLabel: {
    fontSize: 11.5,
    fontFamily: 'Inter_500Medium',
  },
  progressValue: {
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
  honeyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  honeyBtnText: {
    color: '#1F1C18',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  outlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
  },
  outlineBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  emptyStateWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 12,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 22,
    fontFamily: 'Newsreader_600SemiBold',
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 320,
  },
  emptyActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  inviteNote: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
    marginTop: 4,
  },
  emptyThreadWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 28,
    gap: 8,
  },
  emptyThreadIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyThreadTitle: {
    fontSize: 18,
    fontFamily: 'Newsreader_600SemiBold',
    textAlign: 'center',
  },
  emptyThreadSub: {
    fontSize: 13.5,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 280,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  chipsBar: {
    borderTopWidth: 1,
    paddingVertical: 8,
  },
  chipScrollContent: {
    paddingHorizontal: 14,
    gap: 8,
  },
  quickChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickChipText: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  composerInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 15,
    paddingVertical: 10,
    fontSize: 14.5,
    fontFamily: 'Inter_400Regular',
    maxHeight: 108,
    minHeight: 42,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
