import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  ScrollView,
  Image,
  Share,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { Feather } from '@expo/vector-icons';
import { useAuth } from '@/context/AuthContext';
import {
  PENDING_KID_INVITE_KEY,
  PENDING_ROLE_SELECTION_KEY,
  buildFamilyShareMessage,
  clearPendingParentSetup,
  generateLocalInviteCode,
  savePendingParentSetup,
  useFamily,
} from '@/context/FamilyContext';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { showAlert } from '@/utils/alert';
import { supabase } from '@/utils/supabase';
import { getNativeRedirectUrl } from '@/utils/deepLink';
import { APP_ART } from '@/constants/appArt';
import {
  LanguageStripSelector,
  PreferredLanguageField,
} from '@/components/LanguageSelector';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import type { AccountRole } from '@/types';

const KID_BADGE_COLORS = [
  '#CF6D4D',
  '#6A9862',
  '#52789F',
  '#B98F2F',
  '#8B5CF6',
  '#DB2777',
];

function GoogleIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <Path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
      />
      <Path
        fill="#FBBC05"
        d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
      />
      <Path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
      />
    </Svg>
  );
}

function AppleIcon({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 170 170">
      <Path
        fill={color}
        d="M150.37 130.25c-2.45 5.66-5.35 10.87-8.71 15.66-4.58 6.53-8.33 11.05-11.22 13.56-4.48 4.12-9.28 6.23-14.42 6.35-3.69 0-8.14-1.05-13.32-3.18-5.19-2.12-9.97-3.17-14.34-3.17-4.58 0-9.49 1.05-14.75 3.17-5.26 2.13-9.5 3.24-12.74 3.35-4.35.13-9.16-1.9-14.42-6.08-3.69-3.08-7.7-7.93-12.04-14.54-6.08-9.17-10.9-19.46-14.47-30.87-3.56-11.41-5.34-22.18-5.34-32.32 0-14.43 3.65-26.31 10.95-35.65 7.3-9.34 16.5-14.15 27.61-14.42 5.02 0 10.5 1.25 16.44 3.76 5.94 2.5 9.87 3.82 11.78 3.93 2.14 0 6.32-1.42 12.56-4.27 6.23-2.85 11.66-4.15 16.29-3.9 12.04.63 21.72 4.96 29.02 12.98-10.45 6.32-15.58 15.22-15.39 26.69.21 9.07 3.69 16.63 10.43 22.68 6.74 6.05 14.81 9.58 24.21 10.59-1.92 5.86-4.22 11.83-6.9 17.91zm-32.84-106.6c0-6.14 2.21-12.04 6.64-17.69 4.43-5.65 9.99-9.35 16.69-11.11.85 6.47-.56 12.58-4.24 18.34-3.67 5.76-9.13 9.49-16.38 11.18-.54-.24-1.44-.42-2.71-.72z"
      />
    </Svg>
  );
}

export default function LoginScreen() {
  const colors = useColors();
  const { culturalTheme } = useThemeMode();
  const { language, isRTL, t } = useLanguage();
  const insets = useSafeAreaInsets();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };
  const { horizontalPadding } = useResponsive();
  const params = useLocalSearchParams<{ mode?: string; redirect?: string; invite?: string; role?: string }>();
  const normalizedRoleParam = typeof params.role === 'string' ? params.role.trim().toLowerCase() : '';
  const initialIsSignup = params.mode === 'signup' || normalizedRoleParam === 'parent';
  const initialInvite = typeof params.invite === 'string' ? params.invite.trim().toUpperCase() : '';
  const initialSelectedRole: 'individual' | 'parent' =
    normalizedRoleParam === 'parent' ? 'parent' : 'individual';
  const initialShowKidJoin = Boolean(initialInvite) || normalizedRoleParam === 'kid';
  const safeRedirect =
    typeof params.redirect === 'string' &&
    params.redirect.startsWith('/') &&
    !params.redirect.startsWith('//') &&
    !params.redirect.startsWith('/login')
      ? params.redirect
      : '/';

  const [selectedRole, setSelectedRole] = useState<'individual' | 'parent'>(initialSelectedRole);
  const [kidCount, setKidCount] = useState(1);
  const [kidNames, setKidNames] = useState<string[]>(['']);
  const [familyInviteCode] = useState<string>(() => generateLocalInviteCode(6));
  const [shareConfirmed, setShareConfirmed] = useState(false);

  const [showKidJoin, setShowKidJoin] = useState(initialShowKidJoin);
  const [kidInviteInput, setKidInviteInput] = useState(initialInvite);
  const [isKidJoinLoading, setIsKidJoinLoading] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLogin, setIsLogin] = useState(!initialIsSignup);
  const [showEmailForm, setShowEmailForm] = useState(initialIsSignup);
  const [isAppleLoading, setIsAppleLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isEmailLoading, setIsEmailLoading] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [isGuestLoading, setIsGuestLoading] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const router = useRouter();
  const { user, signInWithGoogle, signInWithApple, signIn, signUp, continueAsGuest, devBypassLogin } = useAuth();
  const { joinAsKid } = useFamily();

  useEffect(() => {
    if (params.mode === 'signup') {
      setIsLogin(false);
      setShowEmailForm(true);
    } else if (params.mode === 'login') {
      setIsLogin(true);
    }
  }, [params.mode]);

  useEffect(() => {
    if (typeof params.invite === 'string' && params.invite.trim()) {
      setKidInviteInput(params.invite.trim().toUpperCase());
      setShowKidJoin(true);
    }
  }, [params.invite]);

  useEffect(() => {
    const roleParam = typeof params.role === 'string' ? params.role.trim().toLowerCase() : '';
    const hasInvite = typeof params.invite === 'string' && params.invite.trim().length > 0;
    if (roleParam === 'parent') {
      setSelectedRole('parent');
      if (!hasInvite) setShowKidJoin(false);
      setIsLogin(false);
      setShowEmailForm(true);
    } else if (roleParam === 'kid') {
      setShowKidJoin(true);
    } else if (roleParam === 'individual') {
      setSelectedRole('individual');
      if (!hasInvite) setShowKidJoin(false);
    }
  }, [params.role, params.invite]);

  const handleSelectRole = (role: Extract<AccountRole, 'individual' | 'parent'>) => {
    setSelectedRole(role);
    setShowKidJoin(false);
    AsyncStorage.removeItem(PENDING_KID_INVITE_KEY).catch(() => {});
    if (role === 'individual') {
      clearPendingParentSetup().catch(() => {});
    } else if (role === 'parent') {
      setIsLogin(false);
      setShowEmailForm(true);
    }
  };

  const adjustKidCount = (delta: number) => {
    setKidCount((prev) => {
      const next = Math.max(1, Math.min(6, prev + delta));
      setKidNames((names) => {
        const copy = names.slice(0, next);
        while (copy.length < next) copy.push('');
        return copy;
      });
      return next;
    });
  };

  const updateKidName = (index: number, value: string) => {
    setKidNames((prev) => {
      const next = [...prev];
      next[index] = value;
      return next;
    });
  };

  const prepareRoleForAuth = async (opts?: { isSignInFlow?: boolean }) => {
    await AsyncStorage.removeItem(PENDING_KID_INVITE_KEY);
    if (selectedRole === 'individual') {
      await clearPendingParentSetup();
      await AsyncStorage.setItem(PENDING_ROLE_SELECTION_KEY, 'individual');
      return;
    }
    await AsyncStorage.setItem(PENDING_ROLE_SELECTION_KEY, 'parent');
    const hasEnteredKidNames = kidNames.slice(0, kidCount).some((n) => n.trim().length > 0);
    if (!opts?.isSignInFlow || hasEnteredKidNames) {
      const normalizedKids = kidNames
        .slice(0, kidCount)
        .map((name, idx) => ({
          name: name.trim() || `Kid ${idx + 1}`,
          ageBand: '8-12',
          readingLevel: 'beginner',
        }));
      await savePendingParentSetup({
        role: 'parent',
        inviteCode: familyInviteCode,
        kids: normalizedKids,
        createdAt: new Date().toISOString(),
      });
    } else {
      await clearPendingParentSetup();
    }
  };

  const handleShareKidsInvite = async () => {
    const cleanNames = kidNames.slice(0, kidCount).map((n) => n.trim()).filter(Boolean);
    const shareText = buildFamilyShareMessage(familyInviteCode, undefined, cleanNames);
    let sharedOk = false;

    if (Platform.OS === 'web') {
      const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
      if (nav?.share) {
        try {
          await nav.share({ title: 'Join our Lire Family', text: shareText });
          sharedOk = true;
        } catch {
          // fall back to clipboard
        }
      }
      if (!sharedOk && nav?.clipboard?.writeText) {
        try {
          await nav.clipboard.writeText(shareText);
          sharedOk = true;
        } catch {
          // fall back to execCommand copy
        }
      }
      if (!sharedOk && typeof document !== 'undefined') {
        try {
          const ta = document.createElement('textarea');
          ta.value = shareText;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          document.body.appendChild(ta);
          ta.select();
          sharedOk = Boolean(document.execCommand?.('copy'));
          document.body.removeChild(ta);
        } catch {
          // ignore
        }
      }
    } else {
      try {
        await Share.share({ message: shareText, title: 'Join our Lire Family' });
        sharedOk = true;
      } catch {
        // ignore
      }
    }

    if (sharedOk) {
      setShareConfirmed(true);
      setTimeout(() => setShareConfirmed(false), 3500);
    } else {
      await showAlert('Family Invite Code', shareText);
    }
  };

  const handleKidJoin = async () => {
    const code = kidInviteInput.trim().toUpperCase();
    if (code.length < 4) {
      await showAlert(t('auth.alertEnterInviteTitle'), t('auth.alertEnterInviteMsg'));
      return;
    }
    setIsKidJoinLoading(true);
    try {
      await clearPendingParentSetup();
      await AsyncStorage.removeItem(PENDING_ROLE_SELECTION_KEY);
      if (!user || user.provider === 'guest') {
        await continueAsGuest({ distinctRole: 'kid' });
      }
      await joinAsKid(code);
      await AsyncStorage.removeItem(PENDING_KID_INVITE_KEY);
      router.replace(safeRedirect as any);
    } catch (err: any) {
      await AsyncStorage.removeItem(PENDING_KID_INVITE_KEY);
      await showAlert(
        t('auth.alertCouldNotJoinTitle'),
        err?.message || t('auth.alertCouldNotJoinMsg'),
      );
    } finally {
      setIsKidJoinLoading(false);
    }
  };

  const handleAppleAuth = async () => {
    setIsAppleLoading(true);
    try {
      await prepareRoleForAuth();
      await signInWithApple();
      router.replace(safeRedirect as any);
    } catch (error: any) {
      console.error('Apple Auth Error:', error);
      const raw = String(error?.message || '');
      const friendly = /provider|not enabled|unsupported/i.test(raw)
        ? t('auth.appleNotEnabled')
        : raw || t('auth.appleFallback');
      await showAlert('Apple Sign-In', friendly);
    } finally {
      setIsAppleLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    setIsGoogleLoading(true);
    try {
      await prepareRoleForAuth();
      await signInWithGoogle();
      router.replace(safeRedirect as any);
    } catch (error: any) {
      console.error('Google Auth Error:', error);
      const raw = String(error?.message || '');
      const friendly = /provider|not enabled|unsupported/i.test(raw)
        ? t('auth.googleNotEnabled')
        : raw || t('auth.googleFallback');
      await showAlert('Google Sign-In', friendly);
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      await showAlert(t('auth.alertResetEnterEmailTitle'), t('auth.alertResetEnterEmailMsg'));
      return;
    }
    setIsResettingPassword(true);
    try {
      const redirectTo =
        Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
          ? `${window.location.origin}/login`
          : getNativeRedirectUrl('/login');
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, redirectTo ? { redirectTo } : undefined);
      if (error) throw error;
      setConfirmationMessage(t('auth.resetSentMsg', { email: trimmed }));
    } catch (error: any) {
      await showAlert(t('auth.alertResetTitle'), error?.message || t('auth.alertResetFallbackMsg'));
    } finally {
      setIsResettingPassword(false);
    }
  };

  const handleEmailAuth = async () => {
    if (!email.trim() || !password) {
      await showAlert(t('auth.alertMissingFieldsTitle'), t('auth.alertMissingFieldsMsg'));
      return;
    }
    if (!isLogin && password.length < 6) {
      await showAlert(t('auth.alertPasswordShortTitle'), t('auth.alertPasswordShortMsg'));
      return;
    }

    setIsEmailLoading(true);
    try {
      await prepareRoleForAuth({ isSignInFlow: isLogin });
      if (isLogin) {
        setConfirmationMessage(null);
        await signIn(email.trim(), password);
      } else {
        const res = await signUp(email.trim(), password, language, selectedRole);
        if (res && res.confirmationRequired) {
          setConfirmationMessage(t('auth.accountCreatedConfirm', { email: email.trim() }));
          setIsLogin(true);
          setPassword('');
          return;
        }
      }
      router.replace(safeRedirect as any);
    } catch (error: any) {
      await showAlert(t('auth.alertAuthErrorTitle'), error.message || t('auth.alertAuthErrorMsg'));
    } finally {
      setIsEmailLoading(false);
    }
  };

  const handleGuestMode = async () => {
    setIsGuestLoading(true);
    try {
      await prepareRoleForAuth();
      await continueAsGuest({ distinctRole: selectedRole });
      router.replace(safeRedirect as any);
    } catch (error: any) {
      await showAlert(t('common.error'), t('auth.alertGuestErrorMsg'));
    } finally {
      setIsGuestLoading(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientArtBackdrop source={culturalTheme.heroArt} height={520} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.container, { backgroundColor: 'transparent' }]}
      >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Platform.OS === 'web' ? 24 : Math.max(24, insets.top + 16),
            paddingBottom: Platform.OS === 'web' ? 24 : Math.max(24, insets.bottom + 16),
            paddingHorizontal: horizontalPadding,
          },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.card, { backgroundColor: `${colors.card}F0`, borderColor: `${colors.border}`, shadowColor: colors.shadow }]}>
          {/* Header Tag */}
          <View style={styles.seasonTagRow}>
            <View style={[styles.seasonPill, { backgroundColor: `${colors.terracotta}18` }]}>
              <Text style={[styles.seasonPillText, { color: colors.terracotta }, dirStyle]}>
                {t('auth.tagline')}
              </Text>
            </View>
          </View>

          {/* Header */}
          <View style={styles.header}>
            <View style={[styles.logoBadge, { backgroundColor: '#FFFDF8', borderWidth: 2, borderColor: `${colors.primary}66`, overflow: 'hidden' }]}>
              <Image source={culturalTheme.heroArt} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            </View>
            <Text style={[styles.title, { color: colors.foreground }]}>
              <Text style={{ color: colors.primary }}>Lire</Text>
            </Text>
            <Text
              style={{
                fontSize: 12,
                fontFamily: 'Inter_600SemiBold',
                letterSpacing: 1.1,
                color: colors.mutedForeground,
                marginTop: -2,
              }}
            >
              by ReadWell
            </Text>
            <Text style={[styles.subtitle, { color: colors.mutedForeground }, dirStyle]}>
              {t('auth.subtitle')}
            </Text>
          </View>

          {/* Preferred Language Selector (all 10 major languages) */}
          <LanguageStripSelector syncTheme />

          {/* Account Role Segmented Selector */}
          <View
            style={[
              styles.roleSegment,
              { backgroundColor: colors.cardFelt, borderColor: colors.border },
            ]}
          >
            {([
              { key: 'individual', label: t('auth.roleIndividual'), art: APP_ART.individualFocus },
              { key: 'parent', label: t('auth.roleParent'), art: APP_ART.parentHub },
            ]).map((option) => {
              const active = selectedRole === option.key;
              return (
                <TouchableOpacity
                  key={option.key}
                  testID={`login-role-${option.key}`}
                  onPress={() => handleSelectRole(option.key as 'individual' | 'parent')}
                  activeOpacity={0.85}
                  style={[
                    styles.roleOption,
                    active && {
                      backgroundColor: colors.card,
                      borderColor: `${colors.terracotta}55`,
                      borderWidth: 1,
                    },
                  ]}
                >
                  <View style={{ width: 22, height: 22, borderRadius: 7, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: active ? `${colors.terracotta}44` : colors.border }}>
                    <Image source={option.art} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                  </View>
                  <Text
                    style={[
                      styles.roleOptionText,
                      { color: active ? colors.foreground : colors.mutedForeground },
                    ]}
                  >
                    {option.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Parent Setup Card */}
          {selectedRole === 'parent' && showEmailForm && isLogin ? (
            <View
              testID="login-parent-signin-note"
              style={[
                styles.parentSetupCard,
                { backgroundColor: colors.cardFelt, borderColor: `${colors.honeyDeep}45`, flexDirection: 'row', alignItems: 'center', gap: 10 },
              ]}
            >
              <Feather name="users" size={16} color={colors.honeyDeep} />
              <Text style={[styles.parentSetupSub, { color: colors.foreground, flex: 1 }, dirStyle]}>
                Signing in to your existing Parent Family Salon
              </Text>
            </View>
          ) : selectedRole === 'parent' && (
            <View
              style={[
                styles.parentSetupCard,
                { backgroundColor: colors.cardFelt, borderColor: `${colors.honeyDeep}45` },
              ]}
            >
              <View style={styles.parentSetupHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.parentSetupTitle, { color: colors.foreground }, dirStyle]}>
                    {t('auth.setUpKids')}
                  </Text>
                  <Text style={[styles.parentSetupSub, { color: colors.mutedForeground }, dirStyle]}>
                    {t('auth.addReadersSub')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.inviteCodePill,
                    { backgroundColor: `${colors.honey}33`, borderColor: `${colors.honeyDeep}55` },
                  ]}
                >
                  <Text style={[styles.inviteCodeLabel, { color: colors.honeyDeep }]}>
                    {familyInviteCode}
                  </Text>
                </View>
              </View>

              {/* How many kids stepper */}
              <View style={styles.stepperRow}>
                <Text style={[styles.stepperLabel, { color: colors.foreground }, dirStyle]}>
                  {t('auth.howManyKids')}
                </Text>
                <View style={styles.stepperControls}>
                  <TouchableOpacity
                    testID="login-kid-count-dec"
                    onPress={() => adjustKidCount(-1)}
                    disabled={kidCount <= 1}
                    style={[
                      styles.stepperBtn,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        opacity: kidCount <= 1 ? 0.45 : 1,
                      },
                    ]}
                  >
                    <Feather name="minus" size={14} color={colors.foreground} />
                  </TouchableOpacity>
                  <View
                    style={[
                      styles.stepperCountPill,
                      { backgroundColor: `${colors.terracotta}1A` },
                    ]}
                  >
                    <Text style={[styles.stepperCountText, { color: colors.terracotta }]}>
                      {kidCount}
                    </Text>
                  </View>
                  <TouchableOpacity
                    testID="login-kid-count-inc"
                    onPress={() => adjustKidCount(1)}
                    disabled={kidCount >= 6}
                    style={[
                      styles.stepperBtn,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        opacity: kidCount >= 6 ? 0.45 : 1,
                      },
                    ]}
                  >
                    <Feather name="plus" size={14} color={colors.foreground} />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Kid Names */}
              <View style={styles.kidNamesList}>
                {Array.from({ length: kidCount }).map((_, idx) => {
                  const val = kidNames[idx] || '';
                  const initial = (val.trim()[0] || String(idx + 1)).toUpperCase();
                  const badgeColor = KID_BADGE_COLORS[idx % KID_BADGE_COLORS.length];
                  return (
                    <View key={idx} style={styles.kidNameRow}>
                      <View style={[styles.kidInitialBadge, { backgroundColor: badgeColor }]}>
                        <Text style={styles.kidInitialText}>{initial}</Text>
                      </View>
                      <TextInput
                        testID={`login-kid-name-${idx}`}
                        style={[
                          styles.kidNameInput,
                          {
                            backgroundColor: colors.card,
                            borderColor: colors.border,
                            color: colors.foreground,
                          },
                        ]}
                        placeholder={t('auth.kidNamePlaceholder', { num: idx + 1 })}
                        placeholderTextColor={colors.mutedForeground}
                        value={val}
                        onChangeText={(tVal) => updateKidName(idx, tVal)}
                        autoCapitalize="words"
                      />
                    </View>
                  );
                })}
              </View>

              {/* Share Button */}
              <TouchableOpacity
                testID="login-share-kids-btn"
                onPress={handleShareKidsInvite}
                activeOpacity={0.85}
                style={[
                  styles.shareKidsBtn,
                  {
                    backgroundColor: shareConfirmed ? '#22C55E' : colors.honey,
                  },
                ]}
              >
                <Feather
                  name={shareConfirmed ? 'check-circle' : 'share-2'}
                  size={15}
                  color={shareConfirmed ? '#FFFFFF' : '#1F1C18'}
                />
                <Text
                  style={[
                    styles.shareKidsBtnText,
                    { color: shareConfirmed ? '#FFFFFF' : '#1F1C18' },
                    dirStyle,
                  ]}
                >
                  {shareConfirmed ? t('auth.inviteCopied') : t('auth.shareInviteKids')}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Social Auth Suite: Apple & Google */}
          <View style={styles.socialButtonsContainer}>
            {/* Apple Sign In */}
            <TouchableOpacity
              testID="login-apple-btn"
              style={styles.appleButton}
              onPress={handleAppleAuth}
              disabled={isAppleLoading || isGoogleLoading}
              activeOpacity={0.85}
            >
              {isAppleLoading ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <>
                  <AppleIcon size={20} color="#FFFFFF" />
                  <Text style={[styles.appleButtonText, dirStyle]}>{t('auth.continueApple')}</Text>
                </>
              )}
            </TouchableOpacity>

            {/* Google Sign In */}
            <TouchableOpacity
              testID="login-google-btn"
              style={[styles.googleButton, { borderColor: colors.border }]}
              onPress={handleGoogleAuth}
              disabled={isGoogleLoading || isAppleLoading}
              activeOpacity={0.85}
            >
              {isGoogleLoading ? (
                <ActivityIndicator color={colors.foreground} size="small" />
              ) : (
                <>
                  <GoogleIcon size={20} />
                  <Text style={[styles.googleButtonText, { color: colors.foreground }, dirStyle]}>
                    {t('auth.continueGoogle')}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          <View style={styles.divider}>
            <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
            <Text style={[styles.dividerText, { color: colors.mutedForeground }]}>{t('common.or')}</Text>
            <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
          </View>

          {/* Collapsible Email Section */}
          {!showEmailForm ? (
            <TouchableOpacity
              testID="login-email-toggle"
              style={[styles.toggleEmailButton, { borderColor: colors.border }]}
              onPress={() => setShowEmailForm(true)}
            >
              <Feather name="mail" size={16} color={colors.mutedForeground} />
              <Text style={[styles.toggleEmailText, { color: colors.mutedForeground }, dirStyle]}>
                {t('auth.signInEmailPassword')}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.emailForm}>
              {confirmationMessage && (
                <View
                  testID="login-confirmation-banner"
                  style={[
                    styles.confirmBanner,
                    { backgroundColor: `${colors.sage}22`, borderColor: `${colors.sageDeep}55` },
                  ]}
                >
                  <Feather name="check-circle" size={16} color={colors.sageDeep} />
                  <Text style={[styles.confirmBannerText, { color: colors.foreground }, dirStyle]}>
                    {confirmationMessage}
                  </Text>
                </View>
              )}

              <TextInput
                testID="login-email-input"
                style={[
                  styles.input,
                  { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                ]}
                placeholder={t('auth.emailPlaceholder')}
                placeholderTextColor={colors.mutedForeground}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
              />

              <View style={styles.passwordWrap}>
                <TextInput
                  testID="login-password-input"
                  style={[
                    styles.input,
                    styles.passwordInput,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.foreground },
                  ]}
                  placeholder={isLogin ? t('auth.passwordPlaceholder') : t('auth.passwordMinPlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  returnKeyType="go"
                  onSubmitEditing={handleEmailAuth}
                />
                <TouchableOpacity
                  testID="login-toggle-password"
                  onPress={() => setShowPassword((v) => !v)}
                  style={styles.eyeButton}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                >
                  <Feather name={showPassword ? 'eye-off' : 'eye'} size={17} color={colors.mutedForeground} />
                </TouchableOpacity>
              </View>

              {!isLogin && (
                <PreferredLanguageField
                  testID="signup-preferred-language-btn"
                  syncTheme
                />
              )}

              {isLogin && (
                <TouchableOpacity
                  testID="login-forgot-password-btn"
                  onPress={handleForgotPassword}
                  disabled={isResettingPassword}
                  style={styles.forgotBtn}
                >
                  <Text style={[styles.forgotText, { color: colors.mutedForeground }, dirStyle]}>
                    {isResettingPassword ? t('auth.sendingResetLink') : t('auth.forgotPassword')}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                testID="login-submit-btn"
                style={[styles.primaryButton, { backgroundColor: colors.primary }]}
                onPress={handleEmailAuth}
                disabled={isEmailLoading}
              >
                {isEmailLoading ? (
                  <ActivityIndicator color="#FFF" size="small" />
                ) : (
                  <Text style={[styles.primaryButtonText, dirStyle]}>
                    {isLogin ? t('auth.logIn') : t('auth.signUp')}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity style={styles.switchButton} onPress={() => setIsLogin(!isLogin)}>
                <Text style={[styles.switchText, { color: colors.primary }, dirStyle]}>
                  {isLogin ? t('auth.needAccountSignUp') : t('auth.haveAccountLogIn')}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Guest Mode */}
          <TouchableOpacity
            testID="login-guest-btn"
            style={[styles.guestButton, { borderColor: colors.border, backgroundColor: `${colors.muted}66` }]}
            onPress={handleGuestMode}
            disabled={isGuestLoading}
            activeOpacity={0.8}
          >
            {isGuestLoading ? (
              <ActivityIndicator color={colors.foreground} size="small" />
            ) : (
              <>
                <Feather name="user" size={15} color={colors.foreground} />
                <Text style={[styles.guestButtonText, { color: colors.foreground }, dirStyle]}>
                  {t('auth.continueAsGuest')}
                </Text>
              </>
            )}
          </TouchableOpacity>

          {/* Kid Invite Join Footer Pill */}
          <View style={styles.kidJoinSection}>
            <TouchableOpacity
              testID="login-kid-join-toggle"
              onPress={() => setShowKidJoin((v) => !v)}
              style={[
                styles.kidJoinPill,
                {
                  backgroundColor: showKidJoin ? `${colors.sage}22` : colors.cardFelt,
                  borderColor: showKidJoin ? `${colors.sageDeep}55` : colors.border,
                },
              ]}
              activeOpacity={0.8}
            >
              <View style={{ width: 20, height: 20, borderRadius: 6, overflow: 'hidden', backgroundColor: '#FFFDF8', borderWidth: 1, borderColor: `${colors.sageDeep}44` }}>
                <Image source={APP_ART.kidExplorer} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </View>
              <Text style={[styles.kidJoinPillText, { color: colors.foreground }, dirStyle]}>
                {t('auth.kidJoinPrompt')}
              </Text>
              <Feather
                name={showKidJoin ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={colors.mutedForeground}
              />
            </TouchableOpacity>

            {showKidJoin && (
              <View
                style={[
                  styles.kidJoinBox,
                  { backgroundColor: colors.cardFelt, borderColor: `${colors.sageDeep}44` },
                ]}
              >
                <TextInput
                  testID="login-kid-code-input"
                  style={[
                    styles.kidCodeInput,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.border,
                      color: colors.foreground,
                    },
                  ]}
                  placeholder={t('auth.kidCodePlaceholder')}
                  placeholderTextColor={colors.mutedForeground}
                  value={kidInviteInput}
                  onChangeText={(tVal) => setKidInviteInput(tVal.toUpperCase().slice(0, 8))}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={8}
                  returnKeyType="go"
                  onSubmitEditing={handleKidJoin}
                />
                <TouchableOpacity
                  testID="login-kid-join-btn"
                  onPress={handleKidJoin}
                  disabled={isKidJoinLoading}
                  activeOpacity={0.85}
                  style={[styles.kidJoinSubmitBtn, { backgroundColor: colors.sageDeep }]}
                >
                  {isKidJoinLoading ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.kidJoinSubmitText}>{t('auth.joinFamily')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Developer Quick Login */}
          {__DEV__ && (
            <TouchableOpacity
              style={[styles.devButton, { backgroundColor: 'transparent', borderColor: colors.border }]}
              onPress={async () => {
                try {
                  await devBypassLogin();
                  router.replace(safeRedirect as any);
                } catch (error) {
                  await showAlert('Dev Login Error', 'Could not bypass login');
                }
              }}
              activeOpacity={0.75}
            >
              <Feather name="code" size={13} color={colors.mutedForeground} />
              <Text style={[styles.devButtonText, { color: colors.mutedForeground }]}>
                {t('auth.devQuickLogin')}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    borderRadius: 24,
    padding: 28,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 4,
  },
  seasonTagRow: {
    alignItems: 'center',
    marginBottom: 12,
  },
  seasonPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  seasonPillText: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 1.1,
  },
  confirmBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 4,
  },
  confirmBannerText: {
    flex: 1,
    fontSize: 13.5,
    fontFamily: 'Inter_500Medium',
    lineHeight: 19,
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logoBadge: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 30,
    fontFamily: 'Newsreader_700Bold',
    marginBottom: 6,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 8,
  },

  socialButtonsContainer: {
    gap: 10,
  },
  appleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 14,
    backgroundColor: '#000000',
    gap: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 2,
  },
  appleButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 14,
    borderWidth: 1.5,
    backgroundColor: 'transparent',
    gap: 10,
  },
  googleButtonText: {
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    marginHorizontal: 12,
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  toggleEmailButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  toggleEmailText: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
  },
  emailForm: {
    marginTop: 4,
  },
  passwordWrap: {
    position: 'relative',
    justifyContent: 'center',
    marginBottom: 12,
  },
  passwordInput: {
    marginBottom: 0,
    paddingRight: 44,
  },
  eyeButton: {
    position: 'absolute',
    right: 12,
    padding: 4,
  },
  forgotBtn: {
    alignSelf: 'flex-end',
    marginTop: -4,
    marginBottom: 8,
    paddingVertical: 2,
  },
  forgotText: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
  },
  primaryButton: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
  switchButton: {
    marginTop: 14,
    alignItems: 'center',
  },
  switchText: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  guestButton: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  guestButtonText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  devButton: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    gap: 6,
  },
  devButtonText: {
    fontSize: 12.5,
    fontFamily: 'Inter_500Medium',
  },
  roleSegment: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    gap: 4,
    marginBottom: 16,
  },
  roleOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: 10,
  },
  roleOptionText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  parentSetupCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
    marginBottom: 16,
  },
  parentSetupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  parentSetupTitle: {
    fontSize: 15,
    fontFamily: 'Inter_700Bold',
  },
  parentSetupSub: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    marginTop: 1,
  },
  inviteCodePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  inviteCodeLabel: {
    fontSize: 12,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 1.2,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepperLabel: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperCountPill: {
    minWidth: 32,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    alignItems: 'center',
  },
  stepperCountText: {
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  kidNamesList: {
    gap: 8,
  },
  kidNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  kidInitialBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kidInitialText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: 'Inter_700Bold',
  },
  kidNameInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  shareKidsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: 11,
  },
  shareKidsBtnText: {
    fontSize: 13.5,
    fontFamily: 'Inter_700Bold',
  },
  kidJoinSection: {
    marginTop: 12,
    gap: 8,
  },
  kidJoinPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  kidJoinPillText: {
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
  kidJoinBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  kidCodeInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.5,
  },
  kidJoinSubmitBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 96,
  },
  kidJoinSubmitText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: 'Inter_700Bold',
  },
});
