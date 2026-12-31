export type TinyAsrPermissionStatus = 'granted' | 'denied' | 'undetermined';

export interface TinyAsrCapabilities {
  available: boolean;
  linkedNativeEngine: boolean;
  reason?: string;
}

export interface TinyAsrModelArchiveSpec {
  id: string;
  url: string;
  fileName: string;
  sha256: string;
  compressedBytes: number;
}

export interface TinyAsrPrepareModelOptions {
  model: TinyAsrModelArchiveSpec;
  vad: TinyAsrModelArchiveSpec;
}

export interface TinyAsrModelStatus {
  ready: boolean;
  modelCached: boolean;
  vadCached: boolean;
}

export interface TinyAsrDownloadProgressEvent {
  modelId: string;
  phase: 'downloading' | 'verifying' | 'extracting' | 'ready';
  bytesDownloaded: number;
  totalBytes: number;
  progress: number;
}

export interface TinyAsrStartSessionOptions {
  sessionId: string;
  modelFileName: string;
  vadFileName: string;
  language: string;
  beam?: number;
  contextTitle?: string;
  contextDescription?: string;
  contextCaption?: string;
  contextScore?: number;
}

export interface TinyAsrEventsPayload {
  sessionId: string;
  eventsJson: string;
}

export interface TinyAsrLevelPayload {
  sessionId: string;
  level: number;
}

export interface TinyAsrErrorPayload {
  sessionId?: string;
  code: string;
  message: string;
}

export interface TinyAsrEventSubscription {
  remove: () => void;
}

export type TinyAsrEventName =
  | 'onModelDownloadProgress'
  | 'onAsrEvents'
  | 'onAsrLevel'
  | 'onAsrError';

export interface ReadWellTinyAsrNativeModule {
  getCapabilities: () => Promise<TinyAsrCapabilities>;
  getMicrophonePermission: () => Promise<TinyAsrPermissionStatus>;
  requestMicrophonePermission: () => Promise<TinyAsrPermissionStatus>;
  getModelStatus: (modelFileName: string, vadFileName: string) => Promise<TinyAsrModelStatus>;
  prepareModel: (options: TinyAsrPrepareModelOptions) => Promise<TinyAsrModelStatus>;
  cancelModelDownload: () => Promise<void>;
  deleteCachedModels: () => Promise<void>;
  startSession: (options: TinyAsrStartSessionOptions) => Promise<void>;
  stopSession: (sessionId: string) => Promise<string>;
  cancelSession: (sessionId: string) => Promise<void>;
  addListener?: (
    eventName: TinyAsrEventName,
    listener: (event: any) => void,
  ) => TinyAsrEventSubscription;
}

let testTinyAsrBridgeOverride: ReadWellTinyAsrNativeModule | null | undefined = undefined;

/** Inject or clear a mock native TinyASR bridge in unit tests. */
export function setNativeTinyAsrBridgeForTest(
  bridge: ReadWellTinyAsrNativeModule | null | undefined,
): void {
  testTinyAsrBridgeOverride = bridge;
}

/**
 * Safely resolves the ReadWellTinyAsr native Expo module.
 * Returns null in Expo Go, on Web, or in Node/Vitest environments without crashing.
 */
export function getOptionalReadWellTinyAsr(): ReadWellTinyAsrNativeModule | null {
  if (testTinyAsrBridgeOverride !== undefined) {
    return testTinyAsrBridgeOverride;
  }

  try {
    // Dynamic require prevents Vitest Node-environment import failures.
    const expo = require('expo');
    if (typeof expo?.requireOptionalNativeModule === 'function') {
      return expo.requireOptionalNativeModule('ReadWellTinyAsr') ?? null;
    }
  } catch {
    // Ignore when running outside Expo runtime (e.g., unit tests).
  }
  return null;
}
