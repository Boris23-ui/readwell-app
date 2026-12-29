import {
  APP_LANGUAGES,
  APP_LANGUAGE_CODES,
  DEFAULT_APP_LANGUAGE,
  THEME_TO_LANGUAGE_CODE,
  resolveAppLanguage,
  resolveLanguageForCulturalTheme,
  tryResolveAppLanguage,
  type AppLanguageCode,
  type AppLanguageMeta,
} from './languages';
import { EN_TRANSLATIONS, type TranslationKey } from './locales/en';
import {
  DE_TRANSLATIONS,
  ES_TRANSLATIONS,
  FR_TRANSLATIONS,
  IT_TRANSLATIONS,
  PT_TRANSLATIONS,
} from './locales/european';
import {
  AR_TRANSLATIONS,
  JA_TRANSLATIONS,
  RU_TRANSLATIONS,
  ZH_TRANSLATIONS,
} from './locales/global';

export const TRANSLATIONS: Record<AppLanguageCode, Record<TranslationKey, string>> = {
  en: EN_TRANSLATIONS,
  es: ES_TRANSLATIONS,
  fr: FR_TRANSLATIONS,
  de: DE_TRANSLATIONS,
  it: IT_TRANSLATIONS,
  pt: PT_TRANSLATIONS,
  ru: RU_TRANSLATIONS,
  ar: AR_TRANSLATIONS,
  zh: ZH_TRANSLATIONS,
  ja: JA_TRANSLATIONS,
};

export function translate(
  lang: AppLanguageCode,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const table = TRANSLATIONS[lang] ?? EN_TRANSLATIONS;
  const template = table[key] ?? EN_TRANSLATIONS[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => {
    const val = vars[name];
    return val === undefined || val === null ? match : String(val);
  });
}

export {
  APP_LANGUAGES,
  APP_LANGUAGE_CODES,
  DEFAULT_APP_LANGUAGE,
  EN_TRANSLATIONS,
  THEME_TO_LANGUAGE_CODE,
  resolveAppLanguage,
  resolveLanguageForCulturalTheme,
  tryResolveAppLanguage,
  type AppLanguageCode,
  type AppLanguageMeta,
  type TranslationKey,
};
