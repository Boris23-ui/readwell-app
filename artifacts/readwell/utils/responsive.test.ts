import { describe, expect, it } from 'vitest';
import { getDeviceClass, getLayoutMetrics, getTabBarMetrics } from './responsive';

describe('getDeviceClass', () => {
  it('classifies phones, tablets and desktops by window width', () => {
    expect(getDeviceClass(320)).toBe('phone');
    expect(getDeviceClass(767)).toBe('phone');
    expect(getDeviceClass(768)).toBe('tablet');
    expect(getDeviceClass(1024)).toBe('tablet');
    expect(getDeviceClass(1240)).toBe('desktop');
  });
});

describe('getLayoutMetrics', () => {
  it('adapts padding, grid columns, and max width across Android/iOS phones, iPads, and desktop', () => {
    expect(getLayoutMetrics(360)).toMatchObject({
      deviceClass: 'phone',
      isCompactPhone: true,
      isTablet: false,
      horizontalPadding: 16,
      gridColumns: 1,
      maxContentWidth: 860,
    });

    expect(getLayoutMetrics(390)).toMatchObject({
      deviceClass: 'phone',
      isCompactPhone: false,
      isTablet: false,
      horizontalPadding: 20,
      gridColumns: 1,
    });

    expect(getLayoutMetrics(768)).toMatchObject({
      deviceClass: 'tablet',
      isCompactPhone: false,
      isTablet: true,
      horizontalPadding: 28,
      gridColumns: 2,
      maxContentWidth: 860,
    });

    expect(getLayoutMetrics(1024)).toMatchObject({
      deviceClass: 'tablet',
      isTablet: true,
      horizontalPadding: 28,
      gridColumns: 2,
      maxContentWidth: 860,
    });

    expect(getLayoutMetrics(1440)).toMatchObject({
      deviceClass: 'desktop',
      isTablet: true,
      isDesktop: true,
      horizontalPadding: 28,
      gridColumns: 2,
      maxContentWidth: 1140,
    });
  });
});

describe('getTabBarMetrics', () => {
  it('keeps the existing web layout for narrow and wide windows', () => {
    const narrow = getTabBarMetrics({ platform: 'web', width: 400, bottomInset: 0 });
    expect(narrow).toMatchObject({ floating: false, height: 74, paddingBottom: 10, bottomOffset: 0 });

    const wide = getTabBarMetrics({ platform: 'web', width: 1000, bottomInset: 0 });
    expect(wide).toMatchObject({ floating: true, height: 74, bottomOffset: 14, clearance: 98 });
  });

  it('extends the Android bar under the system navigation area (edge-to-edge)', () => {
    const noInset = getTabBarMetrics({ platform: 'android', width: 400, bottomInset: 0 });
    expect(noInset).toMatchObject({ height: 68, paddingBottom: 10 });

    const buttonNav = getTabBarMetrics({ platform: 'android', width: 400, bottomInset: 48 });
    expect(buttonNav.paddingBottom).toBe(48);
    expect(buttonNav.height).toBe(106);
    expect(buttonNav.clearance).toBe(106);
  });

  it('respects the iOS home indicator inset', () => {
    const m = getTabBarMetrics({ platform: 'ios', width: 390, bottomInset: 34 });
    expect(m.paddingBottom).toBe(34);
    expect(m.height).toBe(92);
  });

  it('floats the bar above the home indicator on native tablets', () => {
    const m = getTabBarMetrics({ platform: 'ios', width: 820, bottomInset: 20 });
    expect(m.floating).toBe(true);
    expect(m.paddingBottom).toBe(10);
    expect(m.bottomOffset).toBe(34);
    expect(m.clearance).toBe(74 + 34 + 10);
  });
});
