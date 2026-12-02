import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  activateProSubscription,
  resetEntitlementsForTest,
} from '../lib/entitlements';

const { mockGenerate, mockChatWithCoach } = vi.hoisted(() => ({
  mockGenerate: vi.fn(),
  mockChatWithCoach: vi.fn(),
}));

vi.mock('../lib/aiGateway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/aiGateway')>();
  return {
    ...actual,
    aiGateway: {
      generate: mockGenerate,
      isAvailable: true,
      getCacheStats: () => ({ cacheSize: 0 }),
    },
  };
});

vi.mock('../lib/coachAgent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/coachAgent')>();
  return {
    ...actual,
    chatWithCoach: mockChatWithCoach,
  };
});

import quizRouter, { resetQuizRateLimits } from '../routes/quiz';
import simplifyRouter from '../routes/simplify';
import extractRouter from '../routes/extract';
import coachRouter from '../routes/coach';
import billingRouter from '../routes/billing';

const app = express();
app.use(express.json());
app.use('/api', quizRouter);
app.use('/api', simplifyRouter);
app.use('/api', extractRouter);
app.use('/api', coachRouter);
app.use('/api', billingRouter);

const VALID_PASSAGE =
  'The ancient library stood quiet in the golden evening light. Shelves of weathered leather books ' +
  'stretched from floor to ceiling, filled with forgotten histories and timeless philosophy. ' +
  'Every chapter offered a new discovery for curious minds willing to pause and reflect on the lessons of the past.';

const VALID_QUIZ_JSON = JSON.stringify({
  complexityIndex: 2.8,
  questions: [
    {
      type: 'recall',
      prompt: 'When did the ancient library stand quiet?',
      options: ['In the golden evening light', 'At dawn', 'At midnight', 'At noon'],
      correctIndex: 0,
      evidenceQuote: 'The ancient library stood quiet in the golden evening light.',
      explanation: 'Set in the evening light.',
      isOpenEnded: false,
    },
    {
      type: 'recall',
      prompt: 'What filled the books?',
      options: [
        'Cookbooks',
        'Forgotten histories and timeless philosophy',
        'Blank pages',
        'Maps',
      ],
      correctIndex: 1,
      evidenceQuote: 'filled with forgotten histories and timeless philosophy.',
      explanation: 'Histories and philosophy.',
      isOpenEnded: false,
    },
    {
      type: 'vocabulary',
      prompt: 'What does weathered mean?',
      options: ['Brand new', 'Worn and aged by time', 'Brightly painted', 'Repaired'],
      correctIndex: 1,
      evidenceQuote: 'Shelves of weathered leather books',
      explanation: 'Aged by time.',
      isOpenEnded: false,
    },
    {
      type: 'inference',
      prompt: 'What helps readers?',
      options: [
        'Speed',
        'Curiosity and willingness to pause and reflect',
        'Memorizing numbers',
        'Recent editions',
      ],
      correctIndex: 1,
      evidenceQuote:
        'curious minds willing to pause and reflect on the lessons of the past.',
      explanation: 'Curiosity and reflection.',
      isOpenEnded: false,
    },
    {
      type: 'reflection',
      prompt: 'Where do you focus best?',
      isOpenEnded: true,
    },
  ],
});

describe('Entitlement Middleware & Route Quota Enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetEntitlementsForTest();
    resetQuizRateLimits();
  });

  afterEach(() => {
    resetEntitlementsForTest();
  });

  it('enforces 5/day Free quiz limit with 402 UPGRADE_REQUIRED and allows unlimited for Pro', async () => {
    mockGenerate.mockResolvedValue({
      text: VALID_QUIZ_JSON,
      cached: false,
      inputTokens: 100,
      outputTokens: 200,
      purpose: 'quiz',
    });

    // Invalid input does NOT consume quota
    await request(app)
      .post('/api/quiz/generate')
      .set('X-ReadWell-Guest-Id', 'quiz_free_user')
      .send({ segmentText: 'Too short' })
      .expect(400);

    for (let i = 0; i < 5; i++) {
      await request(app)
        .post('/api/quiz/generate')
        .set('X-ReadWell-Guest-Id', 'quiz_free_user')
        .send({ segmentText: VALID_PASSAGE })
        .expect(200);
    }

    const blocked = await request(app)
      .post('/api/quiz/generate')
      .set('X-ReadWell-Guest-Id', 'quiz_free_user')
      .send({ segmentText: VALID_PASSAGE })
      .expect(402);

    expect(blocked.body).toEqual({
      code: 'UPGRADE_REQUIRED',
      feature: 'dailyQuizzes',
      tier: 'free',
      limit: 5,
      used: 5,
      message: expect.any(String),
    });

    // Upgrading to Pro lifts the limit immediately
    await activateProSubscription({
      userId: 'guest:quiz_free_user',
      billingCycle: 'monthly',
      subscriptionId: 'I-PRO-QUIZ',
    });

    await request(app)
      .post('/api/quiz/generate')
      .set('X-ReadWell-Guest-Id', 'quiz_free_user')
      .send({ segmentText: VALID_PASSAGE })
      .expect(200);
  });

  it('enforces 2/day Free simplification limit and uses critical priority for Pro', async () => {
    mockGenerate.mockResolvedValue({
      text: JSON.stringify({ text: 'Simplified reading passage.' }),
      cached: false,
      inputTokens: 50,
      outputTokens: 50,
      purpose: 'simplify',
    });

    for (let i = 0; i < 2; i++) {
      await request(app)
        .post('/api/simplify')
        .set('X-ReadWell-Guest-Id', 'simp_user')
        .send({ segmentText: 'Complex academic sentence to simplify.' })
        .expect(200);
    }

    const blocked = await request(app)
      .post('/api/simplify')
      .set('X-ReadWell-Guest-Id', 'simp_user')
      .send({ segmentText: 'Third call today.' })
      .expect(402);

    expect(blocked.body.code).toBe('UPGRADE_REQUIRED');
    expect(blocked.body.feature).toBe('dailySimplifications');
    expect(blocked.body.limit).toBe(2);
    expect(blocked.body.used).toBe(2);

    await activateProSubscription({
      userId: 'guest:simp_user',
      billingCycle: 'annual',
      subscriptionId: 'I-PRO-SIMP',
    });

    await request(app)
      .post('/api/simplify')
      .set('X-ReadWell-Guest-Id', 'simp_user')
      .send({ segmentText: 'Pro simplification call.' })
      .expect(200);

    expect(mockGenerate).toHaveBeenLastCalledWith(
      expect.objectContaining({ priority: 'critical' }),
    );
  });

  it('enforces 3/day Free extract limit on /api/extract-text and skips consumption on 422', async () => {
    // Empty/tiny file -> 422, does NOT burn quota
    await request(app)
      .post('/api/extract-text')
      .set('X-ReadWell-Guest-Id', 'ext_user')
      .attach('file', Buffer.from('tiny'), {
        filename: 'tiny.txt',
        contentType: 'text/plain',
      })
      .expect(422);

    const longText = Buffer.from(
      'This is a sufficiently long readable text document for testing extraction quotas.',
    );

    for (let i = 0; i < 3; i++) {
      await request(app)
        .post('/api/extract-text')
        .set('X-ReadWell-Guest-Id', 'ext_user')
        .attach('file', longText, {
          filename: `doc-${i}.txt`,
          contentType: 'text/plain',
        })
        .expect(200);
    }

    const blocked = await request(app)
      .post('/api/extract-text')
      .set('X-ReadWell-Guest-Id', 'ext_user')
      .attach('file', longText, {
        filename: 'doc-4.txt',
        contentType: 'text/plain',
      })
      .expect(402);

    expect(blocked.body.code).toBe('UPGRADE_REQUIRED');
    expect(blocked.body.feature).toBe('dailyExtracts');
    expect(blocked.body.limit).toBe(3);
    expect(blocked.body.used).toBe(3);
  });

  it('enforces 5/day Free coach chat limit and Pro-only SM-2 flashcards', async () => {
    mockChatWithCoach.mockResolvedValue({
      reply: 'What makes you think so?',
      strategyVersion: 1,
      agentName: 'socratic_partner',
      intent: 'socratic_dialogue',
    });

    for (let i = 0; i < 5; i++) {
      await request(app)
        .post('/api/coach/chat')
        .set('X-ReadWell-Guest-Id', 'coach_user')
        .send({ message: `Question ${i + 1}` })
        .expect(200);
    }

    const blockedChat = await request(app)
      .post('/api/coach/chat')
      .set('X-ReadWell-Guest-Id', 'coach_user')
      .send({ message: 'Question 6' })
      .expect(402);

    expect(blockedChat.body.code).toBe('UPGRADE_REQUIRED');
    expect(blockedChat.body.feature).toBe('dailyCoachMessages');

    const blockedCards = await request(app)
      .get('/api/coach/flashcards/guest:coach_user')
      .set('X-ReadWell-Guest-Id', 'coach_user')
      .expect(402);

    expect(blockedCards.body).toEqual({
      code: 'UPGRADE_REQUIRED',
      feature: 'sm2Flashcards',
      tier: 'free',
      limit: 0,
      used: 0,
      message: expect.any(String),
    });

    await activateProSubscription({
      userId: 'guest:coach_user',
      billingCycle: 'monthly',
      subscriptionId: 'I-PRO-COACH',
    });

    await request(app)
      .get('/api/coach/flashcards/guest:coach_user')
      .set('X-ReadWell-Guest-Id', 'coach_user')
      .expect(200);
  });
});
