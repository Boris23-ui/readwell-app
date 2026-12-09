import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { APP_ART } from '@/constants/appArt';

export interface OwlMascotProps {
  size?: number;
  variant?: 'default' | 'reading' | 'happy';
}

export function OwlMascot({ size = 28, variant = 'default' }: OwlMascotProps) {
  const numericSize = Number.isFinite(size) && size > 0 ? size : 28;
  const borderColor =
    variant === 'happy'
      ? 'rgba(106, 152, 98, 0.45)'
      : variant === 'reading'
        ? 'rgba(232, 196, 107, 0.55)'
        : 'rgba(207, 109, 77, 0.35)';

  return (
    <View
      style={[
        styles.frame,
        {
          width: numericSize,
          height: numericSize,
          borderRadius: numericSize / 2,
          borderColor,
          borderWidth: numericSize >= 36 ? 1.5 : 1,
        },
      ]}
    >
      <Image
        source={APP_ART.owlCoach}
        style={{
          width: numericSize,
          height: numericSize,
          borderRadius: numericSize / 2,
        }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    backgroundColor: '#FFFDF8',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
