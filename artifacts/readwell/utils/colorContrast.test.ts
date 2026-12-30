import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: any) => styles, hairlineWidth: 1 },
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  TouchableOpacity: 'TouchableOpacity',
}));

vi.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));
vi.mock('expo-haptics', () => ({ selectionAsync: vi.fn() }));
vi.mock('@/context/LanguageContext', () => ({ useLanguage: () => ({ t: (k: string) => k, isRTL: false }) }));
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

import { CULTURAL_THEME_IDS, buildRolePalette } from '@/constants/culturalThemes';
import { PAPER_PALETTES } from '@/components/BookPageView';
import {
  containsRTLScript,
  contrastRatio,
  ensureReadableAccent,
  extractDefineableWords,
  readableTextOnFill,
} from './colorContrast';

describe('colorContrast & RTL helpers', () => {
  it('computes accurate WCAG 2.1 contrast ratios', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 2);
    expect(contrastRatio('#1F1C18', '#FFFDF8')).toBeGreaterThan(15);
  });

  it('lifts dark accents on dark cards and darkens pale accents on light paper to >= 4.5:1', () => {
    const lifted = ensureReadableAccent('#1E2130', '#182433', 4.5);
    expect(contrastRatio(lifted, '#182433')).toBeGreaterThanOrEqual(4.5);

    const darkened = ensureReadableAccent('#F0C75E', '#FCF9F2', 4.5);
    expect(contrastRatio(darkened, '#FCF9F2')).toBeGreaterThanOrEqual(4.5);

    // Already readable accent is preserved unchanged
    expect(ensureReadableAccent('#FFFFFF', '#182433', 4.5)).toBe('#FFFFFF');
  });

  it('picks readable text color on light and dark fills', () => {
    expect(readableTextOnFill('#E8C46B')).toBe('#1F1C18');
    expect(readableTextOnFill('#0E7C7B')).toBe('#FFFFFF');
    expect(readableTextOnFill('#1E2130')).toBe('#FFFFFF');
  });

  it('detects RTL scripts accurately', () => {
    expect(containsRTLScript('خير جليس في الزمان كتاب')).toBe(true);
    expect(containsRTLScript('Chapter 1 — الكتاب')).toBe(true);
    expect(containsRTLScript('The Lantern of Baghdad')).toBe(false);
    expect(containsRTLScript('读书破万卷')).toBe(false);
    expect(containsRTLScript('')).toBe(false);
  });

  it('extracts defineable words across Arabic, Russian, French, Chinese, and English', () => {
    expect(extractDefineableWords('خير جليس في الزمان كتاب!')).toEqual(['خير', 'جليس', 'الزمان', 'كتاب']);
    expect(extractDefineableWords('Чтение — вот лучшее учение.')).toEqual(['Чтение', 'вот', 'лучшее', 'учение']);
    expect(extractDefineableWords('On ne voit bien qu’avec le cœur.')).toContain('cœur');
    expect(extractDefineableWords('读书 破万卷，下笔如有神。')).toEqual(['读书', '破万卷', '下笔如有神']);
    expect(extractDefineableWords('Curiosity wires lasting memory.')).toEqual(['Curiosity', 'wires', 'lasting', 'memory']);
  });

  it('satisfies WCAG AA/AAA contrast across all 10 cultural worlds x light/dark x 3 roles', () => {
    const violations: string[] = [];
    for (const id of CULTURAL_THEME_IDS) {
      for (const mode of ['light', 'dark'] as const) {
        for (const role of ['parent', 'kid', 'individual'] as const) {
          const p = buildRolePalette(mode, id, role);
          const tag = `${id}.${mode}.${role}`;
          const checks: Array<[string, string, string, number]> = [
            ['foreground/background', p.foreground, p.background, 7.0],
            ['cardForeground/card', p.cardForeground, p.card, 7.0],
            ['mutedForeground/background', p.mutedForeground, p.background, 4.5],
            ['mutedForeground/card', p.mutedForeground, p.card, 4.5],
            ['mutedForeground/cardFelt', p.mutedForeground, p.cardFelt, 4.5],
            ['primary/card', p.primary, p.card, 4.5],
            ['accent/card', p.accent, p.card, 4.5],
            ['honeyDeep/card', p.honeyDeep, p.card, 4.5],
            ['sageDeep/card', p.sageDeep, p.card, 4.5],
            ['slateDeep/card', p.slateDeep, p.card, 4.5],
            ['terracotta/card', p.terracotta, p.card, 4.5],
            ['destructive/card', p.destructive, p.card, 4.5],
          ];
          for (const [label, fg, bg, minR] of checks) {
            const ratio = contrastRatio(fg, bg);
            if (ratio < minR) {
              violations.push(`${tag} ${label}: ${fg} on ${bg} = ${ratio.toFixed(2)} (< ${minR})`);
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('satisfies high reading contrast across all 3 Paper palettes (paper, sepia, night)', () => {
    for (const key of ['paper', 'sepia', 'night'] as const) {
      const p = PAPER_PALETTES[key];
      expect(contrastRatio(p.ink, p.pageBg), `${key} ink/pageBg`).toBeGreaterThanOrEqual(10.0);
      expect(contrastRatio(p.secondaryInk, p.pageBg), `${key} secondaryInk/pageBg`).toBeGreaterThanOrEqual(7.0);
      expect(contrastRatio(p.mutedInk, p.pageBg), `${key} mutedInk/pageBg`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
