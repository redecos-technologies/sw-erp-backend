import type { NextFunction, Request, Response } from 'express';
import { sessionConfig } from '../../config/session.js';
import {
  clearAuthSessionCookies,
  setAuthSessionCookies,
} from '../../infrastructure/auth/cookies.js';
import { validateApprovedDeviceSession } from '../../infrastructure/auth/device-session-cache.js';
import { verifyErpAccessToken } from '../../infrastructure/auth/token.service.js';
import { assertCsrfValidForRequest } from '../../middlewares/csrf.js';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import {
  logoutAllCurrentUserSessions,
  logoutBySessionOrRefreshToken,
  refreshSessionFromToken,
} from '../sessions/sessions.service.js';
import type { ChangePasswordInput, LoginInput, RegisterCompanyInput } from './auth.schemas.js';
import * as authService from './auth.service.js';

export async function registerCompanyHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as RegisterCompanyInput;
    const result = await authService.registerCompany(input);
    sendCreated(
      res,
      result,
      'Company registered. Complete initial WebAuthn device enrollment to continue.',
    );
  } catch (error) {
    next(error);
  }
}

export async function loginHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = req.body as LoginInput;
    const result = await authService.login(input);
    const message =
      result.status === 'DEVICE_REGISTRATION_REQUIRED'
        ? 'Device enrollment required before accessing ERP'
        : 'WebAuthn verification required to complete login';
    sendSuccess(res, result, message);
  } catch (error) {
    next(error);
  }
}

export function getMeHandler(req: Request, res: Response, next: NextFunction): void {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }
    sendSuccess(res, req.user);
  } catch (error) {
    next(error);
  }
}

export async function refreshHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const cookieMap = req.cookies as Record<string, unknown> | undefined;
    const rawRefreshToken = cookieMap?.[sessionConfig.refreshCookieName];

    if (typeof rawRefreshToken !== 'string' || rawRefreshToken.length === 0) {
      clearAuthSessionCookies(res);
      throw new UnauthorizedError('Refresh token cookie is required.');
    }

    const result = await refreshSessionFromToken(rawRefreshToken, {
      userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
      ipAddress: req.ip ?? null,
    });

    const { rawRefreshToken: rotatedRefreshToken, ...responsePayload } = result;
    setAuthSessionCookies(res, rotatedRefreshToken);
    sendSuccess(res, responsePayload, 'Session refreshed successfully');
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      clearAuthSessionCookies(res);
    }
    next(error);
  }
}

export async function logoutHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const cookieMap = req.cookies as Record<string, unknown> | undefined;
    const rawRefreshToken =
      typeof cookieMap?.[sessionConfig.refreshCookieName] === 'string' &&
        (cookieMap[sessionConfig.refreshCookieName] as string).length > 0
        ? (cookieMap[sessionConfig.refreshCookieName] as string)
        : undefined;

    const authHeader = req.headers.authorization;
    let accessSession: { companyId: string; sessionId: string } | undefined;

    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token.length > 0) {
        try {
          const claims = verifyErpAccessToken(token);
          await validateApprovedDeviceSession(
            claims.companyId,
            claims.sub,
            claims.deviceId,
            claims.roleId,
            claims.sessionId,
          );
          accessSession = {
            companyId: claims.companyId,
            sessionId: claims.sessionId,
          };
        } catch (err) {
          if (!rawRefreshToken) {
            clearAuthSessionCookies(res);
            throw err;
          }
        }
      }
    }

    if (rawRefreshToken !== undefined || accessSession === undefined) {
      assertCsrfValidForRequest(req);
    }

    await logoutBySessionOrRefreshToken({
      ...(accessSession !== undefined ? { accessSession } : {}),
      ...(rawRefreshToken !== undefined ? { rawRefreshToken } : {}),
    });

    clearAuthSessionCookies(res);
    sendSuccess(res, { loggedOut: true }, 'Logged out successfully');
  } catch (error) {
    next(error);
  }
}

export async function logoutAllHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await logoutAllCurrentUserSessions();
    clearAuthSessionCookies(res);
    sendSuccess(res, { loggedOutAll: true }, 'All active sessions revoked');
  } catch (error) {
    next(error);
  }
}

export async function changePasswordHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as ChangePasswordInput;
    const result = await authService.changePassword(input);
    clearAuthSessionCookies(res);
    sendSuccess(
      res,
      result,
      'Password changed successfully. Please authenticate again on your device.',
    );
  } catch (error) {
    next(error);
  }
}
