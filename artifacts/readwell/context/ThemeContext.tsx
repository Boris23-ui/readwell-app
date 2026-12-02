import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_MODE_STORAGE_KEY = '@readwell/theme-mode';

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
}

const ThemeContext = createContext<ThemeContextType>({
  themePreference: 'system',
  resolvedTheme: 'light',
  isDark: false,
  setThemePreference: async () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system');

  useEffect(() => {
    AsyncStorage.getItem(THEME_MODE_STORAGE_KEY)
      .then((val) => {
        if (val === 'system' || val === 'light' || val === 'dark') {
          setThemePreferenceState(val);
        }
      })
      .catch(() => {});
  }, []);

  const setThemePreference = useCallback(async (mode: ThemePreference) => {
    setThemePreferenceState(mode);
    await AsyncStorage.setItem(THEME_MODE_STORAGE_KEY, mode).catch(() => {});
  }, []);

  const resolvedTheme = resolveThemeScheme(themePreference, systemScheme);

  return (
    <ThemeContext.Provider
      value={{
        themePreference,
        resolvedTheme,
        isDark: resolvedTheme === 'dark',
        setThemePreference,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useThemeMode() {
  return useContext(ThemeContext);
}
