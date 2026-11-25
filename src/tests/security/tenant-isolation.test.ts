import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getRequiredTenantContext,
  getTenantContext,
  runWithTenantContext,
} from '../../infrastructure/context/request-context.js';
import { disconnectDatabase, systemPrisma } from '../../infrastructure/prisma/prisma-client.js';
import {
  executeTenantTransaction,
  withTenantTransaction,
} from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { BadRequestError } from '../../shared/errors/index.js';

describe('Tenant Isolation & RLS Security Infrastructure', () => {
  const companyA = randomUUID();
  const companyB = randomUUID();
  let ddlPool: pg.Pool | undefined;

  beforeAll(async () => {
    const migrationUrl = process.env['MIGRATION_DATABASE_URL'];
    if (!migrationUrl) {
      throw new Error(
        'MIGRATION_DATABASE_URL is required to provision temporary DDL fixture _test_tenant_security without granting DDL privileges to sw_erp_app.',
      );
    }

    ddlPool = new pg.Pool({ connectionString: migrationUrl });

    // 1. Create dedicated test fixture table using migration role (not runtime role)
    await ddlPool.query(`
      CREATE TABLE IF NOT EXISTS public._test_tenant_security(
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      company_id UUID NOT NULL,
      payload TEXT NOT NULL
    );
    `);

    // 2. Enable and FORCE Row-Level Security
    await ddlPool.query(`
      ALTER TABLE public._test_tenant_security ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public._test_tenant_security FORCE ROW LEVEL SECURITY;
    `);

    // 3. Apply standardized tenant isolation policy scoped to sw_erp_app
    await ddlPool.query(`
      DROP POLICY IF EXISTS test_tenant_isolation_policy ON public._test_tenant_security;
      CREATE POLICY test_tenant_isolation_policy ON public._test_tenant_security
        FOR ALL
        TO sw_erp_app
    USING(company_id = NULLIF(current_setting('app.current_company_id', true), ''):: uuid)
        WITH CHECK(company_id = NULLIF(current_setting('app.current_company_id', true), ''):: uuid);
    `);

  // 4. Grant DML-only privileges to runtime role sw_erp_app (no DDL, no BYPASSRLS)
  await ddlPool.query(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public._test_tenant_security TO sw_erp_app;
    `);
});

afterAll(async () => {
  try {
    if (ddlPool) {
      await ddlPool.query(`DROP TABLE IF EXISTS public._test_tenant_security;`);
    }
  } finally {
    if (ddlPool) {
      await ddlPool.end();
    }
    await disconnectDatabase();
  }
});

describe('Tenant Transaction Infrastructure & Input Validation', () => {
  it('confirms runtime connection runs as non-superuser NOBYPASSRLS role', async () => {
    const roleCheck = await systemPrisma.$queryRaw<
      Array<{ current_user_name: string; rolsuper: boolean; rolbypassrls: boolean }>
    >`
        SELECT
          current_user::text AS current_user_name,
          r.rolsuper,
          r.rolbypassrls
        FROM pg_roles r
        WHERE r.rolname = current_user
      `;

    expect(roleCheck[0]?.current_user_name).toBe('sw_erp_app');
    expect(roleCheck[0]?.rolsuper).toBe(false);
    expect(roleCheck[0]?.rolbypassrls).toBe(false);
  });

  it('should reject invalid or non-UUID company IDs', async () => {
    await expect(executeTenantTransaction('invalid-uuid', async () => 'ok')).rejects.toThrow(
      BadRequestError,
    );

    await expect(executeTenantTransaction('', async () => 'ok')).rejects.toThrow(BadRequestError);
  });

  it('should set app.current_company_id within the transaction', async () => {
    const activeTenant = await executeTenantTransaction(companyA, async (tx) => {
      const result = (await tx.$queryRaw`
          SELECT current_setting('app.current_company_id', true) AS tenant_id
        `) as Array<{ tenant_id: string }>;

      return result[0]?.tenant_id;
    });

    expect(activeTenant).toBe(companyA);
  });

  it('should rollback transaction changes when callback throws', async () => {
    const recordId = randomUUID();

    await expect(
      executeTenantTransaction(companyA, async (tx) => {
        await tx.$executeRaw`
            INSERT INTO public._test_tenant_security (id, company_id, payload)
            VALUES (${recordId}::uuid, ${companyA}::uuid, 'will-be-rolled-back');
          `;
        throw new Error('Simulated transaction failure');
      }),
    ).rejects.toThrow('Simulated transaction failure');

    // Verify record does not exist even inside Company A's verified tenant context
    const countInTenantA = await executeTenantTransaction(companyA, async (tx) => {
      const rows = (await tx.$queryRaw`
          SELECT COUNT(*)::int AS cnt FROM public._test_tenant_security WHERE id = ${recordId}::uuid;
        `) as Array<{ cnt: number }>;
      return rows[0]?.cnt ?? -1;
    });

    expect(countInTenantA).toBe(0);
  });
});

describe('AsyncLocalStorage Request Context', () => {
  it('should propagate verified tenant context through runWithTenantContext', () => {
    expect(getTenantContext()).toBeUndefined();

    const mockContext = {
      companyId: companyA,
      userId: randomUUID(),
      roleId: USER_ROLES.ADMIN,
    };

    runWithTenantContext(mockContext, () => {
      const retrieved = getTenantContext();
      expect(retrieved).toEqual(mockContext);
      expect(getRequiredTenantContext().companyId).toBe(companyA);
    });

    expect(getTenantContext()).toBeUndefined();
  });

  it('should allow withTenantTransaction to resolve companyId automatically from ALS', async () => {
    const mockContext = {
      companyId: companyB,
      userId: randomUUID(),
      roleId: USER_ROLES.SHOP_FLOOR_IC,
    };

    await runWithTenantContext(mockContext, async () => {
      const activeTenant = await withTenantTransaction(async (tx) => {
        const res = (await tx.$queryRaw`
            SELECT current_setting('app.current_company_id', true) AS tenant_id
          `) as Array<{ tenant_id: string }>;
        return res[0]?.tenant_id;
      });

      expect(activeTenant).toBe(companyB);
    });
  });
});

describe('Connection Pool Hygiene & Context Non-Leakage', () => {
  it('should not leak tenant context across transactions on pooled connections', async () => {
    // 1. Run transaction for Company A
    await executeTenantTransaction(companyA, async (tx) => {
      const res = (await tx.$queryRaw`
          SELECT current_setting('app.current_company_id', true) AS tenant_id
        `) as Array<{ tenant_id: string }>;
      expect(res[0]?.tenant_id).toBe(companyA);
    });

    // 2. Direct raw query on system pool must NOT retain companyA setting
    const rawCheck = (await systemPrisma.$queryRaw`
        SELECT NULLIF(current_setting('app.current_company_id', true), '') AS tenant_id
      `) as Array<{ tenant_id: string | null }>;
    expect(rawCheck[0]?.tenant_id).toBeNull();

    // 3. Run transaction for Company B
    await executeTenantTransaction(companyB, async (tx) => {
      const res = (await tx.$queryRaw`
          SELECT current_setting('app.current_company_id', true) AS tenant_id
        `) as Array<{ tenant_id: string }>;
      expect(res[0]?.tenant_id).toBe(companyB);
    });
  });
});

describe('Row-Level Security (RLS) Policy Enforcement', () => {
  const recordAId = randomUUID();
  const recordBId = randomUUID();

  it('should allow Company A to insert its own record and Company B to insert its own record', async () => {
    await executeTenantTransaction(companyA, async (tx) => {
      await tx.$executeRaw`
          INSERT INTO public._test_tenant_security (id, company_id, payload)
          VALUES (${recordAId}::uuid, ${companyA}::uuid, 'Company A Sensitive Data');
        `;
    });

    await executeTenantTransaction(companyB, async (tx) => {
      await tx.$executeRaw`
          INSERT INTO public._test_tenant_security (id, company_id, payload)
          VALUES (${recordBId}::uuid, ${companyB}::uuid, 'Company B Sensitive Data');
        `;
    });
  });

  it('Company A CANNOT read Company B records', async () => {
    await executeTenantTransaction(companyA, async (tx) => {
      const rows = (await tx.$queryRaw`
          SELECT * FROM public._test_tenant_security;
        `) as Array<{ id: string; company_id: string; payload: string }>;

      expect(rows.length).toBe(1);
      expect(rows[0]?.id).toBe(recordAId);
      expect(rows[0]?.company_id).toBe(companyA);

      const directQuery = (await tx.$queryRaw`
          SELECT * FROM public._test_tenant_security WHERE id = ${recordBId}::uuid;
        `) as Array<{ id: string }>;

      expect(directQuery.length).toBe(0);
    });
  });

  it('Company A CANNOT update Company B records', async () => {
    await executeTenantTransaction(companyA, async (tx) => {
      const updated = await tx.$executeRaw`
          UPDATE public._test_tenant_security
          SET payload = 'Hacked Payload'
          WHERE id = ${recordBId}::uuid;
        `;

      expect(updated).toBe(0);
    });

    await executeTenantTransaction(companyB, async (tx) => {
      const rows = (await tx.$queryRaw`
          SELECT payload FROM public._test_tenant_security WHERE id = ${recordBId}::uuid;
        `) as Array<{ payload: string }>;

      expect(rows[0]?.payload).toBe('Company B Sensitive Data');
    });
  });

  it('Company A CANNOT delete Company B records', async () => {
    await executeTenantTransaction(companyA, async (tx) => {
      const deleted = await tx.$executeRaw`
          DELETE FROM public._test_tenant_security WHERE id = ${recordBId}::uuid;
        `;

      expect(deleted).toBe(0);
    });

    await executeTenantTransaction(companyB, async (tx) => {
      const rows = (await tx.$queryRaw`
          SELECT COUNT(*)::int AS cnt FROM public._test_tenant_security WHERE id = ${recordBId}::uuid;
        `) as Array<{ cnt: number }>;

      expect(rows[0]?.cnt).toBe(1);
    });
  });

  it('Company A CANNOT insert records belonging to Company B (WITH CHECK violation)', async () => {
    const maliciousId = randomUUID();

    await expect(
      executeTenantTransaction(companyA, async (tx) => {
        await tx.$executeRaw`
            INSERT INTO public._test_tenant_security (id, company_id, payload)
            VALUES (${maliciousId}::uuid, ${companyB}::uuid, 'Malicious Injection');
          `;
      }),
    ).rejects.toThrow(/violates row-level security policy/);
  });

  it('Missing or empty tenant context denies all read access', async () => {
    await systemPrisma.$transaction(async (tx) => {
      const rows = (await tx.$queryRaw`
          SELECT * FROM public._test_tenant_security;
        `) as Array<{ id: string }>;

      expect(rows.length).toBe(0);
    });
  });
});
});
