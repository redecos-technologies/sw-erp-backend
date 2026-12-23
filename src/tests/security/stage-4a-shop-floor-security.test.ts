import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import { disconnectDatabase } from '../../infrastructure/prisma/prisma-client.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

describe('Stage 4A — Shop Floor Dashboard, Queue, Batch Detail & Read-Only Machines (Live PostgreSQL)', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `sf4a-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `sf4a-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerShopFloorPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `ShopFloor Test ${label} ${suffix}`,
        companySlug,
        fullName: `Owner ${label}`,
        email: ownerEmail,
        password: ownerPassword,
        timezone: 'Asia/Kolkata',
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

  async function createAdminWithToken(ownerToken: string): Promise<string> {
    const email = `sf4a-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminShopFloorPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'SF4A Admin',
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

  async function createEmployeeWithToken(params: {
    companySlug: string;
    ownerToken: string;
    adminToken: string;
    roleId: number;
    username: string;
    fullName: string;
  }): Promise<string> {
    const password = 'EmpShopFloorPass1!';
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
            'DELETE FROM public.production_plan_audit_events WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.production_batches WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.tool_allocations WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.production_operation_attachments WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.production_operation_tool_requirements WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.production_operations WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'UPDATE public.production_plans SET current_revision_id = NULL, active_released_revision_id = NULL WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'UPDATE public.production_plan_revisions SET supersedes_revision_id = NULL WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.production_plan_revisions WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.production_plans WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.work_order_parts WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.work_orders WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query('DELETE FROM public.machines WHERE company_id = $1::uuid', [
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

  it('enforces RBAC, customer/commercial redaction, RLS tenant isolation, pinned-vs-active revision detail, filtering/pagination, and read-only machines', async () => {
    const compA = await onboardCompany('compa');
    const compB = await onboardCompany('compb');

    const adminAToken = await createAdminWithToken(compA.ownerToken);
    const plannerAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'planner_a',
      fullName: 'Planner A',
    });
    const shopFloorAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'shopfloor_a',
      fullName: 'Shop Floor IC A',
    });
    const qcAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.QC,
      username: 'qc_a',
      fullName: 'QC A',
    });
    const dispatchAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.DISPATCH_BILLING,
      username: 'dispatch_a',
      fullName: 'Dispatch A',
    });

    // Unauthenticated rejected
    const unauthRes = await request(app).get('/api/v1/shop-floor/batches');
    expect(unauthRes.status).toBe(401);

    // Planner, QC, Dispatch rejected (403)
    for (const token of [plannerAToken, qcAToken, dispatchAToken]) {
      for (const path of [
        '/api/v1/shop-floor/summary',
        '/api/v1/shop-floor/batches',
        '/api/v1/shop-floor/machines',
      ]) {
        const res = await request(app).get(path).set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(403);
      }
    }

    // Create confidential Customer + Machine + Released Work Order + 2 Parts in Company A
    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerName: 'Secret Aerospace Defense Corp',
        customerType: 'COMPANY',
        contactPerson: 'Top Secret Contact',
      });
    expect(custRes.status).toBe(201);
    const customerId = custRes.body.data.id as string;

    const machineRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        machineCode: 'MCH-00401',
        machineName: 'DMG Mori 5X Bay',
        machineSubtype: 'VMC',
        manufacturer: 'DMG Mori',
        model: 'DMU 50',
        shopFloorBay: 'Bay-S4',
        operationalStatus: 'ACTIVE',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 800,
        yTravelMm: 600,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 900,
        maxSpindleRpm: 15000,
        spindlePowerKw: 25,
        spindleTaper: 'BT40',
        atcCapacity: 30,
        coolantTypes: ['FLOOD'],
        controllerBrand: 'SIEMENS',
        hourlyRate: 4500,
        purchaseCost: 9500000,
      });
    expect(machineRes.status).toBe(201);
    const machineId = machineRes.body.data.id as string;

    const woRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerId,
        title: 'Impeller Manufacturing Run',
        customerPoNumber: 'PO-CONFIDENTIAL-7788',
        customerPoDate: '2019-12-20',
        orderDate: '2020-01-01',
        parts: [
          {
            positionNumber: 1,
            partNumber: 'IMP-4A-001',
            partName: 'Overdue Rotor',
            drawingNumber: 'DRW-4A-1',
            drawingRevision: 'A',
            material: 'Ti-6Al-4V',
            requiredQuantity: '100',
            unitOfMeasure: 'NOS',
            priority: 'URGENT',
            dueDate: '2020-01-15',
            technicalNotes: 'Zero burr tolerance',
          },
          {
            positionNumber: 2,
            partNumber: 'FLG-4A-002',
            partName: 'Scheduled Flange',
            drawingNumber: 'DRW-4A-2',
            drawingRevision: 'B',
            material: 'SS 316L',
            requiredQuantity: '50',
            unitOfMeasure: 'NOS',
            priority: 'FLEXIBLE',
            dueDate: '2099-05-20',
            technicalNotes: 'Standard finish',
          },
          {
            positionNumber: 3,
            partNumber: 'DRF-4A-003',
            partName: 'Draft Only Part',
            material: 'AL 7075',
            requiredQuantity: '20',
            unitOfMeasure: 'NOS',
            priority: 'STRICT',
            dueDate: '2099-06-01',
          },
        ],
      });
    expect(woRes.status).toBe(201);
    const woId = woRes.body.data.id as string;
    const part1Id = woRes.body.data.parts[0].id as string;
    const part2Id = woRes.body.data.parts[1].id as string;
    const part3Id = woRes.body.data.parts[2].id as string;

    const releaseWo = await request(app)
      .post(`/api/v1/work-orders/${woId}/release`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({});
    expect(releaseWo.status).toBe(200);

    // Create Draft-only plan for Part 3 (must remain hidden from Shop Floor)
    const draftPlanRes = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ workOrderPartId: part3Id });
    expect(draftPlanRes.status).toBe(201);

    // Helper to create, populate, validate, and release Plan for Part 1 & Part 2
    async function setupReleasedPlan(partId: string, opNum: string, cncRef: string) {
      const planRes = await request(app)
        .post('/api/v1/production-plans')
        .set('Authorization', `Bearer ${plannerAToken}`)
        .send({ workOrderPartId: partId });
      expect(planRes.status).toBe(201);
      const planId = planRes.body.data.id as string;
      const rev1Id = planRes.body.data.currentRevisionId as string;

      const opRes = await request(app)
        .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
        .set('Authorization', `Bearer ${plannerAToken}`)
        .send({
          operationNumber: opNum,
          operationName: `Roughing ${opNum}`,
          operationCategory: 'CNC_MACHINING',
          assignedMachineId: machineId,
          estimatedSetupMinutes: '15.00',
          estimatedCycleMinutesPerPiece: '3.50',
          cncProgramNumber: cncRef,
          cncProgramRevision: 'A',
          cncProgramReference: cncRef,
        });
      expect(opRes.status).toBe(201);
      const opId = opRes.body.data.id as string;

      const toolReqRes = await request(app)
        .post(
          `/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${opId}/tool-requirements`,
        )
        .set('Authorization', `Bearer ${plannerAToken}`)
        .send({
          toolSubType: 'END_MILL',
          d1Mm: '12.000',
          isRequired: true,
        });
      expect(toolReqRes.status).toBe(201);

      const relRes = await request(app)
        .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/release`)
        .set('Authorization', `Bearer ${plannerAToken}`)
        .send({});
      expect(relRes.status).toBe(200);

      return { planId, rev1Id };
    }

    const plan1 = await setupReleasedPlan(part1Id, 'OP10', 'O1001.NC');
    const plan2 = await setupReleasedPlan(part2Id, 'OP20', 'O2001.NC');

    // Create 2 batches on Plan 1 (pinned to Rev v1) and 1 batch on Plan 2
    const b1Res = await request(app)
      .post(`/api/v1/production-plans/${plan1.planId}/batches`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ batchQuantity: '40' });
    expect(b1Res.status).toBe(201);
    const batch1Id = b1Res.body.data.batch.id as string;

    const b2Res = await request(app)
      .post(`/api/v1/production-plans/${plan1.planId}/batches`)
      .set('Authorization', `Bearer ${shopFloorAToken}`)
      .send({ batchQuantity: '35' });
    expect(b2Res.status).toBe(201);

    const b3Res = await request(app)
      .post(`/api/v1/production-plans/${plan2.planId}/batches`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ batchQuantity: '25' });
    expect(b3Res.status).toBe(201);

    // Release Revision v2 on Plan 1 -> batch1 must stay pinned to Rev v1 while activeReleasedRevision becomes Rev v2!
    const createRev2Res = await request(app)
      .post(`/api/v1/production-plans/${plan1.planId}/revisions`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ changeReason: 'Feed optimization v2' });
    expect(createRev2Res.status).toBe(201);
    const rev2Id = createRev2Res.body.data.id as string;

    const relRev2 = await request(app)
      .post(`/api/v1/production-plans/${plan1.planId}/revisions/${rev2Id}/release`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({});
    expect(relRev2.status).toBe(200);

    // 1. Summary KPI verification for Shop Floor IC
    const summaryRes = await request(app)
      .get('/api/v1/shop-floor/summary')
      .set('Authorization', `Bearer ${shopFloorAToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data).toEqual({
      totalPlannedCount: 3,
      releasedToFloorCount: 0,
      inProgressCount: 0,
      completedCount: 0,
      overdueBatchesCount: 2,
      cancelledCount: 0,
    });

    // Owner and Admin also authorized on read-only endpoints
    const ownerSummary = await request(app)
      .get('/api/v1/shop-floor/summary')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(ownerSummary.status).toBe(200);

    // 2. Customer redaction + search by customer name yields 0 matches
    const secretSearch = await request(app)
      .get('/api/v1/shop-floor/batches?search=Secret%20Aerospace')
      .set('Authorization', `Bearer ${shopFloorAToken}`);
    expect(secretSearch.status).toBe(200);
    expect(secretSearch.body.data).toHaveLength(0);

    const poSearch = await request(app)
      .get('/api/v1/shop-floor/batches?search=PO-CONFIDENTIAL')
      .set('Authorization', `Bearer ${shopFloorAToken}`);
    expect(poSearch.status).toBe(200);
    expect(poSearch.body.data).toHaveLength(0);

    // 3. Filter & pagination & sorting
    const overdueList = await request(app)
      .get('/api/v1/shop-floor/batches?overdueOnly=true&priority=URGENT&limit=1&page=2')
      .set('Authorization', `Bearer ${shopFloorAToken}`);
    expect(overdueList.status).toBe(200);
    expect(overdueList.body.pagination.totalItems).toBe(2);
    expect(overdueList.body.pagination.totalPages).toBe(2);
    expect(overdueList.body.data).toHaveLength(1);
    const serializedQueueJson = JSON.stringify(overdueList.body);
    expect(serializedQueueJson).not.toContain('Secret Aerospace');
    expect(serializedQueueJson).not.toContain('PO-CONFIDENTIAL');
    expect(serializedQueueJson).not.toContain(customerId);
    expect(serializedQueueJson).not.toContain('4500.00');
    expect(serializedQueueJson).not.toContain('9500000');

    // 4. Batch detail shows pinned Rev v1 + newer Active Released Rev v2 + ops + tools + machine bay
    const detailRes = await request(app)
      .get(`/api/v1/shop-floor/batches/${batch1Id}`)
      .set('Authorization', `Bearer ${shopFloorAToken}`);
    expect(detailRes.status).toBe(200);
    const detail = detailRes.body.data;
    expect(detail.batch.planRevisionId).toBe(plan1.rev1Id);
    expect(detail.pinnedRevision.id).toBe(plan1.rev1Id);
    expect(detail.pinnedRevision.revisionNumber).toBe(1);
    expect(detail.pinnedRevision.status).toBe('SUPERSEDED');
    expect(detail.activeReleasedRevision.id).toBe(rev2Id);
    expect(detail.activeReleasedRevision.revisionNumber).toBe(2);
    expect(detail.pinnedRevision.operations).toHaveLength(1);
    expect(detail.pinnedRevision.operations[0].assignedMachine.shopFloorBay).toBe('Bay-S4');
    expect(detail.pinnedRevision.operations[0].toolRequirements).toHaveLength(1);
    expect(detail.auditEvents.length).toBeGreaterThanOrEqual(3);
    const detailJson = JSON.stringify(detail);
    expect(detailJson).not.toContain('Secret Aerospace');
    expect(detailJson).not.toContain('PO-CONFIDENTIAL');
    expect(detailJson).not.toContain(customerId);

    // 5. Read-only Machine Availability Panel omits hourlyRate / purchaseCost and shows active floor bay & assignments
    const machinesRes = await request(app)
      .get('/api/v1/shop-floor/machines')
      .set('Authorization', `Bearer ${shopFloorAToken}`);
    expect(machinesRes.status).toBe(200);
    expect(machinesRes.body.data.items).toHaveLength(1);
    const m = machinesRes.body.data.items[0];
    expect(m.machineCode).toBe('MCH-00401');
    expect(m.shopFloorBay).toBe('Bay-S4');
    expect(m.hourlyRate).toBeUndefined();
    expect(m.purchaseCost).toBeUndefined();
    expect(m.assignedOperations.length).toBeGreaterThanOrEqual(1);

    // 6. Cross-tenant RLS isolation: Company B Owner cannot read Company A batch or queue
    const crossTenantDetail = await request(app)
      .get(`/api/v1/shop-floor/batches/${batch1Id}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(crossTenantDetail.status).toBe(404);

    const crossTenantQueue = await request(app)
      .get('/api/v1/shop-floor/batches')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(crossTenantQueue.status).toBe(200);
    expect(crossTenantQueue.body.data).toEqual([]);
  });
});
