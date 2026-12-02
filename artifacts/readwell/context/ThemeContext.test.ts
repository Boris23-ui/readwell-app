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

import { resolveThemeScheme } from './ThemeContext';

describe('ThemeContext helpers', () => {
  it('resolves system, light, and dark preferences deterministically', () => {
    expect(resolveThemeScheme('light', 'dark')).toBe('light');
    expect(resolveThemeScheme('dark', 'light')).toBe('dark');
    expect(resolveThemeScheme('system', 'dark')).toBe('dark');
    expect(resolveThemeScheme('system', 'light')).toBe('light');
    expect(resolveThemeScheme('system', null)).toBe('light');
  });
});
