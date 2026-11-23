import { AsyncLocalStorage } from 'node:async_hooks';
import type { TenantContext } from '../../shared/types/index.js';

const tenantStorage = new AsyncLocalStorage<TenantContext>();

/**
 * Runs an asynchronous callback within the scope of a verified TenantContext.
 *
 * @param context The verified tenant context (companyId, userId, role)
 * @param callback The function to execute inside the context
 */
export function runWithTenantContext<R>(context: TenantContext, callback: () => R): R {
  return tenantStorage.run(context, callback);
}

/**
 * Retrieves the current tenant context from the active asynchronous execution scope.
 * Returns undefined if invoked outside an authenticated tenant-scoped request.
 */
export function getTenantContext(): TenantContext | undefined {
  return tenantStorage.getStore();
}

/**
 * Retrieves the current tenant context, throwing an error if absent.
 * Use this in domain services where tenant presence is mandatory.
 */
export function getRequiredTenantContext(): TenantContext {
  const context = tenantStorage.getStore();
  if (!context) {
    throw new Error('Tenant context is required but was not found in active execution scope');
  }
  return context;
}
