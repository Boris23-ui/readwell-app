import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform, Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from './AuthContext';
import { useApp } from './CloudAppContext';
import { supabase, isSupabaseConfigured } from '@/utils/supabase';
import { userStorageKey } from '@/utils/safeStorage';
import {
  fetchFamilyState,
  setupFamilyApi,
  addFamilyKidApi,
  removeFamilyKidApi,
  joinFamilyAsKidApi,
  createFamilyTokenOrderApi,
  purchaseFamilyTokensApi,
  allocateFamilyTokensApi,
  shareBookWithKidsApi,
  reportSharedBookProgressApi,
  sendKidPresenceApi,
  sendFamilyMessageApi,
  markFamilyMessagesReadApi,
  sendFamilyRewardApi,
} from '@/utils/api';
import type {
  AccountRole,
  Book,
  FamilyGroup,
  FamilyMessage,
  FamilyReward,
  FamilyStateSnapshot,
  FamilyTokenPack,
  FamilyTokenTransaction,
  KidProfile,
  PendingParentSetup,
  SharedBookAssignment,
} from '@/types';

export const PENDING_PARENT_SETUP_KEY = '@readwell/pending-parent-setup';
export const PENDING_KID_INVITE_KEY = '@readwell/pending-kid-invite';
export const PENDING_ROLE_SELECTION_KEY = '@readwell/pending-role-selection';
const FAMILY_STATE_CACHE_BASE = '@readwell/family-state';

export interface ResolveEffectiveRoleInput {
  activeKidPreviewId: string | null;
  pendingRole?: AccountRole | null;
  accountRole?: AccountRole | null;
  viewerRole?: FamilyStateSnapshot['viewerRole'] | null;
  hasFamily: boolean;
  userId: string;
}

export function resolveEffectiveRole(input: ResolveEffectiveRoleInput): AccountRole {
  if (input.activeKidPreviewId) return 'kid';
  if (
    input.pendingRole === 'individual' ||
    input.pendingRole === 'parent' ||
    input.pendingRole === 'kid'
  ) {
    return input.pendingRole;
  }
  if (input.accountRole === 'individual') return 'individual';
  if (input.accountRole === 'kid') return 'kid';
  if (input.accountRole === 'parent') return 'parent';
  if (input.userId !== 'guest_user' && input.hasFamily) {
    return input.viewerRole === 'kid' ? 'kid' : 'parent';
  }
  return 'individual';
}

const KID_AVATAR_COLORS = [
  '#CF6D4D',
  '#6A9862',
  '#52789F',
  '#B98F2F',
  '#8B5CF6',
  '#DB2777',
];

const DEFAULT_TOKEN_PACKS: FamilyTokenPack[] = [
  {
    id: 'starter_15',
    name: 'Starter Pack',
    tokens: 15,
    priceUsd: 2.99,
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

const EMPTY_FAMILY_STATE: FamilyStateSnapshot = {
  family: null,
  kids: [],
  sharedBooks: [],
  messages: [],
  rewards: [],
  transactions: [],
  tokenPacks: DEFAULT_TOKEN_PACKS,
  unreadByParent: 0,
  unreadByKid: 0,
  viewerRole: 'individual',
  activeKidId: null,
};

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateLocalInviteCode(length = 6): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export function buildFamilyShareMessage(
  inviteCode: string,
  parentName?: string,
  kidNames?: string[],
): string {
  const code = (inviteCode || '').trim().toUpperCase();
  const origin =
    Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://readwell.app';
  const link = `${origin}/login?invite=${encodeURIComponent(code)}`;
  const who = parentName?.trim() ? `${parentName.trim()}'s` : 'our';
  const cleanKids = (kidNames || []).map((n) => n.trim()).filter(Boolean);
  const kidLine =
    cleanKids.length === 1
      ? ` for ${cleanKids[0]}`
      : cleanKids.length > 1
      ? ` for ${cleanKids.join(', ')}`
      : '';
  return `Join ${who} Lire Family${kidLine}! Open ${link} or enter code: ${code}`;
}

export async function savePendingParentSetup(setup: PendingParentSetup): Promise<void> {
  await AsyncStorage.setItem(PENDING_PARENT_SETUP_KEY, JSON.stringify(setup));
}

export async function loadPendingParentSetup(): Promise<PendingParentSetup | null> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_PARENT_SETUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.role !== 'parent') return null;
    if (typeof parsed.inviteCode !== 'string' || !parsed.inviteCode.trim()) return null;
    if (!Array.isArray(parsed.kids)) return null;
    return parsed as PendingParentSetup;
  } catch {
    return null;
  }
}

export async function clearPendingParentSetup(): Promise<void> {
  await AsyncStorage.removeItem(PENDING_PARENT_SETUP_KEY);
}

export interface ShareInviteResult {
  shared: boolean;
  method: 'native' | 'web' | 'clipboard' | 'none';
  message: string;
}

export interface FamilyContextValue {
  family: FamilyGroup | null;
  kids: KidProfile[];
  sharedBooks: SharedBookAssignment[];
  messages: FamilyMessage[];
  rewards: FamilyReward[];
  transactions: FamilyTokenTransaction[];
  tokenPacks: FamilyTokenPack[];
  unreadByParent: number;
  unreadByKid: number;
  unreadCount: number;
  effectiveRole: AccountRole;
  activeKidId: string | null;
  activeKidPreviewId: string | null;
  activeKidProfile: KidProfile | null;
  isLoading: boolean;
  isRefreshing: boolean;
  lastError: string | null;
  refreshFamily: (opts?: { silent?: boolean }) => Promise<FamilyStateSnapshot | null>;
  setupParentFamily: (payload: {
    parentName?: string;
    inviteCode?: string;
    kids: Array<{ name: string; ageBand?: string; readingLevel?: string }>;
  }) => Promise<FamilyStateSnapshot>;
  addKid: (payload: {
    name: string;
    ageBand?: string;
    readingLevel?: string;
  }) => Promise<KidProfile | null>;
  removeKid: (kidId: string) => Promise<void>;
  joinAsKid: (inviteCode: string) => Promise<{ kid: KidProfile; family: FamilyGroup }>;
  startTokenCheckout: (
    packId: string,
    opts?: { returnUrl?: string; cancelUrl?: string },
  ) => Promise<
    | { mode: 'sandbox'; pack: FamilyTokenPack }
    | { mode: 'paypal'; orderId: string; status: string; approvalUrl: string; pack: FamilyTokenPack }
  >;
  purchaseTokens: (payload: { packId: string; paypalOrderId?: string }) => Promise<void>;
  allocateTokens: (payload: { kidId: string; amount: number; note?: string }) => Promise<void>;
  shareBookWithKids: (payload: {
    bookSnapshot: Book;
    kidIds: string[];
    tokensPerKid?: number;
    rewardGoal?: string;
    rewardStars?: number;
  }) => Promise<void>;
  reportReadingProgress: (
    sharedBookId: string,
    payload: { progressPct: number; quizScore?: number; completed?: boolean; kidId?: string },
  ) => Promise<void>;
  sendPresenceHeartbeat: (payload: {
    kidId?: string;
    isOnline: boolean;
    isReading: boolean;
    bookId?: string;
    bookTitle?: string;
    currentPage?: number;
  }) => Promise<void>;
  sendMessage: (payload: {
    kidId: string;
    body: string;
    senderRole?: 'parent' | 'kid';
    senderName?: string;
    messageType?: FamilyMessage['messageType'];
    metadata?: Record<string, any>;
  }) => Promise<FamilyMessage | null>;
  markThreadRead: (kidId: string, readerRole?: 'parent' | 'kid') => Promise<void>;
  sendReward: (payload: {
    kidId: string;
    title: string;
    stars?: number;
    bonusTokens?: number;
    bookTitle?: string;
    quizScore?: number;
    sharedBookId?: string;
  }) => Promise<void>;
  enterKidMode: (kidId: string) => void;
  exitKidMode: () => void;
  switchToParentMode: () => Promise<void>;
  switchToIndividualMode: () => Promise<void>;
  shareInvite: (
    kid?: KidProfile,
    override?: { inviteCode?: string; parentName?: string; kidNames?: string[] },
  ) => Promise<ShareInviteResult>;
}

const FamilyContext = createContext<FamilyContextValue | null>(null);

function isNetworkUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string; message?: string };
  if (e.status === 0 || e.code === 'NETWORK_ERROR') return true;
  if (typeof e.message === 'string' && /network request failed|failed to fetch|load failed/i.test(e.message)) {
    return true;
  }
  return false;
}

function normalizeSnapshot(raw: Partial<FamilyStateSnapshot> | null | undefined): FamilyStateSnapshot {
  if (!raw || typeof raw !== 'object') return EMPTY_FAMILY_STATE;
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  const unreadByParent =
    typeof raw.unreadByParent === 'number'
      ? raw.unreadByParent
      : messages.filter((m) => m.senderRole === 'kid' && !m.readByParent).length;
  const unreadByKid =
    typeof raw.unreadByKid === 'number'
      ? raw.unreadByKid
      : messages.filter((m) => m.senderRole === 'parent' && !m.readByKid).length;

  return {
    family: raw.family ?? null,
    kids: Array.isArray(raw.kids) ? raw.kids : [],
    sharedBooks: Array.isArray(raw.sharedBooks) ? raw.sharedBooks : [],
    messages,
    rewards: Array.isArray(raw.rewards) ? raw.rewards : [],
    transactions: Array.isArray(raw.transactions) ? raw.transactions : [],
    tokenPacks:
      Array.isArray(raw.tokenPacks) && raw.tokenPacks.length > 0
        ? raw.tokenPacks
        : DEFAULT_TOKEN_PACKS,
    unreadByParent,
    unreadByKid,
    viewerRole: raw.viewerRole || 'individual',
    activeKidId: raw.activeKidId ?? null,
  };
}

function upsertById<T extends { id: string }>(list: T[], item: T, prepend = false): T[] {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx >= 0) {
    const next = list.slice();
    next[idx] = item;
    return next;
  }
  return prepend ? [item, ...list] : [...list, item];
}

function mergeMutationSnapshot(prev: FamilyStateSnapshot, raw: any): FamilyStateSnapshot {
  if (!raw || typeof raw !== 'object') return prev;
  if (Array.isArray(raw.kids)) {
    return normalizeSnapshot(raw as Partial<FamilyStateSnapshot>);
  }

  let kids = prev.kids;
  if (raw.kid && typeof raw.kid === 'object' && typeof raw.kid.id === 'string') {
    kids = upsertById(kids, raw.kid as KidProfile, false);
  }

  let sharedBooks = prev.sharedBooks;
  if (Array.isArray(raw.sharedBooks)) {
    for (const sb of raw.sharedBooks) {
      if (sb && typeof sb.id === 'string') {
        sharedBooks = upsertById(sharedBooks, sb as SharedBookAssignment, true);
      }
    }
  } else if (raw.sharedBook && typeof raw.sharedBook === 'object' && typeof raw.sharedBook.id === 'string') {
    sharedBooks = upsertById(sharedBooks, raw.sharedBook as SharedBookAssignment, true);
  }

  let messages = prev.messages;
  if (Array.isArray(raw.messages)) {
    for (const m of raw.messages) {
      if (m && typeof m.id === 'string') {
        messages = upsertById(messages, m as FamilyMessage, false);
      }
    }
  } else if (raw.message && typeof raw.message === 'object' && typeof raw.message.id === 'string') {
    messages = upsertById(messages, raw.message as FamilyMessage, false);
  }

  let rewards = prev.rewards;
  if (Array.isArray(raw.rewards)) {
    for (const r of raw.rewards) {
      if (r && typeof r.id === 'string') {
        rewards = upsertById(rewards, r as FamilyReward, true);
      }
    }
  } else if (raw.reward && typeof raw.reward === 'object' && typeof raw.reward.id === 'string') {
    rewards = upsertById(rewards, raw.reward as FamilyReward, true);
  }

  let transactions = prev.transactions;
  if (Array.isArray(raw.transactions)) {
    for (const tx of raw.transactions) {
      if (tx && typeof tx.id === 'string') {
        transactions = upsertById(transactions, tx as FamilyTokenTransaction, true);
      }
    }
  } else if (raw.transaction && typeof raw.transaction === 'object' && typeof raw.transaction.id === 'string') {
    transactions = upsertById(transactions, raw.transaction as FamilyTokenTransaction, true);
  }

  const unreadByParent = messages.filter((m) => m.senderRole === 'kid' && !m.readByParent).length;
  const unreadByKid = messages.filter((m) => m.senderRole === 'parent' && !m.readByKid).length;

  return {
    ...prev,
    family: raw.family && typeof raw.family === 'object' ? (raw.family as FamilyGroup) : prev.family,
    kids,
    sharedBooks,
    messages,
    rewards,
    transactions,
    tokenPacks:
      Array.isArray(raw.tokenPacks) && raw.tokenPacks.length > 0 ? raw.tokenPacks : prev.tokenPacks,
    unreadByParent,
    unreadByKid,
  };
}

function buildOfflineParentState(
  userId: string,
  payload: {
    parentName?: string;
    inviteCode?: string;
    kids: Array<{ name: string; ageBand?: string; readingLevel?: string }>;
  },
  existing?: FamilyStateSnapshot | null,
): FamilyStateSnapshot {
  const now = new Date().toISOString();
  const familyId = existing?.family?.id || `local-fam-${userId}`;
  const inviteCode = (payload.inviteCode || existing?.family?.inviteCode || generateLocalInviteCode())
    .trim()
    .toUpperCase();
  const parentName = payload.parentName?.trim() || existing?.family?.parentName || 'Parent';

  const family: FamilyGroup = {
    id: familyId,
    parentUserId: userId,
    parentName,
    inviteCode,
    tokenBalance: existing?.family?.tokenBalance ?? 50,
    createdAt: existing?.family?.createdAt || now,
    updatedAt: now,
  };

  const cleanKids = payload.kids
    .map((k) => ({
      name: k.name.trim(),
      ageBand: k.ageBand || '8-12',
      readingLevel: k.readingLevel || 'beginner',
    }))
    .filter((k) => k.name.length > 0);

  const kids: KidProfile[] =
    cleanKids.length > 0
      ? cleanKids.map((k, idx) => {
          const prev = existing?.kids?.[idx];
          return {
            id: prev?.id || `local-kid-${Date.now()}-${idx}`,
            familyId,
            parentUserId: userId,
            kidUserId: prev?.kidUserId ?? null,
            name: k.name,
            avatarColor: prev?.avatarColor || KID_AVATAR_COLORS[idx % KID_AVATAR_COLORS.length],
            ageBand: k.ageBand,
            readingLevel: k.readingLevel,
            inviteCode: prev?.inviteCode || generateLocalInviteCode(),
            tokenBalance: prev?.tokenBalance ?? 0,
            rewardStars: prev?.rewardStars ?? 0,
            isOnline: false,
            isReading: false,
            currentBookId: null,
            currentBookTitle: null,
            currentPage: null,
            lastSeenAt: null,
            createdAt: prev?.createdAt || now,
            updatedAt: now,
          };
        })
      : existing?.kids || [];

  return {
    ...(existing || EMPTY_FAMILY_STATE),
    family,
    kids,
    viewerRole: 'parent',
    tokenPacks: existing?.tokenPacks?.length ? existing.tokenPacks : DEFAULT_TOKEN_PACKS,
  };
}

export function buildBookFromSnapshot(assignment: SharedBookAssignment): Book | null {
  const snap = assignment.bookSnapshot;
  if (!snap || typeof snap.id !== 'string' || !snap.id.trim()) return null;
  const title = typeof snap.title === 'string' && snap.title.trim() ? snap.title.trim() : 'Shared Book';
  const segments =
    Array.isArray(snap.segments) && snap.segments.length > 0
      ? snap.segments
      : snap.content
      ? [{ index: 0, paragraphs: snap.content.split(/\n{2,}/).filter(Boolean) }]
      : [];
  const hasPages = Array.isArray(snap.pages) && snap.pages.length > 0;
  if (segments.length === 0 && !hasPages) return null;

  return {
    id: snap.id.trim(),
    title,
    author: typeof snap.author === 'string' && snap.author.trim() ? snap.author.trim() : 'Shared by Parent',
    content:
      typeof snap.content === 'string'
        ? snap.content
        : segments.flatMap((s) => s.paragraphs || []).join('\n\n'),
    segments,
    status: assignment.completedAt ? 'finished' : 'in_progress',
    createdAt: snap.createdAt || assignment.createdAt || new Date().toISOString(),
    wordCount:
      typeof snap.wordCount === 'number' && Number.isFinite(snap.wordCount)
        ? snap.wordCount
        : (snap.content || '').split(/\s+/).filter(Boolean).length,
    currentSegmentIndex: typeof snap.currentSegmentIndex === 'number' ? snap.currentSegmentIndex : 0,
    coverColor: typeof snap.coverColor === 'string' && snap.coverColor ? snap.coverColor : '#CF6D4D',
    complexityIndex: snap.complexityIndex,
    sourceType: snap.sourceType === 'pdf' ? 'pdf' : 'text',
    pages: hasPages ? snap.pages : undefined,
    ocrUsed: snap.ocrUsed,
    originalFileUrl: snap.originalFileUrl,
    originalFileName: snap.originalFileName,
    originalMimeType: snap.originalMimeType,
    originalFormat: snap.originalFormat,
    originalContent: snap.originalContent,
    bookmarks: snap.bookmarks,
    highlights: snap.highlights,
  };
}

export function FamilyProvider({ children }: { children: React.ReactNode }) {
  const { user, isGuest, loading: authLoading } = useAuth();
  const { profile, books, updateProfile, addBook, isLoading: appLoading } = useApp();

  const userId = user?.uid || 'guest_user';
  const cacheKey = useMemo(() => userStorageKey(FAMILY_STATE_CACHE_BASE, userId), [userId]);

  const [state, setState] = useState<FamilyStateSnapshot>(EMPTY_FAMILY_STATE);
  const [activeKidPreviewId, setActiveKidPreviewId] = useState<string | null>(null);
  const [pendingRole, setPendingRole] = useState<AccountRole | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const applyingPendingRef = useRef(false);
  const syncedBookIdsRef = useRef<Set<string>>(new Set());
  const stateRef = useRef<FamilyStateSnapshot>(EMPTY_FAMILY_STATE);
  const booksRef = useRef<Book[]>(books);

  stateRef.current = state;
  booksRef.current = books;

  const persistSnapshot = useCallback(
    async (next: FamilyStateSnapshot) => {
      setState(next);
      try {
        await AsyncStorage.setItem(cacheKey, JSON.stringify(next));
      } catch {
        // best-effort local cache
      }
    },
    [cacheKey],
  );

  // Derived role & active kid
  const effectiveRole: AccountRole = useMemo(
    () =>
      resolveEffectiveRole({
        activeKidPreviewId,
        pendingRole,
        accountRole: profile.accountRole,
        viewerRole: state.viewerRole,
        hasFamily: Boolean(state.family),
        userId,
      }),
    [activeKidPreviewId, pendingRole, profile.accountRole, state.viewerRole, state.family, userId],
  );

  const activeKidId = useMemo(() => {
    if (activeKidPreviewId) return activeKidPreviewId;
    if (effectiveRole === 'kid') {
      return profile.kidId || state.activeKidId || state.kids[0]?.id || null;
    }
    return null;
  }, [activeKidPreviewId, effectiveRole, profile.kidId, state.activeKidId, state.kids]);

  const activeKidProfile = useMemo(() => {
    if (effectiveRole !== 'kid' || !activeKidId) return null;
    return state.kids.find((k) => k.id === activeKidId) || null;
  }, [effectiveRole, activeKidId, state.kids]);

  const unreadCount = useMemo(() => {
    if (effectiveRole === 'parent') return state.unreadByParent;
    if (effectiveRole === 'kid') return state.unreadByKid;
    return 0;
  }, [effectiveRole, state.unreadByParent, state.unreadByKid]);

  // Reset synced book tracking on user switch
  useEffect(() => {
    syncedBookIdsRef.current.clear();
    setActiveKidPreviewId(null);
  }, [userId]);

  const refreshFamily = useCallback(
    async (opts?: { silent?: boolean }): Promise<FamilyStateSnapshot | null> => {
      if (!opts?.silent) setIsRefreshing(true);
      try {
        const targetKidId =
          activeKidPreviewId ||
          profile.kidId ||
          (stateRef.current.viewerRole === 'kid' ? stateRef.current.activeKidId : undefined);
        const queryOpts = targetKidId ? { kidId: targetKidId } : undefined;
        const remote = await fetchFamilyState(queryOpts);
        const normalized = normalizeSnapshot(remote);
        setLastError(null);
        await persistSnapshot(normalized);
        return normalized;
      } catch (err: any) {
        if (!isNetworkUnavailableError(err)) {
          setLastError(err?.message || 'Could not sync family data');
        }
        return null;
      } finally {
        if (!opts?.silent) setIsRefreshing(false);
      }
    },
    [activeKidPreviewId, profile.kidId, persistSnapshot],
  );

  const setupParentFamily = useCallback(
    async (payload: {
      parentName?: string;
      inviteCode?: string;
      kids: Array<{ name: string; ageBand?: string; readingLevel?: string }>;
    }): Promise<FamilyStateSnapshot> => {
      setLastError(null);
      try {
        const remote = await setupFamilyApi(payload);
        const normalized = normalizeSnapshot(remote);
        await persistSnapshot(normalized);
        await updateProfile({
          accountRole: 'parent',
          familyId: normalized.family?.id,
          parentName: normalized.family?.parentName || payload.parentName,
        });
        return normalized;
      } catch (err: any) {
        if (!isNetworkUnavailableError(err)) {
          setLastError(err?.message || 'Failed to set up family');
        }
        const offline = buildOfflineParentState(userId, payload, stateRef.current);
        await persistSnapshot(offline);
        await updateProfile({
          accountRole: 'parent',
          familyId: offline.family?.id,
          parentName: offline.family?.parentName,
        });
        return offline;
      }
    },
    [persistSnapshot, updateProfile, userId],
  );

  const joinAsKid = useCallback(
    async (inviteCode: string): Promise<{ kid: KidProfile; family: FamilyGroup }> => {
      setLastError(null);
      const cleanCode = inviteCode.trim().toUpperCase();
      if (!cleanCode) {
        throw new Error('Please enter your parent invite code.');
      }
      const res = await joinFamilyAsKidApi(cleanCode);
      const normalized = normalizeSnapshot(res.state);
      await persistSnapshot({
        ...normalized,
        family: res.family,
        viewerRole: 'kid',
        activeKidId: res.kid.id,
      });
      await updateProfile({
        accountRole: 'kid',
        familyId: res.family.id,
        kidId: res.kid.id,
        parentName: res.family.parentName,
        name: profile.name || res.kid.name,
      });
      return { kid: res.kid, family: res.family };
    },
    [persistSnapshot, updateProfile, profile.name],
  );

  // Hydrate cache + apply pending parent/kid setups on mount or auth change
  useEffect(() => {
    if (authLoading || appLoading) return;
    if (!user && !isGuest) {
      setState(EMPTY_FAMILY_STATE);
      setPendingRole(null);
      setIsLoading(false);
      return;
    }
    let cancelled = false;

    const hydrate = async () => {
      setIsLoading(true);
      try {
        // 1. Load cached snapshot for instant UI
        const cachedRaw = await AsyncStorage.getItem(cacheKey);
        if (cachedRaw && !cancelled) {
          try {
            const parsed = JSON.parse(cachedRaw);
            const normalized = normalizeSnapshot(parsed);
            setState(normalized);
          } catch {
            // ignore corrupt cache
          }
        }

        // 2. Apply pending role selection / parent setup / kid invite saved during login
        let appliedPendingRemote = false;
        if (!applyingPendingRef.current) {
          applyingPendingRef.current = true;
          try {
            const rawPendingRole = (await AsyncStorage.getItem(PENDING_ROLE_SELECTION_KEY))?.trim();
            const normalizedPendingRole: AccountRole | null =
              rawPendingRole === 'individual' ||
              rawPendingRole === 'parent' ||
              rawPendingRole === 'kid'
                ? rawPendingRole
                : null;
            if (normalizedPendingRole && !cancelled) {
              setPendingRole(normalizedPendingRole);
            }

            const pendingParent = await loadPendingParentSetup();
            const pendingKidCode = (await AsyncStorage.getItem(PENDING_KID_INVITE_KEY))?.trim();

            if (rawPendingRole === 'individual' && !cancelled) {
              await AsyncStorage.multiRemove([
                PENDING_ROLE_SELECTION_KEY,
                PENDING_KID_INVITE_KEY,
              ]);
              await clearPendingParentSetup();
              setActiveKidPreviewId(null);
              await updateProfile({ accountRole: 'individual' });
              appliedPendingRemote = true;
            } else if ((pendingParent || rawPendingRole === 'parent') && !cancelled) {
              await AsyncStorage.multiRemove([
                PENDING_KID_INVITE_KEY,
                PENDING_ROLE_SELECTION_KEY,
              ]);
              if (pendingParent) {
                try {
                  await setupParentFamily({
                    parentName:
                      pendingParent.parentName || profile.name || user?.displayName || undefined,
                    inviteCode: pendingParent.inviteCode,
                    kids: pendingParent.kids,
                  });
                  await clearPendingParentSetup();
                } catch (err) {
                  console.warn('Auto-apply pending parent setup failed:', err);
                }
              } else {
                const remote = await refreshFamily({ silent: true });
                await updateProfile({
                  accountRole: 'parent',
                  ...(remote?.family?.id
                    ? {
                        familyId: remote.family.id,
                        parentName: remote.family.parentName,
                      }
                    : {}),
                });
              }
              appliedPendingRemote = true;
            } else if (pendingKidCode && !cancelled) {
              await clearPendingParentSetup();
              await AsyncStorage.removeItem(PENDING_ROLE_SELECTION_KEY);
              try {
                await joinAsKid(pendingKidCode);
                appliedPendingRemote = true;
              } catch (err) {
                console.warn('Auto-apply pending kid invite failed:', err);
              } finally {
                await AsyncStorage.removeItem(PENDING_KID_INVITE_KEY);
              }
            }
          } finally {
            applyingPendingRef.current = false;
          }
        }

        // 3. Fetch live state only when relevant (never leak shared guest_user family into Individual)
        if (!cancelled && !appliedPendingRemote && profile.accountRole !== 'individual' && userId !== 'guest_user') {
          await refreshFamily({ silent: true });
        }
      } finally {
        if (!cancelled) {
          setPendingRole(null);
          setIsLoading(false);
        }
      }
    };

    hydrate();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, user, isGuest, authLoading, appLoading]);

  // Sync newly shared books assigned to the active kid into CloudAppContext
  useEffect(() => {
    if (appLoading || effectiveRole !== 'kid' || !activeKidId) return;
    const assigned = state.sharedBooks.filter((sb) => sb.kidId === activeKidId);
    if (assigned.length === 0) return;

    const existingIds = new Set(booksRef.current.map((b) => b.id));
    for (const assignment of assigned) {
      const bookId = assignment.bookSnapshot?.id || assignment.bookId;
      if (!bookId || existingIds.has(bookId)) {
        continue;
      }
      const hydrated = buildBookFromSnapshot(assignment);
      if (hydrated) {
        syncedBookIdsRef.current.add(bookId);
        existingIds.add(bookId);
        addBook(hydrated).catch(() => {
          syncedBookIdsRef.current.delete(bookId);
        });
      }
    }
  }, [appLoading, effectiveRole, activeKidId, state.sharedBooks, books.length, addBook]);

  // Real-time Supabase subscription when configured & family exists
  useEffect(() => {
    const familyId = state.family?.id;
    if (!isSupabaseConfigured() || !familyId || familyId.startsWith('local-')) return;

    const channel = supabase
      .channel(`family:${familyId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'family_kids', filter: `family_id=eq.${familyId}` },
        () => {
          refreshFamily({ silent: true });
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'family_messages', filter: `family_id=eq.${familyId}` },
        () => {
          refreshFamily({ silent: true });
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'family_shared_books',
          filter: `family_id=eq.${familyId}`,
        },
        () => {
          refreshFamily({ silent: true });
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'family_rewards', filter: `family_id=eq.${familyId}` },
        () => {
          refreshFamily({ silent: true });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel).catch(() => {});
    };
  }, [state.family?.id, refreshFamily]);

  // Lightweight visibility-aware 5-second polling for active parent/kid sessions
  useEffect(() => {
    if (effectiveRole !== 'parent' && effectiveRole !== 'kid') return;
    if (!state.family && !profile.familyId) return;

    const isAppVisible = () => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        return document.visibilityState === 'visible';
      }
      return AppState.currentState === 'active';
    };

    const intervalId = setInterval(() => {
      if (!isAppVisible()) return;
      refreshFamily({ silent: true });
    }, 5000);

    const appStateSub =
      Platform.OS !== 'web'
        ? AppState.addEventListener('change', (nextState) => {
            if (nextState === 'active') {
              refreshFamily({ silent: true });
            }
          })
        : null;

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshFamily({ silent: true });
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      clearInterval(intervalId);
      appStateSub?.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [effectiveRole, state.family, profile.familyId, refreshFamily]);

  const addKid = useCallback(
    async (payload: {
      name: string;
      ageBand?: string;
      readingLevel?: string;
    }): Promise<KidProfile | null> => {
      setLastError(null);
      try {
        const res = await addFamilyKidApi(payload);
        await persistSnapshot(normalizeSnapshot(res.state));
        return res.kid;
      } catch (err: any) {
        if (isNetworkUnavailableError(err) && stateRef.current.family) {
          const now = new Date().toISOString();
          const newKid: KidProfile = {
            id: `local-kid-${Date.now()}`,
            familyId: stateRef.current.family.id,
            parentUserId: userId,
            kidUserId: null,
            name: payload.name.trim(),
            avatarColor: KID_AVATAR_COLORS[stateRef.current.kids.length % KID_AVATAR_COLORS.length],
            ageBand: payload.ageBand || '8-12',
            readingLevel: payload.readingLevel || 'beginner',
            inviteCode: generateLocalInviteCode(),
            tokenBalance: 0,
            rewardStars: 0,
            isOnline: false,
            isReading: false,
            createdAt: now,
            updatedAt: now,
          };
          await persistSnapshot({
            ...stateRef.current,
            kids: [...stateRef.current.kids, newKid],
          });
          return newKid;
        }
        setLastError(err?.message || 'Failed to add kid');
        throw err;
      }
    },
    [persistSnapshot, userId],
  );

  const removeKid = useCallback(
    async (kidId: string): Promise<void> => {
      setLastError(null);
      try {
        const remote = await removeFamilyKidApi(kidId);
        await persistSnapshot(normalizeSnapshot(remote));
        if (activeKidPreviewId === kidId) {
          setActiveKidPreviewId(null);
        }
      } catch (err: any) {
        if (isNetworkUnavailableError(err)) {
          await persistSnapshot({
            ...stateRef.current,
            kids: stateRef.current.kids.filter((k) => k.id !== kidId),
          });
          if (activeKidPreviewId === kidId) {
            setActiveKidPreviewId(null);
          }
          return;
        }
        setLastError(err?.message || 'Failed to remove kid');
        throw err;
      }
    },
    [persistSnapshot, activeKidPreviewId],
  );

  const purchaseTokens = useCallback(
    async (payload: { packId: string; paypalOrderId?: string }): Promise<void> => {
      setLastError(null);
      try {
        const res = await purchaseFamilyTokensApi(payload);
        await persistSnapshot({
          ...stateRef.current,
          family: res.family,
          transactions: [res.transaction, ...stateRef.current.transactions],
        });
      } catch (err: any) {
        if (isNetworkUnavailableError(err) && stateRef.current.family) {
          const pack =
            stateRef.current.tokenPacks.find((p) => p.id === payload.packId) || DEFAULT_TOKEN_PACKS[0];
          const tx: FamilyTokenTransaction = {
            id: `local-tx-${Date.now()}`,
            familyId: stateRef.current.family.id,
            parentUserId: userId,
            delta: pack.tokens,
            txType: 'purchase',
            description: `Purchased ${pack.name} (${pack.tokens} tokens)`,
            paypalOrderId: payload.paypalOrderId || null,
            createdAt: new Date().toISOString(),
          };
          await persistSnapshot({
            ...stateRef.current,
            family: {
              ...stateRef.current.family,
              tokenBalance: stateRef.current.family.tokenBalance + pack.tokens,
              updatedAt: new Date().toISOString(),
            },
            transactions: [tx, ...stateRef.current.transactions],
          });
          return;
        }
        setLastError(err?.message || 'Failed to purchase tokens');
        throw err;
      }
    },
    [persistSnapshot, userId],
  );

  const startTokenCheckout = useCallback(
    async (packId: string, opts?: { returnUrl?: string; cancelUrl?: string }) => {
      setLastError(null);
      try {
        return await createFamilyTokenOrderApi({
          packId,
          returnUrl: opts?.returnUrl,
          cancelUrl: opts?.cancelUrl,
        });
      } catch (err: any) {
        if (isNetworkUnavailableError(err)) {
          const pack =
            stateRef.current.tokenPacks.find((p) => p.id === packId) || DEFAULT_TOKEN_PACKS[0];
          return { mode: 'sandbox' as const, pack };
        }
        setLastError(err?.message || 'Failed to start token checkout');
        throw err;
      }
    },
    [],
  );

  const allocateTokens = useCallback(
    async (payload: { kidId: string; amount: number; note?: string }): Promise<void> => {
      setLastError(null);
      try {
        const remote = await allocateFamilyTokensApi(payload);
        await persistSnapshot(mergeMutationSnapshot(stateRef.current, remote));
      } catch (err: any) {
        if (isNetworkUnavailableError(err) && stateRef.current.family) {
          const amt = Math.max(0, Math.floor(payload.amount));
          if (stateRef.current.family.tokenBalance < amt) {
            throw new Error('Not enough family tokens available.');
          }
          const tx: FamilyTokenTransaction = {
            id: `local-tx-${Date.now()}`,
            familyId: stateRef.current.family.id,
            parentUserId: userId,
            kidId: payload.kidId,
            delta: -amt,
            txType: 'allocate_to_kid',
            description: payload.note || `Allocated ${amt} tokens`,
            createdAt: new Date().toISOString(),
          };
          await persistSnapshot({
            ...stateRef.current,
            family: {
              ...stateRef.current.family,
              tokenBalance: stateRef.current.family.tokenBalance - amt,
            },
            kids: stateRef.current.kids.map((k) =>
              k.id === payload.kidId ? { ...k, tokenBalance: k.tokenBalance + amt } : k,
            ),
            transactions: [tx, ...stateRef.current.transactions],
          });
          return;
        }
        setLastError(err?.message || 'Failed to allocate tokens');
        throw err;
      }
    },
    [persistSnapshot, userId],
  );

  const shareBookWithKids = useCallback(
    async (payload: {
      bookSnapshot: Book;
      kidIds: string[];
      tokensPerKid?: number;
      rewardGoal?: string;
      rewardStars?: number;
    }): Promise<void> => {
      setLastError(null);
      try {
        const remote = await shareBookWithKidsApi(payload);
        await persistSnapshot(mergeMutationSnapshot(stateRef.current, remote));
      } catch (err: any) {
        if (isNetworkUnavailableError(err) && stateRef.current.family) {
          const now = new Date().toISOString();
          const newAssignments: SharedBookAssignment[] = payload.kidIds.map((kidId, i) => ({
            id: `local-sb-${Date.now()}-${i}`,
            familyId: stateRef.current.family!.id,
            parentUserId: userId,
            kidId,
            bookId: payload.bookSnapshot.id,
            bookSnapshot: payload.bookSnapshot,
            tokensAllocated: payload.tokensPerKid || 0,
            rewardGoal: payload.rewardGoal || null,
            rewardStars: payload.rewardStars || 3,
            progressPct: 0,
            lastQuizScore: null,
            completedAt: null,
            rewardClaimed: false,
            createdAt: now,
            updatedAt: now,
          }));
          await persistSnapshot({
            ...stateRef.current,
            sharedBooks: [...newAssignments, ...stateRef.current.sharedBooks],
          });
          return;
        }
        setLastError(err?.message || 'Failed to share book');
        throw err;
      }
    },
    [persistSnapshot, userId],
  );

  const reportReadingProgress = useCallback(
    async (
      sharedBookId: string,
      payload: { progressPct: number; quizScore?: number; completed?: boolean; kidId?: string },
    ): Promise<void> => {
      try {
        const remote = await reportSharedBookProgressApi(sharedBookId, {
          ...payload,
          kidId: payload.kidId || activeKidId || undefined,
        });
        await persistSnapshot(mergeMutationSnapshot(stateRef.current, remote));
      } catch (err: any) {
        if (isNetworkUnavailableError(err)) {
          await persistSnapshot({
            ...stateRef.current,
            sharedBooks: stateRef.current.sharedBooks.map((sb) =>
              sb.id === sharedBookId
                ? {
                    ...sb,
                    progressPct: Math.max(sb.progressPct, payload.progressPct),
                    lastQuizScore: payload.quizScore ?? sb.lastQuizScore,
                    completedAt: payload.completed ? sb.completedAt || new Date().toISOString() : sb.completedAt,
                    updatedAt: new Date().toISOString(),
                  }
                : sb,
            ),
          });
          return;
        }
        console.warn('reportReadingProgress failed:', err);
      }
    },
    [activeKidId, persistSnapshot],
  );

  const sendPresenceHeartbeat = useCallback(
    async (payload: {
      kidId?: string;
      isOnline: boolean;
      isReading: boolean;
      bookId?: string;
      bookTitle?: string;
      currentPage?: number;
    }): Promise<void> => {
      const targetKidId = payload.kidId || activeKidId;
      if (!targetKidId) return;
      try {
        await sendKidPresenceApi({
          kidId: targetKidId,
          isOnline: payload.isOnline,
          isReading: payload.isReading,
          bookId: payload.bookId,
          bookTitle: payload.bookTitle,
          currentPage: payload.currentPage,
        });
      } catch {
        // Presence heartbeats are best-effort; never interrupt reading
      }
    },
    [activeKidId],
  );

  const sendMessage = useCallback(
    async (payload: {
      kidId: string;
      body: string;
      senderRole?: 'parent' | 'kid';
      senderName?: string;
      messageType?: FamilyMessage['messageType'];
      metadata?: Record<string, any>;
    }): Promise<FamilyMessage | null> => {
      const cleanBody = payload.body.trim();
      if (!cleanBody) return null;
      const role: 'parent' | 'kid' =
        payload.senderRole || (effectiveRole === 'kid' ? 'kid' : 'parent');
      const senderName =
        payload.senderName ||
        (role === 'kid'
          ? activeKidProfile?.name || profile.name || 'Reader'
          : stateRef.current.family?.parentName || profile.parentName || profile.name || 'Parent');

      try {
        const msg = await sendFamilyMessageApi({
          kidId: payload.kidId,
          senderRole: role,
          senderName,
          body: cleanBody,
          messageType: payload.messageType || 'text',
          metadata: payload.metadata,
        });
        await persistSnapshot({
          ...stateRef.current,
          messages: [...stateRef.current.messages, msg],
        });
        return msg;
      } catch (err: any) {
        if (isNetworkUnavailableError(err) && stateRef.current.family) {
          const localMsg: FamilyMessage = {
            id: `local-msg-${Date.now()}`,
            familyId: stateRef.current.family.id,
            kidId: payload.kidId,
            senderRole: role,
            senderName,
            messageType: payload.messageType || 'text',
            body: cleanBody,
            metadata: payload.metadata,
            readByParent: role === 'parent',
            readByKid: role === 'kid',
            createdAt: new Date().toISOString(),
          };
          await persistSnapshot({
            ...stateRef.current,
            messages: [...stateRef.current.messages, localMsg],
          });
          return localMsg;
        }
        setLastError(err?.message || 'Failed to send message');
        throw err;
      }
    },
    [effectiveRole, activeKidProfile?.name, profile.name, profile.parentName, persistSnapshot],
  );

  const markThreadRead = useCallback(
    async (kidId: string, readerRole?: 'parent' | 'kid'): Promise<void> => {
      const role: 'parent' | 'kid' =
        readerRole || (effectiveRole === 'kid' ? 'kid' : 'parent');
      const updatedMessages = stateRef.current.messages.map((m) => {
        if (m.kidId !== kidId) return m;
        return role === 'parent'
          ? { ...m, readByParent: true }
          : { ...m, readByKid: true };
      });
      const unreadByParent = updatedMessages.filter(
        (m) => m.senderRole === 'kid' && !m.readByParent,
      ).length;
      const unreadByKid = updatedMessages.filter(
        (m) => m.senderRole === 'parent' && !m.readByKid,
      ).length;

      await persistSnapshot({
        ...stateRef.current,
        messages: updatedMessages,
        unreadByParent,
        unreadByKid,
      });

      try {
        await markFamilyMessagesReadApi({ kidId, readerRole: role });
      } catch {
        // best-effort read receipt
      }
    },
    [effectiveRole, persistSnapshot],
  );

  const sendReward = useCallback(
    async (payload: {
      kidId: string;
      title: string;
      stars?: number;
      bonusTokens?: number;
      bookTitle?: string;
      quizScore?: number;
      sharedBookId?: string;
    }): Promise<void> => {
      setLastError(null);
      try {
        const remote = await sendFamilyRewardApi(payload);
        await persistSnapshot(mergeMutationSnapshot(stateRef.current, remote));
      } catch (err: any) {
        if (isNetworkUnavailableError(err) && stateRef.current.family) {
          const stars = payload.stars ?? 3;
          const bonusTokens = payload.bonusTokens ?? 0;
          const reward: FamilyReward = {
            id: `local-rw-${Date.now()}`,
            familyId: stateRef.current.family.id,
            kidId: payload.kidId,
            parentUserId: userId,
            title: payload.title,
            stars,
            bonusTokens,
            bookTitle: payload.bookTitle || null,
            quizScore: payload.quizScore ?? null,
            createdAt: new Date().toISOString(),
          };
          await persistSnapshot({
            ...stateRef.current,
            rewards: [reward, ...stateRef.current.rewards],
            kids: stateRef.current.kids.map((k) =>
              k.id === payload.kidId
                ? {
                    ...k,
                    rewardStars: k.rewardStars + stars,
                    tokenBalance: k.tokenBalance + bonusTokens,
                  }
                : k,
            ),
            sharedBooks: payload.sharedBookId
              ? stateRef.current.sharedBooks.map((sb) =>
                  sb.id === payload.sharedBookId ? { ...sb, rewardClaimed: true } : sb,
                )
              : stateRef.current.sharedBooks,
          });
          return;
        }
        setLastError(err?.message || 'Failed to send reward');
        throw err;
      }
    },
    [persistSnapshot, userId],
  );

  const enterKidMode = useCallback((kidId: string) => {
    setActiveKidPreviewId(kidId);
  }, []);

  const exitKidMode = useCallback(() => {
    setActiveKidPreviewId(null);
  }, []);

  const switchToParentMode = useCallback(async () => {
    setActiveKidPreviewId(null);
    setPendingRole(null);
    await AsyncStorage.multiRemove([PENDING_KID_INVITE_KEY, PENDING_ROLE_SELECTION_KEY]);
    await updateProfile({
      accountRole: 'parent',
      ...(stateRef.current.family?.id
        ? {
            familyId: stateRef.current.family.id,
            parentName: stateRef.current.family.parentName,
          }
        : {}),
    });
  }, [updateProfile]);

  const switchToIndividualMode = useCallback(async () => {
    setActiveKidPreviewId(null);
    setPendingRole(null);
    await clearPendingParentSetup();
    await AsyncStorage.multiRemove([PENDING_KID_INVITE_KEY, PENDING_ROLE_SELECTION_KEY]);
    await updateProfile({ accountRole: 'individual' });
  }, [updateProfile]);

  const shareInvite = useCallback(
    async (
      kid?: KidProfile,
      override?: { inviteCode?: string; parentName?: string; kidNames?: string[] },
    ): Promise<ShareInviteResult> => {
      const code =
        override?.inviteCode ||
        kid?.inviteCode ||
        stateRef.current.family?.inviteCode ||
        generateLocalInviteCode();
      const parentName =
        override?.parentName ||
        stateRef.current.family?.parentName ||
        profile.parentName ||
        profile.name;
      const message = buildFamilyShareMessage(
        code,
        parentName,
        override?.kidNames || (kid ? [kid.name] : stateRef.current.kids.map((k) => k.name)),
      );

      if (Platform.OS === 'web') {
        const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
        if (nav?.share) {
          try {
            await nav.share({ title: 'Join our Lire Family', text: message });
            return { shared: true, method: 'web', message };
          } catch {
            // fall through to clipboard
          }
        }
        if (nav?.clipboard?.writeText) {
          try {
            await nav.clipboard.writeText(message);
            return { shared: true, method: 'clipboard', message };
          } catch {
            // fall through
          }
        }
        return { shared: false, method: 'none', message };
      }

      try {
        const result = await Share.share({ message, title: 'Join our Lire Family' });
        return {
          shared: result.action !== Share.dismissedAction,
          method: 'native',
          message,
        };
      } catch {
        return { shared: false, method: 'none', message };
      }
    },
    [profile.name, profile.parentName],
  );

  const value: FamilyContextValue = useMemo(
    () => ({
      family: state.family,
      kids: state.kids,
      sharedBooks: state.sharedBooks,
      messages: state.messages,
      rewards: state.rewards,
      transactions: state.transactions,
      tokenPacks: state.tokenPacks,
      unreadByParent: state.unreadByParent,
      unreadByKid: state.unreadByKid,
      unreadCount,
      effectiveRole,
      activeKidId,
      activeKidPreviewId,
      activeKidProfile,
      isLoading,
      isRefreshing,
      lastError,
      refreshFamily,
      setupParentFamily,
      addKid,
      removeKid,
      joinAsKid,
      startTokenCheckout,
      purchaseTokens,
      allocateTokens,
      shareBookWithKids,
      reportReadingProgress,
      sendPresenceHeartbeat,
      sendMessage,
      markThreadRead,
      sendReward,
      enterKidMode,
      exitKidMode,
      switchToParentMode,
      switchToIndividualMode,
      shareInvite,
    }),
    [
      state,
      unreadCount,
      effectiveRole,
      activeKidId,
      activeKidPreviewId,
      activeKidProfile,
      isLoading,
      isRefreshing,
      lastError,
      refreshFamily,
      setupParentFamily,
      addKid,
      removeKid,
      joinAsKid,
      startTokenCheckout,
      purchaseTokens,
      allocateTokens,
      shareBookWithKids,
      reportReadingProgress,
      sendPresenceHeartbeat,
      sendMessage,
      markThreadRead,
      sendReward,
      enterKidMode,
      exitKidMode,
      switchToParentMode,
      switchToIndividualMode,
      shareInvite,
    ],
  );

  return <FamilyContext.Provider value={value}>{children}</FamilyContext.Provider>;
}

export function useFamily(): FamilyContextValue {
  const ctx = useContext(FamilyContext);
  if (!ctx) {
    throw new Error('useFamily must be used within a FamilyProvider');
  }
  return ctx;
}
