export const ALLOWED_MOBILE_APP_SCHEMES = ['readwell:', 'exp:', 'exps:'] as const;

const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;
const ALLOWED_SCHEME_PREFIX_REGEX = /^(readwell|exp|exps):\/\//i;

export function isAllowedMobileAppScheme(url: string): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || CONTROL_CHAR_REGEX.test(trimmed)) return false;
  if (!ALLOWED_SCHEME_PREFIX_REGEX.test(trimmed)) return false;

  const afterScheme = trimmed.replace(ALLOWED_SCHEME_PREFIX_REGEX, '');
  // Require something valid or empty after scheme prefix; verify with URL parser when non-empty.
  if (!afterScheme) return true;

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    return (ALLOWED_MOBILE_APP_SCHEMES as readonly string[]).includes(protocol);
  } catch {
    return false;
  }
}

export function getNativeRedirectUrl(path = '/'): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  try {
    // Dynamic require preserves Vitest Node compatibility when expo-linking is unavailable
    const linking = require('expo-linking') as { createURL?: (p: string) => string };
    if (typeof linking?.createURL === 'function') {
      const created = linking.createURL(normalizedPath);
      if (typeof created === 'string' && isAllowedMobileAppScheme(created)) {
        return created;
      }
    }
  } catch {
    // Fall back to canonical readwell:// scheme outside Expo runtime
  }
  return `readwell://${normalizedPath.replace(/^\/+/, '')}`;
}

export function parseUrlParams(urlStr: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof urlStr !== 'string' || !urlStr) return result;

  const hashIdx = urlStr.indexOf('#');
  const beforeHash = hashIdx >= 0 ? urlStr.slice(0, hashIdx) : urlStr;
  const hashPart = hashIdx >= 0 ? urlStr.slice(hashIdx + 1) : '';

  const queryIdx = beforeHash.indexOf('?');
  const queryPart = queryIdx >= 0 ? beforeHash.slice(queryIdx + 1) : '';

  if (queryPart) {
    try {
      const searchParams = new URLSearchParams(queryPart);
      searchParams.forEach((value, key) => {
        result[key] = value;
      });
    } catch {
      // Ignore malformed query string
    }
  }

  if (hashPart) {
    try {
      const hashParams = new URLSearchParams(hashPart);
      hashParams.forEach((value, key) => {
        result[key] = value;
      });
    } catch {
      // Ignore malformed hash fragment
    }
  }

  return result;
}

export interface SupabaseAuthCallbackParams {
  accessToken: string | null;
  refreshToken: string | null;
  code: string | null;
  errorDescription: string | null;
}

export function extractSupabaseAuthCallback(urlStr: string): SupabaseAuthCallbackParams {
  const params = parseUrlParams(urlStr);
  return {
    accessToken: params.access_token || null,
    refreshToken: params.refresh_token || null,
    code: params.code || null,
    errorDescription: params.error_description || params.error || null,
  };
}

export interface MobileBillingBridgeOptions {
  serverBaseUrl: string;
  appRedirectUrl: string;
  params?: Record<string, string | undefined>;
  isTokenCheckout?: boolean;
}

export interface MobileBillingBridgeUrls {
  appRedirectUrl: string;
  returnUrl?: string;
  cancelUrl?: string;
}

export function buildMobileBillingBridgeUrls(
  opts: MobileBillingBridgeOptions,
): MobileBillingBridgeUrls {
  const { serverBaseUrl, appRedirectUrl, params, isTokenCheckout } = opts;
  const cleanBase = typeof serverBaseUrl === 'string' ? serverBaseUrl.trim().replace(/\/+$/, '') : '';

  if (!/^https?:\/\//i.test(cleanBase) || !isAllowedMobileAppScheme(appRedirectUrl)) {
    return { appRedirectUrl };
  }

  const baseParams = new URLSearchParams();
  baseParams.set('appRedirect', appRedirectUrl);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === 'string' && value.length > 0) {
        baseParams.set(key, value);
      }
    }
  }

  const returnParams = new URLSearchParams(baseParams);
  returnParams.set('status', 'success');

  const cancelParams = new URLSearchParams(baseParams);
  cancelParams.set('status', 'cancelled');
  if (isTokenCheckout) {
    cancelParams.set('cancel', '1');
  }

  const bridgePath = `${cleanBase}/api/billing/mobile-return`;
  return {
    appRedirectUrl,
    returnUrl: `${bridgePath}?${returnParams.toString()}`,
    cancelUrl: `${bridgePath}?${cancelParams.toString()}`,
  };
}
