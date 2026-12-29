import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { useFamily } from '@/context/FamilyContext';
import { Feather } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { Tabs } from 'expo-router';
import { Icon, Label, NativeTabs } from 'expo-router/unstable-native-tabs';
import { SymbolView } from 'expo-symbols';

function NativeTabLayout() {
  const { effectiveRole } = useFamily();
  const { t } = useLanguage();
  const isParent = effectiveRole === 'parent';
  const isKid = effectiveRole === 'kid';
  const isFamily = isParent || isKid;

  return (
    <NativeTabs>
      <NativeTabs.Trigger name="index">
        <Icon sf={{ default: isKid ? 'sparkles' : 'house', selected: isKid ? 'sparkles' : 'house.fill' }} />
        <Label>{isParent ? t('tabs.hub') : isKid ? t('tabs.quests') : t('tabs.home')}</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="library">
        <Icon sf={{ default: 'books.vertical', selected: 'books.vertical.fill' }} />
        <Label>{isKid ? t('tabs.books') : t('tabs.library')}</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="stats">
        <Icon sf={{ default: isKid ? 'star' : 'chart.bar', selected: isKid ? 'star.fill' : 'chart.bar.fill' }} />
        <Label>{isKid ? t('tabs.stars') : t('tabs.stats')}</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="messages">
        <Icon
          sf={{
            default: isFamily ? 'bubble.left.and.bubble.right' : 'sparkles',
            selected: isFamily ? 'bubble.left.and.bubble.right.fill' : 'sparkles',
          }}
        />
        <Label>{isParent ? t('tabs.family') : isKid ? t('tabs.chat') : t('tabs.coach')}</Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="profile">
        <Icon sf={{ default: 'person.circle', selected: 'person.circle.fill' }} />
        <Label>{isKid ? t('tabs.me') : t('tabs.profile')}</Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

function ClassicTabLayout() {
  const colors = useColors();
  const { isDark } = useThemeMode();
  const { t } = useLanguage();
  const { effectiveRole, unreadCount } = useFamily();
  const isParent = effectiveRole === 'parent';
  const isKid = effectiveRole === 'kid';
  const isFamily = isParent || isKid;
  const isIOS = Platform.OS === 'ios';
  const isWeb = Platform.OS === 'web';
  // Floating bar on tablets / wide web; full-width bar on phones that extends
  // under the iOS home indicator and Android edge-to-edge navigation bar.
  const { tabBar, width } = useResponsive();
  const isWide = tabBar.floating;
  const pillWidth = Math.min(Math.round(width * 0.92), 620);
  const horizontalInset = Math.max(16, Math.round((width - pillWidth) / 2));
  const activeTabColor = isKid
    ? colors.primary
    : isParent
      ? colors.primary
      : colors.slateDeep;
  const wideRadius = isKid ? 28 : isParent ? 22 : 16;

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: activeTabColor,
        tabBarInactiveTintColor: colors.mutedForeground,
        headerShown: false,
        tabBarLabelStyle: {
          fontSize: isKid ? 11.5 : 11,
          lineHeight: 16,
          fontFamily: isKid ? 'Inter_700Bold' : 'Inter_500Medium',
          paddingBottom: 2,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        tabBarStyle: {
          position: 'absolute',
          bottom: tabBar.bottomOffset,
          left: isWide && !isWeb ? horizontalInset : 0,
          right: isWide && !isWeb ? horizontalInset : 0,
          backgroundColor: isIOS ? 'transparent' : colors.card,
          borderTopWidth: isWide ? 0 : isKid ? 2 : 1,
          borderTopColor: isKid ? `${colors.primary}44` : colors.border,
          elevation: 16,
          zIndex: 9999,
          height: tabBar.height,
          paddingBottom: tabBar.paddingBottom,
          paddingTop: 8,
          ...(isWide
            ? {
                ...(isWeb
                  ? {
                      maxWidth: 620,
                      width: '92%',
                      marginHorizontal: 'auto',
                      alignSelf: 'center',
                    }
                  : {}),
                borderRadius: wideRadius,
                borderWidth: isKid ? 2 : isParent ? 1.5 : 1,
                borderColor: isKid ? `${colors.primary}55` : `${colors.border}cc`,
                shadowColor: '#000',
                shadowOffset: { width: 0, height: 6 },
                shadowOpacity: isKid ? 0.16 : 0.22,
                shadowRadius: 18,
                overflow: 'hidden',
              }
            : {}),
        },
        tabBarBackground: () =>
          isIOS ? (
            <BlurView
              intensity={100}
              tint={isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
          ) : isWeb || isWide ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: colors.card,
                  borderRadius: isWide ? wideRadius : 0,
                },
              ]}
            />
          ) : null,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: isParent ? t('tabs.hub') : isKid ? t('tabs.quests') : t('tabs.home'),
          tabBarButtonTestID: 'tab-home',
          tabBarIcon: ({ color }) =>
            isIOS ? (
              <SymbolView name={isKid ? 'sparkles' : 'house'} tintColor={color} size={24} />
            ) : (
              <Feather name={isKid ? 'compass' : isParent ? 'grid' : 'home'} size={22} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="library"
        options={{
          title: isKid ? t('tabs.books') : t('tabs.library'),
          tabBarButtonTestID: 'tab-library',
          tabBarIcon: ({ color }) =>
            isIOS ? (
              <SymbolView name="books.vertical" tintColor={color} size={24} />
            ) : (
              <Feather name="book" size={22} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="stats"
        options={{
          title: isKid ? t('tabs.stars') : t('tabs.stats'),
          tabBarButtonTestID: 'tab-stats',
          tabBarIcon: ({ color }) =>
            isIOS ? (
              <SymbolView name={isKid ? 'star' : 'chart.bar'} tintColor={color} size={24} />
            ) : (
              <Feather name={isKid ? 'star' : 'bar-chart-2'} size={22} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: isParent ? t('tabs.family') : isKid ? t('tabs.chat') : t('tabs.coach'),
          tabBarButtonTestID: 'tab-coach',
          tabBarBadge:
            isFamily && unreadCount > 0 ? (unreadCount > 9 ? '9+' : unreadCount) : undefined,
          tabBarBadgeStyle: {
            backgroundColor: colors.primary,
            color: '#FFFDF8',
            fontSize: 10,
            fontFamily: 'Inter_600SemiBold',
          },
          tabBarIcon: ({ color }) =>
            isIOS ? (
              <SymbolView
                name={isFamily ? 'bubble.left.and.bubble.right' : 'sparkles'}
                tintColor={color}
                size={24}
              />
            ) : (
              <Feather name={isFamily ? 'message-circle' : 'zap'} size={22} color={color} />
            ),
        }}
      />

      <Tabs.Screen
        name="profile"
        options={{
          title: isKid ? t('tabs.me') : t('tabs.profile'),
          tabBarButtonTestID: 'tab-profile',
          tabBarIcon: ({ color }) =>
            isIOS ? (
              <SymbolView name="person.circle" tintColor={color} size={24} />
            ) : (
              <Feather name={isKid ? 'smile' : 'user'} size={22} color={color} />
            ),
        }}
      />
    </Tabs>
  );
}

export default function TabLayout() {
  if (Platform.OS !== 'web' && isLiquidGlassAvailable()) {
    return <NativeTabLayout />;
  }
  return <ClassicTabLayout />;
}
