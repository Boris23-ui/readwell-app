import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_LANGUAGES, type AppLanguageCode } from '@/i18n';
import { useLanguage } from '@/context/LanguageContext';
import { confirmAction, showAlert } from '@/utils/alert';
import {
  cancelAsrModelDownload,
  getAsrModelStatus,
  isAsrSupported,
  prepareAsrModel,
  requestAsrMicrophonePermission,
  startAsrSession,
  type ActiveAsrSession,
  type AsrContextBias,
  type AsrTimedWord,
  type AsrTranscriptSnapshot,
} from '@/utils/asr';
import { formatMegabytes, resolveAsrModelForLanguage } from '@/utils/asrModels';

export type VoiceRecognitionState =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'listening'
  | 'finishing'
  | 'error';

export interface UseVoiceRecognitionOptions {
  language: AppLanguageCode;
  beam?: number;
  maxDurationMs?: number;
  context?: AsrContextBias;
  onTranscriptUpdate?: (snapshot: AsrTranscriptSnapshot) => void;
  onFinalTranscript?: (snapshot: AsrTranscriptSnapshot) => void;
}

const EMPTY_SNAPSHOT: AsrTranscriptSnapshot = {
  committedWords: [],
  partialWords: [],
  allWords: [],
  committedText: '',
  partialText: '',
  fullText: '',
  eouCount: 0,
};

export function useVoiceRecognition(options: UseVoiceRecognitionOptions) {
  const { t } = useLanguage();
  const [state, setState] = useState<VoiceRecognitionState>('idle');
  const [isModelCached, setIsModelCached] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [snapshot, setSnapshot] = useState<AsrTranscriptSnapshot>(EMPTY_SNAPSHOT);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sessionRef = useRef<ActiveAsrSession | null>(null);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      const active = sessionRef.current;
      sessionRef.current = null;
      active?.cancel().catch(() => {});
    };
  }, [clearTimer]);

  useEffect(() => {
    let active = true;
    getAsrModelStatus(options.language)
      .then((status) => {
        if (active) setIsModelCached(status.ready);
      })
      .catch(() => {
        if (active) setIsModelCached(false);
      });
    return () => {
      active = false;
    };
  }, [options.language]);

  const stop = useCallback(async (): Promise<AsrTranscriptSnapshot> => {
    clearTimer();
    const active = sessionRef.current;
    if (!active) {
      if (mountedRef.current) {
        setState('idle');
        setAudioLevel(0);
      }
      return snapshot;
    }
    sessionRef.current = null;
    if (mountedRef.current) {
      setState('finishing');
      setAudioLevel(0);
    }
    try {
      const finalSnap = await active.stop();
      if (mountedRef.current) {
        setSnapshot(finalSnap);
        setState('idle');
      }
      optionsRef.current.onFinalTranscript?.(finalSnap);
      return finalSnap;
    } catch (err: any) {
      const msg = err?.message || t('asr.errorGeneric');
      if (mountedRef.current) {
        setErrorMessage(msg);
        setState('error');
      }
      return snapshot;
    }
  }, [clearTimer, snapshot, t]);

  const cancel = useCallback(async () => {
    clearTimer();
    if (state === 'downloading') {
      await cancelAsrModelDownload();
      if (mountedRef.current) {
        setDownloadProgress(0);
        setState('idle');
      }
      return;
    }
    const active = sessionRef.current;
    sessionRef.current = null;
    await active?.cancel().catch(() => {});
    if (mountedRef.current) {
      setAudioLevel(0);
      setState('idle');
    }
  }, [clearTimer, state]);

  const reset = useCallback(() => {
    setSnapshot(EMPTY_SNAPSHOT);
    setErrorMessage(null);
    setAudioLevel(0);
    setDownloadProgress(0);
    if (state === 'error') {
      setState('idle');
    }
  }, [state]);

  const start = useCallback(async () => {
    const opts = optionsRef.current;
    if (state === 'listening' || state === 'finishing' || state === 'checking' || state === 'downloading') {
      return;
    }

    setErrorMessage(null);
    setState('checking');

    if (!isAsrSupported()) {
      setState('idle');
      await showAlert(t('asr.unsupportedTitle'), t('asr.unsupportedMsg'));
      return;
    }

    const permission = await requestAsrMicrophonePermission();
    if (permission !== 'granted') {
      if (mountedRef.current) setState('idle');
      await showAlert(t('asr.micPermissionTitle'), t('asr.micPermissionMsg'));
      return;
    }

    const status = await getAsrModelStatus(opts.language);
    if (!status.ready) {
      const spec = resolveAsrModelForLanguage(opts.language);
      const neededBytes =
        (!status.modelCached ? spec.model.compressedBytes : 0) +
        (!status.vadCached ? spec.vad.compressedBytes : 0);
      const langLabel = APP_LANGUAGES[opts.language]?.nativeLabel ?? opts.language.toUpperCase();
      const confirmed = await confirmAction({
        title: t('asr.downloadPromptTitle'),
        message: t('asr.downloadPromptMsg', {
          language: langLabel,
          sizeMb: formatMegabytes(neededBytes),
        }),
        confirmText: t('asr.downloadConfirm'),
        cancelText: t('common.cancel'),
      });
      if (!confirmed) {
        if (mountedRef.current) setState('idle');
        return;
      }

      if (mountedRef.current) {
        setState('downloading');
        setDownloadProgress(0);
      }

      try {
        await prepareAsrModel(opts.language, (ev) => {
          if (mountedRef.current) {
            setDownloadProgress(Math.max(0, Math.min(1, ev.progress)));
          }
        });
        if (mountedRef.current) {
          setIsModelCached(true);
          setDownloadProgress(1);
        }
      } catch (err: any) {
        if (mountedRef.current) {
          const msg = err?.message || t('asr.errorGeneric');
          const wasCancelled = /cancel/i.test(msg);
          setDownloadProgress(0);
          setState(wasCancelled ? 'idle' : 'error');
          if (!wasCancelled) {
            setErrorMessage(msg);
            showAlert(t('asr.downloadPromptTitle'), msg).catch(() => {});
          }
        }
        return;
      }
    }

    if (!mountedRef.current) return;

    setSnapshot(EMPTY_SNAPSHOT);
    setAudioLevel(0);

    try {
      const session = await startAsrSession({
        language: opts.language,
        beam: opts.beam ?? 4,
        context: opts.context,
        onUpdate: (nextSnap) => {
          if (!mountedRef.current) return;
          setSnapshot(nextSnap);
          optionsRef.current.onTranscriptUpdate?.(nextSnap);
        },
        onLevel: (lvl) => {
          if (mountedRef.current) setAudioLevel(lvl);
        },
        onError: (err) => {
          if (!mountedRef.current) return;
          setErrorMessage(err.message || t('asr.errorGeneric'));
          setState('error');
        },
      });
      if (!mountedRef.current) {
        await session.cancel().catch(() => {});
        return;
      }
      sessionRef.current = session;
      setState('listening');

      const maxMs = opts.maxDurationMs ?? 120_000;
      clearTimer();
      timerRef.current = setTimeout(() => {
        stop().catch(() => {});
      }, maxMs);
    } catch (err: any) {
      if (mountedRef.current) {
        const msg = err?.message || t('asr.errorGeneric');
        setErrorMessage(msg);
        setState('error');
        showAlert(t('asr.unsupportedTitle'), msg).catch(() => {});
      }
    }
  }, [clearTimer, state, stop, t]);

  return {
    state,
    isModelCached,
    downloadProgress,
    audioLevel,
    snapshot,
    committedText: snapshot.committedText,
    partialText: snapshot.partialText,
    combinedText: snapshot.fullText,
    words: snapshot.allWords as AsrTimedWord[],
    errorMessage,
    start,
    stop,
    cancel,
    reset,
  };
}
