import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    authRateLimit: { deleteMany: mocks.deleteMany },
  },
}));

import {
  checkResetRateLimit,
  consumeRateLimit,
  createRateLimitKey,
  getTrustedClientIp,
} from './auth-rate-limit';

afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.stubEnv('AUTH_RATE_LIMIT_SECRET', 'unit-test-secret');
  mocks.queryRaw.mockReset();
  mocks.deleteMany.mockReset();
});

describe('Postgres-backed rate-limit helpers', () => {
  it('hashes rate-limit subjects instead of exposing them in keys', () => {
    const key = createRateLimitKey('reset-request', 'Member@Example.com');

    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(key).not.toContain('member@example.com');
    expect(key).toBe(createRateLimitKey('reset-request', 'member@example.com'));
  });

  it('allows requests within and rejects requests over the atomic limit', async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([{ attempts: 2 }])
      .mockResolvedValueOnce([{ attempts: 4 }]);

    await expect(consumeRateLimit('a'.repeat(64), 3, 60_000)).resolves.toBe(true);
    await expect(consumeRateLimit('a'.repeat(64), 3, 60_000)).resolves.toBe(false);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
  });

  it('does not trust client IP headers until a trusted header is configured', () => {
    const request = new Request('https://app.example/reset', {
      headers: { 'x-forwarded-for': '203.0.113.1' },
    });

    expect(getTrustedClientIp(request)).toBeNull();
  });

  it('rejects forwarded header chains and applies a configured single IP limiter', async () => {
    vi.stubEnv('AUTH_TRUSTED_CLIENT_IP_HEADER', 'x-real-ip');
    const request = new Request('https://app.example/reset', {
      headers: { 'x-real-ip': '203.0.113.1, 10.0.0.1' },
    });
    expect(getTrustedClientIp(request)).toBeNull();

    const trustedRequest = new Request('https://app.example/reset', {
      headers: { 'x-real-ip': '203.0.113.1' },
    });
    mocks.queryRaw
      .mockResolvedValueOnce([{ attempts: 1 }])
      .mockResolvedValueOnce([{ attempts: 11 }]);

    await expect(
      checkResetRateLimit(trustedRequest, {
        scope: 'reset-request',
        subject: 'person@example.com',
        limit: 3,
        windowMs: 60_000,
      })
    ).resolves.toBe(false);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
  });
});
