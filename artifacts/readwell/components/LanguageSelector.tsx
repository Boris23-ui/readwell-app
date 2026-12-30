import React, { useEffect, useState } from 'react';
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
  APP_LANGUAGES,
  APP_LANGUAGE_CODES,
  type AppLanguageCode,
} from '@/i18n';
import { CULTURAL_THEMES } from '@/constants/culturalThemes';
import { useLanguage } from '@/context/LanguageContext';
import { useThemeMode } from '@/context/ThemeContext';
import { useColors } from '@/hooks/useColors';

export interface LanguagePickerModalProps {
  visible: boolean;
  onClose: () => void;
  syncTheme?: boolean;
  onSelectLanguage?: (code: AppLanguageCode) => void;
}

export function LanguagePickerModal({
  visible,
  onClose,
  syncTheme = true,
  onSelectLanguage,
}: LanguagePickerModalProps) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const { isDark } = useThemeMode();
  const { language, languageMeta, isRTL, setLanguage, t } = useLanguage();
  const [autoMatchTheme, setAutoMatchTheme] = useState(syncTheme);
  const isWide = width >= 540;

  useEffect(() => {
    setAutoMatchTheme(syncTheme);
  }, [syncTheme]);

  const handlePick = async (code: AppLanguageCode) => {
    await setLanguage(code, { syncCulturalTheme: autoMatchTheme });
    onSelectLanguage?.(code);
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
          testID="language-picker-modal"
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              shadowColor: colors.shadowDeep,
              maxWidth: isWide ? 620 : 480,
            },
          ]}
        >
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.eyebrow, { color: colors.primary, writingDirection: isRTL ? 'rtl' : 'ltr' }]}>
                {t('lang.modalEyebrow')}
              </Text>
              <Text style={[styles.title, { color: colors.foreground, writingDirection: isRTL ? 'rtl' : 'ltr' }]}>
                {t('lang.modalTitle')}
              </Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground, writingDirection: isRTL ? 'rtl' : 'ltr' }]}>
                {t('lang.modalSubtitle')}
              </Text>
            </View>
            <TouchableOpacity
              testID="language-modal-close"
              onPress={onClose}
              accessibilityLabel={t('common.close')}
              style={[styles.closeBtn, { backgroundColor: colors.muted, borderColor: colors.border }]}
              activeOpacity={0.8}
            >
              <Feather name="x" size={18} color={colors.foreground} />
            </TouchableOpacity>
          </View>

          <View
            style={{
              paddingHorizontal: 20,
              paddingTop: 10,
              paddingBottom: 4,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <TouchableOpacity
              testID="language-modal-sync-theme-toggle"
              onPress={() => setAutoMatchTheme((v) => !v)}
              activeOpacity={0.8}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 7,
                paddingHorizontal: 11,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: autoMatchTheme ? `${colors.primary}66` : colors.border,
                backgroundColor: autoMatchTheme ? `${colors.primary}14` : colors.muted,
              }}
            >
              <Feather
                name={autoMatchTheme ? 'check-square' : 'square'}
                size={13}
                color={autoMatchTheme ? colors.primary : colors.mutedForeground}
              />
              <Text
                style={{
                  fontSize: 11.5,
                  fontFamily: 'Inter_600SemiBold',
                  color: autoMatchTheme ? colors.primary : colors.mutedForeground,
                  writingDirection: isRTL ? 'rtl' : 'ltr',
                }}
              >
                {t('lang.autoMatchTheme')}
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.gridContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.grid}>
              {APP_LANGUAGE_CODES.map((code) => {
                const meta = APP_LANGUAGES[code];
                const theme = CULTURAL_THEMES[meta.culturalThemeId];
                const selected = code === language;
                const previewBg = isDark
                  ? theme.dark.cardFelt || colors.cardFelt
                  : theme.light.cardFelt || colors.cardFelt;
                const previewAccent = isDark
                  ? theme.dark.primary || colors.primary
                  : theme.light.primary || colors.primary;

                return (
                  <TouchableOpacity
                    key={code}
                    testID={`language-option-${code}`}
                    onPress={() => handlePick(code)}
                    activeOpacity={0.85}
                    style={[
                      styles.langCard,
                      {
                        width: isWide ? '48.2%' : '47.6%',
                        backgroundColor: selected ? `${previewAccent}16` : previewBg,
                        borderColor: selected ? previewAccent : colors.border,
                        borderWidth: selected ? 2 : 1,
                      },
                    ]}
                  >
                    <View style={styles.artThumbWrap}>
                      <Image
                        source={theme.heroArt}
                        style={styles.artThumb}
                        resizeMode="cover"
                      />
                    </View>
                    <View style={styles.langTextCol}>
                      <Text
                        style={[
                          styles.langNativeTitle,
                          {
                            color: colors.foreground,
                            writingDirection: meta.isRTL ? 'rtl' : 'ltr',
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {meta.nativeLabel}
                      </Text>
                      <Text
                        style={[styles.langEnglishSub, { color: colors.mutedForeground }]}
                        numberOfLines={1}
                      >
                        {meta.englishName}
                      </Text>
                      <View style={styles.swatchRow}>
                        {theme.swatches.map((hex, i) => (
                          <View
                            key={`${code}-sw-${i}`}
                            style={[
                              styles.swatchDot,
                              { backgroundColor: hex, borderColor: 'rgba(255,255,255,0.65)' },
                            ]}
                          />
                        ))}
                      </View>
                    </View>
                    {selected && (
                      <View style={[styles.checkCircle, { backgroundColor: previewAccent }]}>
                        <Feather name="check" size={12} color="#FFFFFF" />
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            <TouchableOpacity
              testID="language-modal-apply-btn"
              onPress={onClose}
              activeOpacity={0.88}
              style={[styles.doneBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={styles.doneBtnText}>
                {t('lang.applyLanguage', { language: languageMeta.nativeLabel })}
              </Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export interface LanguageStripSelectorProps {
  syncTheme?: boolean;
  onSelectLanguage?: (code: AppLanguageCode) => void;
}

export function LanguageStripSelector({
  syncTheme = true,
  onSelectLanguage,
}: LanguageStripSelectorProps) {
  const colors = useColors();
  const { language, languageMeta, isRTL, setLanguage, t } = useLanguage();
  const [modalOpen, setModalOpen] = useState(false);

  const handleSelect = async (code: AppLanguageCode) => {
    await setLanguage(code, { syncCulturalTheme: syncTheme });
    onSelectLanguage?.(code);
  };

  return (
    <View style={styles.stripContainer}>
      <View style={styles.stripHeaderRow}>
        <View style={styles.stripLabelGroup}>
          <Feather name="globe" size={12} color={colors.primary} />
          <Text
            style={[
              styles.stripLabel,
              { color: colors.mutedForeground, writingDirection: isRTL ? 'rtl' : 'ltr' },
            ]}
            numberOfLines={1}
          >
            {t('lang.chooseLanguageEyebrow')} · {languageMeta.nativeLabel}
          </Text>
        </View>
        <TouchableOpacity
          testID="login-open-language-modal-btn"
          onPress={() => setModalOpen(true)}
          activeOpacity={0.8}
          style={[
            styles.allTenPill,
            { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}40` },
          ]}
        >
          <Text style={[styles.allTenText, { color: colors.primary }]}>
            {t('common.all10')}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.stripScroll}
      >
        {APP_LANGUAGE_CODES.map((code) => {
          const meta = APP_LANGUAGES[code];
          const theme = CULTURAL_THEMES[meta.culturalThemeId];
          const active = code === language;
          return (
            <TouchableOpacity
              key={code}
              testID={`language-strip-${code}`}
              onPress={() => handleSelect(code)}
              activeOpacity={0.82}
              style={[
                styles.stripPill,
                {
                  backgroundColor: active ? `${theme.swatches[0]}1C` : colors.card,
                  borderColor: active ? theme.swatches[0] : colors.border,
                  borderWidth: active ? 1.5 : 1,
                },
              ]}
            >
              <Image source={theme.heroArt} style={styles.stripThumb} resizeMode="cover" />
              <Text
                style={[
                  styles.stripPillText,
                  {
                    color: active ? colors.foreground : colors.mutedForeground,
                    writingDirection: meta.isRTL ? 'rtl' : 'ltr',
                  },
                ]}
                numberOfLines={1}
              >
                {meta.nativeLabel}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <LanguagePickerModal
        visible={modalOpen}
        onClose={() => setModalOpen(false)}
        syncTheme={syncTheme}
        onSelectLanguage={onSelectLanguage}
      />
    </View>
  );
}

export interface PreferredLanguageFieldProps {
  testID?: string;
  syncTheme?: boolean;
  onSelectLanguage?: (code: AppLanguageCode) => void;
}

export function PreferredLanguageField({
  testID = 'preferred-language-field',
  syncTheme = true,
  onSelectLanguage,
}: PreferredLanguageFieldProps) {
  const colors = useColors();
  const { language, languageMeta, isRTL, t } = useLanguage();
  const [modalOpen, setModalOpen] = useState(false);
  const theme = CULTURAL_THEMES[languageMeta.culturalThemeId];

  return (
    <View style={styles.fieldWrap}>
      <Text
        style={[
          styles.fieldLabel,
          { color: colors.foreground, writingDirection: isRTL ? 'rtl' : 'ltr' },
        ]}
      >
        {t('lang.preferredLanguage')}
      </Text>
      <TouchableOpacity
        testID={testID}
        onPress={() => setModalOpen(true)}
        activeOpacity={0.82}
        style={[
          styles.fieldBtn,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View style={[styles.fieldIconWrap, { backgroundColor: `${colors.primary}15` }]}>
          <Feather name="globe" size={16} color={colors.primary} />
        </View>
        <View style={[styles.fieldSwatch, { backgroundColor: theme.swatches[0] }]} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={[
              styles.fieldValue,
              { color: colors.foreground, writingDirection: isRTL ? 'rtl' : 'ltr' },
            ]}
            numberOfLines={1}
          >
            {languageMeta.nativeLabel}
            {language !== 'en' ? ` (${languageMeta.englishName})` : ''}
          </Text>
        </View>
        <View style={[styles.changePill, { backgroundColor: `${colors.primary}15` }]}>
          <Text style={[styles.changePillText, { color: colors.primary }]}>
            {t('common.change')}
          </Text>
        </View>
      </TouchableOpacity>

      <LanguagePickerModal
        visible={modalOpen}
        onClose={() => setModalOpen(false)}
        syncTheme={syncTheme}
        onSelectLanguage={onSelectLanguage}
      />
    </View>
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
    maxHeight: '86%',
    borderRadius: 24,
    borderWidth: 1.5,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.25,
    shadowRadius: 28,
    elevation: 12,
  },
  modalHeader: {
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
  scrollArea: {
    flexGrow: 1,
  },
  gridContent: {
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'space-between',
  },
  langCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    padding: 10,
    gap: 10,
    position: 'relative',
  },
  artThumbWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#FFFDF8',
    flexShrink: 0,
  },
  artThumb: {
    width: '100%',
    height: '100%',
  },
  langTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  langNativeTitle: {
    fontSize: 14,
    fontFamily: 'Inter_700Bold',
  },
  langEnglishSub: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
  },
  swatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 3,
  },
  swatchDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 0.8,
  },
  checkCircle: {
    position: 'absolute',
    right: 7,
    top: 7,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  footer: {
    paddingHorizontal: 18,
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
  stripContainer: {
    marginBottom: 16,
    gap: 7,
  },
  stripHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stripLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
    minWidth: 0,
  },
  stripLabel: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
    letterSpacing: 0.7,
    flexShrink: 1,
  },
  allTenPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  allTenText: {
    fontSize: 10.5,
    fontFamily: 'Inter_700Bold',
  },
  stripScroll: {
    gap: 8,
    paddingVertical: 2,
  },
  stripPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingLeft: 4,
    paddingRight: 11,
    paddingVertical: 4,
  },
  stripThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  stripPillText: {
    fontSize: 11.5,
    fontFamily: 'Inter_600SemiBold',
  },
  fieldWrap: {
    gap: 6,
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  fieldBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 9,
  },
  fieldIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  fieldSwatch: {
    width: 9,
    height: 9,
    borderRadius: 5,
    flexShrink: 0,
  },
  fieldValue: {
    fontSize: 14.5,
    fontFamily: 'Inter_600SemiBold',
  },
  changePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    flexShrink: 0,
  },
  changePillText: {
    fontSize: 11.5,
    fontFamily: 'Inter_700Bold',
  },
});
