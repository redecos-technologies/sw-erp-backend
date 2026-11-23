import { randomUUID } from 'node:crypto';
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
import { BadRequestError } from '../../shared/errors/index.js';

describe('Tenant Isolation & RLS Security Infrastructure', () => {
  const companyA = randomUUID();
  const companyB = randomUUID();
  const testRoleName = 'sw_erp_test_app_role';

  beforeAll(async () => {
    // 1. Create a dedicated test fixture table
    await systemPrisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS _test_tenant_security (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        company_id UUID NOT NULL,
        payload TEXT NOT NULL
      );
    `);

    // 2. Enable and FORCE Row-Level Security
    await systemPrisma.$executeRawUnsafe(`
      ALTER TABLE _test_tenant_security ENABLE ROW LEVEL SECURITY;
      ALTER TABLE _test_tenant_security FORCE ROW LEVEL SECURITY;
    `);

    // 3. Apply the standardized tenant isolation policy
    await systemPrisma.$executeRawUnsafe(`
      DROP POLICY IF EXISTS test_tenant_isolation_policy ON _test_tenant_security;
      CREATE POLICY test_tenant_isolation_policy ON _test_tenant_security
        FOR ALL
        USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
        WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
    `);

    // 4. Create a non-superuser, NOBYPASSRLS test role to verify real RLS behavior
    await systemPrisma.$executeRawUnsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${testRoleName}') THEN
          CREATE ROLE ${testRoleName} WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
        END IF;
      END
      $$;
      GRANT USAGE ON SCHEMA public TO ${testRoleName};
      GRANT ALL ON TABLE _test_tenant_security TO ${testRoleName};
    `);
  });

  afterAll(async () => {
    try {
      await systemPrisma.$executeRawUnsafe(`DROP TABLE IF EXISTS _test_tenant_security;`);
      await systemPrisma.$executeRawUnsafe(`
        REVOKE ALL ON SCHEMA public FROM ${testRoleName};
        DROP ROLE IF EXISTS ${testRoleName};
      `);
    } catch {
      // Ignored during teardown
    } finally {
      await disconnectDatabase();
    }
  });

  describe('Tenant Transaction Infrastructure & Input Validation', () => {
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
            INSERT INTO _test_tenant_security (id, company_id, payload)
            VALUES (${recordId}::uuid, ${companyA}::uuid, 'will-be-rolled-back');
          `;
          throw new Error('Simulated transaction failure');
        }),
      ).rejects.toThrow('Simulated transaction failure');

      // Verify record does not exist
      const check = (await systemPrisma.$queryRaw`
        SELECT COUNT(*)::int AS cnt FROM _test_tenant_security WHERE id = ${recordId}::uuid;
      `) as Array<{ cnt: number }>;

      expect(check[0]?.cnt).toBe(0);
    });
  });

  describe('AsyncLocalStorage Request Context', () => {
    it('should propagate verified tenant context through runWithTenantContext', () => {
      expect(getTenantContext()).toBeUndefined();

      const mockContext = {
        companyId: companyA,
        userId: randomUUID(),
        role: 'admin',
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
        role: 'operator',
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
      // Insert Record A as Company A (under runtime role)
      await executeTenantTransaction(companyA, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);
        await tx.$executeRaw`
          INSERT INTO _test_tenant_security (id, company_id, payload)
          VALUES (${recordAId}::uuid, ${companyA}::uuid, 'Company A Sensitive Data');
        `;
      });

      // Insert Record B as Company B (under runtime role)
      await executeTenantTransaction(companyB, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);
        await tx.$executeRaw`
          INSERT INTO _test_tenant_security (id, company_id, payload)
          VALUES (${recordBId}::uuid, ${companyB}::uuid, 'Company B Sensitive Data');
        `;
      });
    });

    it('Company A CANNOT read Company B records', async () => {
      await executeTenantTransaction(companyA, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);

        // Query all records visible to Company A
        const rows = (await tx.$queryRaw`
          SELECT * FROM _test_tenant_security;
        `) as Array<{ id: string; company_id: string; payload: string }>;

        // Must see only Record A, never Record B
        expect(rows.length).toBe(1);
        expect(rows[0]?.id).toBe(recordAId);
        expect(rows[0]?.company_id).toBe(companyA);

        // Attempting to query Record B by ID directly returns nothing
        const directQuery = (await tx.$queryRaw`
          SELECT * FROM _test_tenant_security WHERE id = ${recordBId}::uuid;
        `) as Array<{ id: string }>;

        expect(directQuery.length).toBe(0);
      });
    });

    it('Company A CANNOT update Company B records', async () => {
      await executeTenantTransaction(companyA, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);

        // Attempt to update Company B record
        const updated = await tx.$executeRaw`
          UPDATE _test_tenant_security
          SET payload = 'Hacked Payload'
          WHERE id = ${recordBId}::uuid;
        `;

        // RLS USING clause filters it out; zero rows affected
        expect(updated).toBe(0);
      });

      // Verify Record B payload is untouched
      await executeTenantTransaction(companyB, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);
        const rows = (await tx.$queryRaw`
          SELECT payload FROM _test_tenant_security WHERE id = ${recordBId}::uuid;
        `) as Array<{ payload: string }>;

        expect(rows[0]?.payload).toBe('Company B Sensitive Data');
      });
    });

    it('Company A CANNOT delete Company B records', async () => {
      await executeTenantTransaction(companyA, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);

        // Attempt to delete Company B record
        const deleted = await tx.$executeRaw`
          DELETE FROM _test_tenant_security WHERE id = ${recordBId}::uuid;
        `;

        // Zero rows affected
        expect(deleted).toBe(0);
      });

      // Verify Record B still exists
      await executeTenantTransaction(companyB, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);
        const rows = (await tx.$queryRaw`
          SELECT COUNT(*)::int AS cnt FROM _test_tenant_security WHERE id = ${recordBId}::uuid;
        `) as Array<{ cnt: number }>;

        expect(rows[0]?.cnt).toBe(1);
      });
    });

    it('Company A CANNOT insert records belonging to Company B (WITH CHECK violation)', async () => {
      const maliciousId = randomUUID();

      await expect(
        executeTenantTransaction(companyA, async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);

          // Attempt to insert record with companyB's ID while active context is companyA
          await tx.$executeRaw`
            INSERT INTO _test_tenant_security (id, company_id, payload)
            VALUES (${maliciousId}::uuid, ${companyB}::uuid, 'Malicious Injection');
          `;
        }),
      ).rejects.toThrow(/violates row-level security policy/);
    });

    it('Missing or empty tenant context denies all read access', async () => {
      // Execute transaction with runtime role but without setting app.current_company_id
      await systemPrisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${testRoleName};`);
        // current_setting('app.current_company_id', true) is null/empty

        const rows = (await tx.$queryRaw`
          SELECT * FROM _test_tenant_security;
        `) as Array<{ id: string }>;

        // Without tenant context, RLS yields empty result set
        expect(rows.length).toBe(0);
      });
    });
  });
});
