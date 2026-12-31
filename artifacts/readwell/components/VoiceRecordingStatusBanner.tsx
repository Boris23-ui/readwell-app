import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import type { VoiceRecognitionState } from '@/hooks/useVoiceRecognition';
import { formatRecordingDuration } from '@/utils/asr';
import { ensureReadableAccent, readableTextOnFill } from '@/utils/colorContrast';

export interface VoiceBannerPalette {
  bg: string;
  border: string;
  ink: string;
  mutedInk: string;
}

export interface VoiceRecordingStatusBannerProps {
  state: VoiceRecognitionState;
  elapsedSeconds: number;
  audioLevel: number;
  downloadProgress: number;
  committedText: string;
  partialText: string;
  isMicSilent: boolean;
  errorMessage?: string | null;
  onStop: () => void;
  onCancel: () => void;
  onDismissError?: () => void;
  showLiveTranscript?: boolean;
  palette?: VoiceBannerPalette;
  testID?: string;
}

const BAR_MULTIPLIERS = [0.55, 0.9, 1.0, 0.78, 0.5];

export function VoiceRecordingStatusBanner({
  state,
  elapsedSeconds,
  audioLevel,
  downloadProgress,
  committedText,
  partialText,
  isMicSilent,
  errorMessage,
  onStop,
  onCancel,
  onDismissError,
  showLiveTranscript = true,
  palette,
  testID = 'voice-recording-banner',
}: VoiceRecordingStatusBannerProps) {
  const colors = useColors();
  const { isRTL, t } = useLanguage();
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (state !== 'listening') {
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 0.3, duration: 550, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 550, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [state, pulseAnim]);

  if (state === 'idle') return null;

  const bg = palette?.bg ?? colors.cardFelt ?? colors.muted;
  const border = palette?.border ?? colors.border;
  const ink = palette?.ink ?? colors.foreground;
  const mutedInk = palette?.mutedInk ?? colors.mutedForeground;
  const accent = ensureReadableAccent(colors.primary, bg, 4.5);
  const danger = ensureReadableAccent(colors.destructive, bg, 4.5);
  const dangerFill = ensureReadableAccent(colors.destructive, '#FFFFFF', 4.5);
  const honey = ensureReadableAccent(colors.honeyDeep, bg, 4.5);

  const pct = Math.round(Math.max(0, Math.min(1, downloadProgress)) * 100);
  const hasTranscript = Boolean(committedText.trim() || partialText.trim());
  const dirStyle = { writingDirection: isRTL ? ('rtl' as const) : ('ltr' as const) };

  if (state === 'checking') {
    return (
      <View testID={testID} style={[styles.container, { backgroundColor: bg, borderColor: border }]}>
        <View style={styles.row}>
          <ActivityIndicator size="small" color={accent} />
          <Text style={[styles.statusText, { color: ink }, dirStyle]}>{t('asr.starting')}</Text>
          <TouchableOpacity onPress={onCancel} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={[styles.linkText, { color: mutedInk }]}>{t('common.cancel')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (state === 'downloading') {
    return (
      <View testID={testID} style={[styles.container, { backgroundColor: bg, borderColor: `${accent}55` }]}>
        <View style={styles.row}>
          <Feather name="download" size={14} color={accent} />
          <Text style={[styles.statusText, { color: ink }, dirStyle]}>
            {t('asr.downloadingPct', { percent: pct })}
          </Text>
          <TouchableOpacity onPress={onCancel} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={[styles.linkText, { color: danger }]}>{t('asr.cancelDownload')}</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.progressTrack, { backgroundColor: border }]}>
          <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: accent }]} />
        </View>
      </View>
    );
  }

  if (state === 'error') {
    return (
      <View
        testID={testID}
        style={[styles.container, { backgroundColor: `${danger}12`, borderColor: `${danger}55` }]}
      >
        <View style={styles.row}>
          <Feather name="alert-circle" size={14} color={danger} />
          <Text style={[styles.statusText, { color: danger }, dirStyle]} numberOfLines={2}>
            {errorMessage || t('asr.errorGeneric')}
          </Text>
          {onDismissError && (
            <TouchableOpacity onPress={onDismissError} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Feather name="x" size={16} color={danger} />
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  }

  const isFinishing = state === 'finishing';

  return (
    <View
      testID={testID}
      style={[
        styles.container,
        {
          backgroundColor: isFinishing ? bg : `${danger}10`,
          borderColor: isFinishing ? border : `${danger}55`,
        },
      ]}
    >
      <View style={styles.row}>
        {isFinishing ? (
          <ActivityIndicator size="small" color={accent} />
        ) : (
          <Animated.View
            style={[
              styles.recDot,
              { backgroundColor: danger, opacity: pulseAnim },
            ]}
          />
        )}

        <Text style={[styles.timerText, { color: isFinishing ? ink : danger }]}>
          {formatRecordingDuration(elapsedSeconds)}
        </Text>

        {!isFinishing && (
          <View style={styles.eqWrap} accessibilityElementsHidden>
            {BAR_MULTIPLIERS.map((mult, idx) => {
              const clamped = Math.max(0.08, Math.min(1, audioLevel));
              const h = Math.round(4 + clamped * 16 * mult);
              return (
                <View
                  key={idx}
                  style={[
                    styles.eqBar,
                    {
                      height: h,
                      backgroundColor: isMicSilent ? mutedInk : danger,
                    },
                  ]}
                />
              );
            })}
          </View>
        )}

        <Text style={[styles.statusText, { color: ink }, dirStyle]} numberOfLines={1}>
          {isFinishing ? t('asr.finishing') : t('asr.speakNow')}
        </Text>

        {!isFinishing && (
          <TouchableOpacity
            testID={`${testID}-stop-btn`}
            onPress={onStop}
            style={[styles.stopBtn, { backgroundColor: dangerFill }]}
            activeOpacity={0.85}
          >
            <Feather name="square" size={10} color={readableTextOnFill(dangerFill)} />
            <Text style={[styles.stopBtnText, { color: readableTextOnFill(dangerFill) }]}>
              {t('asr.stopRecording')}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {isMicSilent && !hasTranscript && !isFinishing ? (
        <View style={[styles.silenceRow, { borderTopColor: `${honey}44` }]}>
          <Feather name="mic-off" size={13} color={honey} />
          <Text style={[styles.silenceText, { color: honey }, dirStyle]}>
            {t('asr.noSoundDetected')}
          </Text>
        </View>
      ) : showLiveTranscript ? (
        <View style={[styles.transcriptRow, { borderTopColor: border }]}>
          {hasTranscript ? (
            <Text
              testID={`${testID}-transcript`}
              style={[styles.transcriptText, { color: ink }, dirStyle]}
            >
              {committedText}
              {committedText && partialText ? ' ' : ''}
              {partialText ? (
                <Text style={{ color: accent }}>{partialText}</Text>
              ) : null}
            </Text>
          ) : (
            <Text style={[styles.transcriptPlaceholder, { color: mutedInk }, dirStyle]}>
              {t('asr.speakNow')}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  timerText: {
    fontFamily: 'Inter_700Bold',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  eqWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 20,
    minWidth: 22,
  },
  eqBar: {
    width: 3,
    borderRadius: 2,
  },
  statusText: {
    flex: 1,
    fontFamily: 'Inter_500Medium',
    fontSize: 13,
  },
  linkText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
  },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  stopBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
  },
  progressTrack: {
    height: 5,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  silenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderTopWidth: 1,
    paddingTop: 7,
  },
  silenceText: {
    flex: 1,
    fontFamily: 'Inter_500Medium',
    fontSize: 12,
  },
  transcriptRow: {
    borderTopWidth: 1,
    paddingTop: 7,
  },
  transcriptText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 14,
    lineHeight: 20,
  },
  transcriptPlaceholder: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    fontStyle: 'italic',
  },
});
