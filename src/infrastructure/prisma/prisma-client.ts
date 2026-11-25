import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { databaseConfig } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { PrismaClient } from '../../generated/prisma/client.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: databaseConfig.url,
  max: databaseConfig.maxConnections,
  idleTimeoutMillis: databaseConfig.idleTimeoutMillis,
  connectionTimeoutMillis: databaseConfig.connectionTimeoutMillis,
  // Align PostgreSQL session timezone with Prisma @prisma/adapter-pg UTC Date serialization.
  options: '-c TimeZone=UTC',
});

pool.on('error', (err) => {
  logger.error({ err }, 'Unexpected error on idle PostgreSQL client pool');
});

const adapter = new PrismaPg(pool);

/**
 * SYSTEM-LEVEL DATABASE CLIENT.
 *
 * ⚠️ SECURITY ARCHITECTURE RULE:
 * Ordinary business domain modules (e.g. work orders, machines, invoicing, inventory)
 * MUST NEVER import or execute queries using `systemPrisma`.
 *
 * Direct use of `systemPrisma` is strictly restricted to:
 * 1. Health check queries (`SELECT 1`).
 * 2. Unauthenticated tenant resolution (e.g. looking up a user identity by email during initial login).
 * 3. Initial company onboarding (creating the initial company record before tenant membership exists).
 * 4. Cross-tenant system maintenance (e.g. global subscription renewal cron jobs).
 * 5. Server startup and teardown lifecycle management.
 *
 * All tenant data operations MUST use `executeTenantTransaction` or `withTenantTransaction`.
 */
export const systemPrisma = new PrismaClient({
  adapter,
});

/**
 * Shuts down all database connections cleanly.
 */
export async function disconnectDatabase(): Promise<void> {
  try {
    await systemPrisma.$disconnect();
    await pool.end();
    logger.info('Database connection pool cleanly closed.');
  } catch (error) {
    logger.error({ error }, 'Error while disconnecting database');
  }
}
