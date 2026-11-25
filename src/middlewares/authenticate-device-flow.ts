import type { NextFunction, Request, Response } from 'express';
import {
  validateActiveDeviceFlowActor,
  validateApprovedDeviceSession,
} from '../infrastructure/auth/device-session-cache.js';
import { verifyDeviceFlowToken } from '../infrastructure/auth/token.service.js';
import { TOKEN_TYPE, type TokenType } from '../shared/constants/devices.js';
import { UnauthorizedError } from '../shared/errors/index.js';

/**
 * Middleware for restricted WebAuthn device enrollment & authentication routes.
 * Enforces allowed tokenType and active user/company state without issuing ERP access.
 */
export function authenticateDeviceFlow(allowedTypes: readonly TokenType[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new UnauthorizedError('Authorization header with Bearer token is required');
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        throw new UnauthorizedError('Bearer token must not be empty');
      }

      const claims = verifyDeviceFlowToken(token, allowedTypes);

      if (claims.tokenType === TOKEN_TYPE.ERP_ACCESS) {
        if (!claims.deviceId) {
          throw new UnauthorizedError('ERP session token is missing device binding');
        }
        await validateApprovedDeviceSession(
          claims.companyId,
          claims.sub,
          claims.deviceId,
          claims.roleId,
        );
      } else {
        await validateActiveDeviceFlowActor(claims.companyId, claims.sub);
      }

      req.deviceFlowActor = {
        userId: claims.sub,
        email: claims.email,
        companyId: claims.companyId,
        roleId: claims.roleId,
        tokenType: claims.tokenType,
        deviceId: claims.deviceId,
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}
