import { supabase } from './supabase';
import {
  getLocalAiConfig,
  tryLocalCoachChat,
  tryLocalQuiz,
  tryLocalReflection,
  tryLocalSimplify,
} from './localAi';
import type {
  BillingCycle,
  BillingPlansResponse,
  Book,
  EntitlementSnapshot,
  FamilyGroup,
  FamilyMessage,
  FamilyStateSnapshot,
  FamilyTokenPack,
  FamilyTokenTransaction,
  KidProfile,
  OriginalFileFormat,
  Question,
} from '@/types';

export type UploadFile = File | { uri: string; name: string; type: string };

export interface UpgradeRequiredPayload {
  status: number;
  code: string;
  feature?: string;
  tier?: string;
  limit?: number | null;
  used?: number | null;
  message: string;
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  feature?: string;
  tier?: string;
  limit?: number | null;
  used?: number | null;

  constructor(
    message: string,
    opts: {
      status: number;
      code?: string;
      feature?: string;
      tier?: string;
      limit?: number | null;
      used?: number | null;
    },
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = opts.status;
    this.code = opts.code;
    this.feature = opts.feature;
    this.tier = opts.tier;
    this.limit = opts.limit;
    this.used = opts.used;
  }
}

export function isUpgradeRequiredError(err: unknown): err is ApiRequestError {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string };
  return e.status === 402 || e.code === 'UPGRADE_REQUIRED';
}

let activeGuestId = 'guest_user';
let upgradeRequiredHandler: ((payload: UpgradeRequiredPayload) => void) | null = null;

export function setApiGuestId(guestId?: string | null): void {
  const normalized = (guestId || '').trim();
  activeGuestId = normalized || 'guest_user';
}

export function getApiGuestId(): string {
  return activeGuestId;
}

export function setUpgradeRequiredHandler(
  handler: ((payload: UpgradeRequiredPayload) => void) | null,
): void {
  upgradeRequiredHandler = handler;
}

function notifyUpgradeRequired(payload: UpgradeRequiredPayload): void {
  if (upgradeRequiredHandler) {
    upgradeRequiredHandler(payload);
  }
}

export const getAuthHeaders = async (
  headers: Record<string, string> = {},
  guestId?: string,
): Promise<Record<string, string>> => {
  let token: string | undefined;
  try {
    const session = await supabase?.auth?.getSession?.();
    token = session?.data?.session?.access_token;
  } catch {
    token = undefined;
  }
  const effectiveGuestId = (guestId || activeGuestId || 'guest_user').trim() || 'guest_user';
  return {
    ...headers,
    ...(token
      ? { Authorization: `Bearer ${token}` }
      : { 'X-ReadWell-Guest-Id': effectiveGuestId }),
  };
};

async function buildApiError(
  response: Response,
  fallbackMessage: string,
): Promise<ApiRequestError> {
  const errBody = (await response.json().catch(() => ({}))) as Record<string, any>;
  const message =
    typeof errBody.message === 'string' && errBody.message.trim()
      ? errBody.message
      : typeof errBody.error === 'string' && errBody.error.trim()
      ? errBody.error
      : fallbackMessage;
  const code = typeof errBody.code === 'string' ? errBody.code : undefined;
  const feature = typeof errBody.feature === 'string' ? errBody.feature : undefined;
  const tier = typeof errBody.tier === 'string' ? errBody.tier : undefined;
  const limit =
    typeof errBody.limit === 'number' || errBody.limit === null ? errBody.limit : undefined;
  const used =
    typeof errBody.used === 'number' || errBody.used === null ? errBody.used : undefined;

  const error = new ApiRequestError(message, {
    status: response.status,
    code,
    feature,
    tier,
    limit,
    used,
  });

  if (response.status === 402 || code === 'UPGRADE_REQUIRED') {
    notifyUpgradeRequired({
      status: response.status,
      code: code || 'UPGRADE_REQUIRED',
      feature,
      tier,
      limit,
      used,
      message,
    });
  }

  return error;
}

function appendFile(formData: FormData, fieldName: string, file: UploadFile) {
  if ('uri' in file) {
    // React Native file upload: FormData expects { uri, name, type }
    formData.append(fieldName, file as any);
  } else {
    formData.append(fieldName, file);
  }
}

export interface UploadProgress {
  phase: 'uploading' | 'processing';
  fraction: number;
}

export interface MultipartRequestOptions {
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgress) => void;
  language?: string;
}

function createAbortError(): Error {
  const error = new Error('Import cancelled.');
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

async function requestMultipartJson<T>(
  url: string,
  file: UploadFile,
  options: MultipartRequestOptions = {},
): Promise<T> {
  const authHeaders = await getAuthHeaders();

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    let settled = false;

    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', abort);
      callback();
    };

    const abort = () => {
      if (settled) return;
      xhr.abort();
      finish(() => reject(createAbortError()));
    };

    if (options.signal?.aborted) {
      reject(createAbortError());
      return;
    }

    appendFile(formData, 'file', file);
    if (options.language) {
      formData.append('language', options.language);
    }
    xhr.open('POST', url);
    for (const [key, value] of Object.entries(authHeaders)) {
      xhr.setRequestHeader(key, value);
    }
    xhr.timeout = 5 * 60 * 1000;
    xhr.responseType = 'text';
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      options.onProgress?.({
        phase: 'uploading',
        fraction: Math.min(1, event.loaded / event.total),
      });
    };
    xhr.upload.onload = () => {
      options.onProgress?.({ phase: 'processing', fraction: 1 });
    };
    xhr.onload = () => {
      const parsed = (() => {
        try {
          const value = xhr.responseText ? JSON.parse(xhr.responseText) : {};
          return value && typeof value === 'object' ? (value as Record<string, any>) : {};
        } catch {
          return {} as Record<string, any>;
        }
      })();

      if (xhr.status >= 200 && xhr.status < 300) {
        finish(() => resolve(parsed as T));
        return;
      }

      const message =
        typeof parsed.message === 'string' && parsed.message.trim()
          ? parsed.message
          : typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error
          : `Request failed with status ${xhr.status}`;
      const code = typeof parsed.code === 'string' ? parsed.code : undefined;
      const error = new ApiRequestError(message, {
        status: xhr.status,
        code,
        feature: typeof parsed.feature === 'string' ? parsed.feature : undefined,
        tier: typeof parsed.tier === 'string' ? parsed.tier : undefined,
        limit:
          typeof parsed.limit === 'number' || parsed.limit === null ? parsed.limit : undefined,
        used: typeof parsed.used === 'number' || parsed.used === null ? parsed.used : undefined,
      });

      if (xhr.status === 402 || code === 'UPGRADE_REQUIRED') {
        notifyUpgradeRequired({
          status: xhr.status,
          code: code || 'UPGRADE_REQUIRED',
          feature: error.feature,
          tier: error.tier,
          limit: error.limit,
          used: error.used,
          message,
        });
      }

      finish(() => reject(error));
    };
    const failWith = (message: string, code: string) =>
      finish(() => reject(new ApiRequestError(message, { status: 0, code })));
    xhr.onerror = () =>
      failWith('Upload failed. Check your internet connection and try again.', 'NETWORK_ERROR');
    xhr.ontimeout = () =>
      failWith('The upload took too long. Try again on a stronger connection or with a smaller file.', 'UPLOAD_TIMEOUT');
    xhr.onabort = () => finish(() => reject(createAbortError()));
    options.signal?.addEventListener('abort', abort, { once: true });

    try {
      xhr.send(formData);
    } catch (error) {
      finish(() => reject(error));
    }
  });
}

function resolveNativeDevHostUrl(): string | null {
  try {
    // Dynamic require preserves Vitest Node compatibility while resolving LAN IP in Expo Go/dev builds
    const constantsMod = require('expo-constants');
    const Constants = constantsMod?.default ?? constantsMod;
    const hostUri: unknown =
      Constants?.expoConfig?.hostUri ??
      Constants?.manifest2?.extra?.expoGo?.debuggerHost ??
      Constants?.manifest?.debuggerHost;
    if (typeof hostUri === 'string' && hostUri.trim()) {
      const host = hostUri.trim().replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
      if (host && host !== 'localhost' && host !== '127.0.0.1') {
        return `http://${host}:3000`;
      }
    }
  } catch {
    // Ignore outside Expo runtime (web / unit tests)
  }

  try {
    const rn = require('react-native');
    if (rn?.Platform?.OS === 'android') {
      return 'http://10.0.2.2:3000';
    }
  } catch {
    // Ignore outside React Native runtime
  }

  return null;
}

export function getBaseUrl(): string {
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL.replace(/\/+$/, '');
  }
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain) {
    if (domain.startsWith('http://') || domain.startsWith('https://')) {
      return domain.replace(/\/+$/, '');
    }
    if (domain.includes('localhost') || domain.includes('127.0.0.1') || domain.includes('10.0.2.2')) {
      return `http://${domain}`;
    }
    return `https://${domain}`;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    if (
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
      (window.location.port === '8081' || window.location.port === '19006' || window.location.port === '8082')
    ) {
      return `http://${window.location.hostname}:3000`;
    }
    return window.location.origin;
  }
  return resolveNativeDevHostUrl() || 'http://localhost:3000';
}

export async function extractTextFromFile(
  file: UploadFile,
  options: MultipartRequestOptions = {},
): Promise<{
  text: string;
  suggestedTitle: string;
  originalHtml?: string;
  originalFileUrl?: string;
  originalFormat?: OriginalFileFormat;
  originalMimeType?: string;
  originalFileName?: string;
  ocrSkipped?: boolean;
}> {
  return requestMultipartJson(`${getBaseUrl()}/api/extract-text`, file, options);
}

export interface ExtractUrlResult {
  title: string;
  author: string;
  text: string;
  wordCount: number;
  sourceUrl: string;
  originalHtml?: string;
  originalFormat?: OriginalFileFormat;
  kind?: 'article' | 'pdf';
  totalPages?: number;
  pagesRead?: number;
  truncated?: boolean;
}

export interface StagedWebClip {
  id: string;
  title: string;
  author: string | null;
  url: string | null;
  text: string;
  kind: 'article' | 'pdf' | 'selection' | 'page';
  language: string;
  wordCount: number;
  totalPages?: number;
  pagesRead?: number;
  truncated?: boolean;
  createdAt: string;
  expiresAt: string;
}

export async function fetchStagedClip(clipId: string): Promise<StagedWebClip> {
  let response: Response;
  try {
    response = await fetch(`${getBaseUrl()}/api/clips/${encodeURIComponent(clipId)}`, {
      method: 'GET',
      headers: await getAuthHeaders(),
    });
  } catch {
    throw new ApiRequestError(
      'Unable to reach the ReadWell clip service. Check your connection and try again.',
      { status: 0, code: 'NETWORK_ERROR' },
    );
  }
  if (!response.ok) {
    throw await buildApiError(response, 'This browser clip could not be found or has expired.');
  }
  return response.json();
}

export async function extractUrlArticle(url: string): Promise<ExtractUrlResult> {
  let response: Response;
  try {
    response = await fetch(`${getBaseUrl()}/api/extract-url`, {
      method: 'POST',
      headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ url }),
    });
  } catch {
    throw new ApiRequestError(
      'Unable to reach the article extraction service. Check your connection and try again.',
      { status: 0, code: 'NETWORK_ERROR' },
    );
  }
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to extract article from URL');
  }
  return response.json();
}

export interface RenderedPdfPage {
  pageNumber: number;
  imageUrl: string;
  width: number;
  height: number;
  text: string;
  ocrUsed?: boolean;
  /** True when the page had too few recoverable words for reliable quiz generation. */
  lowConfidence?: boolean;
}

export interface RenderPdfResult {
  bookId: string;
  suggestedTitle: string;
  pageCount: number;
  pages: RenderedPdfPage[];
  ocrUsed?: boolean;
  /** Opaque "/objects/..." path to the preserved original PDF file. */
  originalFileUrl?: string;
  /** ISO timestamp after which the server may clean up orphaned page images. */
  expiresAt?: string;
}

export async function renderPdf(
  file: UploadFile,
  options: MultipartRequestOptions = {},
): Promise<RenderPdfResult> {
  return requestMultipartJson(`${getBaseUrl()}/api/render-pdf`, file, options);
}

// Resolves a stored object path ("/objects/...") to a fully-qualified URL.
export function resolveStorageUrl(objectPath: string): string {
  if (!objectPath) return '';
  if (/^https?:\/\//i.test(objectPath)) return objectPath;
  return `${getBaseUrl()}/api/storage${objectPath}`;
}

/**
 * Confirm that a rendered PDF has been saved locally/to the user's library so
 * the server won't clean up its rendered page images as orphaned.
 */
export async function confirmPdfSaved(bookId: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/api/pdf/confirm/${encodeURIComponent(bookId)}`, {
    method: 'POST',
    headers: await getAuthHeaders(),
  });
  if (!res.ok) {
    throw await buildApiError(
      res,
      `confirmPdfSaved: server returned ${res.status} for bookId ${bookId}`,
    );
  }
}

/**
 * Delete all rendered page images for a PDF book from storage.
 */
export async function deletePdfPages(bookId: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/api/pdf/pages/${encodeURIComponent(bookId)}`, {
    method: 'DELETE',
    headers: await getAuthHeaders(),
  });
  if (!res.ok) {
    throw await buildApiError(
      res,
      `deletePdfPages: server returned ${res.status} for bookId ${bookId}`,
    );
  }
}

async function runWithLocalAiFirst<T>(
  tryLocal: () => Promise<T | null>,
  runCloud: () => Promise<T>,
): Promise<T> {
  const localCfg = getLocalAiConfig();
  if (localCfg.enabled) {
    const localResult = await tryLocal().catch(() => null);
    if (localResult !== null) {
      return localResult;
    }
    if (!localCfg.fallbackToCloud) {
      throw new ApiRequestError(
        'Local AI is unavailable on this device. Enable Cloud fallback or verify your local AI setup in Profile.',
        { status: 503, code: 'LOCAL_AI_UNAVAILABLE' },
      );
    }
  }
  return runCloud();
}

export async function generateQuiz(
  segmentText: string,
  readingLevel: string,
  comprehensionScore?: number,
  secondsRead?: number,
  wordCount?: number,
  complexity?: number
): Promise<{ questions: Question[]; complexityIndex?: number; aiSource?: 'local' | 'cloud'; localBackend?: string }> {
  return runWithLocalAiFirst(
    () => tryLocalQuiz(segmentText, readingLevel),
    async () => {
      let response: Response;
      try {
        response = await fetch(`${getBaseUrl()}/api/quiz/generate`, {
          method: 'POST',
          headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ segmentText, readingLevel, comprehensionScore, secondsRead, wordCount, complexity }),
        });
      } catch {
        throw new ApiRequestError('Network request failed', { status: 0, code: 'NETWORK_ERROR' });
      }
      if (!response.ok) {
        throw await buildApiError(response, 'Failed to generate quiz');
      }
      return response.json();
    },
  );
}

export async function evaluateReflection(
  answer: string,
  questionPrompt: string,
  segmentText: string
): Promise<{ score: number; feedback: string; aiSource?: 'local' | 'cloud'; localBackend?: string }> {
  return runWithLocalAiFirst(
    () => tryLocalReflection(answer, questionPrompt, segmentText),
    async () => {
      const response = await fetch(`${getBaseUrl()}/api/quiz/reflection`, {
        method: 'POST',
        headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ answer, questionPrompt, segmentText }),
      });
      if (!response.ok) {
        throw await buildApiError(response, 'Failed to evaluate reflection');
      }
      return response.json();
    },
  );
}

export async function simplifyText(
  segmentText: string,
  targetLevel: string,
): Promise<{ text: string; aiSource?: 'local' | 'cloud'; localBackend?: string }> {
  return runWithLocalAiFirst(
    () => tryLocalSimplify(segmentText, targetLevel),
    async () => {
      const response = await fetch(`${getBaseUrl()}/api/simplify`, {
        method: 'POST',
        headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ segmentText, targetLevel }),
      });
      if (!response.ok) {
        throw await buildApiError(response, 'Failed to simplify text');
      }
      return response.json();
    },
  );
}


// ── Lire Coach Agent Client API ──────────────────────────────────────────

export interface CoachChatPayload {
  userId: string;
  message: string;
  bookContext?: {
    bookId?: string;
    title?: string;
    author?: string;
    chapter?: number;
    totalChapters?: number;
    segmentText?: string;
  };
}

export interface CoachChatResult {
  reply: string;
  strategyVersion: number;
  agentName: string;
  intent: string;
  detectedSignal?: string;
  evolved?: boolean;
  aiSource?: 'local' | 'cloud';
  localBackend?: string;
}

export async function chatWithCoach(payload: CoachChatPayload): Promise<CoachChatResult> {
  return runWithLocalAiFirst(
    () => tryLocalCoachChat(payload),
    async () => {
      const response = await fetch(`${getBaseUrl()}/api/coach/chat`, {
        method: 'POST',
        headers: await getAuthHeaders({ 'Content-Type': 'application/json' }, payload.userId),
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw await buildApiError(response, 'Failed to reach Lire Coach');
      }
      return response.json();
    },
  );
}

export async function fetchCoachProfile(userId: string) {
  const response = await fetch(`${getBaseUrl()}/api/coach/profile/${encodeURIComponent(userId)}`, {
    headers: await getAuthHeaders({}, userId)
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to fetch coach profile');
  return response.json();
}

export async function updateCoachProfile(userId: string, updates: any) {
  const response = await fetch(`${getBaseUrl()}/api/coach/profile/${encodeURIComponent(userId)}`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }, userId),
    body: JSON.stringify(updates),
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to update coach profile');
  return response.json();
}

export async function fetchCoachStrategy(userId: string) {
  const response = await fetch(`${getBaseUrl()}/api/coach/strategy/${encodeURIComponent(userId)}`, {
    headers: await getAuthHeaders({}, userId)
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to fetch coach strategy');
  return response.json();
}

export async function fetchCoachEvolution(userId: string) {
  const response = await fetch(`${getBaseUrl()}/api/coach/evolution/${encodeURIComponent(userId)}`, {
    headers: await getAuthHeaders({}, userId)
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to fetch evolution history');
  return response.json();
}

export async function triggerCoachEvolution(userId: string, reason?: string) {
  const response = await fetch(`${getBaseUrl()}/api/coach/trigger-evolution/${encodeURIComponent(userId)}`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }, userId),
    body: JSON.stringify({ reason }),
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to trigger coach evolution');
  return response.json();
}

export async function fetchCoachDigest(userId: string) {
  const response = await fetch(`${getBaseUrl()}/api/coach/digest/${encodeURIComponent(userId)}`, {
    headers: await getAuthHeaders({}, userId)
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to fetch coach digest');
  return response.json();
}

export async function fetchCoachFlashcards(userId: string) {
  const response = await fetch(`${getBaseUrl()}/api/coach/flashcards/${encodeURIComponent(userId)}`, {
    headers: await getAuthHeaders({}, userId)
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to fetch flashcards');
  return response.json();
}

export async function createCoachFlashcard(userId: string, card: any) {
  const response = await fetch(`${getBaseUrl()}/api/coach/flashcards/${encodeURIComponent(userId)}/create`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }, userId),
    body: JSON.stringify(card),
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to create flashcard');
  return response.json();
}

export async function reviewCoachFlashcard(userId: string, cardId: string, quality: number, cardFront?: string) {
  const response = await fetch(`${getBaseUrl()}/api/coach/flashcards/${encodeURIComponent(userId)}/review`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }, userId),
    body: JSON.stringify({ cardId, quality, cardFront }),
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to review flashcard');
  return response.json();
}

export async function calculateCoachReadingPlan(totalUnits: number, availableMinutes: number, targetDays: number) {
  const response = await fetch(`${getBaseUrl()}/api/coach/plan/calculate`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ totalUnits, availableMinutes, targetDays }),
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to calculate reading plan');
  return response.json();
}

export async function createCoachReadingPlan(payload: {
  userId: string;
  bookTitle: string;
  totalChapters: number;
  targetDays: number;
  availableMinutes?: number;
}) {
  const response = await fetch(`${getBaseUrl()}/api/coach/plan/create`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }, payload.userId),
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to create reading plan');
  return response.json();
}

export async function searchCoachBooks(query: string, maxResults = 5) {
  const response = await fetch(`${getBaseUrl()}/api/coach/books/search?q=${encodeURIComponent(query)}&maxResults=${maxResults}`, {
    headers: await getAuthHeaders()
  });
  if (!response.ok) throw await buildApiError(response, 'Failed to search books');
  return response.json();
}

// ── Billing & Entitlements Client API ────────────────────────────────────────

export async function fetchBillingPlans(): Promise<BillingPlansResponse> {
  const response = await fetch(`${getBaseUrl()}/api/billing/plans`, {
    headers: await getAuthHeaders(),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to fetch billing plans');
  }
  return response.json();
}

export async function fetchEntitlements(guestId?: string): Promise<EntitlementSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/billing/entitlements`, {
    headers: await getAuthHeaders({}, guestId),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to fetch entitlements');
  }
  return response.json();
}

export interface PayPalCheckoutInput {
  billingCycle: BillingCycle;
  returnUrl?: string;
  cancelUrl?: string;
}

export interface PayPalCheckoutSessionResult {
  mode?: 'subscription' | 'order';
  subscriptionId?: string;
  orderId?: string;
  approvalUrl: string;
  status: string;
}

export async function createPayPalSubscription(
  input: PayPalCheckoutInput,
): Promise<PayPalCheckoutSessionResult> {
  const response = await fetch(`${getBaseUrl()}/api/billing/paypal/create-subscription`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to create PayPal subscription');
  }
  return response.json();
}

export async function createPayPalOrder(
  input: PayPalCheckoutInput,
): Promise<PayPalCheckoutSessionResult> {
  const response = await fetch(`${getBaseUrl()}/api/billing/paypal/create-order`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to create PayPal order');
  }
  return response.json();
}

export async function confirmPayPalCheckout(input: {
  subscriptionId?: string;
  orderId?: string;
  billingCycle?: BillingCycle;
}): Promise<EntitlementSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/billing/paypal/confirm`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to confirm PayPal payment');
  }
  return response.json();
}

export async function cancelPayPalSubscription(reason?: string): Promise<EntitlementSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/billing/paypal/cancel`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(reason ? { reason } : {}),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to cancel subscription');
  }
  return response.json();
}

// ── Family Mode Client API ───────────────────────────────────────────────────

export async function fetchFamilyState(opts?: {
  kidInviteCode?: string;
  kidId?: string;
}): Promise<FamilyStateSnapshot> {
  const params = new URLSearchParams();
  if (opts?.kidInviteCode) params.set('kidInviteCode', opts.kidInviteCode);
  if (opts?.kidId) params.set('kidId', opts.kidId);
  const qs = params.toString();
  const response = await fetch(`${getBaseUrl()}/api/family/state${qs ? `?${qs}` : ''}`, {
    headers: await getAuthHeaders(),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to fetch family state');
  }
  return response.json();
}

export async function setupFamilyApi(payload: {
  parentName?: string;
  inviteCode?: string;
  kids: Array<{ name: string; ageBand?: string; readingLevel?: string }>;
}): Promise<FamilyStateSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/family/setup`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to set up family');
  }
  return response.json();
}

export async function addFamilyKidApi(payload: {
  name: string;
  ageBand?: string;
  readingLevel?: string;
}): Promise<{ kid: KidProfile; state: FamilyStateSnapshot }> {
  const response = await fetch(`${getBaseUrl()}/api/family/kids`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to add kid profile');
  }
  return response.json();
}

export async function removeFamilyKidApi(kidId: string): Promise<FamilyStateSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/family/kids/${encodeURIComponent(kidId)}`, {
    method: 'DELETE',
    headers: await getAuthHeaders(),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to remove kid profile');
  }
  return response.json();
}

export async function joinFamilyAsKidApi(inviteCode: string): Promise<{
  kid: KidProfile;
  family: FamilyGroup;
  state: FamilyStateSnapshot;
}> {
  const response = await fetch(`${getBaseUrl()}/api/family/join`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ inviteCode: inviteCode.trim().toUpperCase() }),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Invalid or expired invite code');
  }
  return response.json();
}

export async function createFamilyTokenOrderApi(payload: {
  packId: string;
  returnUrl?: string;
  cancelUrl?: string;
}): Promise<
  | { mode: 'sandbox'; pack: FamilyTokenPack }
  | { mode: 'paypal'; orderId: string; status: string; approvalUrl: string; pack: FamilyTokenPack }
> {
  const response = await fetch(`${getBaseUrl()}/api/family/tokens/create-order`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to start token checkout');
  }
  return response.json();
}

export async function purchaseFamilyTokensApi(payload: {
  packId: string;
  paypalOrderId?: string;
}): Promise<{
  family: FamilyGroup;
  transaction: FamilyTokenTransaction;
  pack: FamilyTokenPack;
  mode: 'paypal' | 'sandbox';
}> {
  const response = await fetch(`${getBaseUrl()}/api/family/tokens/purchase`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to purchase family tokens');
  }
  return response.json();
}

export async function allocateFamilyTokensApi(payload: {
  kidId: string;
  amount: number;
  note?: string;
}): Promise<FamilyStateSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/family/tokens/allocate`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to allocate tokens');
  }
  return response.json();
}

export async function shareBookWithKidsApi(payload: {
  bookSnapshot: Book;
  kidIds: string[];
  tokensPerKid?: number;
  rewardGoal?: string;
  rewardStars?: number;
}): Promise<FamilyStateSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/family/books/share`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to share book with kids');
  }
  return response.json();
}

export async function reportSharedBookProgressApi(
  sharedBookId: string,
  payload: {
    progressPct: number;
    quizScore?: number;
    completed?: boolean;
    kidId?: string;
  },
): Promise<FamilyStateSnapshot> {
  const response = await fetch(
    `${getBaseUrl()}/api/family/books/${encodeURIComponent(sharedBookId)}/progress`,
    {
      method: 'POST',
      headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to report reading progress');
  }
  return response.json();
}

export async function sendKidPresenceApi(payload: {
  kidId: string;
  isOnline: boolean;
  isReading: boolean;
  bookId?: string;
  bookTitle?: string;
  currentPage?: number;
}): Promise<void> {
  const response = await fetch(`${getBaseUrl()}/api/family/presence`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to send presence heartbeat');
  }
}

export async function fetchFamilyMessagesApi(opts?: {
  kidId?: string;
  kidInviteCode?: string;
}): Promise<FamilyMessage[]> {
  const params = new URLSearchParams();
  if (opts?.kidId) params.set('kidId', opts.kidId);
  if (opts?.kidInviteCode) params.set('kidInviteCode', opts.kidInviteCode);
  const qs = params.toString();
  const response = await fetch(`${getBaseUrl()}/api/family/messages${qs ? `?${qs}` : ''}`, {
    headers: await getAuthHeaders(),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to fetch family messages');
  }
  return response.json();
}

export async function sendFamilyMessageApi(payload: {
  kidId: string;
  senderRole: 'parent' | 'kid';
  senderName: string;
  body: string;
  messageType?: FamilyMessage['messageType'];
  metadata?: Record<string, any>;
}): Promise<FamilyMessage> {
  const response = await fetch(`${getBaseUrl()}/api/family/messages`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to send message');
  }
  return response.json();
}

export async function markFamilyMessagesReadApi(payload: {
  kidId: string;
  readerRole: 'parent' | 'kid';
}): Promise<void> {
  const response = await fetch(`${getBaseUrl()}/api/family/messages/read`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to mark messages as read');
  }
}

export async function sendFamilyRewardApi(payload: {
  kidId: string;
  title: string;
  stars?: number;
  bonusTokens?: number;
  bookTitle?: string;
  quizScore?: number;
  sharedBookId?: string;
}): Promise<FamilyStateSnapshot> {
  const response = await fetch(`${getBaseUrl()}/api/family/rewards`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to send reward');
  }
  return response.json();
}

export interface ParentAiDigestResponse {
  headline: string;
  summary: string;
  discussionQuestions: string[];
  source: 'gemini' | 'fallback';
}

export async function fetchParentAiDigestApi(): Promise<ParentAiDigestResponse> {
  const response = await fetch(`${getBaseUrl()}/api/family/ai-parent-digest`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to load AI family digest');
  }
  return response.json();
}

export interface KidStorySparkResponse {
  spark: string;
  curiosityQuestion: string;
  badgeIdea: string;
  source: 'gemini' | 'fallback';
}

export async function fetchKidStorySparkApi(payload: {
  bookTitle: string;
  kidName?: string;
  recentScore?: number;
}): Promise<KidStorySparkResponse> {
  const response = await fetch(`${getBaseUrl()}/api/family/ai-kid-spark`, {
    method: 'POST',
    headers: await getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await buildApiError(response, 'Failed to generate story spark');
  }
  return response.json();
}
