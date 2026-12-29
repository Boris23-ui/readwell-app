import { DEFAULT_APP_URL, normalizeHttpUrl } from './storage.ts'
import { isLocalPdfUrl, looksLikePdfUrl } from './extract.ts'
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
  SimplifyRequest,
  SimplifyResponse,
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

export const MAX_PDF_UPLOAD_BYTES = 20 * 1024 * 1024
const MAX_DEEP_LINK_TEXT_CHARS = 6000

export interface ImportDeepLinkInput {
  clipId?: string
  autostart?: boolean
  url?: string
  text?: string
  title?: string
  author?: string
  preferText?: boolean
}

/**
 * Builds a link into the ReadWell app's Import screen.
 *
 * When a staged server `clipId` is available, passes `?clipId=` so the app loads
 * the complete extracted text (articles, paywalled pages, login-gated PDFs) with
 * zero double-extraction and zero URL-length truncation. Otherwise falls back to
 * `?url=` (public HTTP/S) or capped `?text=` (private pages / selections).
 */
export function getImportDeepLink(appUrl: string, input: ImportDeepLinkInput = {}): string {
  const base = getImportAppUrl(appUrl)
  const params = new URLSearchParams()
  const clipId = input.clipId?.trim()
  if (clipId) {
    params.set('clipId', clipId)
    if (input.autostart) params.set('autostart', '1')
    return `${base}?${params.toString()}`
  }

  const url = input.url?.trim()
  const text = input.text?.trim()
  if (!input.preferText && url && isPublicHttpUrl(url)) {
    params.set('url', url)
  } else if (text) {
    params.set('text', text.slice(0, MAX_DEEP_LINK_TEXT_CHARS))
  } else if (url && isPublicHttpUrl(url)) {
    params.set('url', url)
  }
  if (params.size === 0) return base
  if (input.title?.trim()) params.set('title', input.title.trim().slice(0, 200))
  if (input.author?.trim()) params.set('author', input.author.trim().slice(0, 120))
  return `${base}?${params.toString()}`
}

/**
 * Best-effort stages an extracted clip on the ReadWell API server so clicking
 * "Read in ReadWell" hands off the complete text (up to 250k chars) directly
 * into the ReadWell app without re-fetching or double-counting extract quota.
 */
export async function stageClipForApp(
  settings: ExtensionSettings,
  clip: SavedClip,
  fetchImpl: FetchLike = fetch,
): Promise<string | null> {
  const trimmed = clip.text?.trim() || ''
  if (trimmed.length < 30) return null

  try {
    const response = await fetchImpl(`${settings.apiUrl}/api/clips`, {
      method: 'POST',
      headers: buildIdentityHeaders(settings),
      body: JSON.stringify({
        title: clip.title,
        author: clip.author,
        url: clip.url || undefined,
        text: trimmed,
        kind: clip.kind === 'pdf' ? 'pdf' : clip.source === 'selection' ? 'selection' : 'article',
        totalPages: clip.totalPages,
        pagesRead: clip.pagesRead,
        truncated: clip.truncated,
      }),
    })
    if (!response.ok) return null
    const body = await readJsonSafe(response)
    if (body && typeof body === 'object' && typeof (body as Record<string, unknown>).id === 'string') {
      return (body as Record<string, unknown>).id as string
    }
    return null
  } catch {
    return null
  }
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

export async function simplifyPassage(
  settings: ExtensionSettings,
  request: SimplifyRequest,
  fetchImpl: FetchLike = fetch,
): Promise<SimplifyResponse> {
  const trimmed = request.segmentText.trim()
  if (trimmed.length < 30) {
    throw new ApiRequestError(
      'Select at least 30 characters to simplify a passage.',
      400,
      'TEXT_TOO_SHORT',
    )
  }

  const response = await fetchImpl(`${settings.apiUrl}/api/simplify`, {
    method: 'POST',
    headers: buildIdentityHeaders(settings),
    body: JSON.stringify({
      segmentText: trimmed.slice(0, MAX_SEGMENT_CHARS),
      targetLevel: request.targetLevel || 'beginner',
    }),
  })

  const body = await readJsonSafe(response)
  if (!response.ok) {
    throwFromResponse(response.status, body, 'Could not simplify this passage.')
  }
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  if (!text) {
    throw new ApiRequestError('Received an empty simplification response.', 502, 'SIMPLIFY_EMPTY')
  }
  return { text }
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

/**
 * Fallback for PDFs the ReadWell server cannot fetch itself (behind a login,
 * intranet, cookie-gated). The browser can, because it carries the reader's
 * cookies, so download the bytes here and upload them to /api/extract-text.
 *
 * Returns null when the URL turns out not to be a PDF (caller keeps its
 * original error).
 */
async function savePdfViaUpload(
  settings: ExtensionSettings,
  input: SaveArticleInput,
  targetUrl: string,
  fetchImpl: FetchLike,
): Promise<SaveArticleResult | null> {
  let pdfResponse: Response
  try {
    pdfResponse = await fetchImpl(targetUrl, { credentials: 'include', redirect: 'follow' })
  } catch {
    return null
  }
  if (!pdfResponse.ok) return null

  const declared = Number(pdfResponse.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_PDF_UPLOAD_BYTES) {
    throw new ApiRequestError(
      'This PDF is larger than the 20 MB import limit.',
      413,
      'CONTENT_TOO_LARGE',
    )
  }
  const bytes = new Uint8Array(await pdfResponse.arrayBuffer())
  if (bytes.byteLength > MAX_PDF_UPLOAD_BYTES) {
    throw new ApiRequestError(
      'This PDF is larger than the 20 MB import limit.',
      413,
      'CONTENT_TOO_LARGE',
    )
  }
  // Magic number check: a login page served with a .pdf URL must not be uploaded.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  if (!head.includes('%PDF-')) return null

  let fileName = 'document.pdf'
  try {
    const last = decodeURIComponent(new URL(targetUrl).pathname.split('/').pop() || '')
    if (last) fileName = /\.pdf$/i.test(last) ? last : `${last}.pdf`
  } catch {
    // keep default
  }

  const form = new FormData()
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), fileName)
  const headers = buildIdentityHeaders(settings)
  // The browser must set the multipart boundary itself.
  delete headers['Content-Type']

  const response = await fetchImpl(`${settings.apiUrl}/api/extract-text`, {
    method: 'POST',
    headers,
    body: form,
  })
  const body = await readJsonSafe(response)
  if (!response.ok) {
    throwFromResponse(response.status, body, 'Could not read this PDF.')
  }
  const record = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  if (!text) {
    throw new ApiRequestError('Could not extract readable text from this PDF.', 422, 'EXTRACTION_EMPTY')
  }

  // extract-text does not touch the extension quota, so record the save now.
  await recordCapturedExtensionSave(settings, fetchImpl)

  const clip: SavedClip = {
    id: buildClipId(),
    title:
      input.title?.trim() ||
      (typeof record.suggestedTitle === 'string' && record.suggestedTitle.trim()) ||
      fileName,
    author: input.author?.trim() || undefined,
    url: targetUrl,
    text,
    textPreview: makeTextPreview(text),
    wordCount: countWords(text),
    savedAt: new Date().toISOString(),
    source: 'url',
    kind: 'pdf',
  }
  return { clip, quotaPath: 'extension-save' }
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
        const serverText = typeof record.text === 'string' ? record.text.trim() : ''
        // For paywalled articles or client-rendered SPAs, the server often sees only a
        // short teaser while the logged-in browser DOM has the complete article. Prefer
        // the browser-extracted text when it is substantially richer (non-PDF only).
        const preferBrowserDom =
          record.kind !== 'pdf' &&
          capturedText.length >= 400 &&
          capturedText.length > serverText.length * 1.5
        const extractedText = preferBrowserDom ? capturedText : serverText || capturedText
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
          wordCount: preferBrowserDom
            ? countWords(extractedText)
            : typeof record.wordCount === 'number'
              ? record.wordCount
              : countWords(extractedText),
          savedAt: new Date().toISOString(),
          source: preferBrowserDom ? 'page' : 'url',
          ...(record.kind === 'pdf'
            ? {
                kind: 'pdf' as const,
                pagesRead: typeof record.pagesRead === 'number' ? record.pagesRead : undefined,
                totalPages: typeof record.totalPages === 'number' ? record.totalPages : undefined,
                truncated: record.truncated === true,
              }
            : {}),
        }
        return { clip, quotaPath: 'extract-url' }
      }

      // Never fall back to Path B if Path A returned 402 UPGRADE_REQUIRED
      if (response.status === 402) {
        throwFromResponse(response.status, body, 'Monthly extension save limit reached.')
      }

      // Path C: PDFs the server can't reach (login-gated) are fetched by the browser instead.
      const failureCode =
        body && typeof body === 'object' ? (body as Record<string, unknown>).code : undefined
      if (looksLikePdfUrl(targetUrl) || failureCode === 'INVALID_PDF') {
        const viaUpload = await savePdfViaUpload(settings, input, targetUrl, fetchImpl)
        if (viaUpload) return viaUpload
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

  // Path C (private/intranet/localhost/file:// PDF): browser fetches and uploads.
  if (
    !shouldTryUrlExtract &&
    input.mode !== 'selection' &&
    (looksLikePdfUrl(targetUrl) || isLocalPdfUrl(targetUrl))
  ) {
    const viaUpload = await savePdfViaUpload(settings, input, targetUrl, fetchImpl)
    if (viaUpload) return viaUpload
    if (isLocalPdfUrl(targetUrl)) {
      throw new ApiRequestError(
        'To read local PDF files directly, open chrome://extensions → ReadWell → Details and enable "Allow access to file URLs" (or import the PDF inside ReadWell).',
        403,
        'FILE_URL_ACCESS_REQUIRED',
      )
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
