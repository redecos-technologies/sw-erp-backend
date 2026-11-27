import type { NextFunction, Request, Response } from 'express';
import { validateApprovedDeviceSession } from '../infrastructure/auth/device-session-cache.js';
import { verifyErpAccessToken } from '../infrastructure/auth/token.service.js';
import { UnauthorizedError } from '../shared/errors/index.js';

/**
 * Authenticates incoming requests via signed ERP access JWTs (`tokenType = 'erp_access'`).
 * Rejects restricted enrollment/challenge tokens and verifies that the bound device
 * and session remain active/APPROVED.
 */
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('Authorization header with Bearer token is required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedError('Bearer token must not be empty');
    }

    const claims = verifyErpAccessToken(token);
    await validateApprovedDeviceSession(
      claims.companyId,
      claims.sub,
      claims.deviceId,
      claims.roleId,
      claims.sessionId,
    );

    req.user = {
      id: claims.sub,
      email: claims.email,
      companyId: claims.companyId,
      roleId: claims.roleId,
      permissions: claims.permissions,
      deviceId: claims.deviceId,
      sessionId: claims.sessionId,
    };

    next();
  } catch (error) {
    next(error);
  }
}
