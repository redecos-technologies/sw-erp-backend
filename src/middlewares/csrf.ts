import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isAllowedOrigin } from '../config/cors.js';
import { sessionConfig } from '../config/session.js';
import { ForbiddenError } from '../shared/errors/index.js';

function constantTimeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies CSRF protection on cookie-authenticated endpoints (Origin/Referer check +
 * double-submit X-CSRF-Token header matching the non-HttpOnly CSRF cookie).
 */
export function assertCsrfValidForRequest(req: Request): void {
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.length > 0) {
    if (!isAllowedOrigin(originHeader)) {
      throw new ForbiddenError('Origin not allowed by CSRF policy');
    }
  } else if (typeof req.headers.referer === 'string' && req.headers.referer.length > 0) {
    try {
      const refOrigin = new URL(req.headers.referer).origin;
      if (!isAllowedOrigin(refOrigin)) {
        throw new ForbiddenError('Referer origin not allowed by CSRF policy');
      }
    } catch (error) {
      if (error instanceof ForbiddenError) {
        throw error;
      }
      throw new ForbiddenError('Malformed Referer header');
    }
  }

  const cookieMap = req.cookies as Record<string, unknown> | undefined;
  const cookieCsrf = cookieMap?.[sessionConfig.csrfCookieName];
  const headerCsrf = req.get(sessionConfig.csrfHeaderName);

  if (
    typeof cookieCsrf !== 'string' ||
    cookieCsrf.length === 0 ||
    typeof headerCsrf !== 'string' ||
    headerCsrf.length === 0 ||
    !constantTimeCompare(cookieCsrf, headerCsrf)
  ) {
    throw new ForbiddenError('Invalid or missing CSRF token');
  }
}

export function verifyCsrfForCookieAuth(req: Request, _res: Response, next: NextFunction): void {
  try {
    assertCsrfValidForRequest(req);
    next();
  } catch (error) {
    next(error);
  }
}
