import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../app';

describe('Admin API security (/api/admin/*)', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 503 ADMIN_NOT_CONFIGURED when ADMIN_SECRET is unset', async () => {
    vi.stubEnv('ADMIN_SECRET', '');
    const res = await request(app).get('/api/admin/token-usage').expect(503);
    expect(res.body.code).toBe('ADMIN_NOT_CONFIGURED');
  });

  it('returns 401 when secret is missing or incorrect', async () => {
    vi.stubEnv('ADMIN_SECRET', 'super-admin-secret-value');

    await request(app).get('/api/admin/token-usage').expect(401);
    const badRes = await request(app)
      .get('/api/admin/token-usage')
      .set('x-admin-secret', 'wrong-secret')
      .expect(401);
    expect(badRes.body.code).toBe('ADMIN_UNAUTHORIZED');
    expect(JSON.stringify(badRes.body)).not.toContain('super-admin-secret-value');
  });

  it('allows access with valid x-admin-secret or Bearer token without leaking secrets', async () => {
    vi.stubEnv('ADMIN_SECRET', 'super-admin-secret-value');

    const res1 = await request(app)
      .get('/api/admin/token-usage')
      .set('x-admin-secret', 'super-admin-secret-value')
      .expect(200);
    expect(res1.body).toHaveProperty('dailyBudget');
    expect(JSON.stringify(res1.body)).not.toContain('super-admin-secret-value');

    const res2 = await request(app)
      .get('/api/admin/token-usage')
      .set('Authorization', 'Bearer super-admin-secret-value')
      .expect(200);
    expect(res2.body).toHaveProperty('cacheSize');
  });
});
