import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeResult } from './lib/types.ts'

type MessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: RuntimeResult) => void,
) => boolean | void

describe('background runtime message handlers', () => {
  let listener: MessageListener | undefined
  let tabsCreateMock: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.resetModules()
    tabsCreateMock = vi.fn(async (opts: { url?: string }) => ({ id: 99, url: opts.url }))
    listener = undefined

    ;(globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: 'readwell-bg-test',
        getManifest: () => ({ content_scripts: [{ js: ['assets/content.js'] }] }),
        onInstalled: { addListener: vi.fn() },
        onMessage: {
          addListener: vi.fn((fn: MessageListener) => {
            listener = fn
          }),
        },
      },
      contextMenus: {
        removeAll: vi.fn(),
        create: vi.fn(),
        onClicked: { addListener: vi.fn() },
      },
      storage: {
        local: {
          get: (_keys: unknown, cb?: (items: Record<string, unknown>) => void) => {
            const val = {
              readwell_api_url: 'http://localhost:3000',
              readwell_app_url: 'http://localhost:8081',
              readwell_guest_id: 'ext_bg_test',
            }
            cb?.(val)
            return Promise.resolve(val)
          },
          set: (_val: unknown, cb?: () => void) => {
            cb?.()
            return Promise.resolve()
          },
        },
      },
      tabs: {
        create: tabsCreateMock,
      },
    }

    await import('./background.ts')
  })

  afterEach(() => {
    delete (globalThis as { chrome?: unknown }).chrome
    vi.restoreAllMocks()
  })

  async function dispatchRuntimeMessage(message: unknown): Promise<RuntimeResult> {
    if (!listener) throw new Error('Background onMessage listener was not registered')
    return new Promise((resolve) => {
      const keepOpen = listener!(message, {} as chrome.runtime.MessageSender, (res) => {
        resolve(res ?? { ok: false, error: 'empty response' })
      })
      if (keepOpen === false) {
        resolve({ ok: false, error: 'ignored' })
      }
    })
  }

  it.each([
    'javascript:alert(1)',
    '  JAVASCRIPT:alert(document.cookie) ',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
  ])('rejects unsafe READWELL_OPEN_APP_URL scheme %s without calling chrome.tabs.create', async (unsafeUrl) => {
    const res = await dispatchRuntimeMessage({
      type: 'READWELL_OPEN_APP_URL',
      url: unsafeUrl,
    })

    expect(res.ok).toBe(false)
    expect(res.code).toBe('INVALID_URL_SCHEME')
    expect(res.error).toContain('Invalid URL scheme')
    expect(tabsCreateMock).not.toHaveBeenCalled()
  })

  it('rejects non-string READWELL_OPEN_APP_URL url values without calling chrome.tabs.create', async () => {
    const res = await dispatchRuntimeMessage({
      type: 'READWELL_OPEN_APP_URL',
      url: 12345,
    })

    expect(res.ok).toBe(false)
    expect(res.code).toBe('INVALID_URL_SCHEME')
    expect(tabsCreateMock).not.toHaveBeenCalled()
  })

  it('opens valid https:// URLs and /billing?plan=pro path via chrome.tabs.create', async () => {
    const directRes = await dispatchRuntimeMessage({
      type: 'READWELL_OPEN_APP_URL',
      url: 'https://app.readwell.test/billing?plan=pro',
    })
    expect(directRes.ok).toBe(true)
    expect(tabsCreateMock).toHaveBeenCalledWith({
      url: 'https://app.readwell.test/billing?plan=pro',
    })

    const pathRes = await dispatchRuntimeMessage({
      type: 'READWELL_OPEN_APP_URL',
      path: '/billing?plan=pro',
    })
    expect(pathRes.ok).toBe(true)
    expect(tabsCreateMock).toHaveBeenCalledWith({
      url: 'http://localhost:8081/billing?plan=pro',
    })
  })
})
