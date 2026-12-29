import type { CulturalThemeId } from '@/constants/culturalThemes';

export type AppLanguageCode =
  | 'en'
  | 'es'
  | 'fr'
  | 'de'
  | 'it'
  | 'pt'
  | 'ru'
  | 'ar'
  | 'zh'
  | 'ja';

export const DEFAULT_APP_LANGUAGE: AppLanguageCode = 'en';

export const APP_LANGUAGE_CODES: readonly AppLanguageCode[] = [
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
];

export interface AppLanguageMeta {
  code: AppLanguageCode;
  englishName: string;
  nativeLabel: string;
  locale: string;
  isRTL: boolean;
  culturalThemeId: CulturalThemeId;
}

export const APP_LANGUAGES: Record<AppLanguageCode, AppLanguageMeta> = {
  en: {
    code: 'en',
    englishName: 'English',
    nativeLabel: 'English',
    locale: 'en-US',
    isRTL: false,
    culturalThemeId: 'english',
  },
  es: {
    code: 'es',
    englishName: 'Spanish',
    nativeLabel: 'Español',
    locale: 'es-ES',
    isRTL: false,
    culturalThemeId: 'spanish',
  },
  fr: {
    code: 'fr',
    englishName: 'French',
    nativeLabel: 'Français',
    locale: 'fr-FR',
    isRTL: false,
    culturalThemeId: 'french',
  },
  de: {
    code: 'de',
    englishName: 'German',
    nativeLabel: 'Deutsch',
    locale: 'de-DE',
    isRTL: false,
    culturalThemeId: 'german',
  },
  it: {
    code: 'it',
    englishName: 'Italian',
    nativeLabel: 'Italiano',
    locale: 'it-IT',
    isRTL: false,
    culturalThemeId: 'italian',
  },
  pt: {
    code: 'pt',
    englishName: 'Portuguese',
    nativeLabel: 'Português',
    locale: 'pt-BR',
    isRTL: false,
    culturalThemeId: 'portuguese',
  },
  ru: {
    code: 'ru',
    englishName: 'Russian',
    nativeLabel: 'Русский',
    locale: 'ru-RU',
    isRTL: false,
    culturalThemeId: 'russian',
  },
  ar: {
    code: 'ar',
    englishName: 'Arabic',
    nativeLabel: 'العربية',
    locale: 'ar',
    isRTL: true,
    culturalThemeId: 'arabian',
  },
  zh: {
    code: 'zh',
    englishName: 'Chinese',
    nativeLabel: '中文',
    locale: 'zh-CN',
    isRTL: false,
    culturalThemeId: 'chinese',
  },
  ja: {
    code: 'ja',
    englishName: 'Japanese',
    nativeLabel: '日本語',
    locale: 'ja-JP',
    isRTL: false,
    culturalThemeId: 'japanese',
  },
};

const ALIAS_TO_CODE: Record<string, AppLanguageCode> = {
  // Exact ISO codes
  en: 'en',
  es: 'es',
  fr: 'fr',
  de: 'de',
  it: 'it',
  pt: 'pt',
  ru: 'ru',
  ar: 'ar',
  zh: 'zh',
  ja: 'ja',
  // English names & aliases
  english: 'en',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
  russian: 'ru',
  arabic: 'ar',
  arabian: 'ar',
  chinese: 'zh',
  mandarin: 'zh',
  japanese: 'ja',
  // Native labels (lowercased)
  'español': 'es',
  espanol: 'es',
  'français': 'fr',
  francais: 'fr',
  deutsch: 'de',
  italiano: 'it',
  'português': 'pt',
  portugues: 'pt',
  'русский': 'ru',
  'العربية': 'ar',
  '中文': 'zh',
  '日本語': 'ja',
  // Alternative BCP-47 prefixes
  jp: 'ja',
  cn: 'zh',
};

export function tryResolveAppLanguage(raw: unknown): AppLanguageCode | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  const direct = ALIAS_TO_CODE[trimmed];
  if (direct) return direct;

  // Match BCP-47 tags like "es-MX", "pt_BR", "zh-Hans", "en-GB"
  const primary = trimmed.split(/[-_]/)[0];
  if (primary && ALIAS_TO_CODE[primary]) {
    return ALIAS_TO_CODE[primary];
  }

  return null;
}

export function resolveAppLanguage(raw: unknown): AppLanguageCode {
  return tryResolveAppLanguage(raw) ?? DEFAULT_APP_LANGUAGE;
}

export const THEME_TO_LANGUAGE_CODE: Record<CulturalThemeId, AppLanguageCode> = {
  english: 'en',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  italian: 'it',
  portuguese: 'pt',
  russian: 'ru',
  arabian: 'ar',
  chinese: 'zh',
  japanese: 'ja',
};

export function resolveLanguageForCulturalTheme(
  themeId: CulturalThemeId,
): AppLanguageCode {
  return THEME_TO_LANGUAGE_CODE[themeId] ?? DEFAULT_APP_LANGUAGE;
}
