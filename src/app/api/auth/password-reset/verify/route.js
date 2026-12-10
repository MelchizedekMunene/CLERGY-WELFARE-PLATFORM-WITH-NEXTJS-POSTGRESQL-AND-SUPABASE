// POST /api/auth/password-reset/verify
// Verify OTP code
import { prisma } from '@/lib/prisma';
import { checkResetRateLimit } from '@/lib/auth-rate-limit';
import {
  generateResetToken,
  getResetTokenExpiration,
  hashResetToken,
  isOTPExpired,
  verifyOTP,
} from '@/lib/otp';

export async function POST(request) {
  try {
    const { email, otp } = await request.json();
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

    // Validate inputs
    if (!normalizedEmail || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
      return Response.json(
        { error: 'Email and OTP are required' },
        { status: 400 }
      );
    }

    const verifyAllowed = await checkResetRateLimit(request, {
      scope: 'reset-verify',
      subject: normalizedEmail,
      limit: 10,
      windowMs: 60 * 60 * 1000,
    });

    if (!verifyAllowed) {
      return Response.json(
        { error: 'Invalid or expired reset code' },
        { status: 400 }
      );
    }

    // Find the latest OTP for this email
    const passwordReset = await prisma.passwordReset.findFirst({
      where: {
        email: normalizedEmail,
        is_used: false,
        user_id: { not: null },
      },
      orderBy: { created_at: 'desc' },
    });

    if (!passwordReset || passwordReset.otp_attempts >= 5) {
      return Response.json(
        { error: 'Invalid or expired reset code' },
        { status: 400 }
      );
    }

    // Check if OTP has expired
    if (isOTPExpired(passwordReset.expires_at)) {
      return Response.json(
        { error: 'Invalid or expired reset code' },
        { status: 400 }
      );
    }

    // Verify OTP
    if (!verifyOTP(otp, passwordReset.otp_token)) {
      const now = new Date();
      await prisma.$executeRaw`
        UPDATE "password_resets"
        SET
          "otp_attempts" = "otp_attempts" + 1,
          "is_used" = ("otp_attempts" + 1 >= 5),
          "reset_token_hash" = CASE WHEN "otp_attempts" + 1 >= 5 THEN NULL ELSE "reset_token_hash" END,
          "reset_expires_at" = CASE WHEN "otp_attempts" + 1 >= 5 THEN NULL ELSE "reset_expires_at" END
        WHERE "id" = ${passwordReset.id}::uuid
          AND "is_used" = false
          AND "expires_at" > ${now}
          AND "otp_attempts" < 5
      `;

      return Response.json(
        { error: 'Invalid or expired reset code' },
        { status: 400 }
      );
    }

    const resetToken = generateResetToken();
    const now = new Date();
    const updated = await prisma.passwordReset.updateMany({
      where: {
        id: passwordReset.id,
        is_used: false,
        expires_at: { gt: now },
        otp_attempts: { lt: 5 },
        user_id: { not: null },
      },
      data: {
        is_used: true,
        verified_at: now,
        reset_token_hash: hashResetToken(resetToken),
        reset_expires_at: getResetTokenExpiration(),
      },
    });

    if (updated.count !== 1) {
      return Response.json(
        { error: 'Invalid or expired reset code' },
        { status: 400 }
      );
    }

    return Response.json(
      {
        message: 'OTP verified successfully',
        resetToken,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Error verifying OTP:', error);
    return Response.json(
      { error: 'Failed to verify OTP' },
      { status: 500 }
    );
  }
}
