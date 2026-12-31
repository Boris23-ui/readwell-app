import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_LANGUAGE_CODES } from '@/i18n';
import {
  setNativeTinyAsrBridgeForTest,
  type ReadWellTinyAsrNativeModule,
  type TinyAsrEventName,
} from '@/modules/readwell-tinyasr';
import {
  setNativeSpeechBridgeForTest,
  type ReadWellSpeechNativeModule,
} from '@/modules/readwell-speech';
import {
  AsrTranscriptAccumulator,
  combineBaseAndDictation,
  formatRecordingDuration,
  getAsrModelStatus,
  isAsrSupported,
  joinAsrWords,
  prepareAsrModel,
  startAsrSession,
} from './asr';
import {
  SILERO_VAD_ARCHIVE,
  TINYASR_MODEL_ARCHIVES,
  detectPassageLanguage,
  formatMegabytes,
  resolveAsrModelForLanguage,
} from './asrModels';

// Minimal mock for react-native Platform.OS in Node/Vitest environment.
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
}));

function createFakeNativeTinyAsr() {
  const listeners: Record<TinyAsrEventName, Set<(ev: any) => void>> = {
    onModelDownloadProgress: new Set(),
    onAsrEvents: new Set(),
    onAsrLevel: new Set(),
    onAsrError: new Set(),
  };

  let lastStartOpts: any = null;
  let lastPreparedOpts: any = null;

  const module: ReadWellTinyAsrNativeModule = {
    getCapabilities: vi.fn(async () => ({ available: true, linkedNativeEngine: true })),
    getMicrophonePermission: vi.fn(async () => 'granted' as const),
    requestMicrophonePermission: vi.fn(async () => 'granted' as const),
    getModelStatus: vi.fn(async () => ({ ready: true, modelCached: true, vadCached: true })),
    prepareModel: vi.fn(async (opts) => {
      lastPreparedOpts = opts;
      for (const l of listeners.onModelDownloadProgress) {
        l({
          modelId: opts.model.id,
          phase: 'downloading',
          bytesDownloaded: 100,
          totalBytes: 200,
          progress: 0.5,
        });
      }
      return { ready: true, modelCached: true, vadCached: true };
    }),
    cancelModelDownload: vi.fn(async () => {}),
    deleteCachedModels: vi.fn(async () => {}),
    startSession: vi.fn(async (opts) => {
      lastStartOpts = opts;
    }),
    stopSession: vi.fn(async () =>
      JSON.stringify([
        {
          type: 'commit',
          words: [
            { text: 'Hello', start: 0.1, end: 0.4, join: false },
            { text: 'world', start: 0.45, end: 0.8, join: false },
            { text: '.', start: 0.8, end: 0.85, join: true },
          ],
        },
      ]),
    ),
    cancelSession: vi.fn(async () => {}),
    addListener: vi.fn((name: TinyAsrEventName, listener: (ev: any) => void) => {
      listeners[name].add(listener);
      return {
        remove: () => listeners[name].delete(listener),
      };
    }),
  };

  return {
    module,
    listeners,
    emit(name: TinyAsrEventName, event: any) {
      for (const l of Array.from(listeners[name])) {
        l(event);
      }
    },
    getLastStartOpts: () => lastStartOpts,
    getLastPreparedOpts: () => lastPreparedOpts,
  };
}

describe('asrModels catalog & detection', () => {
  it('maps all 10 app languages to pinned archives with 64-hex SHA-256 digests', () => {
    expect(SILERO_VAD_ARCHIVE.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(SILERO_VAD_ARCHIVE.compressedBytes).toBeGreaterThan(0);

    for (const [id, archive] of Object.entries(TINYASR_MODEL_ARCHIVES)) {
      expect(archive.sha256, id).toMatch(/^[a-f0-9]{64}$/);
      expect(archive.compressedBytes, id).toBeGreaterThan(10_000_000);
      expect(archive.url, id).toContain('0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239');
    }

    for (const code of APP_LANGUAGE_CODES) {
      const resolved = resolveAsrModelForLanguage(code);
      expect(resolved.appLanguage).toBe(code);
      expect(resolved.tinyasrLang.length).toBeGreaterThan(0);
      expect(resolved.totalDownloadBytes).toBe(
        resolved.model.compressedBytes + SILERO_VAD_ARCHIVE.compressedBytes,
      );
    }
  });

  it('shares multilingual packs across related languages', () => {
    expect(resolveAsrModelForLanguage('en').model.id).toBe(resolveAsrModelForLanguage('ru').model.id);
    expect(resolveAsrModelForLanguage('es').model.id).toBe(resolveAsrModelForLanguage('it').model.id);
    expect(resolveAsrModelForLanguage('es').model.id).toBe(resolveAsrModelForLanguage('pt').model.id);
    expect(resolveAsrModelForLanguage('fr').model.id).toBe(resolveAsrModelForLanguage('de').model.id);
  });

  it('detects passage script language accurately', () => {
    expect(detectPassageLanguage('今日は良い天気ですね。', 'en')).toBe('ja');
    expect(detectPassageLanguage('阅读是了解世界的一扇窗口。', 'en')).toBe('zh');
    expect(detectPassageLanguage('القراءة مفتاح المعرفة والحكمة.', 'en')).toBe('ar');
    expect(detectPassageLanguage('Чтение помогает лучше понимать мир.', 'en')).toBe('ru');
    expect(detectPassageLanguage('Reading builds empathy and clarity.', 'es')).toBe('es');
  });

  it('formats download sizes cleanly in megabytes', () => {
    expect(formatMegabytes(35_337_796)).toBe('35.3');
    expect(formatMegabytes(0)).toBe('0.0');
  });
});

describe('AsrTranscriptAccumulator & word joining', () => {
  it('respects join flags for punctuation and CJK characters', () => {
    expect(
      joinAsrWords([
        { text: 'Hello', start: 0, end: 0.3 },
        { text: ',', start: 0.3, end: 0.31, join: true },
        { text: 'reader', start: 0.4, end: 0.8 },
        { text: '!', start: 0.8, end: 0.82, join: true },
      ]),
    ).toBe('Hello, reader!');

    expect(
      joinAsrWords([
        { text: '你', start: 0, end: 0.2 },
        { text: '好', start: 0.2, end: 0.4 },
        { text: '世', start: 0.4, end: 0.6 },
        { text: '界', start: 0.6, end: 0.8 },
      ]),
    ).toBe('你好世界');
  });

  it('handles partial, commit, replace, eou, and malformed JSON safely', () => {
    const acc = new AsrTranscriptAccumulator();
    acc.applyEventsJson('not valid json {{{');
    expect(acc.snapshot().fullText).toBe('');

    const s1 = acc.applyEvents([
      {
        type: 'partial',
        open: [{ text: 'The', start: 0.1, end: 0.2 }],
        tail: [{ text: 'book', start: 0.2, end: 0.4 }],
      },
    ]);
    expect(s1.committedText).toBe('');
    expect(s1.partialText).toBe('The book');
    expect(s1.fullText).toBe('The book');

    const s2 = acc.applyEvents([
      { type: 'commit', words: [{ text: 'The', start: 0.1, end: 0.2 }, { text: 'book', start: 0.2, end: 0.4 }] },
      { type: 'eou', at: 1.2, p: 0.94 },
    ]);
    expect(s2.committedText).toBe('The book');
    expect(s2.partialText).toBe('');
    expect(s2.eouCount).toBe(1);

    const s3 = acc.applyEvents([
      {
        type: 'replace',
        words: [
          { text: 'The', start: 0.1, end: 0.2 },
          { text: 'book', start: 0.2, end: 0.4 },
          { text: '.', start: 0.4, end: 0.45, join: true },
        ],
      },
    ]);
    expect(s3.fullText).toBe('The book.');
  });
});

describe('combineBaseAndDictation', () => {
  it('appends dictated text without erasing existing draft text and enforces maxLength', () => {
    expect(combineBaseAndDictation('', 'Hello world')).toBe('Hello world');
    expect(combineBaseAndDictation('My thought:', 'it feels hopeful.')).toBe('My thought: it feels hopeful.');
    expect(combineBaseAndDictation('Line 1\n', 'Line 2')).toBe('Line 1\nLine 2');
    expect(combineBaseAndDictation('12345', '67890', 8)).toBe('12345 67');
  });

  it('formats recording duration cleanly as M:SS', () => {
    expect(formatRecordingDuration(0)).toBe('0:00');
    expect(formatRecordingDuration(4)).toBe('0:04');
    expect(formatRecordingDuration(75)).toBe('1:15');
    expect(formatRecordingDuration(-3)).toBe('0:00');
  });

  it('detects sustained native microphone silence and clears once speech arrives', async () => {
    const fakeAsr = createFakeNativeTinyAsr();
    setNativeTinyAsrBridgeForTest(fakeAsr.module);
    const silenceEvents: boolean[] = [];

    const session = await startAsrSession({
      language: 'en',
      onMicSilenceChange: (silent) => silenceEvents.push(silent),
    });

    for (let i = 0; i < 25; i++) {
      fakeAsr.emit('onAsrLevel', { sessionId: session.sessionId, level: 0.002 });
    }
    expect(silenceEvents).toEqual([true]);

    fakeAsr.emit('onAsrLevel', { sessionId: session.sessionId, level: 0.25 });
    expect(silenceEvents).toEqual([true, false]);

    await session.cancel();
    setNativeTinyAsrBridgeForTest(undefined);
  });
});

describe('native TinyASR bridge integration', () => {
  beforeEach(() => {
    setNativeTinyAsrBridgeForTest(undefined);
    setNativeSpeechBridgeForTest(undefined);
  });

  afterEach(() => {
    setNativeTinyAsrBridgeForTest(undefined);
    setNativeSpeechBridgeForTest(undefined);
  });

  it('reports unsupported when native module is absent', () => {
    setNativeTinyAsrBridgeForTest(null);
    expect(isAsrSupported()).toBe(false);
  });

  it('stops active TTS, forwards context bias, streams events, and cleans up listeners', async () => {
    const fakeAsr = createFakeNativeTinyAsr();
    const stopSpy = vi.fn(async () => {});
    const fakeTts: ReadWellSpeechNativeModule = {
      isAvailable: () => true,
      speak: vi.fn(async () => 'u1'),
      stop: stopSpy,
    };
    setNativeTinyAsrBridgeForTest(fakeAsr.module);
    setNativeSpeechBridgeForTest(fakeTts);

    expect(isAsrSupported()).toBe(true);
    expect((await getAsrModelStatus('fr')).ready).toBe(true);

    const progressEvents: number[] = [];
    await prepareAsrModel('fr', (ev) => progressEvents.push(ev.progress));
    expect(progressEvents).toEqual([0.5]);
    expect(fakeAsr.getLastPreparedOpts().model.fileName).toBe('fr-de.tzf');

    const updates: string[] = [];
    const levels: number[] = [];
    const session = await startAsrSession({
      language: 'en',
      context: { title: 'Moby-Dick', description: 'Herman Melville' },
      onUpdate: (snap) => updates.push(snap.fullText),
      onLevel: (lvl) => levels.push(lvl),
    });

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(fakeAsr.getLastStartOpts().language).toBe('en');
    expect(fakeAsr.getLastStartOpts().contextTitle).toBe('Moby-Dick');

    fakeAsr.emit('onAsrLevel', { sessionId: session.sessionId, level: 0.72 });
    fakeAsr.emit('onAsrEvents', {
      sessionId: session.sessionId,
      eventsJson: JSON.stringify([{ type: 'partial', open: [{ text: 'Hello', start: 0.1, end: 0.3 }] }]),
    });

    expect(levels).toEqual([0.72]);
    expect(updates).toEqual(['Hello']);

    const finalSnap = await session.stop();
    expect(finalSnap.committedText).toBe('Hello world.');
    expect(fakeAsr.listeners.onAsrEvents.size).toBe(0);
    expect(fakeAsr.listeners.onAsrLevel.size).toBe(0);
    expect(fakeAsr.listeners.onAsrError.size).toBe(0);
  });
});

describe('prebuilt TinyASR WebAssembly ABI', () => {
  const RELAXED_SIMD_PROBE = new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0,
    1, 5, 1, 96, 0, 1, 123,
    3, 2, 1, 0,
    10, 15, 1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 129, 2, 11,
  ]);

  const REQUIRED_FN_EXPORTS = [
    'tinyasr_version',
    'tinyasr_alloc',
    'tinyasr_dealloc',
    'tinyasr_clock',
    'tinyasr_load',
    'tinyasr_free',
    'tinyasr_session_new',
    'tinyasr_session_set_context',
    'tinyasr_session_push',
    'tinyasr_session_finish',
    'tinyasr_session_free',
  ] as const;

  function verifyWasmBinary(fileName: string) {
    const wasmPath = path.resolve(__dirname, '../public/tinyasr', fileName);
    const bytes = fs.readFileSync(wasmPath);
    const mod = new WebAssembly.Module(bytes);
    const inst = new WebAssembly.Instance(mod, { env: { now: () => 0 } });
    const ex = inst.exports as Record<string, any>;

    expect(ex.memory).toBeInstanceOf(WebAssembly.Memory);
    for (const name of REQUIRED_FN_EXPORTS) {
      expect(typeof ex[name], `${fileName} missing export ${name}`).toBe('function');
    }

    expect(ex.tinyasr_version()).toBe(10);

    const asrPtr = ex.tinyasr_alloc(16);
    const vadPtr = ex.tinyasr_alloc(16);
    const errPtr = ex.tinyasr_alloc(512);
    expect(asrPtr).toBeGreaterThan(0);
    expect(vadPtr).toBeGreaterThan(0);
    expect(errPtr).toBeGreaterThan(0);
    expect(asrPtr % 16).toBe(0);
    expect(errPtr + 512).toBeLessThanOrEqual(ex.memory.buffer.byteLength);

    const mem = new Uint8Array(ex.memory.buffer);
    mem.fill(0, errPtr, errPtr + 512);
    const loaded = ex.tinyasr_load(asrPtr, 16, vadPtr, 16, errPtr, 512);
    expect(loaded).toBe(0);

    const afterMem = new Uint8Array(ex.memory.buffer);
    let end = errPtr;
    while (end < errPtr + 512 && afterMem[end] !== 0) end += 1;
    const errText = new TextDecoder().decode(afterMem.subarray(errPtr, end));
    expect(errText.length).toBeGreaterThan(0);

    ex.tinyasr_dealloc(asrPtr, 16);
    ex.tinyasr_dealloc(vadPtr, 16);
    ex.tinyasr_dealloc(errPtr, 512);
  }

  it('instantiates tinyasr.wasm and validates C ABI exports and error handling', () => {
    verifyWasmBinary('tinyasr.wasm');
  });

  it('instantiates tinyasr-relaxed.wasm when runtime supports Relaxed SIMD', () => {
    if (!WebAssembly.validate(RELAXED_SIMD_PROBE)) {
      return;
    }
    verifyWasmBinary('tinyasr-relaxed.wasm');
  });
});
