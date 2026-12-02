import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.fn();

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
    },
  },
  isSupabaseConfigured: () => false,
}));

import {
  ApiRequestError,
  deletePdfPages,
  extractUrlArticle,
  fetchEntitlements,
  generateQuiz,
  getApiGuestId,
  getBaseUrl,
  isUpgradeRequiredError,
  setApiGuestId,
  setUpgradeRequiredHandler,
  simplifyText,
} from './api';

describe('utils/api', () => {
  const originalFetch = globalThis.fetch;
  const originalEnvApi = process.env.EXPO_PUBLIC_API_URL;
  const originalEnvDomain = process.env.EXPO_PUBLIC_DOMAIN;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ data: { session: null } });
    setApiGuestId('guest_user');
    setUpgradeRequiredHandler(null);
    delete process.env.EXPO_PUBLIC_API_URL;
    delete process.env.EXPO_PUBLIC_DOMAIN;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalEnvApi !== undefined) process.env.EXPO_PUBLIC_API_URL = originalEnvApi;
    else delete process.env.EXPO_PUBLIC_API_URL;
    if (originalEnvDomain !== undefined) process.env.EXPO_PUBLIC_DOMAIN = originalEnvDomain;
    else delete process.env.EXPO_PUBLIC_DOMAIN;
  });

  it('prefers EXPO_PUBLIC_API_URL and strips trailing slashes in getBaseUrl', () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://localhost:3000///';
    expect(getBaseUrl()).toBe('http://localhost:3000');
  });

  it('attaches X-ReadWell-Guest-Id when unauthenticated and Authorization Bearer when signed in', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ questions: [] }),
    });
    globalThis.fetch = fetchMock as any;

    setApiGuestId('reader_123');
    expect(getApiGuestId()).toBe('reader_123');
    await generateQuiz('A passage long enough to quiz.', 'intermediate');
    expect(fetchMock.mock.calls[0][1].headers['X-ReadWell-Guest-Id']).toBe('reader_123');
    expect(fetchMock.mock.calls[0][1].headers['Authorization']).toBeUndefined();

    mockGetSession.mockResolvedValue({ data: { session: { access_token: 'jwt_abc' } } });
    await deletePdfPages('pdf_book_1');
    expect(fetchMock.mock.calls[1][1].headers['Authorization']).toBe('Bearer jwt_abc');
    expect(fetchMock.mock.calls[1][1].method).toBe('DELETE');
  });

  it('sends identity headers on extractUrlArticle, simplifyText, and fetchEntitlements', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    });
    globalThis.fetch = fetchMock as any;

    setApiGuestId('guest_99');
    await extractUrlArticle('https://example.com/article');
    await simplifyText('Complex text', 'beginner');
    await fetchEntitlements();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls) {
      expect(call[1].headers['X-ReadWell-Guest-Id']).toBe('guest_99');
    }
  });

  it('parses 402 UPGRADE_REQUIRED into ApiRequestError and notifies global upgrade handler', async () => {
    const handler = vi.fn();
    setUpgradeRequiredHandler(handler);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({
        code: 'UPGRADE_REQUIRED',
        feature: 'dailyQuizzes',
        tier: 'free',
        limit: 5,
        used: 5,
        message: 'Daily free limit reached.',
      }),
    }) as any;

    await expect(generateQuiz('Some text', 'intermediate')).rejects.toMatchObject({
      status: 402,
      code: 'UPGRADE_REQUIRED',
      feature: 'dailyQuizzes',
      limit: 5,
      used: 5,
    });

    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 402,
        code: 'UPGRADE_REQUIRED',
        feature: 'dailyQuizzes',
        limit: 5,
        used: 5,
      }),
    );
    expect(isUpgradeRequiredError(new ApiRequestError('limit', { status: 402, code: 'UPGRADE_REQUIRED' }))).toBe(true);
  });
});
