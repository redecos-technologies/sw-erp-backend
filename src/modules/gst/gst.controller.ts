import type { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/utils/index.js';
import * as gstService from './gst.service.js';

export async function lookupGstinHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { gstin } = req.params as { gstin: string };
    const result = await gstService.lookupCustomerGstin(gstin);
    sendSuccess(res, result, result.message);
  } catch (error) {
    next(error);
  }
}
