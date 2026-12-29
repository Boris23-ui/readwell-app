import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ClickListener = (info: Record<string, unknown>, tab?: { id?: number; url?: string; title?: string }) => void
type CommandListener = (command: string) => void

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('background: link menu, keyboard commands and badge fallback', () => {
  let onClicked: ClickListener
  let onCommand: CommandListener
  let onInstalled: (() => void) | undefined
  let setBadgeText: ReturnType<typeof vi.fn>
  let sendMessage: ReturnType<typeof vi.fn>
  let fetchMock: ReturnType<typeof vi.fn>
  const created: Array<{ id: string }> = []

  beforeEach(async () => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true })
    created.length = 0
    setBadgeText = vi.fn()
    // Simulates a tab with no content script (e.g. Chrome's PDF viewer).
    sendMessage = vi.fn(async () => {
      throw new Error('Could not establish connection. Receiving end does not exist.')
    })
    fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith('/api/extract-url')) {
        return new Response(
          JSON.stringify({
            title: 'Linked Paper',
            text: 'A paper about spaced repetition and long-term reading comprehension outcomes.',
            wordCount: 11,
            sourceUrl: 'https://example.com/paper.pdf',
            kind: 'pdf',
            totalPages: 3,
            pagesRead: 3,
            truncated: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    ;(globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: 'bg-cmd-test',
        getManifest: () => ({ content_scripts: [{ js: ['assets/content.js'] }] }),
        onInstalled: { addListener: vi.fn((fn: () => void) => (onInstalled = fn)) },
        onMessage: { addListener: vi.fn() },
      },
      commands: {
        onCommand: { addListener: vi.fn((fn: CommandListener) => (onCommand = fn)) },
      },
      contextMenus: {
        removeAll: vi.fn((cb?: () => void) => cb?.()),
        create: vi.fn((opts: { id: string }) => created.push(opts)),
        onClicked: { addListener: vi.fn((fn: ClickListener) => (onClicked = fn)) },
      },
      action: { setBadgeText, setBadgeBackgroundColor: vi.fn() },
      scripting: { executeScript: vi.fn(async () => { throw new Error('Cannot access chrome:// pages') }) },
      storage: {
        local: {
          get: (_k: unknown, cb?: (items: Record<string, unknown>) => void) => {
            const val = {
              readwell_api_url: 'http://localhost:3000',
              readwell_app_url: 'http://localhost:8081',
              readwell_guest_id: 'ext_bg_cmd',
            }
            cb?.(val)
            return Promise.resolve(val)
          },
          set: (_v: unknown, cb?: () => void) => {
            cb?.()
            return Promise.resolve()
          },
        },
      },
      tabs: {
        sendMessage,
        get: vi.fn(async (id: number) => ({ id, url: 'https://example.com/paper.pdf', title: 'paper.pdf' })),
        query: vi.fn(async () => [{ id: 7, url: 'https://example.com/paper.pdf', title: 'paper.pdf' }]),
        create: vi.fn(),
      },
    }
    await import('./background.ts')
    onInstalled?.()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (globalThis as { chrome?: unknown }).chrome
  })

  it('registers a link-context menu entry', () => {
    expect(created.some((c) => c.id === 'readwell-save-link')).toBe(true)
  })

  it('saves a right-clicked PDF link via /api/extract-url and flashes a success badge when no toast can be shown', async () => {
    onClicked({ menuItemId: 'readwell-save-link', linkUrl: 'https://example.com/paper.pdf' }, { id: 7, url: 'https://example.com/list' })
    await flush()

    const extractCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/extract-url'))!
    expect(JSON.parse((extractCall[1] as RequestInit).body as string)).toMatchObject({
      url: 'https://example.com/paper.pdf',
      source: 'extension',
    })
    expect(setBadgeText).toHaveBeenCalledWith({ text: '\u2713', tabId: 7 })
  })

  it('save-page shortcut saves the active tab and shows an error badge on failure', async () => {
    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify({ error: 'Upstream returned HTTP 500.', code: 'UPSTREAM_HTTP_ERROR' }), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    onCommand('save-page')
    await flush()
    expect(setBadgeText).toHaveBeenCalledWith({ text: '!', tabId: 7 })
  })

  it('ignores unknown commands', async () => {
    onCommand('something-else')
    await flush()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
