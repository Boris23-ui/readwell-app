import React from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { APP_ART, type AppArtKey } from '@/constants/appArt';

interface Props {
  icon: string;
  art?: AppArtKey;
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}

function resolveDefaultArt(icon: string): AppArtKey | null {
  switch (icon) {
    case 'book':
    case 'book-open':
    case 'bookmark':
      return 'emptyBookshelf';
    case 'upload':
    case 'upload-cloud':
    case 'file-plus':
      return 'importDoc';
    case 'layers':
    case 'refresh-cw':
      return 'flashcards';
    case 'check-circle':
    case 'help-circle':
      return 'quiz';
    case 'message-circle':
      return 'owlCoach';
    default:
      return null;
  }
}

export function EmptyState({ icon, art, title, subtitle, children }: Props) {
  const colors = useColors();
  const resolvedArt = art ?? resolveDefaultArt(icon);

  return (
    <View style={styles.container}>
      {resolvedArt ? (
        <View
          style={[
            styles.artFrame,
            {
              backgroundColor: '#FFFDF8',
              borderColor: colors.border,
              shadowColor: colors.shadow,
            },
          ]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Image
            source={APP_ART[resolvedArt]}
            style={styles.artImage}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
        </View>
      ) : (
        <View
          style={[styles.iconBg, { backgroundColor: colors.muted }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Feather name={icon as any} size={32} color={colors.mutedForeground} />
        </View>
      )}
      <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>
        {title}
      </Text>
      {subtitle && (
        <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>{subtitle}</Text>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 32,
    gap: 12,
  },
  artFrame: {
    width: 112,
    height: 112,
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 6,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 4,
  },
  artImage: {
    width: '100%',
    height: '100%',
  },
  iconBg: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    fontSize: 18,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 20,
  },
});
