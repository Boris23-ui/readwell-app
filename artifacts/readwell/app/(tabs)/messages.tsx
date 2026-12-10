import React from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useResponsive } from '@/hooks/useResponsive';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CoachChatView } from '@/components/CoachChatView';

export default function LearnerMessagesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { tabBar } = useResponsive();

  // ClassicTabLayout uses an absolute bottom tab bar; keep the chat composer cleanly above it.
  const bottomClearance = tabBar.clearance;

  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: colors.background,
          paddingTop: Platform.OS === 'web' ? 12 : insets.top,
          paddingBottom: bottomClearance,
        },
      ]}
    >
      <CoachChatView />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
});
