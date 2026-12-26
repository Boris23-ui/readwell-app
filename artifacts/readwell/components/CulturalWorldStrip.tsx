import React from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  CULTURAL_THEME_IDS,
  CULTURAL_THEMES,
  type CulturalThemeId,
} from '@/constants/culturalThemes';
import { useThemeMode } from '@/context/ThemeContext';
import { useColors } from '@/hooks/useColors';

export interface CulturalWorldStripProps {
  variant?: 'kid' | 'compact';
  horizontalPadding?: number;
  onSelectTheme?: (id: CulturalThemeId) => void;
}

export function CulturalWorldStrip({
  variant = 'compact',
  horizontalPadding = 0,
  onSelectTheme,
}: CulturalWorldStripProps) {
  const colors = useColors();
  const { culturalThemeId, setCulturalTheme } = useThemeMode();

  const handlePress = (id: CulturalThemeId) => {
    setCulturalTheme(id);
    onSelectTheme?.(id);
  };

  if (variant === 'kid') {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[
          styles.kidScroll,
          { paddingHorizontal: horizontalPadding },
        ]}
      >
        {CULTURAL_THEME_IDS.map((id) => {
          const theme = CULTURAL_THEMES[id];
          const active = id === culturalThemeId;
          return (
            <TouchableOpacity
              key={id}
              testID={`world-strip-kid-${id}`}
              onPress={() => handlePress(id)}
              activeOpacity={0.84}
              style={[
                styles.kidCard,
                {
                  backgroundColor: active ? `${theme.swatches[0]}18` : colors.card,
                  borderColor: active ? theme.swatches[0] : colors.border,
                  borderWidth: active ? 2.5 : 1.5,
                },
              ]}
            >
              <View
                style={[
                  styles.kidAvatarWrap,
                  {
                    borderColor: active ? theme.swatches[2] : `${colors.border}88`,
                  },
                ]}
              >
                <Image
                  source={theme.heroArt}
                  style={styles.kidAvatar}
                  resizeMode="cover"
                />
              </View>
              <Text
                style={[
                  styles.kidLabel,
                  { color: active ? colors.foreground : colors.mutedForeground },
                ]}
                numberOfLines={1}
              >
                {theme.shortLabel}
              </Text>
              <Text
                style={[styles.kidNative, { color: active ? theme.swatches[0] : colors.mutedForeground }]}
                numberOfLines={1}
              >
                {theme.nativeLabel}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[
        styles.compactScroll,
        { paddingHorizontal: horizontalPadding },
      ]}
    >
      {CULTURAL_THEME_IDS.map((id) => {
        const theme = CULTURAL_THEMES[id];
        const active = id === culturalThemeId;
        return (
          <TouchableOpacity
            key={id}
            testID={`world-strip-compact-${id}`}
            onPress={() => handlePress(id)}
            activeOpacity={0.82}
            style={[
              styles.compactPill,
              {
                backgroundColor: active ? `${theme.swatches[0]}1C` : colors.card,
                borderColor: active ? theme.swatches[0] : colors.border,
                borderWidth: active ? 1.5 : 1,
              },
            ]}
          >
            <Image
              source={theme.heroArt}
              style={styles.compactThumb}
              resizeMode="cover"
            />
            <Text
              style={[
                styles.compactText,
                { color: active ? colors.foreground : colors.mutedForeground },
              ]}
              numberOfLines={1}
            >
              {theme.shortLabel}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  kidScroll: {
    gap: 10,
    paddingVertical: 4,
  },
  kidCard: {
    width: 78,
    alignItems: 'center',
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 6,
    gap: 4,
  },
  kidAvatarWrap: {
    width: 50,
    height: 50,
    borderRadius: 17,
    borderWidth: 2,
    overflow: 'hidden',
    backgroundColor: '#FFFDF8',
  },
  kidAvatar: {
    width: '100%',
    height: '100%',
  },
  kidLabel: {
    fontSize: 11,
    fontFamily: 'Inter_700Bold',
  },
  kidNative: {
    fontSize: 9.5,
    fontFamily: 'Inter_600SemiBold',
    marginTop: -2,
  },
  compactScroll: {
    gap: 8,
    paddingVertical: 2,
  },
  compactPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingLeft: 4,
    paddingRight: 11,
    paddingVertical: 4,
  },
  compactThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  compactText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
});
