export type NativeLocalAiStatus =
  | 'ready'
  | 'downloadable'
  | 'downloading'
  | 'disabled'
  | 'unsupported';

export type NativeLocalAiEngine =
  | 'apple-foundation-models'
  | 'android-aicore-gemini-nano'
  | 'none';

export interface NativeLocalAiCapabilities {
  available: boolean;
  status: NativeLocalAiStatus;
  engine: NativeLocalAiEngine;
  accelerator?: string;
  reason?: string;
}

export interface NativeGenerateTextOptions {
  systemPrompt: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface ReadWellLocalAINativeModule {
  getCapabilities?: () => Promise<NativeLocalAiCapabilities>;
  prepareModel?: () => Promise<NativeLocalAiCapabilities>;
  generateText: (options: NativeGenerateTextOptions) => Promise<string | null>;
}

/**
 * Safely resolves the ReadWellLocalAI native Expo module.
 * Returns null in Expo Go, on Web, or in Node/Vitest environments without crashing.
 */
export function getOptionalReadWellLocalAI(): ReadWellLocalAINativeModule | null {
  try {
    // Dynamic require prevents Vitest Node-environment import failures.
    const expo = require('expo');
    if (typeof expo?.requireOptionalNativeModule === 'function') {
      return expo.requireOptionalNativeModule('ReadWellLocalAI') ?? null;
    }
  } catch {
    // Ignore when running outside Expo runtime (e.g., unit tests).
  }
  return null;
}
