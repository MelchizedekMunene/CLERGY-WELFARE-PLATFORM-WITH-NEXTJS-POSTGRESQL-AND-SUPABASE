// POST /api/auth/password-reset/request
// Request OTP for password reset
import { prisma } from '@/lib/prisma';
import { generateOTP, hashOTP, getOTPExpiration } from '@/lib/otp';
import { sendOTPEmail } from '@/lib/email';
import { checkResetRateLimit } from '@/lib/auth-rate-limit';

export async function POST(request) {
  try {
    const { email } = await request.json();
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return Response.json(
        { error: 'Valid email is required' },
        { status: 400 }
      );
    }

    const requestAllowed = await checkResetRateLimit(request, {
      scope: 'reset-request',
      subject: normalizedEmail,
      limit: 3,
      windowMs: 60 * 60 * 1000,
    });

    if (!requestAllowed) {
      return Response.json(
        { message: 'If an account exists with this email, an OTP will be sent' },
        { status: 429 }
      );
    }

    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, full_name: true, email: true },
    });

    if (user) {
      const otp = generateOTP();
      const passwordReset = await prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw`
          SELECT "id" FROM "users" WHERE "id" = ${user.id}::uuid FOR UPDATE
        `;

        await transaction.passwordReset.updateMany({
          where: {
            OR: [
              { user_id: user.id },
              { user_id: null, email: user.email },
            ],
          },
          data: {
            is_used: true,
            reset_token_hash: null,
            reset_expires_at: null,
          },
        });

        return transaction.passwordReset.create({
          data: {
            user_id: user.id,
            email: user.email,
            otp_token: hashOTP(otp),
            expires_at: getOTPExpiration(),
            is_used: false,
          },
        });
      });

      try {
        await sendOTPEmail(user.email, otp, user.full_name);
      } catch (emailError) {
        await prisma.passwordReset.update({
          where: { id: passwordReset.id },
          data: {
            is_used: true,
            reset_token_hash: null,
            reset_expires_at: null,
          },
        });
        console.error('Password reset email delivery failed:', emailError);
      }
    }

    return Response.json(
      { message: 'If an account exists with this email, an OTP will be sent' },
      { status: 200 }
    );
  } catch (error) {
    console.error('Error requesting OTP:', error);
    return Response.json(
      { error: 'Failed to request OTP' },
      { status: 500 }
    );
  }
}
