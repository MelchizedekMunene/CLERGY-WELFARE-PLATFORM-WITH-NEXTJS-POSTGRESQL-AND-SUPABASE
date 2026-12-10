import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { prisma } from '@/lib/prisma';

export function createRateLimitKey(scope, subject) {
  const secret = process.env.AUTH_RATE_LIMIT_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('A rate-limit signing secret is required');

  return crypto
    .createHmac('sha256', secret)
    .update(`${scope}:${subject.trim().toLowerCase()}`)
    .digest('hex');
}

export function getTrustedClientIp(request) {
  const headerName = process.env.AUTH_TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (!headerName || !/^[a-z0-9-]+$/.test(headerName)) return null;

  const value = request.headers.get(headerName)?.trim();
  if (!value || value.includes(',') || isIP(value) === 0) return null;
  return value;
}

export async function consumeRateLimit(keyHash, limit, windowMs) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);
  const expiresAt = new Date(now.getTime() + windowMs);
  const rows = await prisma.$queryRaw`
    INSERT INTO "auth_rate_limits" ("key_hash", "attempts", "window_started_at", "expires_at")
    VALUES (${keyHash}, 1, ${now}, ${expiresAt})
    ON CONFLICT ("key_hash") DO UPDATE SET
      "attempts" = CASE
        WHEN "auth_rate_limits"."window_started_at" <= ${cutoff} THEN 1
        ELSE "auth_rate_limits"."attempts" + 1
      END,
      "window_started_at" = CASE
        WHEN "auth_rate_limits"."window_started_at" <= ${cutoff} THEN ${now}
        ELSE "auth_rate_limits"."window_started_at"
      END,
      "expires_at" = ${expiresAt}
    RETURNING "attempts"
  `;

  if (crypto.randomInt(100) === 0) {
    await prisma.authRateLimit.deleteMany({
      where: { expires_at: { lt: now } },
    });
  }

  return Number(rows[0]?.attempts ?? limit + 1) <= limit;
}

export async function checkResetRateLimit(request, { scope, subject, limit, windowMs }) {
  const accountAllowed = await consumeRateLimit(
    createRateLimitKey(scope, subject),
    limit,
    windowMs
  );
  const clientIp = getTrustedClientIp(request);
  if (!clientIp) return accountAllowed;

  const ipAllowed = await consumeRateLimit(
    createRateLimitKey(`${scope}-ip`, clientIp),
    scope === 'reset-request' ? 10 : 30,
    60 * 60 * 1000
  );

  return accountAllowed && ipAllowed;
}
