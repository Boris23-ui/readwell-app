import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useFamily } from '@/context/FamilyContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import { AmbientArtBackdrop } from '@/components/AmbientArtBackdrop';
import { EditorialRoleBar } from '@/components/EditorialRoleBar';
import { CoachChatView } from '@/components/CoachChatView';
import { FamilyMessagesView } from '@/components/FamilyMessagesView';
import {
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';

export default function LearnerMessagesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { tabBar } = useResponsive();
  const { effectiveRole, unreadCount } = useFamily();
  const { t } = useLanguage();
  const { isDark, culturalTheme } = useThemeMode();
  const params = useLocalSearchParams<{ kidId?: string; tab?: string }>();

  const isFamilyMember = effectiveRole === 'parent' || effectiveRole === 'kid';
  const [activeTab, setActiveTab] = useState<'family' | 'coach'>(
    params.tab === 'coach' ? 'coach' : 'family',
  );

  // If navigated with a kidId, always switch back to Family Chat.
  useEffect(() => {
    if (params.kidId) {
      setActiveTab('family');
    } else if (params.tab === 'coach') {
      setActiveTab('coach');
    } else if (params.tab === 'family') {
      setActiveTab('family');
    }
  }, [params.kidId, params.tab]);

  // ClassicTabLayout uses an absolute bottom tab bar; keep the chat composer cleanly above it.
  const bottomClearance = tabBar.clearance;

  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: colors.background,
          paddingTop: Platform.OS === 'web' ? 14 : insets.top + 6,
          paddingBottom: bottomClearance,
        },
      ]}
    >
      <AmbientArtBackdrop
        source={resolveRoleBackdropArt(effectiveRole, culturalTheme)}
        opacity={resolveRoleBackdropOpacity(effectiveRole, isDark, 'utility')}
        height={380}
      />

      <View style={styles.roleBarWrap}>
        <EditorialRoleBar
          sectionLabel={
            effectiveRole === 'parent'
              ? t('tabs.family').toUpperCase()
              : effectiveRole === 'kid'
                ? t('tabs.chat').toUpperCase()
                : t('home.readingCoach').toUpperCase()
          }
          themePickerTestID="messages-theme-picker-btn"
        />
      </View>

      {isFamilyMember && (
        <View style={styles.switcherOuter}>
          <View
            style={[
              styles.switcherTrack,
              { backgroundColor: `${colors.cardFelt}E6`, borderColor: colors.border },
            ]}
          >
            <TouchableOpacity
              testID="messages-tab-family"
              onPress={() => setActiveTab('family')}
              activeOpacity={0.82}
              style={[
                styles.switcherPill,
                activeTab === 'family' && [
                  styles.switcherPillActive,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ],
              ]}
            >
              <Feather
                name="message-circle"
                size={14}
                color={activeTab === 'family' ? colors.terracotta : colors.mutedForeground}
              />
              <Text
                style={[
                  styles.switcherText,
                  {
                    color: activeTab === 'family' ? colors.foreground : colors.mutedForeground,
                  },
                ]}
              >
                {t('messages.familyChat')}
              </Text>
              {unreadCount > 0 && (
                <View style={[styles.badge, { backgroundColor: colors.terracotta }]}>
                  <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              testID="messages-tab-coach"
              onPress={() => setActiveTab('coach')}
              activeOpacity={0.82}
              style={[
                styles.switcherPill,
                activeTab === 'coach' && [
                  styles.switcherPillActive,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ],
              ]}
            >
              <Feather
                name="cpu"
                size={14}
                color={activeTab === 'coach' ? colors.sageDeep : colors.mutedForeground}
              />
              <Text
                style={[
                  styles.switcherText,
                  {
                    color: activeTab === 'coach' ? colors.foreground : colors.mutedForeground,
                  },
                ]}
              >
                {t('messages.aiCoach')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {!isFamilyMember || activeTab === 'coach' ? (
        <CoachChatView />
      ) : (
        <FamilyMessagesView initialKidId={params.kidId} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  roleBarWrap: {
    paddingHorizontal: 14,
    paddingBottom: 6,
  },
  switcherOuter: {
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 8,
  },
  switcherTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  switcherPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  switcherPillActive: {
    shadowColor: 'rgba(90, 70, 40, 0.14)',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 1,
    shadowRadius: 3,
    elevation: 2,
  },
  switcherText: {
    fontSize: 13.5,
    fontFamily: 'Inter_600SemiBold',
  },
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
  },
});
