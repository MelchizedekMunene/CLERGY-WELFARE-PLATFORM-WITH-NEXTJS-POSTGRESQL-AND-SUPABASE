// Singleton PrismaClient instance to prevent connection pool exhaustion
import { PrismaClient } from '@prisma/client';

const globalForPrisma = global || {};

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: ['error'], // FIXED: Only log errors in all environments to reduce overhead
  });

if (process.env.NODE_ENV !== 'production')
  globalForPrisma.prisma = prisma;
