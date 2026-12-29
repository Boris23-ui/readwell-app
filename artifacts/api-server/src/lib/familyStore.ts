import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getSupabaseAdmin } from './supabase';
import { logger } from './logger';

export const PRESENCE_STALE_MS = 60_000;

export const AVATAR_COLOR_PALETTE = [
  '#CF6D4D',
  '#52789F',
  '#6A9862',
  '#B98F2F',
  '#8B5CF6',
  '#0D9488',
] as const;

const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_CODE_LENGTH = 6;
const DEFAULT_PARENT_TOKENS = 25;
const DEFAULT_KID_TOKENS = 5;

export interface TokenPack {
  id: 'starter_15' | 'family_40' | 'scholar_100';
  name: string;
  tokens: number;
  priceUsd: number;
  badge?: string;
  description: string;
}

export const TOKEN_PACKS: TokenPack[] = [
  {
    id: 'starter_15',
    name: 'Starter Pack',
    tokens: 15,
    priceUsd: 2.99,
    badge: undefined,
    description: 'Great for 3–5 picture or chapter books',
  },
  {
    id: 'family_40',
    name: 'Family Pack',
    tokens: 40,
    priceUsd: 6.99,
    badge: 'Popular',
    description: 'Share across siblings with bonus reading rewards',
  },
  {
    id: 'scholar_100',
    name: 'Scholar Vault',
    tokens: 100,
    priceUsd: 14.99,
    badge: 'Best Value',
    description: 'A full season of books, quizzes & rewards',
  },
];

export type FamilyMessageType = 'text' | 'reward' | 'book_share' | 'quiz_update';
export type FamilySenderRole = 'parent' | 'kid';
export type FamilyTokenTxType =
  | 'purchase'
  | 'allocate_to_kid'
  | 'book_unlock'
  | 'quiz_spend'
  | 'reward_bonus';

export interface FamilyGroup {
  id: string;
  parentUserId: string;
  parentName: string;
  inviteCode: string;
  tokenBalance: number;
  createdAt: string;
  updatedAt: string;
}

export interface KidProfile {
  id: string;
  familyId: string;
  parentUserId: string;
  kidUserId?: string;
  name: string;
  avatarColor: string;
  ageBand: string;
  readingLevel: string;
  inviteCode: string;
  tokenBalance: number;
  rewardStars: number;
  isOnline: boolean;
  isReading: boolean;
  currentBookId?: string;
  currentBookTitle?: string;
  currentPage?: number;
  lastSeenAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookSnapshot {
  id?: string;
  bookId?: string;
  title: string;
  author?: string;
  coverColor?: string;
  sourceType?: string;
  originalFileUrl?: string;
  originalFormat?: string;
  originalMimeType?: string;
  originalFileName?: string;
  pages?: unknown[];
  segments?: unknown[];
  content?: string;
  wordCount?: number;
  [key: string]: unknown;
}

export interface SharedBookAssignment {
  id: string;
  familyId: string;
  parentUserId: string;
  kidId: string;
  bookId: string;
  bookSnapshot: BookSnapshot;
  tokensAllocated: number;
  rewardGoal?: string;
  rewardStars: number;
  progressPct: number;
  lastQuizScore?: number;
  completedAt?: string;
  rewardClaimed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FamilyMessage {
  id: string;
  familyId: string;
  kidId: string;
  senderRole: FamilySenderRole;
  senderName: string;
  messageType: FamilyMessageType;
  body: string;
  metadata?: Record<string, unknown>;
  readByParent: boolean;
  readByKid: boolean;
  createdAt: string;
}

export interface FamilyTokenTransaction {
  id: string;
  familyId: string;
  parentUserId: string;
  kidId?: string;
  delta: number;
  txType: FamilyTokenTxType;
  description: string;
  paypalOrderId?: string;
  createdAt: string;
}

export interface FamilyReward {
  id: string;
  familyId: string;
  kidId: string;
  parentUserId: string;
  title: string;
  stars: number;
  bonusTokens: number;
  bookTitle?: string;
  quizScore?: number;
  createdAt: string;
}

export interface FamilyStateSnapshot {
  family: FamilyGroup | null;
  kids: KidProfile[];
  sharedBooks: SharedBookAssignment[];
  messages: FamilyMessage[];
  rewards: FamilyReward[];
  transactions: FamilyTokenTransaction[];
  tokenPacks: TokenPack[];
  unreadByParent: number;
  unreadByKid: number;
  viewerRole: 'parent' | 'kid' | 'none';
  activeKidId?: string;
}

export class FamilyStoreError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'FamilyStoreError';
    this.status = status;
    this.code = code;
  }
}

interface PersistedData {
  families: FamilyGroup[];
  kids: KidProfile[];
  sharedBooks: SharedBookAssignment[];
  messages: FamilyMessage[];
  transactions: FamilyTokenTransaction[];
  rewards: FamilyReward[];
}

const IS_TEST_ENV =
  process.env.NODE_ENV === 'test' ||
  Boolean(process.env.VITEST) ||
  process.env.VITEST === 'true';

function resolveStoreFilePath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const twoUp = path.resolve(here, '..', '..', 'package.json');
  const oneUp = path.resolve(here, '..', 'package.json');
  const apiServerRoot = fs.existsSync(twoUp)
    ? path.resolve(here, '..', '..')
    : fs.existsSync(oneUp)
    ? path.resolve(here, '..')
    : path.resolve(process.cwd(), 'artifacts', 'api-server');
  return path.join(apiServerRoot, 'data_store', 'family_store.json');
}

const STORE_FILE_PATH = resolveStoreFilePath();

const families = new Map<string, FamilyGroup>();
const kids = new Map<string, KidProfile>();
const sharedBooks = new Map<string, SharedBookAssignment>();
const messages: FamilyMessage[] = [];
const transactions: FamilyTokenTransaction[] = [];
const rewards: FamilyReward[] = [];

let loadedFromDisk = false;

function isGuestUserId(userId?: string): boolean {
  return !userId || userId.startsWith('guest:');
}

function getCloudSupabase(userId?: string) {
  if (IS_TEST_ENV || isGuestUserId(userId)) return null;
  return getSupabaseAdmin();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function normalizeInviteCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isInviteCodeInUse(code: string, excludeFamilyId?: string): boolean {
  const normalized = normalizeInviteCode(code);
  for (const family of families.values()) {
    if (excludeFamilyId && family.id === excludeFamilyId) continue;
    if (normalizeInviteCode(family.inviteCode) === normalized) return true;
  }
  for (const kid of kids.values()) {
    if (normalizeInviteCode(kid.inviteCode) === normalized) return true;
  }
  return false;
}

function generateInviteCode(excludeFamilyId?: string): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(INVITE_CODE_LENGTH);
    for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
      code += INVITE_CODE_ALPHABET[bytes[i] % INVITE_CODE_ALPHABET.length];
    }
    if (!isInviteCodeInUse(code, excludeFamilyId)) {
      return code;
    }
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 8);
}

function loadFromDiskIfNeeded(): void {
  if (loadedFromDisk || IS_TEST_ENV) {
    loadedFromDisk = true;
    return;
  }
  loadedFromDisk = true;
  try {
    if (!fs.existsSync(STORE_FILE_PATH)) return;
    const raw = fs.readFileSync(STORE_FILE_PATH, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Partial<PersistedData>;

    if (Array.isArray(parsed.families)) {
      for (const f of parsed.families) {
        if (f && typeof f.id === 'string') families.set(f.id, f);
      }
    }
    if (Array.isArray(parsed.kids)) {
      for (const k of parsed.kids) {
        if (k && typeof k.id === 'string') kids.set(k.id, k);
      }
    }
    if (Array.isArray(parsed.sharedBooks)) {
      for (const b of parsed.sharedBooks) {
        if (b && typeof b.id === 'string') sharedBooks.set(b.id, b);
      }
    }
    if (Array.isArray(parsed.messages)) {
      messages.push(...parsed.messages);
    }
    if (Array.isArray(parsed.transactions)) {
      transactions.push(...parsed.transactions);
    }
    if (Array.isArray(parsed.rewards)) {
      rewards.push(...parsed.rewards);
    }
  } catch (err) {
    logger.warn({ err, path: STORE_FILE_PATH }, 'FamilyStore: failed to load persisted JSON store');
  }
}

function persistToDisk(): void {
  if (IS_TEST_ENV) return;
  try {
    const dir = path.dirname(STORE_FILE_PATH);
    fs.mkdirSync(dir, { recursive: true });
    const data: PersistedData = {
      families: Array.from(families.values()),
      kids: Array.from(kids.values()),
      sharedBooks: Array.from(sharedBooks.values()),
      messages,
      transactions,
      rewards,
    };
    const tmpPath = `${STORE_FILE_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_FILE_PATH);
  } catch (err) {
    logger.warn({ err, path: STORE_FILE_PATH }, 'FamilyStore: atomic disk persist failed');
  }
}

function computeKidPresence(kid: KidProfile, nowMs = Date.now()): KidProfile {
  const lastSeenMs = kid.lastSeenAt ? Date.parse(kid.lastSeenAt) : NaN;
  const isFresh = Number.isFinite(lastSeenMs) && nowMs - lastSeenMs <= PRESENCE_STALE_MS;
  const isOnline = Boolean(kid.isOnline && isFresh);
  const isReading = Boolean(isOnline && kid.isReading);
  return {
    ...kid,
    isOnline,
    isReading,
  };
}

function cloneFamily(family: FamilyGroup): FamilyGroup {
  return { ...family };
}

function cloneSharedBook(book: SharedBookAssignment): SharedBookAssignment {
  return {
    ...book,
    bookSnapshot: { ...book.bookSnapshot },
  };
}

function cloneMessage(msg: FamilyMessage): FamilyMessage {
  return {
    ...msg,
    metadata: msg.metadata ? { ...msg.metadata } : undefined,
  };
}

function cloneTx(tx: FamilyTokenTransaction): FamilyTokenTransaction {
  return { ...tx };
}

function cloneReward(r: FamilyReward): FamilyReward {
  return { ...r };
}

function findFamilyByParent(parentUserId: string): FamilyGroup | undefined {
  for (const family of families.values()) {
    if (family.parentUserId === parentUserId) return family;
  }
  return undefined;
}

function findKidByInviteCode(code: string): KidProfile | undefined {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return undefined;
  for (const kid of kids.values()) {
    if (normalizeInviteCode(kid.inviteCode) === normalized) return kid;
  }
  return undefined;
}

function findFamilyByInviteCode(code: string): FamilyGroup | undefined {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return undefined;
  for (const family of families.values()) {
    if (normalizeInviteCode(family.inviteCode) === normalized) return family;
  }
  return undefined;
}

function resolveKidForInviteCode(
  code: string,
  viewerUserId?: string,
): { family: FamilyGroup; kid: KidProfile } | undefined {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return undefined;

  const exactKid = findKidByInviteCode(normalized);
  if (exactKid) {
    const family = families.get(exactKid.familyId);
    if (!family) return undefined;
    return { family, kid: exactKid };
  }

  const matchedFamily = findFamilyByInviteCode(normalized);
  if (!matchedFamily) return undefined;

  const familyKids = findKidsByFamily(matchedFamily.id);
  if (viewerUserId) {
    const alreadyLinked = familyKids.find((k) => k.kidUserId === viewerUserId);
    if (alreadyLinked) return { family: matchedFamily, kid: alreadyLinked };
  }

  const firstUnlinked = familyKids.find((k) => !k.kidUserId);
  if (firstUnlinked) return { family: matchedFamily, kid: firstUnlinked };

  if (familyKids.length > 0) return { family: matchedFamily, kid: familyKids[0] };

  const now = new Date().toISOString();
  const autoKid: KidProfile = {
    id: makeId('kid'),
    familyId: matchedFamily.id,
    parentUserId: matchedFamily.parentUserId,
    name: 'Reader',
    avatarColor: AVATAR_COLOR_PALETTE[0],
    ageBand: 'kid',
    readingLevel: 'beginner',
    inviteCode: generateInviteCode(),
    tokenBalance: DEFAULT_KID_TOKENS,
    rewardStars: 0,
    isOnline: false,
    isReading: false,
    createdAt: now,
    updatedAt: now,
  };
  kids.set(autoKid.id, autoKid);
  return { family: matchedFamily, kid: autoKid };
}

function findKidsByFamily(familyId: string): KidProfile[] {
  return Array.from(kids.values())
    .filter((k) => k.familyId === familyId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function findKidByUserId(userId: string): KidProfile | undefined {
  for (const kid of kids.values()) {
    if (kid.kidUserId === userId) return kid;
  }
  return undefined;
}

function requireParentFamily(parentUserId: string): FamilyGroup {
  loadFromDiskIfNeeded();
  const family = findFamilyByParent(parentUserId);
  if (!family) {
    throw new FamilyStoreError(404, 'FAMILY_NOT_FOUND', 'Family hub is not set up yet for this account.');
  }
  return family;
}

function requireParentOwnedKid(parentUserId: string, kidId: string): { family: FamilyGroup; kid: KidProfile } {
  const family = requireParentFamily(parentUserId);
  const kid = kids.get(kidId);
  if (!kid) {
    throw new FamilyStoreError(404, 'KID_NOT_FOUND', 'Kid profile not found.');
  }
  if (kid.familyId !== family.id || kid.parentUserId !== parentUserId) {
    throw new FamilyStoreError(403, 'FORBIDDEN', 'You do not have permission to manage this kid profile.');
  }
  return { family, kid };
}

// ============================================================================
// Optional best-effort Supabase mirror helpers (never fail local operation)
// ============================================================================
async function mirrorFamilyGroup(userId: string, family: FamilyGroup): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const { error } = await supabase.from('family_groups').upsert(
      {
        id: family.id,
        parent_user_id: family.parentUserId,
        parent_name: family.parentName,
        invite_code: family.inviteCode,
        token_balance: family.tokenBalance,
        created_at: family.createdAt,
        updated_at: family.updatedAt,
      },
      { onConflict: 'id' },
    );
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror family_groups failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror family_groups error');
  }
}

async function mirrorKidProfile(userId: string, kid: KidProfile): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const { error } = await supabase.from('family_kids').upsert(
      {
        id: kid.id,
        family_id: kid.familyId,
        parent_user_id: kid.parentUserId,
        kid_user_id: kid.kidUserId ?? null,
        name: kid.name,
        avatar_color: kid.avatarColor,
        age_band: kid.ageBand,
        reading_level: kid.readingLevel,
        invite_code: kid.inviteCode,
        token_balance: kid.tokenBalance,
        reward_stars: kid.rewardStars,
        is_online: kid.isOnline,
        is_reading: kid.isReading,
        current_book_id: kid.currentBookId ?? null,
        current_book_title: kid.currentBookTitle ?? null,
        current_page: kid.currentPage ?? null,
        last_seen_at: kid.lastSeenAt ?? null,
        created_at: kid.createdAt,
        updated_at: kid.updatedAt,
      },
      { onConflict: 'id' },
    );
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror family_kids failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror family_kids error');
  }
}

async function mirrorDeleteKid(userId: string, kidId: string): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const { error } = await supabase.from('family_kids').delete().eq('id', kidId);
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror delete family_kids failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror delete family_kids error');
  }
}

async function mirrorSharedBook(userId: string, book: SharedBookAssignment): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const { error } = await supabase.from('family_shared_books').upsert(
      {
        id: book.id,
        family_id: book.familyId,
        parent_user_id: book.parentUserId,
        kid_id: book.kidId,
        book_id: book.bookId,
        book_snapshot: book.bookSnapshot,
        tokens_allocated: book.tokensAllocated,
        reward_goal: book.rewardGoal ?? null,
        reward_stars: book.rewardStars,
        progress_pct: book.progressPct,
        last_quiz_score: book.lastQuizScore ?? null,
        completed_at: book.completedAt ?? null,
        reward_claimed: book.rewardClaimed,
        created_at: book.createdAt,
        updated_at: book.updatedAt,
      },
      { onConflict: 'id' },
    );
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror family_shared_books failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror family_shared_books error');
  }
}

async function mirrorMessage(userId: string, msg: FamilyMessage): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const { error } = await supabase.from('family_messages').insert({
      id: msg.id,
      family_id: msg.familyId,
      kid_id: msg.kidId,
      sender_role: msg.senderRole,
      sender_name: msg.senderName,
      message_type: msg.messageType,
      body: msg.body,
      metadata: msg.metadata ?? {},
      read_by_parent: msg.readByParent,
      read_by_kid: msg.readByKid,
      created_at: msg.createdAt,
    });
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror family_messages failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror family_messages error');
  }
}

async function mirrorTransaction(userId: string, tx: FamilyTokenTransaction): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const { error } = await supabase.from('family_token_transactions').insert({
      id: tx.id,
      family_id: tx.familyId,
      parent_user_id: tx.parentUserId,
      kid_id: tx.kidId ?? null,
      delta: tx.delta,
      tx_type: tx.txType,
      description: tx.description,
      paypal_order_id: tx.paypalOrderId ?? null,
      created_at: tx.createdAt,
    });
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror family_token_transactions failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror family_token_transactions error');
  }
}

async function mirrorReward(userId: string, reward: FamilyReward): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const { error } = await supabase.from('family_rewards').insert({
      id: reward.id,
      family_id: reward.familyId,
      kid_id: reward.kidId,
      parent_user_id: reward.parentUserId,
      title: reward.title,
      stars: reward.stars,
      bonus_tokens: reward.bonusTokens,
      book_title: reward.bookTitle ?? null,
      quiz_score: reward.quizScore ?? null,
      created_at: reward.createdAt,
    });
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror family_rewards failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror family_rewards error');
  }
}

async function mirrorUserFamilyLink(
  userId: string,
  role: 'parent' | 'kid',
  familyId: string,
): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_REGEX.test(userId)) return;
  try {
    const { error } = await supabase
      .from('users')
      .update({ account_role: role, family_id: familyId, updated_at: new Date().toISOString() })
      .eq('id', userId);
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror users family link failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror users family link error');
  }
}

async function mirrorReadReceipt(
  userId: string,
  familyId: string,
  kidId: string,
  readerRole: 'parent' | 'kid',
): Promise<void> {
  const supabase = getCloudSupabase(userId);
  if (!supabase) return;
  try {
    const col = readerRole === 'parent' ? 'read_by_parent' : 'read_by_kid';
    const { error } = await supabase
      .from('family_messages')
      .update({ [col]: true })
      .eq('family_id', familyId)
      .eq('kid_id', kidId);
    if (error) logger.warn({ err: error }, 'FamilyStore: mirror read receipt failed');
  } catch (err) {
    logger.warn({ err }, 'FamilyStore: mirror read receipt error');
  }
}

// ============================================================================
// Snapshot builder
// ============================================================================
function buildEmptySnapshot(): FamilyStateSnapshot {
  return {
    family: null,
    kids: [],
    sharedBooks: [],
    messages: [],
    rewards: [],
    transactions: [],
    tokenPacks: [...TOKEN_PACKS],
    unreadByParent: 0,
    unreadByKid: 0,
    viewerRole: 'none',
  };
}

function buildSnapshot(
  family: FamilyGroup,
  viewerRole: 'parent' | 'kid',
  activeKidId?: string,
): FamilyStateSnapshot {
  const nowMs = Date.now();
  const familyKids = findKidsByFamily(family.id).map((k) => computeKidPresence(k, nowMs));
  const isKidView = viewerRole === 'kid' && Boolean(activeKidId);

  const visibleKids = isKidView
    ? familyKids.filter((k) => k.id === activeKidId)
    : familyKids;

  const visibleBooks = Array.from(sharedBooks.values())
    .filter((b) => b.familyId === family.id && (!isKidView || b.kidId === activeKidId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(cloneSharedBook);

  const visibleMessages = messages
    .filter((m) => m.familyId === family.id && (!isKidView || m.kidId === activeKidId))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(cloneMessage);

  const visibleRewards = rewards
    .filter((r) => r.familyId === family.id && (!isKidView || r.kidId === activeKidId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(cloneReward);

  const visibleTransactions = transactions
    .filter((t) => t.familyId === family.id && (!isKidView || t.kidId === activeKidId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(cloneTx);

  const unreadByParent = messages.filter(
    (m) => m.familyId === family.id && m.senderRole === 'kid' && !m.readByParent,
  ).length;

  const unreadByKid = messages.filter(
    (m) =>
      m.familyId === family.id &&
      (!isKidView || m.kidId === activeKidId) &&
      m.senderRole === 'parent' &&
      !m.readByKid,
  ).length;

  return {
    family: cloneFamily(family),
    kids: visibleKids,
    sharedBooks: visibleBooks,
    messages: visibleMessages,
    rewards: visibleRewards,
    transactions: visibleTransactions,
    tokenPacks: [...TOKEN_PACKS],
    unreadByParent,
    unreadByKid,
    viewerRole,
    activeKidId: isKidView ? activeKidId : undefined,
  };
}

// ============================================================================
// Public Store Operations
// ============================================================================
export interface SetupFamilyKidInput {
  name: string;
  ageBand?: string;
  readingLevel?: string;
}

export interface SetupFamilyInput {
  parentName?: string;
  inviteCode?: string;
  kids: SetupFamilyKidInput[];
}

export async function setupFamily(
  parentUserId: string,
  input: SetupFamilyInput,
): Promise<FamilyStateSnapshot> {
  loadFromDiskIfNeeded();
  if (!parentUserId || typeof parentUserId !== 'string') {
    throw new FamilyStoreError(401, 'UNAUTHORIZED', 'User identity is required.');
  }

  const kidInputs = Array.isArray(input.kids) ? input.kids : [];
  const validKids = kidInputs.map((k) => {
    const name = typeof k?.name === 'string' ? k.name.trim().slice(0, 60) : '';
    if (!name) {
      throw new FamilyStoreError(400, 'INVALID_KID_NAME', 'Each kid profile must have a non-empty name.');
    }
    return {
      name,
      ageBand:
        typeof k.ageBand === 'string' && k.ageBand.trim()
          ? k.ageBand.trim().slice(0, 32)
          : 'kid',
      readingLevel:
        typeof k.readingLevel === 'string' && k.readingLevel.trim()
          ? k.readingLevel.trim().slice(0, 32)
          : 'beginner',
    };
  });

  const now = new Date().toISOString();
  let family = findFamilyByParent(parentUserId);

  const requestedCode =
    typeof input.inviteCode === 'string' && input.inviteCode.trim()
      ? normalizeInviteCode(input.inviteCode)
      : '';

  if (!family) {
    const usableCode =
      requestedCode.length >= 4 &&
      requestedCode.length <= 10 &&
      !isInviteCodeInUse(requestedCode)
        ? requestedCode
        : generateInviteCode();

    family = {
      id: makeId('fam'),
      parentUserId,
      parentName:
        typeof input.parentName === 'string' && input.parentName.trim()
          ? input.parentName.trim().slice(0, 80)
          : 'Parent',
      inviteCode: usableCode,
      tokenBalance: DEFAULT_PARENT_TOKENS,
      createdAt: now,
      updatedAt: now,
    };
    families.set(family.id, family);
  } else {
    if (typeof input.parentName === 'string' && input.parentName.trim()) {
      family.parentName = input.parentName.trim().slice(0, 80);
    }
    if (
      requestedCode.length >= 4 &&
      requestedCode.length <= 10 &&
      (normalizeInviteCode(family.inviteCode) === requestedCode ||
        !isInviteCodeInUse(requestedCode, family.id))
    ) {
      family.inviteCode = requestedCode;
    }
    family.updatedAt = now;
  }

  const existingKids = findKidsByFamily(family.id);
  const existingNames = new Set(existingKids.map((k) => k.name.trim().toLowerCase()));
  let colorIndex = existingKids.length;

  const createdKids: KidProfile[] = [];
  for (const kidInput of validKids) {
    const lowerName = kidInput.name.toLowerCase();
    if (existingNames.has(lowerName)) continue;

    const kid: KidProfile = {
      id: makeId('kid'),
      familyId: family.id,
      parentUserId,
      name: kidInput.name,
      avatarColor: AVATAR_COLOR_PALETTE[colorIndex % AVATAR_COLOR_PALETTE.length],
      ageBand: kidInput.ageBand,
      readingLevel: kidInput.readingLevel,
      inviteCode: generateInviteCode(),
      tokenBalance: DEFAULT_KID_TOKENS,
      rewardStars: 0,
      isOnline: false,
      isReading: false,
      createdAt: now,
      updatedAt: now,
    };
    colorIndex++;
    existingNames.add(lowerName);
    kids.set(kid.id, kid);
    createdKids.push(kid);
  }

  persistToDisk();
  await mirrorFamilyGroup(parentUserId, family);
  await mirrorUserFamilyLink(parentUserId, 'parent', family.id);
  for (const kid of createdKids) {
    await mirrorKidProfile(parentUserId, kid);
  }

  return buildSnapshot(family, 'parent');
}

export async function getFamilyState(
  viewerUserId: string,
  options?: { kidInviteCode?: string; kidId?: string },
): Promise<FamilyStateSnapshot> {
  loadFromDiskIfNeeded();

  // Check if viewer explicitly requests a kid invite code session
  if (options?.kidInviteCode && options.kidInviteCode.trim()) {
    const resolved = resolveKidForInviteCode(options.kidInviteCode, viewerUserId);
    if (!resolved) {
      throw new FamilyStoreError(404, 'INVITE_CODE_NOT_FOUND', 'No kid profile found for that invite code.');
    }
    return buildSnapshot(resolved.family, 'kid', resolved.kid.id);
  }

  // Parent view if this user owns a family
  const ownedFamily = findFamilyByParent(viewerUserId);
  if (ownedFamily) {
    if (options?.kidId) {
      const targetKid = kids.get(options.kidId);
      if (!targetKid || targetKid.familyId !== ownedFamily.id) {
        throw new FamilyStoreError(403, 'FORBIDDEN', 'You do not have access to this kid profile.');
      }
    }
    return buildSnapshot(ownedFamily, 'parent');
  }

  // Kid view if linked to a kid profile
  const linkedKid = options?.kidId
    ? kids.get(options.kidId)
    : findKidByUserId(viewerUserId);

  if (linkedKid) {
    if (options?.kidId && linkedKid.kidUserId !== viewerUserId && linkedKid.parentUserId !== viewerUserId) {
      throw new FamilyStoreError(403, 'FORBIDDEN', 'You do not have access to this family profile.');
    }
    const family = families.get(linkedKid.familyId);
    if (family) {
      return buildSnapshot(family, 'kid', linkedKid.id);
    }
  }

  return buildEmptySnapshot();
}

export async function addKid(
  parentUserId: string,
  input: SetupFamilyKidInput,
): Promise<{ kid: KidProfile; state: FamilyStateSnapshot }> {
  const family = requireParentFamily(parentUserId);
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 60) : '';
  if (!name) {
    throw new FamilyStoreError(400, 'INVALID_KID_NAME', 'Kid name is required.');
  }

  const existingKids = findKidsByFamily(family.id);
  const now = new Date().toISOString();
  const kid: KidProfile = {
    id: makeId('kid'),
    familyId: family.id,
    parentUserId,
    name,
    avatarColor: AVATAR_COLOR_PALETTE[existingKids.length % AVATAR_COLOR_PALETTE.length],
    ageBand:
      typeof input.ageBand === 'string' && input.ageBand.trim()
        ? input.ageBand.trim().slice(0, 32)
        : 'kid',
    readingLevel:
      typeof input.readingLevel === 'string' && input.readingLevel.trim()
        ? input.readingLevel.trim().slice(0, 32)
        : 'beginner',
    inviteCode: generateInviteCode(),
    tokenBalance: DEFAULT_KID_TOKENS,
    rewardStars: 0,
    isOnline: false,
    isReading: false,
    createdAt: now,
    updatedAt: now,
  };

  kids.set(kid.id, kid);
  family.updatedAt = now;
  persistToDisk();
  await mirrorKidProfile(parentUserId, kid);

  return {
    kid: computeKidPresence(kid),
    state: buildSnapshot(family, 'parent'),
  };
}

export async function removeKid(
  parentUserId: string,
  kidId: string,
): Promise<{ removedKidId: string; state: FamilyStateSnapshot }> {
  const { family, kid } = requireParentOwnedKid(parentUserId, kidId);

  kids.delete(kid.id);
  for (const [bookId, sb] of sharedBooks.entries()) {
    if (sb.kidId === kid.id) {
      sharedBooks.delete(bookId);
    }
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].kidId === kid.id) messages.splice(i, 1);
  }
  for (let i = rewards.length - 1; i >= 0; i--) {
    if (rewards[i].kidId === kid.id) rewards.splice(i, 1);
  }

  family.updatedAt = new Date().toISOString();
  persistToDisk();
  await mirrorDeleteKid(parentUserId, kid.id);

  return {
    removedKidId: kid.id,
    state: buildSnapshot(family, 'parent'),
  };
}

export async function joinKidByInviteCode(
  kidUserId: string,
  inviteCode: string,
): Promise<{ kid: KidProfile; family: FamilyGroup; state: FamilyStateSnapshot }> {
  loadFromDiskIfNeeded();
  const normalized = typeof inviteCode === 'string' ? normalizeInviteCode(inviteCode) : '';
  if (!normalized || normalized.length < 4) {
    throw new FamilyStoreError(400, 'INVALID_INVITE_CODE', 'Please enter a valid invite code.');
  }

  const resolved = resolveKidForInviteCode(normalized, kidUserId);
  if (!resolved) {
    throw new FamilyStoreError(404, 'INVITE_CODE_NOT_FOUND', 'No kid invite code matched that code.');
  }
  const { family, kid } = resolved;

  const now = new Date().toISOString();
  kid.kidUserId = kidUserId;
  kid.isOnline = true;
  kid.lastSeenAt = now;
  kid.updatedAt = now;

  persistToDisk();
  await mirrorKidProfile(kidUserId, kid);
  await mirrorUserFamilyLink(kidUserId, 'kid', family.id);

  return {
    kid: computeKidPresence(kid),
    family: cloneFamily(family),
    state: buildSnapshot(family, 'kid', kid.id),
  };
}

export function isPaypalOrderAlreadyRedeemed(paypalOrderId: string): boolean {
  loadFromDiskIfNeeded();
  const clean = paypalOrderId.trim();
  if (!clean) return false;
  return transactions.some((t) => t.paypalOrderId === clean);
}

export async function purchaseTokens(
  parentUserId: string,
  input: { packId: string; paypalOrderId?: string },
): Promise<{
  family: FamilyGroup;
  transaction: FamilyTokenTransaction;
  pack: TokenPack;
}> {
  const family = requireParentFamily(parentUserId);
  const pack = TOKEN_PACKS.find((p) => p.id === input.packId);
  if (!pack) {
    throw new FamilyStoreError(400, 'INVALID_TOKEN_PACK', `Unknown token pack "${input.packId}".`);
  }

  const cleanOrderId =
    typeof input.paypalOrderId === 'string' && input.paypalOrderId.trim()
      ? input.paypalOrderId.trim()
      : undefined;

  if (cleanOrderId && isPaypalOrderAlreadyRedeemed(cleanOrderId)) {
    throw new FamilyStoreError(409, 'ORDER_ALREADY_REDEEMED', 'This PayPal order has already been credited.');
  }

  const now = new Date().toISOString();
  family.tokenBalance += pack.tokens;
  family.updatedAt = now;

  const tx: FamilyTokenTransaction = {
    id: makeId('ftx'),
    familyId: family.id,
    parentUserId,
    delta: pack.tokens,
    txType: 'purchase',
    description: `Purchased ${pack.name} (+${pack.tokens} tokens)`,
    paypalOrderId: cleanOrderId,
    createdAt: now,
  };
  transactions.push(tx);

  persistToDisk();
  await mirrorFamilyGroup(parentUserId, family);
  await mirrorTransaction(parentUserId, tx);

  return {
    family: cloneFamily(family),
    transaction: cloneTx(tx),
    pack,
  };
}

export async function allocateTokensToKid(
  parentUserId: string,
  input: { kidId: string; amount: number; note?: string },
): Promise<{
  family: FamilyGroup;
  kid: KidProfile;
  transaction: FamilyTokenTransaction;
}> {
  const { family, kid } = requireParentOwnedKid(parentUserId, input.kidId);
  const amount = Number(input.amount);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new FamilyStoreError(400, 'INVALID_AMOUNT', 'Token amount must be a positive whole number.');
  }

  if (family.tokenBalance < amount) {
    throw new FamilyStoreError(
      400,
      'INSUFFICIENT_TOKENS',
      `Not enough tokens. You have ${family.tokenBalance}, but tried to send ${amount}.`,
    );
  }

  const now = new Date().toISOString();
  family.tokenBalance -= amount;
  family.updatedAt = now;
  kid.tokenBalance += amount;
  kid.updatedAt = now;

  const note =
    typeof input.note === 'string' && input.note.trim()
      ? input.note.trim().slice(0, 160)
      : undefined;

  const tx: FamilyTokenTransaction = {
    id: makeId('ftx'),
    familyId: family.id,
    parentUserId,
    kidId: kid.id,
    delta: -amount,
    txType: 'allocate_to_kid',
    description: note
      ? `Sent ${amount} token${amount === 1 ? '' : 's'} to ${kid.name}: ${note}`
      : `Sent ${amount} token${amount === 1 ? '' : 's'} to ${kid.name}`,
    createdAt: now,
  };
  transactions.push(tx);

  persistToDisk();
  await mirrorFamilyGroup(parentUserId, family);
  await mirrorKidProfile(parentUserId, kid);
  await mirrorTransaction(parentUserId, tx);

  return {
    family: cloneFamily(family),
    kid: computeKidPresence(kid),
    transaction: cloneTx(tx),
  };
}

export interface ShareBookInput {
  bookSnapshot: BookSnapshot;
  kidIds: string[];
  tokensPerKid?: number;
  rewardGoal?: string;
  rewardStars?: number;
}

export async function shareBookWithKid(
  parentUserId: string,
  input: ShareBookInput,
): Promise<{
  family: FamilyGroup;
  sharedBooks: SharedBookAssignment[];
  messages: FamilyMessage[];
  transactions: FamilyTokenTransaction[];
}> {
  const family = requireParentFamily(parentUserId);
  if (!input.bookSnapshot || typeof input.bookSnapshot !== 'object') {
    throw new FamilyStoreError(400, 'INVALID_BOOK_SNAPSHOT', 'bookSnapshot is required.');
  }

  const title =
    typeof input.bookSnapshot.title === 'string' && input.bookSnapshot.title.trim()
      ? input.bookSnapshot.title.trim()
      : 'Shared Book';

  if (!Array.isArray(input.kidIds) || input.kidIds.length === 0) {
    throw new FamilyStoreError(400, 'NO_KIDS_SELECTED', 'Select at least one kid to share this book with.');
  }

  const uniqueKidIds = Array.from(new Set(input.kidIds.filter((id) => typeof id === 'string' && id.trim())));
  if (uniqueKidIds.length === 0) {
    throw new FamilyStoreError(400, 'NO_KIDS_SELECTED', 'Select at least one valid kid.');
  }

  // Validate ownership of every target kid before mutating balances
  const targetKids: KidProfile[] = uniqueKidIds.map((kidId) => {
    const kid = kids.get(kidId);
    if (!kid) {
      throw new FamilyStoreError(404, 'KID_NOT_FOUND', `Kid profile "${kidId}" not found.`);
    }
    if (kid.familyId !== family.id || kid.parentUserId !== parentUserId) {
      throw new FamilyStoreError(403, 'FORBIDDEN', 'You can only share books with kids in your own family.');
    }
    return kid;
  });

  const tokensPerKid =
    input.tokensPerKid === undefined ? 1 : Number(input.tokensPerKid);
  if (!Number.isInteger(tokensPerKid) || tokensPerKid < 0) {
    throw new FamilyStoreError(400, 'INVALID_TOKENS', 'tokensPerKid must be a non-negative whole number.');
  }

  const totalTokensNeeded = tokensPerKid * targetKids.length;
  if (family.tokenBalance < totalTokensNeeded) {
    throw new FamilyStoreError(
      400,
      'INSUFFICIENT_TOKENS',
      `Not enough tokens. Need ${totalTokensNeeded}, have ${family.tokenBalance}.`,
    );
  }

  const rewardStars =
    input.rewardStars === undefined ? 10 : Math.max(0, Math.round(Number(input.rewardStars) || 0));
  const rewardGoal =
    typeof input.rewardGoal === 'string' && input.rewardGoal.trim()
      ? input.rewardGoal.trim().slice(0, 160)
      : undefined;

  // Preserve all original format metadata, URLs, pages, segments, content, etc.
  const preservedSnapshot: BookSnapshot = {
    ...input.bookSnapshot,
    title,
  };
  const bookId =
    (typeof preservedSnapshot.id === 'string' && preservedSnapshot.id.trim()) ||
    (typeof preservedSnapshot.bookId === 'string' && preservedSnapshot.bookId.trim()) ||
    makeId('book');

  const now = new Date().toISOString();
  if (totalTokensNeeded > 0) {
    family.tokenBalance -= totalTokensNeeded;
  }
  family.updatedAt = now;

  const createdAssignments: SharedBookAssignment[] = [];
  const createdMessages: FamilyMessage[] = [];
  const createdTxs: FamilyTokenTransaction[] = [];

  for (const kid of targetKids) {
    if (tokensPerKid > 0) {
      kid.tokenBalance += tokensPerKid;
      kid.updatedAt = now;

      const tx: FamilyTokenTransaction = {
        id: makeId('ftx'),
        familyId: family.id,
        parentUserId,
        kidId: kid.id,
        delta: -tokensPerKid,
        txType: 'book_unlock',
        description: `Shared "${title}" with ${kid.name} (+${tokensPerKid} token${tokensPerKid === 1 ? '' : 's'})`,
        createdAt: now,
      };
      transactions.push(tx);
      createdTxs.push(tx);
    }

    const assignment: SharedBookAssignment = {
      id: makeId('sbk'),
      familyId: family.id,
      parentUserId,
      kidId: kid.id,
      bookId,
      bookSnapshot: { ...preservedSnapshot },
      tokensAllocated: tokensPerKid,
      rewardGoal,
      rewardStars,
      progressPct: 0,
      rewardClaimed: false,
      createdAt: now,
      updatedAt: now,
    };
    sharedBooks.set(assignment.id, assignment);
    createdAssignments.push(assignment);

    const goalSnippet = rewardGoal ? ` Reward goal: ${rewardGoal}.` : '';
    const msg: FamilyMessage = {
      id: makeId('fmsg'),
      familyId: family.id,
      kidId: kid.id,
      senderRole: 'parent',
      senderName: family.parentName || 'Parent',
      messageType: 'book_share',
      body: `Shared "${title}" with you!${goalSnippet}`,
      metadata: {
        bookId,
        title,
        tokensAllocated: tokensPerKid,
        rewardGoal: rewardGoal ?? null,
        rewardStars,
        sharedBookId: assignment.id,
      },
      readByParent: true,
      readByKid: false,
      createdAt: now,
    };
    messages.push(msg);
    createdMessages.push(msg);
  }

  persistToDisk();
  await mirrorFamilyGroup(parentUserId, family);
  for (const kid of targetKids) await mirrorKidProfile(parentUserId, kid);
  for (const assignment of createdAssignments) await mirrorSharedBook(parentUserId, assignment);
  for (const tx of createdTxs) await mirrorTransaction(parentUserId, tx);
  for (const msg of createdMessages) await mirrorMessage(parentUserId, msg);

  return {
    family: cloneFamily(family),
    sharedBooks: createdAssignments.map(cloneSharedBook),
    messages: createdMessages.map(cloneMessage),
    transactions: createdTxs.map(cloneTx),
  };
}

export async function updateSharedBookProgress(
  viewerUserId: string,
  sharedBookId: string,
  input: {
    progressPct: number;
    quizScore?: number;
    completed?: boolean;
    kidId?: string;
    kidInviteCode?: string;
  },
): Promise<{ sharedBook: SharedBookAssignment; message?: FamilyMessage }> {
  loadFromDiskIfNeeded();
  const assignment = sharedBooks.get(sharedBookId);
  if (!assignment) {
    throw new FamilyStoreError(404, 'SHARED_BOOK_NOT_FOUND', 'Shared book assignment not found.');
  }

  const kid = kids.get(assignment.kidId);
  if (!kid) {
    throw new FamilyStoreError(404, 'KID_NOT_FOUND', 'Kid profile for this book was not found.');
  }

  const isParent = assignment.parentUserId === viewerUserId;
  const isLinkedKid = kid.kidUserId === viewerUserId;
  const matchesInviteCode = Boolean(
    input.kidInviteCode &&
      normalizeInviteCode(input.kidInviteCode) === normalizeInviteCode(kid.inviteCode),
  );
  const isAuthorizedKidId = Boolean(input.kidId && input.kidId === kid.id && (isLinkedKid || matchesInviteCode));

  if (!isParent && !isLinkedKid && !matchesInviteCode && !isAuthorizedKidId) {
    throw new FamilyStoreError(403, 'FORBIDDEN', 'You do not have permission to update this shared book.');
  }

  const rawPct = Number(input.progressPct);
  if (!Number.isFinite(rawPct)) {
    throw new FamilyStoreError(400, 'INVALID_PROGRESS', 'progressPct must be a number between 0 and 100.');
  }
  let nextPct = Math.max(0, Math.min(100, Math.round(rawPct)));

  let validatedQuizScore: number | undefined;
  if (input.quizScore !== undefined) {
    const scoreNum = Number(input.quizScore);
    if (!Number.isFinite(scoreNum) || scoreNum < 0 || scoreNum > 100) {
      throw new FamilyStoreError(400, 'INVALID_QUIZ_SCORE', 'quizScore must be between 0 and 100.');
    }
    validatedQuizScore = Math.round(scoreNum);
    assignment.lastQuizScore = validatedQuizScore;
  }

  const now = new Date().toISOString();
  const isCompleted = Boolean(input.completed || nextPct >= 100);
  if (isCompleted) {
    nextPct = 100;
    if (!assignment.completedAt) {
      assignment.completedAt = now;
    }
  }
  assignment.progressPct = Math.max(assignment.progressPct, nextPct);
  assignment.updatedAt = now;

  let createdMsg: FamilyMessage | undefined;
  if (validatedQuizScore !== undefined || input.completed === true) {
    const title = assignment.bookSnapshot.title || 'Book';
    const body =
      validatedQuizScore !== undefined
        ? `${kid.name} scored ${validatedQuizScore}% on "${title}"${isCompleted ? ' and finished the book!' : '!'}`
        : `${kid.name} finished reading "${title}"!`;

    createdMsg = {
      id: makeId('fmsg'),
      familyId: assignment.familyId,
      kidId: kid.id,
      senderRole: 'kid',
      senderName: kid.name,
      messageType: 'quiz_update',
      body,
      metadata: {
        sharedBookId: assignment.id,
        bookId: assignment.bookId,
        title,
        quizScore: validatedQuizScore ?? assignment.lastQuizScore ?? null,
        progressPct: assignment.progressPct,
        completed: isCompleted,
      },
      readByParent: false,
      readByKid: true,
      createdAt: now,
    };
    messages.push(createdMsg);
  }

  persistToDisk();
  await mirrorSharedBook(viewerUserId, assignment);
  if (createdMsg) {
    await mirrorMessage(viewerUserId, createdMsg);
  }

  return {
    sharedBook: cloneSharedBook(assignment),
    message: createdMsg ? cloneMessage(createdMsg) : undefined,
  };
}

function authorizeFamilyMember(
  viewerUserId: string,
  targetKidId: string,
  kidInviteCode?: string,
): { family: FamilyGroup; kid: KidProfile; role: 'parent' | 'kid' } {
  loadFromDiskIfNeeded();
  const kid = kids.get(targetKidId);
  if (!kid) {
    throw new FamilyStoreError(404, 'KID_NOT_FOUND', 'Kid profile not found.');
  }
  const family = families.get(kid.familyId);
  if (!family) {
    throw new FamilyStoreError(404, 'FAMILY_NOT_FOUND', 'Family group not found.');
  }

  if (family.parentUserId === viewerUserId) {
    return { family, kid, role: 'parent' };
  }
  if (kid.kidUserId === viewerUserId) {
    return { family, kid, role: 'kid' };
  }
  if (
    kidInviteCode &&
    normalizeInviteCode(kidInviteCode) === normalizeInviteCode(kid.inviteCode)
  ) {
    return { family, kid, role: 'kid' };
  }

  throw new FamilyStoreError(403, 'FORBIDDEN', 'You do not belong to this family.');
}

export async function listMessages(
  viewerUserId: string,
  options?: { kidId?: string; kidInviteCode?: string },
): Promise<FamilyMessage[]> {
  loadFromDiskIfNeeded();

  if (options?.kidInviteCode) {
    const kid = findKidByInviteCode(options.kidInviteCode);
    if (!kid) {
      throw new FamilyStoreError(404, 'INVITE_CODE_NOT_FOUND', 'Kid invite code not found.');
    }
    if (options.kidId && options.kidId !== kid.id) {
      throw new FamilyStoreError(403, 'FORBIDDEN', 'You can only read messages for your own profile.');
    }
    return messages
      .filter((m) => m.familyId === kid.familyId && m.kidId === kid.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(cloneMessage);
  }

  const ownedFamily = findFamilyByParent(viewerUserId);
  if (ownedFamily) {
    if (options?.kidId) {
      const targetKid = kids.get(options.kidId);
      if (!targetKid || targetKid.familyId !== ownedFamily.id) {
        throw new FamilyStoreError(403, 'FORBIDDEN', 'You do not have access to this kid thread.');
      }
      return messages
        .filter((m) => m.familyId === ownedFamily.id && m.kidId === targetKid.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(cloneMessage);
    }
    return messages
      .filter((m) => m.familyId === ownedFamily.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(cloneMessage);
  }

  const linkedKid = findKidByUserId(viewerUserId);
  if (linkedKid) {
    if (options?.kidId && options.kidId !== linkedKid.id) {
      throw new FamilyStoreError(403, 'FORBIDDEN', 'You can only read your own message thread.');
    }
    return messages
      .filter((m) => m.familyId === linkedKid.familyId && m.kidId === linkedKid.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(cloneMessage);
  }

  if (options?.kidId) {
    throw new FamilyStoreError(403, 'FORBIDDEN', 'You do not have access to this message thread.');
  }

  return [];
}

export async function sendFamilyMessage(
  viewerUserId: string,
  input: {
    kidId: string;
    senderRole?: FamilySenderRole;
    senderName: string;
    body: string;
    messageType?: FamilyMessageType;
    metadata?: Record<string, unknown>;
    kidInviteCode?: string;
  },
): Promise<FamilyMessage> {
  const { family, kid, role } = authorizeFamilyMember(
    viewerUserId,
    input.kidId,
    input.kidInviteCode,
  );

  const trimmedBody = typeof input.body === 'string' ? input.body.trim() : '';
  if (!trimmedBody || trimmedBody.length > 1000) {
    throw new FamilyStoreError(
      400,
      'INVALID_MESSAGE_BODY',
      'Message body must be between 1 and 1000 characters.',
    );
  }

  const senderRole: FamilySenderRole =
    input.senderRole === 'parent' || input.senderRole === 'kid' ? input.senderRole : role;
  if (senderRole === 'parent' && role !== 'parent') {
    throw new FamilyStoreError(403, 'FORBIDDEN', 'Only the parent account can send messages as parent.');
  }

  const validTypes: FamilyMessageType[] = ['text', 'reward', 'book_share', 'quiz_update'];
  const messageType: FamilyMessageType =
    input.messageType && validTypes.includes(input.messageType) ? input.messageType : 'text';

  const fallbackName = senderRole === 'parent' ? family.parentName || 'Parent' : kid.name;
  const senderName =
    typeof input.senderName === 'string' && input.senderName.trim()
      ? input.senderName.trim().slice(0, 60)
      : fallbackName;

  const msg: FamilyMessage = {
    id: makeId('fmsg'),
    familyId: family.id,
    kidId: kid.id,
    senderRole,
    senderName,
    messageType,
    body: trimmedBody,
    metadata:
      input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
        ? { ...input.metadata }
        : undefined,
    readByParent: senderRole === 'parent',
    readByKid: senderRole === 'kid',
    createdAt: new Date().toISOString(),
  };

  messages.push(msg);
  persistToDisk();
  await mirrorMessage(viewerUserId, msg);

  return cloneMessage(msg);
}

export async function markMessagesRead(
  viewerUserId: string,
  input: { kidId: string; readerRole: 'parent' | 'kid'; kidInviteCode?: string },
): Promise<{ updatedCount: number }> {
  const { family, kid, role } = authorizeFamilyMember(
    viewerUserId,
    input.kidId,
    input.kidInviteCode,
  );

  const readerRole: 'parent' | 'kid' =
    input.readerRole === 'parent' || input.readerRole === 'kid' ? input.readerRole : role;

  if (readerRole === 'parent' && role !== 'parent') {
    throw new FamilyStoreError(403, 'FORBIDDEN', 'Only the parent can mark messages read as parent.');
  }

  let updatedCount = 0;
  for (const msg of messages) {
    if (msg.familyId !== family.id || msg.kidId !== kid.id) continue;
    if (readerRole === 'parent' && !msg.readByParent) {
      msg.readByParent = true;
      updatedCount++;
    } else if (readerRole === 'kid' && !msg.readByKid) {
      msg.readByKid = true;
      updatedCount++;
    }
  }

  if (updatedCount > 0) {
    persistToDisk();
    await mirrorReadReceipt(viewerUserId, family.id, kid.id, readerRole);
  }

  return { updatedCount };
}

export async function heartbeatKidPresence(
  viewerUserId: string,
  input: {
    kidId: string;
    isOnline: boolean;
    isReading: boolean;
    bookId?: string;
    bookTitle?: string;
    currentPage?: number;
    kidInviteCode?: string;
    lastSeenAt?: string;
  },
): Promise<KidProfile> {
  const { kid } = authorizeFamilyMember(viewerUserId, input.kidId, input.kidInviteCode);

  const now = input.lastSeenAt && Number.isFinite(Date.parse(input.lastSeenAt))
    ? input.lastSeenAt
    : new Date().toISOString();

  kid.isOnline = Boolean(input.isOnline);
  kid.isReading = Boolean(input.isOnline && input.isReading);
  kid.lastSeenAt = now;
  kid.updatedAt = now;

  if (kid.isReading) {
    if (typeof input.bookId === 'string') kid.currentBookId = input.bookId;
    if (typeof input.bookTitle === 'string') kid.currentBookTitle = input.bookTitle.slice(0, 120);
    if (typeof input.currentPage === 'number' && Number.isFinite(input.currentPage)) {
      kid.currentPage = Math.max(1, Math.round(input.currentPage));
    }
  } else if (!input.isReading) {
    kid.currentBookId = undefined;
    kid.currentBookTitle = undefined;
    kid.currentPage = undefined;
  }

  persistToDisk();
  await mirrorKidProfile(viewerUserId, kid);

  return computeKidPresence(kid);
}

export async function sendRewardToKid(
  parentUserId: string,
  input: {
    kidId: string;
    title: string;
    stars?: number;
    bonusTokens?: number;
    bookTitle?: string;
    quizScore?: number;
    sharedBookId?: string;
  },
): Promise<{
  family: FamilyGroup;
  kid: KidProfile;
  reward: FamilyReward;
  message: FamilyMessage;
  transaction?: FamilyTokenTransaction;
}> {
  const { family, kid } = requireParentOwnedKid(parentUserId, input.kidId);

  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 160) : '';
  if (!title) {
    throw new FamilyStoreError(400, 'INVALID_REWARD_TITLE', 'Reward title is required.');
  }

  const stars =
    input.stars === undefined ? 10 : Math.round(Number(input.stars));
  if (!Number.isFinite(stars) || stars < 0) {
    throw new FamilyStoreError(400, 'INVALID_STARS', 'stars must be a non-negative integer.');
  }

  const bonusTokens =
    input.bonusTokens === undefined ? 0 : Math.round(Number(input.bonusTokens));
  if (!Number.isFinite(bonusTokens) || bonusTokens < 0) {
    throw new FamilyStoreError(400, 'INVALID_BONUS_TOKENS', 'bonusTokens must be a non-negative integer.');
  }

  if (bonusTokens > 0 && family.tokenBalance < bonusTokens) {
    throw new FamilyStoreError(
      400,
      'INSUFFICIENT_TOKENS',
      `Not enough tokens for reward bonus. Have ${family.tokenBalance}, need ${bonusTokens}.`,
    );
  }

  let matchedBook: SharedBookAssignment | undefined;
  if (input.sharedBookId) {
    const sb = sharedBooks.get(input.sharedBookId);
    if (sb && sb.familyId === family.id && sb.kidId === kid.id) {
      matchedBook = sb;
    }
  }

  const now = new Date().toISOString();
  let createdTx: FamilyTokenTransaction | undefined;

  if (bonusTokens > 0) {
    family.tokenBalance -= bonusTokens;
    kid.tokenBalance += bonusTokens;
    createdTx = {
      id: makeId('ftx'),
      familyId: family.id,
      parentUserId,
      kidId: kid.id,
      delta: -bonusTokens,
      txType: 'reward_bonus',
      description: `Reward bonus for ${kid.name}: ${title} (+${bonusTokens} token${bonusTokens === 1 ? '' : 's'})`,
      createdAt: now,
    };
    transactions.push(createdTx);
  }

  family.updatedAt = now;
  kid.rewardStars += stars;
  kid.updatedAt = now;

  if (matchedBook) {
    matchedBook.rewardClaimed = true;
    matchedBook.updatedAt = now;
  }

  const bookTitle =
    typeof input.bookTitle === 'string' && input.bookTitle.trim()
      ? input.bookTitle.trim().slice(0, 120)
      : matchedBook?.bookSnapshot.title;

  const quizScore =
    typeof input.quizScore === 'number' && Number.isFinite(input.quizScore)
      ? Math.round(input.quizScore)
      : matchedBook?.lastQuizScore;

  const reward: FamilyReward = {
    id: makeId('rew'),
    familyId: family.id,
    kidId: kid.id,
    parentUserId,
    title,
    stars,
    bonusTokens,
    bookTitle,
    quizScore,
    createdAt: now,
  };
  rewards.push(reward);

  const bonusSnippet =
    bonusTokens > 0 ? ` +${bonusTokens} bonus token${bonusTokens === 1 ? '' : 's'}!` : '';
  const msg: FamilyMessage = {
    id: makeId('fmsg'),
    familyId: family.id,
    kidId: kid.id,
    senderRole: 'parent',
    senderName: family.parentName || 'Parent',
    messageType: 'reward',
    body: `You earned a reward: ${title} (+${stars} stars)${bonusSnippet}`,
    metadata: {
      rewardId: reward.id,
      title,
      stars,
      bonusTokens,
      bookTitle: bookTitle ?? null,
      quizScore: quizScore ?? null,
      sharedBookId: matchedBook?.id ?? null,
    },
    readByParent: true,
    readByKid: false,
    createdAt: now,
  };
  messages.push(msg);

  persistToDisk();
  await mirrorFamilyGroup(parentUserId, family);
  await mirrorKidProfile(parentUserId, kid);
  if (matchedBook) await mirrorSharedBook(parentUserId, matchedBook);
  if (createdTx) await mirrorTransaction(parentUserId, createdTx);
  await mirrorReward(parentUserId, reward);
  await mirrorMessage(parentUserId, msg);

  return {
    family: cloneFamily(family),
    kid: computeKidPresence(kid),
    reward: cloneReward(reward),
    message: cloneMessage(msg),
    transaction: createdTx ? cloneTx(createdTx) : undefined,
  };
}

export function isBookReferencedInFamily(bookId: string): boolean {
  loadFromDiskIfNeeded();
  if (!bookId) return false;
  for (const sb of sharedBooks.values()) {
    if (sb.bookId === bookId || sb.bookSnapshot?.id === bookId) return true;
  }
  return false;
}

export function resetFamilyStoreForTests(): void {
  families.clear();
  kids.clear();
  sharedBooks.clear();
  messages.length = 0;
  transactions.length = 0;
  rewards.length = 0;
  loadedFromDisk = true;
}
