import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  transaction: vi.fn(),
  lockUser: vi.fn(),
  updateMany: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  sendOTPEmail: vi.fn(),
  checkResetRateLimit: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: mocks.userFindUnique },
    passwordReset: { update: mocks.update },
    $transaction: mocks.transaction,
  },
}));
vi.mock('@/lib/email', () => ({ sendOTPEmail: mocks.sendOTPEmail }));
vi.mock('@/lib/auth-rate-limit', () => ({
  checkResetRateLimit: mocks.checkResetRateLimit,
}));

import { POST } from './route';

function makeRequest(email = 'member@example.com') {
  return new Request('http://localhost/api/auth/password-reset/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

describe('POST password-reset request', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('NEXTAUTH_SECRET', 'unit-test-secret');
    mocks.checkResetRateLimit.mockResolvedValue(true);
    mocks.sendOTPEmail.mockResolvedValue(true);
    mocks.transaction.mockImplementation((callback) =>
      callback({
        $queryRaw: mocks.lockUser,
        passwordReset: {
          updateMany: mocks.updateMany,
          create: mocks.create,
        },
      })
    );
    mocks.create.mockResolvedValue({ id: 'reset-a' });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('returns the same generic response for an unknown account', async () => {
    mocks.userFindUnique.mockResolvedValue(null);

    const result = await readResponse(await POST(makeRequest()));

    expect(result).toEqual({
      status: 200,
      body: { message: 'If an account exists with this email, an OTP will be sent' },
    });
    expect(mocks.sendOTPEmail).not.toHaveBeenCalled();
  });

  it('returns the same generic response and creates a user-bound challenge for a known account', async () => {
    mocks.userFindUnique.mockResolvedValue({
      id: 'user-a',
      email: 'member@example.com',
      full_name: 'Member',
    });

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      message: 'If an account exists with this email, an OTP will be sent',
    });
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.lockUser).toHaveBeenCalledOnce();
    expect(mocks.lockUser.mock.calls[0][0].join('')).toContain('FOR UPDATE');
    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { user_id: 'user-a' },
            { user_id: null, email: 'member@example.com' },
          ],
        },
        data: {
          is_used: true,
          reset_token_hash: null,
          reset_expires_at: null,
        },
      })
    );
    expect(mocks.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        user_id: 'user-a',
        email: 'member@example.com',
        is_used: false,
      }),
    });
    expect(mocks.sendOTPEmail).toHaveBeenCalledOnce();
  });

  it('does not look up an account when the request budget is exhausted', async () => {
    mocks.checkResetRateLimit.mockResolvedValue(false);

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(429);
    expect(result.body).toEqual({
      message: 'If an account exists with this email, an OTP will be sent',
    });
    expect(mocks.userFindUnique).not.toHaveBeenCalled();
  });

  it('invalidates the newly created challenge when email delivery fails', async () => {
    mocks.userFindUnique.mockResolvedValue({
      id: 'user-a',
      email: 'member@example.com',
      full_name: 'Member',
    });
    mocks.sendOTPEmail.mockRejectedValue(new Error('mail unavailable'));

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'reset-a' },
      data: {
        is_used: true,
        reset_token_hash: null,
        reset_expires_at: null,
      },
    });
  });
});
