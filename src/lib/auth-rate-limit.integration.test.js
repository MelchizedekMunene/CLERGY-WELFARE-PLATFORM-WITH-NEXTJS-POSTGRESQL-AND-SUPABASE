import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit, createRateLimitKey } from './auth-rate-limit';

const databaseIntegrationEnabled = process.env.RUN_DB_INTEGRATION === 'true';
const keyHash = databaseIntegrationEnabled
  ? createRateLimitKey('integration-test', randomUUID())
  : '';

const integrationDescribe = databaseIntegrationEnabled ? describe : describe.skip;

integrationDescribe('Postgres rate-limit concurrency', () => {
  afterAll(async () => {
    await prisma.authRateLimit.deleteMany({ where: { key_hash: keyHash } });
    await prisma.$disconnect();
  });

  it('allows only the configured count under concurrent requests', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => consumeRateLimit(keyHash, 5, 60_000))
    );
    const persisted = await prisma.authRateLimit.findUnique({
      where: { key_hash: keyHash },
    });

    expect(results.filter(Boolean)).toHaveLength(5);
    expect(persisted?.attempts).toBe(20);
  });
});
