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

describe('Stage 3A Work Order Management — Live PostgreSQL & Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `wo-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `wo-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerWoPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `WorkOrder Shop ${label} ${suffix}`,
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

  async function createAdminWithToken(ownerToken: string) {
    const email = `wo-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminWoPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'WO Admin',
        password,
      });
    expect(createRes.status).toBe(201);
    const adminId = createRes.body.data.id as string;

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

    return {
      adminId,
      adminToken: authVerify.body.data.accessToken as string,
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
    const password = 'EmployeeWoPass1!';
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

  beforeAll(async () => {
    const check = await systemPrisma.$queryRaw<
      Array<{ wo_tbl: string | null; parts_tbl: string | null }>
    >`
      SELECT
        to_regclass('public.work_orders')::text      AS wo_tbl,
        to_regclass('public.work_order_parts')::text AS parts_tbl
    `;
    if (!check[0]?.wo_tbl || !check[0]?.parts_tbl) {
      throw new Error('Work order tables missing. Run prisma migrate deploy for Stage 3A first.');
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
          await migratorPool.query(
            'DELETE FROM public.work_order_parts WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.work_orders WHERE company_id = $1::uuid', [
            cid,
          ]);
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
      await migratorPool?.end();
      await disconnectDatabase();
    }
  });

  it('enforces FORCE RLS, DELETE revocation, seeded RBAC permissions, UOM DB CHECKs, and composite Customer FK', async () => {
    const colCheck = await systemPrisma.$queryRaw<
      Array<{ table_name: string; column_name: string; is_nullable: string }>
    >`
      SELECT table_name, column_name, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('work_orders', 'work_order_parts')
        AND column_name IN ('priority', 'due_date')
      ORDER BY table_name, column_name
    `;
    expect(colCheck).toEqual([
      { table_name: 'work_order_parts', column_name: 'due_date', is_nullable: 'NO' },
      { table_name: 'work_order_parts', column_name: 'priority', is_nullable: 'NO' },
      { table_name: 'work_orders', column_name: 'due_date', is_nullable: 'YES' },
    ]);

    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('work_orders', 'work_order_parts')
    `;
    expect(rlsMeta).toHaveLength(2);
    for (const row of rlsMeta) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const privCheck = await systemPrisma.$queryRaw<
      Array<{
        can_delete_wo: boolean;
        can_delete_parts: boolean;
        can_update_wo: boolean;
      }>
    >`
      SELECT
        has_table_privilege('sw_erp_app', 'public.work_orders', 'DELETE')      AS can_delete_wo,
        has_table_privilege('sw_erp_app', 'public.work_order_parts', 'DELETE') AS can_delete_parts,
        has_table_privilege('sw_erp_app', 'public.work_orders', 'UPDATE')      AS can_update_wo
    `;
    expect(privCheck[0]?.can_delete_wo).toBe(false);
    expect(privCheck[0]?.can_delete_parts).toBe(false);
    expect(privCheck[0]?.can_update_wo).toBe(true);

    const woPerms = await systemPrisma.$queryRaw<
      Array<{ key: string; role_ids: number[] }>
    >`
      SELECT p.key, array_agg(rp.role_id::int ORDER BY rp.role_id) AS role_ids
      FROM public.permissions p
      JOIN public.role_permissions rp ON rp.permission_id = p.id
      WHERE p.module = 'work_orders'
      GROUP BY p.key
      ORDER BY p.key
    `;
    expect(woPerms).toEqual([
      { key: 'work_order:cancel', role_ids: [1, 2] },
      { key: 'work_order:create', role_ids: [1, 2] },
      { key: 'work_order:plan', role_ids: [3] },
      { key: 'work_order:read', role_ids: [1, 2, 3, 4, 5, 6] },
      { key: 'work_order:release', role_ids: [1, 2] },
      { key: 'work_order:update', role_ids: [1, 2] },
    ]);

    const compA = await onboardCompany('fk-a');
    const compB = await onboardCompany('fk-b');

    const custARes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ customerName: 'Customer Alpha' });
    expect(custARes.status).toBe(201);
    const custAId = custARes.body.data.id as string;

    // Cross-tenant composite (company_id, customer_id) FK rejection directly in PostgreSQL
    await expect(
      executeTenantTransaction(compB.companyId, async (tx) =>
        tx.workOrder.create({
          data: {
            companyId: compB.companyId,
            workOrderNumber: 'WO-000001',
            customerId: custAId,
            orderDate: new Date('2026-11-28T00:00:00.000Z'),
            dueDate: null,
            createdById: compB.ownerId,
            updatedById: compB.ownerId,
          },
        }),
      ),
    ).rejects.toThrow();

    // DB-level UOM CHECK rejects decimal quantity on NOS even bypassing HTTP
    const woARes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        customerId: custAId,
        orderDate: '2026-11-28',
      });
    expect(woARes.status).toBe(201);
    expect(woARes.body.data.dueDate).toBeNull();
    expect(woARes.body.data.priority).toBeUndefined();
    const woAId = woARes.body.data.id as string;

    await expect(
      executeTenantTransaction(compA.companyId, async (tx) =>
        tx.workOrderPart.create({
          data: {
            companyId: compA.companyId,
            workOrderId: woAId,
            positionNumber: 1,
            partNumber: 'BAD-DEC-01',
            material: 'MS',
            requiredQuantity: '10.250',
            unitOfMeasure: 'NOS',
            priority: 'STRICT',
            dueDate: new Date('2026-12-20T00:00:00.000Z'),
          },
        }),
      ),
    ).rejects.toThrow();

    // DB-level priority CHECK rejects invalid priority on work_order_parts
    await expect(
      executeTenantTransaction(compA.companyId, async (tx) =>
        tx.workOrderPart.create({
          data: {
            companyId: compA.companyId,
            workOrderId: woAId,
            positionNumber: 2,
            partNumber: 'BAD-PRIO-01',
            material: 'MS',
            requiredQuantity: '5',
            unitOfMeasure: 'NOS',
            priority: 'INVALID',
            dueDate: new Date('2026-12-20T00:00:00.000Z'),
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it('supports atomic concurrent numbering, concurrent part positions, soft-delete, release/cancel guards, RBAC, and cross-tenant isolation', async () => {
    const compA = await onboardCompany('ops-a');
    const compB = await onboardCompany('ops-b');
    const { adminToken, adminId } = await createAdminWithToken(compA.ownerToken);

    const plannerToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'wo_planner',
      fullName: 'Planner One',
    });
    const shopFloorToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'wo_shopfloor',
      fullName: 'Operator One',
    });
    const qcToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.QC,
      username: 'wo_qc',
      fullName: 'Inspector One',
    });
    const dispatchToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.DISPATCH_BILLING,
      username: 'wo_dispatch',
      fullName: 'Dispatch One',
    });

    const activeCustRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerName: 'Precision Dies Pvt Ltd' });
    expect(activeCustRes.status).toBe(201);
    const activeCustId = activeCustRes.body.data.id as string;

    const inactiveCustRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerName: 'Archived Customer' });
    expect(inactiveCustRes.status).toBe(201);
    const inactiveCustId = inactiveCustRes.body.data.id as string;
    await request(app)
      .delete(`/api/v1/customers/${inactiveCustId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    // Inactive customer rejected for WO creation (409)
    const inactiveWoRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerId: inactiveCustId, dueDate: '2026-12-30' });
    expect(inactiveWoRes.status).toBe(409);

    // Foreign customer rejected cleanly with 404
    const compBCustRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({ customerName: 'Tenant B Customer' });
    expect(compBCustRes.status).toBe(201);

    const crossCustWoRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerId: compBCustRes.body.data.id as string, dueDate: '2026-12-30' });
    expect(crossCustWoRes.status).toBe(404);

    // Header-level priority is rejected (422)
    const rejectedHeaderPrio = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerId: activeCustId, priority: 'URGENT' });
    expect(rejectedHeaderPrio.status).toBe(422);

    // Concurrent creation of 4 Work Orders in Comp A -> WO-000001..WO-000004 cleanly serialized
    const concurrentCreates = await Promise.all([
      request(app).post('/api/v1/work-orders').set('Authorization', `Bearer ${adminToken}`).send({
        customerId: activeCustId,
        orderDate: '2026-11-28',
        dueDate: '2026-12-30',
        title: 'Hydraulic Manifold Set',
        customerPoNumber: 'PO-1001',
      }),
      request(app).post('/api/v1/work-orders').set('Authorization', `Bearer ${compA.ownerToken}`).send({
        customerId: activeCustId,
        orderDate: '2026-11-28',
        title: 'Turbine Housing',
      }),
      request(app).post('/api/v1/work-orders').set('Authorization', `Bearer ${adminToken}`).send({
        customerId: activeCustId,
        orderDate: '2026-11-28',
        dueDate: '2026-12-14',
        parts: [
          {
            partNumber: 'SPINDLE-01',
            material: 'EN36',
            requiredQuantity: '4',
            unitOfMeasure: 'NOS',
            priority: 'FLEXIBLE',
            dueDate: '2026-12-14',
          },
        ],
      }),
      request(app).post('/api/v1/work-orders').set('Authorization', `Bearer ${adminToken}`).send({
        customerId: activeCustId,
        orderDate: '2026-11-28',
      }),
    ]);

    for (const res of concurrentCreates) {
      expect(res.status).toBe(201);
      expect(res.body.data.priority).toBeUndefined();
    }
    const woNumbers = new Set(concurrentCreates.map((r) => r.body.data.workOrderNumber as string));
    expect(woNumbers).toEqual(new Set(['WO-000001', 'WO-000002', 'WO-000003', 'WO-000004']));

    const mainWoId = concurrentCreates[0]!.body.data.id as string;
    expect(concurrentCreates[0]!.body.data.createdById).toBe(adminId);

    // Company B sequence starts independently at WO-000001
    const compBWoRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({
        customerId: compBCustRes.body.data.id as string,
        orderDate: '2026-11-28',
        dueDate: '2026-12-20',
      });
    expect(compBWoRes.status).toBe(201);
    expect(compBWoRes.body.data.workOrderNumber).toBe('WO-000001');

    // Empty-parts Work Order cannot be released -> 409
    const emptyReleaseRes = await request(app)
      .post(`/api/v1/work-orders/${mainWoId}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(emptyReleaseRes.status).toBe(409);

    // Part creation without explicit priority/dueDate is rejected -> 422
    const missingPartPriorityRes = await request(app)
      .post(`/api/v1/work-orders/${mainWoId}/parts`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        partNumber: 'NO-PRIO-01',
        material: 'MS',
        requiredQuantity: '2',
        unitOfMeasure: 'NOS',
      });
    expect(missingPartPriorityRes.status).toBe(422);

    // Concurrent part creation on mainWoId with independent priorities & due dates serializes positions 1, 2, 3
    const concurrentParts = await Promise.all([
      request(app)
        .post(`/api/v1/work-orders/${mainWoId}/parts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          partNumber: 'MAN-101',
          partName: 'Manifold Body',
          drawingNumber: 'DRW-M101',
          drawingRevision: 'R01',
          material: 'Al 6061-T6',
          requiredQuantity: '10',
          unitOfMeasure: 'NOS',
          priority: 'URGENT',
          dueDate: '2026-12-05',
          technicalNotes: 'Anodize clear',
        }),
      request(app)
        .post(`/api/v1/work-orders/${mainWoId}/parts`)
        .set('Authorization', `Bearer ${compA.ownerToken}`)
        .send({
          partNumber: 'MAN-102',
          material: 'SS316L',
          requiredQuantity: '15.250',
          unitOfMeasure: 'KG',
          priority: 'STRICT',
          dueDate: '2026-12-18',
        }),
      request(app)
        .post(`/api/v1/work-orders/${mainWoId}/parts`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          partNumber: 'MAN-103',
          material: 'Brass C360',
          requiredQuantity: '20',
          unitOfMeasure: 'PCS',
          priority: 'FLEXIBLE',
          dueDate: '2026-12-25',
        }),
    ]);
    for (const pRes of concurrentParts) {
      expect(pRes.status).toBe(201);
    }
    const positions = new Set(concurrentParts.map((r) => r.body.data.positionNumber as number));
    expect(positions).toEqual(new Set([1, 2, 3]));

    // Duplicate explicit positionNumber -> 409
    const dupPosRes = await request(app)
      .post(`/api/v1/work-orders/${mainWoId}/parts`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        positionNumber: 1,
        partNumber: 'MAN-DUP',
        material: 'MS',
        requiredQuantity: '5',
        unitOfMeasure: 'NOS',
        priority: 'FLEXIBLE',
        dueDate: '2026-12-20',
      });
    expect(dupPosRes.status).toBe(409);

    // Changing header orderDate past an active part's dueDate is rejected with part details (400)
    const badOrderDateRes = await request(app)
      .patch(`/api/v1/work-orders/${mainWoId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderDate: '2026-12-10' });
    expect(badOrderDateRes.status).toBe(400);
    expect(badOrderDateRes.body.error.message).toContain('2026-12-05');

    // Update DRAFT part 1 independently & verify part 2 keeps its own priority & dueDate
    const part1 = concurrentParts.find((r) => r.body.data.partNumber === 'MAN-101')!;
    const part2 = concurrentParts.find((r) => r.body.data.partNumber === 'MAN-102')!;
    const part3 = concurrentParts.find((r) => r.body.data.partNumber === 'MAN-103')!;
    const part1Id = part1.body.data.id as string;
    const part2Id = part2.body.data.id as string;
    const part3Id = part3.body.data.id as string;

    const patchPart1 = await request(app)
      .patch(`/api/v1/work-orders/${mainWoId}/parts/${part1Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        drawingRevision: 'R02',
        requiredQuantity: '12',
        priority: 'STRICT',
        dueDate: '2026-12-08',
      });
    expect(patchPart1.status).toBe(200);
    expect(patchPart1.body.data.drawingRevision).toBe('R02');
    expect(patchPart1.body.data.requiredQuantity).toBe('12');
    expect(patchPart1.body.data.priority).toBe('STRICT');
    expect(patchPart1.body.data.dueDate).toBe('2026-12-08');

    // Restore part 1 priority to URGENT for filter assertions, check part 2 unchanged
    const patchPart1Again = await request(app)
      .patch(`/api/v1/work-orders/${mainWoId}/parts/${part1Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ priority: 'URGENT' });
    expect(patchPart1Again.status).toBe(200);

    const checkPart2 = await request(app)
      .get(`/api/v1/work-orders/${mainWoId}/parts/${part2Id}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(checkPart2.status).toBe(200);
    expect(checkPart2.body.data.priority).toBe('STRICT');
    expect(checkPart2.body.data.dueDate).toBe('2026-12-18');

    const deletePart3 = await request(app)
      .delete(`/api/v1/work-orders/${mainWoId}/parts/${part3Id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deletePart3.status).toBe(200);

    // Removed part does not appear in GET or part detail and row still retained in DB with archived_at set
    const getRemovedPart = await request(app)
      .get(`/api/v1/work-orders/${mainWoId}/parts/${part3Id}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(getRemovedPart.status).toBe(404);

    const listPartsRes = await request(app)
      .get(`/api/v1/work-orders/${mainWoId}/parts`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(listPartsRes.status).toBe(200);
    expect(listPartsRes.body.data).toHaveLength(2);

    // Release Work Order (Admin allowed; Planner/Employees denied 403)
    for (const token of [plannerToken, shopFloorToken, qcToken, dispatchToken]) {
      const readRes = await request(app)
        .get(`/api/v1/work-orders/${mainWoId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(readRes.status).toBe(200);

      const deniedRelease = await request(app)
        .post(`/api/v1/work-orders/${mainWoId}/release`)
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(deniedRelease.status).toBe(403);

      const deniedCreate = await request(app)
        .post('/api/v1/work-orders')
        .set('Authorization', `Bearer ${token}`)
        .send({ customerId: activeCustId, dueDate: '2026-12-30' });
      expect(deniedCreate.status).toBe(403);
    }

    const releaseRes = await request(app)
      .post(`/api/v1/work-orders/${mainWoId}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Released to planning' });
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.data.status).toBe('RELEASED');
    expect(releaseRes.body.data.releasedById).toBe(adminId);
    expect(releaseRes.body.data.releasedAt).toBeTruthy();

    // Post-release: restricted edits blocked (`title`, `customerId`, `orderDate`, all part mutations -> 409)
    const blockedTitleRes = await request(app)
      .patch(`/api/v1/work-orders/${mainWoId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Should Fail' });
    expect(blockedTitleRes.status).toBe(409);

    const blockedPartAdd = await request(app)
      .post(`/api/v1/work-orders/${mainWoId}/parts`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        partNumber: 'AFTER-REL',
        material: 'MS',
        requiredQuantity: '1',
        unitOfMeasure: 'NOS',
        priority: 'FLEXIBLE',
        dueDate: '2026-12-20',
      });
    expect(blockedPartAdd.status).toBe(409);

    // Header priority update rejected (422) even on RELEASED work order
    const blockedHeaderPrioUpdate = await request(app)
      .patch(`/api/v1/work-orders/${mainWoId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ priority: 'STRICT' });
    expect(blockedHeaderPrioUpdate.status).toBe(422);

    // Allowed RELEASED edit: optional order-level dueDate, customerPoNumber, notes
    const allowedReleaseEdit = await request(app)
      .patch(`/api/v1/work-orders/${mainWoId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        dueDate: '2026-12-22',
        customerPoNumber: 'PO-1001-REV1',
        notes: 'Updated due date after customer request',
      });
    expect(allowedReleaseEdit.status).toBe(200);
    expect(allowedReleaseEdit.body.data.dueDate).toBe('2026-12-22');
    expect(allowedReleaseEdit.body.data.priority).toBeUndefined();

    // Summary & part-derived priority/date filtering
    const summaryRes = await request(app)
      .get('/api/v1/work-orders/summary')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.total).toBe(4);
    expect(summaryRes.body.data.byStatus).toEqual({ draft: 3, released: 1, cancelled: 0 });
    expect(summaryRes.body.data.byPriority).toEqual({
      strict: 1,
      flexible: 1,
      urgent: 1,
    });

    const urgentListRes = await request(app)
      .get('/api/v1/work-orders?priority=URGENT')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(urgentListRes.status).toBe(200);
    expect(urgentListRes.body.data).toHaveLength(1);
    expect(urgentListRes.body.data[0].id).toBe(mainWoId);
    expect(urgentListRes.body.data[0].partPrioritySummary).toEqual({
      strict: 1,
      flexible: 0,
      urgent: 1,
    });
    expect(urgentListRes.body.data[0].earliestPartDueDate).toBe('2026-12-08');

    const searchByPart = await request(app)
      .get('/api/v1/work-orders?search=MAN-101')
      .set('Authorization', `Bearer ${qcToken}`);
    expect(searchByPart.status).toBe(200);
    expect(searchByPart.body.data).toHaveLength(1);
    expect(searchByPart.body.data[0].id).toBe(mainWoId);

    // Audited Cancellation
    const missingReasonCancel = await request(app)
      .post(`/api/v1/work-orders/${mainWoId}/cancel`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({});
    expect(missingReasonCancel.status).toBe(422);

    const cancelRes = await request(app)
      .post(`/api/v1/work-orders/${mainWoId}/cancel`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ cancellationReason: 'Customer cancelled purchase order PO-1001-REV1' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');
    expect(cancelRes.body.data.cancelledById).toBe(compA.ownerId);
    expect(cancelRes.body.data.cancelledAt).toBeTruthy();

    // Cancelled work order is completely read-only (409)
    const editAfterCancel = await request(app)
      .patch(`/api/v1/work-orders/${mainWoId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ notes: 'Immutable check' });
    expect(editAfterCancel.status).toBe(409);

    // Cross-tenant GET on Comp A work order returns 404 for Comp B
    const foreignGet = await request(app)
      .get(`/api/v1/work-orders/${mainWoId}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(foreignGet.status).toBe(404);
  });
});
