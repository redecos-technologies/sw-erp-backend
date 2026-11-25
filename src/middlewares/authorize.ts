import type { NextFunction, Request, Response } from 'express';
import type { UserRoleId } from '../shared/constants/roles.js';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/index.js';

/**
 * Role-based authorization middleware.
 * Ensures the authenticated user holds one of the allowed permanent numeric role IDs.
 */
export function authorize(allowedRoles: readonly UserRoleId[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required before authorization');
    }

    if (!allowedRoles.includes(req.user.roleId)) {
      throw new ForbiddenError('You do not have permission to perform this action');
    }

    next();
  };
}
