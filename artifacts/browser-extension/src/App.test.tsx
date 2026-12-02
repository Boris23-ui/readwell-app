import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { clearMemoryStorageForTests } from './lib/storage.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('Popup App', () => {
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    localStorage.clear()
    clearMemoryStorageForTests()
    delete (globalThis as { chrome?: unknown }).chrome
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
    delete (globalThis as { chrome?: unknown }).chrome
    vi.restoreAllMocks()
  })

  async function mountApp() {
    root = createRoot(container)
    await act(async () => {
      root?.render(<App />)
    })
  }

  function byTestId<T extends HTMLElement = HTMLElement>(id: string): T {
    const el = container.querySelector(`[data-testid="${id}"]`)
    if (!el) throw new Error(`Missing element with data-testid="${id}"`)
    return el as T
  }

  it('renders cleanly in non-extension mode (localStorage fallback), displays Free quotas and Upgrade CTA', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          userId: 'guest:ext_demo',
          tier: 'free',
          status: 'inactive',
          billingCycle: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          limits: { dailyQuizzes: 5, extensionMonthlySaves: 5 },
          usage: { date: '2026-11-28', quizzesGenerated: 2, extensionSavesMonth: 1 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    await mountApp()

    await vi.waitFor(() => {
      expect(byTestId('quiz-quota').textContent).toBe('2 / 5')
    })

    expect(byTestId('tier-badge').textContent).toBe('Free')
    expect(byTestId('saves-quota').textContent).toBe('1 / 5')
    const upgradeLink = byTestId<HTMLAnchorElement>('upgrade-cta')
    expect(upgradeLink.href).toBe('http://localhost:8081/billing?plan=pro')
  })

  it('displays Pro tier with Unlimited quotas when entitlements return pro', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          userId: 'usr_pro',
          tier: 'pro',
          status: 'active',
          billingCycle: 'monthly',
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          limits: { dailyQuizzes: null, extensionMonthlySaves: null },
          usage: { date: '2026-11-28', quizzesGenerated: 8, extensionSavesMonth: 14 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    await mountApp()

    await vi.waitFor(() => {
      expect(byTestId('tier-badge').textContent).toBe('Pro')
    })

    expect(byTestId('quiz-quota').textContent).toBe('8 / Unlimited')
    expect(byTestId('saves-quota').textContent).toBe('14 / Unlimited')
    expect(container.querySelector('[data-testid="upgrade-cta"]')).toBeNull()
  })

  it('does NOT fire unrequested direct fetch on mount when E2E chrome.runtime.sendMessage returns { ok: true } stub or { error }', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    ;(globalThis as { chrome?: unknown }).chrome = {
      storage: {
        local: {
          get: (_k: unknown, cb?: (val: Record<string, unknown>) => void) => {
            const val = { readwell_guest_id: 'ext_e2e_stub' }
            cb?.(val)
            return Promise.resolve(val)
          },
          set: (_v: unknown, cb?: () => void) => {
            cb?.()
            return Promise.resolve()
          },
        },
      },
      runtime: {
        id: 'readwell-e2e-ext',
        lastError: null,
        sendMessage: (_m: unknown, cb?: (res: unknown) => void) => {
          cb?.({ ok: true })
          return Promise.resolve({ ok: true })
        },
      },
      tabs: {
        query: (_q: unknown, cb?: (tabs: unknown[]) => void) => {
          const tabs = [{ id: 1, url: 'https://example.com', title: 'Example' }]
          cb?.(tabs)
          return Promise.resolve(tabs)
        },
      },
    }

    await mountApp()

    await vi.waitFor(() => {
      expect(container.textContent).toContain('Example')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(byTestId('tier-badge').textContent).toBe('Free')

    await act(async () => {
      root?.unmount()
      root = null
    })

    ;(globalThis as { chrome?: { runtime: { sendMessage: unknown } } }).chrome!.runtime.sendMessage =
      (_m: unknown, cb?: (res: unknown) => void) => {
        cb?.({ error: 'API unavailable' })
        return Promise.resolve({ error: 'API unavailable' })
      }

    await mountApp()
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Example')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('persists settings (apiUrl, appUrl, authToken) and updates Upgrade CTA URL', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          userId: 'usr_1',
          tier: 'free',
          status: 'inactive',
          billingCycle: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          limits: { dailyQuizzes: 5, extensionMonthlySaves: 5 },
          usage: { date: '2026-11-28', quizzesGenerated: 0, extensionSavesMonth: 0 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    await mountApp()

    await act(async () => {
      byTestId('toggle-settings-btn').click()
    })

    await act(async () => {
      setInputValue(byTestId<HTMLInputElement>('api-url-input'), 'https://api.readwell.test')
      setInputValue(byTestId<HTMLInputElement>('app-url-input'), 'https://app.readwell.test')
      setInputValue(byTestId<HTMLInputElement>('auth-token-input'), 'tok_user_123')
      setInputValue(byTestId<HTMLInputElement>('user-label-input'), 'ada@readwell.test')
    })

    await act(async () => {
      const form = byTestId('save-settings-btn').closest('form')
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    await vi.waitFor(() => {
      expect(byTestId('status-notice').textContent).toContain('Connection settings saved.')
    })

    expect(JSON.parse(localStorage.getItem('readwell_api_url') || '""')).toBe(
      'https://api.readwell.test',
    )
    expect(JSON.parse(localStorage.getItem('readwell_app_url') || '""')).toBe(
      'https://app.readwell.test',
    )
    expect(JSON.parse(localStorage.getItem('readwell_auth_token') || '""')).toBe('tok_user_123')
    expect(byTestId<HTMLAnchorElement>('upgrade-cta').href).toBe(
      'https://app.readwell.test/billing?plan=pro',
    )
  })

  it('saves article to Recent Saved Clips, deletes clip, and renders 402 UPGRADE_REQUIRED banner', async () => {
    let extractCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/billing/entitlements')) {
        return new Response(
          JSON.stringify({
            userId: 'guest:ext_1',
            tier: 'free',
            status: 'inactive',
            billingCycle: null,
            currentPeriodEnd: null,
            cancelAtPeriodEnd: false,
            limits: { dailyQuizzes: 5, extensionMonthlySaves: 5 },
            usage: { date: '2026-11-28', quizzesGenerated: 0, extensionSavesMonth: 1 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/extract-url')) {
        extractCalls += 1
        if (extractCalls === 1) {
          return new Response(
            JSON.stringify({
              title: 'Reading Deeply',
              author: 'ReadWell Author',
              text: 'Deep reading builds focus and memory over time across quiet sessions.',
              wordCount: 12,
              sourceUrl: 'https://example.com/reading-deeply',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            code: 'UPGRADE_REQUIRED',
            feature: 'extensionMonthlySaves',
            tier: 'free',
            limit: 5,
            used: 5,
            message: 'Monthly extension save limit reached.',
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await mountApp()

    const urlInput = container.querySelector(
      'input[placeholder="https://example.com/article"]',
    ) as HTMLInputElement
    await act(async () => {
      setInputValue(urlInput, 'https://example.com/reading-deeply')
    })

    await act(async () => {
      byTestId('save-tab-btn').click()
    })

    await vi.waitFor(() => {
      expect(byTestId('saved-clips-list').textContent).toContain('Reading Deeply')
    })

    // Second save triggers 402 UPGRADE_REQUIRED banner
    await act(async () => {
      byTestId('save-tab-btn').click()
    })

    await vi.waitFor(() => {
      expect(byTestId('upgrade-banner').textContent).toContain(
        'Monthly Extension Save Limit Reached',
      )
    })

    // Delete clip
    await act(async () => {
      const delBtn = container.querySelector(
        'button[aria-label="Remove Reading Deeply"]',
      ) as HTMLButtonElement
      delBtn.click()
    })

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="saved-clips-list"]')).toBeNull()
    })
  })

  it('displays accurate 402 heading for dailyExtracts and unknown quota features', async () => {
    let featureToReturn = 'dailyExtracts'
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/billing/entitlements')) {
        return new Response(
          JSON.stringify({
            userId: 'guest:ext_1',
            tier: 'free',
            status: 'inactive',
            billingCycle: null,
            currentPeriodEnd: null,
            cancelAtPeriodEnd: false,
            limits: { dailyQuizzes: 5, extensionMonthlySaves: 5 },
            usage: { date: '2026-11-28', quizzesGenerated: 0, extensionSavesMonth: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/extract-url')) {
        return new Response(
          JSON.stringify({
            code: 'UPGRADE_REQUIRED',
            feature: featureToReturn,
            tier: 'free',
            limit: 3,
            used: 3,
            message: 'Daily limit reached.',
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await mountApp()

    const urlInput = container.querySelector(
      'input[placeholder="https://example.com/article"]',
    ) as HTMLInputElement
    await act(async () => {
      setInputValue(urlInput, 'https://example.com/extract-limit')
    })

    await act(async () => {
      byTestId('save-tab-btn').click()
    })

    await vi.waitFor(() => {
      expect(byTestId('upgrade-banner').textContent).toContain('Daily Free Extract Limit Reached')
    })
    expect(byTestId('upgrade-banner').textContent).not.toContain('Daily Free Quiz Limit Reached')

    featureToReturn = 'dailySimplifications'
    await act(async () => {
      byTestId('save-tab-btn').click()
    })

    await vi.waitFor(() => {
      expect(byTestId('upgrade-banner').textContent).toContain('Free Plan Limit Reached')
    })
  })

  it('calls preventDefault() on extension app links to prevent duplicate tabs, while preserving standalone <a target="_blank">', async () => {
    const sendMessageMock = vi.fn((_m: unknown, cb?: (res: unknown) => void) => {
      cb?.({ ok: true })
      return Promise.resolve({ ok: true })
    })

    ;(globalThis as { chrome?: unknown }).chrome = {
      storage: {
        local: {
          get: (_k: unknown, cb?: (val: Record<string, unknown>) => void) => {
            const val = {
              readwell_guest_id: 'ext_link_test',
              readwell_saved_clips: [
                {
                  id: 'clip_1',
                  title: 'Saved Clip',
                  url: 'https://example.com/clip',
                  text: 'Long enough clip body text here.',
                  textPreview: 'Long enough clip body text here.',
                  wordCount: 6,
                  savedAt: '2026-11-29T00:00:00.000Z',
                  source: 'url',
                },
              ],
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
      runtime: {
        id: 'readwell-ext-links',
        lastError: null,
        sendMessage: sendMessageMock,
      },
      tabs: {
        query: (_q: unknown, cb?: (tabs: unknown[]) => void) => {
          const tabs = [{ id: 1, url: 'https://example.com', title: 'Example' }]
          cb?.(tabs)
          return Promise.resolve(tabs)
        },
      },
    }

    await mountApp()

    await vi.waitFor(() => {
      expect(byTestId('upgrade-cta')).toBeDefined()
      expect(byTestId('saved-clips-list')).toBeDefined()
    })

    const anchors = Array.from(container.querySelectorAll('a[target="_blank"]')) as HTMLAnchorElement[]
    expect(anchors.length).toBeGreaterThanOrEqual(4)

    for (const anchor of anchors) {
      const evt = new MouseEvent('click', { bubbles: true, cancelable: true })
      anchor.dispatchEvent(evt)
      expect(evt.defaultPrevented).toBe(true)
    }

    const openUrlCalls = sendMessageMock.mock.calls.filter(
      (call) => (call[0] as { type?: string })?.type === 'READWELL_OPEN_APP_URL',
    )
    expect(openUrlCalls).toHaveLength(anchors.length)

    // Unmount and verify standalone mode (chrome undefined) does NOT call preventDefault
    await act(async () => {
      root?.unmount()
      root = null
    })
    delete (globalThis as { chrome?: unknown }).chrome
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ tier: 'free', limits: { dailyQuizzes: 5, extensionMonthlySaves: 5 }, usage: { date: '2026-11-29', quizzesGenerated: 0, extensionSavesMonth: 0 } }), { status: 200 })),
    )

    await mountApp()
    await vi.waitFor(() => {
      expect(byTestId('upgrade-cta')).toBeDefined()
    })

    const standaloneUpgrade = byTestId<HTMLAnchorElement>('upgrade-cta')
    const standaloneEvt = new MouseEvent('click', { bubbles: true, cancelable: true })
    standaloneUpgrade.dispatchEvent(standaloneEvt)
    expect(standaloneEvt.defaultPrevented).toBe(false)
  })
})
