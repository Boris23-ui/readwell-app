import { Platform } from 'react-native';
import {
  getOptionalReadWellSpeech,
  type SpeechDoneEvent,
  type SpeechErrorEvent,
  type SpeechEventSubscription,
} from '@/modules/readwell-speech';

export interface SpeakOptions {
  rate?: number;
  pitch?: number;
  language?: string;
  onDone?: () => void;
  onError?: (err: unknown) => void;
}

let activeUtterance: any = null;
let activeToken = 0;
let activeUtteranceId: string | null = null;
let activeSubscriptions: SpeechEventSubscription[] = [];
let utteranceCounter = 0;

function clearNativeListeners(): void {
  const subs = activeSubscriptions;
  activeSubscriptions = [];
  for (const sub of subs) {
    try {
      sub?.remove?.();
    } catch {
      // ignore cleanup errors
    }
  }
}

function nextUtteranceId(): string {
  utteranceCounter += 1;
  return `rw-tts-${Date.now()}-${utteranceCounter}`;
}

function getAvailableNativeSpeech() {
  const nativeSpeech = getOptionalReadWellSpeech();
  if (!nativeSpeech || typeof nativeSpeech.speak !== 'function') {
    return null;
  }
  const available =
    typeof nativeSpeech.isAvailable === 'function' ? Boolean(nativeSpeech.isAvailable()) : true;
  return available ? nativeSpeech : null;
}

export function isTtsSupported(): boolean {
  if (Platform.OS === 'web') {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }
  if (getAvailableNativeSpeech()) {
    return true;
  }
  try {
    const expoSpeech = require('expo-speech');
    return Boolean(expoSpeech && typeof expoSpeech.speak === 'function');
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  activeToken += 1;
  activeUtteranceId = null;
  clearNativeListeners();

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    activeUtterance = null;
    return;
  }

  const nativeSpeech = getOptionalReadWellSpeech();
  if (nativeSpeech && typeof nativeSpeech.stop === 'function') {
    try {
      Promise.resolve(nativeSpeech.stop()).catch(() => {
        // ignore native stop rejections
      });
    } catch {
      // ignore
    }
    return;
  }

  try {
    const expoSpeech = require('expo-speech');
    expoSpeech?.stop?.();
  } catch {
    // ignore
  }
}

export function speakText(text: string, options: SpeakOptions = {}): boolean {
  const clean = text.trim();
  if (!clean) return false;

  const rate = typeof options.rate === 'number' && Number.isFinite(options.rate)
    ? Math.max(0.5, Math.min(2.0, options.rate))
    : 1.0;

  const pitch = typeof options.pitch === 'number' && Number.isFinite(options.pitch)
    ? Math.max(0.5, Math.min(2.0, options.pitch))
    : 1.0;

  if (Platform.OS === 'web') {
    if (!isTtsSupported()) return false;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.rate = rate;
      utterance.pitch = pitch;
      if (options.language) {
        utterance.lang = options.language;
      }
      utterance.onend = () => {
        activeUtterance = null;
        options.onDone?.();
      };
      utterance.onerror = (event) => {
        activeUtterance = null;
        // 'interrupted' and 'canceled' happen naturally when skipping/stopping
        if ((event as any)?.error !== 'interrupted' && (event as any)?.error !== 'canceled') {
          options.onError?.(event);
        }
      };
      activeUtterance = utterance;
      window.speechSynthesis.speak(utterance);
      return true;
    } catch (err) {
      options.onError?.(err);
      return false;
    }
  }

  activeToken += 1;
  const myToken = activeToken;
  clearNativeListeners();

  const nativeSpeech = getAvailableNativeSpeech();
  if (nativeSpeech) {
    const utteranceId = nextUtteranceId();
    activeUtteranceId = utteranceId;

    if (typeof nativeSpeech.addListener === 'function') {
      const doneSub = nativeSpeech.addListener('onSpeechDone', (event: SpeechDoneEvent) => {
        if (myToken !== activeToken || activeUtteranceId !== utteranceId) return;
        if (!event || event.utteranceId !== utteranceId) return;
        activeUtteranceId = null;
        clearNativeListeners();
        options.onDone?.();
      });
      if (doneSub) {
        activeSubscriptions.push(doneSub);
      }

      const errorSub = nativeSpeech.addListener('onSpeechError', (event: SpeechErrorEvent) => {
        if (myToken !== activeToken || activeUtteranceId !== utteranceId) return;
        if (!event || event.utteranceId !== utteranceId) return;
        activeUtteranceId = null;
        clearNativeListeners();
        options.onError?.(event.error ?? event);
      });
      if (errorSub) {
        activeSubscriptions.push(errorSub);
      }
    }

    try {
      const speakPromise = nativeSpeech.speak({
        text: clean,
        rate,
        pitch,
        ...(options.language ? { language: options.language } : {}),
        utteranceId,
      });
      Promise.resolve(speakPromise).catch((err) => {
        if (myToken !== activeToken || activeUtteranceId !== utteranceId) return;
        activeUtteranceId = null;
        clearNativeListeners();
        options.onError?.(err);
      });
      return true;
    } catch (err) {
      if (myToken === activeToken && activeUtteranceId === utteranceId) {
        activeUtteranceId = null;
        clearNativeListeners();
      }
      options.onError?.(err);
      return false;
    }
  }

  activeUtteranceId = null;
  try {
    const expoSpeech = require('expo-speech');
    if (expoSpeech && typeof expoSpeech.speak === 'function') {
      expoSpeech.stop?.();
      expoSpeech.speak(clean, {
        rate,
        pitch,
        ...(options.language ? { language: options.language } : {}),
        onDone: options.onDone,
        onError: options.onError,
      });
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}
