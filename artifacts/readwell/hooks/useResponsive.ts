import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getDeviceClass, getTabBarMetrics } from '@/utils/responsive';

/** Reactive device class + tab bar metrics; updates on rotation, split view and window resize. */
export function useResponsive() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const deviceClass = getDeviceClass(width);
  return {
    width,
    height,
    deviceClass,
    isTablet: deviceClass !== 'phone',
    isLandscape: width > height,
    tabBar: getTabBarMetrics({ platform: Platform.OS, width, bottomInset: insets.bottom }),
  };
}
