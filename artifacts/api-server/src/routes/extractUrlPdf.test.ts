import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

const { mockLookup } = vi.hoisted(() => ({
  mockLookup: vi.fn(),
}));

vi.mock('node:dns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns')>();
  return {
    ...actual,
    promises: {
      ...actual.promises,
      lookup: mockLookup,
    },
  };
});

import app from '../app';
import { resetEntitlementsForTest } from '../lib/entitlements';

/** Builds a minimal, valid text PDF (one line of text per page) with a correct xref table. */
function buildTextPdf(pageTexts: string[], title?: string): Buffer {
  const objects: string[] = [];
  const pageCount = pageTexts.length;
  // 1 = catalog, 2 = pages, 3 = font, 4 = info, then (page, content) pairs
  const firstPageObj = 5;
  const kids = pageTexts.map((_, i) => `${firstPageObj + i * 2} 0 R`).join(' ');
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = title ? `<< /Title (${title}) /Author (Ada Lovelace) >>` : '<< >>';
  pageTexts.forEach((text, i) => {
    const pageObj = firstPageObj + i * 2;
    const contentObj = pageObj + 1;
    const stream = `BT /F1 12 Tf 72 700 Td (${text}) Tj ET`;
    objects[pageObj] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentObj} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    objects[contentObj] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xrefStart = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) {
    out += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function pdfResponse(buf: Buffer, headers: Record<string, string> = {}): Response {
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: { 'Content-Type': 'application/pdf', ...headers },
  });
}

describe('POST /api/extract-url — PDF support (browser extension "save this PDF")', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    resetEntitlementsForTest();
    vi.stubGlobal('fetch', mockFetch);
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetEntitlementsForTest();
  });

  it('extracts text, metadata and counts one extension save', async () => {
    const pdf = buildTextPdf(['Attention is all you need said the researchers'], 'Attention Paper');
    mockFetch.mockResolvedValueOnce(pdfResponse(pdf));

    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'pdf_user_1')
      .send({ url: 'https://example.com/papers/attention.pdf', source: 'extension' })
      .expect(200);

    expect(res.body.kind).toBe('pdf');
    expect(res.body.title).toBe('Attention Paper');
    expect(res.body.author).toBe('Ada Lovelace');
    expect(res.body.text).toContain('Attention is all you need');
    expect(res.body.totalPages).toBe(1);
    expect(res.body.truncated).toBe(false);

    const ent = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'pdf_user_1')
      .expect(200);
    expect(ent.body.usage.extracts).toBe(1);
    expect(ent.body.usage.extensionSavesMonth).toBe(1);
  });

  it('falls back to the file name for the title when the PDF has no metadata', async () => {
    mockFetch.mockResolvedValueOnce(pdfResponse(buildTextPdf(['A readable sentence about reading habits'])));
    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'pdf_user_2')
      .send({ url: 'https://example.com/files/my-annual_report.pdf' })
      .expect(200);
    expect(res.body.title).toBe('my annual report');
  });

  it('accepts application/octet-stream when the path ends in .pdf', async () => {
    mockFetch.mockResolvedValueOnce(
      pdfResponse(buildTextPdf(['Octet stream served document with enough text']), {
        'Content-Type': 'application/octet-stream',
      }),
    );
    await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'pdf_user_3')
      .send({ url: 'https://example.com/dl/file.pdf' })
      .expect(200);
  });

  it('caps pages by plan (Free = 25) and flags truncation', async () => {
    const pages = Array.from({ length: 30 }, (_, i) => `Page number ${i + 1} contains readable words`);
    mockFetch.mockResolvedValueOnce(pdfResponse(buildTextPdf(pages)));
    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'pdf_user_4')
      .send({ url: 'https://example.com/long.pdf' })
      .expect(200);
    expect(res.body.totalPages).toBe(30);
    expect(res.body.pagesRead).toBe(25);
    expect(res.body.truncated).toBe(true);
    expect(res.body.text).toContain('Page number 25');
    expect(res.body.text).not.toContain('Page number 26');
  });

  it('rejects mislabeled payloads (HTML served as PDF) with 422 and burns no quota', async () => {
    mockFetch.mockResolvedValueOnce(pdfResponse(Buffer.from('<html><body>login required</body></html>')));
    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'pdf_user_5')
      .send({ url: 'https://example.com/secret.pdf', source: 'extension' })
      .expect(422);
    expect(res.body.code).toBe('INVALID_PDF');

    const ent = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'pdf_user_5')
      .expect(200);
    expect(ent.body.usage.extracts).toBe(0);
    expect(ent.body.usage.extensionSavesMonth).toBe(0);
  });

  it('rejects PDFs over 20 MB via Content-Length before reading the body', async () => {
    mockFetch.mockResolvedValueOnce(
      pdfResponse(buildTextPdf(['tiny']), { 'Content-Length': String(21 * 1024 * 1024) }),
    );
    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'pdf_user_6')
      .send({ url: 'https://example.com/huge.pdf' })
      .expect(413);
    expect(res.body.code).toBe('CONTENT_TOO_LARGE');
  });

  it('returns a corrupt-PDF 422 for truncated files that pass the magic check', async () => {
    mockFetch.mockResolvedValueOnce(pdfResponse(Buffer.from('%PDF-1.4\n1 0 obj\n<< /Broken')));
    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'pdf_user_7')
      .send({ url: 'https://example.com/broken.pdf' })
      .expect(422);
    expect(res.body.code).toBe('INVALID_PDF');
  });
});
