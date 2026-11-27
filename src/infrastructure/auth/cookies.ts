import type { Response } from 'express';
import { sessionConfig } from '../../config/session.js';
import { generateCsrfToken } from './token.service.js';

export function setAuthSessionCookies(res: Response, rawRefreshToken: string): string {
  const csrfToken = generateCsrfToken();

  res.cookie(sessionConfig.refreshCookieName, rawRefreshToken, {
    httpOnly: true,
    secure: sessionConfig.cookieSecure,
    sameSite: sessionConfig.cookieSameSite,
    path: '/api/v1/auth',
    maxAge: sessionConfig.refreshTokenTtlMs,
  });

  // Double-submit CSRF cookie readable by same-origin frontend JavaScript / API clients
  res.cookie(sessionConfig.csrfCookieName, csrfToken, {
    httpOnly: false,
    secure: sessionConfig.cookieSecure,
    sameSite: sessionConfig.cookieSameSite,
    path: '/',
    maxAge: sessionConfig.refreshTokenTtlMs,
  });

  return csrfToken;
}

export function clearAuthSessionCookies(res: Response): void {
  res.clearCookie(sessionConfig.refreshCookieName, {
    httpOnly: true,
    secure: sessionConfig.cookieSecure,
    sameSite: sessionConfig.cookieSameSite,
    path: '/api/v1/auth',
  });

  res.clearCookie(sessionConfig.csrfCookieName, {
    httpOnly: false,
    secure: sessionConfig.cookieSecure,
    sameSite: sessionConfig.cookieSameSite,
    path: '/',
  });
}
