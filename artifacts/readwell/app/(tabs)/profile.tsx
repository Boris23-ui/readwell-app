import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Platform,
  Image,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp, ZoomIn, Layout } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useApp } from '@/context/CloudAppContext';
import { useAuth } from '@/context/AuthContext';
import { useCoach } from '@/context/CoachContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { useFamily } from '@/context/FamilyContext';
import { useThemeMode, type ThemePreference } from '@/context/ThemeContext';
import { LivePresenceDot } from '@/components/LiveReadingBadge';
import { TokenPurchaseModal } from '@/components/TokenPurchaseModal';
import { CulturalThemeModal } from '@/components/CulturalThemeModal';
import { CulturalWorldStrip } from '@/components/CulturalWorldStrip';
import { confirmAction, showAlert, showToast } from '@/utils/alert';
import { exportReaderNotes } from '@/utils/exportNotes';
import {
  detectLocalAiCapabilities,
  getLocalAiConfig,
  isAllowedLocalEndpoint,
  loadLocalAiConfig,
  prepareLocalAiModel,
  saveLocalAiConfig,
  testLocalAiConnection,
  type LocalAiCapabilities,
  type LocalAiConfig,
  type LocalAiProvider,
} from '@/utils/localAi';
import { getXpProgressInLevel } from '@/utils/xp';

const GOAL_OPTIONS = [10, 15, 20, 30, 45, 60];
const LEVEL_OPTIONS: Array<'beginner' | 'intermediate' | 'advanced'> = ['beginner', 'intermediate', 'advanced'];
const INTEREST_OPTIONS = ['Fiction', 'Non-fiction', 'Science', 'History', 'Biography', 'Self-help', 'Fantasy', 'Mystery'];
const LOCAL_PROVIDER_OPTIONS: Array<{ id: LocalAiProvider; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'browser-nano', label: 'Browser AI' },
  { id: 'local-server', label: 'Local Server' },
  { id: 'native-device', label: 'Device AI' },
];

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { tabBar, maxContentWidth } = useResponsive();
  const { openLocalAi } = useLocalSearchParams<{ openLocalAi?: string }>();
  const { profile, books, updateProfile } = useApp();
  const { user, isGuest, signOut } = useAuth();
  const { flashcards } = useCoach();
  const { isPro, entitlement, getQuota, hasFeature, openUpgradeModal } = useEntitlements();
  const {
    effectiveRole,
    family,
    kids,
    activeKidPreviewId,
    activeKidProfile,
    addKid,
    shareInvite,
    enterKidMode,
    exitKidMode,
    setupParentFamily,
  } = useFamily();
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showAddKidForm, setShowAddKidForm] = useState(false);
  const [newKidName, setNewKidName] = useState('');
  const [isAddingKid, setIsAddingKid] = useState(false);
  const [showParentSetup, setShowParentSetup] = useState(false);
  const [setupParentName, setSetupParentName] = useState(profile?.name || '');
  const [setupKidName, setSetupKidName] = useState('');
  const [isSettingUpParent, setIsSettingUpParent] = useState(false);
  const { themePreference, setThemePreference, culturalTheme } = useThemeMode();
  const [showGoalPicker, setShowGoalPicker] = useState(false);
  const [showLevelPicker, setShowLevelPicker] = useState(false);
  const [showIdentityEditor, setShowIdentityEditor] = useState(false);
  const [draftName, setDraftName] = useState(profile?.name || '');
  const [showLocalAiPanel, setShowLocalAiPanel] = useState(openLocalAi === '1');
  const [localAiConfig, setLocalAiConfig] = useState<LocalAiConfig>(() => getLocalAiConfig());
  const [draftEndpointUrl, setDraftEndpointUrl] = useState(localAiConfig.endpointUrl);
  const [draftModelName, setDraftModelName] = useState(localAiConfig.modelName);
  const [localAiCaps, setLocalAiCaps] = useState<LocalAiCapabilities | null>(null);
  const [testingLocalAi, setTestingLocalAi] = useState(false);
  const [preparingLocalAi, setPreparingLocalAi] = useState(false);
  const [localAiStatusMsg, setLocalAiStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraftName(profile?.name || '');
  }, [profile?.name]);

  useEffect(() => {
    if (openLocalAi === '1') {
      setShowLocalAiPanel(true);
    }
  }, [openLocalAi]);

  useEffect(() => {
    loadLocalAiConfig()
      .then((cfg) => {
        setLocalAiConfig(cfg);
        setDraftEndpointUrl(cfg.endpointUrl);
        setDraftModelName(cfg.modelName);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!showLocalAiPanel) return;
    detectLocalAiCapabilities(localAiConfig)
      .then(setLocalAiCaps)
      .catch(() => {});
  }, [showLocalAiPanel, localAiConfig.endpointUrl]);

  const updateLocalAiSettings = async (patch: Partial<LocalAiConfig>) => {
    const next = await saveLocalAiConfig(patch);
    setLocalAiConfig(next);
    setDraftEndpointUrl(next.endpointUrl);
    setDraftModelName(next.modelName);
    return next;
  };

  const handleSaveLocalEndpoint = async () => {
    const trimmedUrl = draftEndpointUrl.trim();
    if (!isAllowedLocalEndpoint(trimmedUrl)) {
      showToast('Use a localhost or private LAN URL (e.g. http://localhost:11434/v1)', 'info');
      return;
    }
    const next = await updateLocalAiSettings({
      endpointUrl: trimmedUrl,
      modelName: draftModelName.trim(),
    });
    const caps = await detectLocalAiCapabilities(next).catch(() => null);
    if (caps) setLocalAiCaps(caps);
    showToast('Local AI server settings saved', 'success');
  };

  const handleTestLocalAi = async () => {
    const candidateUrl = draftEndpointUrl.trim() || localAiConfig.endpointUrl;
    if (!isAllowedLocalEndpoint(candidateUrl)) {
      const msg = 'Only localhost or private LAN endpoints are allowed for Local AI.';
      setLocalAiStatusMsg(msg);
      showToast(msg, 'info');
      return;
    }
    setTestingLocalAi(true);
    setLocalAiStatusMsg('Checking device AI & local server...');
    try {
      const caps = await detectLocalAiCapabilities({
        ...localAiConfig,
        endpointUrl: candidateUrl,
        modelName: draftModelName.trim(),
      });
      setLocalAiCaps(caps);
      const res = await testLocalAiConnection({
        ...localAiConfig,
        endpointUrl: candidateUrl,
        modelName: draftModelName.trim(),
      });
      setLocalAiStatusMsg(res.message);
      showToast(res.ok ? 'Local AI connected!' : 'Local AI not detected yet', res.ok ? 'success' : 'info');
    } catch {
      setLocalAiStatusMsg('Unable to reach local AI on this device.');
    } finally {
      setTestingLocalAi(false);
    }
  };

  const handlePrepareLocalAi = async () => {
    setPreparingLocalAi(true);
    setLocalAiStatusMsg('Preparing on-device AI model...');
    try {
      const res = await prepareLocalAiModel();
      setLocalAiStatusMsg(res.message);
      const caps = await detectLocalAiCapabilities(localAiConfig).catch(() => null);
      if (caps) setLocalAiCaps(caps);
      showToast(res.ok ? 'On-device AI ready!' : res.message, res.ok ? 'success' : 'info');
    } catch {
      setLocalAiStatusMsg('Could not prepare on-device AI model.');
    } finally {
      setPreparingLocalAi(false);
    }
  };

  const userInterests = Array.isArray(profile?.interests) ? profile.interests : [];
  const handleToggleInterest = (interest: string) => {
    const exists = userInterests.includes(interest);
    const next = exists
      ? userInterests.filter((item) => item !== interest)
      : [...userInterests, interest];
    updateProfile({ interests: next });
  };

  const handleSaveName = () => {
    const trimmed = draftName.trim();
    if (!trimmed) {
      showToast('Enter a display name first', 'info');
      return;
    }
    updateProfile({ name: trimmed });
    showToast('Profile name updated', 'success');
  };

  const handleProfileAddKid = async () => {
    const clean = newKidName.trim();
    if (!clean || isAddingKid) return;
    setIsAddingKid(true);
    try {
      const created = await addKid({ name: clean });
      setNewKidName('');
      setShowAddKidForm(false);
      if (created) showToast(`${created.name} added to your Family Hub!`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Could not add child profile', 'error');
    } finally {
      setIsAddingKid(false);
    }
  };

  const handleSwitchToParent = async () => {
    if (isSettingUpParent) return;
    setIsSettingUpParent(true);
    try {
      const cleanParent = setupParentName.trim() || profile?.name || 'Parent';
      const cleanKid = setupKidName.trim();
      await setupParentFamily({
        parentName: cleanParent,
        kids: cleanKid ? [{ name: cleanKid }] : [],
      });
      setShowParentSetup(false);
      setSetupKidName('');
      showToast('Parent Mode enabled!', 'success');
      router.replace('/(tabs)');
    } catch (err: any) {
      showToast(err?.message || 'Could not enable Parent Mode', 'error');
    } finally {
      setIsSettingUpParent(false);
    }
  };

  const quizQuota = getQuota('dailyQuizzes');
  const coachQuota = getQuota('dailyCoachMessages');
  const extractQuota = getQuota('dailyExtracts');

  const handleExport = async (format: 'markdown' | 'csv') => {
    if (!hasFeature('notesExport')) {
      openUpgradeModal({ feature: 'notesExport' });
      return;
    }
    try {
      const res = await exportReaderNotes(format, {
        userName: profile?.name,
        books,
        flashcards,
      });
      showToast(`Exported ${res.filename}`, 'success');
    } catch {
      await showAlert('Export Error', 'Unable to export notes right now.');
    }
  };

  const xpProgress = getXpProgressInLevel(profile?.xp ?? 0);
  const profileName = (profile?.name || 'Reader').trim();
  const initials = (profileName || 'R')
    .split(' ')
    .filter(Boolean)
    .map(w => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'R';

  const topPad = Platform.OS === 'web' ? 24 : insets.top + 12;
  const botPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const levelProgress = xpProgress.percent;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{
        paddingTop: topPad,
        paddingBottom: Math.max(botPad, tabBar.clearance) + 24,
        width: '100%',
        maxWidth: maxContentWidth,
        alignSelf: 'center',
      }}
      showsVerticalScrollIndicator={false}
    >
      {/* Profile hero */}
      <Animated.View entering={ZoomIn.springify()} layout={Layout.springify()} style={styles.hero}>
        <View style={[styles.avatar, { backgroundColor: colors.terracotta }]}>
          <Text style={styles.avatarInitials}>{initials}</Text>
        </View>
        <Text style={[styles.profileName, { color: colors.foreground }]}>{profileName}</Text>
        <View style={[styles.levelBadge, { backgroundColor: `${colors.honeyDeep}18`, borderColor: `${colors.honeyDeep}66` }]}>
          <Text style={[styles.levelText, { color: colors.honeyDeep }]}>LV {profile?.level ?? 1} · READER</Text>
        </View>
      </Animated.View>

      {/* XP bar — felt card style */}
      <Animated.View
        entering={FadeInDown.delay(100).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          { backgroundColor: colors.card, borderColor: `${colors.slateDeep}55`, shadowColor: colors.shadow },
        ]}
      >
        <View style={styles.xpHeader}>
          <Text style={[styles.xpLabel, { color: colors.foreground }]}>XP Progress</Text>
          <Text style={[styles.xpValue, { color: colors.slateDeep }]}>
            {xpProgress.current} / {xpProgress.required}
          </Text>
        </View>
        <View style={[styles.xpTrack, { backgroundColor: colors.muted }]}>
          <View style={[styles.xpFill, { width: `${levelProgress * 100}%` as any, backgroundColor: colors.slateDeep }]} />
        </View>
        <Text style={[styles.xpSub, { color: colors.mutedForeground }]}>
          {xpProgress.required - xpProgress.current} XP until Level {(profile?.level ?? 1) + 1}
        </Text>
      </Animated.View>

      {/* Stats summary — felt card */}
      <Animated.View
        entering={FadeInDown.delay(200).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          styles.statsGrid,
          { backgroundColor: colors.card, borderColor: `${colors.terracotta}55`, shadowColor: colors.shadow },
        ]}
      >
        <View style={styles.statItem}>
          <Text style={[styles.statNum, { color: colors.terracotta }]}>{profile?.totalMinutesRead ?? 0}</Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>MIN READ</Text>
        </View>
        <View style={[styles.vDivider, { backgroundColor: colors.border }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statNum, { color: colors.terracotta }]}>{profile?.streakCurrent ?? 0}</Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>STREAK</Text>
        </View>
        <View style={[styles.vDivider, { backgroundColor: colors.border }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statNum, { color: colors.sageDeep }]}>{profile?.totalBooksFinished ?? 0}</Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>FINISHED</Text>
        </View>

      </Animated.View>

      {/* Subscription & Usage — felt card */}
      <Animated.View
        testID="profile-billing-card"
        entering={FadeInDown.delay(240).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          {
            backgroundColor: colors.card,
            borderColor: isPro ? `${colors.honeyDeep}88` : `${colors.honey}66`,
            shadowColor: colors.shadow,
            gap: 10,
          },
        ]}
      >
        <View style={styles.xpHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Feather name={isPro ? 'award' : 'zap'} size={17} color={colors.honeyDeep} />
            <Text style={[styles.xpLabel, { color: colors.foreground }]}>
              {isPro ? 'Lire Pro' : 'Lire Free'}
            </Text>
          </View>
          <View
            style={[
              styles.planBadge,
              { backgroundColor: isPro ? `${colors.honey}33` : colors.muted },
            ]}
          >
            <Text
              style={[
                styles.planBadgeText,
                { color: isPro ? colors.honeyDeep : colors.mutedForeground },
              ]}
            >
              {isPro
                ? entitlement.cancelAtPeriodEnd
                  ? 'CANCELING'
                  : 'ACTIVE'
                : 'FREE TIER'}
            </Text>
          </View>
        </View>

        <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }]}>
          {isPro
            ? 'Unlimited quizzes, Coach chats, SM-2 flashcards, audio listen mode, and exports unlocked.'
            : `Today: ${quizQuota.used}/${quizQuota.limit} quizzes · ${coachQuota.used}/${coachQuota.limit} Coach · ${extractQuota.used}/${extractQuota.limit} URL/OCR`}
        </Text>

        <TouchableOpacity
          testID="profile-upgrade-btn"
          onPress={() => router.push('/billing' as any)}
          style={[
            styles.billingCtaBtn,
            { backgroundColor: isPro ? colors.muted : colors.honey },
          ]}
          activeOpacity={0.85}
        >
          <Text
            style={[
              styles.billingCtaText,
              { color: isPro ? colors.foreground : '#1F1C18' },
            ]}
          >
            {isPro ? 'Manage Subscription' : 'Upgrade to Lire Pro'}
          </Text>
          <Feather
            name="arrow-right"
            size={15}
            color={isPro ? colors.foreground : '#1F1C18'}
          />
        </TouchableOpacity>
      </Animated.View>

      {/* Family Hub — role-aware */}
      <Animated.View
        testID="profile-family-hub-card"
        entering={FadeInDown.delay(270).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          {
            backgroundColor: colors.card,
            borderColor:
              effectiveRole === 'parent'
                ? `${colors.sageDeep}66`
                : effectiveRole === 'kid'
                ? `${colors.honeyDeep}66`
                : colors.border,
            shadowColor: colors.shadow,
            gap: 12,
          },
        ]}
      >
        <View style={styles.xpHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Feather name="users" size={17} color={colors.sageDeep} />
            <Text style={[styles.xpLabel, { color: colors.foreground }]}>Family Hub</Text>
          </View>
          {effectiveRole === 'parent' && (
            <View style={[styles.planBadge, { backgroundColor: `${colors.sage}28` }]}>
              <Text style={[styles.planBadgeText, { color: colors.sageDeep }]}>
                {family?.tokenBalance ?? 0} TOKENS
              </Text>
            </View>
          )}
          {effectiveRole === 'kid' && (
            <View style={[styles.planBadge, { backgroundColor: `${colors.honey}33` }]}>
              <Text style={[styles.planBadgeText, { color: colors.honeyDeep }]}>
                KID MODE
              </Text>
            </View>
          )}
        </View>

        {effectiveRole === 'parent' && (
          <View style={{ gap: 10 }}>
            {kids.length === 0 ? (
              <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }]}>
                No children added yet. Add a reader below to share books and tokens.
              </Text>
            ) : (
              kids.map((kid) => {
                const kidInitials =
                  kid.name
                    .split(' ')
                    .filter(Boolean)
                    .map((w) => w[0])
                    .join('')
                    .toUpperCase()
                    .slice(0, 2) || 'K';
                return (
                  <View
                    key={kid.id}
                    style={[
                      styles.familyKidRow,
                      { backgroundColor: colors.cardFelt, borderColor: colors.border },
                    ]}
                  >
                    <View style={{ position: 'relative' }}>
                      <View
                        style={[
                          styles.familyKidAvatar,
                          { backgroundColor: kid.avatarColor || colors.terracotta },
                        ]}
                      >
                        <Text style={styles.familyKidInitials}>{kidInitials}</Text>
                      </View>
                      <View style={{ position: 'absolute', right: -2, bottom: -2 }}>
                        <LivePresenceDot
                          isOnline={kid.isOnline}
                          isReading={kid.isReading}
                          size={12}
                          borderColor={colors.cardFelt}
                        />
                      </View>
                    </View>
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text style={[styles.familyKidName, { color: colors.foreground }]} numberOfLines={1}>
                        {kid.name}
                      </Text>
                      <Text style={[styles.familyKidMeta, { color: colors.mutedForeground }]}>
                        {kid.tokenBalance} tokens · {kid.rewardStars} stars
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={async () => {
                        const res = await shareInvite(kid);
                        showToast(
                          res.shared
                            ? res.method === 'clipboard'
                              ? 'Invite link copied!'
                              : 'Invite shared!'
                            : `Code: ${kid.inviteCode}`,
                          'success',
                        );
                      }}
                      style={[
                        styles.familyRowBtn,
                        { backgroundColor: colors.card, borderColor: colors.border },
                      ]}
                      activeOpacity={0.8}
                    >
                      <Feather name="share-2" size={12} color={colors.foreground} />
                      <Text style={[styles.familyRowBtnText, { color: colors.foreground }]}>
                        Invite
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      testID={`profile-preview-kid-${kid.id}`}
                      onPress={() => {
                        enterKidMode(kid.id);
                        router.replace('/(tabs)');
                      }}
                      style={[styles.familyRowBtn, { backgroundColor: `${colors.honey}35`, borderColor: `${colors.honeyDeep}55` }]}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.familyRowBtnText, { color: '#1F1C18' }]}>
                        Preview
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })
            )}

            {showAddKidForm && (
              <View style={styles.nameRow}>
                <TextInput
                  testID="profile-add-kid-input"
                  value={newKidName}
                  onChangeText={setNewKidName}
                  placeholder="Child's name"
                  placeholderTextColor={colors.mutedForeground}
                  onSubmitEditing={handleProfileAddKid}
                  style={[
                    styles.nameInput,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                  ]}
                />
                <TouchableOpacity
                  onPress={handleProfileAddKid}
                  disabled={isAddingKid || !newKidName.trim()}
                  style={[styles.nameSaveBtn, { backgroundColor: colors.terracotta }]}
                >
                  <Text style={styles.nameSaveBtnText}>{isAddingKid ? '...' : 'Add'}</Text>
                </TouchableOpacity>
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                testID="profile-add-kid-toggle"
                onPress={() => setShowAddKidForm((v) => !v)}
                style={[
                  styles.familyFooterBtn,
                  { backgroundColor: colors.muted, borderColor: colors.border },
                ]}
                activeOpacity={0.85}
              >
                <Feather name={showAddKidForm ? 'x' : 'plus'} size={14} color={colors.foreground} />
                <Text style={[styles.familyFooterBtnText, { color: colors.foreground }]}>
                  {showAddKidForm ? 'Cancel' : 'Add Kid'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="profile-buy-tokens-btn"
                onPress={() => setShowTokenModal(true)}
                style={[
                  styles.familyFooterBtn,
                  { backgroundColor: colors.honey, borderColor: colors.honeyDeep },
                ]}
                activeOpacity={0.85}
              >
                <Feather name="disc" size={14} color="#1F1C18" />
                <Text style={[styles.familyFooterBtnText, { color: '#1F1C18' }]}>
                  Buy Tokens
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {effectiveRole === 'kid' && (
          <View style={{ gap: 10 }}>
            <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }]}>
              Connected to{' '}
              <Text style={{ fontFamily: 'Inter_700Bold', color: colors.foreground }}>
                {family?.parentName || profile?.parentName || 'your family'}
              </Text>
              {activeKidProfile ? ` as ${activeKidProfile.name}` : ''}.
            </Text>
            {activeKidPreviewId && (
              <TouchableOpacity
                testID="profile-switch-back-parent-btn"
                onPress={() => {
                  exitKidMode();
                  router.replace('/(tabs)');
                }}
                style={[styles.billingCtaBtn, { backgroundColor: colors.honey }]}
                activeOpacity={0.85}
              >
                <Text style={[styles.billingCtaText, { color: '#1F1C18' }]}>
                  Switch back to Parent
                </Text>
                <Feather name="arrow-right" size={15} color="#1F1C18" />
              </TouchableOpacity>
            )}
          </View>
        )}

        {effectiveRole === 'individual' && (
          <View style={{ gap: 10 }}>
            <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }]}>
              Have kids? Switch to Parent Mode to share books, send reading tokens, and track live reading progress.
            </Text>
            {showParentSetup ? (
              <View style={{ gap: 8 }}>
                <TextInput
                  value={setupParentName}
                  onChangeText={setSetupParentName}
                  placeholder="Your name (e.g., Alex)"
                  placeholderTextColor={colors.mutedForeground}
                  style={[
                    styles.nameInput,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                  ]}
                />
                <TextInput
                  value={setupKidName}
                  onChangeText={setSetupKidName}
                  placeholder="First child's name (optional)"
                  placeholderTextColor={colors.mutedForeground}
                  style={[
                    styles.nameInput,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                  ]}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setShowParentSetup(false)}
                    style={[styles.familyFooterBtn, { backgroundColor: colors.muted, borderColor: colors.border }]}
                  >
                    <Text style={[styles.familyFooterBtnText, { color: colors.foreground }]}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleSwitchToParent}
                    disabled={isSettingUpParent}
                    style={[styles.familyFooterBtn, { backgroundColor: colors.honey, borderColor: colors.honeyDeep }]}
                  >
                    <Text style={[styles.familyFooterBtnText, { color: '#1F1C18' }]}>
                      {isSettingUpParent ? 'Switching...' : 'Start Parent Mode'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                testID="profile-switch-parent-mode-btn"
                onPress={() => setShowParentSetup(true)}
                style={[styles.billingCtaBtn, { backgroundColor: colors.muted }]}
                activeOpacity={0.85}
              >
                <Text style={[styles.billingCtaText, { color: colors.foreground }]}>
                  Switch to Parent Mode
                </Text>
                <Feather name="arrow-right" size={15} color={colors.foreground} />
              </TouchableOpacity>
            )}
          </View>
        )}
      </Animated.View>

      {/* Settings */}
      <Animated.View entering={FadeInUp.delay(300).springify()} layout={Layout.springify()} style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Settings</Text>
      </Animated.View>

      <Animated.View
        entering={FadeInUp.delay(350).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          styles.settingsCard,
          { backgroundColor: colors.card, borderColor: `${colors.honey}55`, shadowColor: colors.shadow },
        ]}
      >
        {/* Display Name & Interests */}
        <TouchableOpacity
          testID="profile-edit-identity-btn"
          style={styles.settingRow}
          onPress={() => setShowIdentityEditor((v) => !v)}
          activeOpacity={0.7}
        >
          <View style={[styles.settingIcon, { backgroundColor: `${colors.primary}15` }]}>
            <Feather name="edit-2" size={18} color={colors.primary} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>Name & Reading Interests</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]} numberOfLines={1}>
              {userInterests.length > 0 ? userInterests.join(', ') : 'Pick topics to personalize recommendations'}
            </Text>
          </View>
          <Feather name={showIdentityEditor ? 'chevron-up' : 'chevron-right'} size={16} color={colors.mutedForeground} />
        </TouchableOpacity>

        {showIdentityEditor && (
          <View style={styles.identityEditorWrap}>
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <View style={styles.identityEditorInner}>
              <Text style={[styles.identityFieldLabel, { color: colors.mutedForeground }]}>DISPLAY NAME</Text>
              <View style={styles.nameRow}>
                <TextInput
                  testID="profile-name-input"
                  value={draftName}
                  onChangeText={setDraftName}
                  placeholder="Your name"
                  placeholderTextColor={colors.mutedForeground}
                  onSubmitEditing={handleSaveName}
                  style={[
                    styles.nameInput,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                  ]}
                />
                <TouchableOpacity
                  testID="profile-save-name-btn"
                  onPress={handleSaveName}
                  style={[styles.nameSaveBtn, { backgroundColor: colors.primary }]}
                  activeOpacity={0.85}
                >
                  <Text style={styles.nameSaveBtnText}>Save</Text>
                </TouchableOpacity>
              </View>

              <Text style={[styles.identityFieldLabel, { color: colors.mutedForeground, marginTop: 8 }]}>
                READING INTERESTS
              </Text>
              <View style={styles.interestsWrap}>
                {INTEREST_OPTIONS.map((interest) => {
                  const selected = userInterests.includes(interest);
                  return (
                    <TouchableOpacity
                      key={interest}
                      testID={`profile-interest-${interest.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                      onPress={() => handleToggleInterest(interest)}
                      style={[
                        styles.interestChip,
                        {
                          backgroundColor: selected ? `${colors.primary}18` : colors.muted,
                          borderColor: selected ? colors.primary : colors.border,
                        },
                      ]}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.interestChipText,
                          { color: selected ? colors.primary : colors.foreground },
                        ]}
                      >
                        {interest}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Daily goal */}
        <TouchableOpacity
          style={styles.settingRow}
          onPress={() => setShowGoalPicker(!showGoalPicker)}
          activeOpacity={0.7}
        >
          <View style={[styles.settingIcon, { backgroundColor: `${colors.terracotta}15` }]}>
            <Feather name="target" size={18} color={colors.terracotta} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>Daily Goal</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              {profile?.dailyGoalMinutes ?? 20} minutes/day
            </Text>
          </View>
          <Feather name={showGoalPicker ? 'chevron-up' : 'chevron-right'} size={16} color={colors.mutedForeground} />
        </TouchableOpacity>

        {showGoalPicker && (
          <View style={styles.goalPicker}>
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <View style={styles.goalOptions}>
              {GOAL_OPTIONS.map(g => (
                <TouchableOpacity
                  key={g}
                  onPress={() => {
                    updateProfile({ dailyGoalMinutes: g });
                    setShowGoalPicker(false);
                  }}
                  style={[
                    styles.goalOption,
                    {
                      backgroundColor: profile.dailyGoalMinutes === g ? `${colors.honey}30` : colors.muted,
                      borderColor: profile.dailyGoalMinutes === g ? colors.honeyDeep : 'transparent',
                    },
                  ]}
                >
                  <Text style={[styles.goalOptionText, { color: profile.dailyGoalMinutes === g ? colors.honeyDeep : colors.foreground }]}>
                    {g}m
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Reading level */}
        <TouchableOpacity
          style={styles.settingRow}
          onPress={() => setShowLevelPicker(!showLevelPicker)}
          activeOpacity={0.7}
        >
          <View style={[styles.settingIcon, { backgroundColor: `${colors.sageDeep}15` }]}>
            <Feather name="book-open" size={18} color={colors.sageDeep} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>Reading Level</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              {profile.readingLevel ? (profile.readingLevel.charAt(0).toUpperCase() + profile.readingLevel.slice(1)) : 'Intermediate'}
            </Text>
          </View>
          <Feather name={showLevelPicker ? 'chevron-up' : 'chevron-right'} size={16} color={colors.mutedForeground} />
        </TouchableOpacity>

        {showLevelPicker && (
          <View style={styles.goalPicker}>
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <View style={styles.goalOptions}>
              {LEVEL_OPTIONS.map(lvl => (
                <TouchableOpacity
                  key={lvl}
                  onPress={() => {
                    updateProfile({ readingLevel: lvl });
                    setShowLevelPicker(false);
                  }}
                  style={[
                    styles.goalOption,
                    {
                      backgroundColor: profile.readingLevel === lvl ? `${colors.sage}30` : colors.muted,
                      borderColor: profile.readingLevel === lvl ? colors.sageDeep : 'transparent',
                    },
                  ]}
                >
                  <Text style={[styles.goalOptionText, { color: profile.readingLevel === lvl ? colors.sageDeep : colors.foreground, textTransform: 'capitalize' }]}>
                    {lvl}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}



        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Cultural World & Character Theme */}
        <TouchableOpacity
          testID="profile-cultural-theme-btn"
          style={styles.settingRow}
          onPress={() => setShowThemeModal(true)}
          activeOpacity={0.75}
        >
          <View style={[styles.settingIcon, { overflow: 'hidden', borderWidth: 1, borderColor: colors.border, backgroundColor: '#FFFDF8' }]}>
            <Image source={culturalTheme.heroArt} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>
              Cultural World & Hero
            </Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]} numberOfLines={1}>
              {culturalTheme.title} ({culturalTheme.nativeLabel}) · {culturalTheme.heroTitle}
            </Text>
          </View>
          <View style={{ backgroundColor: `${colors.primary}18`, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 10 }}>
            <Text style={{ color: colors.primary, fontSize: 11, fontFamily: 'Inter_700Bold' }}>
              All 10
            </Text>
          </View>
        </TouchableOpacity>
        <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
          <CulturalWorldStrip variant="compact" />
        </View>

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Appearance Theme Toggle */}
        <View style={styles.settingRow}>
          <View style={[styles.settingIcon, { backgroundColor: `${colors.slateDeep}15` }]}>
            <Feather name="sun" size={18} color={colors.slateDeep} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>Appearance</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              Choose app light or dark theme
            </Text>
          </View>
        </View>
        <View style={styles.themePillsRow}>
          {(['system', 'light', 'dark'] as ThemePreference[]).map((mode) => {
            const active = themePreference === mode;
            return (
              <TouchableOpacity
                key={mode}
                testID={`profile-theme-${mode}`}
                onPress={() => setThemePreference(mode)}
                style={[
                  styles.themePill,
                  {
                    backgroundColor: active ? colors.primary : colors.muted,
                    borderColor: active ? colors.primary : colors.border,
                  },
                ]}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.themePillText,
                    { color: active ? '#FFFDF8' : colors.foreground, textTransform: 'capitalize' },
                  ]}
                >
                  {mode}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* On-Device & Local AI First */}
        <TouchableOpacity
          testID="profile-local-ai-expand"
          style={styles.settingRow}
          onPress={() => setShowLocalAiPanel((v) => !v)}
          activeOpacity={0.7}
        >
          <View style={[styles.settingIcon, { backgroundColor: `${colors.sageDeep}18` }]}>
            <Feather name="cpu" size={18} color={colors.sageDeep} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>On-Device & Local AI</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]} numberOfLines={1}>
              {localAiConfig.enabled
                ? `Local first (${localAiConfig.provider}) · Zero credits`
                : 'Cloud Flash-Lite (tap to enable device AI)'}
            </Text>
          </View>
          <Feather name={showLocalAiPanel ? 'chevron-up' : 'chevron-right'} size={16} color={colors.mutedForeground} />
        </TouchableOpacity>

        {showLocalAiPanel && (
          <View style={styles.identityEditorWrap}>
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <View style={styles.identityEditorInner}>
              {/* Primary Local-First Toggle */}
              <View style={styles.localToggleRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.settingTitle, { color: colors.foreground }]}>Try Local AI First</Text>
                  <Text style={[styles.localSubText, { color: colors.mutedForeground }]}>
                    Run AI locally on newer PCs, iPhones & Androids before using cloud/paid AI
                  </Text>
                </View>
                <TouchableOpacity
                  testID="profile-local-ai-toggle"
                  onPress={async () => {
                    const next = await updateLocalAiSettings({ enabled: !localAiConfig.enabled });
                    showToast(
                      next.enabled
                        ? 'Local-first AI enabled (falls back to cloud if needed)'
                        : 'Switched to Cloud Flash-Lite AI',
                      'success',
                    );
                  }}
                  style={[
                    styles.localTogglePill,
                    {
                      backgroundColor: localAiConfig.enabled ? colors.sageDeep : colors.muted,
                      borderColor: localAiConfig.enabled ? colors.sageDeep : colors.border,
                    },
                  ]}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[
                      styles.localToggleText,
                      { color: localAiConfig.enabled ? '#FFFDF8' : colors.foreground },
                    ]}
                  >
                    {localAiConfig.enabled ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Live Device Capability Banner */}
              <View style={[styles.localCapsBox, { backgroundColor: colors.background, borderColor: colors.border }]}>
                <Text style={[styles.identityFieldLabel, { color: colors.sageDeep }]}>
                  DETECTED CAPABILITIES ({localAiCaps?.platform?.toUpperCase() || 'CHECKING'})
                </Text>
                <Text style={[styles.localCapsSummary, { color: colors.foreground }]}>
                  {localAiCaps?.summary || 'Scanning browser Gemini Nano, device bridge, and local servers...'}
                </Text>
                <Text style={[styles.localCapsMeta, { color: colors.mutedForeground }]}>
                  Device AI:{' '}
                  {localAiCaps?.nativeDeviceStatus === 'unavailable'
                    ? 'not built'
                    : localAiCaps?.nativeDeviceStatus ?? '...'}{' '}
                  · Browser AI: {localAiCaps?.browserNanoStatus ?? '...'} · Local Server:{' '}
                  {localAiCaps?.localServerReachable
                    ? `connected (${localAiCaps.localServerModels.slice(0, 2).join(', ') || 'ready'})`
                    : 'offline'}
                  {localAiCaps?.hardwareAccelerator ? ` · Hardware: ${localAiCaps.hardwareAccelerator}` : ''}
                </Text>
                {(localAiCaps?.nativeDeviceStatus === 'downloadable' ||
                  localAiCaps?.browserNanoStatus === 'downloadable') && (
                  <TouchableOpacity
                    testID="profile-local-ai-prepare"
                    onPress={handlePrepareLocalAi}
                    disabled={preparingLocalAi}
                    style={[
                      styles.localTestBtn,
                      {
                        marginTop: 8,
                        backgroundColor: `${colors.primary}18`,
                        borderColor: `${colors.primary}55`,
                      },
                    ]}
                    activeOpacity={0.85}
                  >
                    <Feather name="download" size={14} color={colors.primary} />
                    <Text style={[styles.localTestBtnText, { color: colors.primary }]}>
                      {preparingLocalAi ? 'Preparing Device AI...' : 'Download / Prepare Device AI'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Provider Mode Selector */}
              <Text style={[styles.identityFieldLabel, { color: colors.mutedForeground, marginTop: 4 }]}>
                PREFERRED LOCAL ENGINE
              </Text>
              <View style={styles.interestsWrap}>
                {LOCAL_PROVIDER_OPTIONS.map((opt) => {
                  const active = localAiConfig.provider === opt.id;
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      testID={`profile-local-provider-${opt.id}`}
                      onPress={() => updateLocalAiSettings({ provider: opt.id })}
                      style={[
                        styles.interestChip,
                        {
                          backgroundColor: active ? `${colors.primary}18` : colors.muted,
                          borderColor: active ? colors.primary : colors.border,
                        },
                      ]}
                      activeOpacity={0.85}
                    >
                      <Text
                        style={[
                          styles.interestChipText,
                          { color: active ? colors.primary : colors.foreground },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Quick Local Server Presets */}
              <Text style={[styles.identityFieldLabel, { color: colors.mutedForeground, marginTop: 4 }]}>
                LOCAL SERVER (OLLAMA / LM STUDIO / POCKETPAL)
              </Text>
              <View style={styles.interestsWrap}>
                <TouchableOpacity
                  onPress={() => setDraftEndpointUrl('http://localhost:11434/v1')}
                  style={[styles.interestChip, { backgroundColor: colors.muted, borderColor: colors.border }]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.interestChipText, { color: colors.foreground }]}>Ollama :11434</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setDraftEndpointUrl('http://localhost:1234/v1')}
                  style={[styles.interestChip, { backgroundColor: colors.muted, borderColor: colors.border }]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.interestChipText, { color: colors.foreground }]}>LM Studio :1234</Text>
                </TouchableOpacity>
              </View>

              <TextInput
                testID="profile-local-url-input"
                value={draftEndpointUrl}
                onChangeText={setDraftEndpointUrl}
                placeholder="http://localhost:11434/v1"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.nameInput,
                  { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                ]}
              />

              <View style={styles.nameRow}>
                <TextInput
                  testID="profile-local-model-input"
                  value={draftModelName}
                  onChangeText={setDraftModelName}
                  placeholder="Model name (optional, auto-detected)"
                  placeholderTextColor={colors.mutedForeground}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.nameInput,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                  ]}
                />
                <TouchableOpacity
                  testID="profile-local-save-btn"
                  onPress={handleSaveLocalEndpoint}
                  style={[styles.nameSaveBtn, { backgroundColor: colors.primary }]}
                  activeOpacity={0.85}
                >
                  <Text style={styles.nameSaveBtnText}>Save</Text>
                </TouchableOpacity>
              </View>

              {/* Cloud Fallback Toggle + Test Action */}
              <View style={[styles.localToggleRow, { marginTop: 4 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingTitle, { fontSize: 13.5, color: colors.foreground }]}>
                    Fallback to Cloud AI
                  </Text>
                  <Text style={[styles.localSubText, { color: colors.mutedForeground }]}>
                    Use lowest-cost Cloud Flash-Lite if local AI is unavailable
                  </Text>
                </View>
                <TouchableOpacity
                  testID="profile-local-fallback-toggle"
                  onPress={() => updateLocalAiSettings({ fallbackToCloud: !localAiConfig.fallbackToCloud })}
                  style={[
                    styles.localTogglePill,
                    {
                      backgroundColor: localAiConfig.fallbackToCloud ? colors.primary : colors.muted,
                      borderColor: localAiConfig.fallbackToCloud ? colors.primary : colors.border,
                    },
                  ]}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[
                      styles.localToggleText,
                      { color: localAiConfig.fallbackToCloud ? '#FFFDF8' : colors.foreground },
                    ]}
                  >
                    {localAiConfig.fallbackToCloud ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                testID="profile-local-ai-test"
                onPress={handleTestLocalAi}
                disabled={testingLocalAi}
                style={[styles.localTestBtn, { backgroundColor: `${colors.sageDeep}18`, borderColor: `${colors.sageDeep}55` }]}
                activeOpacity={0.85}
              >
                <Feather name="activity" size={15} color={colors.sageDeep} />
                <Text style={[styles.localTestBtnText, { color: colors.sageDeep }]}>
                  {testingLocalAi ? 'Testing Local AI...' : 'Test Local AI'}
                </Text>
              </TouchableOpacity>

              {localAiStatusMsg && (
                <Text style={[styles.localCapsMeta, { color: colors.foreground }]}>
                  {localAiStatusMsg}
                </Text>
              )}
            </View>
          </View>
        )}

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Export Notes & Flashcards */}
        <View style={styles.settingRow}>
          <View style={[styles.settingIcon, { backgroundColor: `${colors.terracotta}15` }]}>
            <Feather name="download" size={18} color={colors.terracotta} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>Export Notes & Flashcards</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              {hasFeature('notesExport')
                ? 'Download highlights, bookmarks & SM-2 cards'
                : 'Lire Pro feature'}
            </Text>
          </View>
        </View>
        <View style={styles.themePillsRow}>
          <TouchableOpacity
            testID="profile-export-md-btn"
            onPress={() => handleExport('markdown')}
            style={[styles.themePill, { backgroundColor: colors.muted, borderColor: colors.border }]}
            activeOpacity={0.85}
          >
            <Text style={[styles.themePillText, { color: colors.foreground }]}>Markdown (.md)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="profile-export-csv-btn"
            onPress={() => handleExport('csv')}
            style={[styles.themePill, { backgroundColor: colors.muted, borderColor: colors.border }]}
            activeOpacity={0.85}
          >
            <Text style={[styles.themePillText, { color: colors.foreground }]}>CSV (.csv)</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Badges earned */}
        <View style={styles.settingRow}>
          <View style={[styles.settingIcon, { backgroundColor: `${colors.honey}15` }]}>
            <Feather name="award" size={18} color={colors.honeyDeep} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>Badges Earned</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              {profile.badges.length} / 8
            </Text>
          </View>
        </View>

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Account / Auth Provider Status */}
        <View style={styles.settingRow}>
          <View
            style={[
              styles.settingIcon,
              {
                backgroundColor:
                  user?.provider === 'google'
                    ? '#4285F418'
                    : user?.provider === 'apple'
                    ? '#00000018'
                    : `${colors.sageDeep}15`,
              },
            ]}
          >
            <Feather
              name={
                user?.provider === 'google'
                  ? 'check-circle'
                  : user?.provider === 'apple'
                  ? 'command'
                  : isGuest
                  ? 'user'
                  : 'mail'
              }
              size={18}
              color={
                user?.provider === 'google'
                  ? '#4285F4'
                  : user?.provider === 'apple'
                  ? colors.foreground
                  : colors.sageDeep
              }
            />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }]}>
              {user?.provider === 'google'
                ? 'Google Account'
                : user?.provider === 'apple'
                ? 'Apple Account'
                : isGuest
                ? 'Guest Session'
                : 'Email Account'}
            </Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              {user?.email || (isGuest ? 'Offline local profile' : 'Connected')}
            </Text>
          </View>
        </View>

        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* Sign Out Button */}
        <TouchableOpacity
          testID="profile-signout-btn"
          style={styles.settingRow}
          onPress={async () => {
            const confirmed = await confirmAction({
              title: 'Sign Out',
              message: 'Are you sure you want to sign out of Lire?',
              confirmText: 'Sign Out',
              cancelText: 'Cancel',
              destructive: true,
            });
            if (confirmed) {
              await signOut();
            }
          }}
          activeOpacity={0.7}
        >
          <View style={[styles.settingIcon, { backgroundColor: `${colors.destructive}18` }]}>
            <Feather name="log-out" size={18} color={colors.destructive} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.destructive }]}>Sign Out</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              Switch account or return to login
            </Text>
          </View>
          <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
        </TouchableOpacity>
      </Animated.View>

      {/* Member since */}
      <Animated.View entering={FadeInUp.delay(400).springify()} layout={Layout.springify()} style={styles.footerSection}>
        <Text style={[styles.memberText, { color: colors.mutedForeground }]}>
          Member since{' '}
          {(() => {
            const d = new Date(profile.createdAt);
            return Number.isNaN(d.getTime())
              ? 'today'
              : d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
          })()}
        </Text>
      </Animated.View>

      <TokenPurchaseModal
        visible={showTokenModal}
        onClose={() => setShowTokenModal(false)}
      />

      <CulturalThemeModal
        visible={showThemeModal}
        onClose={() => setShowThemeModal(false)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  hero: { alignItems: 'center', paddingHorizontal: 20, paddingBottom: 24, gap: 10 },
  avatar: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  avatarInitials: { fontSize: 30, fontFamily: 'Newsreader_700Bold', color: '#FFFDF8' },
  profileName: { fontSize: 22, fontFamily: 'Newsreader_700Bold' },
  levelBadge: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1.5 },
  levelText: { fontSize: 11, fontFamily: 'Inter_700Bold', letterSpacing: 1 },
  section: { marginHorizontal: 20, marginBottom: 16 },
  feltCard: {
    borderRadius: 22,
    borderWidth: 2,
    padding: 18,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 3,
  },
  xpHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  xpLabel: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  xpValue: { fontSize: 14, fontFamily: 'Inter_700Bold' },
  xpTrack: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 4 },
  xpFill: { height: 6, borderRadius: 3 },
  xpSub: { fontSize: 12, fontFamily: 'Inter_400Regular', marginTop: 4 },
  statsGrid: { flexDirection: 'row', alignItems: 'center' },
  statItem: { flex: 1, alignItems: 'center', gap: 4 },
  statNum: { fontSize: 24, fontFamily: 'Newsreader_700Bold', lineHeight: 28 },
  statLabelMono: { fontSize: 9.5, fontFamily: 'Inter_700Bold', letterSpacing: 0.8 },
  vDivider: { width: 1, height: 36 },
  sectionHeader: { paddingHorizontal: 20, marginBottom: 10 },
  sectionTitle: { fontSize: 18, fontFamily: 'Newsreader_700Bold' },
  settingsCard: { overflow: 'hidden', padding: 0 },
  settingRow: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
  settingIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  settingLabel: { flex: 1 },
  settingTitle: { fontSize: 15, fontFamily: 'Inter_500Medium' },
  settingValue: { fontSize: 13, fontFamily: 'Inter_400Regular', marginTop: 1 },
  separator: { height: 1, marginHorizontal: 16 },
  goalPicker: {},
  goalOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 16 },
  goalOption: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  goalOptionText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  identityEditorWrap: {},
  identityEditorInner: { padding: 16, gap: 8 },
  identityFieldLabel: { fontSize: 10.5, fontFamily: 'Inter_700Bold', letterSpacing: 0.8 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
  },
  nameSaveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  nameSaveBtnText: { color: '#FFFDF8', fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  interestsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  interestChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  interestChipText: { fontSize: 12.5, fontFamily: 'Inter_600SemiBold' },
  planBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  planBadgeText: { fontSize: 10.5, fontFamily: 'Inter_700Bold', letterSpacing: 0.7 },
  billingCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 2,
  },
  billingCtaText: { fontSize: 13.5, fontFamily: 'Inter_700Bold' },
  themePillsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  themePill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  themePillText: { fontSize: 12.5, fontFamily: 'Inter_600SemiBold' },
  localToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  localSubText: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    lineHeight: 16,
  },
  localTogglePill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
    minWidth: 56,
    alignItems: 'center',
  },
  localToggleText: {
    fontSize: 12,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.6,
  },
  localCapsBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
    marginTop: 2,
  },
  localCapsSummary: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
    lineHeight: 17,
  },
  localCapsMeta: {
    fontSize: 11.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 16,
  },
  localTestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 2,
  },
  localTestBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_700Bold',
  },
  footerSection: { paddingHorizontal: 20, marginTop: 8, gap: 8 },
  memberText: { fontSize: 13, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  footerMantra: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
    letterSpacing: 1.1,
    opacity: 0.6,
  },
  familyKidRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 10,
  },
  familyKidAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  familyKidInitials: {
    color: '#FFFDF8',
    fontSize: 13,
    fontFamily: 'Newsreader_700Bold',
  },
  familyKidName: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  familyKidMeta: {
    fontSize: 11.5,
    fontFamily: 'Inter_400Regular',
  },
  familyRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  familyRowBtnText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  familyFooterBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  familyFooterBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_700Bold',
  },
});
