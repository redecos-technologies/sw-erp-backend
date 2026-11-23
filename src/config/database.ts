import { env } from './env.js';

export const databaseConfig = {
  url: env.DATABASE_URL,
  maxConnections: env.NODE_ENV === 'production' ? 20 : 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
} as const;
