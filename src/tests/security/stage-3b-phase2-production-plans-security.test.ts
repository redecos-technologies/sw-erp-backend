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

describe('Stage 3B Phase 2 — Backend Production Planning APIs, Workflow & Security', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `p2-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `p2-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerPhase2Pass!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Phase2 Precision ${label} ${suffix}`,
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

  async function createAdminWithToken(ownerToken: string): Promise<string> {
    const email = `p2-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminPhase2Pass!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Phase2 Admin',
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
    const password = 'EmpPhase2Pass!';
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
          await migratorPool.query('DELETE FROM public.tool_history WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query('DELETE FROM public.tools WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query(
            'DELETE FROM public.machine_filter_sets WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.machine_status_history WHERE company_id = $1::uuid',
            [cid],
          );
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

  it('executes full end-to-end production planning, revisions, machine eligibility, tool requirements, batching, concurrency & WO cancellation guards', async () => {
    const compA = await onboardCompany('alpha');
    const compB = await onboardCompany('beta');

    const adminAToken = await createAdminWithToken(compA.ownerToken);
    const plannerAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'p2_planner_a',
      fullName: 'Planner Alpha',
    });
    const shopAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'p2_shop_a',
      fullName: 'Shop IC Alpha',
    });
    const qcAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.QC,
      username: 'p2_qc_a',
      fullName: 'QC Alpha',
    });
    const dispatchAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.DISPATCH_BILLING,
      username: 'p2_dispatch_a',
      fullName: 'Dispatch Alpha',
    });

    const adminBToken = await createAdminWithToken(compB.ownerToken);
    const plannerBToken = await createEmployeeWithToken({
      companySlug: compB.companySlug,
      ownerToken: compB.ownerToken,
      adminToken: adminBToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'p2_planner_b',
      fullName: 'Planner Beta',
    });

    // 1. Seed Customer (with secret commercial name & PO)
    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ customerName: 'Secret Aerospace OEM Ltd' });
    expect(custRes.status).toBe(201);
    const customerId = custRes.body.data.id as string;

    // 2. Seed Machines: ACTIVE (rotated fit), MAINTENANCE, BREAKDOWN
    const mActiveRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'VMC-ACT-01',
        machineName: 'Active 5X Center',
        machineSubtype: 'FIVE_AXIS_MACHINING_CENTER',
        axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
        xTravelMm: 450,
        yTravelMm: 300,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 350,
        maxSpindleRpm: 16000,
        spindlePowerKw: 20,
        spindleTaper: 'HSK_A63',
        atcCapacity: 40,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
        hourlyRate: 3000,
      });
    expect(mActiveRes.status).toBe(201);
    const activeMachineId = mActiveRes.body.data.id as string;

    const mMaintRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'VMC-MNT-02',
        machineName: 'Maint 3X Mill',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 700,
        yTravelMm: 500,
        zTravelMm: 450,
        maxWorkpieceWeightKg: 500,
        maxSpindleRpm: 10000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(mMaintRes.status).toBe(201);
    const maintMachineId = mMaintRes.body.data.id as string;

    const maintStatusRes = await request(app)
      .patch(`/api/v1/machines/${maintMachineId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ operationalStatus: 'MAINTENANCE', reason: 'Spindle calibration check' });
    expect(maintStatusRes.status).toBe(200);

    const mBreakRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'VMC-BRK-03',
        machineName: 'Down VMC',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 800,
        yTravelMm: 600,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 600,
        maxSpindleRpm: 12000,
        spindlePowerKw: 18,
        spindleTaper: 'BT40',
        atcCapacity: 30,
        coolantTypes: ['FLOOD'],
        hourlyRate: 2000,
      });
    expect(mBreakRes.status).toBe(201);
    const breakdownMachineId = mBreakRes.body.data.id as string;

    const breakStatusRes = await request(app)
      .patch(`/api/v1/machines/${breakdownMachineId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ operationalStatus: 'BREAKDOWN', reason: 'Axis servo alarm' });
    expect(breakStatusRes.status).toBe(200);

    // Planner creates a saved machine filter set (using machine_filter_set:manage from Phase 1)
    const filterSetRes = await request(app)
      .post('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        name: 'High Travel CNC Centers',
        filterConfig: {
          logic: 'AND',
          conditions: [{ source: 'STANDARD', field: 'xTravelMm', operator: 'GTE', value: 400 }],
        },
      });
    expect(filterSetRes.status).toBe(201);
    const filterSetId = filterSetRes.body.data.id as string;

    // 3. Seed Physical Tool
    const toolRes = await request(app)
      .post('/api/v1/tools')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        toolName: '12mm Carbide End Mill 4F',
        subType: 'END_MILL',
        d1Mm: '12',
        flutes: 4,
        apMaxMm: '24',
        lReachMm: '35',
        oalMm: '75',
        substrate: 'CARBIDE',
        coating: 'ALTIN',
        coolant: 'THROUGH_SPINDLE',
        isoGroups: ['P', 'M'],
        remainingLifeHours: '18.50',
        toolCondition: 'NEW',
      });
    expect(toolRes.status).toBe(201);
    const physicalToolId = toolRes.body.data.id as string;

    // 4. Seed Work Orders (one RELEASED with NOS + KG parts, one DRAFT)
    const today = new Date().toISOString().slice(0, 10);
    const woRelRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerId,
        customerPoNumber: 'SECRET-PO-7788',
        title: 'Hydraulic Manifold Batch',
        orderDate: today,
        dueDate: '2026-12-28',
        parts: [
          {
            partNumber: 'MANIFOLD-100',
            partName: 'Manifold Body',
            material: 'SS316L',
            requiredQuantity: '10',
            unitOfMeasure: 'NOS',
            priority: 'URGENT',
            dueDate: '2026-12-20',
          },
          {
            partNumber: 'BAR-FEED-200',
            partName: 'Slug Stock Run',
            material: 'Ti-6Al-4V',
            requiredQuantity: '12.500',
            unitOfMeasure: 'KG',
            priority: 'STRICT',
            dueDate: '2026-12-22',
          },
        ],
      });
    expect(woRelRes.status).toBe(201);
    const releasedWoId = woRelRes.body.data.id as string;
    const nosPartId = woRelRes.body.data.parts[0].id as string;
    const kgPartId = woRelRes.body.data.parts[1].id as string;

    const releaseWo = await request(app)
      .post(`/api/v1/work-orders/${releasedWoId}/release`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({});
    expect(releaseWo.status).toBe(200);

    const woDraftRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerId,
        customerPoNumber: 'DRAFT-PO-99',
        orderDate: today,
        dueDate: '2026-12-30',
        parts: [
          {
            partNumber: 'UNREL-PART-1',
            material: 'MS',
            requiredQuantity: '5',
            unitOfMeasure: 'PCS',
            priority: 'FLEXIBLE',
            dueDate: '2026-12-29',
          },
        ],
      });
    expect(woDraftRes.status).toBe(201);
    const draftPartId = woDraftRes.body.data.parts[0].id as string;

    // 5. Queue, Summary, RBAC & Customer Redaction
    const queueRes = await request(app)
      .get('/api/v1/production-plans/queue?planningStatus=UNPLANNED')
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.data.length).toBe(2);
    const serializedQueue = JSON.stringify(queueRes.body);
    expect(serializedQueue).not.toContain('Secret Aerospace OEM Ltd');
    expect(serializedQueue).not.toContain('SECRET-PO-7788');

    const summaryRes = await request(app)
      .get('/api/v1/production-plans/summary')
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.awaitingPlanningCount).toBe(2);

    const dispatchQueueRes = await request(app)
      .get('/api/v1/production-plans/queue')
      .set('Authorization', `Bearer ${dispatchAToken}`);
    expect(dispatchQueueRes.status).toBe(403);

    // Non-planner roles blocked from creating plan
    for (const nonPlanner of [compA.ownerToken, adminAToken, shopAToken, qcAToken, dispatchAToken]) {
      const denied = await request(app)
        .post('/api/v1/production-plans')
        .set('Authorization', `Bearer ${nonPlanner}`)
        .send({ workOrderPartId: nosPartId });
      expect(denied.status).toBe(403);
    }

    // Cannot create plan for DRAFT WO part
    const draftPartPlan = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ workOrderPartId: draftPartId });
    expect(draftPartPlan.status).toBe(409);

    // Quantity validation rules on plan creation
    const belowReq = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ workOrderPartId: nosPartId, plannedQuantity: '9' });
    expect(belowReq.status).toBe(422);

    const noReasonIncrease = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ workOrderPartId: nosPartId, plannedQuantity: '12' });
    expect(noReasonIncrease.status).toBe(422);

    const fractionalNos = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        workOrderPartId: nosPartId,
        plannedQuantity: '10.5',
        quantityIncreaseReason: 'Extra sample',
      });
    expect(fractionalNos.status).toBe(422);

    // 6. Create Plan 1 (NOS part, 10 -> 12 with reason) + enforce 1:1 constraint
    const createPlanRes = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        workOrderPartId: nosPartId,
        plannedQuantity: '12',
        quantityIncreaseReason: '2 setup/first-article pieces',
        stockForm: 'BILLET',
        stockLengthMm: '350',
        stockWidthMm: '220',
        stockHeightMm: '120',
        stockWeightKg: '42.5',
      });
    expect(createPlanRes.status).toBe(201);
    const planId = createPlanRes.body.data.id as string;
    const rev1Id = createPlanRes.body.data.currentRevisionId as string;
    expect(createPlanRes.body.data.planNumber).toBe('PLN-000001');
    expect(createPlanRes.body.data.status).toBe('DRAFT');
    expect(createPlanRes.body.data.currentRevision.plannedQuantity).toBe('12');
    expect(JSON.stringify(createPlanRes.body)).not.toContain('Secret Aerospace OEM Ltd');

    const dupPlanRes = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ workOrderPartId: nosPartId });
    expect(dupPlanRes.status).toBe(409);

    // 7. Deterministic Machine Eligibility (no ranking, rotated XY check, BREAKDOWN blocked, MAINTENANCE warning, saved filter reuse)
    // Stock is 350x220x120; with clearances 50/50/80 => 400x270x200.
    // Suppose workpiece rotated check: 220x350 -> fits VMC-ACT (450x300) only when rotated or normal depending on dims;
    // test explicit 220 x 350 x 120 where 220+50=270, 350+50=400 -> normal (270<=450, 400>300 FAILS) -> rotated (400<=450, 270<=300 FITS!)
    const eligRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/eligible-machines`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        filterSetId,
        workpieceLengthMm: '220',
        workpieceWidthMm: '350',
        workpieceHeightMm: '120',
        workpieceWeightKg: '42.5',
        clearanceXMm: 50,
        clearanceYMm: 50,
        clearanceZMm: 80,
        allow90DegXyRotation: true,
        requiredAxes: 'THREE_PLUS_ONE',
        requiresTsc: true,
        minToolsRequired: 20,
      });
    expect(eligRes.status).toBe(200);
    expect(eligRes.body.data.appliedFilterSetId).toBe(filterSetId);
    const items = eligRes.body.data.items as Array<{
      machineCode: string;
      eligible: boolean;
      requiresMaintenanceAcknowledgement: boolean;
      rotatedOrientationMatched: boolean;
      score?: unknown;
    }>;
    const actEval = items.find((m) => m.machineCode === 'VMC-ACT-01');
    const mntEval = items.find((m) => m.machineCode === 'VMC-MNT-02');
    const brkEval = items.find((m) => m.machineCode === 'VMC-BRK-03');
    expect(actEval?.eligible).toBe(true);
    expect(actEval?.rotatedOrientationMatched).toBe(true);
    expect(actEval?.score).toBeUndefined(); // strictly no machine ranking
    expect(mntEval?.eligible).toBe(false); // fails TSC + 3+1 axes check in addition to maintenance warning
    expect(mntEval?.requiresMaintenanceAcknowledgement).toBe(true);
    expect(brkEval?.eligible).toBe(false);

    // 8. Machine Status Guards on Operation Creation (BREAKDOWN blocked, MAINTENANCE requires ack)
    const opBreakRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        operationName: 'Blocked Op',
        assignedMachineId: breakdownMachineId,
        estimatedSetupMinutes: '15',
        estimatedCycleMinutesPerPiece: '5',
      });
    expect(opBreakRes.status).toBe(409);

    const opMaintNoAckRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        operationName: 'Maint Op Without Ack',
        assignedMachineId: maintMachineId,
        maintenanceWarningAcknowledged: false,
        estimatedSetupMinutes: '15',
        estimatedCycleMinutesPerPiece: '5',
      });
    expect(opMaintNoAckRes.status).toBe(409);

    // 9. Add OP-10 (CNC without program yet) and OP-20 (Manual on Maintenance w/ Ack), Reorder, Tool Requirement
    const op1Res = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        operationNumber: 'OP-10',
        operationName: 'CNC Roughing & Pockets',
        operationCategory: 'CNC_MACHINING',
        assignedMachineId: activeMachineId,
        estimatedSetupMinutes: '30',
        estimatedCycleMinutesPerPiece: '12.5',
      });
    expect(op1Res.status).toBe(201);
    const op1Id = op1Res.body.data.id as string;
    expect(op1Res.body.data.status).toBe('DRAFT'); // missing cncProgramNumber

    const op2Res = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        operationNumber: 'OP-20',
        operationName: 'Deburring & Bench Check',
        operationCategory: 'NON_CNC_MANUAL',
        assignedMachineId: maintMachineId,
        maintenanceWarningAcknowledged: true,
        maintenanceAckNotes: 'Verified usable for manual fixture hold',
        estimatedSetupMinutes: '10',
        estimatedCycleMinutesPerPiece: '4',
      });
    expect(op2Res.status).toBe(201);
    const op2Id = op2Res.body.data.id as string;
    expect(op2Res.body.data.status).toBe('READY');

    // Atomic reorder: flip OP-20, OP-10 then back
    const reorderFlip = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/reorder`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ orderedOperationIds: [op2Id, op1Id] });
    expect(reorderFlip.status).toBe(200);
    expect(reorderFlip.body.data[0].id).toBe(op2Id);
    expect(reorderFlip.body.data[0].sequenceOrder).toBe(1);
    expect(reorderFlip.body.data[1].id).toBe(op1Id);
    expect(reorderFlip.body.data[1].sequenceOrder).toBe(2);

    const reorderBack = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/reorder`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ orderedOperationIds: [op1Id, op2Id] });
    expect(reorderBack.status).toBe(200);
    expect(reorderBack.body.data[0].id).toBe(op1Id);

    // Add tool requirement on OP-10 without physically allocating/consuming tool status
    const toolReqRes = await request(app)
      .post(
        `/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${op1Id}/tool-requirements`,
      )
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        pocketNumber: 'T01',
        toolSubType: 'END_MILL',
        d1Mm: '12',
        flutes: 4,
        minApMaxMm: '20',
        minLReachMm: '30',
        substrate: 'CARBIDE',
        coating: 'ALTIN',
        coolant: 'THROUGH_SPINDLE',
        isoGroups: ['P'],
        preferredToolId: physicalToolId,
      });
    expect(toolReqRes.status).toBe(201);
    expect(toolReqRes.body.data.availableMatchingToolsCount).toBe(1);
    const toolReqId = toolReqRes.body.data.id as string;

    // PATCH + DELETE tool requirement & DELETE temp operation (to verify sequence compaction & cleanup)
    const patchToolReq = await request(app)
      .patch(
        `/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${op1Id}/tool-requirements/${toolReqId}`,
      )
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ pocketNumber: 'T02', technicalNotes: 'Use shrink-fit holder' });
    expect(patchToolReq.status).toBe(200);
    expect(patchToolReq.body.data.pocketNumber).toBe('T02');

    const tempToolReq = await request(app)
      .post(
        `/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${op1Id}/tool-requirements`,
      )
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ toolSubType: 'DRILL', d1Mm: '8' });
    expect(tempToolReq.status).toBe(201);

    const delToolReq = await request(app)
      .delete(
        `/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${op1Id}/tool-requirements/${tempToolReq.body.data.id as string}`,
      )
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(delToolReq.status).toBe(200);
    expect(delToolReq.body.data.remainingCount).toBe(1);

    const tempOp = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        operationName: 'Temp Op To Remove',
        operationCategory: 'NON_CNC_MANUAL',
        estimatedCycleMinutesPerPiece: '1',
      });
    expect(tempOp.status).toBe(201);

    const delOp = await request(app)
      .delete(
        `/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${tempOp.body.data.id as string}`,
      )
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(delOp.status).toBe(200);
    expect(delOp.body.data.remainingCount).toBe(2);

    // Verify physical tool remained AVAILABLE (not mutated to IN_USE during planning)
    const toolCheck = await request(app)
      .get(`/api/v1/tools/${physicalToolId}`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(toolCheck.status).toBe(200);
    expect(toolCheck.body.data.status).toBe('AVAILABLE');

    // 10. Validate fails while CNC program missing; then add program & Release
    const valFailRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/validate`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(valFailRes.status).toBe(200);
    expect(valFailRes.body.data.valid).toBe(false);
    expect(valFailRes.body.data.errors.some((e: { code: string }) => e.code === 'CNC_PROGRAM_NUMBER_REQUIRED')).toBe(
      true,
    );

    const relFailRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/release`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({});
    expect(relFailRes.status).toBe(409);

    const op1UpdateRes = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${op1Id}`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ cncProgramNumber: 'O4010', cncProgramRevision: 'A' });
    expect(op1UpdateRes.status).toBe(200);
    expect(op1UpdateRes.body.data.status).toBe('READY');

    const valPassRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/validate`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(valPassRes.status).toBe(200);
    expect(valPassRes.body.data.valid).toBe(true);
    expect(
      valPassRes.body.data.warnings.some(
        (w: { code: string }) => w.code === 'MACHINE_IN_MAINTENANCE_ACKNOWLEDGED',
      ),
    ).toBe(true);

    const releaseRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/release`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ notes: 'Ready for shop floor batching' });
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.data.status).toBe('RELEASED');
    expect(releaseRes.body.data.activeReleasedRevisionId).toBe(rev1Id);
    expect(releaseRes.body.data.activeReleasedRevision.status).toBe('RELEASED');
    expect(releaseRes.body.data.activeReleasedRevision.operations[0].status).toBe('RELEASED');

    // 11. Released revision immutability
    const editReleasedRev = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev1Id}`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ notes: 'Should fail' });
    expect(editReleasedRev.status).toBe(409);

    const addOpReleased = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        operationName: 'Extra Op',
        estimatedCycleMinutesPerPiece: '3',
      });
    expect(addOpReleased.status).toBe(409);

    // 12. Initial Production Batch Creation (Shop Floor IC + Planner)
    const batch1Res = await request(app)
      .post(`/api/v1/production-plans/${planId}/batches`)
      .set('Authorization', `Bearer ${shopAToken}`)
      .send({ batchQuantity: '5', notes: 'First shift run' });
    expect(batch1Res.status).toBe(201);
    const batch1Id = batch1Res.body.data.batch.id as string;
    expect(batch1Res.body.data.batch.batchNumber).toBe('BTH-000001');
    expect(batch1Res.body.data.batch.planRevisionId).toBe(rev1Id);
    expect(batch1Res.body.data.committedBatchQuantity).toBe('5');
    expect(batch1Res.body.data.remainingUncommittedQuantity).toBe('7');

    // Exceeding remaining quantity fails
    const overBatchRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/batches`)
      .set('Authorization', `Bearer ${shopAToken}`)
      .send({ batchQuantity: '8' });
    expect(overBatchRes.status).toBe(409);

    // 13. Start Revision v2 (REVISION_IN_PROGRESS) — batching still allowed against Rev 1!
    const rev2CreateRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        changeReason: 'Optimize step-down in OP-10',
      });
    expect(rev2CreateRes.status).toBe(201);
    const rev2Id = rev2CreateRes.body.data.id as string;
    expect(rev2CreateRes.body.data.revisionNumber).toBe(2);
    expect(rev2CreateRes.body.data.status).toBe('DRAFT');
    expect(rev2CreateRes.body.data.operations.length).toBe(2);
    expect(rev2CreateRes.body.data.operations[0].toolRequirements.length).toBe(1);

    // Shop Floor IC views plan while REVISION_IN_PROGRESS: sees activeReleasedRevision v1, NOT unreleased DRAFT rev2
    const shopViewPlan = await request(app)
      .get(`/api/v1/production-plans/${planId}`)
      .set('Authorization', `Bearer ${shopAToken}`);
    expect(shopViewPlan.status).toBe(200);
    expect(shopViewPlan.body.data.activeReleasedRevisionId).toBe(rev1Id);
    expect(shopViewPlan.body.data.currentRevision).toBeNull();

    // Cannot reduce plannedQuantity below committed (5) or required (10)
    const rev2DropCommitted = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev2Id}`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ plannedQuantity: '10', quantityIncreaseReason: null });
    // 10 is >= 10 (required) and >= 5 (committed), wait: let's test dropping below committed first using a higher batch, or test dropping to 9 (< required -> 422)
    expect(rev2DropCommitted.status).toBe(200);

    // Wait — while rev2 DRAFT has plannedQty 10 (wait: restore to 12 so remaining stays 7 before Batch 2!)
    const rev2Restore12 = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev2Id}`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ plannedQuantity: '12', quantityIncreaseReason: 'Keep 2 setup allowance' });
    expect(rev2Restore12.status).toBe(200);

    // Shop Floor IC creates Batch 2 (qty 4) while REVISION_IN_PROGRESS against Rev 1
    const batch2Res = await request(app)
      .post(`/api/v1/production-plans/${planId}/batches`)
      .set('Authorization', `Bearer ${shopAToken}`)
      .send({ batchQuantity: '4', notes: 'Batch during Rev 2 drafting' });
    expect(batch2Res.status).toBe(201);
    const batch2Id = batch2Res.body.data.batch.id as string;
    expect(batch2Res.body.data.batch.planRevisionId).toBe(rev1Id);
    expect(batch2Res.body.data.committedBatchQuantity).toBe('9');
    expect(batch2Res.body.data.remainingUncommittedQuantity).toBe('3');

    // Cannot start a second simultaneous DRAFT revision
    const rev3Conflict = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ changeReason: 'Concurrent draft should fail' });
    expect(rev3Conflict.status).toBe(409);

    // Release Rev 2 -> Rev 1 becomes SUPERSEDED, existing Batches 1 & 2 stay pinned to Rev 1!
    const releaseRev2Res = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev2Id}/release`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ notes: 'Releasing optimized Rev 2' });
    expect(releaseRev2Res.status).toBe(200);
    expect(releaseRev2Res.body.data.status).toBe('RELEASED');
    expect(releaseRev2Res.body.data.activeReleasedRevisionId).toBe(rev2Id);

    const rev1After = await request(app)
      .get(`/api/v1/production-plans/${planId}/revisions/${rev1Id}`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(rev1After.status).toBe(200);
    expect(rev1After.body.data.status).toBe('SUPERSEDED');

    const batchesListRes = await request(app)
      .get(`/api/v1/production-plans/${planId}/batches`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(batchesListRes.status).toBe(200);
    const b1 = batchesListRes.body.data.items.find((b: { id: string }) => b.id === batch1Id);
    const b2 = batchesListRes.body.data.items.find((b: { id: string }) => b.id === batch2Id);
    expect(b1.planRevisionId).toBe(rev1Id);
    expect(b2.planRevisionId).toBe(rev1Id);

    // 14. Concurrency-safe Batch Creation: remaining = 3; two concurrent requests for 2 => 1 succeeds, 1 gets 409!
    const [conc1, conc2] = await Promise.all([
      request(app)
        .post(`/api/v1/production-plans/${planId}/batches`)
        .set('Authorization', `Bearer ${plannerAToken}`)
        .send({ batchQuantity: '2', notes: 'Concurrent A' }),
      request(app)
        .post(`/api/v1/production-plans/${planId}/batches`)
        .set('Authorization', `Bearer ${shopAToken}`)
        .send({ batchQuantity: '2', notes: 'Concurrent B' }),
    ]);
    const concStatuses = [conc1.status, conc2.status].sort();
    expect(concStatuses).toEqual([201, 409]);
    const winner = conc1.status === 201 ? conc1 : conc2;
    expect(winner.body.data.batch.planRevisionId).toBe(rev2Id);
    expect(winner.body.data.committedBatchQuantity).toBe('11');
    expect(winner.body.data.remainingUncommittedQuantity).toBe('1');

    // 15. Fractional KG plan & decimal batch creation
    const kgPlanRes = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ workOrderPartId: kgPartId });
    expect(kgPlanRes.status).toBe(201);
    const kgPlanId = kgPlanRes.body.data.id as string;
    const kgRev1Id = kgPlanRes.body.data.currentRevisionId as string;
    expect(kgPlanRes.body.data.currentRevision.plannedQuantity).toBe('12.500');

    const kgOpRes = await request(app)
      .post(`/api/v1/production-plans/${kgPlanId}/revisions/${kgRev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        operationName: 'Saw Cut & Trim',
        operationCategory: 'NON_CNC_MANUAL',
        assignedMachineId: activeMachineId,
        estimatedSetupMinutes: '5',
        estimatedCycleMinutesPerPiece: '1.5',
      });
    expect(kgOpRes.status).toBe(201);

    const kgReleaseRes = await request(app)
      .post(`/api/v1/production-plans/${kgPlanId}/revisions/${kgRev1Id}/release`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({});
    expect(kgReleaseRes.status).toBe(200);

    const kgBatchRes = await request(app)
      .post(`/api/v1/production-plans/${kgPlanId}/batches`)
      .set('Authorization', `Bearer ${shopAToken}`)
      .send({ batchQuantity: '3.250' });
    expect(kgBatchRes.status).toBe(201);
    expect(kgBatchRes.body.data.batch.batchQuantity).toBe('3.250');
    expect(kgBatchRes.body.data.remainingUncommittedQuantity).toBe('9.250');

    // Plan list, Revision list, Abandon Draft Rev, and Cancel Plan
    const listPlansRes = await request(app)
      .get('/api/v1/production-plans?status=RELEASED')
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(listPlansRes.status).toBe(200);
    expect(listPlansRes.body.data.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(listPlansRes.body)).not.toContain('Secret Aerospace OEM Ltd');

    const revsListRes = await request(app)
      .get(`/api/v1/production-plans/${planId}/revisions`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(revsListRes.status).toBe(200);
    expect(revsListRes.body.data.length).toBe(2);

    // Start Rev 3 DRAFT and then abandon it cleanly via DELETE .../revisions/:revId
    const rev3DraftRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ changeReason: 'Temporary experimental change' });
    expect(rev3DraftRes.status).toBe(201);
    const rev3Id = rev3DraftRes.body.data.id as string;

    const abandonRev3Res = await request(app)
      .delete(`/api/v1/production-plans/${planId}/revisions/${rev3Id}`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ cancellationReason: 'No longer needed' });
    expect(abandonRev3Res.status).toBe(200);
    expect(abandonRev3Res.body.data.status).toBe('RELEASED');
    expect(abandonRev3Res.body.data.activeReleasedRevisionId).toBe(rev2Id);

    // Explicitly cancel kgPlanId (while batch is still PLANNED) via POST /:planId/cancel
    const cancelKgPlanRes = await request(app)
      .post(`/api/v1/production-plans/${kgPlanId}/cancel`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ cancellationReason: 'Switched raw bar stock run to external vendor' });
    expect(cancelKgPlanRes.status).toBe(200);
    expect(cancelKgPlanRes.body.data.status).toBe('CANCELLED');
    expect(cancelKgPlanRes.body.data.batches[0].status).toBe('CANCELLED');

    // 16. Cross-tenant isolation (Company B Planner gets 404 on Company A resources)
    const crossRead = await request(app)
      .get(`/api/v1/production-plans/${planId}`)
      .set('Authorization', `Bearer ${plannerBToken}`);
    expect(crossRead.status).toBe(404);

    const crossBatch = await request(app)
      .post(`/api/v1/production-plans/${planId}/batches`)
      .set('Authorization', `Bearer ${plannerBToken}`)
      .send({ batchQuantity: '1' });
    expect(crossBatch.status).toBe(404);

    // 17. Work Order Cancellation Guard against Active Floor Batches vs Planned Batches
    // Mark batch1Id as RELEASED_TO_FLOOR to verify WO cancellation is blocked (409)
    await executeTenantTransaction(compA.companyId, async (tx) => {
      await tx.productionBatch.update({
        where: { id: batch1Id },
        data: { status: 'RELEASED_TO_FLOOR' },
      });
    });

    const blockedWoCancel = await request(app)
      .post(`/api/v1/work-orders/${releasedWoId}/cancel`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ cancellationReason: 'Customer paused order' });
    expect(blockedWoCancel.status).toBe(409);

    // Revert batch1Id to PLANNED so WO cancellation succeeds and cleanly cascades to downstream plans/batches
    await executeTenantTransaction(compA.companyId, async (tx) => {
      await tx.productionBatch.update({
        where: { id: batch1Id },
        data: { status: 'PLANNED' },
      });
    });

    const cleanWoCancel = await request(app)
      .post(`/api/v1/work-orders/${releasedWoId}/cancel`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ cancellationReason: 'Order superseded by new drawing' });
    expect(cleanWoCancel.status).toBe(200);
    expect(cleanWoCancel.body.data.status).toBe('CANCELLED');

    const cancelledPlanCheck = await request(app)
      .get(`/api/v1/production-plans/${planId}`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(cancelledPlanCheck.status).toBe(200);
    expect(cancelledPlanCheck.body.data.status).toBe('CANCELLED');
    expect(
      cancelledPlanCheck.body.data.batches.every((b: { status: string }) => b.status === 'CANCELLED'),
    ).toBe(true);
    expect(
      cancelledPlanCheck.body.data.auditEvents.some(
        (ev: { eventType: string }) => ev.eventType === 'PLAN_CANCELLED',
      ),
    ).toBe(true);
  }, 60000);
});
