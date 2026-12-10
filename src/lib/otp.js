// OTP generation and verification utilities
import crypto from 'crypto';

/**
 * Generate a random 6-digit OTP
 * @returns {string} 6-digit OTP code
 */
export function generateOTP() {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Hash an OTP for storage in database
 * @param {string} otp - The OTP to hash
 * @returns {string} Hashed OTP
 */
export function hashOTP(otp) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('NEXTAUTH_SECRET must be configured');
  return crypto.createHmac('sha256', secret).update(otp).digest('hex');
}

export function generateResetToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashResetToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getResetTokenExpiration() {
  return new Date(Date.now() + 10 * 60 * 1000);
}

/**
 * Verify an OTP against its hash
 * @param {string} otp - The OTP to verify
 * @param {string} hash - The stored hash
 * @returns {boolean} True if OTP matches hash
 */
export function verifyOTP(otp, hash) {
  if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) return false;
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return false;

  const computed = hashOTP(otp);
  return crypto.timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(hash, 'hex'));
}

/**
 * Get expiration time (10 minutes from now)
 * @returns {Date} Expiration datetime
 */
export function getOTPExpiration() {
  return new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
}

/**
 * Check if OTP has expired
 * @param {Date} expiresAt - Expiration time
 * @returns {boolean} True if expired
 */
export function isOTPExpired(expiresAt) {
  return new Date() > new Date(expiresAt);
}
