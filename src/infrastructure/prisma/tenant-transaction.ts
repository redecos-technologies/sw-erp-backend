import { logger } from '../../config/logger.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { BadRequestError } from '../../shared/errors/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { getRequiredTenantContext } from '../context/request-context.js';
import { systemPrisma } from './prisma-client.js';
import { isTransientTransactionConflictError } from './prisma-errors.js';

export type TenantTransactionCallback<T> = (tx: Prisma.TransactionClient) => Promise<T>;

export interface TenantTransactionOptions {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
  retryOnTransientConflict?: boolean;
  maxTransientRetries?: number;
}

/**
 * Executes a database operation within an atomic, tenant-isolated transaction.
 *
 * Requirements enforced:
 * 1. Validates that companyId is a legitimate UUID.
 * 2. Starts an interactive transaction on systemPrisma.
 * 3. Sets PostgreSQL session variable `app.current_company_id` using parameterized `set_config(..., true)`.
 *    - `is_local = true` ensures context is automatically reset upon COMMIT or ROLLBACK.
 * 4. Passes a scoped `Prisma.TransactionClient` to the callback.
 * 5. Guarantees rollback on any error and prevents context leakage across pooled connections.
 *
 * @param companyId Verified company UUID from authenticated context
 * @param callback Callback receiving the transaction-scoped client
 * @param options Optional transaction configuration (timeout, isolation level)
 */
export async function executeTenantTransaction<T>(
  companyId: string,
  callback: TenantTransactionCallback<T>,
  options?: TenantTransactionOptions,
): Promise<T> {
  const validation = uuidSchema.safeParse(companyId);
  if (!validation.success) {
    throw new BadRequestError(
      'Invalid or missing tenant company identifier',
      validation.error.format(),
    );
  }

  const validCompanyId = validation.data;

  const txOptions = {
    maxWait: options?.maxWait ?? 5000,
    timeout: options?.timeout ?? 10000,
    ...(options?.isolationLevel !== undefined ? { isolationLevel: options.isolationLevel } : {}),
  };

  const maxRetries = options?.retryOnTransientConflict ? (options.maxTransientRetries ?? 3) : 0;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await systemPrisma.$transaction<T>(async (tx: Prisma.TransactionClient) => {
        // Parameterized call ensures is_local = true and prevents SQL injection
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${validCompanyId}, true)`;

        return await callback(tx);
      }, txOptions);
    } catch (error) {
      if (attempt < maxRetries && isTransientTransactionConflictError(error)) {
        const delayMs = 15 * (attempt + 1);
        logger.warn(
          {
            companyId: validCompanyId,
            attempt: attempt + 1,
            maxRetries,
            error: error instanceof Error ? error.message : error,
          },
          'Transient PostgreSQL lock/serialization conflict detected; retrying transaction',
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      logger.error(
        {
          companyId: validCompanyId,
          error: error instanceof Error ? error.message : error,
        },
        'Tenant transaction aborted and rolled back',
      );
      throw error;
    }
  }
}

/**
 * Convenient wrapper for domain services executing within an authenticated request context.
 * Automatically resolves the verified `companyId` from AsyncLocalStorage.
 *
 * @param callback Callback receiving the transaction-scoped client
 * @param options Optional transaction configuration
 */
export async function withTenantTransaction<T>(
  callback: TenantTransactionCallback<T>,
  options?: TenantTransactionOptions,
): Promise<T> {
  const context = getRequiredTenantContext();
  return executeTenantTransaction(context.companyId, callback, options);
}
