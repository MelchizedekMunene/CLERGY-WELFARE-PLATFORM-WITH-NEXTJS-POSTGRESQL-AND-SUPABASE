import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  generateOTP,
  generateResetToken,
  getResetTokenExpiration,
  hashOTP,
  hashResetToken,
  verifyOTP,
} from './otp';

afterEach(() => vi.unstubAllEnvs());

describe('OTP and reset-token utilities', () => {
  it('generates and verifies six-digit OTPs with the server secret', () => {
    vi.stubEnv('NEXTAUTH_SECRET', 'unit-test-secret');
    expect(generateOTP()).toMatch(/^\d{6}$/);
    const hash = hashOTP('123456');

    expect(verifyOTP('123456', hash)).toBe(true);
    expect(verifyOTP('123457', hash)).toBe(false);
    expect(verifyOTP('bad', hash)).toBe(false);
  });

  it('generates hashed reset tokens with a ten-minute expiry', () => {
    const token = generateResetToken();
    const before = Date.now();
    const expiration = getResetTokenExpiration().getTime();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashResetToken(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashResetToken(token)).not.toBe(token);
    expect(expiration).toBeGreaterThanOrEqual(before + 10 * 60 * 1000);
    expect(expiration).toBeLessThanOrEqual(Date.now() + 10 * 60 * 1000);
  });
});
