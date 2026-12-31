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
import { useLanguage } from '@/context/LanguageContext';
import { LanguagePickerModal } from '@/components/LanguageSelector';
import { LivePresenceDot } from '@/components/LiveReadingBadge';
import { TokenPurchaseModal } from '@/components/TokenPurchaseModal';
import { CulturalThemeModal } from '@/components/CulturalThemeModal';
import { CulturalWorldStrip } from '@/components/CulturalWorldStrip';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import { APP_ART } from '@/constants/appArt';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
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
  const { user, isGuest, signOut, continueAsGuest } = useAuth();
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
    switchToParentMode,
    switchToIndividualMode,
  } = useFamily();
  const [showTokenModal, setShowTokenModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showLanguageModal, setShowLanguageModal] = useState(false);
  const [showAddKidForm, setShowAddKidForm] = useState(false);
  const [newKidName, setNewKidName] = useState('');
  const [isAddingKid, setIsAddingKid] = useState(false);
  const [showParentSetup, setShowParentSetup] = useState(false);
  const [setupParentName, setSetupParentName] = useState(profile?.name || '');
  const [setupKidName, setSetupKidName] = useState('');
  const [isSettingUpParent, setIsSettingUpParent] = useState(false);
  const { themePreference, setThemePreference, culturalTheme, isDark } = useThemeMode();
  const { language, languageMeta, isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const roleCardShape = {
    borderRadius: colors.radius,
    borderWidth: colors.roleStyle.borderWidth,
  };
  const roleMedallionArt =
    effectiveRole === 'parent'
      ? APP_ART.parentHub
      : effectiveRole === 'kid'
        ? APP_ART.kidExplorer
        : APP_ART.individualFocus;
  const roleLevelTitle =
    effectiveRole === 'parent'
      ? t('profile.roleGuardian')
      : effectiveRole === 'kid'
        ? t('profile.roleExplorer')
        : t('profile.roleAtelier');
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
      if (!user) {
        await continueAsGuest({ distinctRole: 'parent' });
      }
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
  const profileName = (
    effectiveRole === 'kid' && activeKidProfile?.name
      ? activeKidProfile.name
      : profile?.name || 'Reader'
  ).trim();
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
          paddingBottom: Math.max(botPad, tabBar.clearance) + 24,
          width: '100%',
          maxWidth: maxContentWidth,
          alignSelf: 'center',
        }}
        showsVerticalScrollIndicator={false}
      >
      <View style={styles.roleBarWrap}>
        <EditorialRoleBar
          sectionLabel={
            effectiveRole === 'parent'
              ? t('profile.guardianFolio')
              : effectiveRole === 'kid'
                ? t('profile.explorerBadge')
                : t('profile.readerFolio')
          }
          onOpenThemeModal={() => setShowThemeModal(true)}
          themePickerTestID="profile-header-theme-btn"
        />
      </View>

      {/* Profile hero */}
      <Animated.View entering={ZoomIn.springify()} layout={Layout.springify()} style={styles.hero}>
        <View style={styles.avatarWrap}>
          <View style={[styles.avatar, { backgroundColor: colors.roleStyle.roleAccent }]}>
            <Text style={styles.avatarInitials}>{initials}</Text>
          </View>
          <View
            style={[
              styles.avatarMedallion,
              { borderColor: colors.border },
            ]}
          >
            <Image
              source={roleMedallionArt}
              style={{ width: '100%', height: '100%' }}
              resizeMode="cover"
            />
          </View>
        </View>
        <Text style={[styles.profileName, { color: colors.foreground }]}>{profileName}</Text>
        <View style={[styles.levelBadge, { backgroundColor: `${colors.honeyDeep}18`, borderColor: `${colors.honeyDeep}66` }]}>
          <Text style={[styles.levelText, { color: colors.honeyDeep }]}>
            LV {profile?.level ?? 1} · {roleLevelTitle}
          </Text>
        </View>
        <Text style={[styles.themeCaption, { color: colors.mutedForeground }]}>
          {culturalTheme.title} · {culturalTheme.nativeLabel}
        </Text>
      </Animated.View>

      {/* XP bar — felt card style */}
      <Animated.View
        entering={FadeInDown.delay(100).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
          { backgroundColor: colors.card, borderColor: `${colors.slateDeep}55`, shadowColor: colors.shadow },
        ]}
      >
        <View style={styles.xpHeader}>
          <Text style={[styles.xpLabel, { color: colors.foreground }]}>{t('profile.xpProgress')}</Text>
          <Text style={[styles.xpValue, { color: colors.slateDeep }]}>
            {xpProgress.current} / {xpProgress.required}
          </Text>
        </View>
        <View style={[styles.xpTrack, { backgroundColor: colors.muted }]}>
          <View style={[styles.xpFill, { width: `${levelProgress * 100}%` as any, backgroundColor: colors.slateDeep }]} />
        </View>
        <Text style={[styles.xpSub, { color: colors.mutedForeground }]}>
          {t('profile.xpUntilLevel', {
            xp: xpProgress.required - xpProgress.current,
            level: (profile?.level ?? 1) + 1,
          })}
        </Text>
      </Animated.View>

      {/* Stats summary — felt card */}
      <Animated.View
        entering={FadeInDown.delay(200).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
          styles.statsGrid,
          { backgroundColor: colors.card, borderColor: `${colors.terracotta}55`, shadowColor: colors.shadow },
        ]}
      >
        <View style={styles.statItem}>
          <Text style={[styles.statNum, { color: colors.terracotta }]}>{profile?.totalMinutesRead ?? 0}</Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>{t('profile.minReadUpper')}</Text>
        </View>
        <View style={[styles.vDivider, { backgroundColor: colors.border }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statNum, { color: colors.terracotta }]}>{profile?.streakCurrent ?? 0}</Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>{t('profile.streakUpper')}</Text>
        </View>
        <View style={[styles.vDivider, { backgroundColor: colors.border }]} />
        <View style={styles.statItem}>
          <Text style={[styles.statNum, { color: colors.sageDeep }]}>{profile?.totalBooksFinished ?? 0}</Text>
          <Text style={[styles.statLabelMono, { color: colors.mutedForeground }]}>{t('profile.finishedUpper')}</Text>
        </View>

      </Animated.View>

      {/* Subscription & Usage — felt card (hidden for kids) */}
      {effectiveRole !== 'kid' && (
      <Animated.View
        testID="profile-billing-card"
        entering={FadeInDown.delay(240).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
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
                  ? t('profile.cancelingUpper')
                  : t('profile.activeUpper')
                : t('profile.freeTierUpper')}
            </Text>
          </View>
        </View>

        <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }, dirStyle]}>
          {isPro
            ? t('profile.proSummary')
            : t('profile.freeUsageToday', {
                quizzes: quizQuota.used,
                quizLimit: quizQuota.limit ?? '∞',
                coach: coachQuota.used,
                coachLimit: coachQuota.limit ?? '∞',
                extracts: extractQuota.used,
                extractLimit: extractQuota.limit ?? '∞',
              })}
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
            {isPro ? t('profile.manageSubscription') : t('profile.upgradeToPro')}
          </Text>
          <Feather
            name="arrow-right"
            size={15}
            color={isPro ? colors.foreground : '#1F1C18'}
          />
        </TouchableOpacity>
      </Animated.View>
      )}

      {/* Family Hub — role-aware */}
      <Animated.View
        testID="profile-family-hub-card"
        entering={FadeInDown.delay(270).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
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
            <Text style={[styles.xpLabel, { color: colors.foreground }]}>{t('profile.familyHub')}</Text>
          </View>
          {effectiveRole === 'parent' && (
            <View style={[styles.planBadge, { backgroundColor: `${colors.sage}28` }]}>
              <Text style={[styles.planBadgeText, { color: colors.sageDeep }]}>
                {t('profile.tokensUpper', { tokens: family?.tokenBalance ?? 0 })}
              </Text>
            </View>
          )}
          {effectiveRole === 'kid' && (
            <View style={[styles.planBadge, { backgroundColor: `${colors.honey}33` }]}>
              <Text style={[styles.planBadgeText, { color: colors.honeyDeep }]}>
                {t('profile.kidModeUpper')}
              </Text>
            </View>
          )}
        </View>

        {effectiveRole === 'parent' && (
          <View style={{ gap: 10 }}>
            {kids.length === 0 ? (
              <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }]}>
                {t('profile.noChildrenYet')}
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
                        {t('profile.tokensAndStars', { tokens: kid.tokenBalance, stars: kid.rewardStars })}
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
                        {t('home.inviteBtn')}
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
                        {t('home.previewBtn')}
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
                  placeholder={t('profile.childNamePlaceholder')}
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
                  <Text style={styles.nameSaveBtnText}>{isAddingKid ? '...' : t('common.add')}</Text>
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
                  {showAddKidForm ? t('common.cancel') : t('profile.addKid')}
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
                  {t('profile.buyTokens')}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              testID="profile-switch-individual-mode-btn"
              onPress={async () => {
                await switchToIndividualMode();
                showToast('Switched to Individual Reading Atelier', 'success');
                router.replace('/(tabs)');
              }}
              style={[styles.billingCtaBtn, { backgroundColor: colors.muted }]}
              activeOpacity={0.85}
            >
              <Text style={[styles.billingCtaText, { color: colors.foreground }]}>
                Switch to Individual Reading Atelier
              </Text>
              <Feather name="arrow-right" size={15} color={colors.foreground} />
            </TouchableOpacity>
          </View>
        )}

        {effectiveRole === 'kid' && (
          <View style={{ gap: 10 }}>
            <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }, dirStyle]}>
              {activeKidProfile
                ? t('profile.connectedToAs', {
                    family: family?.parentName || profile?.parentName || t('tabs.family'),
                    kid: activeKidProfile.name,
                  })
                : t('profile.connectedToFamily', {
                    family: family?.parentName || profile?.parentName || t('tabs.family'),
                  })}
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
                  {t('home.switchBackParent')}
                </Text>
                <Feather name="arrow-right" size={15} color="#1F1C18" />
              </TouchableOpacity>
            )}
          </View>
        )}

        {effectiveRole === 'individual' && (
          <View style={{ gap: 10 }}>
            {family && user?.uid && user.uid !== 'guest_user' ? (
              <>
                <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }, dirStyle]}>
                  Your Parent Family Salon is ready whenever you want to check on your readers.
                </Text>
                <TouchableOpacity
                  testID="profile-switch-parent-mode-btn"
                  onPress={async () => {
                    await switchToParentMode();
                    showToast('Returned to Parent Family Salon', 'success');
                    router.replace('/(tabs)');
                  }}
                  style={[styles.billingCtaBtn, { backgroundColor: colors.honey }]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.billingCtaText, { color: '#1F1C18' }]}>
                    Return to Parent Family Salon
                  </Text>
                  <Feather name="arrow-right" size={15} color="#1F1C18" />
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={[styles.xpSub, { color: colors.mutedForeground, marginTop: 0 }, dirStyle]}>
                  {t('profile.haveKidsPrompt')}
                </Text>
                {showParentSetup ? (
                  <View style={{ gap: 8 }}>
                    <TextInput
                      value={setupParentName}
                      onChangeText={setSetupParentName}
                      placeholder={t('profile.parentNameSetupPlaceholder')}
                      placeholderTextColor={colors.mutedForeground}
                      style={[
                        styles.nameInput,
                        { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                      ]}
                    />
                    <TextInput
                      value={setupKidName}
                      onChangeText={setSetupKidName}
                      placeholder={t('profile.firstChildPlaceholder')}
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
                        <Text style={[styles.familyFooterBtnText, { color: colors.foreground }]}>{t('common.cancel')}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={handleSwitchToParent}
                        disabled={isSettingUpParent}
                        style={[styles.familyFooterBtn, { backgroundColor: colors.honey, borderColor: colors.honeyDeep }]}
                      >
                        <Text style={[styles.familyFooterBtnText, { color: '#1F1C18' }]}>
                          {isSettingUpParent ? t('profile.switching') : t('profile.startParentMode')}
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
                      {t('profile.switchToParentMode')}
                    </Text>
                    <Feather name="arrow-right" size={15} color={colors.foreground} />
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        )}
      </Animated.View>

      {/* Settings */}
      <Animated.View entering={FadeInUp.delay(300).springify()} layout={Layout.springify()} style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }, dirStyle]}>{t('profile.settingsTitle')}</Text>
      </Animated.View>

      <Animated.View
        entering={FadeInUp.delay(350).springify()}
        layout={Layout.springify()}
        style={[
          styles.section,
          styles.feltCard,
          roleCardShape,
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.nameAndInterests')}</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }, dirStyle]} numberOfLines={1}>
              {userInterests.length > 0
                ? userInterests.map((i) => t(`onboarding.interest.${i}` as any)).join(', ')
                : t('profile.pickTopicsSub')}
            </Text>
          </View>
          <Feather name={showIdentityEditor ? 'chevron-up' : 'chevron-right'} size={16} color={colors.mutedForeground} />
        </TouchableOpacity>

        {showIdentityEditor && (
          <View style={styles.identityEditorWrap}>
            <View style={[styles.separator, { backgroundColor: colors.border }]} />
            <View style={styles.identityEditorInner}>
              <Text style={[styles.identityFieldLabel, { color: colors.mutedForeground }]}>{t('profile.displayNameUpper')}</Text>
              <View style={styles.nameRow}>
                <TextInput
                  testID="profile-name-input"
                  value={draftName}
                  onChangeText={setDraftName}
                  placeholder={t('onboarding.yourNamePlaceholder')}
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
                  <Text style={styles.nameSaveBtnText}>{t('common.save')}</Text>
                </TouchableOpacity>
              </View>

              <Text style={[styles.identityFieldLabel, { color: colors.mutedForeground, marginTop: 8 }]}>
                {t('profile.readingInterestsUpper')}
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
                        {t(`onboarding.interest.${interest}` as any)}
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.dailyGoal')}</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }, dirStyle]}>
              {t('profile.minutesPerDay', { minutes: profile?.dailyGoalMinutes ?? 20 })}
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.readingLevel')}</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }, dirStyle]}>
              {profile.readingLevel === 'beginner'
                ? t('onboarding.levelBeginner')
                : profile.readingLevel === 'advanced'
                  ? t('onboarding.levelAdvanced')
                  : t('onboarding.levelIntermediate')}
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
                  <Text style={[styles.goalOptionText, { color: profile.readingLevel === lvl ? colors.sageDeep : colors.foreground }]}>
                    {lvl === 'beginner'
                      ? t('onboarding.levelBeginner')
                      : lvl === 'advanced'
                        ? t('onboarding.levelAdvanced')
                        : t('onboarding.levelIntermediate')}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}



        <View style={[styles.separator, { backgroundColor: colors.border }]} />

        {/* App Language */}
        <TouchableOpacity
          testID="profile-language-btn"
          style={styles.settingRow}
          onPress={() => setShowLanguageModal(true)}
          activeOpacity={0.75}
        >
          <View style={[styles.settingIcon, { backgroundColor: `${colors.primary}15` }]}>
            <Feather name="globe" size={18} color={colors.primary} />
          </View>
          <View style={styles.settingLabel}>
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>
              {t('lang.appLanguage')}
            </Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }, dirStyle]} numberOfLines={1}>
              {languageMeta.nativeLabel}
              {language !== 'en' ? ` (${languageMeta.englishName})` : ''} · {t('profile.appLanguageDesc')}
            </Text>
          </View>
          <View style={{ backgroundColor: `${colors.primary}18`, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 10 }}>
            <Text style={{ color: colors.primary, fontSize: 11, fontFamily: 'Inter_700Bold' }}>
              {t('common.change')}
            </Text>
          </View>
        </TouchableOpacity>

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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>
              {t('profile.culturalWorldHero')}
            </Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]} numberOfLines={1}>
              {culturalTheme.title} ({culturalTheme.nativeLabel}) · {culturalTheme.heroTitle}
            </Text>
          </View>
          <View style={{ backgroundColor: `${colors.primary}18`, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 10 }}>
            <Text style={{ color: colors.primary, fontSize: 11, fontFamily: 'Inter_700Bold' }}>
              {t('common.all10')}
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.appearance')}</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }, dirStyle]}>
              {t('profile.appearanceSub')}
            </Text>
          </View>
        </View>
        <View style={styles.themePillsRow}>
          {(['system', 'light', 'dark'] as ThemePreference[]).map((mode) => {
            const active = themePreference === mode;
            const modeLabel =
              mode === 'system'
                ? t('profile.modeSystem')
                : mode === 'light'
                  ? t('profile.modeLight')
                  : t('profile.modeDark');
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
                    { color: active ? '#FFFDF8' : colors.foreground },
                  ]}
                >
                  {modeLabel}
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.localAiTitle')}</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]} numberOfLines={1}>
              {localAiConfig.enabled
                ? t('profile.localAiEnabledSub', { provider: localAiConfig.provider })
                : t('profile.localAiDisabledSub')}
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
                  <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.tryLocalAiFirst')}</Text>
                  <Text style={[styles.localSubText, { color: colors.mutedForeground }, dirStyle]}>
                    {t('profile.tryLocalAiSub')}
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
                    {localAiConfig.enabled ? t('common.on') : t('common.off')}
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
                      {preparingLocalAi ? t('profile.preparingDeviceAi') : t('profile.prepareDeviceAi')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Provider Mode Selector */}
              <Text style={[styles.identityFieldLabel, { color: colors.mutedForeground, marginTop: 4 }]}>
                {t('profile.preferredLocalEngine')}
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
                {t('profile.localServerHeader')}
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
                  placeholder={t('profile.modelNamePlaceholder')}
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
                  <Text style={styles.nameSaveBtnText}>{t('common.save')}</Text>
                </TouchableOpacity>
              </View>

              {/* Cloud Fallback Toggle + Test Action */}
              <View style={[styles.localToggleRow, { marginTop: 4 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingTitle, { fontSize: 13.5, color: colors.foreground }, dirStyle]}>
                    {t('profile.fallbackCloud')}
                  </Text>
                  <Text style={[styles.localSubText, { color: colors.mutedForeground }, dirStyle]}>
                    {t('profile.fallbackCloudSub')}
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
                    {localAiConfig.fallbackToCloud ? t('common.on') : t('common.off')}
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
                  {testingLocalAi ? t('profile.testingLocalAi') : t('profile.testLocalAi')}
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.exportNotesTitle')}</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }, dirStyle]}>
              {hasFeature('notesExport')
                ? t('profile.exportReadySub')
                : t('profile.exportProSub')}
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>{t('profile.badgesEarned')}</Text>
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
            <Text style={[styles.settingTitle, { color: colors.foreground }, dirStyle]}>
              {user?.provider === 'google'
                ? t('profile.googleAccount')
                : user?.provider === 'apple'
                ? t('profile.appleAccount')
                : isGuest
                ? t('profile.guestSession')
                : t('profile.emailAccount')}
            </Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }]}>
              {user?.email || (isGuest ? t('profile.offlineLocalProfile') : t('profile.connected'))}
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
              title: t('profile.signOut'),
              message: t('profile.signOutConfirmMsg'),
              confirmText: t('profile.signOut'),
              cancelText: t('common.cancel'),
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
            <Text style={[styles.settingTitle, { color: colors.destructive }, dirStyle]}>{t('profile.signOut')}</Text>
            <Text style={[styles.settingValue, { color: colors.mutedForeground }, dirStyle]}>
              {t('profile.signOutSub')}
            </Text>
          </View>
          <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
        </TouchableOpacity>
      </Animated.View>

      {/* Member since */}
      <Animated.View entering={FadeInUp.delay(400).springify()} layout={Layout.springify()} style={styles.footerSection}>
        <Text style={[styles.memberText, { color: colors.mutedForeground }, dirStyle]}>
          {t('profile.memberSince', {
            date: (() => {
              const d = new Date(profile.createdAt);
              return Number.isNaN(d.getTime())
                ? t('profile.today')
                : d.toLocaleDateString(languageMeta.locale, { month: 'long', year: 'numeric' });
            })(),
          })}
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

      <LanguagePickerModal
        visible={showLanguageModal}
        onClose={() => setShowLanguageModal(false)}
        syncTheme={true}
        onSelectLanguage={(code) => {
          updateProfile({ preferredLanguage: code });
        }}
      />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  roleBarWrap: { paddingHorizontal: 20, marginBottom: 12 },
  hero: { alignItems: 'center', paddingHorizontal: 20, paddingBottom: 24, gap: 10 },
  avatarWrap: { position: 'relative' },
  avatar: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  avatarMedallion: {
    position: 'absolute',
    right: -4,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFDF8',
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  avatarInitials: { fontSize: 30, fontFamily: 'Newsreader_700Bold', color: '#FFFDF8' },
  profileName: { fontSize: 22, fontFamily: 'Newsreader_700Bold' },
  levelBadge: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, borderWidth: 1.5 },
  levelText: { fontSize: 11, fontFamily: 'Inter_700Bold', letterSpacing: 1 },
  themeCaption: { fontSize: 12, fontFamily: 'Inter_500Medium' },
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
