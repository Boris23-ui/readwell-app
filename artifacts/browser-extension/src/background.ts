import {
  ApiRequestError,
  evaluateReflection,
  fetchEntitlements,
  generateQuiz,
  getBillingUpgradeUrl,
  getImportAppUrl,
  saveArticle,
} from './lib/apiClient.ts'
import {
  loadSettings,
  normalizeHttpUrl,
  prependSavedClip,
  saveCachedEntitlements,
} from './lib/storage.ts'
import type {
  PageCaptureData,
  RuntimeMessage,
  RuntimeResult,
} from './lib/types.ts'

const MENU_QUIZ_SELECTION = 'readwell-quiz-selection'
const MENU_SAVE_SELECTION = 'readwell-save-selection'
const MENU_SAVE_PAGE = 'readwell-save-page'

function registerContextMenus(): void {
  if (!chrome.contextMenus) return
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_QUIZ_SELECTION,
      title: 'ReadWell: Quiz Selected Text',
      contexts: ['selection'],
    })
    chrome.contextMenus.create({
      id: MENU_SAVE_SELECTION,
      title: 'ReadWell: Save Selected Clip',
      contexts: ['selection'],
    })
    chrome.contextMenus.create({
      id: MENU_SAVE_PAGE,
      title: 'ReadWell: Save Article to ReadWell',
      contexts: ['page', 'selection'],
    })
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

  const fallback: PageCaptureData = {
    url: targetTab?.url || '',
    title: targetTab?.title || 'Current Page',
    language: 'en',
    selectedText: '',
    articleText: '',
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

async function handleSaveWithFeedback(
  input: {
    mode: 'url' | 'selection' | 'page'
    url?: string
    title?: string
    author?: string
    text?: string
  },
  tabId?: number,
): Promise<RuntimeResult> {
  const settings = await loadSettings()
  try {
    const result = await saveArticle(settings, input)
    await prependSavedClip(result.clip)

    // Best-effort refresh of cached entitlements without blocking response
    fetchEntitlements(settings)
      .then((snapshot) => saveCachedEntitlements(snapshot))
      .catch(() => {})

    if (typeof tabId === 'number') {
      await sendMessageToTab(tabId, {
        type: 'READWELL_SHOW_TOAST',
        payload: {
          message: `Saved "${result.clip.title}" to ReadWell.`,
          variant: 'success',
          appUrl: settings.appUrl,
        },
      })
    }

    return { ok: true, data: result }
  } catch (err) {
    const errorRes = toErrorResult(err, 'Could not save article to ReadWell.')
    if (typeof tabId === 'number') {
      await sendMessageToTab(tabId, {
        type: 'READWELL_SHOW_TOAST',
        payload: {
          message: errorRes.error || 'Could not save article to ReadWell.',
          variant: 'error',
          upgrade: errorRes.upgrade,
          appUrl: settings.appUrl,
        },
      })
    }
    return errorRes
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onInstalled.addListener(() => {
    registerContextMenus()
  })

  if (chrome.contextMenus) {
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      const tabId = tab?.id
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

      if (info.menuItemId === MENU_SAVE_PAGE) {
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
