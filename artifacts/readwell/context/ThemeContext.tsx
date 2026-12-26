import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CULTURAL_THEMES,
  DEFAULT_CULTURAL_THEME_ID,
  resolveCulturalThemeId,
  type CulturalThemeConfig,
  type CulturalThemeId,
} from '@/constants/culturalThemes';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_MODE_STORAGE_KEY = '@readwell/theme-mode';
export const CULTURAL_THEME_STORAGE_KEY = '@readwell/cultural-theme';

export function resolveThemeScheme(
  preference: ThemePreference,
  systemScheme: 'light' | 'dark' | null | undefined,
): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemScheme === 'dark' ? 'dark' : 'light';
}

interface ThemeContextType {
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  setThemePreference: (mode: ThemePreference) => Promise<void>;
  culturalThemeId: CulturalThemeId;
  culturalTheme: CulturalThemeConfig;
  setCulturalTheme: (id: CulturalThemeId) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextType>({
  themePreference: 'system',
  resolvedTheme: 'light',
  isDark: false,
  setThemePreference: async () => {},
  culturalThemeId: DEFAULT_CULTURAL_THEME_ID,
  culturalTheme: CULTURAL_THEMES[DEFAULT_CULTURAL_THEME_ID],
  setCulturalTheme: async () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system');
  const [culturalThemeId, setCulturalThemeIdState] = useState<CulturalThemeId>(
    DEFAULT_CULTURAL_THEME_ID,
  );

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem(THEME_MODE_STORAGE_KEY).catch(() => null),
      AsyncStorage.getItem(CULTURAL_THEME_STORAGE_KEY).catch(() => null),
    ]).then(([modeVal, cultureVal]) => {
      if (modeVal === 'system' || modeVal === 'light' || modeVal === 'dark') {
        setThemePreferenceState(modeVal);
      }
      if (cultureVal) {
        setCulturalThemeIdState(resolveCulturalThemeId(cultureVal));
      }
    });
  }, []);

  const setThemePreference = useCallback(async (mode: ThemePreference) => {
    setThemePreferenceState(mode);
    await AsyncStorage.setItem(THEME_MODE_STORAGE_KEY, mode).catch(() => {});
  }, []);

  const setCulturalTheme = useCallback(async (id: CulturalThemeId) => {
    const safeId = resolveCulturalThemeId(id);
    setCulturalThemeIdState(safeId);
    await AsyncStorage.setItem(CULTURAL_THEME_STORAGE_KEY, safeId).catch(() => {});
  }, []);

  const resolvedTheme = resolveThemeScheme(themePreference, systemScheme);
  const culturalTheme = CULTURAL_THEMES[culturalThemeId];

  return (
    <ThemeContext.Provider
      value={{
        themePreference,
        resolvedTheme,
        isDark: resolvedTheme === 'dark',
        setThemePreference,
        culturalThemeId,
        culturalTheme,
        setCulturalTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useThemeMode() {
  return useContext(ThemeContext);
}
