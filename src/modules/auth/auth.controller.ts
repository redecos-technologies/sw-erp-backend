import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type { LoginInput, RegisterCompanyInput } from './auth.schemas.js';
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
