import AsyncStorage from '@react-native-async-storage/async-storage';
import { Question } from '@/types';
import { parseStoredJson, isArray, userStorageKey } from './safeStorage';

export interface ReviewItem {
  id: string;
  bookId: string;
  bookTitle: string;
  question: Question;
  originalAnswer: number;
  addedAt: string;
  nextReviewAt: string;
  stage: number; // 0 = 2 days, 1 = 7 days, 2 = 30 days
}

const REVIEW_QUEUE_KEY = '@readwell/review-queue';
const LEGACY_REVIEW_OWNER_KEY = '@readwell/legacy-review-queue-owner';

function normalizeUserId(userId?: string): string {
  const trimmed = (userId || '').trim();
  return trimmed || 'guest_user';
}

function isValidReviewItem(item: unknown): item is ReviewItem {
  if (!item || typeof item !== 'object') return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.bookId === 'string' &&
    typeof r.nextReviewAt === 'string' &&
    typeof r.stage === 'number' &&
    Boolean(r.question && typeof r.question === 'object')
  );
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 15);
}

async function readQueueForUser(userId?: string): Promise<{ scopedKey: string; items: ReviewItem[] }> {
  const uid = normalizeUserId(userId);
  const scopedKey = userStorageKey(REVIEW_QUEUE_KEY, uid);
  try {
    let data = await AsyncStorage.getItem(scopedKey);

    if (data === null) {
      try {
        const legacyRaw = await AsyncStorage.getItem(REVIEW_QUEUE_KEY);
        if (legacyRaw !== null) {
          const owner = await AsyncStorage.getItem(LEGACY_REVIEW_OWNER_KEY);
          if (!owner || owner === uid) {
            data = legacyRaw;
            await AsyncStorage.setItem(LEGACY_REVIEW_OWNER_KEY, uid);
            await AsyncStorage.setItem(scopedKey, legacyRaw);
          }
        }
      } catch {
        // ignore migration failure
      }
    }

    const { value, corrupt } = parseStoredJson<unknown[]>(data, [], isArray);
    if (corrupt && data) {
      await AsyncStorage.setItem(`${scopedKey}.corrupt`, data).catch(() => {});
    }
    return { scopedKey, items: value.filter(isValidReviewItem) };
  } catch {
    return { scopedKey, items: [] };
  }
}

export async function getReviewQueue(userId?: string): Promise<ReviewItem[]> {
  const { items } = await readQueueForUser(userId);
  return items;
}

export async function addMissedQuestion(
  bookId: string,
  bookTitle: string,
  question: Question,
  originalAnswer: number,
  userId?: string,
): Promise<void> {
  const { scopedKey, items: queue } = await readQueueForUser(userId);

  // Calculate next review (2 days from now)
  const nextDate = new Date();
  nextDate.setDate(nextDate.getDate() + 2);

  // Deduplicate by bookId + prompt so missing the same question twice resets its schedule instead of duplicating
  const existingIdx = queue.findIndex(
    item => item.bookId === bookId && item.question?.prompt === question.prompt,
  );
  if (existingIdx >= 0) {
    queue[existingIdx] = {
      ...queue[existingIdx],
      originalAnswer,
      nextReviewAt: nextDate.toISOString(),
      stage: 0,
    };
    await AsyncStorage.setItem(scopedKey, JSON.stringify(queue));
    return;
  }

  const newItem: ReviewItem = {
    id: generateId(),
    bookId,
    bookTitle,
    question,
    originalAnswer,
    addedAt: new Date().toISOString(),
    nextReviewAt: nextDate.toISOString(),
    stage: 0,
  };

  queue.push(newItem);
  await AsyncStorage.setItem(scopedKey, JSON.stringify(queue));
}

export async function removeBookFromReviewQueue(bookId: string, userId?: string): Promise<void> {
  const { scopedKey, items: queue } = await readQueueForUser(userId);
  const filtered = queue.filter(item => item.bookId !== bookId);
  if (filtered.length !== queue.length) {
    await AsyncStorage.setItem(scopedKey, JSON.stringify(filtered));
  }
}

export async function getDueReviews(limit = 5, userId?: string): Promise<ReviewItem[]> {
  const queue = await getReviewQueue(userId);
  const now = new Date().toISOString();

  return queue
    .filter(item => item.nextReviewAt <= now)
    .sort((a, b) => a.nextReviewAt.localeCompare(b.nextReviewAt))
    .slice(0, limit);
}

export async function processReviewResult(
  itemId: string,
  correct: boolean,
  userId?: string,
): Promise<void> {
  const { scopedKey, items: queue } = await readQueueForUser(userId);
  const idx = queue.findIndex(i => i.id === itemId);
  if (idx === -1) return;

  const item = queue[idx];

  if (correct) {
    if (item.stage === 0) {
      item.stage = 1;
      const nextDate = new Date();
      nextDate.setDate(nextDate.getDate() + 7);
      item.nextReviewAt = nextDate.toISOString();
    } else if (item.stage === 1) {
      item.stage = 2;
      const nextDate = new Date();
      nextDate.setDate(nextDate.getDate() + 30);
      item.nextReviewAt = nextDate.toISOString();
    } else {
      queue.splice(idx, 1);
    }
  } else {
    item.stage = 0;
    const nextDate = new Date();
    nextDate.setDate(nextDate.getDate() + 1);
    item.nextReviewAt = nextDate.toISOString();
  }

  await AsyncStorage.setItem(scopedKey, JSON.stringify(queue));
}
