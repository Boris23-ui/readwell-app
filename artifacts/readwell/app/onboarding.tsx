import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Image,
  ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useThemeMode } from '@/context/ThemeContext';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';
import {
  PENDING_KID_INVITE_KEY,
  PENDING_ROLE_SELECTION_KEY,
  clearPendingParentSetup,
  generateLocalInviteCode,
  loadPendingParentSetup,
  useFamily,
} from '@/context/FamilyContext';
import { APP_ART } from '@/constants/appArt';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { PreferredLanguageField } from '@/components/LanguageSelector';
import { UserProfile } from '@/types';

const KID_BADGE_COLORS = [
  '#CF6D4D',
  '#6A9862',
  '#52789F',
  '#B98F2F',
  '#8B5CF6',
  '#DB2777',
];

const READING_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
const GOAL_OPTIONS = [10, 15, 20, 30, 45, 60];
const INTERESTS = ['Fiction', 'Non-fiction', 'Science', 'History', 'Biography', 'Self-help', 'Fantasy', 'Mystery'];

export default function Onboarding() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { saveProfile, profile, isLoading: appLoading } = useApp();
  const { isDark, culturalTheme } = useThemeMode();
  const { user, loading: authLoading } = useAuth();
  const { language, isRTL, t } = useLanguage();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const {
    family,
    kids: familyKids,
    effectiveRole,
    activeKidProfile,
    setupParentFamily,
    shareInvite,
  } = useFamily();

  const [flowMode, setFlowMode] = useState<'individual' | 'parent' | 'kid'>(() => {
    if (profile.accountRole === 'parent') return 'parent';
    if (profile.accountRole === 'kid') return 'kid';
    return 'individual';
  });
  const [step, setStep] = useState(0);
  const [name, setName] = useState(profile.name || user?.displayName || '');
  const [isNameFocused, setIsNameFocused] = useState(false);
  const [ageGroup, setAgeGroup] = useState<'teen' | 'adult'>(profile.ageGroup || 'adult');
  const [readingLevel, setReadingLevel] = useState<'beginner' | 'intermediate' | 'advanced'>(
    profile.readingLevel || 'intermediate',
  );
  const [dailyGoal, setDailyGoal] = useState(profile.dailyGoalMinutes || 15);
  const [interests, setInterests] = useState<string[]>(profile.interests || []);

  // Parent onboarding state
  const [parentInviteCode, setParentInviteCode] = useState<string>(
    family?.inviteCode || generateLocalInviteCode(6),
  );
  const [parentKids, setParentKids] = useState<Array<{ name: string; ageBand?: string; readingLevel?: string }>>(() =>
    familyKids.length > 0
      ? familyKids.map((k) => ({ name: k.name, ageBand: k.ageBand, readingLevel: k.readingLevel }))
      : [{ name: 'Kid 1', ageBand: '8-12', readingLevel: 'beginner' }],
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [inviteShared, setInviteShared] = useState(false);

  useEffect(() => {
    if (!authLoading && !appLoading && profile.onboardingComplete) {
      router.replace('/(tabs)');
    }
  }, [authLoading, appLoading, profile.onboardingComplete]);

  useEffect(() => {
    setStep(0);
  }, [flowMode]);

  useEffect(() => {
    if (flowMode === 'kid' && activeKidProfile?.name && (!name || name === 'Reader')) {
      setName(activeKidProfile.name);
    }
  }, [flowMode, activeKidProfile?.name, name]);

  useEffect(() => {
    let mounted = true;
    const detectRoleFlow = async () => {
      const pendingRole = (await AsyncStorage.getItem(PENDING_ROLE_SELECTION_KEY))?.trim();
      if (pendingRole === 'individual' || profile.accountRole === 'individual') {
        if (mounted) setFlowMode('individual');
        return;
      }

      const pendingKidCode = await AsyncStorage.getItem(PENDING_KID_INVITE_KEY);
      if (
        pendingRole === 'kid' ||
        profile.accountRole === 'kid' ||
        effectiveRole === 'kid' ||
        (pendingKidCode && pendingKidCode.trim())
      ) {
        if (mounted) {
          setFlowMode('kid');
        }
        return;
      }

      const pendingParent = await loadPendingParentSetup();
      if (
        pendingRole === 'parent' ||
        profile.accountRole === 'parent' ||
        pendingParent ||
        (family && effectiveRole === 'parent')
      ) {
        if (mounted) {
          setFlowMode('parent');
          if (pendingParent?.inviteCode) {
            setParentInviteCode(pendingParent.inviteCode);
          } else if (family?.inviteCode) {
            setParentInviteCode(family.inviteCode);
          }
          if (pendingParent?.parentName && !name) {
            setName(pendingParent.parentName);
          }
          if (pendingParent && pendingParent.kids.length > 0) {
            setParentKids(pendingParent.kids);
          } else if (familyKids.length > 0) {
            setParentKids(
              familyKids.map((k) => ({
                name: k.name,
                ageBand: k.ageBand,
                readingLevel: k.readingLevel,
              })),
            );
          }
        }
      }
    };
    detectRoleFlow();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.accountRole, effectiveRole, family?.id]);

  const totalSteps = flowMode === 'parent' ? 2 : flowMode === 'kid' ? 1 : 4;

  const toggleInterest = (interest: string) => {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest],
    );
  };

  const updateParentKidName = (idx: number, value: string) => {
    setParentKids((prev) => prev.map((k, i) => (i === idx ? { ...k, name: value } : k)));
  };

  const addParentKidRow = () => {
    if (parentKids.length >= 6) return;
    setParentKids((prev) => [
      ...prev,
      { name: '', ageBand: '8-12', readingLevel: 'beginner' },
    ]);
  };

  const removeParentKidRow = (idx: number) => {
    if (parentKids.length <= 1) return;
    setParentKids((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleShareParentInvite = async () => {
    const res = await shareInvite(undefined, {
      inviteCode: parentInviteCode,
      parentName: name.trim() || undefined,
      kidNames: parentKids.map((k) => k.name),
    });
    if (res.shared) {
      setInviteShared(true);
      setTimeout(() => setInviteShared(false), 3000);
    }
  };

  const handleNext = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (step < totalSteps - 1) {
      setStep((s) => s + 1);
    } else {
      handleFinish();
    }
  };

  const handleFinish = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      if (flowMode === 'parent') {
        const parentName = name.trim() || 'Parent';
        const cleanedKids = parentKids
          .map((k, idx) => ({
            name: k.name.trim() || `Kid ${idx + 1}`,
            ageBand: k.ageBand || '8-12',
            readingLevel: k.readingLevel || 'beginner',
          }));
        let familyId = family?.id;
        try {
          const snapshot = await setupParentFamily({
            parentName,
            inviteCode: parentInviteCode,
            kids: cleanedKids,
          });
          familyId = snapshot.family?.id || familyId;
        } catch (err) {
          console.warn('setupParentFamily during onboarding failed:', err);
        }
        await clearPendingParentSetup();
        await AsyncStorage.multiRemove([PENDING_ROLE_SELECTION_KEY, PENDING_KID_INVITE_KEY]);
        const newProfile: UserProfile = {
          ...profile,
          name: parentName,
          parentName,
          accountRole: 'parent',
          ...(familyId ? { familyId } : {}),
          ageGroup: 'adult',
          readingLevel,
          interests,
          dailyGoalMinutes: dailyGoal,
          preferredLanguage: language,
          onboardingComplete: true,
          createdAt: profile.createdAt || new Date().toISOString(),
        };
        await saveProfile(newProfile);
        router.replace('/(tabs)');
        return;
      }

      if (flowMode === 'kid') {
        await clearPendingParentSetup();
        await AsyncStorage.multiRemove([PENDING_ROLE_SELECTION_KEY, PENDING_KID_INVITE_KEY]);
        const resolvedFamilyId = profile.familyId || family?.id;
        const resolvedKidId = profile.kidId || activeKidProfile?.id;
        const resolvedParentName = profile.parentName || family?.parentName;
        const newProfile: UserProfile = {
          ...profile,
          name: name.trim() || activeKidProfile?.name || 'Reader',
          accountRole: 'kid',
          ...(resolvedFamilyId ? { familyId: resolvedFamilyId } : {}),
          ...(resolvedKidId ? { kidId: resolvedKidId } : {}),
          ...(resolvedParentName ? { parentName: resolvedParentName } : {}),
          ageGroup: 'teen',
          readingLevel,
          dailyGoalMinutes: 15,
          preferredLanguage: language,
          onboardingComplete: true,
          createdAt: profile.createdAt || new Date().toISOString(),
        };
        await saveProfile(newProfile);
        router.replace('/(tabs)');
        return;
      }

      await clearPendingParentSetup();
      await AsyncStorage.multiRemove([PENDING_ROLE_SELECTION_KEY, PENDING_KID_INVITE_KEY]);
      const newProfile: UserProfile = {
        ...profile,
        name: name.trim() || 'Reader',
        accountRole: 'individual',
        familyId: undefined,
        kidId: undefined,
        parentName: undefined,
        ageGroup,
        readingLevel,
        interests,
        dailyGoalMinutes: dailyGoal,
        preferredLanguage: language,
        onboardingComplete: true,
        createdAt: profile.createdAt || new Date().toISOString(),
      };
      await saveProfile(newProfile);
      router.replace('/(tabs)');
    } finally {
      setIsSubmitting(false);
    }
  };

  const canProceed = step === 0 ? name.trim().length > 0 : true;
  const ctaLabel =
    flowMode === 'parent'
      ? step === totalSteps - 1
        ? t('onboarding.enterParentHub')
        : t('common.continue')
      : flowMode === 'kid'
      ? t('onboarding.startReading')
      : step === totalSteps - 1
      ? t('onboarding.startReading')
      : t('common.continue');

  const getLevelLabel = (lvl: (typeof READING_LEVELS)[number]) =>
    lvl === 'beginner'
      ? t('onboarding.levelBeginner')
      : lvl === 'intermediate'
      ? t('onboarding.levelIntermediate')
      : t('onboarding.levelAdvanced');

  const getLevelDesc = (lvl: (typeof READING_LEVELS)[number]) =>
    lvl === 'beginner'
      ? t('onboarding.levelBeginnerDesc')
      : lvl === 'intermediate'
      ? t('onboarding.levelIntermediateDesc')
      : t('onboarding.levelAdvancedDesc');

  const getInterestLabel = (interest: string) =>
    t(`onboarding.interest.${interest}` as any);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <AmbientArtBackdrop
        source={resolveRoleBackdropArt(flowMode, culturalTheme)}
        opacity={resolveRoleBackdropOpacity(flowMode, isDark, 'hero')}
        height={480}
      />
      <View
        style={[
          styles.container,
          {
            backgroundColor: 'transparent',
            paddingTop: Platform.OS === 'web' ? 40 : insets.top + 20,
            paddingBottom: Platform.OS === 'web' ? 32 : insets.bottom + 20,
          },
        ]}
      >
        <View style={{ width: '100%', maxWidth: 520, alignSelf: 'center', marginBottom: 14 }}>
          <EditorialRoleBar
            roleOverride={flowMode}
            sectionLabel={t('onboarding.welcomeUpper')}
            themePickerTestID="onboarding-theme-picker-btn"
          />
        </View>

        {/* Progress dots */}
        <View style={styles.dots}>
          {Array.from({ length: totalSteps }).map((_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                {
                  backgroundColor: i <= step ? colors.primary : colors.border,
                  width: i === step ? 24 : 8,
                },
              ]}
            />
          ))}
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {flowMode === 'parent' && step === 0 && (
            <View style={styles.stepContent}>
              <View
                style={[
                  styles.logoCircle,
                  { backgroundColor: '#FFFDF8', borderColor: `${colors.primary}55`, overflow: 'hidden' },
                ]}
              >
                <Image source={APP_ART.parentHub} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </View>
              <Text style={[styles.heroTitle, { color: colors.foreground }, dirStyle]}>
                {t('onboarding.welcomeParentPrefix')}
                <Text style={{ color: colors.primary }}>{t('onboarding.parentWord')}</Text>
              </Text>
              <Text style={[styles.heroSubtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('onboarding.parentHeroSub')}
              </Text>
              <View style={styles.nameSection}>
                <Text style={[styles.label, { color: colors.foreground }, dirStyle]}>
                  {t('onboarding.yourParentName')}
                </Text>
                <TextInput
                  testID="onboarding-parent-name-input"
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.card,
                      borderColor: isNameFocused ? colors.primary : colors.border,
                      color: colors.foreground,
                    },
                    Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                  ]}
                  placeholder={t('onboarding.parentNamePlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={name}
                  onChangeText={setName}
                  onFocus={() => setIsNameFocused(true)}
                  onBlur={() => setIsNameFocused(false)}
                  autoFocus
                  returnKeyType="next"
                  onSubmitEditing={canProceed ? handleNext : undefined}
                />
                <PreferredLanguageField
                  testID="onboarding-preferred-language-btn"
                  syncTheme
                />
              </View>
            </View>
          )}

          {flowMode === 'parent' && step === 1 && (
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.foreground }, dirStyle]}>
                {t('onboarding.confirmKidsTitle')}
              </Text>
              <Text style={[styles.stepSubtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('onboarding.confirmKidsSub', { code: parentInviteCode })}
              </Text>

              <View style={styles.optionsCol}>
                {parentKids.map((kid, idx) => {
                  const badgeColor = KID_BADGE_COLORS[idx % KID_BADGE_COLORS.length];
                  const initial = (kid.name.trim()[0] || String(idx + 1)).toUpperCase();
                  return (
                    <View
                      key={idx}
                      style={[
                        styles.kidConfirmRow,
                        { backgroundColor: colors.card, borderColor: colors.border },
                      ]}
                    >
                      <View style={[styles.kidBadge, { backgroundColor: badgeColor }]}>
                        <Text style={styles.kidBadgeText}>{initial}</Text>
                      </View>
                      <TextInput
                        style={[
                          styles.kidConfirmInput,
                          { color: colors.foreground },
                          Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                        ]}
                        placeholder={t('auth.kidNamePlaceholder', { num: idx + 1 })}
                        placeholderTextColor={colors.mutedForeground}
                        value={kid.name}
                        onChangeText={(tVal) => updateParentKidName(idx, tVal)}
                      />
                      {parentKids.length > 1 && (
                        <TouchableOpacity onPress={() => removeParentKidRow(idx)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Feather name="x" size={16} color={colors.mutedForeground} />
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
                {parentKids.length < 6 && (
                  <TouchableOpacity
                    onPress={addParentKidRow}
                    style={[styles.addKidRowBtn, { borderColor: colors.border }]}
                  >
                    <Feather name="plus" size={15} color={colors.primary} />
                    <Text style={[styles.addKidRowText, { color: colors.primary }, dirStyle]}>
                      {t('onboarding.addAnotherKid')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              <TouchableOpacity
                testID="onboarding-parent-share-btn"
                onPress={handleShareParentInvite}
                activeOpacity={0.85}
                style={[
                  styles.shareInviteBtn,
                  {
                    backgroundColor: inviteShared ? '#22C55E' : `${colors.honey}33`,
                    borderColor: inviteShared ? '#22C55E' : `${colors.honeyDeep}66`,
                  },
                ]}
              >
                <Feather
                  name={inviteShared ? 'check-circle' : 'share-2'}
                  size={16}
                  color={inviteShared ? '#FFFFFF' : colors.honeyDeep}
                />
                <Text
                  style={[
                    styles.shareInviteBtnText,
                    { color: inviteShared ? '#FFFFFF' : colors.foreground },
                    dirStyle,
                  ]}
                >
                  {inviteShared
                    ? t('onboarding.inviteReady')
                    : t('onboarding.shareInviteCode', { code: parentInviteCode })}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {flowMode === 'kid' && (
            <View style={styles.stepContent}>
              <View
                style={[
                  styles.logoCircle,
                  { backgroundColor: '#FFFDF8', borderColor: `${colors.sageDeep}55`, overflow: 'hidden' },
                ]}
              >
                <Image source={APP_ART.kidExplorer} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </View>
              <Text style={[styles.heroTitle, { color: colors.foreground }, dirStyle]}>
                {t('onboarding.heyReaderPrefix')}
                <Text style={{ color: colors.sageDeep }}>{t('onboarding.readerWord')}</Text>
              </Text>
              <Text style={[styles.heroSubtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('onboarding.kidHeroSub')}
              </Text>
              <View style={styles.nameSection}>
                <Text style={[styles.label, { color: colors.foreground }, dirStyle]}>
                  {t('onboarding.yourName')}
                </Text>
                <TextInput
                  testID="onboarding-kid-name-input"
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.card,
                      borderColor: isNameFocused ? colors.sageDeep : colors.border,
                      color: colors.foreground,
                    },
                    Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                  ]}
                  placeholder={t('onboarding.yourNamePlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={name}
                  onChangeText={setName}
                  onFocus={() => setIsNameFocused(true)}
                  onBlur={() => setIsNameFocused(false)}
                />
                <PreferredLanguageField
                  testID="onboarding-preferred-language-btn"
                  syncTheme
                />
                <Text style={[styles.label, { color: colors.mutedForeground, marginTop: 4 }, dirStyle]}>
                  {t('onboarding.readingLevel')}
                </Text>
                <View style={styles.optionsCol}>
                  {READING_LEVELS.map((lvl) => (
                    <TouchableOpacity
                      key={lvl}
                      onPress={() => setReadingLevel(lvl)}
                      style={[
                        styles.bigChip,
                        {
                          backgroundColor: readingLevel === lvl ? `${colors.sage}28` : colors.card,
                          borderColor: readingLevel === lvl ? colors.sageDeep : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.bigChipTitle,
                          { color: readingLevel === lvl ? colors.sageDeep : colors.foreground },
                          dirStyle,
                        ]}
                      >
                        {getLevelLabel(lvl)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          )}

          {flowMode === 'individual' && step === 0 && (
            <View style={styles.stepContent}>
              <View
                style={[
                  styles.logoCircle,
                  { backgroundColor: '#FFFDF8', borderColor: `${colors.primary}55`, overflow: 'hidden' },
                ]}
              >
                <Image source={APP_ART.logo} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </View>
              <Text style={[styles.heroTitle, { color: colors.foreground }]}>
                <Text style={{ color: colors.primary }}>Lire</Text>
              </Text>
              <Text style={[styles.heroSubtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('onboarding.heroSubtitle')}
              </Text>
              <View style={styles.nameSection}>
                <Text style={[styles.label, { color: colors.foreground }, dirStyle]}>
                  {t('onboarding.whatShouldWeCallYou')}
                </Text>
                <TextInput
                  testID="onboarding-name-input"
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.card,
                      borderColor: isNameFocused ? colors.primary : colors.border,
                      color: colors.foreground,
                    },
                    Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                  ]}
                  placeholder={t('onboarding.yourNamePlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={name}
                  onChangeText={setName}
                  onFocus={() => setIsNameFocused(true)}
                  onBlur={() => setIsNameFocused(false)}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={canProceed ? handleNext : undefined}
                />
                <PreferredLanguageField
                  testID="onboarding-preferred-language-btn"
                  syncTheme
                />
                <Text style={[styles.label, { color: colors.mutedForeground, marginTop: 4 }, dirStyle]}>
                  {t('onboarding.ageGroup')}
                </Text>
                <View style={styles.ageRow}>
                  {(['teen', 'adult'] as const).map((ag) => (
                    <TouchableOpacity
                      key={ag}
                      onPress={() => setAgeGroup(ag)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: ageGroup === ag ? `${colors.primary}18` : colors.card,
                          borderColor: ageGroup === ag ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: ageGroup === ag ? colors.primary : colors.mutedForeground },
                          dirStyle,
                        ]}
                      >
                        {ag === 'teen' ? t('onboarding.under18') : t('onboarding.age18Plus')}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          )}

          {flowMode === 'individual' && step === 1 && (
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.foreground }, dirStyle]}>
                {t('onboarding.describeReadingTitle')}
              </Text>
              <Text style={[styles.stepSubtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('onboarding.describeReadingSub')}
              </Text>
              <View style={styles.optionsCol}>
                {READING_LEVELS.map((lvl) => (
                  <TouchableOpacity
                    key={lvl}
                    onPress={() => setReadingLevel(lvl)}
                    style={[
                      styles.bigChip,
                      {
                        backgroundColor: readingLevel === lvl ? `${colors.primary}15` : colors.card,
                        borderColor: readingLevel === lvl ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.bigChipTitle,
                        { color: readingLevel === lvl ? colors.primary : colors.foreground },
                        dirStyle,
                      ]}
                    >
                      {getLevelLabel(lvl)}
                    </Text>
                    <Text style={[styles.bigChipSub, { color: colors.mutedForeground }, dirStyle]}>
                      {getLevelDesc(lvl)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {flowMode === 'individual' && step === 2 && (
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.foreground }, dirStyle]}>
                {t('onboarding.dailyGoalTitle')}
              </Text>
              <Text style={[styles.stepSubtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('onboarding.dailyGoalSub')}
              </Text>
              <View style={styles.goalGrid}>
                {GOAL_OPTIONS.map((g) => (
                  <TouchableOpacity
                    key={g}
                    onPress={() => setDailyGoal(g)}
                    style={[
                      styles.goalChip,
                      {
                        backgroundColor: dailyGoal === g ? `${colors.honey}33` : colors.card,
                        borderColor: dailyGoal === g ? colors.honeyDeep : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.goalMin,
                        { color: dailyGoal === g ? colors.honeyDeep : colors.foreground },
                      ]}
                    >
                      {g}
                    </Text>
                    <Text style={[styles.goalLabel, { color: colors.mutedForeground }]}>
                      {t('common.min')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {flowMode === 'individual' && step === 3 && (
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.foreground }, dirStyle]}>
                {t('onboarding.enjoyReadingTitle')}
              </Text>
              <Text style={[styles.stepSubtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('onboarding.enjoyReadingSub')}
              </Text>
              <View style={styles.interestGrid}>
                {INTERESTS.map((interest) => (
                  <TouchableOpacity
                    key={interest}
                    testID={`onboarding-interest-${interest.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                    onPress={() => toggleInterest(interest)}
                    style={[
                      styles.interestChip,
                      {
                        backgroundColor: interests.includes(interest)
                          ? `${colors.primary}18`
                          : colors.card,
                        borderColor: interests.includes(interest)
                          ? colors.primary
                          : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.interestText,
                        {
                          color: interests.includes(interest)
                            ? colors.primary
                            : colors.foreground,
                        },
                        dirStyle,
                      ]}
                    >
                      {getInterestLabel(interest)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
        </ScrollView>

        <View style={styles.footer}>
          {step > 0 && (
            <TouchableOpacity
              testID="onboarding-back-btn"
              onPress={() => setStep((s) => s - 1)}
              style={[
                styles.backBtn,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <Feather name="arrow-left" size={20} color={colors.foreground} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            testID="onboarding-next-btn"
            onPress={handleNext}
            disabled={!canProceed || isSubmitting}
            style={[
              styles.nextBtn,
              { backgroundColor: canProceed ? colors.honey : colors.muted },
              step > 0 && { flex: 1 },
            ]}
            activeOpacity={0.85}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#1F1C18" size="small" />
            ) : (
              <>
                <Text style={[styles.nextText, { color: canProceed ? '#1F1C18' : colors.mutedForeground }]}>
                  {ctaLabel}
                </Text>
                <Feather
                  name={step === totalSteps - 1 ? 'check' : 'arrow-right'}
                  size={18}
                  color={canProceed ? '#1F1C18' : colors.mutedForeground}
                />
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 24, maxWidth: 640, width: '100%', alignSelf: 'center' },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 28 },
  dot: { height: 8, borderRadius: 4 },
  scrollContent: { flexGrow: 1 },
  stepContent: { flex: 1, gap: 20 },
  logoCircle: {
    width: 80,
    height: 80,
    borderRadius: 24,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  heroTitle: { fontSize: 38, fontFamily: 'Newsreader_700Bold' },
  heroSubtitle: { fontSize: 16, lineHeight: 24, fontFamily: 'Inter_400Regular' },
  nameSection: { gap: 12 },
  label: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  input: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
  },
  ageRow: { flexDirection: 'row', gap: 10 },
  chip: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  chipText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  stepTitle: { fontSize: 26, fontFamily: 'Newsreader_700Bold', lineHeight: 34 },
  stepSubtitle: { fontSize: 15, fontFamily: 'Inter_400Regular', lineHeight: 22, marginTop: -8 },
  optionsCol: { gap: 12 },
  bigChip: { borderRadius: 16, borderWidth: 1.5, padding: 18, gap: 4 },
  bigChipTitle: { fontSize: 17, fontFamily: 'Inter_600SemiBold' },
  bigChipSub: { fontSize: 13.5, fontFamily: 'Inter_400Regular', lineHeight: 19 },
  goalGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  goalChip: {
    width: '30%',
    borderRadius: 16,
    borderWidth: 1.5,
    paddingVertical: 18,
    alignItems: 'center',
  },
  goalMin: { fontSize: 28, fontFamily: 'Newsreader_700Bold' },
  goalLabel: { fontSize: 12, fontFamily: 'Inter_500Medium' },
  interestGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  interestChip: { borderRadius: 20, borderWidth: 1.5, paddingHorizontal: 16, paddingVertical: 10 },
  interestText: { fontSize: 14, fontFamily: 'Inter_500Medium' },
  footer: { flexDirection: 'row', gap: 12, paddingTop: 16 },
  backBtn: {
    width: 52,
    height: 52,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextBtn: {
    flex: 1,
    flexDirection: 'row',
    height: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  nextText: { fontSize: 16, fontFamily: 'Inter_700Bold' },
  kidConfirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  kidBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kidBadgeText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  kidConfirmInput: {
    flex: 1,
    fontSize: 15,
    fontFamily: 'Inter_500Medium',
    paddingVertical: 4,
  },
  addKidRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  addKidRowText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  shareInviteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  shareInviteBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
});
