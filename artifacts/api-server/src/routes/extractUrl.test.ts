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
import { isBlockedIp } from '../lib/urlSafety';

describe('POST /api/extract-url (SSRF protection & article extraction)', () => {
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

  it('detects all private/loopback/link-local/CGNAT/IPv6-mapped blocked IPs', () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('0.0.0.0')).toBe(true);
    expect(isBlockedIp('10.20.30.40')).toBe(true);
    expect(isBlockedIp('100.64.0.1')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
    expect(isBlockedIp('172.16.0.1')).toBe(true);
    expect(isBlockedIp('172.31.255.254')).toBe(true);
    expect(isBlockedIp('192.168.1.1')).toBe(true);
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('fc00::1')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
    expect(isBlockedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIp('::ffff:7f00:1')).toBe(true);
    expect(isBlockedIp('::ffff:0:127.0.0.1')).toBe(true);
    expect(isBlockedIp('64:ff9b:1::127.0.0.1')).toBe(true);
    expect(isBlockedIp('100::1')).toBe(true);
    expect(isBlockedIp('2001:0:4136:e378:8000:63bf:3fff:fdd2')).toBe(true);

    expect(isBlockedIp('93.184.216.34')).toBe(false);
    expect(isBlockedIp('172.32.0.1')).toBe(false);
    expect(isBlockedIp('2606:4700:4700::1111')).toBe(false);
    expect(isBlockedIp('2001:4860:4860::8888')).toBe(false);
  });

  it('rejects non-HTTP(S) schemes, embedded credentials, localhost, and private IPs before fetch', async () => {
    for (const badUrl of [
      'file:///etc/passwd',
      'ftp://example.com/file.txt',
      'javascript:alert(1)',
      'https://user:pass@example.com/article',
      'http://localhost:3000/api/healthz',
      'http://127.0.0.1/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/internal',
      'http://192.168.1.10/router',
      'http://[::1]/secret',
      'http://[::ffff:127.0.0.1]/secret',
      'http://[::ffff:0:127.0.0.1]/secret',
      'http://[64:ff9b:1::127.0.0.1]/secret',
      'http://[100::1]/secret',
      'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/secret',
      'http://metadata.google.internal/computeMetadata/v1/',
    ]) {
      const res = await request(app)
        .post('/api/extract-url')
        .set('X-ReadWell-Guest-Id', 'ssrf_tester')
        .send({ url: badUrl });

      expect(res.status).toBe(400);
      expect(['INVALID_URL', 'INVALID_URL_SCHEME', 'SSRF_BLOCKED']).toContain(
        res.body.code,
      );
    }

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('blocks hostnames whose DNS resolves to a private IP before calling fetch', async () => {
    mockLookup.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);

    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'dns_ssrf')
      .send({ url: 'https://rebind.example.com/article' })
      .expect(400);

    expect(res.body.code).toBe('SSRF_BLOCKED');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('blocks HTTP redirects targeting private/metadata IPs on redirect hop', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
      }),
    );

    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'redir_ssrf')
      .send({ url: 'https://public.example.com/redirect' })
      .expect(400);

    expect(res.body.code).toBe('SSRF_BLOCKED');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported content types (415) and oversized responses (413) without burning quota', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('binary', {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      }),
    );

    await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'type_size_user')
      .send({ url: 'https://example.com/file.pdf' })
      .expect(415);

    mockFetch.mockResolvedValueOnce(
      new Response('<html><body>ok</body></html>', {
        status: 200,
        headers: {
          'Content-Type': 'text/html',
          'Content-Length': String(3 * 1024 * 1024),
        },
      }),
    );

    await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'type_size_user')
      .send({ url: 'https://example.com/huge.html' })
      .expect(413);

    const ent = await request(app)
      .get('/api/billing/entitlements')
      .set('X-ReadWell-Guest-Id', 'type_size_user')
      .expect(200);
    expect(ent.body.usage.extracts).toBe(0);
  });

  it('returns 504 UPSTREAM_TIMEOUT when fetch aborts on timeout', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    mockFetch.mockRejectedValueOnce(abortErr);

    const res = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'timeout_user')
      .send({ url: 'https://slow.example.com/article' })
      .expect(504);

    expect(res.body.code).toBe('UPSTREAM_TIMEOUT');
  });

  it('extracts clean article title, author, text, wordCount, sourceUrl and enforces 3/day Free limit', async () => {
    const sampleHtml = `
      <!doctype html>
      <html>
        <head>
          <title>Site Wrapper | The Joy of Deep Reading</title>
          <meta property="og:title" content="The Joy of Deep Reading &amp; Reflection" />
          <meta name="author" content="Ada Lovelace" />
        </head>
        <body>
          <nav>Home | Pricing | Login</nav>
          <article>
            <h1>The Joy of Deep Reading</h1>
            <p>Deep reading invites our minds to slow down and trace complex arguments across paragraphs and chapters.</p>
            <p>When readers pause to synthesize what they have encountered, comprehension deepens and lasting insight emerges naturally.</p>
            <script>console.log("ignore me");</script>
          </article>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `;

    mockFetch.mockImplementation(() =>
      Promise.resolve(
        new Response(sampleHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      ),
    );

    for (let i = 0; i < 3; i++) {
      const res = await request(app)
        .post('/api/extract-url')
        .set('X-ReadWell-Guest-Id', 'article_user')
        .send({ url: 'https://blog.example.com/deep-reading' })
        .expect(200);

      expect(res.body.title).toBe('The Joy of Deep Reading & Reflection');
      expect(res.body.author).toBe('Ada Lovelace');
      expect(res.body.sourceUrl).toBe('https://blog.example.com/deep-reading');
      expect(res.body.text).toContain('Deep reading invites our minds to slow down');
      expect(res.body.text).not.toContain('ignore me');
      expect(res.body.text).not.toContain('Home | Pricing');
      expect(res.body.wordCount).toBeGreaterThan(20);
    }

    // 4th extract on Free tier -> 402 UPGRADE_REQUIRED
    const blocked = await request(app)
      .post('/api/extract-url')
      .set('X-ReadWell-Guest-Id', 'article_user')
      .send({ url: 'https://blog.example.com/deep-reading' })
      .expect(402);

    expect(blocked.body).toEqual({
      code: 'UPGRADE_REQUIRED',
      feature: 'dailyExtracts',
      tier: 'free',
      limit: 3,
      used: 3,
      message: expect.any(String),
    });
  });
});
