// Pure layout helpers shared by phones, tablets, foldables and web.
// Kept free of react-native imports so they can be unit tested under vitest.

export const BREAKPOINTS = {
  compactPhone: 380,
  tablet: 768,
  desktop: 1240,
} as const;

export type DeviceClass = 'phone' | 'tablet' | 'desktop';

export function getDeviceClass(width: number): DeviceClass {
  if (width >= BREAKPOINTS.desktop) return 'desktop';
  if (width >= BREAKPOINTS.tablet) return 'tablet';
  return 'phone';
}

export interface LayoutMetrics {
  deviceClass: DeviceClass;
  isCompactPhone: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  horizontalPadding: number;
  gridColumns: 1 | 2;
  maxContentWidth: number;
}

export function getLayoutMetrics(width: number): LayoutMetrics {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 390;
  const deviceClass = getDeviceClass(safeWidth);
  const isCompactPhone = safeWidth < BREAKPOINTS.compactPhone;
  const isTablet = deviceClass !== 'phone';
  const isDesktop = deviceClass === 'desktop';

  return {
    deviceClass,
    isCompactPhone,
    isTablet,
    isDesktop,
    horizontalPadding: isTablet ? 28 : isCompactPhone ? 16 : 20,
    gridColumns: isTablet ? 2 : 1,
    maxContentWidth: isDesktop ? 1140 : 860,
  };
}

export interface TabBarMetrics {
  /** Rounded, inset bar used on tablets and wide web windows. */
  floating: boolean;
  height: number;
  paddingBottom: number;
  /** Distance from the bottom edge of the screen to the bar. */
  bottomOffset: number;
  /** Bottom space screens should reserve so content is not hidden by the bar. */
  clearance: number;
}

const FLOATING_GAP = 14;
const MIN_PADDING = 10;

export function getTabBarMetrics(opts: {
  platform: string;
  width: number;
  bottomInset: number;
}): TabBarMetrics {
  const { platform, width } = opts;
  const isWeb = platform === 'web';
  const bottomInset = isWeb ? 0 : Math.max(0, opts.bottomInset);
  const floating = width >= BREAKPOINTS.tablet;

  if (floating) {
    const height = 64 + MIN_PADDING;
    const bottomOffset = FLOATING_GAP + bottomInset;
    return { floating, height, paddingBottom: MIN_PADDING, bottomOffset, clearance: height + bottomOffset + 10 };
  }

  const contentHeight = isWeb ? 64 : 58;
  const paddingBottom = Math.max(bottomInset, MIN_PADDING);
  const height = contentHeight + paddingBottom;
  return { floating, height, paddingBottom, bottomOffset: 0, clearance: height };
}
