import { Platform } from 'react-native';

export interface SpeakOptions {
  rate?: number;
  pitch?: number;
  onDone?: () => void;
  onError?: (err: unknown) => void;
}

let activeUtterance: any = null;

export function isTtsSupported(): boolean {
  if (Platform.OS === 'web') {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined'
    );
  }
  try {
    const expoSpeech = require('expo-speech');
    return Boolean(expoSpeech && typeof expoSpeech.speak === 'function');
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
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

  if (Platform.OS === 'web') {
    if (!isTtsSupported()) return false;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.rate = rate;
      utterance.pitch = options.pitch ?? 1.0;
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

  try {
    const expoSpeech = require('expo-speech');
    if (expoSpeech && typeof expoSpeech.speak === 'function') {
      expoSpeech.stop?.();
      expoSpeech.speak(clean, {
        rate,
        pitch: options.pitch ?? 1.0,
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
