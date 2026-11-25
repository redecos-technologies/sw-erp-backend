import { logger } from '../../config/logger.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { UserRoleId } from '../../shared/constants/roles.js';
import { BadRequestError } from '../../shared/errors/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { systemPrisma } from './prisma-client.js';

export interface AuthLookupRow {
  user_id: string;
  company_id: string;
  role_id: number;
  password_hash: string;
  full_name: string;
  is_active: boolean;
  company_active: boolean;
}

/**
 * Pre-authentication lookup for Owner/Admin accounts (role_id IN (1, 2)).
 * Executes the SECURITY DEFINER PostgreSQL function via parameterized $queryRaw.
 */
export async function lookupUserByEmailForAuth(email: string): Promise<AuthLookupRow | undefined> {
  const rows = await systemPrisma.$queryRaw<AuthLookupRow[]>`
    SELECT * FROM public.auth_lookup_user_by_email(${email})
  `;
  return rows[0];
}

/**
 * Pre-authentication lookup for Employee accounts (role_id NOT IN (1, 2)).
 * Executes the SECURITY DEFINER PostgreSQL function via parameterized $queryRaw.
 */
export async function lookupUserByUsernameForAuth(
  companySlug: string,
  username: string,
): Promise<AuthLookupRow | undefined> {
  const rows = await systemPrisma.$queryRaw<AuthLookupRow[]>`
    SELECT * FROM public.auth_lookup_user_by_username(${companySlug}, ${username})
  `;
  return rows[0];
}

/**
 * Loads global permission keys assigned to a permanent numeric system role_id.
 * permissions and role_permissions are global SELECT-only tables without tenant RLS.
 */
export async function listPermissionsForRole(roleId: UserRoleId): Promise<string[]> {
  const rolePermissions = await systemPrisma.rolePermission.findMany({
    where: { roleId },
    select: { permission: { select: { key: true } } },
  });

  return rolePermissions.map((rp) => rp.permission.key);
}

/**
 * Atomic transaction specifically for initial company registration + first Owner creation.
 * Sets transaction-local app.current_company_id via $queryRaw set_config(..., true)
 * so FORCE ROW LEVEL SECURITY policies pass for the newly created company and owner.
 */
export async function executeCompanyOnboardingTransaction<T>(
  companyId: string,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const validation = uuidSchema.safeParse(companyId);
  if (!validation.success) {
    throw new BadRequestError(
      'Invalid generated company identifier for onboarding',
      validation.error.format(),
    );
  }

  const validCompanyId = validation.data;

  try {
    return await systemPrisma.$transaction<T>(
      async (tx: Prisma.TransactionClient) => {
        // set_config() returns a TEXT row — use $queryRaw with is_local = true.
        await tx.$queryRaw`
          SELECT set_config('app.current_company_id', ${validCompanyId}, true)
        `;

        return await callback(tx);
      },
      { maxWait: 5000, timeout: 10000 },
    );
  } catch (error) {
    logger.error(
      {
        companyId: validCompanyId,
        error: error instanceof Error ? error.message : error,
      },
      'Company onboarding transaction aborted and rolled back',
    );
    throw error;
  }
}
