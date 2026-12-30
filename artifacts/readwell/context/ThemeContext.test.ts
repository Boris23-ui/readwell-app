import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  useColorScheme: () => 'light',
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn().mockResolvedValue(null),
    setItem: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@/constants/appArt', () => ({
  APP_ART: {},
  THEME_ART: {
    arabianWarrior: 1,
    arabianPalace: 2,
    chineseScholar: 3,
    chineseSalon: 13,
    italianInventor: 4,
    italianSalon: 14,
    japaneseSamurai: 5,
    japaneseSalon: 15,
    spanishExplorer: 6,
    spanishSalon: 16,
    frenchMusketeer: 7,
    frenchSalon: 17,
    germanKnight: 8,
    germanSalon: 18,
    portugueseNavigator: 9,
    portugueseSalon: 19,
    russianFirebird: 10,
    russianSalon: 20,
    englishStorybook: 11,
    englishSalon: 21,
    individualAtelier: 12,
  },
}));

import { resolveThemeScheme } from './ThemeContext';
import {
  CULTURAL_THEME_IDS,
  CULTURAL_THEMES,
  DEFAULT_CULTURAL_THEME_ID,
  buildRolePalette,
  resolveCulturalThemeId,
  resolveRoleBackdropArt,
  resolveRoleBackdropOpacity,
} from '@/constants/culturalThemes';

describe('ThemeContext helpers', () => {
  it('resolves system, light, and dark preferences deterministically', () => {
    expect(resolveThemeScheme('light', 'dark')).toBe('light');
    expect(resolveThemeScheme('dark', 'light')).toBe('dark');
    expect(resolveThemeScheme('system', 'dark')).toBe('dark');
    expect(resolveThemeScheme('system', 'light')).toBe('light');
    expect(resolveThemeScheme('system', null)).toBe('light');
  });

  it('registers all 10 cultural themes with valid metadata and palettes', () => {
    expect(CULTURAL_THEME_IDS).toHaveLength(10);
    expect(DEFAULT_CULTURAL_THEME_ID).toBe('arabian');
    for (const id of CULTURAL_THEME_IDS) {
      const theme = CULTURAL_THEMES[id];
      expect(theme.id).toBe(id);
      expect(theme.language.length).toBeGreaterThan(0);
      expect(theme.nativeLabel.length).toBeGreaterThan(0);
      expect(theme.artTradition.length).toBeGreaterThan(0);
      expect(theme.literaryMottoNative.length).toBeGreaterThan(0);
      expect(theme.mottoAttribution.length).toBeGreaterThan(0);
      expect(theme.swatches).toHaveLength(3);
      expect(theme.heroArt).toBeTruthy();
      expect(theme.parentBannerArt).toBeTruthy();
      expect(theme.parentBannerArt).not.toBe(theme.heroArt);
      expect(theme.light.primary).toBeTruthy();
      expect(theme.dark.primary).toBeTruthy();
    }
  });

  it('resolves language names and falls back safely to arabian', () => {
    expect(resolveCulturalThemeId('Arabic')).toBe('arabian');
    expect(resolveCulturalThemeId('chinese')).toBe('chinese');
    expect(resolveCulturalThemeId('Italian')).toBe('italian');
    expect(resolveCulturalThemeId('unknown-theme')).toBe('arabian');
    expect(resolveCulturalThemeId(null)).toBe('arabian');
  });

  it('builds distinct visual role tokens for parent, kid, and individual in light and dark modes', () => {
    for (const mode of ['light', 'dark'] as const) {
      const parent = buildRolePalette(mode, 'arabian', 'parent');
      const kid = buildRolePalette(mode, 'arabian', 'kid');
      const individual = buildRolePalette(mode, 'arabian', 'individual');

      expect(parent.roleStyle.roleBadgeLabel).toBe('FAMILY SALON');
      expect(kid.roleStyle.roleBadgeLabel).toBe('ADVENTURE QUEST');
      expect(individual.roleStyle.roleBadgeLabel).toBe('READING ATELIER');

      expect(kid.roleStyle.cardRadius).toBeGreaterThan(parent.roleStyle.cardRadius);
      expect(parent.roleStyle.cardRadius).toBeGreaterThan(individual.roleStyle.cardRadius);
      expect(kid.roleStyle.borderWidth).toBeGreaterThan(parent.roleStyle.borderWidth);
      expect(parent.roleStyle.borderWidth).toBeGreaterThan(individual.roleStyle.borderWidth);
    }
  });

  it('resolves role-specific backdrop art and surface opacities', () => {
    const arabian = CULTURAL_THEMES.arabian;
    expect(resolveRoleBackdropArt('parent', arabian)).toBe(arabian.parentBannerArt);
    expect(resolveRoleBackdropArt('kid', arabian)).toBe(arabian.heroArt);
    expect(resolveRoleBackdropArt('individual', arabian)).toBe(12);

    expect(resolveRoleBackdropOpacity('parent', false, 'hero')).toBeUndefined();
    expect(resolveRoleBackdropOpacity('individual', false, 'hero')).toBe(0.10);
    expect(resolveRoleBackdropOpacity('parent', false, 'utility')).toBe(0.10);
    expect(resolveRoleBackdropOpacity('individual', false, 'utility')).toBe(0.08);
    expect(resolveRoleBackdropOpacity('individual', true, 'utility')).toBe(0.12);
  });
});
