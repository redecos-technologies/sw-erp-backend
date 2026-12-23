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

describe('Stage 3D Enhancement — Advanced Machine Specification Filtering & Live PostgreSQL Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `amf-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `amf-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerAdvFilter1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Adv Filter ${label} ${suffix}`,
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
    const password = 'EmpAdvFilter1!';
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

  async function createAdminWithToken(ownerToken: string): Promise<string> {
    const email = `amf-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminAdvFilter1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Adv Filter Admin',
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

  it('executes SQL pre-pagination advanced machine filtering, global counts, hard vs preference semantics, saved filter combination, and tenant/RLS boundaries', async () => {
    const compA = await onboardCompany('a');
    const adminA = await createAdminWithToken(compA.ownerToken);
    const plannerA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'amf_planner_a',
      fullName: 'Planner A',
    });

    const compB = await onboardCompany('b');

    // Create machines across specs & statuses in Company A
    const mHaasActive = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'AMF-HAAS-01',
        machineName: 'Haas VF-4SS',
        machineSubtype: 'VMC',
        manufacturer: 'Haas',
        model: 'VF-4SS',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1270,
        yTravelMm: 508,
        zTravelMm: 635,
        tableLengthMm: 1320,
        tableWidthMm: 457,
        maxWorkpieceWeightKg: 1588,
        maxSpindleRpm: 20000,
        spindlePowerKw: 22.4,
        spindleTaper: 'BT40',
        atcCapacity: 30,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
        controllerBrand: 'HAAS',
        controllerModel: 'NGC',
        hourlyRate: 1800,
      });
    expect(mHaasActive.status).toBe(201);

    const mHaasSlow = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'AMF-HAAS-02',
        machineName: 'Haas VF-2 Standard',
        machineSubtype: 'VMC',
        manufacturer: 'Haas',
        model: 'VF-2',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 762,
        yTravelMm: 406,
        zTravelMm: 508,
        tableLengthMm: 914,
        tableWidthMm: 356,
        maxWorkpieceWeightKg: 1361,
        maxSpindleRpm: 8100,
        spindlePowerKw: 14.9,
        spindleTaper: 'BT40',
        atcCapacity: 20,
        coolantTypes: ['FLOOD', 'AIR_BLAST'],
        controllerBrand: 'HAAS',
        controllerModel: 'NGC',
        hourlyRate: 1300,
      });
    expect(mHaasSlow.status).toBe(201);

    const mMakinoMaint = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'AMF-MAK-03',
        machineName: 'Makino a51nx',
        machineSubtype: 'HMC',
        manufacturer: 'Makino',
        model: 'a51nx',
        shopFloorBay: 'Bay B',
        axesConfiguration: 'THREE_PLUS_ONE',
        xTravelMm: 560,
        yTravelMm: 640,
        zTravelMm: 640,
        tableLengthMm: 500,
        tableWidthMm: 500,
        maxWorkpieceWeightKg: 500,
        maxSpindleRpm: 14000,
        spindlePowerKw: 26,
        spindleTaper: 'HSK_A63',
        atcCapacity: 60,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
        controllerBrand: 'FANUC',
        controllerModel: 'Pro 5',
        hourlyRate: 2400,
      });
    expect(mMakinoMaint.status).toBe(201);
    await request(app)
      .patch(`/api/v1/machines/${mMakinoMaint.body.data.id as string}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ operationalStatus: 'MAINTENANCE', reason: 'Laser ballbar check' });

    const mDmgBreak = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'AMF-DMG-04',
        machineName: 'DMG Mori DMU 50',
        machineSubtype: 'FIVE_AXIS_MACHINING_CENTER',
        manufacturer: 'DMG MORI',
        model: 'DMU 50',
        shopFloorBay: 'Bay C',
        axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
        xTravelMm: 650,
        yTravelMm: 520,
        zTravelMm: 475,
        maxWorkpieceWeightKg: 300,
        maxSpindleRpm: 20000,
        spindlePowerKw: 35,
        spindleTaper: 'HSK_A63',
        atcCapacity: 60,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'MQL_MIST'],
        controllerBrand: 'SIEMENS',
        controllerModel: '840D',
        hourlyRate: 3200,
      });
    expect(mDmgBreak.status).toBe(201);
    await request(app)
      .patch(`/api/v1/machines/${mDmgBreak.body.data.id as string}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ operationalStatus: 'BREAKDOWN', reason: 'Axis amplifier alarm' });

    const mArchived = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'AMF-ARC-05',
        machineName: 'Retired Haas VF-4SS',
        machineSubtype: 'VMC',
        manufacturer: 'Haas',
        model: 'VF-4SS',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1270,
        yTravelMm: 508,
        zTravelMm: 635,
        maxWorkpieceWeightKg: 1588,
        maxSpindleRpm: 20000,
        spindlePowerKw: 22.4,
        spindleTaper: 'BT40',
        atcCapacity: 30,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
        controllerBrand: 'HAAS',
        hourlyRate: 1800,
      });
    expect(mArchived.status).toBe(201);
    await request(app)
      .delete(`/api/v1/machines/${mArchived.body.data.id as string}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);

    // Company B machine (must remain strictly isolated)
    await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({
        machineCode: 'COMPB-HAAS-99',
        machineName: 'Other Tenant Haas',
        machineSubtype: 'VMC',
        manufacturer: 'Haas',
        model: 'VF-4SS',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1270,
        yTravelMm: 508,
        zTravelMm: 635,
        maxSpindleRpm: 20000,
        spindleTaper: 'BT40',
        atcCapacity: 30,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1500,
      });

    // Saved filter set matching Bay A machines
    const filterSetRes = await request(app)
      .post('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        name: 'Bay A Standard Cells',
        filterConfig: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'shopFloorBay', operator: 'CONTAINS', value: 'Bay A' },
          ],
        },
      });
    expect(filterSetRes.status).toBe(201);
    const filterSetId = filterSetRes.body.data.id as string;

    // Seed Customer + Released WO + Production Plan
    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ customerName: 'Adv Filter OEM' });
    expect(custRes.status).toBe(201);

    const woRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminA}`)
      .send({
        customerId: custRes.body.data.id,
        orderDate: '2026-12-01',
        dueDate: '2026-12-30',
        parts: [
          {
            partNumber: 'PART-AMF-1',
            material: 'Al6061',
            requiredQuantity: '10',
            unitOfMeasure: 'NOS',
            priority: 'STRICT',
            dueDate: '2026-12-28',
          },
        ],
      });
    expect(woRes.status).toBe(201);
    const woId = woRes.body.data.id as string;
    const partId = woRes.body.data.parts[0].id as string;
    await request(app)
      .post(`/api/v1/work-orders/${woId}/release`)
      .set('Authorization', `Bearer ${adminA}`)
      .send({});

    const planRes = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        workOrderPartId: partId,
        stockForm: 'PLATE',
        stockLengthMm: '300',
        stockWidthMm: '200',
        stockHeightMm: '60',
        stockWeightKg: '15',
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.data.id as string;
    const rev1Id = planRes.body.data.currentRevisionId as string;

    const eligUrl = `/api/v1/production-plans/${planId}/revisions/${rev1Id}/eligible-machines`;

    // 1. Strict validation blocks unsupported includeArchived & invalid bounds/enums
    const badArcReq = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ includeArchived: true });
    expect(badArcReq.status).toBe(422);

    const badRpmReq = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ minSpindleRpm: 0 });
    expect(badRpmReq.status).toBe(422);

    const badTaperReq = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ spindleTaper: 'UNKNOWN_TAPER' });
    expect(badTaperReq.status).toBe(422);

    // 2. Composing saved filter set (Bay A) + SQL preference filters (minSpindleRpm 15000, manufacturer Haas, taper BT40, minXTravel 1000)
    // Archived machine AMF-ARC-05 is excluded; slow Haas (8100 RPM) is filtered in SQL before pagination
    const sqlRes = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        filterSetId,
        manufacturer: 'Haas',
        model: 'VF-4SS',
        shopFloorBay: 'Bay A',
        minXTravelMm: 1000,
        minTableLengthMm: 1200,
        minSpindleRpm: 15000,
        minSpindlePowerKw: 20,
        spindleTaper: 'BT40',
        controllerBrand: 'HAAS',
        requiredCoolantTypes: ['FLOOD', 'AIR_BLAST'],
      });
    expect(sqlRes.status).toBe(200);
    expect(sqlRes.body.data.appliedFilterSetId).toBe(filterSetId);
    expect(sqlRes.body.data.counts).toEqual({
      totalMatching: 1,
      eligibleCount: 1,
      ineligibleCount: 0,
      maintenanceCount: 0,
      preferenceMatchCount: 1,
    });
    expect(sqlRes.body.data.items).toHaveLength(1);
    expect(sqlRes.body.data.items[0].machineCode).toBe('AMF-HAAS-01');
    expect(sqlRes.body.data.items[0].manufacturer).toBe('Haas');
    expect(sqlRes.body.data.items[0].model).toBe('VF-4SS');
    expect(sqlRes.body.data.items[0].shopFloorBay).toBe('Bay A');
    expect(sqlRes.body.data.items[0].matchesPreferences).toBe(true);
    expect(sqlRes.body.data.items[0].score).toBeUndefined();

    // 3. Global counts remain accurate across pagination (limit = 1 out of all 4 active/maint/brk machines in Company A)
    // Requiring AIR_BLAST hard-fails Makino & DMG Mori while Haas VF-4SS + VF-2 remain eligible!
    const pagedRes = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        page: 1,
        limit: 1,
        requiredCoolantTypes: ['AIR_BLAST'],
        operationalStatuses: ['ACTIVE', 'MAINTENANCE', 'BREAKDOWN'],
      });
    expect(pagedRes.status).toBe(200);
    expect(pagedRes.body.data.items).toHaveLength(1);
    expect(pagedRes.body.data.pagination.totalItems).toBe(4);
    expect(pagedRes.body.data.pagination.totalPages).toBe(4);
    expect(pagedRes.body.data.counts).toEqual({
      totalMatching: 4,
      eligibleCount: 2,
      ineligibleCount: 2,
      maintenanceCount: 1,
      preferenceMatchCount: 2,
    });

    // 4. Hard Eligibility vs Planner Preference Mismatch (ANNOTATE mode):
    // Selecting manufacturer: 'Haas', preferredSubtype: 'VMC', spindleTaper: 'BT40' in ANNOTATE mode:
    // - AMF-MAK-03 (Makino HMC HSK_A63 in MAINTENANCE) stays eligible=true, matchesPreferences=false (preference mismatch, NOT safety failure!)
    // - AMF-DMG-04 (DMG in BREAKDOWN) stays eligible=false with BREAKDOWN failure reason
    const annotateRes = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        preferredSubtype: 'VMC',
        manufacturer: 'Haas',
        spindleTaper: 'BT40',
        operationalStatuses: ['ACTIVE', 'MAINTENANCE', 'BREAKDOWN'],
        preferenceMatchMode: 'ANNOTATE',
      });
    expect(annotateRes.status).toBe(200);
    const evals = annotateRes.body.data.items as Array<{
      machineCode: string;
      eligible: boolean;
      matchesPreferences: boolean;
      failedReasons: string[];
      preferenceMismatches: string[];
    }>;
    const mak = evals.find((m) => m.machineCode === 'AMF-MAK-03')!;
    expect(mak.eligible).toBe(true);
    expect(mak.matchesPreferences).toBe(false);
    expect(mak.failedReasons).toEqual([]);
    expect(mak.preferenceMismatches.length).toBe(3);

    const dmg = evals.find((m) => m.machineCode === 'AMF-DMG-04')!;
    expect(dmg.eligible).toBe(false);
    expect(dmg.failedReasons[0]).toContain('BREAKDOWN');

    // 5. Archived & Comp B machines NEVER appear; Comp B gets 404 on Comp A's plan
    expect(evals.some((m) => m.machineCode === 'AMF-ARC-05')).toBe(false);
    expect(evals.some((m) => m.machineCode === 'COMPB-HAAS-99')).toBe(false);

    const crossTenantRes = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({});
    expect(crossTenantRes.status).toBe(404);
  });
});
