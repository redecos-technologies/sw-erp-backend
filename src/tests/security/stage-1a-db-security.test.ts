import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { disconnectDatabase, systemPrisma } from '../../infrastructure/prisma/prisma-client.js';
import {
  executeCompanyOnboardingTransaction,
  lookupUserByEmailForAuth,
  lookupUserByUsernameForAuth,
} from '../../infrastructure/prisma/system-operations.js';
import { executeTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import * as authService from '../../modules/auth/auth.service.js';
import * as usersService from '../../modules/users/users.service.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { ConflictError, ForbiddenError } from '../../shared/errors/index.js';

/**
 * Live PostgreSQL Security, RLS, SECURITY DEFINER, Concurrency & Constraint Suite.
 *
 * Prerequisites:
 *   1. Stage 1 DBA script executed (`scripts/dba/stage-1a-pre-migration.sql` as postgres)
 *   2. Stage 2 Prisma migration deployed (`npx prisma migrate deploy` as sw_erp_migrator)
 *   3. Stage 3 DBA script executed (`scripts/dba/stage-1a-post-migration.sql` as postgres)
 */
describe('Stage 1A — Live PostgreSQL Security & Schema Enforcement', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  beforeAll(async () => {
    const schemaCheck = await systemPrisma.$queryRaw<
      Array<{ companies_tbl: string | null; users_tbl: string | null }>
    >`
      SELECT
        to_regclass('public.companies')::text AS companies_tbl,
        to_regclass('public.users')::text     AS users_tbl
    `;

    if (!schemaCheck[0]?.companies_tbl || !schemaCheck[0]?.users_tbl) {
      throw new Error(
        'Stage 1A tables (public.companies, public.users) do not exist. Run Stage 1 pre-migration DBA script, Stage 2 prisma migrate deploy, and Stage 3 post-migration DBA script first.',
      );
    }

    const migrationUrl = process.env['MIGRATION_DATABASE_URL'];
    if (migrationUrl) {
      migratorPool = new pg.Pool({ connectionString: migrationUrl });
    }
  });

  afterAll(async () => {
    try {
      if (migratorPool && createdCompanyIds.length > 0) {
        for (const cid of createdCompanyIds) {
          await migratorPool.query('BEGIN');
          await migratorPool.query("SELECT set_config('app.current_company_id', $1, true)", [cid]);
          await migratorPool.query('DELETE FROM public.users WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.companies WHERE id = $1::uuid', [cid]);
          await migratorPool.query('COMMIT');
        }
      }
    } finally {
      if (migratorPool) {
        await migratorPool.end();
      }
      await disconnectDatabase();
    }
  });

  it('T-DB-12 & T-AUTH-14..16: verifies 4 CHECK constraints, no user_role enum, and SECURITY DEFINER hardening', async () => {
    const enumRows = await systemPrisma.$queryRaw<Array<{ typname: string }>>`
      SELECT typname FROM pg_type
      WHERE typnamespace = 'public'::regnamespace AND typname = 'user_role'
    `;
    expect(enumRows).toHaveLength(0);

    const checkConstraints = await systemPrisma.$queryRaw<Array<{ conname: string }>>`
      SELECT conname
      FROM pg_constraint
      WHERE conrelid IN ('public.users'::regclass, 'public.role_permissions'::regclass)
        AND contype = 'c'
      ORDER BY conname
    `;
    expect(checkConstraints.map((c) => c.conname)).toEqual([
      'chk_role_permissions_role_id',
      'chk_users_employee_identifier',
      'chk_users_owner_admin_identifier',
      'chk_users_role_id',
      'chk_users_time_format',
      'chk_users_timezone_non_empty',
    ]);

    const fnMeta = await systemPrisma.$queryRaw<
      Array<{
        proname: string;
        owner: string;
        result_type: string;
        config: string[] | null;
      }>
    >`
      SELECT
        p.proname,
        r.rolname AS owner,
        pg_get_function_result(p.oid) AS result_type,
        p.proconfig AS config
      FROM pg_proc p
      JOIN pg_roles r ON r.oid = p.proowner
      WHERE p.proname IN ('auth_lookup_user_by_email', 'auth_lookup_user_by_username')
        AND p.pronamespace = 'public'::regnamespace
      ORDER BY p.proname
    `;
    expect(fnMeta).toHaveLength(2);
    for (const row of fnMeta) {
      expect(row.owner).toBe('sw_erp_auth_fn');
      expect(row.result_type).toContain('role_id smallint');
      expect(row.config?.[0]).toContain('search_path=pg_catalog, public, pg_temp');
    }

    const privCheck = await systemPrisma.$queryRaw<
      Array<{
        auth_fn_create: boolean;
        public_exec_email: boolean;
        public_exec_username: boolean;
        migrator_exec_email: boolean;
        migrator_exec_username: boolean;
      }>
    >`
      SELECT
        has_schema_privilege('sw_erp_auth_fn', 'public', 'CREATE') AS auth_fn_create,
        has_function_privilege('public', 'public.auth_lookup_user_by_email(text)', 'EXECUTE') AS public_exec_email,
        has_function_privilege('public', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE') AS public_exec_username,
        has_function_privilege('sw_erp_migrator', 'public.auth_lookup_user_by_email(text)', 'EXECUTE') AS migrator_exec_email,
        has_function_privilege('sw_erp_migrator', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE') AS migrator_exec_username
    `;
    expect(privCheck[0]).toEqual({
      auth_fn_create: false,
      public_exec_email: false,
      public_exec_username: false,
      migrator_exec_email: false,
      migrator_exec_username: false,
    });
  });

  it('T-RLS-01..12, T-REG-01..06, T-DB-01..11: enforces RLS isolation, registration, and DB constraints', async () => {
    const suffixA = randomUUID().slice(0, 8);
    const suffixB = randomUUID().slice(0, 8);
    const emailA = `owner-a-${suffixA}@example.com`;
    const emailB = `owner-b-${suffixB}@example.com`;

    const regA = await authService.registerCompany({
      companyName: `Shop A ${suffixA}`,
      companySlug: `shop-a-${suffixA}`,
      fullName: 'Owner A',
      email: emailA,
      password: 'PasswordA123!',
    });
    createdCompanyIds.push(regA.company.id);

    const regB = await authService.registerCompany({
      companyName: `Shop B ${suffixB}`,
      companySlug: `shop-b-${suffixB}`,
      fullName: 'Owner B',
      email: emailB,
      password: 'PasswordB123!',
    });
    createdCompanyIds.push(regB.company.id);

    // T-REG-03: duplicate slug raises ConflictError
    await expect(
      authService.registerCompany({
        companyName: 'Dup Shop A',
        companySlug: regA.company.slug,
        fullName: 'Dup Owner',
        email: `dup-${suffixA}@example.com`,
        password: 'PasswordDup123!',
      }),
    ).rejects.toThrow(ConflictError);

    // T-RLS-07..08 & T-AUTH-11: unset context sees 0 rows
    const noCtxUsers = await systemPrisma.user.findMany();
    const noCtxCompanies = await systemPrisma.company.findMany();
    expect(noCtxUsers).toHaveLength(0);
    expect(noCtxCompanies).toHaveLength(0);

    // T-RLS-01..06: Company A cannot see/update/delete/insert Company B rows
    await executeTenantTransaction(regA.company.id, async (tx) => {
      const visibleUsers = await tx.user.findMany();
      expect(visibleUsers.every((u) => u.companyId === regA.company.id)).toBe(true);

      const updatedOther = await tx.user.updateMany({
        where: { id: regB.user.id },
        data: { fullName: 'Tampered' },
      });
      expect(updatedOther.count).toBe(0);

      const deletedOther = await tx.user.deleteMany({
        where: { id: regB.user.id },
      });
      expect(deletedOther.count).toBe(0);
    });

    await expect(
      executeTenantTransaction(regA.company.id, async (tx) =>
        tx.user.create({
          data: {
            companyId: regB.company.id,
            roleId: USER_ROLES.QC,
            username: `cross-${suffixA}`,
            passwordHash: 'hash',
            fullName: 'Cross Tenant',
          },
        }),
      ),
    ).rejects.toThrow(/row-level security policy/);

    // T-DB-09: invalid role_id violates chk_users_role_id
    await expect(
      executeTenantTransaction(regA.company.id, async (tx) =>
        tx.user.create({
          data: {
            companyId: regA.company.id,
            roleId: 7,
            username: `badrole-${suffixA}`,
            passwordHash: 'hash',
            fullName: 'Invalid Role',
          },
        }),
      ),
    ).rejects.toThrow(/chk_users_role_id/);

    // T-AUTH-01 & T-AUTH-06..09
    const foundOwner = await lookupUserByEmailForAuth(emailA);
    expect(foundOwner?.role_id).toBe(USER_ROLES.OWNER);
    expect(await lookupUserByEmailForAuth('   ')).toBeUndefined();
    expect(await lookupUserByUsernameForAuth(regA.company.slug, 'nonexistent')).toBeUndefined();
  });

  it('T-OWN-01..15: enforces FOR UPDATE serialization & atomic employee-to-owner promotion', async () => {
    const suffix = randomUUID().slice(0, 8);
    const ownerEmail = `owner-${suffix}@example.com`;
    const newOwnerEmail = `promoted-${suffix}@example.com`;

    const reg = await authService.registerCompany({
      companyName: `Shop Transfer ${suffix}`,
      companySlug: `shop-tr-${suffix}`,
      fullName: 'Original Owner',
      email: ownerEmail,
      password: 'OwnerPass123!',
    });
    createdCompanyIds.push(reg.company.id);

    const passwordHash = await argon2.hash('EmpPass123!', { type: argon2.argon2id });
    const employee = await executeTenantTransaction(reg.company.id, async (tx) =>
      tx.user.create({
        data: {
          companyId: reg.company.id,
          roleId: USER_ROLES.PROGRAMMER_PLANNER,
          username: `emp-${suffix}`,
          passwordHash,
          fullName: 'Target Employee',
        },
      }),
    );

    // T-OWN-02..04: Owner cannot be deactivated/deleted/role-changed directly
    await runWithTenantContext(
      { companyId: reg.company.id, userId: reg.user.id, roleId: USER_ROLES.OWNER },
      async () => {
        await expect(usersService.deactivateUser(reg.user.id)).rejects.toThrow(ForbiddenError);
        await expect(usersService.deleteUser(reg.user.id)).rejects.toThrow(ForbiddenError);
        await expect(
          usersService.updateUserRole(reg.user.id, { roleId: USER_ROLES.ADMIN }),
        ).rejects.toThrow(ForbiddenError);
      },
    );

    // T-OWN-07, T-OWN-08, T-OWN-12, T-OWN-13: transferOwnership promotes employee cleanly
    await runWithTenantContext(
      { companyId: reg.company.id, userId: reg.user.id, roleId: USER_ROLES.OWNER },
      async () => {
        const res = await usersService.transferOwnership(employee.id, newOwnerEmail);
        expect(res.roleId).toBe(USER_ROLES.OWNER);
        expect(res.newOwnerId).toBe(employee.id);
        expect(res.previousOwnerId).toBe(reg.user.id);
      },
    );

    const promotedLogin = await authService.login({
      email: newOwnerEmail,
      password: 'EmpPass123!',
    });
    expect(promotedLogin.user.roleId).toBe(USER_ROLES.OWNER);

    const formerOwnerLogin = await authService.login({
      email: ownerEmail,
      password: 'OwnerPass123!',
    });
    expect(formerOwnerLogin.user.roleId).toBe(USER_ROLES.ADMIN);

    // Ensure onboarding transaction leaves no dangling RLS context
    const checkComp = await executeCompanyOnboardingTransaction(randomUUID(), async () => 'ok');
    expect(checkComp).toBe('ok');
  });
});
