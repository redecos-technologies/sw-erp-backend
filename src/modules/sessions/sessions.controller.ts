import type { NextFunction, Request, Response } from 'express';
import { clearAuthSessionCookies } from '../../infrastructure/auth/cookies.js';
import { UnauthorizedError } from '../../shared/errors/index.js';
import { sendSuccess } from '../../shared/utils/index.js';
import * as sessionsService from './sessions.service.js';

export async function listMySessionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }

    const sessions = await sessionsService.listCurrentUserActiveSessions(req.user.sessionId);
    sendSuccess(res, sessions);
  } catch (error) {
    next(error);
  }
}

export async function revokeMySessionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }

    const { id } = req.params as { id: string };
    const result = await sessionsService.revokeCurrentUserSessionById(id, req.user.sessionId);

    if (result.isCurrentSession) {
      clearAuthSessionCookies(res);
    }

    sendSuccess(res, result, 'Session revoked successfully');
  } catch (error) {
    next(error);
  }
}
