import type { Question } from '@/types';
import {
  getOptionalReadWellLocalAI,
  type NativeLocalAiCapabilities,
  type NativeLocalAiEngine,
  type NativeLocalAiStatus,
  type ReadWellLocalAINativeModule,
} from '@/modules/readwell-local-ai';

export type LocalAiProvider = 'auto' | 'browser-nano' | 'local-server' | 'native-device';

export interface LocalAiConfig {
  enabled: boolean;
  provider: LocalAiProvider;
  endpointUrl: string;
  modelName: string;
  fallbackToCloud: boolean;
}

export const LOCAL_AI_STORAGE_KEY = '@readwell_local_ai_config';

export const DEFAULT_LOCAL_AI_CONFIG: LocalAiConfig = {
  enabled: false,
  provider: 'auto',
  endpointUrl: 'http://localhost:11434/v1',
  modelName: '',
  fallbackToCloud: true,
};

let cachedConfig: LocalAiConfig = { ...DEFAULT_LOCAL_AI_CONFIG };
let hydratedFromStorage = false;
let testNativeBridgeOverride: ReadWellLocalAINativeModule | null | undefined = undefined;

/** Inject or clear a mock native local-AI bridge in unit tests. */
export function setNativeLocalAiBridgeForTest(
  bridge: ReadWellLocalAINativeModule | null | undefined,
): void {
  testNativeBridgeOverride = bridge;
}

function resolveNativeLocalAiBridge(): ReadWellLocalAINativeModule | null {
  if (testNativeBridgeOverride !== undefined) {
    return testNativeBridgeOverride;
  }

  const expoModule = getOptionalReadWellLocalAI();
  if (expoModule && typeof expoModule.generateText === 'function') {
    return expoModule;
  }

  const rn = getSafeReactNative();
  const legacy = rn?.NativeModules?.ReadWellLocalAI;
  if (legacy && typeof legacy.generateText === 'function') {
    return legacy as ReadWellLocalAINativeModule;
  }

  return null;
}

function getSafeReactNative(): { Platform?: { OS?: string }; NativeModules?: Record<string, any> } | null {
  try {
    // Dynamic require avoids Vitest Node-environment failures when RN isn't mocked.
    return require('react-native');
  } catch {
    return null;
  }
}

function getSafeAsyncStorage(): {
  getItem?: (k: string) => Promise<string | null>;
  setItem?: (k: string, v: string) => Promise<void>;
} | null {
  try {
    const mod = require('@react-native-async-storage/async-storage');
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
}

function sanitizeConfig(input: Partial<LocalAiConfig> | null | undefined): LocalAiConfig {
  const raw = input && typeof input === 'object' ? input : {};
  const validProviders: LocalAiProvider[] = ['auto', 'browser-nano', 'local-server', 'native-device'];
  const provider = validProviders.includes(raw.provider as LocalAiProvider)
    ? (raw.provider as LocalAiProvider)
    : DEFAULT_LOCAL_AI_CONFIG.provider;

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_LOCAL_AI_CONFIG.enabled,
    provider,
    endpointUrl:
      typeof raw.endpointUrl === 'string' && raw.endpointUrl.trim()
        ? raw.endpointUrl.trim().replace(/\/+$/, '')
        : DEFAULT_LOCAL_AI_CONFIG.endpointUrl,
    modelName: typeof raw.modelName === 'string' ? raw.modelName.trim() : '',
    fallbackToCloud:
      typeof raw.fallbackToCloud === 'boolean'
        ? raw.fallbackToCloud
        : DEFAULT_LOCAL_AI_CONFIG.fallbackToCloud,
  };
}

/** Synchronous snapshot of current Local AI preferences. */
export function getLocalAiConfig(): LocalAiConfig {
  return { ...cachedConfig };
}

/** Hydrate Local AI preferences from web localStorage or AsyncStorage. */
export async function loadLocalAiConfig(): Promise<LocalAiConfig> {
  if (hydratedFromStorage) {
    return getLocalAiConfig();
  }

  let raw: string | null = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      raw = window.localStorage.getItem(LOCAL_AI_STORAGE_KEY);
    }
  } catch {
    // Ignore web storage read errors (e.g. private browsing).
  }

  if (!raw) {
    try {
      const storage = getSafeAsyncStorage();
      if (storage?.getItem) {
        raw = await storage.getItem(LOCAL_AI_STORAGE_KEY);
      }
    } catch {
      // Ignore AsyncStorage read errors.
    }
  }

  if (raw) {
    try {
      cachedConfig = sanitizeConfig(JSON.parse(raw));
    } catch {
      // Ignore malformed stored JSON and keep safe defaults.
    }
  } else {
    // First launch with no saved preference: automatically opt into zero-setup
    // on-device AI if Apple Foundation Models, Android AICore Gemini Nano, or
    // Chrome Built-in AI is already ready (always keeping cloud fallback ON).
    try {
      const [nativeCaps, browserStatus] = await Promise.all([
        detectNativeDeviceCapabilities(),
        detectBrowserNanoStatus(),
      ]);
      if (nativeCaps.available || browserStatus === 'ready') {
        cachedConfig = sanitizeConfig({
          ...cachedConfig,
          enabled: true,
          provider: 'auto',
          fallbackToCloud: true,
        });
      }
    } catch {
      // Keep safe defaults if detection throws.
    }
  }

  hydratedFromStorage = true;
  return getLocalAiConfig();
}

/** Merge, normalize, and persist Local AI preferences. */
export async function saveLocalAiConfig(patch: Partial<LocalAiConfig>): Promise<LocalAiConfig> {
  cachedConfig = sanitizeConfig({ ...cachedConfig, ...patch });
  hydratedFromStorage = true;

  const serialized = JSON.stringify(cachedConfig);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LOCAL_AI_STORAGE_KEY, serialized);
    }
  } catch {
    // Ignore web storage errors (e.g. private browsing).
  }

  try {
    const storage = getSafeAsyncStorage();
    if (storage?.setItem) {
      await storage.setItem(LOCAL_AI_STORAGE_KEY, serialized);
    }
  } catch {
    // Ignore AsyncStorage write errors.
  }

  return getLocalAiConfig();
}

/** Reset in-memory Local AI config cleanly for unit tests. */
export function resetLocalAiConfigForTest(): void {
  cachedConfig = { ...DEFAULT_LOCAL_AI_CONFIG };
  hydratedFromStorage = false;
}

/**
 * Only permit loopback or private LAN hosts so user reading passages
 * are never accidentally sent to external third-party AI servers.
 */
export function isAllowedLocalEndpoint(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return false;
  const octets = ipv4Match.slice(1).map(Number);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;

  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export type BrowserNanoStatus = 'ready' | 'downloadable' | 'unavailable';
export type DevicePlatformLabel = 'web-pc' | 'ios' | 'android';
export type NativeDeviceAiStatus = NativeLocalAiStatus | 'unavailable';
export type NativeDeviceAiEngine = NativeLocalAiEngine | 'custom-bridge';

export interface LocalAiCapabilities {
  platform: DevicePlatformLabel;
  browserNanoStatus: BrowserNanoStatus;
  nativeBridgeAvailable: boolean;
  nativeDeviceStatus: NativeDeviceAiStatus;
  nativeEngine: NativeDeviceAiEngine;
  nativeStatusReason?: string;
  webGpuAvailable: boolean;
  hardwareAccelerator?: string;
  localServerReachable: boolean;
  localServerModels: string[];
  recommendedBackend: 'browser-nano' | 'native-device' | 'local-server' | null;
  summary: string;
}

async function detectNativeDeviceCapabilities(): Promise<{
  available: boolean;
  status: NativeDeviceAiStatus;
  engine: NativeDeviceAiEngine;
  accelerator?: string;
  reason?: string;
}> {
  const bridge = resolveNativeLocalAiBridge();
  if (!bridge) {
    return {
      available: false,
      status: 'unavailable',
      engine: 'none',
    };
  }

  if (typeof bridge.getCapabilities === 'function') {
    try {
      const caps = (await bridge.getCapabilities()) as Partial<NativeLocalAiCapabilities> | null;
      const validStatuses: NativeLocalAiStatus[] = [
        'ready',
        'downloadable',
        'downloading',
        'disabled',
        'unsupported',
      ];
      const status: NativeDeviceAiStatus =
        caps?.status && validStatuses.includes(caps.status)
          ? caps.status
          : caps?.available
            ? 'ready'
            : 'unsupported';
      const engine: NativeDeviceAiEngine =
        caps?.engine === 'apple-foundation-models' || caps?.engine === 'android-aicore-gemini-nano'
          ? caps.engine
          : status === 'ready'
            ? 'custom-bridge'
            : 'none';
      const accelerator =
        typeof caps?.accelerator === 'string' && caps.accelerator.trim() && caps.accelerator !== 'unknown'
          ? caps.accelerator.trim()
          : undefined;
      const reason = typeof caps?.reason === 'string' && caps.reason.trim() ? caps.reason.trim() : undefined;

      return {
        available: Boolean(caps?.available && status === 'ready'),
        status,
        engine,
        accelerator,
        reason,
      };
    } catch {
      return {
        available: false,
        status: 'unsupported',
        engine: 'none',
      };
    }
  }

  // Legacy custom bridge exposing generateText without getCapabilities.
  return {
    available: true,
    status: 'ready',
    engine: 'custom-bridge',
    accelerator: 'On-device AI bridge',
  };
}

async function detectWebGpuAccelerator(): Promise<{ webGpuAvailable: boolean; accelerator?: string }> {
  try {
    const nav = typeof navigator !== 'undefined' ? (navigator as Record<string, any>) : null;
    if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') {
      return { webGpuAvailable: false };
    }
    const adapter = await Promise.race([
      nav.gpu.requestAdapter(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
    if (!adapter) {
      return { webGpuAvailable: false };
    }
    const info = adapter.info || (typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo().catch(() => null) : null);
    const label = [info?.vendor, info?.architecture, info?.description]
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .join(' · ');
    return {
      webGpuAvailable: true,
      accelerator: label ? `WebGPU (${label})` : 'WebGPU GPU',
    };
  } catch {
    return { webGpuAvailable: false };
  }
}

function detectPlatformLabel(): DevicePlatformLabel {
  const rn = getSafeReactNative();
  const os = rn?.Platform?.OS;
  if (os === 'ios') return 'ios';
  if (os === 'android') return 'android';
  if (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string') {
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) return 'ios';
    if (/Android/i.test(navigator.userAgent)) return 'android';
  }
  return 'web-pc';
}

async function detectBrowserNanoStatus(): Promise<BrowserNanoStatus> {
  try {
    const g = globalThis as Record<string, any>;
    if (g.LanguageModel && typeof g.LanguageModel.availability === 'function') {
      const avail = String(await g.LanguageModel.availability()).toLowerCase();
      if (avail === 'available' || avail === 'readily' || avail === 'ready') return 'ready';
      if (avail === 'downloadable' || avail === 'downloading' || avail === 'after-download') {
        return 'downloadable';
      }
      return 'unavailable';
    }
    if (g.ai?.languageModel && typeof g.ai.languageModel.capabilities === 'function') {
      const caps = await g.ai.languageModel.capabilities();
      const avail = String(caps?.available || '').toLowerCase();
      if (avail === 'readily' || avail === 'available') return 'ready';
      if (avail === 'after-download' || avail === 'downloadable') return 'downloadable';
      return 'unavailable';
    }
  } catch {
    // Browser Prompt API not exposed or blocked
  }
  return 'unavailable';
}

function normalizeOpenAiBase(endpointUrl: string): string {
  const trimmed = endpointUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

async function probeLocalServerModels(endpointUrl: string): Promise<{ reachable: boolean; models: string[] }> {
  if (!isAllowedLocalEndpoint(endpointUrl)) {
    return { reachable: false, models: [] };
  }
  const base = normalizeOpenAiBase(endpointUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${base}/models`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      return { reachable: false, models: [] };
    }
    const json = (await res.json().catch(() => ({}))) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string; id?: string }> };
    const list = Array.isArray(json.data)
      ? json.data.map((m) => m?.id).filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : Array.isArray(json.models)
        ? json.models.map((m) => m?.id || m?.name).filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
    return { reachable: true, models: list };
  } catch {
    return { reachable: false, models: [] };
  } finally {
    clearTimeout(timer);
  }
}

/** Detect available browser, mobile native, GPU, and local LLM server capabilities. */
export async function detectLocalAiCapabilities(
  configOverride?: Partial<LocalAiConfig>,
): Promise<LocalAiCapabilities> {
  const cfg = configOverride ? sanitizeConfig({ ...cachedConfig, ...configOverride }) : getLocalAiConfig();
  const platform = detectPlatformLabel();
  const [browserNanoStatus, nativeCaps, webGpu, serverProbe] = await Promise.all([
    detectBrowserNanoStatus(),
    detectNativeDeviceCapabilities(),
    platform === 'web-pc' ? detectWebGpuAccelerator() : Promise.resolve({ webGpuAvailable: false, accelerator: undefined }),
    probeLocalServerModels(cfg.endpointUrl),
  ]);

  const nativeBridgeAvailable = nativeCaps.available;
  const nativeDownloadPending =
    nativeCaps.status === 'downloadable' || nativeCaps.status === 'downloading';
  const hardwareAccelerator = nativeCaps.accelerator || webGpu.accelerator;

  let recommendedBackend: LocalAiCapabilities['recommendedBackend'] = null;
  if (platform === 'ios' || platform === 'android') {
    if (nativeBridgeAvailable) {
      recommendedBackend = 'native-device';
    } else if (serverProbe.reachable) {
      recommendedBackend = 'local-server';
    } else if (nativeDownloadPending) {
      recommendedBackend = 'native-device';
    } else if (browserNanoStatus === 'ready') {
      recommendedBackend = 'browser-nano';
    }
  } else {
    if (browserNanoStatus === 'ready') {
      recommendedBackend = 'browser-nano';
    } else if (nativeBridgeAvailable) {
      recommendedBackend = 'native-device';
    } else if (serverProbe.reachable) {
      recommendedBackend = 'local-server';
    } else if (browserNanoStatus === 'downloadable') {
      recommendedBackend = 'browser-nano';
    } else if (nativeDownloadPending) {
      recommendedBackend = 'native-device';
    }
  }

  let summary = '';
  if (recommendedBackend === 'native-device' && nativeBridgeAvailable) {
    if (nativeCaps.engine === 'apple-foundation-models') {
      summary = `Apple Foundation Models ready on-device${hardwareAccelerator ? ` (${hardwareAccelerator})` : ''}.`;
    } else if (nativeCaps.engine === 'android-aicore-gemini-nano') {
      summary = `Android Gemini Nano (AICore) ready on-device${hardwareAccelerator ? ` (${hardwareAccelerator})` : ''}.`;
    } else {
      summary = 'Native on-device AI bridge detected.';
    }
  } else if (recommendedBackend === 'browser-nano' && browserNanoStatus === 'ready') {
    summary = 'Browser on-device AI (Gemini Nano) is ready with zero setup.';
  } else if (recommendedBackend === 'local-server') {
    const firstModel = serverProbe.models[0] ? ` (${serverProbe.models[0]})` : '';
    summary = `Local AI server reachable at ${cfg.endpointUrl}${firstModel}.`;
  } else if (nativeDownloadPending) {
    summary =
      nativeCaps.reason ||
      'On-device AI model is supported and waiting to finish downloading.';
  } else if (browserNanoStatus === 'downloadable') {
    summary = 'Chrome/Edge on-device AI is supported and waiting to finish downloading.';
  } else if (nativeCaps.status === 'disabled' && nativeCaps.reason) {
    summary = nativeCaps.reason;
  } else if (platform === 'ios') {
    summary =
      nativeCaps.reason ||
      'On iPhone/iPad: use an EAS dev build on iOS 26+ Apple Intelligence hardware, or connect to Ollama/LM Studio on your LAN.';
  } else if (platform === 'android') {
    summary =
      nativeCaps.reason ||
      'On Android: use an EAS dev build on AICore/Gemini Nano hardware, or connect to Ollama/LM Studio/PocketPal locally.';
  } else if (webGpu.webGpuAvailable) {
    summary = `GPU detected (${webGpu.accelerator}). Enable Chrome Built-in AI (Gemini Nano) or run Ollama / LM Studio locally.`;
  } else {
    summary = 'On PC: enable Chrome Built-in AI (Gemini Nano) or run Ollama / LM Studio locally.';
  }

  return {
    platform,
    browserNanoStatus,
    nativeBridgeAvailable,
    nativeDeviceStatus: nativeCaps.status,
    nativeEngine: nativeCaps.engine,
    nativeStatusReason: nativeCaps.reason,
    webGpuAvailable: webGpu.webGpuAvailable,
    hardwareAccelerator,
    localServerReachable: serverProbe.reachable,
    localServerModels: serverProbe.models,
    recommendedBackend,
    summary,
  };
}

/**
 * Trigger on-device model download or prewarming when supported by the OS/browser
 * (Android AICore Gemini Nano download, iOS Apple Foundation Models prewarm, or
 * Chrome/Edge Built-in AI download).
 */
export async function prepareLocalAiModel(): Promise<{
  ok: boolean;
  status: NativeDeviceAiStatus | BrowserNanoStatus;
  message: string;
}> {
  const bridge = resolveNativeLocalAiBridge();
  if (bridge && typeof bridge.prepareModel === 'function') {
    try {
      const updated = await bridge.prepareModel();
      const status: NativeDeviceAiStatus = updated?.status ?? (updated?.available ? 'ready' : 'unsupported');
      if (updated?.available) {
        return {
          ok: true,
          status: 'ready',
          message:
            updated.engine === 'apple-foundation-models'
              ? 'Apple Foundation Models warmed up and ready on-device.'
              : 'Android Gemini Nano (AICore) downloaded and ready on-device.',
        };
      }
      return {
        ok: false,
        status,
        message: updated?.reason || `On-device AI status: ${status}.`,
      };
    } catch {
      return {
        ok: false,
        status: 'unsupported',
        message: 'Could not prepare on-device AI model on this device.',
      };
    }
  }

  const g = globalThis as Record<string, any>;
  if (g.LanguageModel && typeof g.LanguageModel.create === 'function') {
    try {
      const session = await g.LanguageModel.create();
      session?.destroy?.();
      const status = await detectBrowserNanoStatus();
      return {
        ok: status === 'ready',
        status,
        message:
          status === 'ready'
            ? 'Browser on-device AI (Gemini Nano) is ready.'
            : 'Browser on-device AI download started; check back shortly.',
      };
    } catch {
      return {
        ok: false,
        status: 'unavailable',
        message: 'Could not start browser on-device AI download.',
      };
    }
  }

  const caps = await detectLocalAiCapabilities();
  return {
    ok: caps.nativeBridgeAvailable || caps.browserNanoStatus === 'ready',
    status: caps.nativeDeviceStatus !== 'unavailable' ? caps.nativeDeviceStatus : caps.browserNanoStatus,
    message: caps.summary,
  };
}

export async function runBrowserPromptApi(systemPrompt: string, prompt: string): Promise<string | null> {
  const g = globalThis as Record<string, any>;
  let session: any = null;
  try {
    if (g.LanguageModel && typeof g.LanguageModel.create === 'function') {
      if (typeof g.LanguageModel.availability === 'function') {
        const avail = String(await g.LanguageModel.availability()).toLowerCase();
        if (avail === 'unavailable' || avail === 'no') return null;
      }
      session = await g.LanguageModel.create({
        initialPrompts: [{ role: 'system', content: systemPrompt }],
      });
      if (session && typeof session.prompt === 'function') {
        const result = await session.prompt(prompt);
        return typeof result === 'string' && result.trim() ? result.trim() : null;
      }
      return null;
    }

    if (g.ai?.languageModel && typeof g.ai.languageModel.create === 'function') {
      if (typeof g.ai.languageModel.capabilities === 'function') {
        const caps = await g.ai.languageModel.capabilities();
        const avail = String(caps?.available || '').toLowerCase();
        if (avail === 'no' || avail === 'unavailable') return null;
      }
      session = await g.ai.languageModel.create({ systemPrompt });
      if (session && typeof session.prompt === 'function') {
        const result = await session.prompt(prompt);
        return typeof result === 'string' && result.trim() ? result.trim() : null;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      session?.destroy?.();
    } catch {
      // Ignore cleanup failures
    }
  }
}

export async function runNativeOnDeviceAi(
  systemPrompt: string,
  prompt: string,
  opts?: { maxTokens?: number; temperature?: number },
): Promise<string | null> {
  try {
    const bridge = resolveNativeLocalAiBridge();
    if (!bridge || typeof bridge.generateText !== 'function') {
      return null;
    }
    const text = await bridge.generateText({
      systemPrompt,
      prompt,
      maxTokens: opts?.maxTokens ?? 1024,
      temperature: opts?.temperature ?? 0.4,
    });
    return typeof text === 'string' && text.trim() ? text.trim() : null;
  } catch {
    return null;
  }
}

export async function runLocalOpenAiServer(
  config: LocalAiConfig,
  systemPrompt: string,
  prompt: string,
  opts?: { maxTokens?: number; temperature?: number; jsonMode?: boolean },
): Promise<string | null> {
  if (!isAllowedLocalEndpoint(config.endpointUrl)) {
    return null;
  }

  const base = normalizeOpenAiBase(config.endpointUrl);
  let model = config.modelName.trim();
  if (!model) {
    const probe = await probeLocalServerModels(config.endpointUrl);
    if (!probe.reachable) return null;
    model = probe.models[0] || 'local-model';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      max_tokens: opts?.maxTokens ?? 1200,
      temperature: opts?.temperature ?? 0.3,
    };
    if (opts?.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const json = (await res.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
    } | null;
    const text = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text;
    return typeof text === 'string' && text.trim() ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface LocalGenerationRequest {
  systemPrompt: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
}

export interface LocalGenerationResult {
  text: string;
  backend: 'browser-nano' | 'native-device' | 'local-server';
}

/** Generate text locally according to the selected provider or auto waterfall. */
export async function generateLocalText(
  req: LocalGenerationRequest,
  configOverride?: LocalAiConfig,
): Promise<LocalGenerationResult | null> {
  const cfg = configOverride ? sanitizeConfig(configOverride) : getLocalAiConfig();
  if (!cfg.enabled) return null;

  const platform = detectPlatformLabel();
  const autoOrder: Array<'browser-nano' | 'native-device' | 'local-server'> =
    platform === 'ios' || platform === 'android'
      ? ['native-device', 'browser-nano', 'local-server']
      : ['browser-nano', 'native-device', 'local-server'];

  const order: Array<'browser-nano' | 'native-device' | 'local-server'> =
    cfg.provider === 'auto' ? autoOrder : [cfg.provider];

  for (const backend of order) {
    let text: string | null = null;
    if (backend === 'browser-nano') {
      text = await runBrowserPromptApi(req.systemPrompt, req.prompt);
    } else if (backend === 'native-device') {
      text = await runNativeOnDeviceAi(req.systemPrompt, req.prompt, {
        maxTokens: req.maxTokens,
        temperature: req.temperature,
      });
    } else if (backend === 'local-server') {
      text = await runLocalOpenAiServer(cfg, req.systemPrompt, req.prompt, {
        maxTokens: req.maxTokens,
        temperature: req.temperature,
        jsonMode: req.jsonMode,
      });
    }

    if (text && text.trim()) {
      return { text: text.trim(), backend };
    }
  }

  return null;
}

function extractJsonObject(rawText: string): any {
  let clean = rawText.trim();
  const fence = clean.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fence && fence[1]) {
    clean = fence[1].trim();
  }
  const firstBrace = clean.indexOf('{');
  const lastBrace = clean.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    clean = clean.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(clean);
}

const EXPECTED_QUIZ_TYPES = ['recall', 'recall', 'vocabulary', 'inference', 'reflection'] as const;

/** Validate local quiz JSON strictly before returning to UI (returns null if malformed). */
export function parseAndValidateLocalQuiz(
  rawText: string,
): { questions: Question[]; complexityIndex?: number } | null {
  try {
    const parsed = extractJsonObject(rawText);
    if (!parsed || !Array.isArray(parsed.questions) || parsed.questions.length !== 5) {
      return null;
    }

    const validated: Question[] = [];
    for (let i = 0; i < 5; i++) {
      const q = parsed.questions[i];
      const expectedType = EXPECTED_QUIZ_TYPES[i];
      if (!q || typeof q !== 'object') return null;
      if (q.type !== expectedType) return null;
      if (typeof q.prompt !== 'string' || !q.prompt.trim()) return null;

      if (i < 4) {
        if (q.isOpenEnded === true) return null;
        if (!Array.isArray(q.options) || q.options.length !== 4) return null;
        const cleanOpts = q.options.map((o: unknown) => (typeof o === 'string' ? o.trim() : ''));
        if (cleanOpts.some((o: string) => !o) || new Set(cleanOpts).size !== 4) return null;
        if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) return null;
        if (typeof q.explanation !== 'string' || !q.explanation.trim()) return null;

        validated.push({
          type: expectedType,
          prompt: q.prompt.trim(),
          options: cleanOpts,
          correctIndex: q.correctIndex,
          evidenceQuote: typeof q.evidenceQuote === 'string' ? q.evidenceQuote.trim() : undefined,
          explanation: q.explanation.trim(),
          isOpenEnded: false,
        });
      } else {
        validated.push({
          type: 'reflection',
          prompt: q.prompt.trim(),
          isOpenEnded: true,
        });
      }
    }

    const complexityIndex =
      typeof parsed.complexityIndex === 'number' && Number.isFinite(parsed.complexityIndex)
        ? Math.max(1, Math.min(5, Number(parsed.complexityIndex.toFixed(1))))
        : undefined;

    return { questions: validated, complexityIndex };
  } catch {
    return null;
  }
}

export interface LocalAiSourceMeta {
  aiSource: 'local';
  localBackend: 'browser-nano' | 'native-device' | 'local-server';
}

export async function tryLocalQuiz(
  segmentText: string,
  readingLevel: string,
  configOverride?: LocalAiConfig,
): Promise<({ questions: Question[]; complexityIndex?: number } & LocalAiSourceMeta) | null> {
  const truncated = segmentText.trim().slice(0, 6000);
  if (truncated.length < 40) return null;

  const systemPrompt = `You are a supportive reading companion. Create a 5-question comprehension quiz for a ${readingLevel} reader.
Return ONLY raw valid JSON matching this schema:
{
  "complexityIndex": 3.0,
  "questions": [
    { "type": "recall", "prompt": "...", "options": ["A","B","C","D"], "correctIndex": 0, "evidenceQuote": "...", "explanation": "...", "isOpenEnded": false },
    { "type": "recall", "prompt": "...", "options": ["A","B","C","D"], "correctIndex": 1, "evidenceQuote": "...", "explanation": "...", "isOpenEnded": false },
    { "type": "vocabulary", "prompt": "...", "options": ["A","B","C","D"], "correctIndex": 2, "evidenceQuote": "...", "explanation": "...", "isOpenEnded": false },
    { "type": "inference", "prompt": "...", "options": ["A","B","C","D"], "correctIndex": 0, "evidenceQuote": "...", "explanation": "...", "isOpenEnded": false },
    { "type": "reflection", "prompt": "...", "isOpenEnded": true }
  ]
}`;

  const generated = await generateLocalText(
    {
      systemPrompt,
      prompt: `PASSAGE:\n${truncated}`,
      maxTokens: 1600,
      temperature: 0.3,
      jsonMode: true,
    },
    configOverride,
  );
  if (!generated) return null;

  const parsed = parseAndValidateLocalQuiz(generated.text);
  if (!parsed) return null;

  return {
    ...parsed,
    aiSource: 'local',
    localBackend: generated.backend,
  };
}

export async function tryLocalReflection(
  answer: string,
  questionPrompt: string,
  segmentText: string,
  configOverride?: LocalAiConfig,
): Promise<({ score: number; feedback: string } & LocalAiSourceMeta) | null> {
  const systemPrompt =
    'You are an encouraging reading coach. Evaluate the reader reflection from 0 to 3. Return ONLY valid JSON: {"score": 2, "feedback": "One warm encouraging sentence."}';
  const prompt = `PASSAGE: ${segmentText.slice(0, 2000)}\nQUESTION: ${questionPrompt}\nANSWER: ${answer}`;

  const generated = await generateLocalText(
    {
      systemPrompt,
      prompt,
      maxTokens: 256,
      temperature: 0.3,
      jsonMode: true,
    },
    configOverride,
  );
  if (!generated) return null;

  try {
    const parsed = extractJsonObject(generated.text);
    const score =
      typeof parsed?.score === 'number' && Number.isFinite(parsed.score)
        ? Math.max(0, Math.min(3, Math.round(parsed.score)))
        : 2;
    const feedback =
      typeof parsed?.feedback === 'string' && parsed.feedback.trim()
        ? parsed.feedback.trim()
        : 'Thoughtful reflection — putting ideas into your own words builds stronger recall.';

    return {
      score,
      feedback,
      aiSource: 'local',
      localBackend: generated.backend,
    };
  } catch {
    return null;
  }
}

export async function tryLocalSimplify(
  segmentText: string,
  targetLevel: string,
  configOverride?: LocalAiConfig,
): Promise<({ text: string } & LocalAiSourceMeta) | null> {
  const passage = segmentText.trim().slice(0, 6000);
  if (!passage) return null;

  const systemPrompt = `You are a reading tutor. Rewrite the passage cleanly at a ${targetLevel} reading level while preserving all facts and meaning. Return ONLY valid JSON: {"text": "..."}`;
  const generated = await generateLocalText(
    {
      systemPrompt,
      prompt: `PASSAGE:\n${passage}`,
      maxTokens: 1600,
      temperature: 0.3,
      jsonMode: true,
    },
    configOverride,
  );
  if (!generated) return null;

  try {
    const parsed = extractJsonObject(generated.text);
    if (typeof parsed?.text === 'string' && parsed.text.trim()) {
      return {
        text: parsed.text.trim(),
        aiSource: 'local',
        localBackend: generated.backend,
      };
    }
  } catch {
    // Allow plain text rewrites if a small local model ignores json wrapper
  }

  return {
    text: generated.text.trim(),
    aiSource: 'local',
    localBackend: generated.backend,
  };
}

export async function tryLocalCoachChat(
  payload: {
    message: string;
    bookContext?: {
      title?: string;
      author?: string;
      chapter?: number;
      totalChapters?: number;
      segmentText?: string;
    };
  },
  configOverride?: LocalAiConfig,
): Promise<(
  {
    reply: string;
    strategyVersion: number;
    agentName: string;
    intent: string;
  } & LocalAiSourceMeta
) | null> {
  const systemPrompt =
    'You are ReadWell Coach, a warm Socratic reading partner. Ground your reply in the current passage excerpt when present, ask 1-2 thoughtful questions, and keep replies under 110 words.';
  const ctx = payload.bookContext;
  const bookLine = ctx?.title ? `Book: "${ctx.title}"${ctx.author ? ` by ${ctx.author}` : ''}. ` : '';
  const excerpt = ctx?.segmentText ? `Passage:\n"""${ctx.segmentText.slice(0, 1200)}"""\n` : '';
  const prompt = `${bookLine}${excerpt}Reader: ${payload.message}\nCoach:`;

  const generated = await generateLocalText(
    {
      systemPrompt,
      prompt,
      maxTokens: 400,
      temperature: 0.7,
    },
    configOverride,
  );
  if (!generated) return null;

  return {
    reply: generated.text.trim(),
    strategyVersion: 1,
    agentName: 'local_socratic_partner',
    intent: 'socratic_dialogue',
    aiSource: 'local',
    localBackend: generated.backend,
  };
}

export async function testLocalAiConnection(
  configOverride?: Partial<LocalAiConfig>,
): Promise<{
  ok: boolean;
  backend: LocalGenerationResult['backend'] | null;
  latencyMs: number;
  message: string;
}> {
  const cfg = configOverride
    ? sanitizeConfig({ ...cachedConfig, ...configOverride, enabled: true })
    : sanitizeConfig({ ...cachedConfig, enabled: true });

  const start = Date.now();
  const caps = await detectLocalAiCapabilities(cfg);
  const res = await generateLocalText(
    {
      systemPrompt: 'Reply in 3 words or fewer.',
      prompt: 'Say "Local AI ready".',
      maxTokens: 24,
      temperature: 0,
    },
    cfg,
  );
  const latencyMs = Date.now() - start;

  if (res) {
    return {
      ok: true,
      backend: res.backend,
      latencyMs,
      message: `Connected via ${res.backend} (${latencyMs}ms): "${res.text.slice(0, 60)}"`,
    };
  }

  return {
    ok: false,
    backend: null,
    latencyMs,
    message: caps.summary,
  };
}
