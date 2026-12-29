export interface SpeechSpeakOptions {
  text: string;
  rate?: number;
  pitch?: number;
  language?: string;
  utteranceId?: string;
}

export interface SpeechDoneEvent {
  utteranceId: string;
}

export interface SpeechErrorEvent {
  utteranceId: string;
  error?: string;
}

export interface SpeechEventSubscription {
  remove: () => void;
}

export interface ReadWellSpeechNativeModule {
  isAvailable?: () => boolean;
  speak: (options: SpeechSpeakOptions) => Promise<string>;
  stop: () => Promise<void>;
  isSpeaking?: () => Promise<boolean>;
  addListener?: (
    eventName: 'onSpeechDone' | 'onSpeechError',
    listener: (event: any) => void,
  ) => SpeechEventSubscription;
}

let testSpeechBridgeOverride: ReadWellSpeechNativeModule | null | undefined = undefined;

/** Inject or clear a mock native speech bridge in unit tests. */
export function setNativeSpeechBridgeForTest(
  bridge: ReadWellSpeechNativeModule | null | undefined,
): void {
  testSpeechBridgeOverride = bridge;
}

/**
 * Safely resolves the ReadWellSpeech native Expo module.
 * Returns null in Expo Go, on Web, or in Node/Vitest environments without crashing.
 */
export function getOptionalReadWellSpeech(): ReadWellSpeechNativeModule | null {
  if (testSpeechBridgeOverride !== undefined) {
    return testSpeechBridgeOverride;
  }

  try {
    // Dynamic require prevents Vitest Node-environment import failures.
    const expo = require('expo');
    if (typeof expo?.requireOptionalNativeModule === 'function') {
      return expo.requireOptionalNativeModule('ReadWellSpeech') ?? null;
    }
  } catch {
    // Ignore when running outside Expo runtime (e.g., unit tests).
  }
  return null;
}
