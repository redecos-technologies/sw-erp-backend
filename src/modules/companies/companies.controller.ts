import type { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/index.js';
import type { UpdateCompanyInput } from './companies.schemas.js';
import * as companiesService from './companies.service.js';

export async function getCurrentCompanyHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const company = await companiesService.getCurrentCompany();
    sendSuccess(res, company);
  } catch (error) {
    next(error);
  }
}

export async function updateCurrentCompanyHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as UpdateCompanyInput;
    const updated = await companiesService.updateCurrentCompany(input);
    sendSuccess(res, updated, 'Company details updated successfully');
  } catch (error) {
    next(error);
  }
}
