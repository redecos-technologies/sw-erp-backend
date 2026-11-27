import type { CorsOptions } from 'cors';
import { ForbiddenError } from '../shared/errors/index.js';
import { env } from './env.js';

export function isAllowedOrigin(origin: string): boolean {
  if (origin === env.FRONTEND_URL) {
    return true;
  }

  if (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') {
    if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
      return true;
    }
  }

  return false;
}

export const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (e.g. mobile apps, curl, server-to-server)
    if (!origin) {
      callback(null, true);
      return;
    }

      if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new ForbiddenError(`Origin ${origin} not allowed by CORS`));
      }
    },
    credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
          allowedHeaders: [
            'Content-Type',
            'Authorization',
            'X-Requested-With',
            'X-CSRF-Token',
            'X-Company-ID',
          ],
            maxAge: 86400, // 24 hours
};
