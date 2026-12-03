import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../app';

describe('Health readiness endpoint (/api/healthz)', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns status ok and safe boolean readiness flags without leaking secrets', async () => {
    vi.stubEnv('PAYPAL_CLIENT_ID', 'test_client_id');
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'SUPER_SECRET_PAYPAL_KEY');
    vi.stubEnv('PAYPAL_WEBHOOK_ID', 'SUPER_SECRET_WEBHOOK_ID');
    vi.stubEnv('PAYPAL_ENV', 'sandbox');
    vi.stubEnv('ADMIN_SECRET', 'SUPER_SECRET_ADMIN');

    const res = await request(app).get('/api/healthz').expect(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.geminiConfigured).toBe('boolean');
    expect(typeof res.body.supabaseConfigured).toBe('boolean');
    expect(res.body.paypalConfigured).toBe(true);
    expect(res.body.aiModels).toEqual({
      textOnly: true,
      quiz: expect.any(String),
      coach: expect.any(String),
      lite: expect.any(String),
    });
    expect(res.body.readiness).toMatchObject({
      paypalConfigured: true,
      paypalEnvironment: 'sandbox',
      paypalWebhookConfigured: true,
      adminProtected: true,
    });

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('SUPER_SECRET_PAYPAL_KEY');
    expect(serialized).not.toContain('SUPER_SECRET_WEBHOOK_ID');
    expect(serialized).not.toContain('SUPER_SECRET_ADMIN');
  });
});
