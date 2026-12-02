import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Share: { share: vi.fn() },
}));

import { buildCsvExport, buildMarkdownExport, escapeCsvField } from './exportNotes';
import type { Book, Flashcard } from '@/types';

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
    expect(md).toContain('# ReadWell Reading Notes & Flashcards');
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
});
