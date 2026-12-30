import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  APP_LANGUAGES,
  DEFAULT_APP_LANGUAGE,
  resolveAppLanguage,
  translate,
  tryResolveAppLanguage,
  type AppLanguageCode,
  type AppLanguageMeta,
  type TranslationKey,
} from '@/i18n';
import { useThemeMode } from './ThemeContext';

export const APP_LANGUAGE_STORAGE_KEY = '@readwell/app-language';

export interface SetLanguageOptions {
  syncCulturalTheme?: boolean;
}

export interface LanguageContextType {
  language: AppLanguageCode;
  languageMeta: AppLanguageMeta;
  isRTL: boolean;
  hasExplicitChoice: boolean;
  setLanguage: (code: AppLanguageCode, opts?: SetLanguageOptions) => Promise<void>;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextType>({
  language: DEFAULT_APP_LANGUAGE,
  languageMeta: APP_LANGUAGES[DEFAULT_APP_LANGUAGE],
  isRTL: false,
  hasExplicitChoice: false,
  setLanguage: async () => {},
  t: (key, vars) => translate(DEFAULT_APP_LANGUAGE, key, vars),
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const { setCulturalTheme } = useThemeMode();
  const [language, setLanguageState] = useState<AppLanguageCode>(DEFAULT_APP_LANGUAGE);
  const [hasExplicitChoice, setHasExplicitChoice] = useState(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(APP_LANGUAGE_STORAGE_KEY)
      .then((saved) => {
        if (!active || !saved) return;
        const resolved = tryResolveAppLanguage(saved);
        if (resolved) {
          setLanguageState(resolved);
          setHasExplicitChoice(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = language;
      document.documentElement.dir = APP_LANGUAGES[language].isRTL ? 'rtl' : 'ltr';
    }
  }, [language]);

  const setLanguage = useCallback(
    async (code: AppLanguageCode, opts?: SetLanguageOptions) => {
      const safeCode = resolveAppLanguage(code);
      setLanguageState(safeCode);
      setHasExplicitChoice(true);
      await AsyncStorage.setItem(APP_LANGUAGE_STORAGE_KEY, safeCode).catch(() => {});
      const shouldSyncTheme = opts?.syncCulturalTheme ?? true;
      if (shouldSyncTheme) {
        await setCulturalTheme(APP_LANGUAGES[safeCode].culturalThemeId);
      }
    },
    [setCulturalTheme],
  );

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) =>
      translate(language, key, vars),
    [language],
  );

  const languageMeta = APP_LANGUAGES[language];

  return (
    <LanguageContext.Provider
      value={{
        language,
        languageMeta,
        isRTL: languageMeta.isRTL,
        hasExplicitChoice,
        setLanguage,
        t,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
