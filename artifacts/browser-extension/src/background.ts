import {
  ApiRequestError,
  evaluateReflection,
  fetchEntitlements,
  generateQuiz,
  getBillingUpgradeUrl,
  getImportAppUrl,
  getImportDeepLink,
  saveArticle,
  simplifyPassage,
  stageClipForApp,
} from './lib/apiClient.ts'
import { looksLikePdfUrl } from './lib/extract.ts'
import {
  clearAuthSession,
  loadSettings,
  normalizeHttpUrl,
  prependSavedClip,
  saveCachedEntitlements,
  saveSettings,
} from './lib/storage.ts'
import type {
  PageCaptureData,
  RuntimeMessage,
  RuntimeResult,
  SaveArticleInput,
  SaveArticleResult,
  SavedClip,
} from './lib/types.ts'

const MENU_READ_PAGE = 'readwell-read-page'
const MENU_SAVE_PAGE = 'readwell-save-page'
const MENU_READ_LINK = 'readwell-read-link'
const MENU_SAVE_LINK = 'readwell-save-link'
const MENU_QUIZ_SELECTION = 'readwell-quiz-selection'
const MENU_SIMPLIFY_SELECTION = 'readwell-simplify-selection'
const MENU_SAVE_SELECTION = 'readwell-save-selection'

function registerContextMenus(): void {
  if (!chrome.contextMenus) return
  const ignoreLastError = () => {
    void chrome.runtime?.lastError
  }
  chrome.contextMenus.removeAll(() => {
    ignoreLastError()
    chrome.contextMenus.create(
      {
        id: MENU_READ_PAGE,
        title: 'ReadWell: Read Page or PDF in ReadWell',
        contexts: ['page'],
      },
      ignoreLastError,
    )
    chrome.contextMenus.create(
      {
        id: MENU_SAVE_PAGE,
        title: 'ReadWell: Save Article or PDF to Shelf',
        contexts: ['page', 'selection'],
      },
      ignoreLastError,
    )
    chrome.contextMenus.create(
      {
        id: MENU_READ_LINK,
        title: 'ReadWell: Read Linked Page or PDF',
        contexts: ['link'],
      },
      ignoreLastError,
    )
    chrome.contextMenus.create(
      {
        id: MENU_SAVE_LINK,
        title: 'ReadWell: Save Linked Page or PDF',
        contexts: ['link'],
      },
      ignoreLastError,
    )
    chrome.contextMenus.create(
      {
        id: MENU_QUIZ_SELECTION,
        title: 'ReadWell: Quiz Selected Text',
        contexts: ['selection'],
      },
      ignoreLastError,
    )
    chrome.contextMenus.create(
      {
        id: MENU_SIMPLIFY_SELECTION,
        title: 'ReadWell: Simplify Selected Text',
        contexts: ['selection'],
      },
      ignoreLastError,
    )
    chrome.contextMenus.create(
      {
        id: MENU_SAVE_SELECTION,
        title: 'ReadWell: Save Selected Clip',
        contexts: ['selection'],
      },
      ignoreLastError,
    )
  })
}

async function sendMessageToTab<T = unknown>(
  tabId: number,
  message: RuntimeMessage | { type: 'READWELL_EXTRACT_PAGE_DATA' },
): Promise<T | null> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T
  } catch {
    const manifestScripts = chrome.runtime.getManifest()?.content_scripts?.[0]?.js
    if (chrome.scripting && manifestScripts && manifestScripts.length > 0) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: manifestScripts,
        })
        return (await chrome.tabs.sendMessage(tabId, message)) as T
      } catch {
        return null
      }
    }
    return null
  }
}

async function captureActiveTabData(tabId?: number): Promise<PageCaptureData> {
  let targetTab: chrome.tabs.Tab | undefined
  if (typeof tabId === 'number') {
    try {
      targetTab = await chrome.tabs.get(tabId)
    } catch {
      targetTab = undefined
    }
  } else {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
    targetTab = tabs[0]
  }

  const tabUrl = targetTab?.url || ''
  const fallback: PageCaptureData = {
    url: tabUrl,
    title: targetTab?.title || 'Current Page',
    language: 'en',
    selectedText: '',
    articleText: '',
    isPdf: looksLikePdfUrl(tabUrl),
    wordCount: 0,
  }

  if (typeof targetTab?.id !== 'number') {
    return fallback
  }

  const response = await sendMessageToTab<{ ok?: boolean; data?: PageCaptureData }>(
    targetTab.id,
    { type: 'READWELL_EXTRACT_PAGE_DATA' },
  )

  if (response?.ok && response.data) {
    return {
      url: response.data.url || fallback.url,
      title: response.data.title || fallback.title,
      author: response.data.author,
      language: response.data.language || 'en',
      selectedText: response.data.selectedText || '',
      articleText: response.data.articleText || '',
      isPdf: Boolean(response.data.isPdf || fallback.isPdf),
      embeddedPdfUrl: response.data.embeddedPdfUrl,
      wordCount: response.data.wordCount || 0,
    }
  }

  return fallback
}

function toErrorResult(err: unknown, fallbackMessage: string): RuntimeResult<never> {
  if (err instanceof ApiRequestError) {
    return {
      ok: false,
      status: err.status,
      code: err.code,
      error: err.message,
      upgrade: err.upgrade,
    }
  }
  return {
    ok: false,
    status: 0,
    code: 'UNEXPECTED_ERROR',
    error: err instanceof Error ? err.message : fallbackMessage,
  }
}

/**
 * Pages that cannot host a content script (Chrome's PDF viewer, chrome:// pages,
 * the Web Store) can't show the in-page toast, so signal the result on the
 * toolbar icon instead.
 */
function flashBadge(tabId: number, kind: 'success' | 'error'): void {
  const action = chrome.action
  if (!action?.setBadgeText) return
  void action.setBadgeBackgroundColor?.({
    color: kind === 'success' ? '#4F7F52' : '#B3402A',
    tabId,
  })
  void action.setBadgeText({ text: kind === 'success' ? '✓' : '!', tabId })
  setTimeout(() => {
    void action.setBadgeText({ text: '', tabId })
  }, 3500)
}

async function notifyTab(
  tabId: number,
  payload: Extract<RuntimeMessage, { type: 'READWELL_SHOW_TOAST' }>['payload'],
): Promise<void> {
  const delivered = await sendMessageToTab<{ ok?: boolean }>(tabId, {
    type: 'READWELL_SHOW_TOAST',
    payload,
  })
  if (!delivered?.ok) {
    flashBadge(tabId, payload.variant === 'error' ? 'error' : 'success')
  }
}

async function openClipInReadWellApp(
  clip: SavedClip,
  appUrlOverride?: string,
  options: { autostart?: boolean } = {},
): Promise<{ url: string; handoffId?: string }> {
  const settings = await loadSettings()
  const appUrl = appUrlOverride || settings.appUrl
  let handoffId = clip.handoffId

  if (!handoffId && clip.text?.trim().length >= 30) {
    const stagedId = await stageClipForApp(settings, clip)
    if (stagedId) {
      handoffId = stagedId
      await prependSavedClip({ ...clip, handoffId: stagedId })
    }
  }

  const targetUrl = getImportDeepLink(appUrl, {
    clipId: handoffId,
    autostart: options.autostart,
    url: clip.url,
    text: clip.text,
    title: clip.title,
    author: clip.author,
    preferText: clip.source === 'selection' || clip.source === 'page',
  })

  if (chrome.tabs?.create) {
    await chrome.tabs.create({ url: targetUrl })
  }
  return { url: targetUrl, handoffId }
}

async function handleSaveWithFeedback(
  input: SaveArticleInput,
  tabId?: number,
  options: { openInApp?: boolean } = {},
): Promise<RuntimeResult<SaveArticleResult & { openUrl?: string }>> {
  const settings = await loadSettings()
  try {
    const result = await saveArticle(settings, input)

    // Stage the full extracted text on the ReadWell server for zero-double-extraction handoff
    const handoffId = await stageClipForApp(settings, result.clip)
    const clip: SavedClip = handoffId ? { ...result.clip, handoffId } : result.clip
    await prependSavedClip(clip)

    // Best-effort refresh of cached entitlements without blocking response
    fetchEntitlements(settings)
      .then((snapshot) => saveCachedEntitlements(snapshot))
      .catch(() => {})

    let openUrl: string | undefined
    if (options.openInApp) {
      const opened = await openClipInReadWellApp(clip, settings.appUrl, { autostart: true })
      openUrl = opened.url
    } else if (typeof tabId === 'number') {
      const partial =
        clip.kind === 'pdf' && clip.truncated
          ? ` (first ${clip.pagesRead} of ${clip.totalPages} pages. Pro reads up to 150.)`
          : ''
      await notifyTab(tabId, {
        message: `Saved "${clip.title}" to ReadWell.${partial}`,
        variant: 'success',
        appUrl: settings.appUrl,
      })
    }

    return { ok: true, data: { ...result, clip, openUrl } }
  } catch (err) {
    const errorRes = toErrorResult(err, 'Could not save article to ReadWell.')
    if (typeof tabId === 'number') {
      await notifyTab(tabId, {
        message: errorRes.error || 'Could not save article to ReadWell.',
        variant: 'error',
        upgrade: errorRes.upgrade,
        appUrl: settings.appUrl,
      })
    }
    return errorRes
  }
}

async function captureAndHandleActiveTab(options: { openInApp: boolean }): Promise<void> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
  const tab = tabs[0]
  if (typeof tab?.id !== 'number') return
  const captured = await captureActiveTabData(tab.id)
  const targetUrl = captured.isPdf
    ? captured.url || tab.url || ''
    : captured.embeddedPdfUrl && !captured.articleText
      ? captured.embeddedPdfUrl
      : captured.url || tab.url || ''

  await handleSaveWithFeedback(
    {
      mode: 'page',
      url: targetUrl,
      title: captured.title || tab.title || '',
      author: captured.author,
      text: captured.articleText,
    },
    tab.id,
    options,
  )
}

async function quizActiveTabOrSelection(): Promise<void> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
  const tab = tabs[0]
  if (typeof tab?.id !== 'number') return
  const captured = await captureActiveTabData(tab.id)
  const candidate =
    captured.selectedText.trim().length >= 50
      ? captured.selectedText.trim()
      : captured.articleText.trim().slice(0, 6000)

  if (candidate.length < 50) {
    await notifyTab(tab.id, {
      message: 'Select at least 50 characters on a webpage to launch a ReadWell quiz.',
      variant: 'info',
    })
    return
  }
  await sendMessageToTab(tab.id, {
    type: 'READWELL_TRIGGER_QUIZ',
    payload: {
      segmentText: candidate,
      bookTitle: captured.title || tab.title || documentTitleFallback(tab.url),
      author: captured.author,
      language: captured.language,
    },
  })
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onInstalled.addListener(() => {
    registerContextMenus()
  })

  chrome.commands?.onCommand?.addListener((command) => {
    if (command === 'read-in-app') void captureAndHandleActiveTab({ openInApp: true })
    else if (command === 'save-page') void captureAndHandleActiveTab({ openInApp: false })
    else if (command === 'quiz-selection') void quizActiveTabOrSelection()
  })

  if (chrome.contextMenus) {
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      const tabId = tab?.id

      if (info.menuItemId === MENU_READ_LINK) {
        void handleSaveWithFeedback(
          {
            mode: 'url',
            url: info.linkUrl || '',
            title: info.selectionText || undefined,
          },
          tabId,
          { openInApp: true },
        )
        return
      }

      if (info.menuItemId === MENU_SAVE_LINK) {
        void handleSaveWithFeedback(
          {
            mode: 'url',
            url: info.linkUrl || '',
            title: info.selectionText || undefined,
          },
          tabId,
        )
        return
      }

      if (info.menuItemId === MENU_QUIZ_SELECTION && typeof tabId === 'number') {
        void sendMessageToTab(tabId, {
          type: 'READWELL_TRIGGER_QUIZ',
          payload: {
            segmentText: info.selectionText || '',
            bookTitle: tab?.title || documentTitleFallback(info.pageUrl),
            language: 'en',
          },
        })
        return
      }

      if (info.menuItemId === MENU_SIMPLIFY_SELECTION && typeof tabId === 'number') {
        void sendMessageToTab(tabId, {
          type: 'READWELL_TRIGGER_SIMPLIFY',
          payload: {
            segmentText: info.selectionText || '',
            bookTitle: tab?.title || documentTitleFallback(info.pageUrl),
          },
        })
        return
      }

      if (info.menuItemId === MENU_SAVE_SELECTION) {
        void handleSaveWithFeedback(
          {
            mode: 'selection',
            url: info.pageUrl || tab?.url || '',
            title: tab?.title || documentTitleFallback(info.pageUrl),
            text: info.selectionText || '',
          },
          tabId,
        )
        return
      }

      if (info.menuItemId === MENU_READ_PAGE || info.menuItemId === MENU_SAVE_PAGE) {
        const openInApp = info.menuItemId === MENU_READ_PAGE
        void (async () => {
          const captured = await captureActiveTabData(tabId)
          await handleSaveWithFeedback(
            {
              mode: 'page',
              url: info.pageUrl || captured.url || tab?.url || '',
              title: captured.title || tab?.title || '',
              author: captured.author,
              text: captured.articleText,
            },
            tabId,
            { openInApp },
          )
        })()
      }
    })
  }

  chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    const message = rawMessage as RuntimeMessage | undefined
    if (!message || typeof message.type !== 'string') {
      return false
    }

    if (message.type === 'READWELL_QUIZ_GENERATE') {
      void (async () => {
        try {
          const settings = await loadSettings()
          const data = await generateQuiz(settings, message.payload)
          fetchEntitlements(settings)
            .then((snapshot) => saveCachedEntitlements(snapshot))
            .catch(() => {})
          sendResponse({ ok: true, data } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Failed to generate quiz.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_QUIZ_REFLECTION') {
      void (async () => {
        try {
          const settings = await loadSettings()
          const data = await evaluateReflection(settings, message.payload)
          sendResponse({ ok: true, data } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Failed to evaluate reflection.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_SIMPLIFY_TEXT') {
      void (async () => {
        try {
          const settings = await loadSettings()
          const data = await simplifyPassage(settings, message.payload)
          fetchEntitlements(settings)
            .then((snapshot) => saveCachedEntitlements(snapshot))
            .catch(() => {})
          sendResponse({ ok: true, data } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Failed to simplify passage.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_GET_ENTITLEMENTS') {
      void (async () => {
        try {
          const settings = await loadSettings()
          const data = await fetchEntitlements(settings)
          await saveCachedEntitlements(data)
          sendResponse({ ok: true, data } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Could not fetch ReadWell entitlements.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_SAVE_ARTICLE') {
      void (async () => {
        const result = await handleSaveWithFeedback(message.payload, sender.tab?.id)
        sendResponse(result)
      })()
      return true
    }

    if (message.type === 'READWELL_READ_CURRENT_TAB') {
      void (async () => {
        const result = await handleSaveWithFeedback(
          message.payload,
          message.tabId ?? sender.tab?.id,
          { openInApp: true },
        )
        sendResponse(result)
      })()
      return true
    }

    if (message.type === 'READWELL_OPEN_CLIP') {
      void (async () => {
        try {
          const opened = await openClipInReadWellApp(message.payload.clip)
          sendResponse({ ok: true, data: opened } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Unable to open clip in ReadWell.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_TRIGGER_QUIZ') {
      void (async () => {
        try {
          let targetTabId = message.tabId ?? sender.tab?.id
          if (typeof targetTabId !== 'number') {
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
            targetTabId = tabs[0]?.id
          }
          if (typeof targetTabId !== 'number') {
            sendResponse({
              ok: false,
              code: 'NO_ACTIVE_TAB',
              error: 'No active webpage tab found.',
            } satisfies RuntimeResult)
            return
          }
          const delivered = await sendMessageToTab<{ ok?: boolean; error?: string }>(
            targetTabId,
            { type: 'READWELL_TRIGGER_QUIZ', payload: message.payload },
          )
          if (!delivered?.ok) {
            sendResponse({
              ok: false,
              code: 'CONTENT_SCRIPT_UNAVAILABLE',
              error:
                delivered?.error ||
                'Inline quiz overlay cannot run on this browser page (such as Chrome PDF viewer or browser settings). Click "Read in ReadWell" to read & quiz inside the app.',
            } satisfies RuntimeResult)
            return
          }
          sendResponse({ ok: true } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Unable to start inline quiz.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_SYNC_SESSION') {
      void (async () => {
        try {
          const settings = await loadSettings()
          const appOrigin = new URL(settings.appUrl).origin
          const senderUrl = sender.tab?.url || sender.url || ''
          let senderOrigin = ''
          try {
            senderOrigin = new URL(senderUrl).origin
          } catch {
            senderOrigin = ''
          }
          if (!senderOrigin || senderOrigin !== appOrigin) {
            sendResponse({
              ok: false,
              status: 403,
              code: 'ORIGIN_MISMATCH',
              error: 'Session sync is only permitted from the configured ReadWell web app.',
            } satisfies RuntimeResult)
            return
          }

          const token = typeof message.payload?.authToken === 'string'
            ? message.payload.authToken.trim()
            : ''
          const userLabel = typeof message.payload?.userLabel === 'string'
            ? message.payload.userLabel.trim()
            : ''

          const updated = token
            ? await saveSettings({ authToken: token, userLabel })
            : await clearAuthSession()

          fetchEntitlements(updated)
            .then((snapshot) => saveCachedEntitlements(snapshot))
            .catch(() => {})

          sendResponse({ ok: true, data: { synced: Boolean(token) } } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Unable to sync ReadWell session.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_GET_PAGE_CONTENT') {
      void (async () => {
        try {
          const data = await captureActiveTabData(message.tabId)
          sendResponse({ ok: true, data } satisfies RuntimeResult<PageCaptureData>)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Unable to read active tab content.'))
        }
      })()
      return true
    }

    if (message.type === 'READWELL_OPEN_APP_URL') {
      void (async () => {
        try {
          if (message.clip) {
            const opened = await openClipInReadWellApp(message.clip)
            sendResponse({ ok: true, data: opened } satisfies RuntimeResult)
            return
          }
          const settings = await loadSettings()
          const rawUrl = (message as { url?: unknown }).url
          let candidateUrl: string
          if (rawUrl !== undefined && (typeof rawUrl !== 'string' || rawUrl.trim().length > 0)) {
            candidateUrl = typeof rawUrl === 'string' ? rawUrl : ''
          } else if (message.path === '/billing?plan=pro') {
            candidateUrl = getBillingUpgradeUrl(settings.appUrl)
          } else if (message.path === '/import' || !message.path) {
            candidateUrl = getImportAppUrl(settings.appUrl)
          } else if (typeof message.path === 'string') {
            candidateUrl = `${settings.appUrl}${message.path.startsWith('/') ? '' : '/'}${message.path}`
          } else {
            candidateUrl = getImportAppUrl(settings.appUrl)
          }

          const targetUrl = normalizeHttpUrl(candidateUrl, '')
          if (!targetUrl) {
            sendResponse({
              ok: false,
              status: 400,
              code: 'INVALID_URL_SCHEME',
              error: 'Invalid URL scheme',
            } satisfies RuntimeResult)
            return
          }

          if (chrome.tabs?.create) {
            await chrome.tabs.create({ url: targetUrl })
          }
          sendResponse({ ok: true, data: { url: targetUrl } } satisfies RuntimeResult)
        } catch (err) {
          sendResponse(toErrorResult(err, 'Unable to open ReadWell web app.'))
        }
      })()
      return true
    }

    return false
  })
}

function documentTitleFallback(pageUrl?: string): string {
  if (!pageUrl) return 'Web Reading'
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, '')
  } catch {
    return 'Web Reading'
  }
}
