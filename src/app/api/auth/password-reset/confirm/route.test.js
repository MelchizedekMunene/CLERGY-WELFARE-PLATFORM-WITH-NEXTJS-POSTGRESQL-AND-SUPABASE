import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  queryRaw: vi.fn(),
  userFindUnique: vi.fn(),
  userUpdate: vi.fn(),
  resetFindUnique: vi.fn(),
  resetUpdateMany: vi.fn(),
  deleteMany: vi.fn(),
  checkResetRateLimit: vi.fn(),
  sendConfirmation: vi.fn(),
  bcryptHash: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: mocks.transaction,
    passwordReset: { deleteMany: mocks.deleteMany },
  },
}));
vi.mock('@/lib/auth-rate-limit', () => ({
  checkResetRateLimit: mocks.checkResetRateLimit,
}));
vi.mock('@/lib/email', () => ({
  sendPasswordResetConfirmationEmail: mocks.sendConfirmation,
}));
vi.mock('bcrypt', () => ({ default: { hash: mocks.bcryptHash } }));

import { POST } from './route';

const resetToken = 'A'.repeat(43);
const resetRecord = {
  id: 'reset-a',
  user_id: 'user-a',
  email: 'member@example.com',
  is_used: true,
  verified_at: new Date(),
};

function makeRequest(token = resetToken) {
  return new Request('http://localhost/api/auth/password-reset/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'member@example.com',
      newPassword: 'new-password-123',
      confirmPassword: 'new-password-123',
      resetToken: token,
    }),
  });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

describe('POST password-reset confirm', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.checkResetRateLimit.mockResolvedValue(true);
    mocks.bcryptHash.mockResolvedValue('bcrypt-hash');
    mocks.queryRaw.mockResolvedValue([]);
    mocks.userFindUnique.mockResolvedValue({ id: 'user-a', full_name: 'Member' });
    mocks.resetFindUnique.mockResolvedValue(resetRecord);
    mocks.resetUpdateMany.mockResolvedValue({ count: 1 });
    mocks.deleteMany.mockResolvedValue({ count: 0 });
    mocks.sendConfirmation.mockResolvedValue(true);
    mocks.transaction.mockImplementation((callback) =>
      callback({
        $queryRaw: mocks.queryRaw,
        user: { findUnique: mocks.userFindUnique, update: mocks.userUpdate },
        passwordReset: {
          findUnique: mocks.resetFindUnique,
          updateMany: mocks.resetUpdateMany,
        },
      })
    );
  });

  afterEach(() => vi.unstubAllEnvs());

  it('updates the password, increments auth version, and invalidates other challenges', async () => {
    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(200);
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: { id: 'user-a' },
      data: {
        password: 'bcrypt-hash',
        auth_version: { increment: 1 },
      },
    });
    expect(mocks.resetUpdateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { user_id: 'user-a' },
        data: expect.objectContaining({
          is_used: true,
          reset_token_hash: null,
        }),
      })
    );
  });

  it('rejects credentials bound to another user', async () => {
    mocks.resetFindUnique.mockResolvedValue({ ...resetRecord, user_id: 'user-b' });

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(400);
    expect(mocks.userUpdate).not.toHaveBeenCalled();
  });

  it('rejects expired or already-consumed credentials', async () => {
    mocks.resetUpdateMany.mockResolvedValue({ count: 0 });

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(400);
    expect(mocks.userUpdate).not.toHaveBeenCalled();
    expect(mocks.resetUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          reset_expires_at: { gt: expect.any(Date) },
          reset_token_hash: expect.any(String),
        }),
      })
    );
  });

  it('rejects replay when the token no longer exists', async () => {
    mocks.resetFindUnique.mockResolvedValue(null);

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(400);
    expect(mocks.userUpdate).not.toHaveBeenCalled();
  });

  it('applies the account/IP completion limit before database work', async () => {
    mocks.checkResetRateLimit.mockResolvedValue(false);

    const result = await readResponse(await POST(makeRequest()));

    expect(result.status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
