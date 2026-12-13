import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getLayoutMetrics, getTabBarMetrics } from '@/utils/responsive';

/** Reactive device class, layout grid & tab bar metrics; updates on rotation, split view and window resize. */
export function useResponsive() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = getLayoutMetrics(width);
  return {
    width,
    height,
    deviceClass: layout.deviceClass,
    isCompactPhone: layout.isCompactPhone,
    isTablet: layout.isTablet,
    isDesktop: layout.isDesktop,
    horizontalPadding: layout.horizontalPadding,
    gridColumns: layout.gridColumns,
    maxContentWidth: layout.maxContentWidth,
    isLandscape: width > height,
    tabBar: getTabBarMetrics({ platform: Platform.OS, width, bottomInset: insets.bottom }),
  };
}
