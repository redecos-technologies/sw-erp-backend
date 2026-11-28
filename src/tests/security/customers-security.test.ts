import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import { disconnectDatabase, systemPrisma } from '../../infrastructure/prisma/prisma-client.js';
import { executeTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

describe('Stage 2A Customer Management — Live PostgreSQL & Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `cust-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `cust-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerCustomerPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Customer Test Shop ${label} ${suffix}`,
        companySlug,
        fullName: `Owner ${label}`,
        email: ownerEmail,
        password: ownerPassword,
      });
    expect(regRes.status).toBe(201);

    const companyId = regRes.body.data.company.id as string;
    createdCompanyIds.push(companyId);

    const ownerAuth = new VirtualPlatformAuthenticator();
    const verifyRes = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${regRes.body.data.enrollmentToken as string}`)
      .send({
        deviceName: `${label} Owner Laptop`,
        response: ownerAuth.createRegistrationResponse(
          regRes.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(verifyRes.status).toBe(201);

    return {
      companyId,
      companySlug,
      ownerToken: verifyRes.body.data.accessToken as string,
      ownerId: verifyRes.body.data.user.id as string,
    };
  }

  async function createEmployeeWithToken(params: {
    companySlug: string;
    ownerToken: string;
    adminToken: string;
    roleId: number;
    username: string;
    fullName: string;
  }): Promise<string> {
    const password = 'EmployeeCustomerPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${params.adminToken}`)
      .send({
        roleId: params.roleId,
        username: params.username,
        fullName: params.fullName,
        password,
      });
    expect(createRes.status).toBe(201);

    const enrollRes = await request(app).post('/api/v1/devices/enrollment/session').send({
      companySlug: params.companySlug,
      username: params.username,
      password,
    });
    expect(enrollRes.status).toBe(200);

    const auth = new VirtualPlatformAuthenticator();
    const regVerify = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${enrollRes.body.data.enrollmentToken as string}`)
      .send({
        deviceName: `${params.username} Device`,
        response: auth.createRegistrationResponse(
          enrollRes.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(regVerify.status).toBe(201);

    const approveRes = await request(app)
      .patch(`/api/v1/devices/${regVerify.body.data.device.id as string}/approve`)
      .set('Authorization', `Bearer ${params.ownerToken}`);
    expect(approveRes.status).toBe(200);

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      companySlug: params.companySlug,
      username: params.username,
      password,
    });
    expect(loginRes.status).toBe(200);

    const authVerify = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes.body.data.authChallengeToken as string}`)
      .send({
        response: auth.createAuthenticationResponse(
          loginRes.body.data.authenticationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(authVerify.status).toBe(200);

    return authVerify.body.data.accessToken as string;
  }

  async function createAdminWithToken(companySlug: string, ownerToken: string): Promise<string> {
    const email = `cust-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminCustomerPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Customer Admin',
        password,
      });
    expect(createRes.status).toBe(201);

    const enrollRes = await request(app)
      .post('/api/v1/devices/enrollment/session')
      .send({ email, password });
    expect(enrollRes.status).toBe(200);

    const auth = new VirtualPlatformAuthenticator();
    const regVerify = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${enrollRes.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Workstation',
        response: auth.createRegistrationResponse(
          enrollRes.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(regVerify.status).toBe(201);

    const approveRes = await request(app)
      .patch(`/api/v1/devices/${regVerify.body.data.device.id as string}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(approveRes.status).toBe(200);

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(loginRes.status).toBe(200);

    const authVerify = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes.body.data.authChallengeToken as string}`)
      .send({
        response: auth.createAuthenticationResponse(
          loginRes.body.data.authenticationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(authVerify.status).toBe(200);

    return authVerify.body.data.accessToken as string;
  }

  beforeAll(async () => {
    const check = await systemPrisma.$queryRaw<
      Array<{ customers_tbl: string | null; sequences_tbl: string | null }>
    >`
      SELECT
        to_regclass('public.customers')::text         AS customers_tbl,
        to_regclass('public.company_sequences')::text AS sequences_tbl
    `;
    if (!check[0]?.customers_tbl || !check[0]?.sequences_tbl) {
      throw new Error(
        'customers or company_sequences table missing. Run prisma migrate deploy first.',
      );
    }

    const migrationUrl = process.env['MIGRATION_DATABASE_URL'];
    if (migrationUrl) {
      migratorPool = new pg.Pool({ connectionString: migrationUrl });
    }
  });

  beforeEach(() => {
    clearDeviceSessionCache();
  });

  afterAll(async () => {
    try {
      if (migratorPool && createdCompanyIds.length > 0) {
        for (const cid of createdCompanyIds) {
          await migratorPool.query('BEGIN');
          await migratorPool.query("SELECT set_config('app.current_company_id', $1, true)", [cid]);
          await migratorPool.query('DELETE FROM public.customers WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query(
            'DELETE FROM public.company_sequences WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.refresh_tokens WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.user_sessions WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.webauthn_challenges WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.user_devices WHERE company_id = $1::uuid', [
            cid,
          ]);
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

  it('1. enforces RBAC across all 6 roles for create, list, get, update, and archive', async () => {
    const companyA = await onboardCompany('rbac');
    const adminToken = await createAdminWithToken(companyA.companySlug, companyA.ownerToken);
    const plannerToken = await createEmployeeWithToken({
      companySlug: companyA.companySlug,
      ownerToken: companyA.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: `planner_${randomUUID().slice(0, 6)}`,
      fullName: 'Planner User',
    });
    const shopToken = await createEmployeeWithToken({
      companySlug: companyA.companySlug,
      ownerToken: companyA.ownerToken,
      adminToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: `shop_${randomUUID().slice(0, 6)}`,
      fullName: 'Shop Floor User',
    });
    const qcToken = await createEmployeeWithToken({
      companySlug: companyA.companySlug,
      ownerToken: companyA.ownerToken,
      adminToken,
      roleId: USER_ROLES.QC,
      username: `qc_${randomUUID().slice(0, 6)}`,
      fullName: 'QC User',
    });
    const dispatchToken = await createEmployeeWithToken({
      companySlug: companyA.companySlug,
      ownerToken: companyA.ownerToken,
      adminToken,
      roleId: USER_ROLES.DISPATCH_BILLING,
      username: `disp_${randomUUID().slice(0, 6)}`,
      fullName: 'Dispatch User',
    });

    // Owner creates customer
    const ownerCreate = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${companyA.ownerToken}`)
      .send({
        customerName: 'ABC Precision Components Pvt Ltd',
        customerType: 'COMPANY',
        displayName: 'ABC Precision',
        contactPerson: 'Rahul Menon',
        email: 'rahul@example.com',
        phone: '+91 9876543210',
        gstin: '32ABCDE1234F1Z5',
        pan: 'ABCDE1234F',
        billingAddress: {
          addressLine1: 'Industrial Estate',
          city: 'Kochi',
          state: 'Kerala',
          stateCode: '32',
          postalCode: '682001',
          country: 'India',
        },
      });
    expect(ownerCreate.status).toBe(201);
    expect(ownerCreate.body.data.customerCode).toBe('CUST-000001');
    const customerId = ownerCreate.body.data.id as string;

    // Admin creates customer
    const adminCreate = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        customerName: 'Kiran Patel',
        customerType: 'INDIVIDUAL',
        phone: '04841234567',
      });
    expect(adminCreate.status).toBe(201);
    expect(adminCreate.body.data.customerCode).toBe('CUST-000002');
    expect(adminCreate.body.data.phone).toBe('04841234567');

    // Employees cannot create, update, or archive
    for (const token of [plannerToken, shopToken, qcToken, dispatchToken]) {
      expect(
        (
          await request(app)
            .post('/api/v1/customers')
            .set('Authorization', `Bearer ${token}`)
            .send({ customerName: 'Blocked Co' })
        ).status,
      ).toBe(403);

      expect(
        (
          await request(app)
            .patch(`/api/v1/customers/${customerId}`)
            .set('Authorization', `Bearer ${token}`)
            .send({ displayName: 'Blocked Update' })
        ).status,
      ).toBe(403);

      expect(
        (
          await request(app)
            .delete(`/api/v1/customers/${customerId}`)
            .set('Authorization', `Bearer ${token}`)
        ).status,
      ).toBe(403);
    }

    // Owner, Admin, Planner, Dispatch can read; Shop Floor & QC are denied
    for (const token of [companyA.ownerToken, adminToken, plannerToken, dispatchToken]) {
      expect(
        (
          await request(app)
            .get('/api/v1/customers')
            .set('Authorization', `Bearer ${token}`)
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/customers/${customerId}`)
            .set('Authorization', `Bearer ${token}`)
        ).status,
      ).toBe(200);
    }

    for (const token of [shopToken, qcToken]) {
      expect(
        (
          await request(app)
            .get('/api/v1/customers')
            .set('Authorization', `Bearer ${token}`)
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(`/api/v1/customers/${customerId}`)
            .set('Authorization', `Bearer ${token}`)
        ).status,
      ).toBe(403);
    }
  });

  it('2. validates payloads, rejects mass-assignment, rejects duplicate GSTIN within company, and safely allocates concurrent codes', async () => {
    const companyA = await onboardCompany('seq');
    const companyB = await onboardCompany('seqb');

    // Validation & mass-assignment checks
    expect(
      (
        await request(app)
          .post('/api/v1/customers')
          .set('Authorization', `Bearer ${companyA.ownerToken}`)
          .send({ customerName: '   ' })
      ).status,
    ).toBe(422);

    expect(
      (
        await request(app)
          .post('/api/v1/customers')
          .set('Authorization', `Bearer ${companyA.ownerToken}`)
          .send({ customerName: 'Bad GSTIN', gstin: 'BAD123' })
      ).status,
    ).toBe(422);

    expect(
      (
        await request(app)
          .post('/api/v1/customers')
          .set('Authorization', `Bearer ${companyA.ownerToken}`)
          .send({ customerName: 'Spoof Tenant', companyId: companyB.companyId })
      ).status,
    ).toBe(422);

    // Concurrent creations in Company A produce strictly unique sequential codes
    const concurrentResponses = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        request(app)
          .post('/api/v1/customers')
          .set('Authorization', `Bearer ${companyA.ownerToken}`)
          .send({
            customerName: `Concurrent Customer ${idx + 1}`,
            ...(idx === 0 ? { gstin: '29ABCDE1234F1Z5' } : {}),
          }),
      ),
    );

    for (const res of concurrentResponses) {
      expect(res.status).toBe(201);
    }
    const codes = concurrentResponses.map((r) => r.body.data.customerCode as string).sort();
    expect(codes).toEqual([
      'CUST-000001',
      'CUST-000002',
      'CUST-000003',
      'CUST-000004',
      'CUST-000005',
    ]);

    // Duplicate GSTIN within Company A rejected (409)
    const dupGstinA = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${companyA.ownerToken}`)
      .send({ customerName: 'Dup GSTIN', gstin: '29ABCDE1234F1Z5' });
    expect(dupGstinA.status).toBe(409);

    // Same GSTIN in Company B is allowed and Company B starts its own sequence at CUST-000001
    const createB = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${companyB.ownerToken}`)
      .send({ customerName: 'Company B Customer', gstin: '29ABCDE1234F1Z5' });
    expect(createB.status).toBe(201);
    expect(createB.body.data.customerCode).toBe('CUST-000001');
  });

  it('3. supports search, filtering, pagination, sorting, partial PATCH updates, and idempotent archival without physical delete', async () => {
    const company = await onboardCompany('crud');

    const c1 = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${company.ownerToken}`)
      .send({
        customerName: 'Alpha Moulds Pvt Ltd',
        customerType: 'COMPANY',
        gstin: '32AAAAA1111A1Z1',
        billingAddress: {
          addressLine1: 'Plot 1',
          city: 'Kochi',
          state: 'Kerala',
          country: 'India',
        },
        shippingAddress: {
          addressLine1: 'Ship Dock 1',
          city: 'Thrissur',
          state: 'Kerala',
        },
      });
    expect(c1.status).toBe(201);
    const id1 = c1.body.data.id as string;

    const c2 = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${company.ownerToken}`)
      .send({
        customerName: 'Beta CNC Works',
        customerType: 'INDIVIDUAL',
        gstin: '29BBBBB2222B1Z2',
        billingAddress: {
          addressLine1: 'Unit 9',
          city: 'Bengaluru',
          state: 'Karnataka',
        },
      });
    expect(c2.status).toBe(201);
    const id2 = c2.body.data.id as string;

    // Search + pagination + sorting
    const searchRes = await request(app)
      .get('/api/v1/customers?search=alpha&page=1&limit=10&sortBy=customerName&sortOrder=asc')
      .set('Authorization', `Bearer ${company.ownerToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data).toHaveLength(1);
    expect(searchRes.body.data[0].id).toBe(id1);
    expect(searchRes.body.pagination).toEqual({
      page: 1,
      limit: 10,
      totalItems: 1,
      totalPages: 1,
    });

    // Empty PATCH returns 400
    const emptyPatch = await request(app)
      .patch(`/api/v1/customers/${id1}`)
      .set('Authorization', `Bearer ${company.ownerToken}`)
      .send({});
    expect(emptyPatch.status).toBe(400);

    // Partial PATCH updates billingAddressLine1 while preserving billingCity & shippingAddress
    const patchRes = await request(app)
      .patch(`/api/v1/customers/${id1}`)
      .set('Authorization', `Bearer ${company.ownerToken}`)
      .send({
        displayName: 'Alpha Moulds',
        billingAddress: { addressLine1: 'Plot 99' },
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.displayName).toBe('Alpha Moulds');
    expect(patchRes.body.data.customerCode).toBe('CUST-000001');
    expect(patchRes.body.data.billingAddress.addressLine1).toBe('Plot 99');
    expect(patchRes.body.data.billingAddress.city).toBe('Kochi');
    expect(patchRes.body.data.shippingAddress.addressLine1).toBe('Ship Dock 1');

    // Duplicate GSTIN on PATCH rejected
    const dupPatch = await request(app)
      .patch(`/api/v1/customers/${id1}`)
      .set('Authorization', `Bearer ${company.ownerToken}`)
      .send({ gstin: '29BBBBB2222B1Z2' });
    expect(dupPatch.status).toBe(409);

    // Archive (DELETE) is soft-archive, excludes from default list, preserves code/record, and is idempotent
    const del1 = await request(app)
      .delete(`/api/v1/customers/${id2}`)
      .set('Authorization', `Bearer ${company.ownerToken}`);
    expect(del1.status).toBe(200);
    expect(del1.body.message).toBe('Customer archived successfully');

    const del2 = await request(app)
      .delete(`/api/v1/customers/${id2}`)
      .set('Authorization', `Bearer ${company.ownerToken}`);
    expect(del2.status).toBe(200);

    const activeList = await request(app)
      .get('/api/v1/customers')
      .set('Authorization', `Bearer ${company.ownerToken}`);
    expect(activeList.status).toBe(200);
    expect(activeList.body.data).toHaveLength(1);

    const allList = await request(app)
      .get('/api/v1/customers?status=ALL')
      .set('Authorization', `Bearer ${company.ownerToken}`);
    expect(allList.status).toBe(200);
    expect(allList.body.data).toHaveLength(2);

    const getArchived = await request(app)
      .get(`/api/v1/customers/${id2}`)
      .set('Authorization', `Bearer ${company.ownerToken}`);
    expect(getArchived.status).toBe(200);
    expect(getArchived.body.data.status).toBe('INACTIVE');
    expect(getArchived.body.data.customerCode).toBe('CUST-000002');
    expect(getArchived.body.data.archivedAt).not.toBeNull();

    // Next created customer does NOT reuse archived code CUST-000002
    const c3 = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${company.ownerToken}`)
      .send({ customerName: 'Gamma Industries' });
    expect(c3.status).toBe(201);
    expect(c3.body.data.customerCode).toBe('CUST-000003');
  });

  it('4. enforces strict PostgreSQL FORCE RLS and cross-tenant isolation on customers and company_sequences', async () => {
    const companyA = await onboardCompany('rls-a');
    const companyB = await onboardCompany('rls-b');

    const createA = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${companyA.ownerToken}`)
      .send({ customerName: 'Tenant A Exclusive Customer' });
    expect(createA.status).toBe(201);
    const customerAId = createA.body.data.id as string;

    // Cross-tenant HTTP reads, updates, and archives return 404 (no leakage)
    expect(
      (
        await request(app)
          .get(`/api/v1/customers/${customerAId}`)
          .set('Authorization', `Bearer ${companyB.ownerToken}`)
      ).status,
    ).toBe(404);

    expect(
      (
        await request(app)
          .patch(`/api/v1/customers/${customerAId}`)
          .set('Authorization', `Bearer ${companyB.ownerToken}`)
          .send({ customerName: 'Hijacked' })
      ).status,
    ).toBe(404);

    expect(
      (
        await request(app)
          .delete(`/api/v1/customers/${customerAId}`)
          .set('Authorization', `Bearer ${companyB.ownerToken}`)
      ).status,
    ).toBe(404);

    expect(
      (
        await request(app)
          .get('/api/v1/customers?status=ALL')
          .set('Authorization', `Bearer ${companyB.ownerToken}`)
      ).body.data,
    ).toHaveLength(0);

    // Invalid UUID returns 422
    expect(
      (
        await request(app)
          .get('/api/v1/customers/not-a-uuid')
          .set('Authorization', `Bearer ${companyA.ownerToken}`)
      ).status,
    ).toBe(422);

    // Direct runtime role query without app.current_company_id returns 0 rows under FORCE RLS
    const directCustomers = await systemPrisma.customer.findMany({
      where: { companyId: companyA.companyId },
    });
    const directSequences = await systemPrisma.companySequence.findMany({
      where: { companyId: companyA.companyId },
    });
    expect(directCustomers).toHaveLength(0);
    expect(directSequences).toHaveLength(0);

    // Tenant B transaction cannot read or mutate Company A rows
    const crossTxRead = await executeTenantTransaction(companyB.companyId, (tx) =>
      tx.customer.findFirst({ where: { id: customerAId } }),
    );
    expect(crossTxRead).toBeNull();

    // Verify FORCE RLS is enabled on customers and company_sequences in PostgreSQL catalog
    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT c.relname::text, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('customers', 'company_sequences')
      ORDER BY c.relname
    `;
    expect(rlsMeta).toEqual([
      { relname: 'company_sequences', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'customers', relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });
});
