import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../lib/supabase', () => ({
  getSupabaseAdmin: () => null,
  isSupabaseConfigured: () => false,
}));

const mockPayPalState = vi.hoisted(() => ({
  configured: false,
  orderResponse: {
    id: 'ORDER_12345',
    status: 'COMPLETED',
    customId: 'guest:parent_a',
    referenceId: 'family_tokens',
    captureStatus: 'COMPLETED',
    payerId: 'PAYER_1',
  },
}));

vi.mock('../lib/paypal', async () => {
  const actual = await vi.importActual<typeof import('../lib/paypal')>('../lib/paypal');
  return {
    ...actual,
    isPayPalConfigured: () => mockPayPalState.configured,
    createCustomOrder: vi.fn(async () => ({
      orderId: 'ORDER_NEW_1',
      status: 'PAYER_ACTION_REQUIRED',
      approvalUrl: 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER_NEW_1',
    })),
    getOrder: vi.fn(async () => ({ ...mockPayPalState.orderResponse })),
    captureOrder: vi.fn(async () => ({ ...mockPayPalState.orderResponse, status: 'COMPLETED' })),
  };
});

import familyRouter from './family';
import {
  PRESENCE_STALE_MS,
  TOKEN_PACKS,
  heartbeatKidPresence,
  isBookReferencedInFamily,
  resetFamilyStoreForTests,
} from '../lib/familyStore';

const app = express();
app.use(express.json());
app.use('/api', familyRouter);

const asUser = (userId: string) => ({ 'x-readwell-guest-id': userId });

describe('Family Hub API & Store', () => {
  beforeEach(() => {
    resetFamilyStoreForTests();
    mockPayPalState.configured = false;
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sets up a family with a custom invite code and multiple kids', async () => {
    const res = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({
        parentName: 'Elena',
        inviteCode: 'FAM99A',
        kids: [
          { name: 'Maya', ageBand: 'kid', readingLevel: 'beginner' },
          { name: 'Leo', ageBand: 'tween', readingLevel: 'intermediate' },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.family).toBeTruthy();
    expect(res.body.family.parentName).toBe('Elena');
    expect(res.body.family.inviteCode).toBe('FAM99A');
    expect(res.body.family.tokenBalance).toBe(25);
    expect(res.body.kids).toHaveLength(2);
    expect(res.body.kids[0].name).toBe('Maya');
    expect(res.body.kids[0].inviteCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(res.body.kids[1].name).toBe('Leo');
    expect(res.body.kids[0].avatarColor).not.toBe(res.body.kids[1].avatarColor);
    expect(res.body.viewerRole).toBe('parent');

    // Re-running setup with the same custom invite code must not fail
    const res2 = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({
        parentName: 'Elena M.',
        inviteCode: 'FAM99A',
        kids: [{ name: 'Maya' }],
      });

    expect(res2.status).toBe(200);
    expect(res2.body.family.inviteCode).toBe('FAM99A');
    expect(res2.body.family.parentName).toBe('Elena M.');
    expect(res2.body.kids).toHaveLength(2);
  });

  it('does not fail when a second family supplies a colliding invite code', async () => {
    await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ inviteCode: 'SHARED', kids: [{ name: 'Maya' }] })
      .expect(200);

    const resB = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_b'))
      .send({ inviteCode: 'SHARED', kids: [{ name: 'Zoe' }] })
      .expect(200);

    expect(resB.body.family.inviteCode).not.toBe('SHARED');
    expect(resB.body.family.inviteCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it('adds and removes kid profiles', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ kids: [{ name: 'Maya' }] })
      .expect(200);

    expect(setupRes.body.kids).toHaveLength(1);

    const addRes = await request(app)
      .post('/api/family/kids')
      .set(asUser('parent_a'))
      .send({ name: 'Noah', ageBand: 'kid', readingLevel: 'beginner' })
      .expect(201);

    expect(addRes.body.kid.name).toBe('Noah');
    expect(addRes.body.state.kids).toHaveLength(2);

    const delRes = await request(app)
      .delete(`/api/family/kids/${addRes.body.kid.id}`)
      .set(asUser('parent_a'))
      .expect(200);

    expect(delRes.body.removedKidId).toBe(addRes.body.kid.id);
    expect(delRes.body.state.kids).toHaveLength(1);
  });

  it('lets a kid join via invite code and view their scoped family state', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ kids: [{ name: 'Maya' }, { name: 'Leo' }] })
      .expect(200);

    const maya = setupRes.body.kids[0];

    const joinRes = await request(app)
      .post('/api/family/join')
      .set(asUser('kid_maya'))
      .send({ inviteCode: maya.inviteCode.toLowerCase() })
      .expect(200);

    expect(joinRes.body.kid.id).toBe(maya.id);
    expect(joinRes.body.kid.isOnline).toBe(true);
    expect(joinRes.body.state.viewerRole).toBe('kid');
    expect(joinRes.body.state.activeKidId).toBe(maya.id);
    // Kid state only exposes their own kid profile
    expect(joinRes.body.state.kids).toHaveLength(1);

    const stateByCode = await request(app)
      .get(`/api/family/state?kidInviteCode=${maya.inviteCode}`)
      .set(asUser('anon_device'))
      .expect(200);

    expect(stateByCode.body.viewerRole).toBe('kid');
    expect(stateByCode.body.activeKidId).toBe(maya.id);
  });

  it('allows kids to join using the family-wide inviteCode and assigns unlinked siblings sequentially', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_fam'))
      .send({
        parentName: 'Sarah',
        inviteCode: 'FAM777',
        kids: [{ name: 'Maya' }, { name: 'Leo' }],
      })
      .expect(200);

    const [maya, leo] = setupRes.body.kids;

    const join1 = await request(app)
      .post('/api/family/join')
      .set(asUser('kid_1'))
      .send({ inviteCode: 'fam777' })
      .expect(200);
    expect(join1.body.kid.id).toBe(maya.id);
    expect(join1.body.state.viewerRole).toBe('kid');
    expect(join1.body.state.activeKidId).toBe(maya.id);

    const join2 = await request(app)
      .post('/api/family/join')
      .set(asUser('kid_2'))
      .send({ inviteCode: 'FAM777' })
      .expect(200);
    expect(join2.body.kid.id).toBe(leo.id);
    expect(join2.body.state.viewerRole).toBe('kid');
    expect(join2.body.state.activeKidId).toBe(leo.id);

    const stateByFamilyCode = await request(app)
      .get('/api/family/state?kidInviteCode=FAM777')
      .set(asUser('kid_2'))
      .expect(200);
    expect(stateByFamilyCode.body.viewerRole).toBe('kid');
    expect(stateByFamilyCode.body.activeKidId).toBe(leo.id);
  });

  it('returns token packs, purchases tokens in sandbox & paypal mode, allocates, and rejects insufficient balance', async () => {
    const packsRes = await request(app).get('/api/family/token-packs').expect(200);
    expect(packsRes.body.packs).toEqual(TOKEN_PACKS);

    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ kids: [{ name: 'Maya' }] })
      .expect(200);

    const maya = setupRes.body.kids[0];

    // Sandbox purchase
    const buyRes = await request(app)
      .post('/api/family/tokens/purchase')
      .set(asUser('parent_a'))
      .send({ packId: 'family_40' })
      .expect(200);

    expect(buyRes.body.mode).toBe('sandbox');
    expect(buyRes.body.family.tokenBalance).toBe(65); // 25 + 40
    expect(buyRes.body.transaction.txType).toBe('purchase');

    // PayPal verified purchase + duplicate protection
    mockPayPalState.configured = true;
    const missingOrder = await request(app)
      .post('/api/family/tokens/purchase')
      .set(asUser('parent_a'))
      .send({ packId: 'starter_15' })
      .expect(400);
    expect(missingOrder.body.code).toBe('PAYPAL_ORDER_REQUIRED');

    const ppBuy = await request(app)
      .post('/api/family/tokens/purchase')
      .set(asUser('parent_a'))
      .send({ packId: 'starter_15', paypalOrderId: 'ORDER_12345' })
      .expect(200);
    expect(ppBuy.body.mode).toBe('paypal');
    expect(ppBuy.body.family.tokenBalance).toBe(80); // 65 + 15

    const dupBuy = await request(app)
      .post('/api/family/tokens/purchase')
      .set(asUser('parent_a'))
      .send({ packId: 'starter_15', paypalOrderId: 'ORDER_12345' })
      .expect(409);
    expect(dupBuy.body.code).toBe('ORDER_ALREADY_REDEEMED');

    // Allocate tokens to Maya
    const allocRes = await request(app)
      .post('/api/family/tokens/allocate')
      .set(asUser('parent_a'))
      .send({ kidId: maya.id, amount: 10, note: 'Weekend reading!' })
      .expect(200);

    expect(allocRes.body.family.tokenBalance).toBe(70);
    expect(allocRes.body.kid.tokenBalance).toBe(15); // 5 + 10
    expect(allocRes.body.transaction.txType).toBe('allocate_to_kid');

    // Insufficient balance -> 400
    const badAlloc = await request(app)
      .post('/api/family/tokens/allocate')
      .set(asUser('parent_a'))
      .send({ kidId: maya.id, amount: 999 })
      .expect(400);
    expect(badAlloc.body.code).toBe('INSUFFICIENT_TOKENS');

    // create-order returns sandbox mode when PayPal is unconfigured, paypal approval URL when configured, 400 on unknown pack
    mockPayPalState.configured = false;
    const sandboxOrder = await request(app)
      .post('/api/family/tokens/create-order')
      .set(asUser('parent_a'))
      .send({ packId: 'starter_15' })
      .expect(200);
    expect(sandboxOrder.body.mode).toBe('sandbox');
    expect(sandboxOrder.body.pack.id).toBe('starter_15');

    mockPayPalState.configured = true;
    const ppOrder = await request(app)
      .post('/api/family/tokens/create-order')
      .set(asUser('parent_a'))
      .send({ packId: 'family_40' })
      .expect(200);
    expect(ppOrder.body.mode).toBe('paypal');
    expect(ppOrder.body.orderId).toBe('ORDER_NEW_1');
    expect(ppOrder.body.approvalUrl).toContain('paypal.com');

    const badPackOrder = await request(app)
      .post('/api/family/tokens/create-order')
      .set(asUser('parent_a'))
      .send({ packId: 'nonexistent_pack' })
      .expect(400);
    expect(badPackOrder.body.code).toBe('INVALID_TOKEN_PACK');
  });

  it('shares a book preserving original format, creates book_share message, and updates quiz progress', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ parentName: 'Mom', kids: [{ name: 'Maya' }] })
      .expect(200);

    const maya = setupRes.body.kids[0];
    await request(app)
      .post('/api/family/join')
      .set(asUser('kid_maya'))
      .send({ inviteCode: maya.inviteCode })
      .expect(200);

    const shareRes = await request(app)
      .post('/api/family/books/share')
      .set(asUser('parent_a'))
      .send({
        bookSnapshot: {
          id: 'book_pdf_42',
          title: 'The Little Prince',
          author: 'Antoine de Saint-Exupery',
          coverColor: '#CF6D4D',
          sourceType: 'pdf',
          originalFileUrl: 'https://cdn.example.com/prince.pdf',
          originalFormat: 'pdf',
          originalMimeType: 'application/pdf',
          originalFileName: 'little-prince.pdf',
          pages: [{ page: 1, imageUrl: 'https://cdn.example.com/p1.png' }],
          segments: [{ id: 's1', text: 'Once when I was six years old...' }],
          wordCount: 16500,
        },
        kidIds: [maya.id],
        tokensPerKid: 3,
        rewardGoal: 'Score 80% on Chapter 1',
        rewardStars: 15,
      })
      .expect(201);

    expect(shareRes.body.family.tokenBalance).toBe(22); // 25 - 3
    expect(shareRes.body.sharedBooks).toHaveLength(1);
    const assignment = shareRes.body.sharedBooks[0];
    expect(assignment.bookSnapshot.originalFileUrl).toBe('https://cdn.example.com/prince.pdf');
    expect(assignment.bookSnapshot.originalFormat).toBe('pdf');
    expect(assignment.bookSnapshot.pages).toHaveLength(1);
    expect(isBookReferencedInFamily('book_pdf_42')).toBe(true);
    expect(isBookReferencedInFamily('other_book')).toBe(false);

    expect(shareRes.body.messages).toHaveLength(1);
    expect(shareRes.body.messages[0].messageType).toBe('book_share');
    expect(shareRes.body.messages[0].metadata.sharedBookId).toBe(assignment.id);

    // Kid updates progress with quiz score -> triggers quiz_update message
    const progRes = await request(app)
      .post(`/api/family/books/${assignment.id}/progress`)
      .set(asUser('kid_maya'))
      .send({
        progressPct: 100,
        quizScore: 90,
        completed: true,
        kidId: maya.id,
      })
      .expect(200);

    expect(progRes.body.sharedBook.progressPct).toBe(100);
    expect(progRes.body.sharedBook.lastQuizScore).toBe(90);
    expect(progRes.body.sharedBook.completedAt).toBeTruthy();
    expect(progRes.body.message.messageType).toBe('quiz_update');
    expect(progRes.body.message.metadata.quizScore).toBe(90);
  });

  it('tracks presence heartbeat and enforces staleness timeout', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ kids: [{ name: 'Maya' }] })
      .expect(200);

    const maya = setupRes.body.kids[0];
    await request(app)
      .post('/api/family/join')
      .set(asUser('kid_maya'))
      .send({ inviteCode: maya.inviteCode })
      .expect(200);

    const hbRes = await request(app)
      .post('/api/family/presence')
      .set(asUser('kid_maya'))
      .send({
        kidId: maya.id,
        isOnline: true,
        isReading: true,
        bookId: 'book_1',
        bookTitle: 'Charlotte’s Web',
        currentPage: 12,
      })
      .expect(200);

    expect(hbRes.body.kid.isOnline).toBe(true);
    expect(hbRes.body.kid.isReading).toBe(true);
    expect(hbRes.body.kid.currentBookTitle).toBe('Charlotte’s Web');
    expect(hbRes.body.kid.currentPage).toBe(12);

    // Simulate stale lastSeenAt beyond PRESENCE_STALE_MS
    const staleIso = new Date(Date.now() - PRESENCE_STALE_MS - 5_000).toISOString();
    await heartbeatKidPresence('guest:kid_maya', {
      kidId: maya.id,
      isOnline: true,
      isReading: true,
      bookTitle: 'Charlotte’s Web',
      lastSeenAt: staleIso,
    });

    const parentState = await request(app)
      .get('/api/family/state')
      .set(asUser('parent_a'))
      .expect(200);

    expect(parentState.body.kids[0].isOnline).toBe(false);
    expect(parentState.body.kids[0].isReading).toBe(false);
  });

  it('supports parent <-> kid messaging, validation, and read receipts', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ parentName: 'Dad', kids: [{ name: 'Leo' }] })
      .expect(200);

    const leo = setupRes.body.kids[0];
    await request(app)
      .post('/api/family/join')
      .set(asUser('kid_leo'))
      .send({ inviteCode: leo.inviteCode })
      .expect(200);

    // Reject empty or >1000 char bodies
    await request(app)
      .post('/api/family/messages')
      .set(asUser('parent_a'))
      .send({ kidId: leo.id, senderRole: 'parent', senderName: 'Dad', body: '   ' })
      .expect(400);

    await request(app)
      .post('/api/family/messages')
      .set(asUser('parent_a'))
      .send({ kidId: leo.id, senderRole: 'parent', senderName: 'Dad', body: 'x'.repeat(1001) })
      .expect(400);

    // Parent sends a message
    const pMsg = await request(app)
      .post('/api/family/messages')
      .set(asUser('parent_a'))
      .send({ kidId: leo.id, senderRole: 'parent', senderName: 'Dad', body: 'Proud of your streak!' })
      .expect(201);
    expect(pMsg.body.message.readByParent).toBe(true);
    expect(pMsg.body.message.readByKid).toBe(false);

    // Kid replies
    const kMsg = await request(app)
      .post('/api/family/messages')
      .set(asUser('kid_leo'))
      .send({ kidId: leo.id, senderRole: 'kid', senderName: 'Leo', body: 'Thanks Dad!' })
      .expect(201);
    expect(kMsg.body.message.readByParent).toBe(false);
    expect(kMsg.body.message.readByKid).toBe(true);

    // Check unread counts
    const pState = await request(app).get('/api/family/state').set(asUser('parent_a')).expect(200);
    expect(pState.body.unreadByParent).toBe(1);

    const kState = await request(app).get('/api/family/state').set(asUser('kid_leo')).expect(200);
    expect(kState.body.unreadByKid).toBe(1);

    // Mark read by parent & kid
    await request(app)
      .post('/api/family/messages/read')
      .set(asUser('parent_a'))
      .send({ kidId: leo.id, readerRole: 'parent' })
      .expect(200);

    await request(app)
      .post('/api/family/messages/read')
      .set(asUser('kid_leo'))
      .send({ kidId: leo.id, readerRole: 'kid' })
      .expect(200);

    const pStateAfter = await request(app).get('/api/family/state').set(asUser('parent_a')).expect(200);
    expect(pStateAfter.body.unreadByParent).toBe(0);

    const listRes = await request(app)
      .get(`/api/family/messages?kidId=${leo.id}`)
      .set(asUser('kid_leo'))
      .expect(200);
    expect(listRes.body.messages).toHaveLength(2);
    expect(listRes.body.messages[0].readByKid).toBe(true);
  });

  it('sends rewards with stars and bonus tokens, marks sharedBook rewardClaimed, and posts reward message', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ parentName: 'Mom', kids: [{ name: 'Maya' }] })
      .expect(200);

    const maya = setupRes.body.kids[0];
    const shareRes = await request(app)
      .post('/api/family/books/share')
      .set(asUser('parent_a'))
      .send({
        bookSnapshot: { id: 'b1', title: 'Matilda' },
        kidIds: [maya.id],
        tokensPerKid: 2,
      })
      .expect(201);

    const sb = shareRes.body.sharedBooks[0];

    const rewRes = await request(app)
      .post('/api/family/rewards')
      .set(asUser('parent_a'))
      .send({
        kidId: maya.id,
        title: 'Bookworm Champion',
        stars: 20,
        bonusTokens: 5,
        sharedBookId: sb.id,
        quizScore: 95,
      })
      .expect(201);

    expect(rewRes.body.family.tokenBalance).toBe(18); // 25 - 2 - 5
    expect(rewRes.body.kid.tokenBalance).toBe(12); // 5 + 2 + 5
    expect(rewRes.body.kid.rewardStars).toBe(20);
    expect(rewRes.body.reward.bookTitle).toBe('Matilda');
    expect(rewRes.body.message.messageType).toBe('reward');
    expect(rewRes.body.transaction.txType).toBe('reward_bonus');

    const stateRes = await request(app).get('/api/family/state').set(asUser('parent_a')).expect(200);
    expect(stateRes.body.sharedBooks[0].rewardClaimed).toBe(true);
  });

  it('enforces cross-family authorization boundaries with 403', async () => {
    const setupA = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_a'))
      .send({ kids: [{ name: 'Maya' }] })
      .expect(200);

    await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_b'))
      .send({ kids: [{ name: 'Zoe' }] })
      .expect(200);

    const maya = setupA.body.kids[0];
    const shareRes = await request(app)
      .post('/api/family/books/share')
      .set(asUser('parent_a'))
      .send({
        bookSnapshot: { id: 'b_secret', title: 'Secret Garden' },
        kidIds: [maya.id],
        tokensPerKid: 1,
      })
      .expect(201);
    const sb = shareRes.body.sharedBooks[0];

    // Parent B cannot manage, message, allocate, share, reward, or delete Maya
    await request(app)
      .delete(`/api/family/kids/${maya.id}`)
      .set(asUser('parent_b'))
      .expect(403);

    await request(app)
      .post('/api/family/tokens/allocate')
      .set(asUser('parent_b'))
      .send({ kidId: maya.id, amount: 1 })
      .expect(403);

    await request(app)
      .post('/api/family/books/share')
      .set(asUser('parent_b'))
      .send({ bookSnapshot: { title: 'Intrusion' }, kidIds: [maya.id] })
      .expect(403);

    await request(app)
      .post(`/api/family/books/${sb.id}/progress`)
      .set(asUser('parent_b'))
      .send({ progressPct: 50 })
      .expect(403);

    await request(app)
      .post('/api/family/presence')
      .set(asUser('parent_b'))
      .send({ kidId: maya.id, isOnline: true, isReading: true })
      .expect(403);

    await request(app)
      .get(`/api/family/messages?kidId=${maya.id}`)
      .set(asUser('parent_b'))
      .expect(403);

    await request(app)
      .post('/api/family/messages')
      .set(asUser('parent_b'))
      .send({ kidId: maya.id, senderRole: 'parent', senderName: 'B', body: 'Hello?' })
      .expect(403);

    await request(app)
      .post('/api/family/rewards')
      .set(asUser('parent_b'))
      .send({ kidId: maya.id, title: 'Nope', stars: 5 })
      .expect(403);

    // Unlinked stranger cannot spoof kid or parent role
    await request(app)
      .post('/api/family/join')
      .set(asUser('kid_maya'))
      .send({ inviteCode: maya.inviteCode })
      .expect(200);

    await request(app)
      .post('/api/family/messages')
      .set(asUser('kid_maya'))
      .send({ kidId: maya.id, senderRole: 'parent', senderName: 'Fake Parent', body: 'Give me tokens' })
      .expect(403);

    await request(app)
      .get(`/api/family/state?kidId=${maya.id}`)
      .set(asUser('stranger_x'))
      .expect(403);
  });

  it('returns Gemini/fallback parent digest and kid story spark payloads', async () => {
    const setupRes = await request(app)
      .post('/api/family/setup')
      .set(asUser('parent_ai'))
      .send({ parentName: 'Mom', kids: [{ name: 'Maya' }] })
      .expect(200);
    expect(setupRes.body.kids).toHaveLength(1);

    const digestRes = await request(app)
      .post('/api/family/ai-parent-digest')
      .set(asUser('parent_ai'))
      .send({})
      .expect(200);
    expect(typeof digestRes.body.headline).toBe('string');
    expect(typeof digestRes.body.summary).toBe('string');
    expect(Array.isArray(digestRes.body.discussionQuestions)).toBe(true);
    expect(digestRes.body.discussionQuestions.length).toBeGreaterThan(0);

    const sparkRes = await request(app)
      .post('/api/family/ai-kid-spark')
      .set(asUser('kid_maya'))
      .send({ bookTitle: 'The Golden Sunrise Book', kidName: 'Maya', recentScore: 95 })
      .expect(200);
    expect(typeof sparkRes.body.spark).toBe('string');
    expect(typeof sparkRes.body.curiosityQuestion).toBe('string');
    expect(typeof sparkRes.body.badgeIdea).toBe('string');
  });
});
