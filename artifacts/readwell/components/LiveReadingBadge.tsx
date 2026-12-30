import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';

const EMERALD = '#22C55E';
const EMERALD_BG = 'rgba(34, 197, 94, 0.12)';
const EMERALD_BORDER = 'rgba(34, 197, 94, 0.34)';
const EMERALD_HALO = 'rgba(34, 197, 94, 0.35)';

export interface LiveReadingBadgeProps {
  isOnline: boolean;
  isReading: boolean;
  currentBookTitle?: string | null;
  currentPage?: number | null;
  lastSeenAt?: string | null;
  compact?: boolean;
}

export interface LivePresenceDotProps {
  isOnline: boolean;
  isReading: boolean;
  size?: number;
  borderColor?: string;
}

export function formatRelativeLastSeen(lastSeenAt?: string | null): string {
  if (!lastSeenAt) return 'Offline';
  const parsed = new Date(lastSeenAt).getTime();
  if (Number.isNaN(parsed)) return 'Offline';
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return 'Offline';
}

function usePulseAnim(active: boolean) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1100,
          easing: Easing.out(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 900,
          easing: Easing.in(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [active, pulse]);

  return pulse;
}

export function LivePresenceDot({
  isOnline,
  isReading,
  size = 18,
  borderColor = '#FFFFFF',
}: LivePresenceDotProps) {
  const colors = useColors();
  const { t } = useLanguage();
  const activeReading = isOnline && isReading;
  const pulse = usePulseAnim(activeReading);

  const haloScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.65],
  });
  const haloOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 0],
  });

  if (activeReading) {
    const iconSize = Math.max(9, Math.round(size * 0.6));
    return (
      <View
        accessibilityLabel={t('presence.readingNow')}
        style={[styles.dotWrap, { width: size, height: size }]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.halo,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: EMERALD_HALO,
              transform: [{ scale: haloScale }],
              opacity: haloOpacity,
            },
          ]}
        />
        <View
          style={[
            styles.readingCircle,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: EMERALD,
              borderColor,
            },
          ]}
        >
          <Feather name="check" size={iconSize} color="#FFFFFF" />
        </View>
      </View>
    );
  }

  if (isOnline) {
    const dotSize = Math.max(10, Math.round(size * 0.72));
    return (
      <View
        accessibilityLabel={t('presence.online')}
        style={[
          styles.onlineCircle,
          {
            width: dotSize,
            height: dotSize,
            borderRadius: dotSize / 2,
            backgroundColor: EMERALD,
            borderColor,
          },
        ]}
      />
    );
  }

  const offSize = Math.max(9, Math.round(size * 0.62));
  return (
    <View
      accessibilityLabel={t('presence.offline')}
      style={[
        styles.offlineCircle,
        {
          width: offSize,
          height: offSize,
          borderRadius: offSize / 2,
          backgroundColor: colors.mutedForeground,
          borderColor,
        },
      ]}
    />
  );
}

export function LiveReadingBadge({
  isOnline,
  isReading,
  currentBookTitle,
  currentPage,
  lastSeenAt,
  compact = false,
}: LiveReadingBadgeProps) {
  const colors = useColors();
  const { t } = useLanguage();
  const activeReading = isOnline && isReading;

  const formatLocalizedLastSeen = (iso?: string | null): string => {
    if (!iso) return t('presence.offline');
    const parsed = new Date(iso).getTime();
    if (Number.isNaN(parsed)) return t('presence.offline');
    const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
    if (diffSec < 60) return t('presence.justNow');
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t('presence.minsAgo', { n: diffMin });
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return t('presence.hoursAgo', { n: diffHr });
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return t('presence.daysAgo', { n: diffDay });
    return t('presence.offline');
  };
  const pulse = usePulseAnim(activeReading);

  const haloScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.55],
  });
  const haloOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.5, 0],
  });

  if (activeReading) {
    const cleanTitle = (currentBookTitle || '').trim();
    const pageSuffix =
      typeof currentPage === 'number' && Number.isFinite(currentPage) && currentPage > 0
        ? ` · p. ${currentPage}`
        : '';

    return (
      <View
        style={[
          styles.badge,
          compact && styles.badgeCompact,
          {
            backgroundColor: EMERALD_BG,
            borderColor: EMERALD_BORDER,
          },
        ]}
      >
        <View style={styles.checkWrap}>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.halo,
              {
                width: compact ? 14 : 16,
                height: compact ? 14 : 16,
                borderRadius: 8,
                backgroundColor: EMERALD_HALO,
                transform: [{ scale: haloScale }],
                opacity: haloOpacity,
              },
            ]}
          />
          <View
            style={[
              styles.inlineCheckCircle,
              compact && { width: 14, height: 14, borderRadius: 7 },
            ]}
          >
            <Feather name="check" size={compact ? 9 : 10} color="#FFFFFF" />
          </View>
        </View>

        <Text
          style={[
            styles.badgeText,
            compact && styles.badgeTextCompact,
            { color: '#15803D' },
          ]}
          numberOfLines={1}
        >
          {t('presence.readingNow')}
          {!compact && cleanTitle ? ` · ${cleanTitle}${pageSuffix}` : ''}
        </Text>
      </View>
    );
  }

  if (isOnline) {
    return (
      <View
        style={[
          styles.badge,
          compact && styles.badgeCompact,
          {
            backgroundColor: EMERALD_BG,
            borderColor: EMERALD_BORDER,
          },
        ]}
      >
        <View style={styles.inlineEmeraldDot} />
        <Text
          style={[
            styles.badgeText,
            compact && styles.badgeTextCompact,
            { color: '#15803D' },
          ]}
          numberOfLines={1}
        >
          {t('presence.online')}
        </Text>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.badge,
        compact && styles.badgeCompact,
        {
          backgroundColor: colors.muted,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={[styles.inlineMutedDot, { backgroundColor: colors.mutedForeground }]} />
      <Text
        style={[
          styles.badgeText,
          compact && styles.badgeTextCompact,
          { color: colors.mutedForeground },
        ]}
        numberOfLines={1}
      >
        {formatLocalizedLastSeen(lastSeenAt)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  dotWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  halo: {
    position: 'absolute',
  },
  readingCircle: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  onlineCircle: {
    borderWidth: 2,
  },
  offlineCircle: {
    borderWidth: 2,
    opacity: 0.6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '100%',
  },
  badgeCompact: {
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  checkWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineCheckCircle: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: EMERALD,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineEmeraldDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: EMERALD,
  },
  inlineMutedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    opacity: 0.6,
  },
  badgeText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    flexShrink: 1,
  },
  badgeTextCompact: {
    fontSize: 11,
  },
});
