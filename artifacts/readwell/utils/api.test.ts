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
  chatWithCoach,
  deletePdfPages,
  evaluateReflection,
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
import { resetLocalAiConfigForTest, saveLocalAiConfig } from './localAi';

describe('utils/api', () => {
  const originalFetch = globalThis.fetch;
  const originalEnvApi = process.env.EXPO_PUBLIC_API_URL;
  const originalEnvDomain = process.env.EXPO_PUBLIC_DOMAIN;
  const g = globalThis as Record<string, any>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ data: { session: null } });
    setApiGuestId('guest_user');
    setUpgradeRequiredHandler(null);
    resetLocalAiConfigForTest();
    delete g.LanguageModel;
    delete process.env.EXPO_PUBLIC_API_URL;
    delete process.env.EXPO_PUBLIC_DOMAIN;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetLocalAiConfigForTest();
    delete g.LanguageModel;
    if (originalEnvApi !== undefined) process.env.EXPO_PUBLIC_API_URL = originalEnvApi;
    else delete process.env.EXPO_PUBLIC_API_URL;
    if (originalEnvDomain !== undefined) process.env.EXPO_PUBLIC_DOMAIN = originalEnvDomain;
    else delete process.env.EXPO_PUBLIC_DOMAIN;
  });

  it('prefers EXPO_PUBLIC_API_URL and strips trailing slashes in getBaseUrl', () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://localhost:3000///';
    expect(getBaseUrl()).toBe('http://localhost:3000');
  });

  it('resolves EXPO_PUBLIC_DOMAIN cleanly for http local/emulator hosts and https prod domains', () => {
    process.env.EXPO_PUBLIC_DOMAIN = '10.0.2.2:3000';
    expect(getBaseUrl()).toBe('http://10.0.2.2:3000');

    process.env.EXPO_PUBLIC_DOMAIN = 'api.readwell.app';
    expect(getBaseUrl()).toBe('https://api.readwell.app');

    process.env.EXPO_PUBLIC_DOMAIN = 'https://custom.readwell.app///';
    expect(getBaseUrl()).toBe('https://custom.readwell.app');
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

  it('uses local on-device AI first without hitting cloud API when enabled and available', async () => {
    await saveLocalAiConfig({ enabled: true, provider: 'browser-nano', fallbackToCloud: true });

    const quizJson = JSON.stringify({
      complexityIndex: 2.5,
      questions: [
        { type: 'recall', prompt: 'Q1?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, explanation: 'Exp 1', isOpenEnded: false },
        { type: 'recall', prompt: 'Q2?', options: ['A', 'B', 'C', 'D'], correctIndex: 1, explanation: 'Exp 2', isOpenEnded: false },
        { type: 'vocabulary', prompt: 'Q3?', options: ['A', 'B', 'C', 'D'], correctIndex: 2, explanation: 'Exp 3', isOpenEnded: false },
        { type: 'inference', prompt: 'Q4?', options: ['A', 'B', 'C', 'D'], correctIndex: 3, explanation: 'Exp 4', isOpenEnded: false },
        { type: 'reflection', prompt: 'Q5?', isOpenEnded: true },
      ],
    });

    const promptMock = vi
      .fn()
      .mockResolvedValueOnce(quizJson)
      .mockResolvedValueOnce(JSON.stringify({ text: 'Simplified locally' }))
      .mockResolvedValueOnce(JSON.stringify({ score: 3, feedback: 'Local score' }))
      .mockResolvedValueOnce('Local coach reply?');

    g.LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({ prompt: promptMock, destroy: vi.fn() }),
    };

    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    const passage = 'A long enough reading passage about quiet discipline and steady daily focus.';
    const quizRes = await generateQuiz(passage, 'intermediate');
    const simpRes = await simplifyText(passage, 'beginner');
    const reflRes = await evaluateReflection('My answer', 'Q5?', passage);
    const coachRes = await chatWithCoach({ userId: 'u1', message: 'Hello coach' });

    expect(quizRes.aiSource).toBe('local');
    expect(quizRes.questions).toHaveLength(5);
    expect(simpRes).toMatchObject({ text: 'Simplified locally', aiSource: 'local' });
    expect(reflRes).toMatchObject({ score: 3, feedback: 'Local score', aiSource: 'local' });
    expect(coachRes).toMatchObject({ reply: 'Local coach reply?', aiSource: 'local' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to cloud API when local AI fails and fallbackToCloud is true, and throws when false', async () => {
    await saveLocalAiConfig({ enabled: true, provider: 'browser-nano', fallbackToCloud: true });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ questions: [{ type: 'recall' }] }),
    });
    globalThis.fetch = fetchMock as any;

    const passage = 'A long enough passage that requires cloud fallback when local AI is absent.';
    const cloudFallbackRes = await generateQuiz(passage, 'intermediate');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cloudFallbackRes.questions).toHaveLength(1);

    await saveLocalAiConfig({ enabled: true, provider: 'browser-nano', fallbackToCloud: false });
    await expect(generateQuiz(passage, 'intermediate')).rejects.toMatchObject({
      status: 503,
      code: 'LOCAL_AI_UNAVAILABLE',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
