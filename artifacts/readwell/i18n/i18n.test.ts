import { describe, expect, it } from 'vitest';
import {
  APP_LANGUAGES,
  APP_LANGUAGE_CODES,
  DEFAULT_APP_LANGUAGE,
  EN_TRANSLATIONS,
  THEME_TO_LANGUAGE_CODE,
  TRANSLATIONS,
  resolveAppLanguage,
  resolveLanguageForCulturalTheme,
  translate,
  tryResolveAppLanguage,
  type TranslationKey,
} from './index';

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{[a-zA-Z0-9_]+\}/g);
  return matches ? Array.from(new Set(matches)).sort() : [];
}

describe('i18n module', () => {
  it('registers all 10 major languages with English as default', () => {
    expect(DEFAULT_APP_LANGUAGE).toBe('en');
    expect(APP_LANGUAGE_CODES).toEqual([
      'en',
      'es',
      'fr',
      'de',
      'it',
      'pt',
      'ru',
      'ar',
      'zh',
      'ja',
    ]);
    for (const code of APP_LANGUAGE_CODES) {
      const meta = APP_LANGUAGES[code];
      expect(meta.code).toBe(code);
      expect(meta.englishName.trim().length).toBeGreaterThan(0);
      expect(meta.nativeLabel.trim().length).toBeGreaterThan(0);
      expect(meta.locale.trim().length).toBeGreaterThan(0);
      expect(meta.culturalThemeId.trim().length).toBeGreaterThan(0);
      expect(TRANSLATIONS[code]).toBeTruthy();
    }
    expect(APP_LANGUAGES.ar.isRTL).toBe(true);
    expect(APP_LANGUAGES.en.isRTL).toBe(false);
  });

  it('has complete non-empty translations and matching placeholders across all 10 locales', () => {
    const keys = Object.keys(EN_TRANSLATIONS) as TranslationKey[];
    expect(keys.length).toBeGreaterThan(700);

    for (const code of APP_LANGUAGE_CODES) {
      const table = TRANSLATIONS[code];
      for (const key of keys) {
        const value = table[key];
        expect(typeof value, `Missing ${code}.${key}`).toBe('string');
        expect(value.trim().length, `Empty ${code}.${key}`).toBeGreaterThan(0);
        expect(value, `Replacement char in ${code}.${key}`).not.toContain('\uFFFD');

        const expectedVars = extractPlaceholders(EN_TRANSLATIONS[key]);
        const actualVars = extractPlaceholders(value);
        expect(actualVars, `Placeholder mismatch in ${code}.${key}`).toEqual(expectedVars);
      }
    }

    // Quality spot-checks across locales
    expect(translate('ru', 'lang.applyLanguage', { language: 'Русский' })).toBe('Продолжить (Русский)');
    expect(translate('ru', 'common.upgrade')).not.toBe('Pro');
    expect(translate('it', 'onboarding.under18')).toBe('Meno di 18');
    expect(translate('ar', 'theme.modalTitle')).toBe('السمات الثقافية والأبطال');
    expect(translate('ja', 'coach.title')).toBe('Lire コーチ');
    expect(translate('zh', 'tokens.title')).toBe('购买阅读代币');
  });

  it('interpolates variables and resolves aliases accurately', () => {
    expect(translate('en', 'lang.applyLanguage', { language: 'English' })).toBe(
      'Continue in English',
    );
    expect(translate('es', 'lang.applyLanguage', { language: 'Español' })).toBe(
      'Continuar en Español',
    );
    expect(translate('ja', 'home.pageOf', { current: 2, total: 10 })).toBe('2 / 10 ページ');

    expect(tryResolveAppLanguage('es-MX')).toBe('es');
    expect(tryResolveAppLanguage('pt_BR')).toBe('pt');
    expect(tryResolveAppLanguage('zh-Hans')).toBe('zh');
    expect(tryResolveAppLanguage('Arabic')).toBe('ar');
    expect(tryResolveAppLanguage('arabian')).toBe('ar');
    expect(tryResolveAppLanguage('Mandarin')).toBe('zh');
    expect(tryResolveAppLanguage('Español')).toBe('es');
    expect(tryResolveAppLanguage('日本語')).toBe('ja');
    expect(tryResolveAppLanguage('unknown-lang')).toBeNull();
    expect(resolveAppLanguage('unknown-lang')).toBe('en');
    expect(resolveAppLanguage(null)).toBe('en');
  });

  it('preserves key English E2E contract strings', () => {
    expect(EN_TRANSLATIONS['auth.continueAsGuest']).toBe('Continue as Guest Reader');
    expect(EN_TRANSLATIONS['auth.signInEmailPassword']).toBe('Sign in with Email & Password');
    expect(EN_TRANSLATIONS['auth.logIn']).toBe('Log In');
    expect(EN_TRANSLATIONS['auth.signUp']).toBe('Sign Up');
    expect(EN_TRANSLATIONS['onboarding.whatShouldWeCallYou']).toBe('What should we call you?');
    expect(EN_TRANSLATIONS['onboarding.yourNamePlaceholder']).toBe('Your name');
    expect(EN_TRANSLATIONS['onboarding.describeReadingTitle']).toBe(
      'How would you describe your reading?',
    );
    expect(EN_TRANSLATIONS['onboarding.dailyGoalTitle']).toBe('Set your daily reading goal');
    expect(EN_TRANSLATIONS['onboarding.enjoyReadingTitle']).toBe('What do you enjoy reading?');
    expect(EN_TRANSLATIONS['onboarding.startReading']).toBe('Start Reading');
    expect(EN_TRANSLATIONS['home.startHabitTitle']).toBe('Start your daily reading habit');
    expect(EN_TRANSLATIONS['home.tryStarterRead']).toBe('Try Starter Read');
    expect(EN_TRANSLATIONS['reader.finishedReadingPage']).toBe("I've finished reading this page");
    expect(EN_TRANSLATIONS['reader.simplifySection']).toBe('Simplify Section');
    expect(EN_TRANSLATIONS['import.addBtn']).toBe('Add');
  });

  it('maps all 10 languages and all 10 cultural themes in a 1-to-1 bijection', () => {
    const themeKeys = Object.keys(THEME_TO_LANGUAGE_CODE);
    expect(themeKeys).toHaveLength(10);
    expect(new Set(Object.values(THEME_TO_LANGUAGE_CODE)).size).toBe(10);

    for (const code of APP_LANGUAGE_CODES) {
      const themeId = APP_LANGUAGES[code].culturalThemeId;
      expect(resolveLanguageForCulturalTheme(themeId)).toBe(code);
      expect(THEME_TO_LANGUAGE_CODE[themeId]).toBe(code);
    }
  });
});
