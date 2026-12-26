import React, { useEffect } from 'react';
import { type ImageSourcePropType, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useColors } from '@/hooks/useColors';
import { useThemeMode } from '@/context/ThemeContext';

export interface AmbientArtBackdropProps {
  source: ImageSourcePropType;
  height?: number;
  opacity?: number;
}

/**
 * Slow, translucent Ken Burns cultural art layer that gently zooms and drifts
 * behind the header, then dissolves seamlessly into the page background.
 */
export function AmbientArtBackdrop({
  source,
  height = 480,
  opacity,
}: AmbientArtBackdropProps) {
  const colors = useColors();
  const { isDark } = useThemeMode();
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);

  const resolvedOpacity = opacity ?? (isDark ? 0.18 : 0.13);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(progress);
      progress.value = 0;
      return;
    }
    progress.value = 0;
    progress.value = withRepeat(
      withTiming(1, {
        duration: 28000,
        easing: Easing.inOut(Easing.sin),
      }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [progress, reduceMotion, source]);

  const animatedStyle = useAnimatedStyle(() => {
    if (reduceMotion) {
      return {
        transform: [{ scale: 1.06 }],
      };
    }
    return {
      transform: [
        { scale: interpolate(progress.value, [0, 1], [1.04, 1.14]) },
        { translateX: interpolate(progress.value, [0, 1], [-14, 14]) },
        { translateY: interpolate(progress.value, [0, 1], [-8, 8]) },
      ],
    };
  }, [reduceMotion]);

  return (
    <View
      pointerEvents="none"
      style={[
        styles.root,
        {
          height,
        },
      ]}
    >
      <Animated.Image
        key={String(source)}
        testID="ambient-backdrop-image"
        source={source}
        resizeMode="cover"
        entering={FadeIn.duration(1200)}
        style={[
          styles.image,
          { opacity: resolvedOpacity },
          animatedStyle,
        ]}
      />
      <LinearGradient
        colors={[`${colors.background}00`, colors.background]}
        locations={[0.3, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
