import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useApp } from '@/context/CloudAppContext';
import { useLanguage } from '@/context/LanguageContext';
import { useVoiceRecognition } from '@/hooks/useVoiceRecognition';
import { APP_LANGUAGES, APP_LANGUAGE_CODES, type AppLanguageCode } from '@/i18n';
import { detectPassageLanguage } from '@/utils/asrModels';
import {
  alignLivePrefix,
  scoreReadAloudAttempt,
  tokenizePassage,
  type ReadAloudScoreSummary,
} from '@/utils/readAloudScoring';
import {
  ensureReadableAccent,
  readableTextOnFill,
} from '@/utils/colorContrast';
import { speakText, stopSpeaking } from '@/utils/tts';
import type { PaperPalette } from './BookPageView';
import { VoiceRecordingStatusBanner } from './VoiceRecordingStatusBanner';

export interface ReadAloudSheetProps {
  visible: boolean;
  onClose: () => void;
  bookId: string;
  bookTitle: string;
  bookAuthor?: string;
  segmentIndex: number;
  paragraphs: string[];
  palette: PaperPalette;
}

function preparePracticeParagraphs(rawParagraphs: string[]): string[] {
  const cleaned = rawParagraphs
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (cleaned.length <= 1) return cleaned;

  const merged: string[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const cur = cleaned[i];
    if (cur.length < 24 && i + 1 < cleaned.length) {
      merged.push(`${cur} ${cleaned[i + 1]}`);
      i += 1;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

export function ReadAloudSheet({
  visible,
  onClose,
  bookId,
  bookTitle,
  bookAuthor,
  segmentIndex,
  paragraphs,
  palette,
}: ReadAloudSheetProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { language: appLanguage, isRTL, t } = useLanguage();
  const { recordReadAloudPractice } = useApp();

  const practiceParagraphs = useMemo(
    () => preparePracticeParagraphs(paragraphs),
    [paragraphs],
  );
  const [paragraphIdx, setParagraphIdx] = useState(0);
  const [selectedLang, setSelectedLang] = useState<AppLanguageCode>(appLanguage);
  const [showLangPicker, setShowLangPicker] = useState(false);
  const [summary, setSummary] = useState<ReadAloudScoreSummary | null>(null);
  const [awardedXp, setAwardedXp] = useState<number>(0);

  const safeIdx = Math.min(paragraphIdx, Math.max(0, practiceParagraphs.length - 1));
  const activeParagraph = practiceParagraphs[safeIdx] ?? '';
  const tokens = useMemo(() => tokenizePassage(activeParagraph), [activeParagraph]);

  useEffect(() => {
    if (visible) {
      setParagraphIdx(0);
      setSummary(null);
      setAwardedXp(0);
      setShowLangPicker(false);
    } else {
      stopSpeaking();
    }
  }, [visible, segmentIndex]);

  useEffect(() => {
    if (visible && activeParagraph) {
      setSelectedLang(detectPassageLanguage(activeParagraph, appLanguage));
    }
  }, [visible, safeIdx, activeParagraph, appLanguage]);

  const asr = useVoiceRecognition({
    language: selectedLang,
    maxDurationMs: 300_000,
    context: {
      title: bookTitle,
      description: bookAuthor,
      caption: activeParagraph.slice(0, 400),
    },
    onFinalTranscript: async (finalSnap) => {
      const scored = scoreReadAloudAttempt(tokens, finalSnap.allWords);
      setSummary(scored);
      if (scored.xpEarned > 0 || scored.activeDurationSeconds > 0) {
        const credited = await recordReadAloudPractice({
          bookId,
          paragraphKey: `seg-${segmentIndex}-p-${safeIdx}`,
          secondsPracticed: scored.activeDurationSeconds,
          xpEarned: scored.xpEarned,
        });
        setAwardedXp(credited);
      } else {
        setAwardedXp(0);
      }
    },
  });

  const liveStates = useMemo(() => {
    if (asr.state !== 'listening' && asr.state !== 'finishing') return null;
    return alignLivePrefix(tokens, asr.words);
  }, [asr.state, asr.words, tokens]);

  const handleClose = () => {
    stopSpeaking();
    asr.cancel().catch(() => {});
    setSummary(null);
    setAwardedXp(0);
    onClose();
  };

  const handleTogglePractice = () => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    if (asr.state === 'downloading') {
      asr.cancel().catch(() => {});
      return;
    }
    if (asr.state === 'listening') {
      asr.stop().catch(() => {});
      return;
    }
    if (asr.state === 'checking' || asr.state === 'finishing') {
      return;
    }
    stopSpeaking();
    setSummary(null);
    setAwardedXp(0);
    asr.reset();
    asr.start().catch(() => {});
  };

  const handleSwitchParagraph = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= practiceParagraphs.length) return;
    stopSpeaking();
    asr.cancel().catch(() => {});
    setSummary(null);
    setAwardedXp(0);
    setParagraphIdx(nextIdx);
  };

  const handleSpeakWord = (word: string) => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    speakText(word, {
      language: APP_LANGUAGES[selectedLang]?.locale ?? 'en-US',
      rate: 0.9,
    });
  };

  const accent = ensureReadableAccent(colors.primary, palette.pageBg, 4.5);
  const sageColor = ensureReadableAccent(colors.sageDeep, palette.pageBg, 4.5);
  const honeyColor = ensureReadableAccent(colors.honeyDeep, palette.pageBg, 4.5);
  const dangerColor = ensureReadableAccent(colors.destructive, palette.pageBg, 4.5);

  const isListening = asr.state === 'listening';
  const isDownloading = asr.state === 'downloading';
  const isBusy = asr.state === 'checking' || asr.state === 'finishing';
  const downloadPct = Math.round(asr.downloadProgress * 100);
  const isCjkPassage = tokens.length > 0 && tokens.filter((tok) => tok.isCjk).length > tokens.length * 0.4;
  const passageRTL = isRTL || selectedLang === 'ar';

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: Platform.OS === 'web' ? 20 : Math.max(20, insets.top + 12),
          },
        ]}
        testID="read-aloud-sheet"
      >
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.pageBg,
              borderColor: palette.border,
              paddingBottom: Platform.OS === 'web' ? 20 : Math.max(20, insets.bottom + 12),
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: palette.ink }]}>{t('readAloud.title')}</Text>
              <Text style={[styles.subtitle, { color: palette.mutedInk }]}>
                {t('readAloud.subtitle')}
              </Text>
            </View>
            <TouchableOpacity
              testID="read-aloud-lang-btn"
              onPress={() => setShowLangPicker((v) => !v)}
              style={[
                styles.langPill,
                { backgroundColor: palette.calloutBg, borderColor: palette.border },
              ]}
            >
              <Feather name="globe" size={13} color={accent} />
              <Text style={[styles.langPillText, { color: palette.ink }]}>
                {APP_LANGUAGES[selectedLang].nativeLabel}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="read-aloud-close-btn"
              onPress={handleClose}
              style={styles.closeBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Feather name="x" size={20} color={palette.mutedInk} />
            </TouchableOpacity>
          </View>

          {/* Language Selector Strip */}
          {showLangPicker && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.langStrip, { borderBottomColor: palette.border }]}
            >
              {APP_LANGUAGE_CODES.map((code) => {
                const active = code === selectedLang;
                return (
                  <TouchableOpacity
                    key={code}
                    onPress={() => {
                      setSelectedLang(code);
                      setShowLangPicker(false);
                    }}
                    style={[
                      styles.langChip,
                      {
                        backgroundColor: active ? accent : palette.calloutBg,
                        borderColor: active ? accent : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.langChipText,
                        { color: active ? readableTextOnFill(accent) : palette.ink },
                      ]}
                    >
                      {APP_LANGUAGES[code].nativeLabel}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {/* Paragraph Navigation */}
          {practiceParagraphs.length > 1 && (
            <View style={[styles.navRow, { borderBottomColor: palette.border }]}>
              <TouchableOpacity
                disabled={safeIdx <= 0}
                onPress={() => handleSwitchParagraph(safeIdx - 1)}
                style={[styles.navBtn, { opacity: safeIdx <= 0 ? 0.35 : 1 }]}
              >
                <Feather name={isRTL ? 'chevron-right' : 'chevron-left'} size={18} color={palette.ink} />
              </TouchableOpacity>
              <Text style={[styles.navLabel, { color: palette.mutedInk }]}>
                {t('readAloud.paragraphOf', {
                  current: safeIdx + 1,
                  total: practiceParagraphs.length,
                })}
              </Text>
              <TouchableOpacity
                disabled={safeIdx >= practiceParagraphs.length - 1}
                onPress={() => handleSwitchParagraph(safeIdx + 1)}
                style={[
                  styles.navBtn,
                  { opacity: safeIdx >= practiceParagraphs.length - 1 ? 0.35 : 1 },
                ]}
              >
                <Feather name={isRTL ? 'chevron-left' : 'chevron-right'} size={18} color={palette.ink} />
              </TouchableOpacity>
            </View>
          )}

          {/* Passage Content */}
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.passageBox,
                { backgroundColor: palette.calloutBg, borderColor: palette.border },
              ]}
            >
              <Text
                style={[
                  styles.passageText,
                  {
                    color: palette.ink,
                    writingDirection: passageRTL ? 'rtl' : 'ltr',
                    textAlign: passageRTL ? 'right' : 'left',
                  },
                ]}
              >
                {tokens.map((tok, i) => {
                  let tokColor = palette.ink;
                  let bgColor = 'transparent';
                  let deco: 'none' | 'underline' | 'line-through' = 'none';

                  if (summary) {
                    const scored = summary.tokens[i];
                    if (scored?.status === 'correct') {
                      tokColor = sageColor;
                    } else if (scored?.status === 'close') {
                      tokColor = honeyColor;
                    } else if (scored?.status === 'misread') {
                      tokColor = dangerColor;
                      bgColor = `${dangerColor}18`;
                      deco = 'underline';
                    } else if (scored?.status === 'missed') {
                      tokColor = palette.mutedInk;
                      deco = 'line-through';
                    }
                  } else if (liveStates) {
                    const st = liveStates[i];
                    if (st === 'correct') {
                      tokColor = sageColor;
                    } else if (st === 'close') {
                      tokColor = honeyColor;
                    } else if (st === 'active') {
                      tokColor = accent;
                      bgColor = `${accent}20`;
                      deco = 'underline';
                    } else if (st === 'missed') {
                      tokColor = palette.mutedInk;
                      deco = 'line-through';
                    } else {
                      tokColor = palette.ink;
                    }
                  }

                  const sep = i > 0 && !isCjkPassage && !tok.isCjk ? ' ' : '';
                  return (
                    <React.Fragment key={tok.index}>
                      {sep}
                      <Text
                        style={{
                          color: tokColor,
                          backgroundColor: bgColor,
                          textDecorationLine: deco,
                        }}
                      >
                        {tok.display}
                      </Text>
                    </React.Fragment>
                  );
                })}
              </Text>
            </View>

            {/* Live Recording Status & Transcript Monitor */}
            <VoiceRecordingStatusBanner
              testID="read-aloud-recording-banner"
              state={asr.state}
              elapsedSeconds={asr.elapsedSeconds}
              audioLevel={asr.audioLevel}
              downloadProgress={asr.downloadProgress}
              committedText={asr.committedText}
              partialText={asr.partialText}
              isMicSilent={asr.isMicSilent}
              errorMessage={asr.errorMessage}
              onStop={() => {
                asr.stop().catch(() => {});
              }}
              onCancel={() => {
                asr.cancel().catch(() => {});
              }}
              onDismissError={() => {
                asr.reset();
              }}
              showLiveTranscript
              palette={{
                bg: palette.calloutBg,
                border: palette.border,
                ink: palette.ink,
                mutedInk: palette.mutedInk,
              }}
            />

            {/* Summary Card */}
            {summary && (
              <View style={styles.summaryWrap} testID="read-aloud-summary">
                <View style={styles.metricsRow}>
                  <View
                    style={[
                      styles.metricCard,
                      { backgroundColor: palette.calloutBg, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.metricValue, { color: sageColor }]}>
                      {summary.accuracyPercent}%
                    </Text>
                    <Text style={[styles.metricLabel, { color: palette.mutedInk }]}>
                      {t('readAloud.accuracy')}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.metricCard,
                      { backgroundColor: palette.calloutBg, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.metricValue, { color: accent }]}>
                      {summary.wordsPerMinute}
                    </Text>
                    <Text style={[styles.metricLabel, { color: palette.mutedInk }]}>
                      {t('readAloud.wpm')}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.metricCard,
                      { backgroundColor: palette.calloutBg, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.metricValue, { color: honeyColor }]}>
                      {t('readAloud.xpEarned', { xp: awardedXp })}
                    </Text>
                    <Text style={[styles.metricLabel, { color: palette.mutedInk }]}>XP</Text>
                  </View>
                </View>

                {summary.practiceWords.length > 0 ? (
                  <View style={styles.practiceSection}>
                    <Text style={[styles.practiceTitle, { color: palette.ink }]}>
                      {t('readAloud.practiceWordsTitle')}
                    </Text>
                    <Text style={[styles.practiceSub, { color: palette.mutedInk }]}>
                      {t('readAloud.tapToHear')}
                    </Text>
                    <View style={styles.wordChips}>
                      {summary.practiceWords.map((word) => (
                        <TouchableOpacity
                          key={word}
                          onPress={() => handleSpeakWord(word)}
                          style={[
                            styles.wordChip,
                            { backgroundColor: `${accent}14`, borderColor: `${accent}44` },
                          ]}
                        >
                          <Feather name="volume-2" size={14} color={accent} />
                          <Text style={[styles.wordChipText, { color: palette.ink }]}>{word}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.perfectBanner,
                      { backgroundColor: `${colors.sage}22`, borderColor: `${sageColor}44` },
                    ]}
                  >
                    <Feather name="check-circle" size={18} color={sageColor} />
                    <Text style={[styles.perfectText, { color: sageColor }]}>
                      {t('readAloud.perfectRun')}
                    </Text>
                  </View>
                )}
              </View>
            )}
          </ScrollView>

          {/* Footer CTA */}
          <View style={[styles.footer, { borderTopColor: palette.border }]}>
            {summary ? (
              <View style={styles.footerSplit}>
                <TouchableOpacity
                  onPress={handleTogglePractice}
                  style={[
                    styles.secondaryBtn,
                    { backgroundColor: palette.calloutBg, borderColor: palette.border },
                  ]}
                >
                  <Feather name="rotate-ccw" size={16} color={palette.ink} />
                  <Text style={[styles.secondaryBtnText, { color: palette.ink }]}>
                    {t('readAloud.tryAgain')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    if (safeIdx + 1 < practiceParagraphs.length) {
                      handleSwitchParagraph(safeIdx + 1);
                    } else {
                      handleClose();
                    }
                  }}
                  style={[styles.primaryBtn, { backgroundColor: accent, flex: 1 }]}
                >
                  <Text style={[styles.primaryBtnText, { color: readableTextOnFill(accent) }]}>
                    {safeIdx + 1 < practiceParagraphs.length
                      ? t('readAloud.nextParagraph')
                      : t('common.done')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                testID="read-aloud-record-btn"
                onPress={handleTogglePractice}
                disabled={isBusy}
                style={[
                  styles.primaryBtn,
                  {
                    backgroundColor: isListening ? dangerColor : accent,
                    opacity: isBusy ? 0.7 : 1,
                  },
                ]}
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color={readableTextOnFill(accent)} />
                ) : isDownloading ? (
                  <Feather name="x" size={18} color={readableTextOnFill(accent)} />
                ) : (
                  <Feather
                    name={isListening ? 'square' : 'mic'}
                    size={18}
                    color={readableTextOnFill(isListening ? dangerColor : accent)}
                  />
                )}
                <Text
                  style={[
                    styles.primaryBtnText,
                    { color: readableTextOnFill(isListening ? dangerColor : accent) },
                  ]}
                >
                  {isDownloading
                    ? t('asr.downloadingPct', { percent: downloadPct })
                    : isListening
                      ? t('readAloud.stopAndScore')
                      : isBusy
                        ? t('asr.finishing')
                        : t('readAloud.startReading')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 20, 28, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  title: {
    fontFamily: 'Newsreader_600SemiBold',
    fontSize: 20,
  },
  subtitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    marginTop: 2,
  },
  langPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  langPillText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
  },
  closeBtn: {
    padding: 4,
  },
  langStrip: {
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  langChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  langChipText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  navBtn: {
    padding: 6,
  },
  navLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  scrollArea: {
    flexShrink: 1,
  },
  scrollContent: {
    padding: 18,
    gap: 16,
  },
  passageBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  passageText: {
    fontFamily: 'Newsreader_400Regular',
    fontSize: 19,
    lineHeight: 32,
  },
  summaryWrap: {
    gap: 14,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  metricCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  metricValue: {
    fontFamily: 'Inter_700Bold',
    fontSize: 20,
  },
  metricLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    marginTop: 2,
  },
  practiceSection: {
    gap: 6,
  },
  practiceTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },
  practiceSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
  },
  wordChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  wordChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  wordChipText: {
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  perfectBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  perfectText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },
  footer: {
    paddingHorizontal: 18,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  footerSplit: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 14,
  },
  primaryBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 15,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
  },
});
