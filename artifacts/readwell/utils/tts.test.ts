import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockPlatform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' | 'web' }));

vi.mock('react-native', () => ({
  Platform: mockPlatform,
}));

import {
  setNativeSpeechBridgeForTest,
  type ReadWellSpeechNativeModule,
  type SpeechDoneEvent,
  type SpeechErrorEvent,
} from '@/modules/readwell-speech';
import { isTtsSupported, speakText, stopSpeaking } from './tts';

interface FakeSpeechBridge {
  module: ReadWellSpeechNativeModule;
  speak: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  isAvailable: ReturnType<typeof vi.fn>;
  addListener: ReturnType<typeof vi.fn>;
  removeFns: Array<ReturnType<typeof vi.fn>>;
  emitDone: (event: SpeechDoneEvent) => void;
  emitError: (event: SpeechErrorEvent) => void;
  activeListenerCount: (eventName: 'onSpeechDone' | 'onSpeechError') => number;
}

function createFakeSpeechBridge(options?: {
  available?: boolean;
  includeIsAvailable?: boolean;
  stopImpl?: () => Promise<void>;
  speakImpl?: (opts: any) => Promise<string>;
}): FakeSpeechBridge {
  const listeners: Record<'onSpeechDone' | 'onSpeechError', Set<(event: any) => void>> = {
    onSpeechDone: new Set(),
    onSpeechError: new Set(),
  };
  const removeFns: Array<ReturnType<typeof vi.fn>> = [];

  const isAvailable = vi.fn(() => options?.available ?? true);
  const speak = vi.fn(
    options?.speakImpl ?? (async (opts: any) => String(opts?.utteranceId ?? 'generated-id')),
  );
  const stop = vi.fn(options?.stopImpl ?? (async () => {}));
  const addListener = vi.fn(
    (eventName: 'onSpeechDone' | 'onSpeechError', listener: (event: any) => void) => {
      listeners[eventName].add(listener);
      const remove = vi.fn(() => {
        listeners[eventName].delete(listener);
      });
      removeFns.push(remove);
      return { remove };
    },
  );

  const mod: ReadWellSpeechNativeModule = {
    ...(options?.includeIsAvailable === false ? {} : { isAvailable }),
    speak,
    stop,
    addListener,
  };

  return {
    module: mod,
    speak,
    stop,
    isAvailable,
    addListener,
    removeFns,
    emitDone: (event) => {
      for (const listener of Array.from(listeners.onSpeechDone)) {
        listener(event);
      }
    },
    emitError: (event) => {
      for (const listener of Array.from(listeners.onSpeechError)) {
        listener(event);
      }
    },
    activeListenerCount: (eventName) => listeners[eventName].size,
  };
}

describe('utils/tts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPlatform.OS = 'ios';
    setNativeSpeechBridgeForTest(undefined);
  });

  afterEach(() => {
    stopSpeaking();
    setNativeSpeechBridgeForTest(undefined);
  });

  it('reports TTS supported when native ReadWellSpeech is available', () => {
    const fake = createFakeSpeechBridge({ available: true });
    setNativeSpeechBridgeForTest(fake.module);

    expect(isTtsSupported()).toBe(true);
    expect(fake.isAvailable).toHaveBeenCalledTimes(1);
  });

  it('defaults native availability to true when isAvailable is omitted', () => {
    const fake = createFakeSpeechBridge({ includeIsAvailable: false });
    setNativeSpeechBridgeForTest(fake.module);

    expect(isTtsSupported()).toBe(true);
  });

  it('falls back safely when native bridge is null', () => {
    setNativeSpeechBridgeForTest(null);

    expect(isTtsSupported()).toBe(false);
    expect(speakText('Hello world')).toBe(false);
    expect(() => stopSpeaking()).not.toThrow();
  });

  it('falls back safely when native bridge reports unavailable', () => {
    const fake = createFakeSpeechBridge({ available: false });
    setNativeSpeechBridgeForTest(fake.module);

    expect(isTtsSupported()).toBe(false);
    expect(speakText('Hello world')).toBe(false);
    expect(fake.speak).not.toHaveBeenCalled();
  });

  it('returns false without speaking for empty or whitespace text', () => {
    const fake = createFakeSpeechBridge();
    setNativeSpeechBridgeForTest(fake.module);

    expect(speakText('')).toBe(false);
    expect(speakText('   \n\t  ')).toBe(false);
    expect(fake.speak).not.toHaveBeenCalled();
  });

  it('clamps rate and pitch to [0.5, 2.0] and forwards optional language', () => {
    const fake = createFakeSpeechBridge();
    setNativeSpeechBridgeForTest(fake.module);

    expect(speakText('  Slow sample  ', { rate: 0.1, pitch: 3.5, language: 'fr-FR' })).toBe(true);
    expect(fake.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: 'Slow sample',
        rate: 0.5,
        pitch: 2.0,
        language: 'fr-FR',
        utteranceId: expect.any(String),
      }),
    );

    expect(speakText('Fast sample', { rate: 4.0, pitch: 0.2 })).toBe(true);
    expect(fake.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: 'Fast sample',
        rate: 2.0,
        pitch: 0.5,
      }),
    );

    expect(speakText('Invalid rate', { rate: Number.NaN, pitch: Number.POSITIVE_INFINITY })).toBe(
      true,
    );
    expect(fake.speak).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: 'Invalid rate',
        rate: 1.0,
        pitch: 1.0,
      }),
    );
  });

  it('emits onDone only for the matching utteranceId and cleans up listeners', () => {
    const fake = createFakeSpeechBridge();
    setNativeSpeechBridgeForTest(fake.module);

    const onDone = vi.fn();
    expect(speakText('Chapter one', { onDone })).toBe(true);

    const firstId = fake.speak.mock.calls[0][0].utteranceId as string;
    expect(fake.activeListenerCount('onSpeechDone')).toBe(1);
    expect(fake.activeListenerCount('onSpeechError')).toBe(1);

    // Mismatched ID must be ignored
    fake.emitDone({ utteranceId: 'other-id' });
    expect(onDone).not.toHaveBeenCalled();
    expect(fake.activeListenerCount('onSpeechDone')).toBe(1);

    // Matching ID triggers onDone and detaches listeners
    fake.emitDone({ utteranceId: firstId });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(fake.activeListenerCount('onSpeechDone')).toBe(0);
    expect(fake.activeListenerCount('onSpeechError')).toBe(0);
  });

  it('forwards onError only for matching utteranceId', () => {
    const fake = createFakeSpeechBridge();
    setNativeSpeechBridgeForTest(fake.module);

    const onError = vi.fn();
    expect(speakText('Chapter two', { onError })).toBe(true);

    const id = fake.speak.mock.calls[0][0].utteranceId as string;
    fake.emitError({ utteranceId: 'stale-id', error: 'stale failure' });
    expect(onError).not.toHaveBeenCalled();

    fake.emitError({ utteranceId: id, error: 'synthesis failed' });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('synthesis failed');
    expect(fake.activeListenerCount('onSpeechDone')).toBe(0);
    expect(fake.activeListenerCount('onSpeechError')).toBe(0);
  });

  it('handles stopSpeaking by cancelling, detaching listeners, and swallowing rejections', async () => {
    const fake = createFakeSpeechBridge({
      stopImpl: async () => {
        throw new Error('stop failed');
      },
    });
    setNativeSpeechBridgeForTest(fake.module);

    const onDone = vi.fn();
    speakText('Long passage', { onDone });
    const id = fake.speak.mock.calls[0][0].utteranceId as string;

    expect(() => stopSpeaking()).not.toThrow();
    await Promise.resolve();

    expect(fake.stop).toHaveBeenCalledTimes(1);
    expect(fake.activeListenerCount('onSpeechDone')).toBe(0);
    expect(fake.activeListenerCount('onSpeechError')).toBe(0);

    // Late completion after stop must not invoke callback
    fake.emitDone({ utteranceId: id });
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ignores stale events during rapid back-to-back utterance replacement', () => {
    const fake = createFakeSpeechBridge();
    setNativeSpeechBridgeForTest(fake.module);

    const onDoneFirst = vi.fn();
    const onErrorFirst = vi.fn();
    const onDoneSecond = vi.fn();

    speakText('First sentence', { onDone: onDoneFirst, onError: onErrorFirst });
    const firstId = fake.speak.mock.calls[0][0].utteranceId as string;

    speakText('Second sentence', { onDone: onDoneSecond });
    const secondId = fake.speak.mock.calls[1][0].utteranceId as string;

    expect(secondId).not.toBe(firstId);
    expect(fake.activeListenerCount('onSpeechDone')).toBe(1);
    expect(fake.activeListenerCount('onSpeechError')).toBe(1);

    // Stale events from first utterance must never fire
    fake.emitDone({ utteranceId: firstId });
    fake.emitError({ utteranceId: firstId, error: 'late error' });
    expect(onDoneFirst).not.toHaveBeenCalled();
    expect(onErrorFirst).not.toHaveBeenCalled();
    expect(onDoneSecond).not.toHaveBeenCalled();

    // Matching event from second utterance fires cleanly
    fake.emitDone({ utteranceId: secondId });
    expect(onDoneSecond).toHaveBeenCalledTimes(1);
  });

  it('forwards rejected speak() promises to onError and cleans up listeners', async () => {
    const rejection = new Error('native engine crashed');
    const fake = createFakeSpeechBridge({
      speakImpl: async () => {
        throw rejection;
      },
    });
    setNativeSpeechBridgeForTest(fake.module);

    const onError = vi.fn();
    expect(speakText('Crash test', { onError })).toBe(true);

    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(rejection);
    expect(fake.activeListenerCount('onSpeechDone')).toBe(0);
    expect(fake.activeListenerCount('onSpeechError')).toBe(0);
  });
});
