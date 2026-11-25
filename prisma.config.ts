import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema',
  migrations: {
    path: 'prisma/migrations',
  },
  /**
   * CLI datasource URL — used exclusively by Prisma CLI commands:
   *   prisma migrate dev / deploy / resolve / status
   *   prisma db pull / push
   *   prisma validate / generate
   *
   * Must use the sw_erp_migrator connection so that every DDL statement
   * (CREATE TABLE, ALTER TABLE, etc.) produces objects owned by
   * sw_erp_migrator, not by the application runtime role.
   *
   * The Express runtime NEVER reads this config file.  It uses DATABASE_URL
   * via src/config/database.ts → src/infrastructure/prisma/prisma-client.ts.
   */
  datasource: {
    url: env('MIGRATION_DATABASE_URL'),
  },
});
