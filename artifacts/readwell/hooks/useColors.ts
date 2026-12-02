import colors from '@/constants/colors';
import { useThemeMode } from '@/context/ThemeContext';

/**
 * Returns the design tokens for the current color scheme (respecting user
 * Light / Dark / System preference from ThemeContext).
 */
export function useColors() {
  const { isDark } = useThemeMode();
  const palette =
    isDark && 'dark' in colors
      ? (colors as { dark: typeof colors.light }).dark
      : colors.light;
  return {
    ...palette,
    radius: colors.radius,
    radiusLarge: colors.radiusLarge,
    radiusPill: colors.radiusPill,
    radiusSmall: colors.radiusSmall,
  };
}
