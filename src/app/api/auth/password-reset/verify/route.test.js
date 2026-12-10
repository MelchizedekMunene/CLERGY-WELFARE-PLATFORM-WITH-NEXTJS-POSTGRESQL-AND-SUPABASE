import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  executeRaw: vi.fn(),
  checkResetRateLimit: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    passwordReset: {
      findFirst: mocks.findFirst,
      updateMany: mocks.updateMany,
    },
    $executeRaw: mocks.executeRaw,
  },
}));
vi.mock('@/lib/auth-rate-limit', () => ({
  checkResetRateLimit: mocks.checkResetRateLimit,
}));

import { POST } from './route';

function makeRequest(otp = '123456') {
  return new Request('http://localhost/api/auth/password-reset/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'member@example.com', otp }),
  });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

describe('POST password-reset verify', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('NEXTAUTH_SECRET', 'unit-test-secret');
    mocks.checkResetRateLimit.mockResolvedValue(true);
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.executeRaw.mockResolvedValue(1);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('returns a generic invalid response when the request budget is exhausted', async () => {
    mocks.checkResetRateLimit.mockResolvedValue(false);

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(400);
    expect(result.body).toEqual({ error: 'Invalid or expired reset code' });
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });

  it('returns the same generic invalid response when no active challenge exists', async () => {
    mocks.findFirst.mockResolvedValue(null);

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(400);
    expect(result.body).toEqual({ error: 'Invalid or expired reset code' });
  });

  it('atomically increments failed attempts with a five-attempt ceiling', async () => {
    mocks.findFirst.mockResolvedValue({
      id: 'reset-a',
      user_id: 'user-a',
      otp_token: '0'.repeat(64),
      otp_attempts: 0,
      expires_at: new Date(Date.now() + 60_000),
    });

    const result = await readResponse(await POST(makeRequest('654321')));
    const statement = mocks.executeRaw.mock.calls[0][0].join('');

    expect(result.status).toBe(400);
    expect(result.body).toEqual({ error: 'Invalid or expired reset code' });
    expect(statement).toContain('"otp_attempts" = "otp_attempts" + 1');
    expect(statement).toContain('"otp_attempts" < 5');
  });

  it('does not verify an expired challenge', async () => {
    mocks.findFirst.mockResolvedValue({
      id: 'reset-a',
      user_id: 'user-a',
      otp_token: '0'.repeat(64),
      otp_attempts: 0,
      expires_at: new Date(Date.now() - 60_000),
    });

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(400);
    expect(result.body).toEqual({ error: 'Invalid or expired reset code' });
    expect(mocks.executeRaw).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it('requires a user-bound challenge and issues one opaque token', async () => {
    vi.stubEnv('NEXTAUTH_SECRET', 'unit-test-secret');
    const { hashOTP } = await import('@/lib/otp');
    mocks.findFirst.mockResolvedValue({
      id: 'reset-a',
      user_id: 'user-a',
      otp_token: hashOTP('123456'),
      otp_attempts: 0,
      expires_at: new Date(Date.now() + 60_000),
    });

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(200);
    expect(result.body.resetToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ user_id: { not: null } }),
      })
    );
    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'reset-a',
          user_id: { not: null },
          otp_attempts: { lt: 5 },
        }),
        data: expect.objectContaining({
          is_used: true,
          reset_expires_at: expect.any(Date),
        }),
      })
    );
  });
});
