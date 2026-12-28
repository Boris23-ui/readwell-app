import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { buildRolePalette } from '@/constants/culturalThemes';
import { useFamily } from '@/context/FamilyContext';
import { useThemeMode } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';
import { useColors } from '@/hooks/useColors';
import type { AccountRole } from '@/types';
import { CulturalThemeModal } from './CulturalThemeModal';

export interface EditorialRoleBarProps {
  sectionLabel?: string;
  roleOverride?: AccountRole;
  onOpenThemeModal?: () => void;
  themePickerTestID?: string;
}

/**
 * Minimalist archival header strip pairing the active role badge
 * with a one-tap cultural world switcher.
 */
export function EditorialRoleBar({
  sectionLabel,
  roleOverride,
  onOpenThemeModal,
  themePickerTestID = 'editorial-theme-picker-btn',
}: EditorialRoleBarProps) {
  const colors = useColors();
  const { effectiveRole } = useFamily();
  const { resolvedTheme, culturalThemeId, culturalTheme } = useThemeMode();
  const { t } = useLanguage();
  const [modalOpen, setModalOpen] = useState(false);

  const activeRole: AccountRole = roleOverride ?? effectiveRole;
  const rolePalette = roleOverride
    ? buildRolePalette(resolvedTheme, culturalThemeId, roleOverride)
    : colors;
  const roleStyle = rolePalette.roleStyle;

  const badgeIcon: 'shield' | 'compass' | 'feather' =
    activeRole === 'parent'
      ? 'shield'
      : activeRole === 'kid'
        ? 'compass'
        : 'feather';

  const localizedRoleLabel =
    activeRole === 'parent'
      ? t('home.roleSalon')
      : activeRole === 'kid'
        ? t('home.roleQuest')
        : t('home.roleAtelier');

  const badgeText = sectionLabel
    ? `${localizedRoleLabel} · ${sectionLabel}`
    : `${localizedRoleLabel} · ${culturalTheme.nativeLabel}`;

  const handleOpenPicker = () => {
    if (onOpenThemeModal) {
      onOpenThemeModal();
    } else {
      setModalOpen(true);
    }
  };

  return (
    <>
      <View style={styles.row}>
        <View
          style={[
            styles.roleBadge,
            {
              backgroundColor: roleStyle.roleSurface,
              borderColor: `${roleStyle.roleAccent}44`,
            },
          ]}
        >
          <Feather name={badgeIcon} size={11} color={roleStyle.roleAccent} />
          <Text
            style={[styles.roleBadgeText, { color: roleStyle.roleAccent }]}
            numberOfLines={1}
          >
            {badgeText}
          </Text>
        </View>

        <TouchableOpacity
          testID={themePickerTestID}
          onPress={handleOpenPicker}
          activeOpacity={0.85}
          style={[
            styles.themePill,
            {
              backgroundColor: `${colors.card}E6`,
              borderColor: colors.border,
            },
          ]}
        >
          <View
            style={[
              styles.swatchDot,
              { backgroundColor: culturalTheme.swatches[0] },
            ]}
          />
          <Text
            style={[styles.themePillText, { color: colors.foreground }]}
            numberOfLines={1}
          >
            {culturalTheme.shortLabel} · {culturalTheme.nativeLabel}
          </Text>
          <Feather name="chevron-down" size={12} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>

      {!onOpenThemeModal && (
        <CulturalThemeModal
          visible={modalOpen}
          onClose={() => setModalOpen(false)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    maxWidth: '100%',
  },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 1,
    maxWidth: '100%',
  },
  roleBadgeText: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.85,
    flexShrink: 1,
  },
  themePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 1,
    maxWidth: '100%',
  },
  swatchDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  themePillText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    flexShrink: 1,
  },
});
