import { getSupabaseAdmin } from './supabase';

interface PdfOwnershipEntry {
  ownerId: string;
  createdAt: number;
}

const MAX_PDF_OWNERSHIP_ENTRIES = 5000;
const MAX_SAVED_PDF_ENTRIES = 10000;
const memPdfOwners = new Map<string, PdfOwnershipEntry>();
const memSavedPdfs = new Set<string>();

function isMissingTableError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const msg = typeof error.message === 'string' ? error.message : '';
  return /relation .* does not exist|could not find the table|schema cache/i.test(msg);
}

export function resetPdfOwnershipForTest(): void {
  memPdfOwners.clear();
  memSavedPdfs.clear();
}

export function recordPdfOwner(bookId: string, ownerId: string): void {
  if (!memPdfOwners.has(bookId) && memPdfOwners.size >= MAX_PDF_OWNERSHIP_ENTRIES) {
    const oldest = memPdfOwners.keys().next().value;
    if (oldest !== undefined) memPdfOwners.delete(oldest);
  }
  memPdfOwners.set(bookId, { ownerId, createdAt: Date.now() });
}

export function markPdfSaved(bookId: string, ownerId?: string): void {
  if (!memSavedPdfs.has(bookId) && memSavedPdfs.size >= MAX_SAVED_PDF_ENTRIES) {
    const oldest = memSavedPdfs.values().next().value;
    if (oldest !== undefined) memSavedPdfs.delete(oldest);
  }
  memSavedPdfs.add(bookId);
  if (ownerId) {
    recordPdfOwner(bookId, ownerId);
  }
}

export function clearPdfOwner(bookId: string): void {
  memPdfOwners.delete(bookId);
  memSavedPdfs.delete(bookId);
}

export async function isPdfBookSaved(
  bookId: string,
): Promise<'saved' | 'unsaved' | 'unknown'> {
  if (memSavedPdfs.has(bookId)) {
    return 'saved';
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return 'unknown';
  }

  try {
    const { data: contentsRows, error: contentsError } = await supabase
      .from('contents')
      .select('id')
      .eq('id', bookId)
      .limit(1);

    if (contentsError) {
      return 'unknown';
    }
    if (Array.isArray(contentsRows) && contentsRows.length > 0) {
      markPdfSaved(bookId);
      return 'saved';
    }

    const { data: sharedRows, error: sharedError } = await supabase
      .from('family_shared_books')
      .select('book_id')
      .eq('book_id', bookId)
      .limit(1);

    if (sharedError) {
      if (!isMissingTableError(sharedError)) {
        return 'unknown';
      }
    } else if (Array.isArray(sharedRows) && sharedRows.length > 0) {
      markPdfSaved(bookId);
      return 'saved';
    }

    return 'unsaved';
  } catch {
    return 'unknown';
  }
}

export async function getPdfOwner(
  bookId: string,
  requester: { id: string; isGuest?: boolean },
): Promise<string | null> {
  const mem = memPdfOwners.get(bookId);
  if (mem) return mem.ownerId;

  if (requester.isGuest || requester.id.startsWith('guest:')) {
    return null;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

  try {
    const { data, error } = await supabase
      .from('contents')
      .select('owner_id')
      .eq('id', bookId)
      .single();
    if (!error && data?.owner_id) {
      return String(data.owner_id);
    }
  } catch {
    // Ignore cloud lookup failures so deletion falls back safely
  }

  return null;
}
