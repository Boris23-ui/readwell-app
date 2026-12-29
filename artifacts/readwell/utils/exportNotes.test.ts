import Module from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockPlatform = vi.hoisted(() => ({ OS: 'web' as 'web' | 'ios' | 'android' }));
const mockShare = vi.hoisted(() => vi.fn(async () => ({ action: 'sharedAction' })));

vi.mock('react-native', () => ({
  Platform: mockPlatform,
  Share: { share: mockShare },
}));

import {
  buildCsvExport,
  buildMarkdownExport,
  escapeCsvField,
  exportReaderNotes,
} from './exportNotes';
import type { Book, Flashcard } from '@/types';

const mockLegacyFs = {
  cacheDirectory: 'file:///cache/' as string | null,
  EncodingType: { UTF8: 'utf8' },
  writeAsStringAsync: vi.fn(async () => {}),
};

const mockFs = {
  cacheDirectory: 'file:///fallback-cache/' as string | null,
  EncodingType: { UTF8: 'utf8' },
  writeAsStringAsync: vi.fn(async () => {}),
};

const originalModuleLoad = (Module as any)._load;
let moduleOverrides: Record<string, any> = {};

const SAMPLE_BOOK: Book = {
  id: 'b1',
  title: 'Deep Reading, Vol. 1',
  author: 'A. Writer',
  content: 'Sample content',
  segments: [{ index: 0, paragraphs: ['Sample content'] }],
  status: 'in_progress',
  createdAt: '2026-11-28T00:00:00.000Z',
  wordCount: 2,
  currentSegmentIndex: 0,
  coverColor: '#CF6D4D',
  bookmarks: [
    { id: 'bm1', segmentIndex: 0, pageNumber: 2, label: 'Opening thesis', createdAt: '2026-11-28T00:00:00.000Z' },
  ],
  highlights: [
    { id: 'hl1', segmentIndex: 0, text: 'Attention needs "clear cadence".', note: 'Core habit rule', createdAt: '2026-11-28T00:00:00.000Z' },
  ],
};

const SAMPLE_CARDS: Flashcard[] = [
  {
    id: 'fc1',
    front: 'Testing Effect',
    back: 'Active recall strengthens memory more than rereading.',
    bookTitle: 'Deep Reading, Vol. 1',
    chapter: 1,
    cardType: 'concept',
    easeFactor: 2.5,
    intervalDays: 1,
    repetitions: 0,
    nextReview: '2026-11-29T00:00:00.000Z',
    createdAt: '2026-11-28T00:00:00.000Z',
  },
];

describe('utils/exportNotes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPlatform.OS = 'web';
    mockLegacyFs.cacheDirectory = 'file:///cache/';
    mockLegacyFs.writeAsStringAsync.mockResolvedValue(undefined);
    mockFs.cacheDirectory = 'file:///fallback-cache/';
    mockFs.writeAsStringAsync.mockResolvedValue(undefined);
    moduleOverrides = {
      'expo-file-system/legacy': mockLegacyFs,
      'expo-file-system': mockFs,
    };
    (Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
      if (Object.prototype.hasOwnProperty.call(moduleOverrides, request)) {
        const entry = moduleOverrides[request];
        if (entry instanceof Error) throw entry;
        return entry;
      }
      return originalModuleLoad.call(this, request, parent, isMain);
    };
  });

  afterEach(() => {
    (Module as any)._load = originalModuleLoad;
  });

  it('escapes commas, quotes, and newlines according to RFC-4180', () => {
    expect(escapeCsvField('plain')).toBe('plain');
    expect(escapeCsvField('a, b')).toBe('"a, b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
  });

  it('builds structured Markdown containing bookmarks, highlights, and flashcards', () => {
    const md = buildMarkdownExport({
      userName: 'Alex',
      books: [SAMPLE_BOOK],
      flashcards: SAMPLE_CARDS,
    });
    expect(md).toContain('# Lire Reading Notes & Flashcards');
    expect(md).toContain('**Reader:** Alex');
    expect(md).toContain('Opening thesis');
    expect(md).toContain('> Attention needs "clear cadence".');
    expect(md).toContain('**Testing Effect**');
  });

  it('builds CSV rows with escaped book titles and quotes', () => {
    const csv = buildCsvExport({
      books: [SAMPLE_BOOK],
      flashcards: SAMPLE_CARDS,
    });
    const lines = csv.split('\n');
    expect(lines).toHaveLength(4); // header + bookmark + highlight + flashcard
    expect(lines[1]).toContain('"Deep Reading, Vol. 1"');
    expect(lines[2]).toContain('"Attention needs ""clear cadence""."');
    expect(lines[3]).toContain('Flashcard (concept)');
  });

  it('writes cache file and shares real file url on iOS when expo-file-system/legacy is available', async () => {
    mockPlatform.OS = 'ios';

    const result = await exportReaderNotes('markdown', {
      userName: 'Alex',
      books: [SAMPLE_BOOK],
      flashcards: SAMPLE_CARDS,
    });

    expect(result.filename).toMatch(/^lire-notes-\d{4}-\d{2}-\d{2}\.md$/);
    expect(mockLegacyFs.writeAsStringAsync).toHaveBeenCalledWith(
      `file:///cache/${result.filename}`,
      result.content,
      { encoding: 'utf8' },
    );
    expect(mockShare).toHaveBeenCalledWith({
      url: `file:///cache/${result.filename}`,
      title: result.filename,
      message: result.content,
    });
  });

  it('falls back to expo-file-system on iOS when legacy module lacks cacheDirectory', async () => {
    mockPlatform.OS = 'ios';
    mockLegacyFs.cacheDirectory = null;

    const result = await exportReaderNotes('csv', {
      books: [SAMPLE_BOOK],
      flashcards: SAMPLE_CARDS,
    });

    expect(result.filename).toMatch(/^lire-notes-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(mockLegacyFs.writeAsStringAsync).not.toHaveBeenCalled();
    expect(mockFs.writeAsStringAsync).toHaveBeenCalledWith(
      `file:///fallback-cache/${result.filename}`,
      result.content,
      { encoding: 'utf8' },
    );
    expect(mockShare).toHaveBeenCalledWith({
      url: `file:///fallback-cache/${result.filename}`,
      title: result.filename,
      message: result.content,
    });
  });

  it('falls back to sharing title and message on iOS when file-system write fails', async () => {
    mockPlatform.OS = 'ios';
    mockLegacyFs.writeAsStringAsync.mockRejectedValueOnce(new Error('disk full'));

    const result = await exportReaderNotes('markdown', {
      books: [SAMPLE_BOOK],
      flashcards: SAMPLE_CARDS,
    });

    expect(mockShare).toHaveBeenCalledWith({
      title: result.filename,
      message: result.content,
    });
  });

  it('falls back to sharing title and message on iOS when no file-system module is available', async () => {
    mockPlatform.OS = 'ios';
    moduleOverrides = {
      'expo-file-system/legacy': new Error('Cannot find module expo-file-system/legacy'),
      'expo-file-system': new Error('Cannot find module expo-file-system'),
    };

    const result = await exportReaderNotes('csv', {
      books: [SAMPLE_BOOK],
      flashcards: SAMPLE_CARDS,
    });

    expect(mockShare).toHaveBeenCalledWith({
      title: result.filename,
      message: result.content,
    });
  });

  it('shares title and message without url on Android', async () => {
    mockPlatform.OS = 'android';

    const result = await exportReaderNotes('markdown', {
      books: [SAMPLE_BOOK],
      flashcards: SAMPLE_CARDS,
    });

    expect(mockShare).toHaveBeenCalledWith({
      title: result.filename,
      message: result.content,
    });
  });
});
