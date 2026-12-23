import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import { disconnectDatabase } from '../../infrastructure/prisma/prisma-client.js';
import { evaluateMaterialCompatibility } from '../../modules/production-plans/material-compatibility.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

describe('ISO 513 Workpiece Material Filter — Unit Evaluation', () => {
  const baseMachine = {
    spindlePowerKw: '22.40',
    spindleTaper: 'BT40' as const,
    coolantTypes: ['THROUGH_SPINDLE_TSC' as const, 'FLOOD' as const, 'AIR_BLAST' as const],
    maxSpindleRpm: 15000,
    controllerBrand: 'HAAS' as const,
  };

  it('returns null status and empty reason lists when materialGroup is not supplied', () => {
    const res = evaluateMaterialCompatibility(baseMachine, undefined);
    expect(res).toEqual({
      materialMatchStatus: null,
      materialMatchedReasons: [],
      materialMismatchedReasons: [],
      materialMissingSpecs: [],
    });
  });

  it('evaluates MATCH across all 6 ISO 513 material groups when machine specs satisfy preferences', () => {
    expect(evaluateMaterialCompatibility(baseMachine, 'ISO_P').materialMatchStatus).toBe('MATCH');
    expect(evaluateMaterialCompatibility(baseMachine, 'ISO_M').materialMatchStatus).toBe('MATCH');
    expect(evaluateMaterialCompatibility(baseMachine, 'ISO_K').materialMatchStatus).toBe('MATCH');
    expect(evaluateMaterialCompatibility(baseMachine, 'ISO_N').materialMatchStatus).toBe('MATCH');
    expect(evaluateMaterialCompatibility(baseMachine, 'ISO_S').materialMatchStatus).toBe('MATCH');
    expect(evaluateMaterialCompatibility(baseMachine, 'ISO_H').materialMatchStatus).toBe('MATCH');
  });

  it('reports INSUFFICIENT_SPECS and never assumes compatibility when machine specifications are missing', () => {
    const emptySpecs = {
      spindlePowerKw: null,
      spindleTaper: null,
      coolantTypes: [],
      maxSpindleRpm: null,
      controllerBrand: null,
    };

    for (const group of ['ISO_P', 'ISO_M', 'ISO_K', 'ISO_N', 'ISO_S', 'ISO_H'] as const) {
      const res = evaluateMaterialCompatibility(emptySpecs, group);
      expect(res.materialMatchStatus).toBe('INSUFFICIENT_SPECS');
      expect(res.materialMatchedReasons).toEqual([]);
      expect(res.materialMismatchedReasons).toEqual([]);
      expect(res.materialMissingSpecs.length).toBeGreaterThan(0);
    }
  });

  it('distinguishes PARTIAL_MATCH from MISMATCH accurately across ISO groups', () => {
    // ISO_P: BT50 rigid taper satisfies taper check, 7.5 kW misses power check -> PARTIAL_MATCH
    const partialP = evaluateMaterialCompatibility(
      { ...baseMachine, spindlePowerKw: '7.50', spindleTaper: 'BT50' },
      'ISO_P',
    );
    expect(partialP.materialMatchStatus).toBe('PARTIAL_MATCH');
    expect(partialP.materialMatchedReasons).toHaveLength(1);
    expect(partialP.materialMismatchedReasons).toHaveLength(1);

    // ISO_N: 8000 RPM < 12000 RPM -> MISMATCH
    const mismatchN = evaluateMaterialCompatibility(
      { ...baseMachine, maxSpindleRpm: 8000 },
      'ISO_N',
    );
    expect(mismatchN.materialMatchStatus).toBe('MISMATCH');
    expect(mismatchN.materialMismatchedReasons[0]).toContain('12,000 RPM');

    // ISO_H: HSK_A63 + 15000 RPM + OTHER controller -> PARTIAL_MATCH (controller mismatch)
    const partialH = evaluateMaterialCompatibility(
      { ...baseMachine, spindleTaper: 'HSK_A63', controllerBrand: 'OTHER' },
      'ISO_H',
    );
    expect(partialH.materialMatchStatus).toBe('PARTIAL_MATCH');
    expect(partialH.materialMatchedReasons).toHaveLength(2);
    expect(partialH.materialMismatchedReasons).toHaveLength(1);

    // ISO_K: HSK_E40 + MQL_MIST only -> MISMATCH
    const mismatchK = evaluateMaterialCompatibility(
      { ...baseMachine, spindleTaper: 'HSK_E40', coolantTypes: ['MQL_MIST'] },
      'ISO_K',
    );
    expect(mismatchK.materialMatchStatus).toBe('MISMATCH');
    expect(mismatchK.materialMismatchedReasons).toHaveLength(2);
  });
});

describe('ISO 513 Workpiece Material Filter — Live PostgreSQL & API Integration', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `iso-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `iso-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerIsoFilter1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `ISO Filter ${label} ${suffix}`,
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
    const password = 'EmpIsoFilter1!';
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
    const email = `iso-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminIsoFilter1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'ISO Admin',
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

  beforeAll(() => {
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

  it('supports FILTER and ANNOTATE modes across all 6 ISO 513 groups, pre-pagination counts, hard-check preservation, saved filter sets, and tenant/RBAC rules', async () => {
    const compA = await onboardCompany('a');
    const adminA = await createAdminWithToken(compA.ownerToken);
    const plannerA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'iso_planner_a',
      fullName: 'ISO Planner A',
    });
    const shopFloorA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'iso_sf_a',
      fullName: 'ISO SF A',
    });

    const compB = await onboardCompany('b');

    // M1: Universal high-spec active machine in Bay A
    const createFull = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'ISO-FULL-01',
        machineName: 'Haas VF-4SS Universal',
        machineSubtype: 'VMC',
        manufacturer: 'Haas',
        model: 'VF-4SS',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1000,
        yTravelMm: 500,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 1000,
        maxSpindleRpm: 15000,
        spindlePowerKw: 22.4,
        spindleTaper: 'BT40',
        atcCapacity: 30,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
        controllerBrand: 'HAAS',
        hourlyRate: 1800,
      });
    expect(createFull.status).toBe(201);

    // M2: HSK-A63 + 18k RPM + Fanuc + TSC (Matches N/M/S/H, partial on P/K)
    const createHsk = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'ISO-HSK-02',
        machineName: 'Makino F5 High Speed',
        machineSubtype: 'VMC',
        manufacturer: 'Makino',
        model: 'F5',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 900,
        yTravelMm: 500,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 800,
        maxSpindleRpm: 18000,
        spindlePowerKw: 18.5,
        spindleTaper: 'HSK_A63',
        atcCapacity: 30,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
        controllerBrand: 'FANUC',
        hourlyRate: 1900,
      });
    expect(createHsk.status).toBe(201);

    // M3: BT50 low RPM + MQL only + OTHER controller in Bay B (Mismatch for N/M/S/H)
    const createHeavy = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'ISO-HVY-03',
        machineName: 'Mazak Heavy',
        machineSubtype: 'VMC',
        manufacturer: 'Mazak',
        model: 'FJV',
        shopFloorBay: 'Bay B',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1000,
        yTravelMm: 500,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 1500,
        maxSpindleRpm: 6000,
        spindlePowerKw: 11,
        spindleTaper: 'BT50',
        atcCapacity: 30,
        coolantTypes: ['MQL_MIST'],
        controllerBrand: 'OTHER',
        hourlyRate: 1400,
      });
    expect(createHeavy.status).toBe(201);

    // M4: Missing specifications (Bay A, passes travel checks, zero material specs)
    const createUnknown = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'ISO-UNK-04',
        machineName: 'Legacy Mill Unspecified',
        machineSubtype: 'VMC',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1000,
        yTravelMm: 500,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 1000,
        maxSpindleRpm: 10000,
        spindlePowerKw: 12,
        spindleTaper: 'BT30',
        atcCapacity: 16,
        coolantTypes: ['FLOOD'],
        hourlyRate: 900,
      });
    expect(createUnknown.status).toBe(201);
    const appPool = new pg.Pool({ connectionString: process.env['DATABASE_URL'] });
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_company_id', $1, true)", [compA.companyId]);
      const upd = await client.query(
        `UPDATE public.machines
         SET spec_incomplete = true,
             max_spindle_rpm = NULL,
             spindle_power_kw = NULL,
             spindle_taper = NULL,
             coolant_types = '{}'::public.machine_coolant_type[],
             controller_brand = NULL
         WHERE id = $1::uuid AND company_id = $2::uuid
         RETURNING id`,
        [createUnknown.body.data.id, compA.companyId],
      );
      expect(upd.rowCount).toBe(1);
      await client.query('COMMIT');
    } finally {
      client.release();
      await appPool.end();
    }

    // M5: Small travel machine that matches ISO_P specs but MUST remain eligible: false
    const createSmallMatch = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'ISO-SML-05',
        machineName: 'Compact BT40 High Power',
        machineSubtype: 'VMC',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 250,
        yTravelMm: 200,
        zTravelMm: 200,
        maxWorkpieceWeightKg: 1000,
        maxSpindleRpm: 16000,
        spindlePowerKw: 22,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
        controllerBrand: 'SIEMENS',
        hourlyRate: 1500,
      });
    expect(createSmallMatch.status).toBe(201);

    // M6: BREAKDOWN machine matching material preferences -> remains eligible: false
    const createBrk = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'ISO-BRK-06',
        machineName: 'Broken High Spec VMC',
        machineSubtype: 'VMC',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1000,
        yTravelMm: 500,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 1000,
        maxSpindleRpm: 15000,
        spindlePowerKw: 20,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
        controllerBrand: 'HAAS',
        hourlyRate: 1600,
      });
    expect(createBrk.status).toBe(201);
    const brkStatusRes = await request(app)
      .patch(`/api/v1/machines/${createBrk.body.data.id as string}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ operationalStatus: 'BREAKDOWN', reason: 'Spindle repair' });
    expect(brkStatusRes.status).toBe(200);

    // M7: Archived machine (must never appear)
    const createArc = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'ISO-ARC-07',
        machineName: 'Archived High Spec',
        machineSubtype: 'VMC',
        shopFloorBay: 'Bay A',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1000,
        yTravelMm: 500,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 1000,
        maxSpindleRpm: 20000,
        spindlePowerKw: 25,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
        controllerBrand: 'HAAS',
        hourlyRate: 1700,
      });
    expect(createArc.status).toBe(201);
    await request(app)
      .delete(`/api/v1/machines/${createArc.body.data.id as string}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);

    // Company B machine (tenant boundary check)
    await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({
        machineCode: 'ISO-COMPB-99',
        machineName: 'Tenant B Haas',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 1000,
        yTravelMm: 500,
        zTravelMm: 500,
        maxWorkpieceWeightKg: 1000,
        maxSpindleRpm: 20000,
        spindlePowerKw: 25,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['THROUGH_SPINDLE_TSC', 'FLOOD', 'AIR_BLAST'],
        controllerBrand: 'HAAS',
        hourlyRate: 1800,
      });

    // Saved Filter Set (Bay A only)
    const fsRes = await request(app)
      .post('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        name: 'Bay A Machines',
        filterConfig: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'shopFloorBay', operator: 'CONTAINS', value: 'Bay A' },
          ],
        },
      });
    expect(fsRes.status).toBe(201);
    const filterSetId = fsRes.body.data.id as string;

    // Customer, Released Work Order (500 x 350 x 200 mm workpiece), Production Plan & Revision 1
    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ customerName: 'ISO Customer' });
    expect(custRes.status).toBe(201);

    const woRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminA}`)
      .send({
        customerId: custRes.body.data.id,
        orderDate: '2026-06-01',
        dueDate: '2026-06-30',
        parts: [
          {
            partNumber: 'PART-ISO-01',
            material: 'EN24',
            requiredQuantity: '10',
            unitOfMeasure: 'NOS',
            priority: 'STRICT',
            dueDate: '2026-06-28',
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
        stockLengthMm: '500',
        stockWidthMm: '350',
        stockHeightMm: '200',
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.data.id as string;
    const revId = planRes.body.data.currentRevisionId as string;
    const eligUrl = `/api/v1/production-plans/${planId}/revisions/${revId}/eligible-machines`;

    // 1. Controlled enum validation rejects unsupported material code
    const badRes = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ materialGroup: 'ISO_Z' });
    expect(badRes.status).toBe(422);

    // 2. FILTER mode for ISO_P: excludes PARTIAL_MATCH (HSK, HVY), INSUFFICIENT_SPECS (UNK), keeps MATCH (FULL, SML)
    // and enforces hard workpiece travel check so ISO-SML-05 remains eligible: false!
    const isoPFilter = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        materialGroup: 'ISO_P',
        materialMatchMode: 'FILTER',
        operationalStatuses: ['ACTIVE', 'MAINTENANCE', 'BREAKDOWN'],
      });
    expect(isoPFilter.status).toBe(200);
    expect(isoPFilter.body.data.workpieceEnvelopeMm.materialGroup).toBe('ISO_P');
    expect(isoPFilter.body.data.workpieceEnvelopeMm.materialMatchMode).toBe('FILTER');
    expect(isoPFilter.body.data.materialCounts).toEqual({
      matchCount: 3,
      partialMatchCount: 0,
      mismatchCount: 0,
      insufficientSpecsCount: 0,
    });
    const isoPItems = isoPFilter.body.data.items as Array<{
      machineCode: string;
      eligible: boolean;
      materialMatchStatus: string;
      failedReasons: string[];
      score?: unknown;
    }>;
    expect(isoPItems.map((m) => m.machineCode).sort()).toEqual([
      'ISO-BRK-06',
      'ISO-FULL-01',
      'ISO-SML-05',
    ]);
    expect(isoPItems.every((m) => m.materialMatchStatus === 'MATCH')).toBe(true);
    expect(isoPItems.every((m) => m.score === undefined)).toBe(true);
    const smlInFilter = isoPItems.find((m) => m.machineCode === 'ISO-SML-05')!;
    expect(smlInFilter.eligible).toBe(false);
    expect(smlInFilter.failedReasons[0]).toContain('travel');
    const brkInFilter = isoPItems.find((m) => m.machineCode === 'ISO-BRK-06')!;
    expect(brkInFilter.eligible).toBe(false);
    expect(brkInFilter.failedReasons[0]).toContain('BREAKDOWN');

    // 3. ANNOTATE mode for ISO_N with pagination limit=1 computes full-dataset counts BEFORE slicing
    const isoNAnnotatePage1 = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        page: 1,
        limit: 1,
        materialGroup: 'ISO_N',
        materialMatchMode: 'ANNOTATE',
      });
    expect(isoNAnnotatePage1.status).toBe(200);
    expect(isoNAnnotatePage1.body.data.items).toHaveLength(1);
    expect(isoNAnnotatePage1.body.data.pagination.totalItems).toBe(6);
    expect(isoNAnnotatePage1.body.data.pagination.totalPages).toBe(6);
    expect(isoNAnnotatePage1.body.data.materialCounts).toEqual({
      matchCount: 4, // FULL, HSK, SML, BRK (>=12000 RPM)
      partialMatchCount: 0,
      mismatchCount: 1, // HVY (6000 RPM)
      insufficientSpecsCount: 1, // UNK (null RPM)
    });

    // Fetch all in ANNOTATE mode to assert exact statuses & reasons without altering eligible=true
    const isoNAll = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        materialGroup: 'ISO_N',
        materialMatchMode: 'ANNOTATE',
      });
    expect(isoNAll.status).toBe(200);
    const nItems = isoNAll.body.data.items as Array<{
      machineCode: string;
      eligible: boolean;
      materialMatchStatus: string;
      materialMatchedReasons: string[];
      materialMismatchedReasons: string[];
      materialMissingSpecs: string[];
    }>;
    const hvyN = nItems.find((m) => m.machineCode === 'ISO-HVY-03')!;
    expect(hvyN.eligible).toBe(true);
    expect(hvyN.materialMatchStatus).toBe('MISMATCH');
    expect(hvyN.materialMismatchedReasons[0]).toContain('12,000 RPM');

    const unkN = nItems.find((m) => m.machineCode === 'ISO-UNK-04')!;
    expect(unkN.eligible).toBe(true);
    expect(unkN.materialMatchStatus).toBe('INSUFFICIENT_SPECS');
    expect(unkN.materialMissingSpecs[0]).toContain('unavailable');

    // Archived and Comp B never appear
    expect(nItems.some((m) => m.machineCode === 'ISO-ARC-07')).toBe(false);
    expect(nItems.some((m) => m.machineCode === 'ISO-COMPB-99')).toBe(false);

    // 4. Saved Filter Set (Bay A) + ISO_M + ANNOTATE keeps Bay B out, annotates Bay A accurately
    const isoMWithFilterSet = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        filterSetId,
        materialGroup: 'ISO_M',
        materialMatchMode: 'ANNOTATE',
      });
    expect(isoMWithFilterSet.status).toBe(200);
    expect(isoMWithFilterSet.body.data.appliedFilterSetId).toBe(filterSetId);
    const mCodes = (isoMWithFilterSet.body.data.items as Array<{ machineCode: string }>).map(
      (m) => m.machineCode,
    );
    expect(mCodes).not.toContain('ISO-HVY-03');
    expect(mCodes).toContain('ISO-HSK-02');

    // 5. Verify ISO_K and ISO_S and ISO_H return expected matches in FILTER mode
    for (const group of ['ISO_K', 'ISO_S', 'ISO_H'] as const) {
      const res = await request(app)
        .post(eligUrl)
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ materialGroup: group, materialMatchMode: 'FILTER' });
      expect(res.status).toBe(200);
      const codes = (res.body.data.items as Array<{ machineCode: string }>).map(
        (m) => m.machineCode,
      );
      expect(codes).toContain('ISO-FULL-01');
      expect(codes).not.toContain('ISO-UNK-04');
    }

    // 6. RBAC & Tenant Boundaries
    const sfRes = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${shopFloorA}`)
      .send({ materialGroup: 'ISO_P' });
    expect(sfRes.status).toBe(403);

    const crossTenant = await request(app)
      .post(eligUrl)
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({ materialGroup: 'ISO_P' });
    expect(crossTenant.status).toBe(404);
  });
});
