import { describe, expect, it, vi } from 'vitest'
import { getImportDeepLink, saveArticle, simplifyPassage, stageClipForApp } from './apiClient.ts'
import { extractSupabaseWebSession } from '../content.ts'
import { createReadWellOverlay } from '../content/drawer.ts'
import type { ExtensionSettings, SavedClip } from './types.ts'

const settings: ExtensionSettings = {
  apiUrl: 'http://localhost:3000',
  appUrl: 'http://localhost:8081',
  guestId: 'ext_handoff_1',
  authToken: '',
  userLabel: '',
}

describe('Web clip staging & paywall-aware capture', () => {
  it('prefers richer live-browser DOM text when /api/extract-url returns a short paywall teaser', async () => {
    const fullLoggedInArticle = 'Deep reading requires deliberate attention and spaced reflection. '.repeat(20)
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          title: 'Subscriber Essay',
          author: 'Jane Author',
          text: 'Subscribe to continue reading this member-only essay today.',
          wordCount: 9,
          sourceUrl: 'https://newsletter.example.com/p/deep-reading',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const result = await saveArticle(
      settings,
      {
        mode: 'page',
        url: 'https://newsletter.example.com/p/deep-reading',
        title: 'Fallback',
        text: fullLoggedInArticle,
      },
      fetchMock as unknown as typeof fetch,
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.clip.text).toBe(fullLoggedInArticle.trim())
    expect(result.clip.source).toBe('page')
    expect(result.clip.title).toBe('Subscriber Essay')
    expect(result.clip.wordCount).toBeGreaterThan(100)
  })

  it('stageClipForApp posts clip to /api/clips and returns the capability ID', async () => {
    const clip: SavedClip = {
      id: 'clip_local_1',
      title: 'Attention Paper',
      author: 'Vaswani',
      url: 'https://arxiv.org/pdf/1706.03762',
      text: 'The dominant sequence transduction models are based on recurrent or convolutional neural networks.',
      textPreview: 'The dominant sequence...',
      wordCount: 13,
      savedAt: '2026-12-13T12:00:00.000Z',
      source: 'url',
      kind: 'pdf',
      totalPages: 15,
      pagesRead: 15,
      truncated: false,
    }

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('http://localhost:3000/api/clips')
      expect(init?.method).toBe('POST')
      const body = JSON.parse(String(init?.body))
      expect(body).toMatchObject({
        title: 'Attention Paper',
        kind: 'pdf',
        totalPages: 15,
        pagesRead: 15,
      })
      return new Response(JSON.stringify({ id: 'rwc_abc123def456ghi789jkl012' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    const handoffId = await stageClipForApp(settings, clip, fetchMock as unknown as typeof fetch)
    expect(handoffId).toBe('rwc_abc123def456ghi789jkl012')
    expect(getImportDeepLink(settings.appUrl, { clipId: handoffId! })).toBe(
      'http://localhost:8081/import?clipId=rwc_abc123def456ghi789jkl012',
    )
  })

  it('stageClipForApp fails gracefully to null when server is unreachable', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('offline')
    })
    const clip: SavedClip = {
      id: 'clip_1',
      title: 'Offline',
      url: 'https://example.com',
      text: 'A sufficiently long passage of reading content to satisfy validation.',
      textPreview: 'A sufficiently long...',
      wordCount: 10,
      savedAt: '2026-12-13T12:00:00.000Z',
      source: 'page',
    }
    expect(await stageClipForApp(settings, clip, fetchMock as unknown as typeof fetch)).toBeNull()
  })

  it('extractSupabaseWebSession reads Supabase access_token & display name cleanly', () => {
    const data = new Map<string, string>([
      ['unrelated_key', 'hello'],
      [
        'sb-xyzproj-auth-token',
        JSON.stringify({
          access_token: 'jwt_real_token_123',
          user: { email: 'ada@readwell.app', user_metadata: { full_name: 'Ada Lovelace' } },
        }),
      ],
    ])
    const keys = Array.from(data.keys())
    const fakeStorage = {
      length: keys.length,
      key: (i: number) => keys[i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
    }

    expect(extractSupabaseWebSession(fakeStorage)).toEqual({
      authToken: 'jwt_real_token_123',
      userLabel: 'Ada Lovelace',
    })
  })

  it('simplifyPassage calls /api/simplify, parses 402 upgrades, and getImportDeepLink supports autostart=1', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ text: 'Plain, simple explanation of the dense text.' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'UPGRADE_REQUIRED',
            feature: 'dailySimplifications',
            tier: 'free',
            limit: 2,
            used: 2,
            message: 'Daily simplify limit reached.',
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        ),
      )

    const res = await simplifyPassage(
      settings,
      {
        segmentText: 'Epistemological paradigms undergo periodic shifts across scientific disciplines.',
        targetLevel: 'beginner',
      },
      fetchMock as unknown as typeof fetch,
    )
    expect(res.text).toBe('Plain, simple explanation of the dense text.')

    await expect(
      simplifyPassage(
        settings,
        {
          segmentText: 'Epistemological paradigms undergo periodic shifts across scientific disciplines.',
        },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ status: 402, code: 'UPGRADE_REQUIRED' })

    expect(
      getImportDeepLink(settings.appUrl, { clipId: 'rwc_abc123def456ghi789jkl012', autostart: true }),
    ).toBe('http://localhost:8081/import?clipId=rwc_abc123def456ghi789jkl012&autostart=1')
  })

  it('gives an actionable error for local file:// PDFs when file URL access is disabled', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(
      saveArticle(
        settings,
        { mode: 'page', url: 'file:///C:/Users/reader/book.pdf' },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'FILE_URL_ACCESS_REQUIRED' })
  })

  it('overlay renders Simplify button in tooltip and showSimplified drawer view', () => {
    const onSimplify = vi.fn()
    const overlay = createReadWellOverlay({
      onQuizTooltipClick: vi.fn(),
      onSimplifyTooltipClick: onSimplify,
      onSaveTooltipClick: vi.fn(),
      onEvaluateReflection: vi.fn(),
    })

    const simplifyBtn = overlay.shadowRoot.querySelector('button[data-action="simplify"]') as HTMLButtonElement
    expect(simplifyBtn).not.toBeNull()
    simplifyBtn.click()
    expect(onSimplify).toHaveBeenCalledTimes(1)

    overlay.showSimplified({
      bookTitle: 'Dense Paper',
      originalText: 'Original dense academic text.',
      simplifiedText: 'Clear plain summary paragraph.',
      targetLevel: 'beginner',
      appUrl: settings.appUrl,
    })
    expect(overlay.isDrawerOpen()).toBe(true)
    expect(overlay.shadowRoot.textContent).toContain('Clear plain summary paragraph.')
    expect(overlay.shadowRoot.textContent).toContain('Simplified · beginner')
    overlay.destroy()
  })
})
