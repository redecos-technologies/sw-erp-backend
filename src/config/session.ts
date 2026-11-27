import { env } from './env.js';

const cookieSecure =
  env.NODE_ENV === 'production' ||
  env.WEBAUTHN_ORIGIN.startsWith('https://') ||
  env.COOKIE_SECURE === 'true';

if (env.COOKIE_SAME_SITE === 'none' && !cookieSecure) {
  throw new Error('COOKIE_SAME_SITE=none requires Secure cookies (HTTPS)');
}

export const sessionConfig = {
  refreshCookieName: 'sw_erp_refresh_token',
  csrfCookieName: 'sw_erp_csrf_token',
  csrfHeaderName: 'x-csrf-token',
  accessTokenTtlSeconds: 15 * 60,
  refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
  refreshTokenTtlMs: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  cookieSameSite: env.COOKIE_SAME_SITE,
  cookieSecure,
} as const;
