import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Platform,
} from 'react-native';
import Animated, { FadeInDown, FadeInUp, ZoomIn, Layout } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useAuth } from '@/context/AuthContext';
import { useCoach } from '@/context/CoachContext';
import { useEntitlements } from '@/context/EntitlementContext';
import { useThemeMode, type ThemePreference } from '@/context/ThemeContext';
import { confirmAction, showAlert, showToast } from '@/utils/alert';
import { exportReaderNotes } from '@/utils/exportNotes';
import { getXpProgressInLevel } from '@/utils/xp';

const GOAL_OPTIONS = [10, 15, 20, 30, 45, 60];
const LEVEL_OPTIONS: Array<'beginner' | 'intermediate' | 'advanced'> = ['beginner', 'intermediate', 'advanced'];
const INTEREST_OPTIONS = ['Fiction', 'Non-fiction', 'Science', 'History', 'Biography', 'Self-help', 'Fantasy', 'Mystery'];

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { profile, books, updateProfile } = useApp();
  const { user, isGuest, signOut } = useAuth();
  const { flashcards } = useCoach();
  const { isPro, entitlement, getQuota, hasFeature, openUpgradeModal } = useEntitlements();
  const { themePreference, setThemePreference } = useThemeMode();
  const [showGoalPicker, setShowGoalPicker] = useState(false);
  const [showLevelPicker, setShowLevelPicker] = useState(false);
  const [showIdentityEditor, setShowIdentityEditor] = useState(false);
  const [draftName, setDraftName] = useState(profile?.name || '');

  useEffect(() => {
    setDraftName(profile?.name || '');
  }, [profile?.name]);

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
  const botPad = Platform.OS === 'web' ? 34 : 0;

  const levelProgress = xpProgress.percent;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingTop: topPad, paddingBottom: botPad + 100, width: '100%', maxWidth: 860, alignSelf: 'center' }}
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
              {isPro ? 'ReadWell Pro' : 'ReadWell Free'}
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
            {isPro ? 'Manage Subscription' : 'Upgrade to ReadWell Pro'}
          </Text>
          <Feather
            name="arrow-right"
            size={15}
            color={isPro ? colors.foreground : '#1F1C18'}
          />
        </TouchableOpacity>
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
                : 'ReadWell Pro feature'}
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
              message: 'Are you sure you want to sign out of ReadWell?',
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
  footerSection: { paddingHorizontal: 20, marginTop: 8, gap: 8 },
  memberText: { fontSize: 13, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  footerMantra: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
    letterSpacing: 1.1,
    opacity: 0.6,
  },
});
