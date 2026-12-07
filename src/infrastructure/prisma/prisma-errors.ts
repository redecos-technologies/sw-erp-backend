import { Prisma } from '../../generated/prisma/client.js';

/**
 * Extracts constraint/target field hints from a Prisma P2002 error across
 * both standard engine metadata and Prisma 7 `@prisma/adapter-pg` driverAdapterError.
 */
export function isUniqueConstraintError(error: unknown, expectedTarget?: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }

  if (!expectedTarget) {
    return true;
  }

  const meta = error.meta;
  if (meta && typeof meta === 'object') {
    const target = (meta as Record<string, unknown>)['target'];
    if (Array.isArray(target) && target.some((item) => String(item).includes(expectedTarget))) {
      return true;
    }

    const driverError = (meta as Record<string, unknown>)['driverAdapterError'];
    if (driverError && typeof driverError === 'object') {
      const cause = (driverError as Record<string, unknown>)['cause'];
      if (cause && typeof cause === 'object') {
        const constraint = (cause as Record<string, unknown>)['constraint'];
        if (constraint && typeof constraint === 'object') {
          const fields = (constraint as Record<string, unknown>)['fields'];
          if (
            Array.isArray(fields) &&
            fields.some((field) => String(field).includes(expectedTarget))
          ) {
            return true;
          }
        }
      }
    }
  }

  return error.message.toLowerCase().includes(expectedTarget.toLowerCase());
}

/**
 * Detects PostgreSQL deadlock (40P01), serialization failure (40001),
 * or Prisma transaction write conflict (P2034) across driver errors.
 */
export function isTransientTransactionConflictError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034') {
      return true;
    }
    const meta = error.meta as Record<string, unknown> | undefined;
    const driverError = meta?.['driverAdapterError'] as Record<string, unknown> | undefined;
    const cause = driverError?.['cause'] as Record<string, unknown> | undefined;
    const sqlState = cause?.['code'];
    if (sqlState === '40P01' || sqlState === '40001') {
      return true;
    }
  }

  if (error && typeof error === 'object') {
    const code = (error as Record<string, unknown>)['code'];
    if (code === '40P01' || code === '40001' || code === 'P2034') {
      return true;
    }
  }

  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return msg.includes('deadlock detected') || msg.includes('could not serialize access');
  }

  return false;
}
