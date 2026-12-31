import React from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import { BADGE_ART } from '@/constants/appArt';
import { BadgeKey, BADGE_INFO } from '@/types';

interface Props {
  badgeKey: BadgeKey;
  earned?: boolean;
}

export function BadgeItem({ badgeKey, earned = true }: Props) {
  const colors = useColors();
  const { t } = useLanguage();
  const info = BADGE_INFO[badgeKey];
  const label = t(`stats.badge.${badgeKey}` as any) || info.name;
  const art = BADGE_ART?.[badgeKey];

  return (
    <View style={styles.wrapper}>
      <View
        style={[
          styles.circle,
          {
            backgroundColor: art ? '#FAF5E8' : earned ? `${info.color}20` : colors.muted,
            borderColor: earned ? info.color : colors.border,
            borderWidth: earned ? 2 : 1.5,
          },
        ]}
      >
        {art ? (
          <Image
            source={art}
            style={{ width: '100%', height: '100%', opacity: earned ? 1 : 0.36 }}
            resizeMode="cover"
          />
        ) : (
          <Feather
            name={info.icon as any}
            size={22}
            color={earned ? info.color : colors.mutedForeground}
          />
        )}
      </View>
      <Text
        style={[
          styles.name,
          { color: earned ? colors.foreground : colors.mutedForeground },
        ]}
        numberOfLines={2}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    maxWidth: 82,
    alignItems: 'center',
    gap: 6,
  },
  circle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  name: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
    textAlign: 'center',
    lineHeight: 14,
  },
});
