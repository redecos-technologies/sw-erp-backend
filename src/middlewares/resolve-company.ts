import type { NextFunction, Request, Response } from 'express';
import { runWithTenantContext } from '../infrastructure/context/request-context.js';
import { ForbiddenError, UnauthorizedError } from '../shared/errors/index.js';
import type { TenantContext } from '../shared/types/index.js';

/**
 * Multi-Tenant Security Middleware:
 * Resolves and locks the active company context strictly from verified membership.
 * Never trusts company_id supplied from frontend headers, request bodies, or query parameters.
 *
 * Propagates tenant context both on `req.tenant` and through AsyncLocalStorage.
 */
export function resolveCompany(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    throw new UnauthorizedError('User must be authenticated to resolve tenant context');
  }

  // Security: strictly resolve from authenticated user membership, NEVER from client input
  const userCompanyId = req.user.companyId;
  if (!userCompanyId) {
    throw new ForbiddenError('Authenticated user is not associated with an active company tenant');
  }

  const tenantContext: TenantContext = {
    companyId: userCompanyId,
    userId: req.user.id,
    roleId: req.user.roleId,
  };

  req.tenant = tenantContext;

  // Propagate through Node.js AsyncLocalStorage for all downstream async execution
  runWithTenantContext(tenantContext, () => {
    next();
  });
}
