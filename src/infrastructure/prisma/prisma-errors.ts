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
