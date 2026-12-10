// POST /api/auth/password-reset/confirm
// Confirm password reset with new password
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcrypt';
import { sendPasswordResetConfirmationEmail } from '@/lib/email';
import { hashResetToken } from '@/lib/otp';
import { checkResetRateLimit } from '@/lib/auth-rate-limit';

export async function POST(request) {
  try {
    const { email, newPassword, confirmPassword, resetToken } = await request.json();
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

    // Validate inputs
    if (!normalizedEmail || !newPassword || !confirmPassword || typeof resetToken !== 'string') {
      return Response.json(
        { error: 'All fields are required' },
        { status: 400 }
      );
    }

    const confirmAllowed = await checkResetRateLimit(request, {
      scope: 'reset-confirm',
      subject: normalizedEmail,
      limit: 5,
      windowMs: 60 * 60 * 1000,
    });

    if (!confirmAllowed) {
      return Response.json(
        { error: 'Invalid or expired reset request' },
        { status: 400 }
      );
    }

    // Verify passwords match
    if (newPassword !== confirmPassword) {
      return Response.json(
        { error: 'Passwords do not match' },
        { status: 400 }
      );
    }

    // Validate password strength
    if (newPassword.length < 8) {
      return Response.json(
        { error: 'Password must be at least 8 characters' },
        { status: 400 }
      );
    }

    if (!/^[A-Za-z0-9_-]{43}$/.test(resetToken)) {
      return Response.json(
        { error: 'Invalid reset request' },
        { status: 400 }
      );
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);
    const tokenHash = hashResetToken(resetToken);
    const now = new Date();
    const user = await prisma.$transaction(async (transaction) => {
      const account = await transaction.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, full_name: true },
      });

      if (!account) return null;

      await transaction.$queryRaw`
        SELECT "id" FROM "users" WHERE "id" = ${account.id}::uuid FOR UPDATE
      `;

      const reset = await transaction.passwordReset.findUnique({
        where: { reset_token_hash: tokenHash },
        select: {
          id: true,
          user_id: true,
          email: true,
          is_used: true,
          verified_at: true,
        },
      });

      if (
        !reset ||
        reset.user_id !== account.id ||
        reset.email !== normalizedEmail ||
        !reset.is_used ||
        !reset.verified_at
      ) {
        return null;
      }

      const consumed = await transaction.passwordReset.updateMany({
        where: {
          id: reset.id,
          user_id: account.id,
          email: normalizedEmail,
          is_used: true,
          verified_at: { not: null },
          reset_token_hash: tokenHash,
          reset_expires_at: { gt: now },
        },
        data: { reset_token_hash: null, reset_expires_at: null },
      });

      if (consumed.count !== 1) return null;

      await transaction.user.update({
        where: { id: account.id },
        data: {
          password: hashedPassword,
          auth_version: { increment: 1 },
        },
      });

      await transaction.passwordReset.updateMany({
        where: { user_id: account.id },
        data: {
          is_used: true,
          reset_token_hash: null,
          reset_expires_at: null,
        },
      });

      return account;
    });

    if (!user) {
      return Response.json(
        { error: 'Invalid or expired reset request' },
        { status: 400 }
      );
    }

    // Send confirmation email
    try {
      await sendPasswordResetConfirmationEmail(normalizedEmail, user.full_name);
    } catch (emailError) {
      console.warn('Warning: Could not send confirmation email:', emailError);
      // Don't fail the whole operation if email fails
    }

    // Clean up old password reset records for this email
    await prisma.passwordReset.deleteMany({
      where: {
        email: normalizedEmail,
        created_at: {
          lt: new Date(Date.now() - 24 * 60 * 60 * 1000), // Delete records older than 24 hours
        },
      },
    });

    return Response.json(
      {
        message: 'Password reset successfully',
        success: true,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Error confirming password reset:', error);
    return Response.json(
      { error: 'Failed to reset password' },
      { status: 500 }
    );
  }
}
