import { getSupabaseAdmin } from './supabase';

interface PdfOwnershipEntry {
  ownerId: string;
  createdAt: number;
}

const MAX_PDF_OWNERSHIP_ENTRIES = 5000;
const memPdfOwners = new Map<string, PdfOwnershipEntry>();

export function resetPdfOwnershipForTest(): void {
  memPdfOwners.clear();
}

export function recordPdfOwner(bookId: string, ownerId: string): void {
  if (!memPdfOwners.has(bookId) && memPdfOwners.size >= MAX_PDF_OWNERSHIP_ENTRIES) {
    const oldest = memPdfOwners.keys().next().value;
    if (oldest !== undefined) memPdfOwners.delete(oldest);
  }
  memPdfOwners.set(bookId, { ownerId, createdAt: Date.now() });
}

export function clearPdfOwner(bookId: string): void {
  memPdfOwners.delete(bookId);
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
