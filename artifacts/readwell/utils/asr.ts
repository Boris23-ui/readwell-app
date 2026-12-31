import { Platform } from 'react-native';
import type { AppLanguageCode } from '@/i18n';
import {
  getOptionalReadWellTinyAsr,
  type TinyAsrDownloadProgressEvent,
  type TinyAsrEventSubscription,
  type TinyAsrModelStatus,
  type TinyAsrPermissionStatus,
} from '@/modules/readwell-tinyasr';
import { stopSpeaking } from '@/utils/tts';
import { resolveAsrModelForLanguage } from './asrModels';
import {
  unlockWebAudioFromGesture,
  webTinyAsrEngine,
  type WebTinyAsrEngine,
} from './tinyasrWebEngine';

export { unlockWebAudioFromGesture };

export interface AsrTimedWord {
  text: string;
  start: number;
  end: number;
  join?: boolean;
}

export type AsrRawEvent =
  | { type: 'commit'; words: AsrTimedWord[] }
  | { type: 'replace'; words: AsrTimedWord[] }
  | { type: 'partial'; open?: AsrTimedWord[]; tail?: AsrTimedWord[] }
  | { type: 'eou'; at: number; p: number };

export interface AsrTranscriptSnapshot {
  committedWords: AsrTimedWord[];
  partialWords: AsrTimedWord[];
  allWords: AsrTimedWord[];
  committedText: string;
  partialText: string;
  fullText: string;
  eouCount: number;
}

export interface AsrContextBias {
  title?: string;
  description?: string;
  caption?: string;
  score?: number;
}

export interface StartAsrSessionParams {
  language: AppLanguageCode;
  beam?: number;
  context?: AsrContextBias;
  onUpdate?: (snapshot: AsrTranscriptSnapshot) => void;
  onLevel?: (level: number) => void;
  onMicSilenceChange?: (silent: boolean, micLabel?: string) => void;
  onError?: (err: Error) => void;
}

export interface ActiveAsrSession {
  sessionId: string;
  stop: () => Promise<AsrTranscriptSnapshot>;
  cancel: () => Promise<void>;
}

const CJK_CHAR_RE = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/;

function endsWithCjk(text: string): boolean {
  if (!text) return false;
  return CJK_CHAR_RE.test(text.charAt(text.length - 1));
}

function startsWithCjk(text: string): boolean {
  if (!text) return false;
  return CJK_CHAR_RE.test(text.charAt(0));
}

/**
 * Joins TinyASR word tokens honoring `word.join` flags, newlines, and CJK
 * no-space conventions.
 */
export function joinAsrWords(words: AsrTimedWord[], prevHasText = false, prevChar = ''): string {
  let out = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w || typeof w.text !== 'string' || w.text.length === 0) continue;
    const text = w.text;
    const hasPrior = i > 0 ? out.length > 0 : prevHasText;
    const priorTail = i > 0 ? out : prevChar;
    const shouldSkipSpace =
      !hasPrior ||
      Boolean(w.join) ||
      text.startsWith('\n') ||
      priorTail.endsWith('\n') ||
      (endsWithCjk(priorTail) && startsWithCjk(text));

    out += (shouldSkipSpace ? '' : ' ') + text;
  }
  return out;
}

/**
 * Combines an existing input draft with newly dictated text without erasing
 * previously typed text, optionally enforcing a maxLength cap.
 */
export function combineBaseAndDictation(
  baseText: string,
  dictatedText: string,
  maxLength?: number,
): string {
  const base = baseText.replace(/[ \t]+$/, '');
  const dictated = dictatedText.trim();
  if (!dictated) return baseText;
  const separator = base.length > 0 && !/[\s\n]$/.test(base) ? ' ' : '';
  const combined = `${base}${separator}${dictated}`;
  if (typeof maxLength === 'number' && maxLength > 0 && combined.length > maxLength) {
    return combined.slice(0, maxLength);
  }
  return combined;
}

/** Formats elapsed recording seconds as M:SS (e.g. 4 -> "0:04", 75 -> "1:15"). */
export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export class AsrTranscriptAccumulator {
  private committed: AsrTimedWord[] = [];
  private partial: AsrTimedWord[] = [];
  private eouCount = 0;

  reset(): void {
    this.committed = [];
    this.partial = [];
    this.eouCount = 0;
  }

  applyEventsJson(eventsJson: string): AsrTranscriptSnapshot {
    if (!eventsJson || !eventsJson.trim()) {
      return this.snapshot();
    }
    try {
      const parsed = JSON.parse(eventsJson);
      if (Array.isArray(parsed)) {
        return this.applyEvents(parsed as AsrRawEvent[]);
      }
    } catch {
      // Ignore malformed JSON chunks gracefully.
    }
    return this.snapshot();
  }

  applyEvents(events: AsrRawEvent[]): AsrTranscriptSnapshot {
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue;
      switch (ev.type) {
        case 'commit':
          if (Array.isArray(ev.words)) {
            this.committed = [...this.committed, ...ev.words];
            this.partial = [];
          }
          break;
        case 'replace':
          if (Array.isArray(ev.words)) {
            this.committed = [...ev.words];
            this.partial = [];
          }
          break;
        case 'partial':
          this.partial = [
            ...(Array.isArray(ev.open) ? ev.open : []),
            ...(Array.isArray(ev.tail) ? ev.tail : []),
          ];
          break;
        case 'eou':
          this.eouCount += 1;
          break;
      }
    }
    return this.snapshot();
  }

  snapshot(): AsrTranscriptSnapshot {
    const committedText = joinAsrWords(this.committed, false);
    const partialText = joinAsrWords(
      this.partial,
      committedText.length > 0,
      committedText.slice(-1),
    );
    const fullText = committedText + partialText;
    return {
      committedWords: [...this.committed],
      partialWords: [...this.partial],
      allWords: [...this.committed, ...this.partial],
      committedText: committedText.trim(),
      partialText: partialText.trim(),
      fullText: fullText.trim(),
      eouCount: this.eouCount,
    };
  }
}

let webEngineOverride: WebTinyAsrEngine | null | undefined = undefined;
let sessionCounter = 0;
let currentActiveSession: ActiveAsrSession | null = null;

/** Inject or clear a fake Web TinyASR engine for unit tests. */
export function setWebTinyAsrEngineForTest(engine: WebTinyAsrEngine | null | undefined): void {
  webEngineOverride = engine;
}

function getWebEngine(): WebTinyAsrEngine {
  return webEngineOverride !== undefined ? (webEngineOverride as WebTinyAsrEngine) : webTinyAsrEngine;
}

function isWebPlatform(): boolean {
  return Platform.OS === 'web';
}

export function isAsrSupported(): boolean {
  if (isWebPlatform()) {
    const web = getWebEngine();
    return Boolean(web && web.isSupported());
  }
  const nativeMod = getOptionalReadWellTinyAsr();
  return Boolean(nativeMod && typeof nativeMod.startSession === 'function');
}

export async function getAsrMicrophonePermission(): Promise<TinyAsrPermissionStatus> {
  if (isWebPlatform()) {
    return getWebEngine().getMicrophonePermission();
  }
  const nativeMod = getOptionalReadWellTinyAsr();
  if (!nativeMod) return 'denied';
  return nativeMod.getMicrophonePermission();
}

export async function requestAsrMicrophonePermission(): Promise<TinyAsrPermissionStatus> {
  if (isWebPlatform()) {
    return getWebEngine().requestMicrophonePermission();
  }
  const nativeMod = getOptionalReadWellTinyAsr();
  if (!nativeMod) return 'denied';
  return nativeMod.requestMicrophonePermission();
}

export async function getAsrModelStatus(language: AppLanguageCode): Promise<TinyAsrModelStatus> {
  const spec = resolveAsrModelForLanguage(language);
  if (isWebPlatform()) {
    return getWebEngine().getModelStatus(spec.model.fileName, spec.vad.fileName);
  }
  const nativeMod = getOptionalReadWellTinyAsr();
  if (!nativeMod) {
    return { ready: false, modelCached: false, vadCached: false };
  }
  return nativeMod.getModelStatus(spec.model.fileName, spec.vad.fileName);
}

export async function prepareAsrModel(
  language: AppLanguageCode,
  onProgress?: (event: TinyAsrDownloadProgressEvent) => void,
): Promise<TinyAsrModelStatus> {
  const spec = resolveAsrModelForLanguage(language);
  const options = {
    model: {
      id: spec.model.id,
      url: spec.model.url,
      fileName: spec.model.fileName,
      sha256: spec.model.sha256,
      compressedBytes: spec.model.compressedBytes,
    },
    vad: {
      id: spec.vad.id,
      url: spec.vad.url,
      fileName: spec.vad.fileName,
      sha256: spec.vad.sha256,
      compressedBytes: spec.vad.compressedBytes,
    },
  };

  if (isWebPlatform()) {
    return getWebEngine().prepareModel(options, onProgress);
  }

  const nativeMod = getOptionalReadWellTinyAsr();
  if (!nativeMod) {
    throw new Error('On-device speech recognition is unavailable in this runtime.');
  }

  let sub: TinyAsrEventSubscription | undefined;
  if (onProgress && typeof nativeMod.addListener === 'function') {
    sub = nativeMod.addListener('onModelDownloadProgress', (event: TinyAsrDownloadProgressEvent) => {
      if (event) onProgress(event);
    });
  }
  try {
    return await nativeMod.prepareModel(options);
  } finally {
    try {
      sub?.remove?.();
    } catch {
      // ignore cleanup error
    }
  }
}

export async function cancelAsrModelDownload(): Promise<void> {
  if (isWebPlatform()) {
    getWebEngine().cancelModelDownload();
    return;
  }
  const nativeMod = getOptionalReadWellTinyAsr();
  await nativeMod?.cancelModelDownload?.().catch(() => {});
}

export async function startAsrSession(params: StartAsrSessionParams): Promise<ActiveAsrSession> {
  // Ensure TTS playback and microphone recording never overlap.
  stopSpeaking();

  if (currentActiveSession) {
    await currentActiveSession.cancel().catch(() => {});
    currentActiveSession = null;
  }

  const spec = resolveAsrModelForLanguage(params.language);
  sessionCounter += 1;
  const sessionId = `rw-asr-${Date.now()}-${sessionCounter}`;
  const accumulator = new AsrTranscriptAccumulator();

  const startOptions = {
    sessionId,
    modelFileName: spec.model.fileName,
    vadFileName: spec.vad.fileName,
    language: spec.tinyasrLang,
    beam: params.beam ?? (isWebPlatform() ? 1 : 4),
    contextTitle: params.context?.title?.trim() || undefined,
    contextDescription: params.context?.description?.trim() || undefined,
    contextCaption: params.context?.caption?.trim() || undefined,
    contextScore: params.context?.score ?? 1.5,
  };

  if (isWebPlatform()) {
    const web = getWebEngine();
    await web.startSession(startOptions, {
      onEvents: (eventsJson) => {
        const snap = accumulator.applyEventsJson(eventsJson);
        params.onUpdate?.(snap);
      },
      onLevel: (level) => params.onLevel?.(level),
      onMicSilenceChange: (silent, micLabel) =>
        params.onMicSilenceChange?.(silent, micLabel),
      onError: (err) => params.onError?.(err),
    });

    const handle: ActiveAsrSession = {
      sessionId,
      async stop() {
        const finalJson = await web.stopSession(sessionId);
        const snap = accumulator.applyEventsJson(finalJson);
        if (currentActiveSession?.sessionId === sessionId) {
          currentActiveSession = null;
        }
        params.onUpdate?.(snap);
        return snap;
      },
      async cancel() {
        await web.cancelSession(sessionId);
        if (currentActiveSession?.sessionId === sessionId) {
          currentActiveSession = null;
        }
      },
    };
    currentActiveSession = handle;
    return handle;
  }

  const nativeMod = getOptionalReadWellTinyAsr();
  if (!nativeMod) {
    throw new Error('On-device speech recognition is unavailable in this runtime.');
  }

  const subs: TinyAsrEventSubscription[] = [];
  const cleanupListeners = () => {
    while (subs.length > 0) {
      const sub = subs.pop();
      try {
        sub?.remove?.();
      } catch {
        // ignore
      }
    }
  };

  let silentLevelStreak = 0;
  let reportedNativeSilent: boolean | null = null;

  if (typeof nativeMod.addListener === 'function') {
    subs.push(
      nativeMod.addListener('onAsrEvents', (payload: { sessionId: string; eventsJson: string }) => {
        if (!payload || payload.sessionId !== sessionId) return;
        const snap = accumulator.applyEventsJson(payload.eventsJson);
        params.onUpdate?.(snap);
      }),
    );
    subs.push(
      nativeMod.addListener('onAsrLevel', (payload: { sessionId: string; level: number }) => {
        if (!payload || payload.sessionId !== sessionId) return;
        const clamped = Math.max(0, Math.min(1, payload.level || 0));
        params.onLevel?.(clamped);
        if (clamped >= 0.015) {
          silentLevelStreak = 0;
          if (reportedNativeSilent !== false) {
            reportedNativeSilent = false;
            params.onMicSilenceChange?.(false);
          }
        } else if (clamped < 0.01) {
          silentLevelStreak += 1;
          if (silentLevelStreak >= 25 && reportedNativeSilent !== true) {
            reportedNativeSilent = true;
            params.onMicSilenceChange?.(true);
          }
        }
      }),
    );
    subs.push(
      nativeMod.addListener(
        'onAsrError',
        (payload: { sessionId?: string; message?: string }) => {
          if (payload?.sessionId && payload.sessionId !== sessionId) return;
          params.onError?.(new Error(payload?.message || 'Speech recognition error.'));
        },
      ),
    );
  }

  try {
    await nativeMod.startSession(startOptions);
  } catch (err) {
    cleanupListeners();
    throw err;
  }

  const handle: ActiveAsrSession = {
    sessionId,
    async stop() {
      try {
        const finalJson = await nativeMod.stopSession(sessionId);
        const snap = accumulator.applyEventsJson(finalJson);
        params.onUpdate?.(snap);
        return snap;
      } finally {
        cleanupListeners();
        if (currentActiveSession?.sessionId === sessionId) {
          currentActiveSession = null;
        }
      }
    },
    async cancel() {
      try {
        await nativeMod.cancelSession(sessionId);
      } finally {
        cleanupListeners();
        if (currentActiveSession?.sessionId === sessionId) {
          currentActiveSession = null;
        }
      }
    },
  };
  currentActiveSession = handle;
  return handle;
}
