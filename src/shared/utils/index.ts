import type { Response } from 'express';
import { HTTP_STATUS } from '../constants/index.js';
import type { ApiResponse } from '../types/index.js';

export function sendSuccess<T>(
  res: Response,
  data?: T,
  message?: string,
  statusCode: number = HTTP_STATUS.OK,
): Response {
  const responseBody: ApiResponse<T> = {
    success: true,
    ...(message ? { message } : {}),
    ...(data !== undefined ? { data } : {}),
  };
  return res.status(statusCode).json(responseBody);
}

export function sendCreated<T>(
  res: Response,
  data?: T,
  message: string = 'Resource created successfully',
): Response {
  return sendSuccess(res, data, message, HTTP_STATUS.CREATED);
}
