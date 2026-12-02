import { describe, expect, it, vi } from 'vitest'
import {
  ApiRequestError,
  buildIdentityHeaders,
  evaluateReflection,
  fetchEntitlements,
  generateQuiz,
  getBillingUpgradeUrl,
  saveArticle,
} from './apiClient.ts'
import type { ExtensionSettings } from './types.ts'

const baseSettings: ExtensionSettings = {
  apiUrl: 'http://localhost:3000',
  appUrl: 'http://localhost:8081',
  guestId: 'ext_test123456',
  authToken: '',
  userLabel: '',
}

const VALID_TEXT =
  'Deep reading builds lasting mental models by connecting unfamiliar ideas to prior knowledge across thoughtful pauses.'

describe('apiClient', () => {
  it('buildIdentityHeaders includes guest ID and omits Authorization when token is empty', () => {
    const guestHeaders = buildIdentityHeaders(baseSettings)
    expect(guestHeaders['X-ReadWell-Guest-Id']).toBe('ext_test123456')
    expect(guestHeaders['Authorization']).toBeUndefined()

    const authedHeaders = buildIdentityHeaders({
      ...baseSettings,
      authToken: '  tok_abc123  ',
    })
    expect(authedHeaders['Authorization']).toBe('Bearer tok_abc123')
    expect(authedHeaders['X-ReadWell-Guest-Id']).toBe('ext_test123456')
  })

  it('generateQuiz rejects <50 trimmed chars locally without calling fetch', async () => {
    const fetchMock = vi.fn()
    await expect(
      generateQuiz(baseSettings, { segmentText: '   Too short passage   ' }, fetchMock),
    ).rejects.toMatchObject({
      name: 'ApiRequestError',
      status: 400,
      code: 'TEXT_TOO_SHORT',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('generateQuiz sends { segmentText, bookTitle, author, language } (never passage) and truncates >12000 chars', async () => {
    const longText = 'A'.repeat(13500)
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({ complexityIndex: 6, questions: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    await generateQuiz(
      { ...baseSettings, authToken: 'my-jwt' },
      {
        segmentText: longText,
        bookTitle: 'Essays on Craft',
        author: 'Ada Reader',
        language: 'en',
      },
      fetchMock as unknown as typeof fetch,
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://localhost:3000/api/quiz/generate')
    expect(init.method).toBe('POST')

    const headers = init.headers as Record<string, string>
    expect(headers['Authorization']).toBe('Bearer my-jwt')
    expect(headers['X-ReadWell-Guest-Id']).toBe('ext_test123456')

    const body = JSON.parse(String(init.body))
    expect(body.passage).toBeUndefined()
    expect(body.segmentText).toHaveLength(12000)
    expect(body.bookTitle).toBe('Essays on Craft')
    expect(body.author).toBe('Ada Reader')
    expect(body.language).toBe('en')
  })

  it('generateQuiz parses 402 UPGRADE_REQUIRED payload into ApiRequestError', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          code: 'UPGRADE_REQUIRED',
          feature: 'dailyQuizzes',
          tier: 'free',
          limit: 5,
          used: 5,
          message: 'Daily free limit reached. Upgrade to ReadWell Pro for unlimited access.',
        }),
        { status: 402, headers: { 'Content-Type': 'application/json' } },
      )
    })

    let caught: unknown
    try {
      await generateQuiz(
        baseSettings,
        { segmentText: VALID_TEXT },
        fetchMock as unknown as typeof fetch,
      )
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(ApiRequestError)
    const apiErr = caught as ApiRequestError
    expect(apiErr.status).toBe(402)
    expect(apiErr.code).toBe('UPGRADE_REQUIRED')
    expect(apiErr.upgrade).toEqual({
      code: 'UPGRADE_REQUIRED',
      feature: 'dailyQuizzes',
      tier: 'free',
      limit: 5,
      used: 5,
      message: 'Daily free limit reached. Upgrade to ReadWell Pro for unlimited access.',
    })
  })

  it('evaluateReflection posts { answer, questionPrompt, segmentText } and returns score & feedback', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({ score: 3, feedback: 'Clear synthesis of the passage.' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const res = await evaluateReflection(
      baseSettings,
      {
        answer: 'Connecting new ideas to prior mental models helps retention.',
        questionPrompt: 'Why do pauses help?',
        segmentText: VALID_TEXT,
      },
      fetchMock as unknown as typeof fetch,
    )

    expect(res).toEqual({ score: 3, feedback: 'Clear synthesis of the passage.' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://localhost:3000/api/quiz/reflection')
    expect(JSON.parse(String(init.body))).toMatchObject({
      answer: 'Connecting new ideas to prior mental models helps retention.',
      questionPrompt: 'Why do pauses help?',
    })
  })

  it('saveArticle uses /api/extract-url for public HTTP(S) URLs and never double-counts extension-save', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          title: 'The Art of Slow Reading',
          author: 'J. Doe',
          text: VALID_TEXT,
          wordCount: 17,
          sourceUrl: 'https://example.com/slow-reading',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const result = await saveArticle(
      baseSettings,
      {
        mode: 'page',
        url: 'https://example.com/slow-reading',
        title: 'Fallback Title',
        text: VALID_TEXT,
      },
      fetchMock as unknown as typeof fetch,
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://localhost:3000/api/extract-url')
    expect((init.headers as Record<string, string>)['X-ReadWell-Source']).toBe('extension')
    expect(JSON.parse(String(init.body))).toEqual({
      url: 'https://example.com/slow-reading',
      source: 'extension',
    })
    expect(result.quotaPath).toBe('extract-url')
    expect(result.clip.title).toBe('The Art of Slow Reading')
  })

  it('saveArticle NEVER falls back to extension-save after a 402 UPGRADE_REQUIRED from extract-url', async () => {
    const fetchMock = vi.fn(async () => {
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
    })

    await expect(
      saveArticle(
        baseSettings,
        {
          mode: 'page',
          url: 'https://example.com/paywall',
          text: VALID_TEXT,
        },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({
      status: 402,
      code: 'UPGRADE_REQUIRED',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('saveArticle falls back to /api/billing/usage/extension-save once on non-402 extract-url failure with captured text', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'UPSTREAM_HTTP_ERROR' }), { status: 422 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ allowed: true, used: 1, limit: 5 }), { status: 200 }),
      )

    const result = await saveArticle(
      baseSettings,
      {
        mode: 'page',
        url: 'https://example.com/members-only',
        title: 'Members Essay',
        text: VALID_TEXT,
      },
      fetchMock as unknown as typeof fetch,
    )

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:3000/api/extract-url')
    expect(fetchMock.mock.calls[1]?.[0]).toBe('http://localhost:3000/api/billing/usage/extension-save')
    expect(result.quotaPath).toBe('extension-save')
    expect(result.clip.source).toBe('page')
  })

  it('saveArticle uses /api/billing/usage/extension-save directly for selection clips or localhost pages', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({ allowed: true, used: 2, limit: 5 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const result = await saveArticle(
      baseSettings,
      {
        mode: 'selection',
        url: 'https://example.com/article',
        title: 'Article Clip',
        text: VALID_TEXT,
      },
      fetchMock as unknown as typeof fetch,
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'http://localhost:3000/api/billing/usage/extension-save',
    )
    expect(result.quotaPath).toBe('extension-save')
    expect(result.clip.source).toBe('selection')
  })

  it('fetchEntitlements parses free & pro snapshot and getBillingUpgradeUrl builds /billing?plan=pro', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          userId: 'usr_1',
          tier: 'pro',
          status: 'active',
          billingCycle: 'monthly',
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          limits: { dailyQuizzes: null, extensionMonthlySaves: null },
          usage: { date: '2026-11-28', quizzesGenerated: 9, extensionSavesMonth: 12 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const snap = await fetchEntitlements(baseSettings, fetchMock as unknown as typeof fetch)
    expect(snap.tier).toBe('pro')
    expect(snap.limits.dailyQuizzes).toBeNull()
    expect(snap.usage.extensionSavesMonth).toBe(12)
    expect(getBillingUpgradeUrl('http://localhost:8081/')).toBe(
      'http://localhost:8081/billing?plan=pro',
    )
  })
})
