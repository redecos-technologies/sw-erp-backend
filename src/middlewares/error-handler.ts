import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { HTTP_STATUS } from '../shared/constants/index.js';
import { AppError } from '../shared/errors/index.js';

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction,
): void {
  // Handle AppError instances
  if (err instanceof AppError) {
    logger.warn(
      {
        path: req.path,
        method: req.method,
        statusCode: err.statusCode,
        message: err.message,
        details: err.details,
      },
      'Operational error handled',
    );

    res.status(err.statusCode).json({
      success: false,
      error: {
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  // Handle Zod schema validation errors
  if (err instanceof ZodError) {
    const formattedErrors = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));

    logger.warn(
      { path: req.path, method: req.method, errors: formattedErrors },
      'Request validation failed',
    );

    res.status(HTTP_STATUS.UNPROCESSABLE_ENTITY).json({
      success: false,
      error: {
        message: 'Request validation failed',
        details: formattedErrors,
      },
    });
    return;
  }

  // Handle JSON parsing syntax error
  if (err instanceof SyntaxError && 'status' in err && err.status === 400 && 'body' in err) {
    logger.warn({ path: req.path, method: req.method }, 'Malformed JSON body received');

    res.status(HTTP_STATUS.BAD_REQUEST).json({
      success: false,
      error: {
        message: 'Malformed JSON payload in request body',
      },
    });
    return;
  }

  // Unexpected / unhandled errors
  logger.error(
    {
      path: req.path,
      method: req.method,
      error: err instanceof Error ? { message: err.message, stack: err.stack } : err,
    },
    'Unhandled server error occurred',
  );

  res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json({
    success: false,
    error: {
      message:
        env.NODE_ENV === 'production'
          ? 'Internal server error'
          : err instanceof Error
            ? err.message
            : 'Unknown internal error',
    },
  });
}
