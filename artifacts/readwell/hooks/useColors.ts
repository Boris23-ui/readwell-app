import colors from '@/constants/colors';
import { buildRolePalette } from '@/constants/culturalThemes';
import { useThemeMode } from '@/context/ThemeContext';
import { useFamily } from '@/context/FamilyContext';

/**
 * Returns the design tokens for the current color scheme, active cultural
 * world theme (Arabian, Chinese, Italian, etc.), and active user role
 * (Parent Salon / Kid Adventure Quest / Individual Reading Atelier).
 */
export function useColors() {
  const { resolvedTheme, culturalThemeId, culturalTheme } = useThemeMode();
  const { effectiveRole } = useFamily();
  const palette = buildRolePalette(resolvedTheme, culturalThemeId, effectiveRole);

  return {
    ...palette,
    radius: palette.roleStyle.cardRadius,
    radiusLarge: palette.roleStyle.heroRadius,
    radiusPill: colors.radiusPill,
    radiusSmall: colors.radiusSmall,
    culturalTheme,
  };
}
