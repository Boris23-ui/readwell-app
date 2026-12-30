import React from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import {
  CULTURAL_THEME_IDS,
  CULTURAL_THEMES,
  type CulturalThemeId,
} from '@/constants/culturalThemes';
import {
  APP_LANGUAGES,
  resolveLanguageForCulturalTheme,
} from '@/i18n';
import { useApp } from '@/context/CloudAppContext';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode, type ThemePreference } from '@/context/ThemeContext';
import { useColors } from '@/hooks/useColors';

export interface CulturalThemeModalProps {
  visible: boolean;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{
  id: ThemePreference;
  labelKey: 'profile.modeLight' | 'profile.modeDark' | 'profile.modeSystem';
  icon: 'sun' | 'moon' | 'monitor';
}> = [
  { id: 'light', labelKey: 'profile.modeLight', icon: 'sun' },
  { id: 'dark', labelKey: 'profile.modeDark', icon: 'moon' },
  { id: 'system', labelKey: 'profile.modeSystem', icon: 'monitor' },
];

export function CulturalThemeModal({ visible, onClose }: CulturalThemeModalProps) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const {
    themePreference,
    setThemePreference,
    culturalThemeId,
    setCulturalTheme,
    isDark,
  } = useThemeMode();
  const { language, isRTL, setLanguage, t } = useLanguage();
  const { updateProfile } = useApp();
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };

  const isWide = width >= 540;
  const matchingLangCode = resolveLanguageForCulturalTheme(culturalThemeId);
  const matchingLangMeta = APP_LANGUAGES[matchingLangCode];

  const handlePickTheme = async (id: CulturalThemeId) => {
    await setCulturalTheme(id);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          testID="cultural-theme-modal"
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              shadowColor: colors.shadowDeep,
              maxWidth: isWide ? 640 : 480,
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.eyebrow, { color: colors.primary }, dirStyle]}>
                {t('theme.modalEyebrow')}
              </Text>
              <Text style={[styles.title, { color: colors.foreground }, dirStyle]}>
                {t('theme.modalTitle')}
              </Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }, dirStyle]}>
                {t('theme.modalSubtitle')}
              </Text>
            </View>
            <TouchableOpacity
              testID="theme-modal-close"
              onPress={onClose}
              accessibilityLabel={t('common.close')}
              style={[styles.closeBtn, { backgroundColor: colors.muted, borderColor: colors.border }]}
              activeOpacity={0.8}
            >
              <Feather name="x" size={18} color={colors.foreground} />
            </TouchableOpacity>
          </View>

          {/* Light / Dark / System Mode Bar */}
          <View style={styles.modeBarWrap}>
            <View
              style={[
                styles.modeTrack,
                { backgroundColor: colors.cardFelt, borderColor: colors.border },
              ]}
            >
              {MODE_OPTIONS.map((opt) => {
                const active = themePreference === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    testID={`theme-modal-mode-${opt.id}`}
                    onPress={() => setThemePreference(opt.id)}
                    activeOpacity={0.85}
                    style={[
                      styles.modePill,
                      active && {
                        backgroundColor: colors.card,
                        borderColor: `${colors.primary}66`,
                        borderWidth: 1,
                      },
                    ]}
                  >
                    <Feather
                      name={opt.icon}
                      size={13}
                      color={active ? colors.primary : colors.mutedForeground}
                    />
                    <Text
                      style={[
                        styles.modeLabel,
                        { color: active ? colors.foreground : colors.mutedForeground },
                      ]}
                    >
                      {t(opt.labelKey)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* 10 Cultural Themes 2-Column Grid */}
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.gridContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.grid}>
              {CULTURAL_THEME_IDS.map((id) => {
                const theme = CULTURAL_THEMES[id];
                const selected = id === culturalThemeId;
                const previewBg = isDark ? theme.dark.cardFelt || colors.cardFelt : theme.light.cardFelt || colors.cardFelt;
                const previewAccent = isDark ? theme.dark.primary || colors.primary : theme.light.primary || colors.primary;

                return (
                  <TouchableOpacity
                    key={id}
                    testID={`theme-option-${id}`}
                    onPress={() => handlePickTheme(id)}
                    activeOpacity={0.85}
                    style={[
                      styles.themeCard,
                      {
                        width: isWide ? '48.2%' : '47.6%',
                        backgroundColor: selected ? `${previewAccent}14` : previewBg,
                        borderColor: selected ? previewAccent : colors.border,
                        borderWidth: selected ? 2 : 1,
                      },
                    ]}
                  >
                    <View style={styles.artFrame}>
                      <Image
                        source={theme.heroArt}
                        style={styles.artImage}
                        resizeMode="cover"
                      />
                      <View
                        style={[
                          styles.nativeBadge,
                          {
                            backgroundColor: 'rgba(18, 22, 28, 0.72)',
                          },
                        ]}
                      >
                        <Text style={styles.nativeBadgeText}>{theme.nativeLabel}</Text>
                      </View>
                      {selected && (
                        <View
                          style={[
                            styles.checkBadge,
                            { backgroundColor: previewAccent },
                          ]}
                        >
                          <Feather name="check" size={12} color="#FFFFFF" />
                        </View>
                      )}
                    </View>

                    <View style={styles.cardBody}>
                      <Text
                        style={[styles.cardTitle, { color: colors.foreground }]}
                        numberOfLines={1}
                      >
                        {theme.title}
                      </Text>
                      <Text
                        style={[styles.cardHero, { color: colors.mutedForeground }]}
                        numberOfLines={1}
                      >
                        {theme.artTradition}
                      </Text>
                      <View style={styles.swatchRow}>
                        {theme.swatches.map((hex, i) => (
                          <View
                            key={`${id}-sw-${i}`}
                            style={[
                              styles.swatchDot,
                              { backgroundColor: hex, borderColor: 'rgba(255,255,255,0.65)' },
                            ]}
                          />
                        ))}
                        <Text style={[styles.langLabel, { color: colors.mutedForeground }]}>
                          {theme.language}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            {matchingLangCode !== language ? (
              <TouchableOpacity
                testID="theme-modal-sync-language-btn"
                onPress={async () => {
                  await setLanguage(matchingLangCode, { syncCulturalTheme: true });
                  updateProfile({ preferredLanguage: matchingLangCode }).catch(() => {});
                }}
                activeOpacity={0.85}
                style={{
                  borderWidth: 1,
                  borderColor: `${colors.primary}55`,
                  backgroundColor: `${colors.primary}12`,
                  borderRadius: 12,
                  paddingVertical: 9,
                  paddingHorizontal: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  marginBottom: 8,
                }}
              >
                <Feather name="globe" size={13} color={colors.primary} />
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: 12,
                    fontFamily: 'Inter_600SemiBold',
                  }}
                  numberOfLines={1}
                >
                  {t('theme.switchAppLanguage', {
                    native: matchingLangMeta.nativeLabel,
                    english: matchingLangMeta.englishName,
                  })}
                </Text>
              </TouchableOpacity>
            ) : (
              <View
                testID="theme-modal-language-matched"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  marginBottom: 8,
                }}
              >
                <Feather name="check-circle" size={12} color={colors.sageDeep} />
                <Text
                  style={{
                    color: colors.mutedForeground,
                    fontSize: 11.5,
                    fontFamily: 'Inter_500Medium',
                  }}
                >
                  {t('theme.appLanguageActive', { native: matchingLangMeta.nativeLabel })}
                </Text>
              </View>
            )}

            <TouchableOpacity
              onPress={onClose}
              activeOpacity={0.88}
              style={[styles.doneBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={styles.doneBtnText}>
                {t('theme.applyWorld', { title: CULTURAL_THEMES[culturalThemeId].title })}
              </Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 18, 24, 0.62)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Platform.OS === 'web' ? 20 : 12,
  },
  sheet: {
    width: '100%',
    maxHeight: '88%',
    borderRadius: 24,
    borderWidth: 1.5,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.25,
    shadowRadius: 28,
    elevation: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  eyebrow: {
    fontSize: 10,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 1.1,
  },
  title: {
    fontSize: 22,
    fontFamily: 'Newsreader_700Bold',
    lineHeight: 26,
  },
  subtitle: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 17,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBarWrap: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 6,
  },
  modeTrack: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  modePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 10,
  },
  modeLabel: {
    fontSize: 12.5,
    fontFamily: 'Inter_600SemiBold',
  },
  scrollArea: {
    flexGrow: 1,
  },
  gridContent: {
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
  },
  themeCard: {
    borderRadius: 18,
    overflow: 'hidden',
  },
  artFrame: {
    width: '100%',
    height: 112,
    position: 'relative',
    backgroundColor: '#1E1A14',
  },
  artImage: {
    width: '100%',
    height: '100%',
  },
  nativeBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  nativeBadgeText: {
    color: '#FFFDF8',
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
  },
  checkBadge: {
    position: 'absolute',
    right: 8,
    top: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  cardBody: {
    padding: 10,
    gap: 2,
  },
  cardTitle: {
    fontSize: 13.5,
    fontFamily: 'Newsreader_700Bold',
  },
  cardHero: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
  },
  swatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 5,
  },
  swatchDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1,
  },
  langLabel: {
    fontSize: 10.5,
    fontFamily: 'Inter_600SemiBold',
    marginLeft: 4,
  },
  footer: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  doneBtn: {
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
});
