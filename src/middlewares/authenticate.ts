import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../shared/errors/index.js';

/**
 * Foundation middleware for authenticating requests via JWT access tokens.
 * Business authentication logic will verify cryptographic signature and session validity.
 */
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Authorization header with Bearer token is required');
  }

  // Token verification and user attachment will be connected in Auth module phase
  next();
}
