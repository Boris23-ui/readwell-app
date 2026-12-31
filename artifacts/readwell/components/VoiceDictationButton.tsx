import React, { useCallback, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/context/LanguageContext';
import { useVoiceRecognition } from '@/hooks/useVoiceRecognition';
import { ensureReadableAccent, readableTextOnFill } from '@/utils/colorContrast';
import { combineBaseAndDictation, type AsrContextBias, type AsrTranscriptSnapshot } from '@/utils/asr';
import type { AppLanguageCode } from '@/i18n';
import {
  VoiceRecordingStatusBanner,
  type VoiceRecordingStatusBannerProps,
} from './VoiceRecordingStatusBanner';

export interface VoiceDictationButtonProps {
  value: string;
  onChangeText: (nextText: string) => void;
  language?: AppLanguageCode;
  maxLength?: number;
  disabled?: boolean;
  variant?: 'compact' | 'pill';
  context?: AsrContextBias;
  onActiveBannerStateChange?: (bannerProps: VoiceRecordingStatusBannerProps | null) => void;
  testID?: string;
}

export { combineBaseAndDictation };

export function VoiceDictationButton({
  value,
  onChangeText,
  language: explicitLang,
  maxLength,
  disabled = false,
  variant = 'compact',
  context,
  onActiveBannerStateChange,
  testID = 'voice-dictation-btn',
}: VoiceDictationButtonProps) {
  const colors = useColors();
  const { language: appLanguage, t } = useLanguage();
  const targetLang = explicitLang ?? appLanguage;

  const baseTextRef = useRef('');
  const onChangeRef = useRef(onChangeText);
  onChangeRef.current = onChangeText;
  const maxLengthRef = useRef(maxLength);
  maxLengthRef.current = maxLength;

  const applySnapshot = useCallback((snap: AsrTranscriptSnapshot, isFinal: boolean) => {
    if (isFinal) {
      const committed = snap.committedText || snap.fullText;
      if (committed) {
        onChangeRef.current(
          combineBaseAndDictation(baseTextRef.current, committed, maxLengthRef.current),
        );
      }
      return;
    }
    const next = snap.fullText
      ? combineBaseAndDictation(baseTextRef.current, snap.fullText, maxLengthRef.current)
      : baseTextRef.current;
    onChangeRef.current(next);
  }, []);

  const asr = useVoiceRecognition({
    language: targetLang,
    maxDurationMs: 120_000,
    context,
    onTranscriptUpdate: (snap) => applySnapshot(snap, false),
    onFinalTranscript: (snap) => applySnapshot(snap, true),
  });

  useEffect(() => {
    if (disabled && (asr.state === 'listening' || asr.state === 'downloading')) {
      asr.cancel().catch(() => {});
    }
  }, [disabled, asr.state, asr.cancel]);

  useEffect(() => {
    if (!onActiveBannerStateChange) return;
    if (asr.state === 'idle') {
      onActiveBannerStateChange(null);
      return;
    }
    onActiveBannerStateChange({
      state: asr.state,
      elapsedSeconds: asr.elapsedSeconds,
      audioLevel: asr.audioLevel,
      downloadProgress: asr.downloadProgress,
      committedText: asr.committedText,
      partialText: asr.partialText,
      isMicSilent: asr.isMicSilent,
      errorMessage: asr.errorMessage,
      onStop: () => {
        asr.stop().catch(() => {});
      },
      onCancel: () => {
        asr.cancel().catch(() => {});
      },
      onDismissError: () => {
        asr.reset();
      },
      showLiveTranscript: true,
    });
  }, [
    onActiveBannerStateChange,
    asr.state,
    asr.elapsedSeconds,
    asr.audioLevel,
    asr.downloadProgress,
    asr.committedText,
    asr.partialText,
    asr.isMicSilent,
    asr.errorMessage,
    asr.stop,
    asr.cancel,
    asr.reset,
  ]);

  useEffect(() => {
    return () => {
      onActiveBannerStateChange?.(null);
    };
  }, [onActiveBannerStateChange]);

  const handlePress = () => {
    if (disabled) return;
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
    baseTextRef.current = value;
    asr.start().catch(() => {});
  };

  const isListening = asr.state === 'listening';
  const isDownloading = asr.state === 'downloading';
  const isChecking = asr.state === 'checking';
  const isFinishing = asr.state === 'finishing';
  const isBusy = isChecking || isFinishing;
  const pct = Math.round(asr.downloadProgress * 100);

  const activeFill = ensureReadableAccent(colors.destructive, '#FFFFFF', 4.5);
  const idleAccent = ensureReadableAccent(colors.primary, colors.card, 4.5);
  const labelText = isDownloading
    ? t('asr.downloadingPct', { percent: pct })
    : isListening
      ? t('asr.listening')
      : isChecking
        ? t('asr.starting')
        : isFinishing
          ? t('asr.finishing')
          : t('asr.dictate');

  if (variant === 'compact') {
    return (
      <TouchableOpacity
        testID={testID}
        onPress={handlePress}
        disabled={disabled || isBusy}
        accessibilityRole="button"
        accessibilityLabel={labelText}
        activeOpacity={0.8}
        style={[
          styles.compactBtn,
          {
            backgroundColor: isListening
              ? activeFill
              : isDownloading
                ? `${colors.primary}22`
                : colors.background,
            borderColor: isListening
              ? activeFill
              : isDownloading
                ? colors.primary
                : colors.border,
            opacity: disabled ? 0.45 : 1,
            transform: isListening ? [{ scale: 1 + asr.audioLevel * 0.12 }] : undefined,
          },
        ]}
      >
        {isBusy ? (
          <ActivityIndicator size="small" color={idleAccent} />
        ) : isDownloading ? (
          <Text style={[styles.compactPct, { color: idleAccent }]}>{pct}%</Text>
        ) : (
          <Feather
            name={isListening ? 'square' : 'mic'}
            size={isListening ? 14 : 18}
            color={isListening ? readableTextOnFill(activeFill) : idleAccent}
          />
        )}
        {!asr.isModelCached && asr.state === 'idle' && (
          <View
            style={[
              styles.downloadDot,
              { backgroundColor: colors.honeyDeep, borderColor: colors.card },
            ]}
          />
        )}
      </TouchableOpacity>
    );
  }

  return (
    <View style={styles.pillContainer}>
      <TouchableOpacity
        testID={testID}
        onPress={handlePress}
        disabled={disabled || isBusy}
        accessibilityRole="button"
        accessibilityLabel={labelText}
        activeOpacity={0.85}
        style={[
          styles.pillBtn,
          {
            backgroundColor: isListening
              ? activeFill
              : isDownloading
                ? `${colors.primary}1A`
                : `${colors.primary}12`,
            borderColor: isListening ? activeFill : `${colors.primary}44`,
            opacity: disabled ? 0.45 : 1,
          },
        ]}
      >
        {isBusy ? (
          <ActivityIndicator size="small" color={idleAccent} />
        ) : isDownloading ? (
          <Feather name="x" size={14} color={idleAccent} />
        ) : (
          <Feather
            name={isListening ? 'square' : 'mic'}
            size={14}
            color={isListening ? readableTextOnFill(activeFill) : idleAccent}
          />
        )}
        <Text
          style={[
            styles.pillLabel,
            { color: isListening ? readableTextOnFill(activeFill) : idleAccent },
          ]}
        >
          {labelText}
        </Text>
        {!asr.isModelCached && asr.state === 'idle' && (
          <Feather name="download" size={12} color={idleAccent} style={{ opacity: 0.75 }} />
        )}
      </TouchableOpacity>
      {!onActiveBannerStateChange && (
        <VoiceRecordingStatusBanner
          testID={`${testID}-banner`}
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
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pillContainer: {
    gap: 8,
    width: '100%',
  },
  compactBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  compactPct: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 10,
  },
  downloadDot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 7,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 13,
  },
});
