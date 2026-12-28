import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, isSupabaseConfigured } from './supabase';
import {
  UserProfile,
  AccountRole,
  Book,
  OriginalFileFormat,
  ReadingSession,
  DailyActivity,
  Segment,
  Bookmark,
  Highlight,
  BadgeKey,
  BADGE_INFO,
} from '@/types';
import {
  parseStoredJson,
  isArray,
  isPlainObject,
  sanitizeBook,
  sanitizeSession,
  sanitizeDailyActivity,
  sanitizeProfile,
  salvageJsonObjects,
  userStorageKey,
} from './safeStorage';

export { userStorageKey };

// Base local storage keys (scoped per userId via userStorageKey)
const KEYS = {
  PROFILE: '@readwell/profile',
  BOOKS: '@readwell/books',
  SESSIONS: '@readwell/sessions',
  DAILY: '@readwell/daily',
  LEGACY_OWNER: '@readwell/legacy-storage-owner',
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

function canSyncCloud(userId: string): boolean {
  return isSupabaseConfigured() && isUuid(userId);
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 100) / 100));
}

function simpleExcerptHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(16);
}

// ----------------------------------------------------------------------------
// PURE SCHEMA-ALIGNMENT & MERGE HELPERS (exported for unit testing)
// ----------------------------------------------------------------------------

/**
 * Maps a UserProfile strictly to columns defined in `001_initial_schema.sql`
 * `public.users` so Supabase upserts never fail on non-existent columns.
 */
export function toSupabaseUserUpsert(userId: string, profile: UserProfile) {
  return {
    id: userId,
    email: profile.email || `${userId}@readwell.app`,
    display_name: profile.name || null,
    age_band: profile.ageGroup,
    reading_level: profile.readingLevel,
    interests: profile.interests,
    daily_goal_minutes: profile.dailyGoalMinutes,
    xp: profile.xp,
    level: profile.level,
    streak_current: profile.streakCurrent,
    streak_best: profile.streakBest,
    streak_freeze_count: Math.max(0, Math.floor(profile.streakFreezeCount ?? 0)),
    updated_at: new Date().toISOString(),
  };
}

export function toSupabaseUserBadgeRows(
  userId: string,
  badges: BadgeKey[] = [],
): Array<{ user_id: string; badge_id: BadgeKey }> {
  const seen = new Set<BadgeKey>();
  const rows: Array<{ user_id: string; badge_id: BadgeKey }> = [];
  for (const key of badges) {
    if (key in BADGE_INFO && !seen.has(key)) {
      seen.add(key);
      rows.push({ user_id: userId, badge_id: key });
    }
  }
  return rows;
}

export function mergeBadgeKeys(
  localBadges: BadgeKey[] = [],
  remoteRows: Array<{ badge_id?: unknown }> | null | undefined = [],
): BadgeKey[] {
  const merged = new Set<BadgeKey>();
  for (const key of localBadges) {
    if (key in BADGE_INFO) merged.add(key);
  }
  if (Array.isArray(remoteRows)) {
    for (const row of remoteRows) {
      const id = row?.badge_id;
      if (typeof id === 'string' && id in BADGE_INFO) {
        merged.add(id as BadgeKey);
      }
    }
  }
  return Array.from(merged);
}

const VALID_ACCOUNT_ROLES: AccountRole[] = ['individual', 'parent', 'kid'];
const VALID_ORIGINAL_FORMATS: OriginalFileFormat[] = ['pdf', 'html', 'markdown', 'text', 'image'];

function pickAccountRole(value: unknown): AccountRole | undefined {
  return typeof value === 'string' && VALID_ACCOUNT_ROLES.includes(value as AccountRole)
    ? (value as AccountRole)
    : undefined;
}

function pickOriginalFormat(value: unknown): OriginalFileFormat | undefined {
  return typeof value === 'string' && VALID_ORIGINAL_FORMATS.includes(value as OriginalFileFormat)
    ? (value as OriginalFileFormat)
    : undefined;
}

function preserveProfileFamilyFields(raw: Record<string, any> | null | undefined, profile: UserProfile): UserProfile {
  if (!raw || typeof raw !== 'object') return profile;
  const accountRole = pickAccountRole(raw.accountRole ?? raw.account_role) ?? profile.accountRole;
  const familyId =
    typeof raw.familyId === 'string' && raw.familyId.trim()
      ? raw.familyId.trim()
      : typeof raw.family_id === 'string' && raw.family_id.trim()
      ? raw.family_id.trim()
      : profile.familyId;
  const kidId =
    typeof raw.kidId === 'string' && raw.kidId.trim()
      ? raw.kidId.trim()
      : typeof raw.kid_id === 'string' && raw.kid_id.trim()
      ? raw.kid_id.trim()
      : profile.kidId;
  const parentName =
    typeof raw.parentName === 'string' && raw.parentName.trim()
      ? raw.parentName.trim()
      : typeof raw.parent_name === 'string' && raw.parent_name.trim()
      ? raw.parent_name.trim()
      : profile.parentName;
  const preferredLanguage =
    typeof raw.preferredLanguage === 'string' && raw.preferredLanguage.trim()
      ? raw.preferredLanguage.trim()
      : typeof raw.preferred_language === 'string' && raw.preferred_language.trim()
      ? raw.preferred_language.trim()
      : profile.preferredLanguage;

  return {
    ...profile,
    ...(accountRole ? { accountRole } : {}),
    ...(familyId ? { familyId } : {}),
    ...(kidId ? { kidId } : {}),
    ...(parentName ? { parentName } : {}),
    ...(preferredLanguage ? { preferredLanguage } : {}),
  };
}

export function mergeSupabaseUserProfile(
  localProfile: UserProfile,
  row: Record<string, any>,
): UserProfile {
  const accountRole = pickAccountRole(row.account_role) ?? localProfile.accountRole;
  const familyId =
    typeof row.family_id === 'string' && row.family_id.trim()
      ? row.family_id.trim()
      : localProfile.familyId;
  const kidId =
    typeof row.kid_id === 'string' && row.kid_id.trim()
      ? row.kid_id.trim()
      : localProfile.kidId;
  const parentName =
    typeof row.parent_name === 'string' && row.parent_name.trim()
      ? row.parent_name.trim()
      : localProfile.parentName;
  const preferredLanguage =
    typeof row.preferred_language === 'string' && row.preferred_language.trim()
      ? row.preferred_language.trim()
      : localProfile.preferredLanguage;

  return {
    ...localProfile,
    name: row.display_name || localProfile.name,
    ageGroup: row.age_band === 'teen' ? 'teen' : 'adult',
    readingLevel:
      row.reading_level === 'beginner' || row.reading_level === 'advanced'
        ? row.reading_level
        : 'intermediate',
    interests: Array.isArray(row.interests) ? row.interests : localProfile.interests,
    dailyGoalMinutes: row.daily_goal_minutes ?? localProfile.dailyGoalMinutes,
    xp: Math.max(Number(row.xp) || 0, localProfile.xp || 0),
    level: Math.max(Number(row.level) || 1, localProfile.level || 1),
    streakCurrent: Math.max(Number(row.streak_current) || 0, localProfile.streakCurrent || 0),
    streakBest: Math.max(Number(row.streak_best) || 0, localProfile.streakBest || 0),
    streakFreezeCount: Math.max(
      Number(row.streak_freeze_count) || 0,
      localProfile.streakFreezeCount ?? 0,
    ),
    onboardingComplete: Boolean(row.display_name || localProfile.onboardingComplete),
    email: row.email || localProfile.email,
    ...(accountRole ? { accountRole } : {}),
    ...(familyId ? { familyId } : {}),
    ...(kidId ? { kidId } : {}),
    ...(parentName ? { parentName } : {}),
    ...(preferredLanguage ? { preferredLanguage } : {}),
  };
}

export function toSupabaseSegmentRows(book: Book) {
  const segments = Array.isArray(book.segments) ? book.segments : [];
  let cursor = 0;
  return segments.map((seg, idx) => {
    const cleanParagraphs = Array.isArray(seg.paragraphs)
      ? seg.paragraphs.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      : [];
    const paraCount = cleanParagraphs.length;
    const paragraphStart = cursor;
    const paragraphEnd = Math.max(cursor, cursor + Math.max(0, paraCount - 1));
    cursor += Math.max(1, paraCount);
    const joined = cleanParagraphs.join('\n');
    const wordCount = joined.trim() ? joined.trim().split(/\s+/).length : 0;
    return {
      id: `${book.id}::seg::${seg.index ?? idx}`,
      content_id: book.id,
      index: typeof seg.index === 'number' ? seg.index : idx,
      paragraph_start: paragraphStart,
      paragraph_end: paragraphEnd,
      paragraphs: cleanParagraphs,
      text_excerpt_hash: simpleExcerptHash(joined.slice(0, 240)),
      word_count: wordCount,
    };
  });
}

export function fromSupabaseSegmentRows(
  rows: Array<Record<string, any>>,
): Record<string, Segment[]> {
  const grouped: Record<string, Array<{ index: number; paragraphs: string[] }>> = {};
  for (const row of rows) {
    if (!row || typeof row.content_id !== 'string') continue;
    const rawParagraphs = Array.isArray(row.paragraphs)
      ? row.paragraphs.filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
      : [];
    if (rawParagraphs.length === 0) continue;
    const idx = Number.isFinite(Number(row.index)) ? Math.max(0, Math.floor(Number(row.index))) : 0;
    if (!grouped[row.content_id]) {
      grouped[row.content_id] = [];
    }
    grouped[row.content_id].push({ index: idx, paragraphs: rawParagraphs });
  }

  const out: Record<string, Segment[]> = {};
  for (const [contentId, items] of Object.entries(grouped)) {
    items.sort((a, b) => a.index - b.index);
    out[contentId] = items.map((item, i) => ({
      index: item.index ?? i,
      paragraphs: item.paragraphs,
    }));
  }
  return out;
}

function mergeById<T extends { id: string }>(localItems: T[] = [], remoteItems: unknown): T[] {
  const byId = new Map<string, T>();
  if (Array.isArray(localItems)) {
    for (const item of localItems) {
      if (item && typeof item.id === 'string') byId.set(item.id, item);
    }
  }
  if (Array.isArray(remoteItems)) {
    for (const raw of remoteItems) {
      if (raw && typeof raw === 'object' && typeof (raw as any).id === 'string' && !byId.has((raw as any).id)) {
        byId.set((raw as any).id, raw as T);
      }
    }
  }
  return Array.from(byId.values());
}

export function toSupabaseContentProgressRow(userId: string, book: Book) {
  const totalSegments = Array.isArray(book.segments) ? book.segments.length : 0;
  const currentIndex = Math.max(0, Math.floor(book.currentSegmentIndex || 0));
  const percentComplete =
    book.status === 'finished'
      ? 100
      : totalSegments > 0
      ? clampScore((currentIndex / totalSegments) * 100)
      : 0;

  return {
    user_id: userId,
    content_id: book.id,
    last_paragraph: currentIndex,
    percent_complete: percentComplete,
    comprehension_avg: null,
    finished_at: book.status === 'finished' ? new Date().toISOString() : null,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Merges local books with remote `public.contents` metadata, `public.user_content_progress`,
 * and optional non-empty segment/page payloads without ever discarding local-only books
 * or injecting hollow unreadable shells (`segments: []`).
 */
export function mergeLocalAndRemoteBooks(
  localBooks: Book[],
  remoteRows: Array<Record<string, any>>,
  progressRows: Array<Record<string, any>> = [],
  segmentRowsByBookId: Record<string, Segment[]> = {},
): Book[] {
  const remoteById = new Map<string, Record<string, any>>();
  for (const row of remoteRows) {
    if (row && typeof row.id === 'string') {
      remoteById.set(row.id, row);
    }
  }

  const progressByContentId = new Map<string, Record<string, any>>();
  for (const p of progressRows) {
    if (p && typeof p.content_id === 'string') {
      progressByContentId.set(p.content_id, p);
    }
  }

  const localById = new Map<string, Book>();
  for (const b of localBooks) {
    if (b?.id) localById.set(b.id, b);
  }

  const mergedList = localBooks.map((book) => {
    const remote = remoteById.get(book.id);
    const progress = progressByContentId.get(book.id);
    const remoteSegments = segmentRowsByBookId[book.id];

    const hasRemoteSegments =
      Array.isArray(remoteSegments) &&
      remoteSegments.length > 0 &&
      remoteSegments.some(s => Array.isArray(s.paragraphs) && s.paragraphs.length > 0);

    const effectiveSegments =
      book.segments && book.segments.length > 0
        ? book.segments.map((seg, i) => {
            const remoteSeg = remoteSegments?.[i];
            if (seg.rawContent !== undefined || !remoteSeg?.rawContent) return seg;
            return { ...seg, rawContent: remoteSeg.rawContent };
          })
        : hasRemoteSegments
        ? remoteSegments
        : book.segments;

    const remotePages =
      remote && Array.isArray(remote.pages) && remote.pages.length > 0
        ? remote.pages
        : undefined;

    let mergedIndex = book.currentSegmentIndex || 0;
    let mergedStatus = book.status;

    if (progress) {
      const remoteParagraph = Number(progress.last_paragraph);
      if (Number.isFinite(remoteParagraph) && remoteParagraph > mergedIndex) {
        const maxIdx = effectiveSegments.length > 0 ? effectiveSegments.length : remoteParagraph;
        mergedIndex = Math.min(Math.floor(remoteParagraph), maxIdx);
      }
      if (progress.finished_at || Number(progress.percent_complete) >= 100) {
        mergedStatus = 'finished';
      }
    }

    if (!remote && !progress && !hasRemoteSegments) {
      return book;
    }

    const mergedBookmarks = mergeById<Bookmark>(book.bookmarks, remote?.bookmarks);
    const mergedHighlights = mergeById<Highlight>(book.highlights, remote?.highlights);

    // Never overwrite defined local original-file metadata with undefined from remote rows.
    const originalFileUrl =
      book.originalFileUrl ??
      (typeof remote?.original_file_url === 'string' && remote.original_file_url.trim()
        ? remote.original_file_url.trim()
        : undefined);
    const originalFileName =
      book.originalFileName ??
      (typeof remote?.original_file_name === 'string' && remote.original_file_name.trim()
        ? remote.original_file_name.trim()
        : undefined);
    const originalFormat = book.originalFormat ?? pickOriginalFormat(remote?.original_format);
    const originalMimeType =
      book.originalMimeType ??
      (typeof remote?.original_mime_type === 'string' && remote.original_mime_type.trim()
        ? remote.original_mime_type.trim()
        : undefined);
    const originalContent =
      book.originalContent ??
      (typeof remote?.original_content === 'string' && remote.original_content.length > 0
        ? remote.original_content
        : undefined);

    return {
      ...book,
      title: book.title || remote?.title || 'Untitled',
      author: book.author || remote?.author || '',
      coverColor: book.coverColor || remote?.cover_color || '#CF6D4D',
      segments: effectiveSegments,
      pages: book.pages && book.pages.length > 0 ? book.pages : remotePages,
      bookmarks: mergedBookmarks.length > 0 ? mergedBookmarks : book.bookmarks,
      highlights: mergedHighlights.length > 0 ? mergedHighlights : book.highlights,
      currentSegmentIndex: mergedIndex,
      status: mergedStatus,
      ...(originalFileUrl !== undefined ? { originalFileUrl } : {}),
      ...(originalFileName !== undefined ? { originalFileName } : {}),
      ...(originalFormat !== undefined ? { originalFormat } : {}),
      ...(originalMimeType !== undefined ? { originalMimeType } : {}),
      ...(originalContent !== undefined ? { originalContent } : {}),
    };
  });

  // Never create hollow `segments: []` shells for remote rows without readable segments/pages.
  for (const row of remoteRows) {
    if (!row || typeof row.id !== 'string' || localById.has(row.id)) continue;
    const candidateSegments = segmentRowsByBookId[row.id];
    const hasReadableSegments =
      Array.isArray(candidateSegments) &&
      candidateSegments.length > 0 &&
      candidateSegments.some(s => Array.isArray(s.paragraphs) && s.paragraphs.length > 0);
    const hasReadablePages = Array.isArray(row.pages) && row.pages.length > 0;

    if (!hasReadableSegments && !hasReadablePages) {
      continue;
    }

    const progress = progressByContentId.get(row.id);
    const reconstructed = sanitizeBook({
      id: row.id,
      title: row.title || 'Untitled',
      author: row.author || 'Unknown',
      content: hasReadableSegments
        ? candidateSegments.flatMap(s => s.paragraphs).join('\n\n')
        : '',
      segments: hasReadableSegments ? candidateSegments : [],
      pages: hasReadablePages ? row.pages : undefined,
      bookmarks: Array.isArray(row.bookmarks) ? row.bookmarks : undefined,
      highlights: Array.isArray(row.highlights) ? row.highlights : undefined,
      sourceType: row.source_type === 'pdf' ? 'pdf' : 'text',
      wordCount: Number(row.word_count) || 0,
      coverColor: row.cover_color || '#CF6D4D',
      currentSegmentIndex: Number(progress?.last_paragraph) || 0,
      status:
        progress?.finished_at || Number(progress?.percent_complete) >= 100
          ? 'finished'
          : 'in_progress',
      createdAt: row.created_at || new Date().toISOString(),
      originalFileUrl: typeof row.original_file_url === 'string' ? row.original_file_url : undefined,
      originalFileName: typeof row.original_file_name === 'string' ? row.original_file_name : undefined,
      originalFormat: pickOriginalFormat(row.original_format),
      originalMimeType: typeof row.original_mime_type === 'string' ? row.original_mime_type : undefined,
      originalContent: typeof row.original_content === 'string' ? row.original_content : undefined,
    });

    if (reconstructed) {
      mergedList.push(reconstructed);
    }
  }

  return mergedList;
}

/**
 * Maps a ReadingSession to `public.reading_sessions` without overflowing
 * `focus_score NUMERIC(5,2)`.
 */
export function toSupabaseSessionRow(userId: string, session: ReadingSession) {
  return {
    id: session.id,
    user_id: userId,
    content_id: session.bookId,
    started_at: session.startedAt,
    ended_at: new Date().toISOString(),
    seconds_read: Math.max(0, Math.floor(session.secondsRead || 0)),
    paragraphs_read: Math.max(1, Math.floor(session.segmentsCompleted || 1)) * 5,
    focus_score: clampScore(session.comprehensionScore),
  };
}

export function fromSupabaseSessionRow(
  row: Record<string, any>,
  localMatch?: ReadingSession,
): ReadingSession {
  const rawScore = Number(row.focus_score);
  const comprehensionScore = Number.isFinite(rawScore) ? clampScore(rawScore) : 0;

  return {
    id: String(row.id),
    bookId: String(row.content_id || localMatch?.bookId || ''),
    startedAt: typeof row.started_at === 'string' ? row.started_at : new Date().toISOString(),
    secondsRead:
      typeof row.seconds_read === 'number' && Number.isFinite(row.seconds_read)
        ? Math.max(0, Math.floor(row.seconds_read))
        : localMatch?.secondsRead ?? 0,
    segmentsCompleted:
      localMatch?.segmentsCompleted ??
      Math.max(1, Math.floor((Number(row.paragraphs_read) || 5) / 5)),
    comprehensionScore: localMatch ? localMatch.comprehensionScore : comprehensionScore,
    xpEarned:
      localMatch?.xpEarned ??
      Math.min(60, Math.floor((Number(row.seconds_read) || 0) / 60)),
  };
}

export function mergeLocalAndRemoteSessions(
  localSessions: ReadingSession[],
  remoteRows: Array<Record<string, any>>,
): ReadingSession[] {
  const localById = new Map(localSessions.map((s) => [s.id, s]));
  const merged = new Map<string, ReadingSession>();

  for (const s of localSessions) {
    merged.set(s.id, s);
  }

  for (const row of remoteRows) {
    if (!row || typeof row.id !== 'string') continue;
    const local = localById.get(row.id);
    if (!local) {
      merged.set(row.id, fromSupabaseSessionRow(row));
    }
  }

  return Array.from(merged.values()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

export function mergeLocalAndRemoteDaily(
  localDaily: DailyActivity[],
  remoteRows: Array<Record<string, any>>,
): DailyActivity[] {
  const byDate = new Map<string, DailyActivity>();
  for (const act of localDaily) {
    byDate.set(act.date, act);
  }

  for (const row of remoteRows) {
    if (!row || typeof row.date !== 'string') continue;
    const remoteAct: DailyActivity = {
      date: row.date,
      minutesRead: Math.max(0, Number(row.minutes_read) || 0),
      xpEarned: Math.max(0, Number(row.xp_earned) || 0),
      goalMet: Boolean(row.goal_met),
    };
    const existing = byDate.get(remoteAct.date);
    if (!existing) {
      byDate.set(remoteAct.date, remoteAct);
    } else {
      byDate.set(remoteAct.date, {
        date: remoteAct.date,
        minutesRead: Math.max(existing.minutesRead, remoteAct.minutesRead),
        xpEarned: Math.max(existing.xpEarned, remoteAct.xpEarned),
        goalMet: existing.goalMet || remoteAct.goalMet,
      });
    }
  }

  return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
}

// ----------------------------------------------------------------------------
// USER-SCOPED LOCAL STORAGE WITH TRANSPARENT LEGACY MIGRATION
// ----------------------------------------------------------------------------

async function readLocal<T>(
  baseKey: string,
  userId: string,
  fallback: T,
  isValid: (v: unknown) => boolean,
): Promise<T> {
  const scopedKey = userStorageKey(baseKey, userId);
  let raw = await AsyncStorage.getItem(scopedKey);

  // Transparently migrate legacy unscoped data to the first user who reads it
  if (raw === null) {
    try {
      const legacyRaw = await AsyncStorage.getItem(baseKey);
      if (legacyRaw !== null) {
        const legacyOwner = await AsyncStorage.getItem(KEYS.LEGACY_OWNER);
        if (!legacyOwner || legacyOwner === userId) {
          raw = legacyRaw;
          await AsyncStorage.setItem(KEYS.LEGACY_OWNER, userId);
          await AsyncStorage.setItem(scopedKey, legacyRaw);
        }
      }
    } catch (err) {
      console.warn(`Legacy storage migration check failed for ${baseKey}:`, err);
    }
  }

  const { value, corrupt } = parseStoredJson<T>(raw, fallback, isValid);
  if (corrupt && raw) {
    console.warn(`Corrupt local data for ${scopedKey}; using fallback.`);
    try {
      await AsyncStorage.setItem(`${scopedKey}.corrupt`, raw);
    } catch (err) {
      console.warn(`Could not back up corrupt data for ${scopedKey}:`, err);
    }
  }
  return value;
}

async function readCorruptBackup(baseKey: string, userId: string): Promise<string | null> {
  const scopedKey = userStorageKey(baseKey, userId);
  const scopedCorrupt = await AsyncStorage.getItem(`${scopedKey}.corrupt`);
  if (scopedCorrupt) return scopedCorrupt;
  const legacyOwner = await AsyncStorage.getItem(KEYS.LEGACY_OWNER);
  if (!legacyOwner || legacyOwner === userId) {
    return AsyncStorage.getItem(`${baseKey}.corrupt`);
  }
  return null;
}

// ----------------------------------------------------------------------------
// USERS & PROFILES
// ----------------------------------------------------------------------------

export async function getProfileFromDb(
  userId: string,
  defaultProfile: UserProfile,
): Promise<UserProfile> {
  const rawProfile: UserProfile = await readLocal<UserProfile>(
    KEYS.PROFILE,
    userId,
    defaultProfile,
    isPlainObject,
  );
  const localProfile: UserProfile = preserveProfileFamilyFields(
    rawProfile,
    sanitizeProfile(rawProfile, defaultProfile),
  );

  if (canSyncCloud(userId)) {
    try {
      const [{ data, error }, { data: badgeRows }] = await Promise.all([
        supabase.from('users').select('*').eq('id', userId).single(),
        supabase.from('user_badges').select('badge_id').eq('user_id', userId),
      ]);

      if ((data && !error) || (Array.isArray(badgeRows) && badgeRows.length > 0)) {
        const mergedBase = data && !error ? mergeSupabaseUserProfile(localProfile, data) : localProfile;
        const profile: UserProfile = {
          ...mergedBase,
          badges: mergeBadgeKeys(mergedBase.badges, badgeRows),
        };
        await AsyncStorage.setItem(userStorageKey(KEYS.PROFILE, userId), JSON.stringify(profile));
        return profile;
      }
    } catch (err) {
      console.warn('Supabase getProfileFromDb fallback to local:', err);
    }
  }

  return localProfile;
}

const ensuredRemoteUsers = new Set<string>();

async function ensureRemoteUserRow(userId: string): Promise<void> {
  if (!canSyncCloud(userId) || ensuredRemoteUsers.has(userId)) return;
  try {
    let email = `${userId}@readwell.app`;
    let displayName: string | null = null;
    try {
      const { data } = await supabase.auth.getUser();
      if (data?.user?.id === userId) {
        email = data.user.email || email;
        const meta = data.user.user_metadata || {};
        displayName = meta.display_name || meta.full_name || meta.name || null;
      }
    } catch {
      // ignore auth lookup fallback
    }
    const { error } = await supabase
      .from('users')
      .upsert(
        { id: userId, email, ...(displayName ? { display_name: displayName } : {}) },
        { onConflict: 'id', ignoreDuplicates: true },
      );
    if (!error) {
      ensuredRemoteUsers.add(userId);
    }
  } catch {
    // best-effort FK guard
  }
}

export async function saveProfileToDb(userId: string, profile: UserProfile): Promise<void> {
  await AsyncStorage.setItem(userStorageKey(KEYS.PROFILE, userId), JSON.stringify(profile));

  if (canSyncCloud(userId)) {
    try {
      const baseUpsert = toSupabaseUserUpsert(userId, profile);
      const hasExtendedFields = Boolean(
        profile.accountRole || profile.familyId || profile.preferredLanguage,
      );
      const extendedUpsert = {
        ...baseUpsert,
        ...(profile.accountRole ? { account_role: profile.accountRole } : {}),
        ...(profile.familyId ? { family_id: profile.familyId } : {}),
        ...(profile.preferredLanguage ? { preferred_language: profile.preferredLanguage } : {}),
      };
      // Try syncing extended columns if migrations 007/008 are applied; fall back cleanly otherwise.
      let { error } = hasExtendedFields
        ? await supabase.from('users').upsert(extendedUpsert)
        : await supabase.from('users').upsert(baseUpsert);
      if (error && hasExtendedFields) {
        const fallbackRes = await supabase.from('users').upsert(baseUpsert);
        error = fallbackRes.error;
      }
      if (!error) {
        ensuredRemoteUsers.add(userId);
      }
      const badgeRows = toSupabaseUserBadgeRows(userId, profile.badges);
      if (badgeRows.length > 0) {
        const { error: badgeErr } = await supabase
          .from('user_badges')
          .upsert(badgeRows, { onConflict: 'user_id,badge_id', ignoreDuplicates: true });
        if (badgeErr) {
          console.warn('Supabase user_badges upsert warning:', badgeErr.message);
        }
      }
    } catch (err) {
      console.warn('Supabase saveProfileToDb error:', err);
    }
  }
}

// ----------------------------------------------------------------------------
// BOOKS / CONTENTS
// ----------------------------------------------------------------------------

export async function getBooksFromDb(userId: string): Promise<Book[]> {
  let localBooks: Book[] = await readLocal<Book[]>(KEYS.BOOKS, userId, [], isArray);

  if (localBooks.length === 0) {
    try {
      const corruptRaw = await readCorruptBackup(KEYS.BOOKS, userId);
      if (corruptRaw) {
        const salvaged = salvageJsonObjects(corruptRaw, (item): item is Book =>
          Boolean(sanitizeBook(item)),
        );
        if (salvaged.length > 0) {
          localBooks = salvaged.map(sanitizeBook).filter((b): b is Book => b !== null);
          console.info(`Recovered ${localBooks.length} book(s) from corrupt storage backup.`);
          await AsyncStorage.setItem(
            userStorageKey(KEYS.BOOKS, userId),
            JSON.stringify(localBooks),
          ).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('Error attempting book salvage from backup:', err);
    }
  }

  const cleanBooks: Book[] = localBooks
    .map(sanitizeBook)
    .filter((b): b is Book => b !== null);

  if (canSyncCloud(userId)) {
    try {
      const [{ data: contentData, error: contentError }, { data: progressData }] = await Promise.all([
        supabase.from('contents').select('*').eq('owner_id', userId),
        supabase.from('user_content_progress').select('*').eq('user_id', userId),
      ]);

      if (contentData && !contentError && (contentData.length > 0 || (progressData && progressData.length > 0))) {
        let segmentRowsByBookId: Record<string, Segment[]> = {};
        const contentIds = contentData
          .map((r: any) => r?.id)
          .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);
        if (contentIds.length > 0) {
          try {
            const { data: segmentData, error: segErr } = await supabase
              .from('segments')
              .select('*')
              .in('content_id', contentIds)
              .order('index', { ascending: true });
            if (segmentData && !segErr) {
              segmentRowsByBookId = fromSupabaseSegmentRows(segmentData);
            }
          } catch {
            // graceful fallback if segments unavailable
          }
        }

        const mergedBooks = mergeLocalAndRemoteBooks(
          cleanBooks,
          contentData,
          Array.isArray(progressData) ? progressData : [],
          segmentRowsByBookId,
        );
        await AsyncStorage.setItem(
          userStorageKey(KEYS.BOOKS, userId),
          JSON.stringify(mergedBooks),
        );
        return mergedBooks;
      }
    } catch (err) {
      console.warn('Supabase getBooksFromDb fallback to local:', err);
    }
  }

  return cleanBooks;
}

export async function saveBookToDb(userId: string, book: Book): Promise<void> {
  const sanitized = sanitizeBook(book) || book;
  const rawList: Book[] = await readLocal<Book[]>(KEYS.BOOKS, userId, [], isArray);
  const list: Book[] = rawList
    .map(sanitizeBook)
    .filter((b): b is Book => b !== null);

  const idx = list.findIndex((b) => b.id === sanitized.id);
  if (idx >= 0) {
    list[idx] = sanitized;
  } else {
    list.push(sanitized);
  }
  await AsyncStorage.setItem(userStorageKey(KEYS.BOOKS, userId), JSON.stringify(list));

  if (canSyncCloud(userId)) {
    try {
      await ensureRemoteUserRow(userId);
      const baseContentRow = {
        id: sanitized.id,
        owner_id: userId,
        title: sanitized.title,
        author: sanitized.author,
        source_type: sanitized.sourceType || 'text',
        word_count: sanitized.wordCount || 0,
        cover_color: sanitized.coverColor,
        status: 'ready',
        updated_at: new Date().toISOString(),
      };
      const richContentRes = await supabase.from('contents').upsert({
        ...baseContentRow,
        bookmarks: Array.isArray(sanitized.bookmarks) ? sanitized.bookmarks : [],
        highlights: Array.isArray(sanitized.highlights) ? sanitized.highlights : [],
        pages: Array.isArray(sanitized.pages) ? sanitized.pages : null,
        ...(sanitized.originalFileUrl ? { original_file_url: sanitized.originalFileUrl } : {}),
        ...(sanitized.originalFileName ? { original_file_name: sanitized.originalFileName } : {}),
        ...(sanitized.originalFormat ? { original_format: sanitized.originalFormat } : {}),
        ...(sanitized.originalMimeType ? { original_mime_type: sanitized.originalMimeType } : {}),
      });
      if (richContentRes.error) {
        const midContentRes = await supabase.from('contents').upsert({
          ...baseContentRow,
          bookmarks: Array.isArray(sanitized.bookmarks) ? sanitized.bookmarks : [],
          highlights: Array.isArray(sanitized.highlights) ? sanitized.highlights : [],
          pages: Array.isArray(sanitized.pages) ? sanitized.pages : null,
        });
        if (midContentRes.error) {
          await supabase.from('contents').upsert(baseContentRow);
        }
      }

      const segmentRows = toSupabaseSegmentRows(sanitized);
      if (segmentRows.length > 0) {
        try {
          const segRes = await supabase.from('segments').upsert(segmentRows);
          if (segRes.error) {
            const legacyRows = segmentRows.map(({ paragraphs: _p, ...rest }) => rest);
            await supabase.from('segments').upsert(legacyRows);
          }
        } catch {
          // best-effort segment metadata sync
        }
      }

      const progressRow = toSupabaseContentProgressRow(userId, sanitized);
      try {
        await supabase.from('user_content_progress').upsert(progressRow);
      } catch {
        // best-effort progress sync
      }
    } catch (err) {
      console.warn('Supabase saveBookToDb error:', err);
    }
  }
}

export async function deleteBookFromDb(userId: string, bookId: string): Promise<void> {
  const rawList: Book[] = await readLocal<Book[]>(KEYS.BOOKS, userId, [], isArray);
  const list: Book[] = rawList
    .map(sanitizeBook)
    .filter((b): b is Book => b !== null);

  const updated = list.filter((b) => b.id !== bookId);
  await AsyncStorage.setItem(userStorageKey(KEYS.BOOKS, userId), JSON.stringify(updated));

  if (canSyncCloud(userId)) {
    try {
      try {
        await supabase.from('user_content_progress').delete().eq('content_id', bookId).eq('user_id', userId);
      } catch {
        // ignore if table/row unavailable
      }
      try {
        await supabase.from('segments').delete().eq('content_id', bookId);
      } catch {
        // ignore if table/row unavailable
      }
      await supabase.from('contents').delete().eq('id', bookId).eq('owner_id', userId);
    } catch (err) {
      console.warn('Supabase deleteBookFromDb error:', err);
    }
  }
}

// ----------------------------------------------------------------------------
// SESSIONS & DAILY ACTIVITY
// ----------------------------------------------------------------------------

export async function getSessionsFromDb(userId: string): Promise<ReadingSession[]> {
  let local: ReadingSession[] = await readLocal<ReadingSession[]>(
    KEYS.SESSIONS,
    userId,
    [],
    isArray,
  );

  if (local.length === 0) {
    try {
      const corruptRaw = await readCorruptBackup(KEYS.SESSIONS, userId);
      if (corruptRaw) {
        const salvaged = salvageJsonObjects(corruptRaw, (item): item is ReadingSession =>
          Boolean(sanitizeSession(item)),
        );
        if (salvaged.length > 0) {
          local = salvaged.map(sanitizeSession).filter((s): s is ReadingSession => s !== null);
          console.info(`Recovered ${local.length} session(s) from corrupt storage backup.`);
          await AsyncStorage.setItem(
            userStorageKey(KEYS.SESSIONS, userId),
            JSON.stringify(local),
          ).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('Error attempting session salvage from backup:', err);
    }
  }

  const cleanSessions = local
    .map(sanitizeSession)
    .filter((s): s is ReadingSession => s !== null);

  if (canSyncCloud(userId)) {
    try {
      const { data, error } = await supabase
        .from('reading_sessions')
        .select('*')
        .eq('user_id', userId)
        .order('started_at', { ascending: false });

      if (data && !error && data.length > 0) {
        const merged = mergeLocalAndRemoteSessions(cleanSessions, data);
        await AsyncStorage.setItem(
          userStorageKey(KEYS.SESSIONS, userId),
          JSON.stringify(merged),
        ).catch(() => {});
        return merged;
      }
    } catch (err) {
      console.warn('Supabase getSessionsFromDb fallback to local:', err);
    }
  }

  return cleanSessions;
}

export async function saveSessionToDb(userId: string, session: ReadingSession): Promise<void> {
  const sanitized = sanitizeSession(session) || session;
  const rawList: ReadingSession[] = await readLocal<ReadingSession[]>(
    KEYS.SESSIONS,
    userId,
    [],
    isArray,
  );
  const list: ReadingSession[] = rawList
    .map(sanitizeSession)
    .filter((s): s is ReadingSession => s !== null);

  list.unshift(sanitized);
  await AsyncStorage.setItem(userStorageKey(KEYS.SESSIONS, userId), JSON.stringify(list));

  if (canSyncCloud(userId)) {
    try {
      await ensureRemoteUserRow(userId);
      await supabase.from('reading_sessions').insert(toSupabaseSessionRow(userId, sanitized));
    } catch (err) {
      console.warn('Supabase saveSessionToDb error:', err);
    }
  }
}

export async function getDailyActivitiesFromDb(userId: string): Promise<DailyActivity[]> {
  let local: DailyActivity[] = await readLocal<DailyActivity[]>(
    KEYS.DAILY,
    userId,
    [],
    isArray,
  );

  if (local.length === 0) {
    try {
      const corruptRaw = await readCorruptBackup(KEYS.DAILY, userId);
      if (corruptRaw) {
        const salvaged = salvageJsonObjects(corruptRaw, (item): item is DailyActivity =>
          Boolean(sanitizeDailyActivity(item)),
        );
        if (salvaged.length > 0) {
          local = salvaged
            .map(sanitizeDailyActivity)
            .filter((d): d is DailyActivity => d !== null);
          console.info(`Recovered ${local.length} daily activity record(s) from corrupt storage backup.`);
          await AsyncStorage.setItem(
            userStorageKey(KEYS.DAILY, userId),
            JSON.stringify(local),
          ).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('Error attempting daily activity salvage from backup:', err);
    }
  }

  const cleanDaily = local
    .map(sanitizeDailyActivity)
    .filter((d): d is DailyActivity => d !== null);

  if (canSyncCloud(userId)) {
    try {
      const { data, error } = await supabase
        .from('daily_activity')
        .select('*')
        .eq('user_id', userId)
        .order('date', { ascending: false });

      if (data && !error && data.length > 0) {
        const merged = mergeLocalAndRemoteDaily(cleanDaily, data);
        await AsyncStorage.setItem(
          userStorageKey(KEYS.DAILY, userId),
          JSON.stringify(merged),
        ).catch(() => {});
        return merged;
      }
    } catch (err) {
      console.warn('Supabase getDailyActivitiesFromDb fallback to local:', err);
    }
  }

  return cleanDaily;
}

export async function saveDailyActivityToDb(
  userId: string,
  act: DailyActivity,
): Promise<void> {
  const sanitized = sanitizeDailyActivity(act) || act;
  const rawList: DailyActivity[] = await readLocal<DailyActivity[]>(
    KEYS.DAILY,
    userId,
    [],
    isArray,
  );
  const list: DailyActivity[] = rawList
    .map(sanitizeDailyActivity)
    .filter((d): d is DailyActivity => d !== null);

  const idx = list.findIndex((a) => a.date === sanitized.date);
  if (idx >= 0) {
    list[idx] = sanitized;
  } else {
    list.push(sanitized);
  }
  await AsyncStorage.setItem(userStorageKey(KEYS.DAILY, userId), JSON.stringify(list));

  if (canSyncCloud(userId)) {
    try {
      await ensureRemoteUserRow(userId);
      await supabase.from('daily_activity').upsert({
        user_id: userId,
        date: sanitized.date,
        minutes_read: sanitized.minutesRead,
        xp_earned: sanitized.xpEarned,
        goal_met: sanitized.goalMet,
      });
    } catch (err) {
      console.warn('Supabase saveDailyActivityToDb error:', err);
    }
  }
}
