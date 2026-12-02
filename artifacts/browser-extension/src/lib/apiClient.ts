import { DEFAULT_APP_URL, normalizeHttpUrl } from './storage.ts'
import type {
  EntitlementSnapshot,
  ExtensionSettings,
  GenerateQuizRequest,
  GenerateQuizResponse,
  ReflectionRequest,
  ReflectionResponse,
  SaveArticleInput,
  SaveArticleResult,
  SavedClip,
  UpgradeRequiredPayload,
} from './types.ts'

export const MIN_SEGMENT_CHARS = 50
export const MAX_SEGMENT_CHARS = 12000

export type FetchLike = typeof fetch

export class ApiRequestError extends Error {
  status: number
  code: string
  upgrade?: UpgradeRequiredPayload

  constructor(
    message: string,
    status: number,
    code: string,
    upgrade?: UpgradeRequiredPayload,
  ) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
    this.upgrade = upgrade
  }
}

export function buildIdentityHeaders(settings: ExtensionSettings): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-ReadWell-Guest-Id': settings.guestId,
  }
  const token = settings.authToken.trim()
  if (token.length > 0) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}

export function getBillingUpgradeUrl(appUrl: string): string {
  const base = normalizeHttpUrl(appUrl, DEFAULT_APP_URL)
  return `${base}/billing?plan=pro`
}

export function getImportAppUrl(appUrl: string): string {
  const base = normalizeHttpUrl(appUrl, DEFAULT_APP_URL)
  return `${base}/import`
}

export function getUpgradeCopy(upgrade: UpgradeRequiredPayload): {
  heading: string
  limitDescription: string | null
} {
  switch (upgrade.feature) {
    case 'extensionMonthlySaves':
      return {
        heading: 'Monthly Extension Save Limit Reached',
        limitDescription:
          typeof upgrade.limit === 'number'
            ? `You have used ${upgrade.used} of ${upgrade.limit} free monthly extension saves.`
            : null,
      }
    case 'dailyExtracts':
      return {
        heading: 'Daily Free Extract Limit Reached',
        limitDescription:
          typeof upgrade.limit === 'number'
            ? `You have used ${upgrade.used} of ${upgrade.limit} free daily article extracts.`
            : null,
      }
    case 'dailyQuizzes':
      return {
        heading: 'Daily Free Quiz Limit Reached',
        limitDescription:
          typeof upgrade.limit === 'number'
            ? `You have used ${upgrade.used} of ${upgrade.limit} free daily quizzes.`
            : null,
      }
    default:
      return {
        heading: 'Free Plan Limit Reached',
        limitDescription:
          typeof upgrade.limit === 'number'
            ? `You have used ${upgrade.used} of ${upgrade.limit} toward your free plan limit.`
            : null,
      }
  }
}

export function parseUpgradePayload(
  status: number,
  body: unknown,
): UpgradeRequiredPayload | undefined {
  if (status !== 402 || !body || typeof body !== 'object') return undefined
  const record = body as Record<string, unknown>
  if (record.code !== 'UPGRADE_REQUIRED') return undefined
  return {
    code: 'UPGRADE_REQUIRED',
    feature: typeof record.feature === 'string' ? record.feature : 'quota',
    tier: record.tier === 'pro' ? 'pro' : 'free',
    limit: typeof record.limit === 'number' ? record.limit : null,
    used: typeof record.used === 'number' ? record.used : 0,
    message:
      typeof record.message === 'string'
        ? record.message
        : 'Daily or monthly free limit reached. Upgrade to ReadWell Pro for unlimited access.',
  }
}

async function readJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return { error: text }
  }
}

function throwFromResponse(status: number, body: unknown, fallbackMsg: string): never {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const upgrade = parseUpgradePayload(status, body)
  const code =
    upgrade?.code ||
    (typeof record.code === 'string' ? record.code : `HTTP_${status}`)
  const message =
    upgrade?.message ||
    (typeof record.message === 'string'
      ? record.message
      : typeof record.error === 'string'
        ? record.error
        : fallbackMsg)
  throw new ApiRequestError(message, status, code, upgrade)
}

export function isPublicHttpUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false
    }
    const host = parsed.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false
    }
    if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
      return false
    }
    return true
  } catch {
    return false
  }
}

export function countWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).length
}

export function makeTextPreview(text: string, maxLen = 160): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLen) return normalized
  return `${normalized.slice(0, maxLen - 1)}…`
}

export async function generateQuiz(
  settings: ExtensionSettings,
  request: GenerateQuizRequest,
  fetchImpl: FetchLike = fetch,
): Promise<GenerateQuizResponse> {
  const trimmed = request.segmentText.trim()
  if (trimmed.length < MIN_SEGMENT_CHARS) {
    throw new ApiRequestError(
      `Select at least ${MIN_SEGMENT_CHARS} characters to generate a comprehension quiz.`,
      400,
      'TEXT_TOO_SHORT',
    )
  }

  const segmentText = trimmed.slice(0, MAX_SEGMENT_CHARS)
  const response = await fetchImpl(`${settings.apiUrl}/api/quiz/generate`, {
    method: 'POST',
    headers: buildIdentityHeaders(settings),
    body: JSON.stringify({
      segmentText,
      bookTitle: request.bookTitle?.trim() || 'Web Reading',
      author: request.author?.trim() || undefined,
      language: request.language?.trim() || 'en',
    }),
  })

  const body = await readJsonSafe(response)
  if (!response.ok) {
    throwFromResponse(response.status, body, 'Failed to generate quiz.')
  }
  return body as GenerateQuizResponse
}

export async function evaluateReflection(
  settings: ExtensionSettings,
  request: ReflectionRequest,
  fetchImpl: FetchLike = fetch,
): Promise<ReflectionResponse> {
  const response = await fetchImpl(`${settings.apiUrl}/api/quiz/reflection`, {
    method: 'POST',
    headers: buildIdentityHeaders(settings),
    body: JSON.stringify({
      answer: request.answer.trim(),
      questionPrompt: request.questionPrompt,
      segmentText: request.segmentText.trim().slice(0, MAX_SEGMENT_CHARS),
    }),
  })

  const body = await readJsonSafe(response)
  if (!response.ok) {
    throwFromResponse(response.status, body, 'Could not evaluate reflection.')
  }
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  return {
    score: typeof record.score === 'number' ? record.score : 2,
    feedback:
      typeof record.feedback === 'string'
        ? record.feedback
        : 'Thoughtful connection back to the reading passage.',
  }
}

export async function fetchEntitlements(
  settings: ExtensionSettings,
  fetchImpl: FetchLike = fetch,
): Promise<EntitlementSnapshot> {
  const response = await fetchImpl(`${settings.apiUrl}/api/billing/entitlements`, {
    method: 'GET',
    headers: buildIdentityHeaders(settings),
  })
  const body = await readJsonSafe(response)
  if (!response.ok) {
    throwFromResponse(response.status, body, 'Could not load ReadWell entitlements.')
  }
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const limits = (record.limits && typeof record.limits === 'object'
    ? record.limits
    : {}) as Record<string, unknown>
  const usage = (record.usage && typeof record.usage === 'object'
    ? record.usage
    : {}) as Record<string, unknown>

  return {
    userId: typeof record.userId === 'string' ? record.userId : settings.guestId,
    tier: record.tier === 'pro' ? 'pro' : 'free',
    status: typeof record.status === 'string' ? record.status : 'inactive',
    billingCycle:
      record.billingCycle === 'monthly' || record.billingCycle === 'annual'
        ? record.billingCycle
        : null,
    currentPeriodEnd:
      typeof record.currentPeriodEnd === 'string' ? record.currentPeriodEnd : null,
    cancelAtPeriodEnd: Boolean(record.cancelAtPeriodEnd),
    limits: {
      maxBooks: typeof limits.maxBooks === 'number' ? limits.maxBooks : limits.maxBooks === null ? null : 3,
      maxPdfPages:
        typeof limits.maxPdfPages === 'number'
          ? limits.maxPdfPages
          : limits.maxPdfPages === null
            ? null
            : 25,
      dailyQuizzes:
        typeof limits.dailyQuizzes === 'number'
          ? limits.dailyQuizzes
          : limits.dailyQuizzes === null
            ? null
            : 5,
      dailyCoachMessages:
        typeof limits.dailyCoachMessages === 'number'
          ? limits.dailyCoachMessages
          : limits.dailyCoachMessages === null
            ? null
            : 5,
      dailySimplifications:
        typeof limits.dailySimplifications === 'number'
          ? limits.dailySimplifications
          : limits.dailySimplifications === null
            ? null
            : 2,
      dailyExtracts:
        typeof limits.dailyExtracts === 'number'
          ? limits.dailyExtracts
          : limits.dailyExtracts === null
            ? null
            : 3,
      extensionMonthlySaves:
        typeof limits.extensionMonthlySaves === 'number'
          ? limits.extensionMonthlySaves
          : limits.extensionMonthlySaves === null
            ? null
            : 5,
    },
    usage: {
      date: typeof usage.date === 'string' ? usage.date : new Date().toISOString().slice(0, 10),
      quizzesGenerated:
        typeof usage.quizzesGenerated === 'number' ? usage.quizzesGenerated : 0,
      coachMessages: typeof usage.coachMessages === 'number' ? usage.coachMessages : 0,
      simplifications:
        typeof usage.simplifications === 'number' ? usage.simplifications : 0,
      extracts: typeof usage.extracts === 'number' ? usage.extracts : 0,
      extensionSavesMonth:
        typeof usage.extensionSavesMonth === 'number' ? usage.extensionSavesMonth : 0,
    },
    features:
      record.features && typeof record.features === 'object'
        ? (record.features as Record<string, boolean>)
        : undefined,
  }
}

async function recordCapturedExtensionSave(
  settings: ExtensionSettings,
  fetchImpl: FetchLike,
): Promise<void> {
  const response = await fetchImpl(`${settings.apiUrl}/api/billing/usage/extension-save`, {
    method: 'POST',
    headers: buildIdentityHeaders(settings),
    body: JSON.stringify({}),
  })
  const body = await readJsonSafe(response)
  if (!response.ok) {
    throwFromResponse(response.status, body, 'Could not record extension save.')
  }
}

function buildClipId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return `clip_${globalThis.crypto.randomUUID().slice(0, 12)}`
    }
  } catch {
    // Fallback
  }
  return `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export async function saveArticle(
  settings: ExtensionSettings,
  input: SaveArticleInput,
  fetchImpl: FetchLike = fetch,
): Promise<SaveArticleResult> {
  const capturedText = input.text?.trim() || ''
  const targetUrl = input.url?.trim() || ''

  // Path A: Public HTTP(S) URL extraction when saving a URL/page (already increments extensionSavesMonth server-side)
  const shouldTryUrlExtract = input.mode !== 'selection' && isPublicHttpUrl(targetUrl)

  if (shouldTryUrlExtract) {
    try {
      const response = await fetchImpl(`${settings.apiUrl}/api/extract-url`, {
        method: 'POST',
        headers: {
          ...buildIdentityHeaders(settings),
          'X-ReadWell-Source': 'extension',
        },
        body: JSON.stringify({
          url: targetUrl,
          source: 'extension',
        }),
      })

      const body = await readJsonSafe(response)
      if (response.ok) {
        const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
        const extractedText =
          typeof record.text === 'string' && record.text.trim()
            ? record.text.trim()
            : capturedText
        const clip: SavedClip = {
          id: buildClipId(),
          title:
            (typeof record.title === 'string' && record.title.trim()) ||
            input.title?.trim() ||
            targetUrl,
          author:
            typeof record.author === 'string' && record.author.trim()
              ? record.author.trim()
              : input.author?.trim() || undefined,
          url:
            (typeof record.sourceUrl === 'string' && record.sourceUrl.trim()) || targetUrl,
          text: extractedText,
          textPreview: makeTextPreview(extractedText || input.title || targetUrl),
          wordCount:
            typeof record.wordCount === 'number'
              ? record.wordCount
              : countWords(extractedText),
          savedAt: new Date().toISOString(),
          source: 'url',
        }
        return { clip, quotaPath: 'extract-url' }
      }

      // Never fall back to Path B if Path A returned 402 UPGRADE_REQUIRED
      if (response.status === 402) {
        throwFromResponse(response.status, body, 'Monthly extension save limit reached.')
      }

      // Non-402 failure from /api/extract-url: fall back to Path B only if captured text is available
      if (capturedText.length < 30) {
        throwFromResponse(response.status, body, 'Failed to extract article from URL.')
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 402) {
        throw err
      }
      if (capturedText.length < 30) {
        if (err instanceof ApiRequestError) throw err
        throw new ApiRequestError(
          err instanceof Error ? err.message : 'Network error extracting article.',
          0,
          'NETWORK_ERROR',
        )
      }
    }
  }

  // Path B: Captured DOM / selected text save -> record usage via /api/billing/usage/extension-save
  if (capturedText.length < 30) {
    throw new ApiRequestError(
      'Select at least 30 characters or open a public web article to save to ReadWell.',
      400,
      'TEXT_TOO_SHORT',
    )
  }

  await recordCapturedExtensionSave(settings, fetchImpl)

  const clip: SavedClip = {
    id: buildClipId(),
    title: input.title?.trim() || (targetUrl ? targetUrl : 'Saved Reading Clip'),
    author: input.author?.trim() || undefined,
    url: targetUrl,
    text: capturedText,
    textPreview: makeTextPreview(capturedText),
    wordCount: countWords(capturedText),
    savedAt: new Date().toISOString(),
    source: input.mode === 'selection' ? 'selection' : 'page',
  }
  return { clip, quotaPath: 'extension-save' }
}
