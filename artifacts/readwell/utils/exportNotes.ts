import { Platform, Share } from 'react-native';
import type { Book, Flashcard } from '@/types';

export interface NotesExportPayload {
  userName?: string;
  books: Book[];
  flashcards: Flashcard[];
}

export function escapeCsvField(value: string | number | undefined | null): string {
  const str = value == null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildMarkdownExport(payload: NotesExportPayload): string {
  const lines: string[] = [];
  const dateStr = new Date().toISOString().split('T')[0];

  lines.push(`# Lire Reading Notes & Flashcards`);
  if (payload.userName) {
    lines.push(`**Reader:** ${payload.userName}`);
  }
  lines.push(`**Exported:** ${dateStr}`);
  lines.push('');

  const annotatedBooks = payload.books.filter(
    b => (b.highlights && b.highlights.length > 0) || (b.bookmarks && b.bookmarks.length > 0),
  );

  lines.push('## Book Highlights & Bookmarks');
  lines.push('');
  if (annotatedBooks.length === 0) {
    lines.push('_No highlights or bookmarks saved yet._');
    lines.push('');
  } else {
    for (const book of annotatedBooks) {
      lines.push(`### ${book.title}${book.author ? ` — ${book.author}` : ''}`);
      lines.push('');
      if (book.bookmarks && book.bookmarks.length > 0) {
        lines.push('**Bookmarks**');
        for (const bm of book.bookmarks) {
          const pageMeta = bm.pageNumber ? ` (Page ${bm.pageNumber})` : '';
          lines.push(`- Section ${bm.segmentIndex + 1}${pageMeta}: ${bm.label}`);
        }
        lines.push('');
      }
      if (book.highlights && book.highlights.length > 0) {
        lines.push('**Highlights**');
        for (const hl of book.highlights) {
          lines.push(`> ${hl.text}`);
          if (hl.note) {
            lines.push(`- Note (Section ${hl.segmentIndex + 1}): ${hl.note}`);
          } else {
            lines.push(`- _Section ${hl.segmentIndex + 1}_`);
          }
          lines.push('');
        }
      }
    }
  }

  lines.push('## Concept Flashcards');
  lines.push('');
  if (payload.flashcards.length === 0) {
    lines.push('_No flashcards created yet._');
  } else {
    for (const card of payload.flashcards) {
      lines.push(`- **${card.front}** (${card.cardType} · ${card.bookTitle}, Ch. ${card.chapter})`);
      lines.push(`  - ${card.back}`);
    }
  }

  return lines.join('\n');
}

export function buildCsvExport(payload: NotesExportPayload): string {
  const header = ['Kind', 'BookTitle', 'SectionOrChapter', 'FrontOrHighlight', 'BackOrNote', 'CreatedAt'];
  const rows: string[] = [header.join(',')];

  for (const book of payload.books) {
    for (const bm of book.bookmarks || []) {
      rows.push(
        [
          escapeCsvField('Bookmark'),
          escapeCsvField(book.title),
          escapeCsvField(`Section ${bm.segmentIndex + 1}`),
          escapeCsvField(bm.label),
          escapeCsvField(bm.pageNumber ? `Page ${bm.pageNumber}` : ''),
          escapeCsvField(bm.createdAt),
        ].join(','),
      );
    }
    for (const hl of book.highlights || []) {
      rows.push(
        [
          escapeCsvField('Highlight'),
          escapeCsvField(book.title),
          escapeCsvField(`Section ${hl.segmentIndex + 1}`),
          escapeCsvField(hl.text),
          escapeCsvField(hl.note || ''),
          escapeCsvField(hl.createdAt),
        ].join(','),
      );
    }
  }

  for (const card of payload.flashcards) {
    rows.push(
      [
        escapeCsvField(`Flashcard (${card.cardType})`),
        escapeCsvField(card.bookTitle),
        escapeCsvField(`Ch. ${card.chapter}`),
        escapeCsvField(card.front),
        escapeCsvField(card.back),
        escapeCsvField(card.createdAt),
      ].join(','),
    );
  }

  return rows.join('\n');
}

interface LegacyFileSystemLike {
  cacheDirectory?: string | null;
  EncodingType?: { UTF8?: string };
  writeAsStringAsync?: (
    fileUri: string,
    contents: string,
    options?: { encoding?: string },
  ) => Promise<void>;
}

function getOptionalLegacyFileSystem(): LegacyFileSystemLike | null {
  try {
    const legacyMod = require('expo-file-system/legacy') as LegacyFileSystemLike | undefined;
    if (legacyMod && legacyMod.cacheDirectory && typeof legacyMod.writeAsStringAsync === 'function') {
      return legacyMod;
    }
  } catch {
    // Module unavailable in this runtime (e.g. Expo Go, Web, Node/Vitest)
  }

  try {
    const mod = require('expo-file-system') as LegacyFileSystemLike | undefined;
    if (mod && mod.cacheDirectory && typeof mod.writeAsStringAsync === 'function') {
      return mod;
    }
  } catch {
    // Module unavailable in this runtime (e.g. Expo Go, Web, Node/Vitest)
  }

  return null;
}

async function writeExportToCache(filename: string, content: string): Promise<string | null> {
  const fs = getOptionalLegacyFileSystem();
  if (!fs || !fs.cacheDirectory || typeof fs.writeAsStringAsync !== 'function') {
    return null;
  }
  try {
    const baseDir = fs.cacheDirectory.endsWith('/') ? fs.cacheDirectory : `${fs.cacheDirectory}/`;
    const fileUri = `${baseDir}${filename}`;
    const encoding = fs.EncodingType?.UTF8 ?? 'utf8';
    await fs.writeAsStringAsync(fileUri, content, { encoding });
    return fileUri;
  } catch {
    return null;
  }
}

export async function exportReaderNotes(
  format: 'markdown' | 'csv',
  payload: NotesExportPayload,
): Promise<{ content: string; filename: string }> {
  const dateStr = new Date().toISOString().split('T')[0];
  const ext = format === 'markdown' ? 'md' : 'csv';
  const mime = format === 'markdown' ? 'text/markdown;charset=utf-8' : 'text/csv;charset=utf-8';
  const filename = `lire-notes-${dateStr}.${ext}`;
  const content =
    format === 'markdown' ? buildMarkdownExport(payload) : buildCsvExport(payload);

  if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { content, filename };
  }

  const fileUri = await writeExportToCache(filename, content);
  if (Platform.OS === 'ios' && fileUri) {
    await Share.share({
      url: fileUri,
      title: filename,
      message: content,
    });
  } else {
    await Share.share({
      title: filename,
      message: content,
    });
  }

  return { content, filename };
}
