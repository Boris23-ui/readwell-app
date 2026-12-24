import { Router, type IRouter, type Response } from 'express';
import { optionalAuth, type AuthenticatedRequest } from '../middlewares/auth';
import { createRateLimiter } from '../middlewares/rateLimit';
import { logger } from '../lib/logger';
import { aiGateway } from '../lib/aiGateway';
import {
  PayPalError,
  captureOrder,
  createCustomOrder,
  getOrder,
  isPayPalConfigured,
} from '../lib/paypal';
import {
  FamilyStoreError,
  TOKEN_PACKS,
  addKid,
  allocateTokensToKid,
  getFamilyState,
  heartbeatKidPresence,
  isPaypalOrderAlreadyRedeemed,
  joinKidByInviteCode,
  listMessages,
  markMessagesRead,
  purchaseTokens,
  removeKid,
  sendFamilyMessage,
  sendRewardToKid,
  setupFamily,
  shareBookWithKid,
  updateSharedBookProgress,
  type FamilyMessageType,
  type FamilySenderRole,
  type BookSnapshot,
  type SetupFamilyKidInput,
} from '../lib/familyStore';

const router: IRouter = Router();

const messageRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'family_msg',
  message: 'Too many messages sent. Please wait a moment and try again.',
});

function getParam(val: unknown): string {
  if (Array.isArray(val)) return String(val[0] ?? '');
  return typeof val === 'string' ? val : '';
}

function getQueryString(val: unknown): string | undefined {
  if (Array.isArray(val)) return typeof val[0] === 'string' ? val[0] : undefined;
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function handleFamilyError(res: Response, err: unknown, context: string): void {
  if (err instanceof FamilyStoreError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof PayPalError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  logger.error({ err, context }, 'Unexpected family route error');
  res.status(500).json({ error: 'Internal server error', code: 'FAMILY_INTERNAL_ERROR' });
}

// 1. Get current family state snapshot
router.get(
  '/family/state',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kidInviteCode = getQueryString(req.query.kidInviteCode);
      const kidId = getQueryString(req.query.kidId);
      const state = await getFamilyState(req.user!.id, { kidInviteCode, kidId });
      res.json(state);
    } catch (err) {
      handleFamilyError(res, err, 'GET /family/state');
    }
  },
);

// 2. Setup or update family group & initial kids
router.post(
  '/family/setup',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        parentName?: unknown;
        inviteCode?: unknown;
        kids?: unknown;
      };

      const kidsInput: SetupFamilyKidInput[] = Array.isArray(body.kids)
        ? body.kids.map((k: any) => ({
            name: typeof k?.name === 'string' ? k.name : '',
            ageBand: typeof k?.ageBand === 'string' ? k.ageBand : undefined,
            readingLevel: typeof k?.readingLevel === 'string' ? k.readingLevel : undefined,
          }))
        : [];

      const state = await setupFamily(req.user!.id, {
        parentName: typeof body.parentName === 'string' ? body.parentName : undefined,
        inviteCode: typeof body.inviteCode === 'string' ? body.inviteCode : undefined,
        kids: kidsInput,
      });

      res.status(200).json(state);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/setup');
    }
  },
);

// 3. Add a kid profile to the parent's family
router.post(
  '/family/kids',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        name?: unknown;
        ageBand?: unknown;
        readingLevel?: unknown;
      };

      const result = await addKid(req.user!.id, {
        name: typeof body.name === 'string' ? body.name : '',
        ageBand: typeof body.ageBand === 'string' ? body.ageBand : undefined,
        readingLevel: typeof body.readingLevel === 'string' ? body.readingLevel : undefined,
      });

      res.status(201).json(result);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/kids');
    }
  },
);

// 4. Remove a kid profile from the parent's family
router.delete(
  '/family/kids/:kidId',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kidId = getParam(req.params.kidId);
      const result = await removeKid(req.user!.id, kidId);
      res.json(result);
    } catch (err) {
      handleFamilyError(res, err, 'DELETE /family/kids/:kidId');
    }
  },
);

// 5. Kid joins family via 6-character invite code
router.post(
  '/family/join',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as { inviteCode?: unknown };
      const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode : '';
      const result = await joinKidByInviteCode(req.user!.id, inviteCode);
      res.json(result);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/join');
    }
  },
);

// 6. Token packs catalog
router.get('/family/token-packs', (_req, res: Response) => {
  res.json({
    packs: TOKEN_PACKS,
    paypalConfigured: isPayPalConfigured(),
  });
});

// 7a. Create PayPal checkout order for a token pack (or return sandbox mode when unconfigured)
router.post(
  '/family/tokens/create-order',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        packId?: unknown;
        returnUrl?: unknown;
        cancelUrl?: unknown;
      };

      const packId = typeof body.packId === 'string' ? body.packId.trim() : '';
      const pack = TOKEN_PACKS.find((p) => p.id === packId);
      if (!pack) {
        res.status(400).json({ error: 'Unknown token pack.', code: 'INVALID_TOKEN_PACK' });
        return;
      }

      if (!isPayPalConfigured()) {
        res.json({ mode: 'sandbox', pack });
        return;
      }

      const rawOrigin =
        typeof req.headers.origin === 'string' && /^https?:\/\//i.test(req.headers.origin)
          ? req.headers.origin.replace(/\/+$/, '')
          : `${req.protocol}://${req.get('host') || 'localhost:8081'}`;

      const safeReturnUrl =
        typeof body.returnUrl === 'string' && /^https?:\/\//i.test(body.returnUrl.trim())
          ? body.returnUrl.trim()
          : `${rawOrigin}/billing?tokenPack=${encodeURIComponent(pack.id)}&status=success`;
      const safeCancelUrl =
        typeof body.cancelUrl === 'string' && /^https?:\/\//i.test(body.cancelUrl.trim())
          ? body.cancelUrl.trim()
          : `${rawOrigin}/billing?tokenPack=${encodeURIComponent(pack.id)}&cancel=1`;

      const order = await createCustomOrder({
        userId: req.user!.id,
        referenceId: `readwell_tokens_${pack.id}`,
        description: `ReadWell ${pack.name} (${pack.tokens} Reading Tokens)`,
        amountUsd: pack.priceUsd,
        returnUrl: safeReturnUrl,
        cancelUrl: safeCancelUrl,
      });

      res.json({
        mode: 'paypal',
        orderId: order.orderId,
        status: order.status,
        approvalUrl: order.approvalUrl,
        pack,
      });
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/tokens/create-order');
    }
  },
);

// 7. Purchase token pack (PayPal verified when configured, sandbox otherwise)
router.post(
  '/family/tokens/purchase',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        packId?: unknown;
        paypalOrderId?: unknown;
      };

      const packId = typeof body.packId === 'string' ? body.packId.trim() : '';
      if (!packId) {
        res.status(400).json({ error: 'packId is required.', code: 'INVALID_TOKEN_PACK' });
        return;
      }

      const rawOrderId =
        typeof body.paypalOrderId === 'string' && body.paypalOrderId.trim()
          ? body.paypalOrderId.trim()
          : undefined;

      let mode: 'paypal' | 'sandbox' = 'sandbox';
      let verifiedOrderId: string | undefined;

      if (isPayPalConfigured()) {
        if (!rawOrderId) {
          res.status(400).json({
            error: 'paypalOrderId is required when PayPal billing is enabled.',
            code: 'PAYPAL_ORDER_REQUIRED',
          });
          return;
        }
        if (isPaypalOrderAlreadyRedeemed(rawOrderId)) {
          res.status(409).json({
            error: 'This PayPal order has already been credited.',
            code: 'ORDER_ALREADY_REDEEMED',
          });
          return;
        }

        let order = await getOrder(rawOrderId);
        if (order.status === 'APPROVED') {
          order = await captureOrder(rawOrderId);
        }

        const completed =
          order.status === 'COMPLETED' || order.captureStatus === 'COMPLETED';
        if (!completed) {
          res.status(400).json({
            error: `PayPal order is not completed (status: ${order.status}).`,
            code: 'ORDER_NOT_COMPLETED',
          });
          return;
        }

        if (order.customId && order.customId !== req.user!.id) {
          res.status(403).json({
            error: 'PayPal order does not belong to this account.',
            code: 'FORBIDDEN',
          });
          return;
        }

        verifiedOrderId = order.id;
        mode = 'paypal';
      }

      const result = await purchaseTokens(req.user!.id, {
        packId,
        paypalOrderId: verifiedOrderId,
      });

      res.json({
        family: result.family,
        transaction: result.transaction,
        pack: result.pack,
        mode,
      });
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/tokens/purchase');
    }
  },
);

// 8. Allocate tokens from parent vault to a kid
router.post(
  '/family/tokens/allocate',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        kidId?: unknown;
        amount?: unknown;
        note?: unknown;
      };

      const kidId = typeof body.kidId === 'string' ? body.kidId.trim() : '';
      if (!kidId) {
        res.status(400).json({ error: 'kidId is required.', code: 'INVALID_KID_ID' });
        return;
      }

      const result = await allocateTokensToKid(req.user!.id, {
        kidId,
        amount: Number(body.amount),
        note: typeof body.note === 'string' ? body.note : undefined,
      });

      res.json(result);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/tokens/allocate');
    }
  },
);

// 9. Share a book snapshot with one or more kids
router.post(
  '/family/books/share',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        bookSnapshot?: unknown;
        kidIds?: unknown;
        tokensPerKid?: unknown;
        rewardGoal?: unknown;
        rewardStars?: unknown;
      };

      if (!body.bookSnapshot || typeof body.bookSnapshot !== 'object') {
        res.status(400).json({
          error: 'bookSnapshot is required.',
          code: 'INVALID_BOOK_SNAPSHOT',
        });
        return;
      }

      const result = await shareBookWithKid(req.user!.id, {
        bookSnapshot: body.bookSnapshot as BookSnapshot,
        kidIds: Array.isArray(body.kidIds) ? (body.kidIds as string[]) : [],
        tokensPerKid:
          body.tokensPerKid !== undefined && body.tokensPerKid !== null
            ? Number(body.tokensPerKid)
            : undefined,
        rewardGoal: typeof body.rewardGoal === 'string' ? body.rewardGoal : undefined,
        rewardStars:
          body.rewardStars !== undefined && body.rewardStars !== null
            ? Number(body.rewardStars)
            : undefined,
      });

      res.status(201).json(result);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/books/share');
    }
  },
);

// 10. Update progress / quiz score on a shared book
router.post(
  '/family/books/:sharedBookId/progress',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const sharedBookId = getParam(req.params.sharedBookId);
      const body = (req.body ?? {}) as {
        progressPct?: unknown;
        quizScore?: unknown;
        completed?: unknown;
        kidId?: unknown;
        kidInviteCode?: unknown;
      };

      const result = await updateSharedBookProgress(req.user!.id, sharedBookId, {
        progressPct: Number(body.progressPct),
        quizScore:
          body.quizScore !== undefined && body.quizScore !== null
            ? Number(body.quizScore)
            : undefined,
        completed: typeof body.completed === 'boolean' ? body.completed : undefined,
        kidId: typeof body.kidId === 'string' ? body.kidId : undefined,
        kidInviteCode:
          typeof body.kidInviteCode === 'string' ? body.kidInviteCode : undefined,
      });

      res.json(result);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/books/:sharedBookId/progress');
    }
  },
);

// 11. Kid online / reading presence heartbeat
router.post(
  '/family/presence',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        kidId?: unknown;
        isOnline?: unknown;
        isReading?: unknown;
        bookId?: unknown;
        bookTitle?: unknown;
        currentPage?: unknown;
        kidInviteCode?: unknown;
      };

      const kidId = typeof body.kidId === 'string' ? body.kidId.trim() : '';
      if (!kidId) {
        res.status(400).json({ error: 'kidId is required.', code: 'INVALID_KID_ID' });
        return;
      }

      const kid = await heartbeatKidPresence(req.user!.id, {
        kidId,
        isOnline: Boolean(body.isOnline),
        isReading: Boolean(body.isReading),
        bookId: typeof body.bookId === 'string' ? body.bookId : undefined,
        bookTitle: typeof body.bookTitle === 'string' ? body.bookTitle : undefined,
        currentPage:
          body.currentPage !== undefined && body.currentPage !== null
            ? Number(body.currentPage)
            : undefined,
        kidInviteCode:
          typeof body.kidInviteCode === 'string' ? body.kidInviteCode : undefined,
      });

      res.json({ kid });
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/presence');
    }
  },
);

// 12. List family messages
router.get(
  '/family/messages',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kidId = getQueryString(req.query.kidId);
      const kidInviteCode = getQueryString(req.query.kidInviteCode);
      const msgs = await listMessages(req.user!.id, { kidId, kidInviteCode });
      res.json({ messages: msgs });
    } catch (err) {
      handleFamilyError(res, err, 'GET /family/messages');
    }
  },
);

// 13. Send a family message (rate-limited, 1..1000 chars)
router.post(
  '/family/messages',
  optionalAuth,
  messageRateLimiter.middleware,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        kidId?: unknown;
        senderRole?: unknown;
        senderName?: unknown;
        body?: unknown;
        messageType?: unknown;
        metadata?: unknown;
        kidInviteCode?: unknown;
      };

      const kidId = typeof body.kidId === 'string' ? body.kidId.trim() : '';
      if (!kidId) {
        res.status(400).json({ error: 'kidId is required.', code: 'INVALID_KID_ID' });
        return;
      }

      const textBody = typeof body.body === 'string' ? body.body.trim() : '';
      if (textBody.length < 1 || textBody.length > 1000) {
        res.status(400).json({
          error: 'Message body must be between 1 and 1000 characters.',
          code: 'INVALID_MESSAGE_BODY',
        });
        return;
      }

      const message = await sendFamilyMessage(req.user!.id, {
        kidId,
        senderRole:
          body.senderRole === 'parent' || body.senderRole === 'kid'
            ? (body.senderRole as FamilySenderRole)
            : undefined,
        senderName: typeof body.senderName === 'string' ? body.senderName : '',
        body: textBody,
        messageType:
          typeof body.messageType === 'string'
            ? (body.messageType as FamilyMessageType)
            : undefined,
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? (body.metadata as Record<string, unknown>)
            : undefined,
        kidInviteCode:
          typeof body.kidInviteCode === 'string' ? body.kidInviteCode : undefined,
      });

      res.status(201).json({ message });
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/messages');
    }
  },
);

// 14. Mark messages read in a kid thread
router.post(
  '/family/messages/read',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        kidId?: unknown;
        readerRole?: unknown;
        kidInviteCode?: unknown;
      };

      const kidId = typeof body.kidId === 'string' ? body.kidId.trim() : '';
      if (!kidId) {
        res.status(400).json({ error: 'kidId is required.', code: 'INVALID_KID_ID' });
        return;
      }

      const readerRole = body.readerRole === 'kid' ? 'kid' : 'parent';
      const result = await markMessagesRead(req.user!.id, {
        kidId,
        readerRole,
        kidInviteCode:
          typeof body.kidInviteCode === 'string' ? body.kidInviteCode : undefined,
      });

      res.json(result);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/messages/read');
    }
  },
);

// 15. Send a reward (stars + optional bonus tokens) to a kid
router.post(
  '/family/rewards',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        kidId?: unknown;
        title?: unknown;
        stars?: unknown;
        bonusTokens?: unknown;
        bookTitle?: unknown;
        quizScore?: unknown;
        sharedBookId?: unknown;
      };

      const kidId = typeof body.kidId === 'string' ? body.kidId.trim() : '';
      if (!kidId) {
        res.status(400).json({ error: 'kidId is required.', code: 'INVALID_KID_ID' });
        return;
      }

      const result = await sendRewardToKid(req.user!.id, {
        kidId,
        title: typeof body.title === 'string' ? body.title : '',
        stars:
          body.stars !== undefined && body.stars !== null
            ? Number(body.stars)
            : undefined,
        bonusTokens:
          body.bonusTokens !== undefined && body.bonusTokens !== null
            ? Number(body.bonusTokens)
            : undefined,
        bookTitle: typeof body.bookTitle === 'string' ? body.bookTitle : undefined,
        quizScore:
          body.quizScore !== undefined && body.quizScore !== null
            ? Number(body.quizScore)
            : undefined,
        sharedBookId:
          typeof body.sharedBookId === 'string' ? body.sharedBookId : undefined,
      });

      res.status(201).json(result);
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/rewards');
    }
  },
);

function safeParseJsonObject(raw: string): Record<string, any> | null {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// 16. Gemini Parent AI Digest & Dinner-Table Discussion Prompts
router.post(
  '/family/ai-parent-digest',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const state = await getFamilyState(req.user!.id);
      const kidNames = state.kids.map((k) => k.name).filter(Boolean);
      const uniqueTitles = Array.from(
        new Set(
          state.sharedBooks
            .map((sb) => sb.bookSnapshot?.title)
            .filter((t): t is string => Boolean(t && t.trim())),
        ),
      ).slice(0, 5);
      const quizScores = state.sharedBooks
        .map((sb) => sb.lastQuizScore)
        .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
      const avgQuiz =
        quizScores.length > 0
          ? Math.round(quizScores.reduce((a, b) => a + b, 0) / quizScores.length)
          : null;
      const readingNow = state.kids.filter((k) => k.isOnline && k.isReading).length;

      const fallback = {
        headline:
          readingNow > 0
            ? `${readingNow} reader${readingNow === 1 ? '' : 's'} diving into a story right now`
            : uniqueTitles.length > 0
              ? `Active family reads: ${uniqueTitles[0]}`
              : 'Ready for your next family reading spark',
        summary:
          state.kids.length === 0
            ? 'Add your first child profile to start sharing books, tracking live reading, and sparking dinner-table conversations.'
            : uniqueTitles.length > 0
              ? `${kidNames.join(' & ')} ha${kidNames.length === 1 ? 's' : 've'} ${state.sharedBooks.length} shared book${state.sharedBooks.length === 1 ? '' : 's'}${avgQuiz !== null ? ` with a ${avgQuiz}% average quiz score` : ''}. A quick question after reading helps memory stick.`
              : `Share a short book with ${kidNames.join(' & ')} to unlock live progress updates and AI dinner-table prompts.`,
        discussionQuestions:
          uniqueTitles.length > 0
            ? [
                `What was the most surprising idea you discovered in "${uniqueTitles[0]}" today?`,
                'If you could ask the author one curious question right now, what would it be?',
              ]
            : [
                'Which story world or science mystery would you love to explore tonight?',
                'What is one cool fact you remember from something you read this week?',
              ],
        source: 'fallback' as const,
      };

      const prompt = [
        'You are ReadWell, a warm family reading assistant.',
        'Generate a concise, encouraging parent reading digest in STRICT JSON only (no markdown, no extra text).',
        `JSON keys: {"headline": string (max 65 chars), "summary": string (1-2 short sentences), "discussionQuestions": [string, string] (2 fun dinner-table questions for kids)}`,
        `Kids: ${kidNames.join(', ') || 'none yet'}.`,
        `Shared books: ${uniqueTitles.join(', ') || 'none yet'}.`,
        `Currently reading now: ${readingNow}.`,
        `Average quiz score: ${avgQuiz !== null ? `${avgQuiz}%` : 'no quizzes yet'}.`,
      ].join('\n');

      const aiRes = await aiGateway.generate({
        purpose: 'coach',
        priority: 'optional',
        systemInstruction:
          'You are ReadWell, a warm family reading assistant. Always reply with strict JSON only.',
        prompt,
        responseMimeType: 'application/json',
        maxOutputTokens: 320,
        temperature: 0.6,
        cacheTtlMs: 300_000,
        fallbackFn: () => JSON.stringify(fallback),
      });

      const parsed = safeParseJsonObject(aiRes.text);
      if (
        !parsed ||
        typeof parsed.headline !== 'string' ||
        typeof parsed.summary !== 'string' ||
        !Array.isArray(parsed.discussionQuestions)
      ) {
        res.json(fallback);
        return;
      }

      const questions = parsed.discussionQuestions
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .slice(0, 2);

      res.json({
        headline: parsed.headline.trim().slice(0, 90) || fallback.headline,
        summary: parsed.summary.trim().slice(0, 280) || fallback.summary,
        discussionQuestions: questions.length > 0 ? questions : fallback.discussionQuestions,
        source: aiRes.inputTokens > 0 || aiRes.cached ? 'gemini' : 'fallback',
      });
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/ai-parent-digest');
    }
  },
);

// 17. Gemini Kid Story Spark & Curiosity Encouragement
router.post(
  '/family/ai-kid-spark',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        bookTitle?: unknown;
        kidName?: unknown;
        recentScore?: unknown;
      };
      const bookTitle =
        typeof body.bookTitle === 'string' && body.bookTitle.trim()
          ? body.bookTitle.trim().slice(0, 120)
          : 'your book';
      const kidName =
        typeof body.kidName === 'string' && body.kidName.trim()
          ? body.kidName.trim().slice(0, 60)
          : 'Explorer';
      const recentScore =
        typeof body.recentScore === 'number' && Number.isFinite(body.recentScore)
          ? Math.max(0, Math.min(100, Math.round(body.recentScore)))
          : null;

      const fallback = {
        spark: `Awesome curiosity, ${kidName}! Every page you read in "${bookTitle}" powers up your imagination.`,
        curiosityQuestion: `What clue in "${bookTitle}" makes you want to turn the very next page?`,
        badgeIdea: recentScore !== null && recentScore >= 80 ? 'Quiz Comet' : 'Curious Explorer',
        source: 'fallback' as const,
      };

      const prompt = [
        'You are ReadWell, a joyful, safe, age-appropriate reading buddy for kids.',
        'Return STRICT JSON only (no markdown, no extra text):',
        '{"spark": string (1 enthusiastic encouraging sentence), "curiosityQuestion": string (1 playful question about the book), "badgeIdea": string (2-3 word fun badge title)}',
        `Kid name: ${kidName}.`,
        `Book title: ${bookTitle}.`,
        `Recent quiz score: ${recentScore !== null ? `${recentScore}%` : 'not taken yet'}.`,
      ].join('\n');

      const aiRes = await aiGateway.generate({
        purpose: 'coach',
        priority: 'optional',
        systemInstruction:
          'You are ReadWell, a joyful, safe, age-appropriate reading buddy for kids. Always reply with strict JSON only.',
        prompt,
        responseMimeType: 'application/json',
        maxOutputTokens: 240,
        temperature: 0.7,
        cacheTtlMs: 300_000,
        fallbackFn: () => JSON.stringify(fallback),
      });

      const parsed = safeParseJsonObject(aiRes.text);
      if (
        !parsed ||
        typeof parsed.spark !== 'string' ||
        typeof parsed.curiosityQuestion !== 'string'
      ) {
        res.json(fallback);
        return;
      }

      res.json({
        spark: parsed.spark.trim().slice(0, 220) || fallback.spark,
        curiosityQuestion: parsed.curiosityQuestion.trim().slice(0, 200) || fallback.curiosityQuestion,
        badgeIdea:
          typeof parsed.badgeIdea === 'string' && parsed.badgeIdea.trim()
            ? parsed.badgeIdea.trim().slice(0, 40)
            : fallback.badgeIdea,
        source: aiRes.inputTokens > 0 || aiRes.cached ? 'gemini' : 'fallback',
      });
    } catch (err) {
      handleFamilyError(res, err, 'POST /family/ai-kid-spark');
    }
  },
);

export default router;
