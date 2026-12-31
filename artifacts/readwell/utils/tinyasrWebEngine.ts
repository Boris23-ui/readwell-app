import type {
  TinyAsrDownloadProgressEvent,
  TinyAsrModelArchiveSpec,
  TinyAsrModelStatus,
  TinyAsrPermissionStatus,
  TinyAsrPrepareModelOptions,
  TinyAsrStartSessionOptions,
} from '@/modules/readwell-tinyasr';

const DB_NAME = 'readwell-tinyasr-v1';
const STORE_NAME = 'models';

// Minimal WebAssembly Relaxed SIMD probe module (i8x16 relaxed dot/laneselect).
const RELAXED_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0,
  1, 5, 1, 96, 0, 1, 123,
  3, 2, 1, 0,
  10, 15, 1, 13, 0, 65, 0, 253, 15, 65, 0, 253, 15, 253, 129, 2, 11,
]);

const WORKER_SCRIPT = `
let x = null;
let loadedKey = null;
let M = 0;
let S = 0;
const dec = new TextDecoder();
const enc = new TextEncoder();

function memU8() {
  return new Uint8Array(x.memory.buffer);
}

function putBytes(u8) {
  const ptr = x.tinyasr_alloc(u8.length);
  memU8().set(u8, ptr);
  return [ptr, u8.length];
}

function freeBuf(pair) {
  if (pair && pair[0]) x.tinyasr_dealloc(pair[0], pair[1]);
}

function putCstr(str) {
  const bytes = enc.encode(str || "");
  const ptr = x.tinyasr_alloc(bytes.length + 1);
  const view = memU8();
  view.set(bytes, ptr);
  view[ptr + bytes.length] = 0;
  return [ptr, bytes.length + 1];
}

function readCstr(ptr) {
  if (!ptr) return "";
  const view = memU8();
  let end = ptr;
  while (view[end] !== 0) end++;
  return dec.decode(view.subarray(ptr, end));
}

function withPcm(f32, fn) {
  const byteLen = f32.length * 4;
  const ptr = x.tinyasr_alloc(byteLen);
  new Float32Array(x.memory.buffer, ptr, f32.length).set(f32);
  try {
    return fn(ptr, f32.length);
  } finally {
    x.tinyasr_dealloc(ptr, byteLen);
  }
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  try {
    if (msg.type === "init") {
      const mod = new WebAssembly.Module(msg.wasmBytes);
      x = new WebAssembly.Instance(mod, {
        env: { now: () => performance.now() / 1000 },
      }).exports;
      self.postMessage({ type: "ready", id: msg.id });
      return;
    }

    if (msg.type === "load") {
      if (!x) throw new Error("WASM engine not initialized.");
      if (M && loadedKey === msg.key) {
        self.postMessage({ type: "loaded", id: msg.id });
        return;
      }
      if (S) {
        x.tinyasr_session_free(S);
        S = 0;
      }
      if (M) {
        x.tinyasr_free(M);
        M = 0;
        loadedKey = null;
      }
      const asrPair = putBytes(new Uint8Array(msg.asrBuffer));
      const vadPair = putBytes(new Uint8Array(msg.vadBuffer));
      const errPtr = x.tinyasr_alloc(512);
      const nextModels = x.tinyasr_load(asrPair[0], asrPair[1], vadPair[0], vadPair[1], errPtr, 512);
      freeBuf(asrPair);
      freeBuf(vadPair);
      const errText = readCstr(errPtr);
      x.tinyasr_dealloc(errPtr, 512);
      if (!nextModels) {
        throw new Error(errText || "tinyasr_load failed");
      }
      M = nextModels;
      loadedKey = msg.key;
      self.postMessage({ type: "loaded", id: msg.id });
      return;
    }

    if (msg.type === "start") {
      if (!x || !M) throw new Error("Speech model not loaded.");
      if (S) {
        x.tinyasr_session_free(S);
        S = 0;
      }
      const langPair = putCstr(msg.language || "en");
      const errPtr = x.tinyasr_alloc(512);
      const nextSession = x.tinyasr_session_new(
        M,
        langPair[0],
        x.tinyasr_clock(),
        msg.beam || 4,
        0,
        errPtr,
        512
      );
      freeBuf(langPair);
      const errText = readCstr(errPtr);
      x.tinyasr_dealloc(errPtr, 512);
      if (!nextSession) {
        throw new Error(errText || "tinyasr_session_new failed");
      }
      S = nextSession;

      const hasCtx = msg.contextTitle || msg.contextDescription || msg.contextCaption;
      if (hasCtx && x.tinyasr_session_set_context) {
        const tPair = msg.contextTitle ? putCstr(msg.contextTitle) : [0, 0];
        const dPair = msg.contextDescription ? putCstr(msg.contextDescription) : [0, 0];
        const cPair = msg.contextCaption ? putCstr(msg.contextCaption) : [0, 0];
        x.tinyasr_session_set_context(S, tPair[0], dPair[0], cPair[0], msg.contextScore || 1.5);
        freeBuf(tPair);
        freeBuf(dPair);
        freeBuf(cPair);
      }
      self.postMessage({ type: "started", id: msg.id, sessionId: msg.sessionId });
      return;
    }

    if (msg.type === "push") {
      if (!x || !S) return;
      const eventsJson = withPcm(msg.pcm, (ptr, len) => readCstr(x.tinyasr_session_push(S, ptr, len)));
      if (eventsJson && eventsJson !== "[]") {
        self.postMessage({ type: "events", sessionId: msg.sessionId, eventsJson });
      }
      return;
    }

    if (msg.type === "stop") {
      let eventsJson = "[]";
      if (x && S) {
        eventsJson = readCstr(x.tinyasr_session_finish(S)) || "[]";
        x.tinyasr_session_free(S);
        S = 0;
      }
      self.postMessage({ type: "stopped", id: msg.id, sessionId: msg.sessionId, eventsJson });
      return;
    }

    if (msg.type === "cancel") {
      if (x && S) {
        x.tinyasr_session_free(S);
        S = 0;
      }
      self.postMessage({ type: "cancelled", id: msg.id, sessionId: msg.sessionId });
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      id: msg.id,
      sessionId: msg.sessionId,
      message: err && err.message ? err.message : String(err),
    });
  }
};
`;

const WORKLET_PROCESSOR_SCRIPT = `
class ReadWellTinyAsrProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.phase = 0;
    this.prev = 0;
    this.prevResampled = 0;
    this.buffer = [];
    this.port.onmessage = (ev) => {
      if (ev.data === "flush" && this.buffer.length > 0) {
        const out = Float32Array.from(this.buffer);
        this.buffer = [];
        this.port.postMessage(out, [out.buffer]);
      }
    };
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    const r = this.ratio;
    const n = channel.length;
    const filtered = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? channel[j - 1] : this.prev;
      const b = channel[j];
      const d = j + 1 < n ? channel[j + 1] : channel[j];
      filtered[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.phase;
    while (t < n - 1) {
      const k = Math.floor(t);
      const frac = t - k;
      const a = k < 0 ? this.prevResampled : filtered[k];
      this.buffer.push(a + (filtered[k + 1] - a) * frac);
      t += r;
    }
    this.phase = t - n;
    this.prev = channel[n - 1];
    this.prevResampled = filtered[n - 1];

    if (this.buffer.length >= 640) {
      const out = Float32Array.from(this.buffer);
      this.buffer = [];
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
}
registerProcessor("readwell-tinyasr-proc", ReadWellTinyAsrProcessor);
`;

interface StoredModelRecord {
  fileName: string;
  sha256: string;
  bytes: ArrayBuffer;
  updatedAt: number;
}

export interface WebTinyAsrCallbacks {
  onEvents?: (eventsJson: string) => void;
  onLevel?: (level: number) => void;
  onMicSilenceChange?: (silent: boolean, micLabel?: string) => void;
  onError?: (err: Error) => void;
}

export interface WebTinyAsrEngine {
  isSupported: () => boolean;
  getMicrophonePermission: () => Promise<TinyAsrPermissionStatus>;
  requestMicrophonePermission: () => Promise<TinyAsrPermissionStatus>;
  getModelStatus: (modelFileName: string, vadFileName: string) => Promise<TinyAsrModelStatus>;
  prepareModel: (
    options: TinyAsrPrepareModelOptions,
    onProgress?: (ev: TinyAsrDownloadProgressEvent) => void,
  ) => Promise<TinyAsrModelStatus>;
  cancelModelDownload: () => void;
  startSession: (
    options: TinyAsrStartSessionOptions,
    callbacks: WebTinyAsrCallbacks,
  ) => Promise<void>;
  stopSession: (sessionId: string) => Promise<string>;
  cancelSession: (sessionId: string) => Promise<void>;
}

let worker: Worker | null = null;
let workerReadyPromise: Promise<void> | null = null;
let reqCounter = 0;
let activeAbortController: AbortController | null = null;
let unlockedAudioCtx: AudioContext | null = null;
let pendingPermissionStream: MediaStream | null = null;
let pendingStreamTimer: ReturnType<typeof setTimeout> | null = null;
let activeCapture: {
  stream: MediaStream;
  ctx: AudioContext;
  flushNode?: () => void;
  cleanupNode?: () => void;
} | null = null;
let activeSessionId: string | null = null;
let activeCallbacks: WebTinyAsrCallbacks | null = null;
const pendingRequests = new Map<
  number,
  { resolve: (value: any) => void; reject: (err: Error) => void }
>();

const MAX_EARLY_CHUNKS = 125; // ~5 seconds @ 40 ms chunks

/**
 * Synchronously creates/resumes a shared AudioContext inside the user's click
 * gesture so browser autoplay policies never leave recording suspended after
 * async permission prompts, downloads, or WASM model loading.
 */
export function unlockWebAudioFromGesture(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    if (!unlockedAudioCtx || unlockedAudioCtx.state === 'closed') {
      unlockedAudioCtx = new AudioCtx();
    }
    if (unlockedAudioCtx.state === 'suspended') {
      unlockedAudioCtx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }
}

function clearPendingStreamTimer(): void {
  if (pendingStreamTimer) {
    clearTimeout(pendingStreamTimer);
    pendingStreamTimer = null;
  }
}

function releasePendingStream(): void {
  clearPendingStreamTimer();
  const s = pendingPermissionStream;
  pendingPermissionStream = null;
  if (s) {
    try {
      s.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
  }
}

function consumePendingStream(): MediaStream | null {
  clearPendingStreamTimer();
  const s = pendingPermissionStream;
  pendingPermissionStream = null;
  if (!s) return null;
  const hasLive = s.getAudioTracks().some((t) => t.readyState === 'live');
  if (!hasLive) {
    try {
      s.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    return null;
  }
  return s;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'fileName' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB cache.'));
  });
}

async function idbGetModel(fileName: string): Promise<StoredModelRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(fileName);
    req.onsuccess = () => resolve((req.result as StoredModelRecord) ?? null);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed.'));
  });
}

async function idbPutModel(record: StoredModelRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed.'));
  });
}

function bytesToHex(buf: ArrayBuffer): string {
  const view = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function gunzipArrayBuffer(compressed: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser does not support gzip decompression (DecompressionStream).');
  }
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function downloadVerifyAndStore(
  spec: TinyAsrModelArchiveSpec,
  baseProgress: number,
  weight: number,
  signal: AbortSignal,
  onProgress?: (ev: TinyAsrDownloadProgressEvent) => void,
): Promise<ArrayBuffer> {
  const existing = await idbGetModel(spec.fileName).catch(() => null);
  if (existing && existing.sha256 === spec.sha256.toLowerCase() && existing.bytes.byteLength > 0) {
    return existing.bytes;
  }

  const res = await fetch(spec.url, { signal });
  if (!res.ok) {
    throw new Error(`Model download failed (HTTP ${res.status}) for ${spec.id}.`);
  }

  const contentLength = Number(res.headers.get('content-length')) || spec.compressedBytes;
  const reader = res.body?.getReader();
  let compressed: Uint8Array<ArrayBuffer>;

  if (reader) {
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastEmit = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const now = Date.now();
        if (onProgress && now - lastEmit >= 100) {
          lastEmit = now;
          const frac = Math.min(1, received / Math.max(1, contentLength));
          onProgress({
            modelId: spec.id,
            phase: 'downloading',
            bytesDownloaded: received,
            totalBytes: contentLength,
            progress: Math.min(0.99, baseProgress + frac * weight * 0.85),
          });
        }
      }
    }
    compressed = new Uint8Array(new ArrayBuffer(received));
    let offset = 0;
    for (const chunk of chunks) {
      compressed.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    compressed = new Uint8Array(await res.arrayBuffer());
  }

  onProgress?.({
    modelId: spec.id,
    phase: 'verifying',
    bytesDownloaded: compressed.byteLength,
    totalBytes: contentLength,
    progress: Math.min(0.99, baseProgress + weight * 0.9),
  });

  if (!crypto?.subtle?.digest) {
    throw new Error('Web Crypto SHA-256 verification is unavailable in this context.');
  }
  const digestHex = bytesToHex(await crypto.subtle.digest('SHA-256', compressed));
  if (digestHex !== spec.sha256.toLowerCase()) {
    throw new Error(`Checksum mismatch for ${spec.id}. Expected ${spec.sha256}, got ${digestHex}.`);
  }

  onProgress?.({
    modelId: spec.id,
    phase: 'extracting',
    bytesDownloaded: compressed.byteLength,
    totalBytes: contentLength,
    progress: Math.min(0.99, baseProgress + weight * 0.95),
  });

  const extracted = await gunzipArrayBuffer(compressed);
  await idbPutModel({
    fileName: spec.fileName,
    sha256: digestHex,
    bytes: extracted,
    updatedAt: Date.now(),
  });
  return extracted;
}

function sendWorkerRequest(payload: Record<string, any>, transfer: Transferable[] = []): Promise<any> {
  if (!worker) {
    return Promise.reject(new Error('TinyASR worker is not initialized.'));
  }
  reqCounter += 1;
  const id = reqCounter;
  return new Promise((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    worker!.postMessage({ ...payload, id }, transfer);
  });
}

async function ensureWorkerReady(): Promise<void> {
  if (worker && workerReadyPromise) {
    return workerReadyPromise;
  }

  const useRelaxed =
    typeof WebAssembly !== 'undefined' &&
    typeof WebAssembly.validate === 'function' &&
    WebAssembly.validate(RELAXED_SIMD_PROBE);
  const wasmUrl = useRelaxed ? '/tinyasr/tinyasr-relaxed.wasm' : '/tinyasr/tinyasr.wasm';

  workerReadyPromise = (async () => {
    const res = await fetch(wasmUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch TinyASR WebAssembly binary (${wasmUrl}: HTTP ${res.status}).`);
    }
    const wasmBytes = await res.arrayBuffer();

    const blobUrl = URL.createObjectURL(new Blob([WORKER_SCRIPT], { type: 'text/javascript' }));
    const w = new Worker(blobUrl);
    // Keep the blob URL alive until the worker boots (WebKit reads it asynchronously).
    const releaseBlob = () => URL.revokeObjectURL(blobUrl);
    w.addEventListener('message', releaseBlob, { once: true });
    w.addEventListener('error', releaseBlob, { once: true });
    worker = w;

    worker.onmessage = (ev: MessageEvent) => {
      const msg = ev.data || {};
      if (msg.type === 'events') {
        if (msg.sessionId === activeSessionId) {
          activeCallbacks?.onEvents?.(msg.eventsJson);
        }
        return;
      }
      if (msg.type === 'error') {
        const err = new Error(msg.message || 'TinyASR WebAssembly error.');
        if (msg.id && pendingRequests.has(msg.id)) {
          const pending = pendingRequests.get(msg.id)!;
          pendingRequests.delete(msg.id);
          pending.reject(err);
        } else if (msg.sessionId === activeSessionId) {
          activeCallbacks?.onError?.(err);
        }
        return;
      }
      if (msg.id && pendingRequests.has(msg.id)) {
        const pending = pendingRequests.get(msg.id)!;
        pendingRequests.delete(msg.id);
        pending.resolve(msg);
      }
    };

    worker.onerror = (err) => {
      const failure = new Error(err.message || 'TinyASR worker crashed.');
      for (const pending of pendingRequests.values()) {
        pending.reject(failure);
      }
      pendingRequests.clear();
      activeCallbacks?.onError?.(failure);
    };

    await sendWorkerRequest({ type: 'init', wasmBytes }, [wasmBytes]);
  })().catch((err) => {
    worker?.terminate();
    worker = null;
    workerReadyPromise = null;
    throw err;
  });

  return workerReadyPromise;
}

function stopActiveCapture(flush = false): void {
  const cap = activeCapture;
  activeCapture = null;
  if (!cap) return;
  if (flush) {
    try {
      cap.flushNode?.();
    } catch {
      // ignore
    }
  }
  try {
    cap.cleanupNode?.();
  } catch {
    // ignore
  }
  try {
    cap.stream.getTracks().forEach((t) => t.stop());
  } catch {
    // ignore
  }
  try {
    cap.ctx.close().catch(() => {});
  } catch {
    // ignore
  }
}

async function resumeAudioContextWithTimeout(ctx: AudioContext): Promise<void> {
  if (ctx.state !== 'suspended') return;
  await Promise.race([
    ctx.resume().catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, 600)),
  ]);
}

async function startMicCapture(
  onChunk: (pcm: Float32Array, level: number, peakAbs: number, micLabel?: string) => void,
): Promise<{
  stream: MediaStream;
  ctx: AudioContext;
  flushNode?: () => void;
  cleanupNode?: () => void;
}> {
  const reusedStream = consumePendingStream();
  const stream = reusedStream ?? (await navigator.mediaDevices.getUserMedia({ audio: true }));
  const micLabel = stream.getAudioTracks()[0]?.label || undefined;

  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  let ctx: AudioContext;
  if (unlockedAudioCtx && unlockedAudioCtx.state !== 'closed') {
    ctx = unlockedAudioCtx;
    unlockedAudioCtx = null;
  } else {
    ctx = new AudioCtx();
  }

  const emitChunk = (chunk: Float32Array) => {
    let sumSq = 0;
    let peakAbs = 0;
    for (let i = 0; i < chunk.length; i++) {
      const s = chunk[i];
      const abs = Math.abs(s);
      if (abs > peakAbs) peakAbs = abs;
      sumSq += s * s;
    }
    const level = Math.min(1, Math.sqrt(sumSq / Math.max(1, chunk.length)) * 6.5);
    onChunk(chunk, level, peakAbs, micLabel);
  };

  if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
    try {
      const workletUrl = URL.createObjectURL(
        new Blob([WORKLET_PROCESSOR_SCRIPT], { type: 'text/javascript' }),
      );
      await ctx.audioWorklet.addModule(workletUrl);
      setTimeout(() => URL.revokeObjectURL(workletUrl), 5000);
      const src = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'readwell-tinyasr-proc');
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      node.port.onmessage = (ev: MessageEvent) => {
        if (ev.data instanceof Float32Array) {
          emitChunk(ev.data);
        }
      };
      // Connect through a zero-gain sink so Safari/WebKit and Chromium always pull frames.
      src.connect(node);
      node.connect(silentGain);
      silentGain.connect(ctx.destination);
      await resumeAudioContextWithTimeout(ctx);
      return {
        stream,
        ctx,
        flushNode: () => {
          node.port.postMessage('flush');
        },
        cleanupNode: () => {
          src.disconnect();
          node.disconnect();
          silentGain.disconnect();
          node.port.onmessage = null;
        },
      };
    } catch {
      // Fall back to ScriptProcessorNode below.
    }
  }

  // Fallback resampler using ScriptProcessorNode for older WebViews.
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  const ratio = ctx.sampleRate / 16000;
  let phase = 0;
  let outBuf: number[] = [];

  proc.onaudioprocess = (ev) => {
    const input = ev.inputBuffer.getChannelData(0);
    let t = phase;
    while (t < input.length - 1) {
      const k = Math.floor(t);
      const frac = t - k;
      outBuf.push(input[k] + (input[k + 1] - input[k]) * frac);
      t += ratio;
    }
    phase = t - input.length;
    if (outBuf.length >= 640) {
      const chunk = Float32Array.from(outBuf);
      outBuf = [];
      emitChunk(chunk);
    }
  };
  src.connect(proc);
  proc.connect(silentGain);
  silentGain.connect(ctx.destination);
  await resumeAudioContextWithTimeout(ctx);
  return {
    stream,
    ctx,
    flushNode: () => {
      if (outBuf.length > 0) {
        const chunk = Float32Array.from(outBuf);
        outBuf = [];
        emitChunk(chunk);
      }
    },
    cleanupNode: () => {
      proc.onaudioprocess = null;
      src.disconnect();
      proc.disconnect();
      silentGain.disconnect();
    },
  };
}

export const webTinyAsrEngine: WebTinyAsrEngine = {
  isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof WebAssembly !== 'undefined' &&
      typeof Worker !== 'undefined' &&
      typeof indexedDB !== 'undefined' &&
      Boolean(navigator?.mediaDevices?.getUserMedia)
    );
  },

  async getMicrophonePermission(): Promise<TinyAsrPermissionStatus> {
    if (typeof navigator === 'undefined') return 'denied';
    try {
      if (navigator.permissions?.query) {
        const res = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        if (res.state === 'granted') return 'granted';
        if (res.state === 'denied') return 'denied';
        return 'undetermined';
      }
    } catch {
      // Some browsers (Safari) throw on microphone permission query.
    }
    return 'undetermined';
  },

  async requestMicrophonePermission(): Promise<TinyAsrPermissionStatus> {
    if (!navigator?.mediaDevices?.getUserMedia) return 'denied';
    const existing = pendingPermissionStream;
    if (existing && existing.getAudioTracks().some((t) => t.readyState === 'live')) {
      return 'granted';
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      releasePendingStream();
      pendingPermissionStream = stream;
      pendingStreamTimer = setTimeout(() => {
        releasePendingStream();
      }, 15_000);
      return 'granted';
    } catch {
      releasePendingStream();
      return 'denied';
    }
  },

  async getModelStatus(modelFileName: string, vadFileName: string): Promise<TinyAsrModelStatus> {
    if (typeof indexedDB === 'undefined') {
      return { ready: false, modelCached: false, vadCached: false };
    }
    try {
      const [modelRec, vadRec] = await Promise.all([
        idbGetModel(modelFileName),
        idbGetModel(vadFileName),
      ]);
      const modelCached = Boolean(modelRec && modelRec.bytes.byteLength > 0);
      const vadCached = Boolean(vadRec && vadRec.bytes.byteLength > 0);
      return {
        ready: modelCached && vadCached,
        modelCached,
        vadCached,
      };
    } catch {
      return { ready: false, modelCached: false, vadCached: false };
    }
  },

  async prepareModel(
    options: TinyAsrPrepareModelOptions,
    onProgress?: (ev: TinyAsrDownloadProgressEvent) => void,
  ): Promise<TinyAsrModelStatus> {
    activeAbortController?.abort();
    const controller = new AbortController();
    activeAbortController = controller;

    try {
      const status = await webTinyAsrEngine.getModelStatus(
        options.model.fileName,
        options.vad.fileName,
      );
      const vadNeeds = !status.vadCached;
      const modelNeeds = !status.modelCached;
      const vadWeight = vadNeeds && modelNeeds ? 0.1 : vadNeeds ? 1 : 0;
      const modelWeight = modelNeeds ? 1 - vadWeight : 0;

      if (vadNeeds) {
        await downloadVerifyAndStore(options.vad, 0, vadWeight, controller.signal, onProgress);
      }
      if (modelNeeds) {
        await downloadVerifyAndStore(options.model, vadWeight, modelWeight, controller.signal, onProgress);
      }

      onProgress?.({
        modelId: options.model.id,
        phase: 'ready',
        bytesDownloaded: options.model.compressedBytes,
        totalBytes: options.model.compressedBytes,
        progress: 1,
      });

      return { ready: true, modelCached: true, vadCached: true };
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
    }
  },

  cancelModelDownload(): void {
    activeAbortController?.abort();
    activeAbortController = null;
  },

  async startSession(
    options: TinyAsrStartSessionOptions,
    callbacks: WebTinyAsrCallbacks,
  ): Promise<void> {
    stopActiveCapture(false);
    activeSessionId = options.sessionId;
    activeCallbacks = callbacks;

    let sessionReady = false;
    let heardSamples = 0;
    let peakAbs = 0;
    let reportedSilent: boolean | null = null;
    const earlyChunks: Float32Array[] = [];

    // Open mic immediately in parallel with WASM init & model load so voice
    // levels bounce right away and early speech is buffered instead of dropped.
    const micPromise = startMicCapture((pcm, level, chunkPeak, micLabel) => {
      if (activeSessionId !== options.sessionId) return;
      callbacks.onLevel?.(level);

      heardSamples += pcm.length;
      if (chunkPeak > peakAbs) peakAbs = chunkPeak;
      if (chunkPeak >= 0.002 && reportedSilent !== false) {
        reportedSilent = false;
        callbacks.onMicSilenceChange?.(false, micLabel);
      } else if (heardSamples >= 40_000 && peakAbs < 0.0015 && reportedSilent !== true) {
        reportedSilent = true;
        callbacks.onMicSilenceChange?.(true, micLabel);
      }

      if (sessionReady && worker) {
        worker.postMessage({ type: 'push', sessionId: options.sessionId, pcm }, [pcm.buffer]);
      } else if (earlyChunks.length < MAX_EARLY_CHUNKS) {
        earlyChunks.push(pcm);
      }
    }).then((capture) => {
      if (activeSessionId !== options.sessionId) {
        try { capture.cleanupNode?.(); } catch {}
        try { capture.stream.getTracks().forEach((t) => t.stop()); } catch {}
        try { capture.ctx.close().catch(() => {}); } catch {}
        return null;
      }
      activeCapture = capture;
      return capture;
    });

    try {
      await ensureWorkerReady();

      const [modelRec, vadRec] = await Promise.all([
        idbGetModel(options.modelFileName),
        idbGetModel(options.vadFileName),
      ]);
      if (!modelRec || !vadRec) {
        throw new Error('Speech model files are not cached yet.');
      }

      // Clone buffers before transferring so IndexedDB records stay untouched.
      const asrCopy = modelRec.bytes.slice(0);
      const vadCopy = vadRec.bytes.slice(0);
      await sendWorkerRequest(
        {
          type: 'load',
          key: `${options.modelFileName}|${options.vadFileName}`,
          asrBuffer: asrCopy,
          vadBuffer: vadCopy,
        },
        [asrCopy, vadCopy],
      );

      if (activeSessionId !== options.sessionId) {
        throw new Error('Speech session cancelled.');
      }

      // Default to greedy decoding (beam=1) in WebAssembly for snappy live updates.
      await sendWorkerRequest({
        type: 'start',
        sessionId: options.sessionId,
        language: options.language,
        beam: options.beam ?? 1,
        contextTitle: options.contextTitle,
        contextDescription: options.contextDescription,
        contextCaption: options.contextCaption,
        contextScore: options.contextScore ?? 1.5,
      });

      const capture = await micPromise;
      if (!capture || activeSessionId !== options.sessionId) {
        throw new Error('Microphone capture was cancelled.');
      }

      sessionReady = true;
      if (worker && earlyChunks.length > 0) {
        while (earlyChunks.length > 0) {
          const chunk = earlyChunks.shift()!;
          worker.postMessage({ type: 'push', sessionId: options.sessionId, pcm: chunk }, [
            chunk.buffer,
          ]);
        }
      }
    } catch (err) {
      earlyChunks.length = 0;
      releasePendingStream();
      if (activeSessionId === options.sessionId) {
        stopActiveCapture(false);
        activeSessionId = null;
        activeCallbacks = null;
      }
      await micPromise.catch(() => {});
      throw err;
    }
  },

  async stopSession(sessionId: string): Promise<string> {
    if (activeSessionId === sessionId) {
      stopActiveCapture(true);
      await new Promise((r) => setTimeout(r, 30));
    } else {
      stopActiveCapture(false);
    }
    if (!worker || activeSessionId !== sessionId) {
      return '[]';
    }
    try {
      const res = await sendWorkerRequest({ type: 'stop', sessionId });
      return typeof res?.eventsJson === 'string' ? res.eventsJson : '[]';
    } finally {
      if (activeSessionId === sessionId) {
        activeSessionId = null;
        activeCallbacks = null;
      }
    }
  },

  async cancelSession(sessionId: string): Promise<void> {
    releasePendingStream();
    stopActiveCapture(false);
    if (worker && activeSessionId === sessionId) {
      await sendWorkerRequest({ type: 'cancel', sessionId }).catch(() => {});
      activeSessionId = null;
      activeCallbacks = null;
    }
  },
};
