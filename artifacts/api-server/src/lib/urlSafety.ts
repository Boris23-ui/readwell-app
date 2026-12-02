import { promises as dns } from 'node:dns';
import net from 'node:net';

export type UrlSafetyErrorCode =
  | 'INVALID_URL'
  | 'INVALID_URL_SCHEME'
  | 'SSRF_BLOCKED'
  | 'DNS_RESOLUTION_FAILED';

export class UrlSafetyError extends Error {
  public readonly code: UrlSafetyErrorCode;
  public readonly status: number;

  constructor(message: string, code: UrlSafetyErrorCode, status = 400) {
    super(message);
    this.name = 'UrlSafetyError';
    this.code = code;
    this.status = status;
  }
}

const MAX_URL_LENGTH = 2048;

const BLOCKED_EXACT_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
];

function stripBrackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

export function isBlockedHostname(rawHostname: string): boolean {
  const clean = stripBrackets(rawHostname).trim().toLowerCase().replace(/\.+$/, '');
  if (!clean) return true;
  if (clean.includes('%')) return true;
  if (BLOCKED_EXACT_HOSTNAMES.has(clean)) return true;
  return BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => clean.endsWith(suffix));
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

export function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b, c] = octets;

  // 0.0.0.0/8 ("this network")
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (CGNAT RFC6598)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments) & 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  // 192.168.0.0/16 (RFC1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking) & 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved / broadcast)
  if (a >= 224) return true;

  return false;
}

function parseIpv6Hextets(rawIp: string): number[] | null {
  const ip = stripBrackets(rawIp).toLowerCase();
  if (!ip || ip.includes('%')) return null;

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (!token) return null;
      if (token.includes('.')) {
        // Trailing dotted-quad IPv4
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Octets(token);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        out.push(parseInt(token, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const hextets = parseSide(doubleColonParts[0]);
    return hextets && hextets.length === 8 ? hextets : null;
  }

  const left = parseSide(doubleColonParts[0]);
  const right = parseSide(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isBlockedIpv6(rawIp: string): boolean {
  const h = parseIpv6Hextets(rawIp);
  if (!h) return true;

  // :: (unspecified) and ::1 (loopback)
  const isAllZeroPrefix =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  if (isAllZeroPrefix && h[6] === 0 && (h[7] === 0 || h[7] === 1)) {
    return true;
  }

  // ::/96 (IPv4-compatible IPv6)
  if (isAllZeroPrefix) {
    return isBlockedIpv4(hextetsToIpv4(h[6], h[7]));
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (
    h[0] === 0 &&
    h[1] === 0 &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0 &&
    h[5] === 0xffff
  ) {
    return isBlockedIpv4(hextetsToIpv4(h[6], h[7]));
  }

  // ::ffff:0:0:0/96 (RFC 2765 SIIT IPv4-translated)
  if (
    h[0] === 0 &&
    h[1] === 0 &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0xffff &&
    h[5] === 0
  ) {
    return true;
  }

  // 64:ff9b::/96 (NAT64)
  if (
    h[0] === 0x0064 &&
    h[1] === 0xff9b &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0 &&
    h[5] === 0
  ) {
    return isBlockedIpv4(hextetsToIpv4(h[6], h[7]));
  }

  // 64:ff9b:1::/48 (RFC 8215 local-use NAT64)
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0x0001) {
    return true;
  }

  // 100::/64 (RFC 6666 Discard-Only)
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) {
    return true;
  }

  // 2001::/32 (RFC 4380 Teredo)
  if (h[0] === 0x2001 && h[1] === 0) {
    return true;
  }

  // 2002::/16 (6to4 embedding IPv4 in h[1], h[2])
  if (h[0] === 0x2002) {
    return isBlockedIpv4(hextetsToIpv4(h[1], h[2]));
  }

  // fc00::/7 (Unique Local Addresses)
  if ((h[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-local)
  if ((h[0] & 0xffc0) === 0xfe80) return true;

  // fec0::/10 (Deprecated site-local)
  if ((h[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (Multicast)
  if ((h[0] & 0xff00) === 0xff00) return true;

  // 2001:db8::/32 (Documentation)
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true;

  return false;
}

export function isBlockedIp(rawIp: string): boolean {
  const clean = stripBrackets(rawIp).trim();
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) return isBlockedIpv4(clean);
  if (ipVersion === 6) return isBlockedIpv6(clean);
  return true;
}

export function validateAndParseUrl(rawUrl: unknown): URL {
  if (typeof rawUrl !== 'string') {
    throw new UrlSafetyError('url must be a non-empty string.', 'INVALID_URL', 400);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
    throw new UrlSafetyError(
      'url must be a valid URL under 2048 characters.',
      'INVALID_URL',
      400,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UrlSafetyError('Invalid URL format.', 'INVALID_URL', 400);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UrlSafetyError(
      'Only HTTP and HTTPS URLs are supported.',
      'INVALID_URL_SCHEME',
      400,
    );
  }

  if (parsed.username || parsed.password) {
    throw new UrlSafetyError(
      'URLs containing embedded credentials are not allowed.',
      'INVALID_URL',
      400,
    );
  }

  const cleanHost = stripBrackets(parsed.hostname);
  if (!cleanHost || cleanHost.includes('%') || parsed.hostname.includes('%')) {
    throw new UrlSafetyError('Invalid URL hostname.', 'INVALID_URL', 400);
  }

  return parsed;
}

export async function assertSafeUrl(rawUrl: unknown): Promise<URL> {
  const parsed = validateAndParseUrl(rawUrl);
  const cleanHostname = stripBrackets(parsed.hostname);

  if (isBlockedHostname(cleanHostname)) {
    throw new UrlSafetyError(
      'URL targets a restricted or private network address.',
      'SSRF_BLOCKED',
      400,
    );
  }

  const ipType = net.isIP(cleanHostname);
  if (ipType !== 0) {
    if (isBlockedIp(cleanHostname)) {
      throw new UrlSafetyError(
        'URL targets a restricted or private network address.',
        'SSRF_BLOCKED',
        400,
      );
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(cleanHostname, { all: true });
  } catch {
    throw new UrlSafetyError(
      'Could not resolve hostname.',
      'DNS_RESOLUTION_FAILED',
      400,
    );
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new UrlSafetyError(
      'Could not resolve hostname.',
      'DNS_RESOLUTION_FAILED',
      400,
    );
  }

  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new UrlSafetyError(
        'URL resolves to a restricted or private IP address.',
        'SSRF_BLOCKED',
        400,
      );
    }
  }

  return parsed;
}
