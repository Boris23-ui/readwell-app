import { createReadWellOverlay } from './content/drawer.ts'
import { extractArticle, findEmbeddedPdfUrl, looksLikePdfUrl } from './lib/extract.ts'
import {
  ApiRequestError,
  evaluateReflection,
  generateQuiz,
  saveArticle,
  simplifyPassage,
} from './lib/apiClient.ts'
import { loadSettings, prependSavedClip } from './lib/storage.ts'
import type {
  GenerateQuizRequest,
  GenerateQuizResponse,
  PageCaptureData,
  ReflectionResponse,
  RuntimeMessage,
  RuntimeResult,
  SaveArticleInput,
  SaveArticleResult,
  SimplifyLevel,
  SimplifyRequest,
  SimplifyResponse,
  UpgradeRequiredPayload,
} from './lib/types.ts'

export function extractPageMetadata(): PageCaptureData {
  const selection = window.getSelection()?.toString().trim() || ''
  const isPdfViewer =
    document.contentType === 'application/pdf' || looksLikePdfUrl(window.location.href)

  let article: ReturnType<typeof extractArticle> | null = null
  let embeddedPdfUrl: string | undefined
  if (!isPdfViewer) {
    try {
      article = extractArticle(document, window.location.href)
      embeddedPdfUrl = findEmbeddedPdfUrl(document, window.location.href)
    } catch {
      // A hostile/odd DOM must never break selection quizzes or saving.
      article = null
    }
  }

  return {
    url: window.location.href,
    title: article?.title || document.title || window.location.hostname || 'Web Reading',
    author: article?.author,
    language: article?.language || document.documentElement.lang || 'en',
    selectedText: selection,
    articleText: article?.text || '',
    isPdf: isPdfViewer,
    embeddedPdfUrl,
    wordCount: article?.wordCount || 0,
  }
}

/**
 * Reads a Supabase auth session from localStorage when running on the ReadWell
 * web app origin only. Never called on third-party sites.
 */
export function extractSupabaseWebSession(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'>,
): { authToken: string; userLabel: string } | null {
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (!key || !/^sb-[a-z0-9_-]+-auth-token$/i.test(key)) continue
      const raw = storage.getItem(key)
      if (!raw) continue
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const session =
        parsed.currentSession && typeof parsed.currentSession === 'object'
          ? (parsed.currentSession as Record<string, unknown>)
          : parsed
      const token = typeof session.access_token === 'string' ? session.access_token.trim() : ''
      if (!token) continue
      const user =
        session.user && typeof session.user === 'object'
          ? (session.user as Record<string, unknown>)
          : null
      const meta =
        user?.user_metadata && typeof user.user_metadata === 'object'
          ? (user.user_metadata as Record<string, unknown>)
          : null
      const userLabel =
        (typeof meta?.full_name === 'string' && meta.full_name.trim()) ||
        (typeof meta?.name === 'string' && meta.name.trim()) ||
        (typeof user?.email === 'string' && user.email.trim()) ||
        'Signed-in Reader'
      return { authToken: token, userLabel }
    }
  } catch {
    // Ignore malformed or restricted storage
  }
  return null
}

function hasChromeRuntime(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome?.runtime?.id)
  } catch {
    return false
  }
}

async function sendViaRuntime<T>(message: RuntimeMessage): Promise<RuntimeResult<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response: RuntimeResult<T> | undefined) => {
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            code: 'RUNTIME_ERROR',
            error: chrome.runtime.lastError.message || 'Extension background unavailable.',
          })
          return
        }
        resolve(response || { ok: false, code: 'EMPTY_RESPONSE', error: 'No response.' })
      })
    } catch (err) {
      resolve({
        ok: false,
        code: 'RUNTIME_ERROR',
        error: err instanceof Error ? err.message : 'Unable to reach ReadWell background.',
      })
    }
  })
}

async function requestQuizGeneration(
  payload: GenerateQuizRequest,
): Promise<RuntimeResult<GenerateQuizResponse>> {
  if (hasChromeRuntime()) {
    return sendViaRuntime<GenerateQuizResponse>({
      type: 'READWELL_QUIZ_GENERATE',
      payload,
    })
  }
  // Standalone/direct fallback targeting POST /api/quiz/generate with { segmentText }
  const settings = await loadSettings()
  try {
    const data = await generateQuiz(settings, payload)
    return { ok: true, data }
  } catch (err) {
    if (err instanceof ApiRequestError) {
      return {
        ok: false,
        status: err.status,
        code: err.code,
        error: err.message,
        upgrade: err.upgrade,
      }
    }
    return { ok: false, error: 'Failed to generate quiz via /api/quiz/generate.' }
  }
}

async function requestReflectionEvaluation(
  answer: string,
  questionPrompt: string,
  segmentText: string,
): Promise<ReflectionResponse> {
  if (hasChromeRuntime()) {
    const res = await sendViaRuntime<ReflectionResponse>({
      type: 'READWELL_QUIZ_REFLECTION',
      payload: { answer, questionPrompt, segmentText },
    })
    if (res.ok && res.data) return res.data
    throw new Error(res.error || 'Reflection evaluation failed.')
  }
  const settings = await loadSettings()
  return evaluateReflection(settings, { answer, questionPrompt, segmentText })
}

async function requestSimplifyPassage(
  payload: SimplifyRequest,
): Promise<RuntimeResult<SimplifyResponse>> {
  if (hasChromeRuntime()) {
    return sendViaRuntime<SimplifyResponse>({
      type: 'READWELL_SIMPLIFY_TEXT',
      payload,
    })
  }
  const settings = await loadSettings()
  try {
    const data = await simplifyPassage(settings, payload)
    return { ok: true, data }
  } catch (err) {
    if (err instanceof ApiRequestError) {
      return {
        ok: false,
        status: err.status,
        code: err.code,
        error: err.message,
        upgrade: err.upgrade,
      }
    }
    return { ok: false, error: 'Could not simplify passage via /api/simplify.' }
  }
}

async function requestSaveClip(
  input: SaveArticleInput,
): Promise<RuntimeResult<SaveArticleResult>> {
  if (hasChromeRuntime()) {
    return sendViaRuntime<SaveArticleResult>({
      type: 'READWELL_SAVE_ARTICLE',
      payload: input,
    })
  }
  // Standalone fallback when chrome.runtime is absent
  const settings = await loadSettings()
  try {
    const data = await saveArticle(settings, input)
    await prependSavedClip(data.clip)
    return { ok: true, data }
  } catch (err) {
    if (err instanceof ApiRequestError) {
      return {
        ok: false,
        status: err.status,
        code: err.code,
        error: err.message,
        upgrade: err.upgrade,
      }
    }
    return { ok: false, error: 'Could not save article via /api/extract-url.' }
  }
}

export function initReadWellContentScript() {
  let currentSelection = ''

  const overlay = createReadWellOverlay({
    onQuizTooltipClick: () => {
      void runQuizForText(currentSelection)
    },
    onSimplifyTooltipClick: () => {
      void runSimplifyForText(currentSelection)
    },
    onSaveTooltipClick: () => {
      void runSaveSelection(currentSelection)
    },
    onEvaluateReflection: requestReflectionEvaluation,
    onOpenUrl: (url) => {
      if (hasChromeRuntime()) {
        void sendViaRuntime({ type: 'READWELL_OPEN_APP_URL', url })
        return true
      }
      return false
    },
  })

  async function runQuizForText(
    rawText: string,
    metaOverride?: Partial<GenerateQuizRequest>,
  ): Promise<void> {
    overlay.hideTooltip()
    const settings = await loadSettings()
    const trimmed = typeof rawText === 'string' ? rawText.trim() : ''
    const pageMeta = extractPageMetadata()
    const bookTitle =
      (typeof metaOverride?.bookTitle === 'string' && metaOverride.bookTitle.trim()) ||
      pageMeta.title
    const author =
      typeof metaOverride?.author === 'string' && metaOverride.author.trim()
        ? metaOverride.author.trim()
        : pageMeta.author
    const language =
      typeof metaOverride?.language === 'string' && metaOverride.language.trim()
        ? metaOverride.language.trim()
        : pageMeta.language

    if (trimmed.length < 50) {
      overlay.showToast({
        message: 'Select at least 50 characters for a ReadWell comprehension quiz.',
        variant: 'info',
        appUrl: settings.appUrl,
      })
      return
    }

    overlay.showLoading(bookTitle)
    const result = await requestQuizGeneration({
      segmentText: trimmed,
      bookTitle,
      author,
      language,
    })

    if (!result.ok || !result.data) {
      overlay.showError({
        bookTitle,
        message: result.error || 'Failed to generate comprehension quiz.',
        upgrade: result.upgrade,
        appUrl: settings.appUrl,
      })
      return
    }

    overlay.showQuiz({
      quiz: result.data,
      bookTitle,
      segmentText: trimmed,
      appUrl: settings.appUrl,
    })
  }

  async function runSimplifyForText(
    rawText: string,
    opts?: { bookTitle?: string; targetLevel?: SimplifyLevel },
  ): Promise<void> {
    overlay.hideTooltip()
    const settings = await loadSettings()
    const trimmed = typeof rawText === 'string' ? rawText.trim() : ''
    const pageMeta = extractPageMetadata()
    const bookTitle = opts?.bookTitle?.trim() || pageMeta.title
    const targetLevel: SimplifyLevel = opts?.targetLevel || 'beginner'

    if (trimmed.length < 30) {
      overlay.showToast({
        message: 'Select at least 30 characters to simplify with ReadWell.',
        variant: 'info',
        appUrl: settings.appUrl,
      })
      return
    }

    currentSelection = trimmed
    overlay.showLoading(bookTitle, 'simplify')
    const result = await requestSimplifyPassage({
      segmentText: trimmed,
      targetLevel,
    })

    if (!result.ok || !result.data) {
      overlay.showError({
        bookTitle,
        message: result.error || 'Could not simplify this passage.',
        upgrade: result.upgrade,
        appUrl: settings.appUrl,
        canSaveInstead: true,
      })
      return
    }

    overlay.showSimplified({
      bookTitle,
      originalText: trimmed,
      simplifiedText: result.data.text,
      targetLevel,
      appUrl: settings.appUrl,
    })
  }

  async function runSaveSelection(rawText: string): Promise<void> {
    overlay.hideTooltip()
    const settings = await loadSettings()
    const trimmed = typeof rawText === 'string' ? rawText.trim() : ''
    const pageMeta = extractPageMetadata()

    if (trimmed.length < 30) {
      overlay.showToast({
        message: 'Select at least 30 characters to save a reading clip.',
        variant: 'info',
        appUrl: settings.appUrl,
      })
      return
    }

    const result = await requestSaveClip({
      mode: 'selection',
      url: pageMeta.url,
      title: pageMeta.title,
      author: pageMeta.author,
      text: trimmed,
    })

    if (!result.ok) {
      overlay.showToast({
        message: result.error || 'Could not save clip to ReadWell.',
        variant: 'error',
        upgrade: result.upgrade,
        appUrl: settings.appUrl,
      })
      return
    }

    overlay.showToast({
      message: `Saved clip from "${pageMeta.title}" to ReadWell.`,
      variant: 'success',
      appUrl: settings.appUrl,
    })
  }

  const onMouseUp = (e: MouseEvent) => {
    if (overlay.isHostTarget(e.target)) {
      return
    }
    const selection = window.getSelection()
    const text = selection?.toString().trim() || ''

    if (text.length >= 20) {
      currentSelection = text
      overlay.showTooltip(e.clientX, e.clientY)
    } else {
      currentSelection = ''
      overlay.hideTooltip()
    }
  }

  document.addEventListener('mouseup', onMouseUp)

  const onRuntimeMessage = (
    rawMessage: unknown,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => {
    const message = rawMessage as
      | RuntimeMessage
      | { type: 'READWELL_EXTRACT_PAGE_DATA' }
      | undefined
    if (!message || typeof message.type !== 'string') return false

    if (message.type === 'READWELL_EXTRACT_PAGE_DATA') {
      sendResponse({ ok: true, data: extractPageMetadata() })
      return true
    }

    if (message.type === 'READWELL_TRIGGER_QUIZ') {
      const payload = (message as { payload?: unknown }).payload
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        sendResponse({
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'Missing or malformed quiz payload.',
        })
        return false
      }
      const record = payload as Record<string, unknown>
      if (typeof record.segmentText !== 'string') {
        sendResponse({
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'Quiz payload requires a string segmentText.',
        })
        return false
      }
      void runQuizForText(record.segmentText, record as Partial<GenerateQuizRequest>).catch(() => {})
      sendResponse({ ok: true })
      return true
    }

    if (message.type === 'READWELL_TRIGGER_SIMPLIFY') {
      const payload = (message as { payload?: unknown }).payload
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        sendResponse({
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'Missing or malformed simplify payload.',
        })
        return false
      }
      const record = payload as Record<string, unknown>
      if (typeof record.segmentText !== 'string') {
        sendResponse({
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'Simplify payload requires a string segmentText.',
        })
        return false
      }
      void runSimplifyForText(record.segmentText, {
        bookTitle: typeof record.bookTitle === 'string' ? record.bookTitle : undefined,
        targetLevel:
          record.targetLevel === 'beginner' ||
          record.targetLevel === 'intermediate' ||
          record.targetLevel === 'concise'
            ? record.targetLevel
            : undefined,
      }).catch(() => {})
      sendResponse({ ok: true })
      return true
    }

    if (message.type === 'READWELL_SHOW_TOAST') {
      const payload = (message as { payload?: unknown }).payload
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        sendResponse({
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'Missing or malformed toast payload.',
        })
        return false
      }
      const record = payload as Record<string, unknown>
      if (typeof record.message !== 'string' || !record.message.trim()) {
        sendResponse({
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: 'Toast payload requires a non-empty message string.',
        })
        return false
      }
      const variant =
        record.variant === 'success' || record.variant === 'info' || record.variant === 'error'
          ? record.variant
          : 'info'
      const upgrade =
        record.upgrade && typeof record.upgrade === 'object'
          ? (record.upgrade as UpgradeRequiredPayload)
          : undefined
      const rawAppUrl = typeof record.appUrl === 'string' ? record.appUrl : ''

      void (async () => {
        try {
          const settings = await loadSettings()
          overlay.showToast({
            message: record.message as string,
            variant,
            upgrade,
            appUrl: rawAppUrl || settings.appUrl,
          })
          sendResponse({ ok: true })
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to display ReadWell toast.',
          })
        }
      })()
      return true
    }

    return false
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener(onRuntimeMessage)
  }

  // Strictly origin-locked automatic account sync when visiting the ReadWell Web App
  let lastSyncedToken: string | null = null
  const trySyncReadWellAppSession = async () => {
    if (!hasChromeRuntime()) return
    try {
      const settings = await loadSettings()
      const appOrigin = new URL(settings.appUrl).origin
      if (window.location.origin !== appOrigin) return
      const session = extractSupabaseWebSession(window.localStorage)
      const nextToken = session?.authToken || ''
      if (nextToken === lastSyncedToken) return
      if (!nextToken && !settings.authToken) return
      lastSyncedToken = nextToken
      await sendViaRuntime({
        type: 'READWELL_SYNC_SESSION',
        payload: {
          authToken: nextToken,
          userLabel: session?.userLabel || '',
        },
      })
    } catch {
      // Never disturb page execution
    }
  }

  const onStorageSync = () => {
    void trySyncReadWellAppSession()
  }

  if (hasChromeRuntime()) {
    void trySyncReadWellAppSession()
    window.addEventListener('storage', onStorageSync)
  }

  return {
    overlay,
    runQuizForText,
    runSaveSelection,
    destroy: () => {
      document.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('storage', onStorageSync)
      if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage)
      }
      overlay.destroy()
    },
  }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const globalWin = window as unknown as { __readwellContentBooted?: boolean }
  if (!globalWin.__readwellContentBooted && !import.meta.env?.VITEST) {
    globalWin.__readwellContentBooted = true
    initReadWellContentScript()
  }
}
