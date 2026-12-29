import { describe, expect, it } from 'vitest';
import {
  ALLOWED_MOBILE_APP_SCHEMES,
  buildMobileBillingBridgeUrls,
  extractSupabaseAuthCallback,
  getNativeRedirectUrl,
  isAllowedMobileAppScheme,
  parseUrlParams,
} from './deepLink';

describe('deepLink helpers', () => {
  it('exposes the allowed mobile app schemes', () => {
    expect(ALLOWED_MOBILE_APP_SCHEMES).toEqual(['readwell:', 'exp:', 'exps:']);
  });

  describe('isAllowedMobileAppScheme', () => {
    it('allows readwell://, exp://, and exps:// URLs (case-insensitive)', () => {
      expect(isAllowedMobileAppScheme('readwell://billing')).toBe(true);
      expect(isAllowedMobileAppScheme('READWELL://login?foo=bar')).toBe(true);
      expect(isAllowedMobileAppScheme('exp://127.0.0.1:8081/--/billing')).toBe(true);
      expect(isAllowedMobileAppScheme('exps://u.expo.dev/123/--/login')).toBe(true);
      expect(isAllowedMobileAppScheme('readwell://')).toBe(true);
    });

    it('rejects http(s), javascript, data, protocol-relative, empty, and control-char URLs', () => {
      expect(isAllowedMobileAppScheme('')).toBe(false);
      expect(isAllowedMobileAppScheme('https://evil.example')).toBe(false);
      expect(isAllowedMobileAppScheme('http://localhost:8081/billing')).toBe(false);
      expect(isAllowedMobileAppScheme('javascript:alert(1)')).toBe(false);
      expect(isAllowedMobileAppScheme('data:text/html,hi')).toBe(false);
      expect(isAllowedMobileAppScheme('//evil.example/billing')).toBe(false);
      expect(isAllowedMobileAppScheme('readwell:billing')).toBe(false);
      expect(isAllowedMobileAppScheme('readwell://billing\r\nSet-Cookie: a=1')).toBe(false);
      expect(isAllowedMobileAppScheme('exp://127.0.0.1:8081\nbad')).toBe(false);
    });
  });

  describe('getNativeRedirectUrl', () => {
    it('falls back to readwell:// scheme in Node when expo-linking is unavailable', () => {
      expect(getNativeRedirectUrl('/')).toBe('readwell://');
      expect(getNativeRedirectUrl('/login')).toBe('readwell://login');
      expect(getNativeRedirectUrl('billing')).toBe('readwell://billing');
      expect(getNativeRedirectUrl('///billing')).toBe('readwell://billing');
    });
  });

  describe('parseUrlParams', () => {
    it('parses query params from custom-scheme URLs', () => {
      expect(parseUrlParams('readwell://billing?token=EC-123&PayerID=456')).toEqual({
        token: 'EC-123',
        PayerID: '456',
      });
    });

    it('parses hash params from OAuth callbacks', () => {
      expect(parseUrlParams('readwell://login#access_token=abc&refresh_token=xyz')).toEqual({
        access_token: 'abc',
        refresh_token: 'xyz',
      });
    });

    it('parses both query and hash params, with hash overriding query on collision', () => {
      expect(
        parseUrlParams('exp://127.0.0.1:8081/--/login?state=1&foo=query#foo=hash&code=pkce_123'),
      ).toEqual({
        state: '1',
        foo: 'hash',
        code: 'pkce_123',
      });
    });

    it('decodes URL-encoded values and returns {} when no params exist', () => {
      expect(
        parseUrlParams('readwell://login#error_description=Access%20denied%20by%20user'),
      ).toEqual({
        error_description: 'Access denied by user',
      });
      expect(parseUrlParams('readwell://billing')).toEqual({});
      expect(parseUrlParams('')).toEqual({});
    });
  });

  describe('extractSupabaseAuthCallback', () => {
    it('extracts implicit access/refresh tokens from hash fragment', () => {
      expect(
        extractSupabaseAuthCallback(
          'readwell://login#access_token=tok_a&refresh_token=tok_r&token_type=bearer',
        ),
      ).toEqual({
        accessToken: 'tok_a',
        refreshToken: 'tok_r',
        code: null,
        errorDescription: null,
      });
    });

    it('extracts PKCE authorization code from query string', () => {
      expect(
        extractSupabaseAuthCallback('exp://127.0.0.1:8081/--/login?code=pkce_code_99'),
      ).toEqual({
        accessToken: null,
        refreshToken: null,
        code: 'pkce_code_99',
        errorDescription: null,
      });
    });

    it('extracts error_description or falls back to error', () => {
      expect(
        extractSupabaseAuthCallback(
          'readwell://login?error=access_denied&error_description=User%20cancelled',
        ),
      ).toEqual({
        accessToken: null,
        refreshToken: null,
        code: null,
        errorDescription: 'User cancelled',
      });
      expect(extractSupabaseAuthCallback('readwell://login#error=server_error')).toEqual({
        accessToken: null,
        refreshToken: null,
        code: null,
        errorDescription: 'server_error',
      });
    });
  });

  describe('buildMobileBillingBridgeUrls', () => {
    it('builds subscription return and cancel bridge URLs for HTTP(S) API bases', () => {
      const bridge = buildMobileBillingBridgeUrls({
        serverBaseUrl: 'https://api.readwell.app/',
        appRedirectUrl: 'readwell://billing',
        params: { plan: 'pro', cycle: 'annual', unused: undefined },
      });

      expect(bridge.appRedirectUrl).toBe('readwell://billing');
      expect(bridge.returnUrl).toBeDefined();
      expect(bridge.cancelUrl).toBeDefined();

      const ret = new URL(bridge.returnUrl!);
      expect(ret.origin + ret.pathname).toBe('https://api.readwell.app/api/billing/mobile-return');
      expect(ret.searchParams.get('appRedirect')).toBe('readwell://billing');
      expect(ret.searchParams.get('plan')).toBe('pro');
      expect(ret.searchParams.get('cycle')).toBe('annual');
      expect(ret.searchParams.get('status')).toBe('success');
      expect(ret.searchParams.has('unused')).toBe(false);

      const can = new URL(bridge.cancelUrl!);
      expect(can.searchParams.get('appRedirect')).toBe('readwell://billing');
      expect(can.searchParams.get('status')).toBe('cancelled');
      expect(can.searchParams.has('cancel')).toBe(false);
    });

    it('includes cancel=1 on cancelUrl when isTokenCheckout is true', () => {
      const bridge = buildMobileBillingBridgeUrls({
        serverBaseUrl: 'http://192.168.1.10:3000',
        appRedirectUrl: 'exp://192.168.1.10:8081/--/billing',
        params: { tokenPack: 'family_40' },
        isTokenCheckout: true,
      });

      const ret = new URL(bridge.returnUrl!);
      expect(ret.searchParams.get('tokenPack')).toBe('family_40');
      expect(ret.searchParams.get('status')).toBe('success');

      const can = new URL(bridge.cancelUrl!);
      expect(can.searchParams.get('tokenPack')).toBe('family_40');
      expect(can.searchParams.get('status')).toBe('cancelled');
      expect(can.searchParams.get('cancel')).toBe('1');
    });

    it('omits bridge URLs when serverBaseUrl is not HTTP(S) or appRedirectUrl is disallowed', () => {
      expect(
        buildMobileBillingBridgeUrls({
          serverBaseUrl: 'readwell://local',
          appRedirectUrl: 'readwell://billing',
        }),
      ).toEqual({ appRedirectUrl: 'readwell://billing' });

      expect(
        buildMobileBillingBridgeUrls({
          serverBaseUrl: 'https://api.readwell.app',
          appRedirectUrl: 'https://evil.example/steal',
        }),
      ).toEqual({ appRedirectUrl: 'https://evil.example/steal' });
    });
  });
});
