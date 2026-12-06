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

let machineCodeSeq = 0;

function makeMachinePayload(overrides: Partial<Record<string, unknown>> = {}) {
  machineCodeSeq += 1;
  return {
    machineCode: `CNC-${String(machineCodeSeq).padStart(3, '0')}`,
    machineName: 'VMC-01 (Haas VF-2SS)',
    machineSubtype: 'VMC',
    manufacturer: 'Haas',
    model: 'VF-2SS',
    shopFloorBay: 'Floor 1 - Bay A',
    operationalStatus: 'ACTIVE',
    axesConfiguration: 'THREE_AXIS',
    xTravelMm: 762,
    yTravelMm: 406,
    zTravelMm: 508,
    maxWorkpieceWeightKg: 1361,
    maxSpindleRpm: 12000,
    spindlePowerKw: 22.4,
    spindleTaper: 'BT40',
    atcCapacity: 30,
    coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
    controllerBrand: 'HAAS',
    controllerModel: 'NGC',
    hourlyRate: 1350,
    ...overrides,
  };
}

describe('Stage 2B CNC Machine Master — Live PostgreSQL & Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `mch-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `mch-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerMachinePass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Machine Test Shop ${label} ${suffix}`,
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
    const password = 'EmployeeMachinePass1!';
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
    const email = `mch-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminMachinePass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Machine Admin',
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
      Array<{
        machines_tbl: string | null;
        attr_defs_tbl: string | null;
        history_tbl: string | null;
        maint_tbl: string | null;
      }>
    >`
      SELECT
        to_regclass('public.machines')::text                      AS machines_tbl,
        to_regclass('public.machine_attribute_definitions')::text AS attr_defs_tbl,
        to_regclass('public.machine_status_history')::text        AS history_tbl,
        to_regclass('public.machine_maintenance_records')::text   AS maint_tbl
    `;
    if (
      !check[0]?.machines_tbl ||
      !check[0]?.attr_defs_tbl ||
      !check[0]?.history_tbl ||
      !check[0]?.maint_tbl
    ) {
      throw new Error(
        'Machine tables missing. Run prisma migrate deploy before tests.',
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
          await migratorPool.query(
            'DELETE FROM public.machine_maintenance_records WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.machine_status_history WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.machines WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query(
            'DELETE FROM public.machine_attribute_definitions WHERE company_id = $1::uuid',
            [cid],
          );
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

  it('verifies FORCE RLS, database privileges, and tenant isolation on all machine tables', async () => {
    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('machines', 'machine_status_history', 'machine_maintenance_records')
      ORDER BY relname ASC
    `;

    expect(rlsMeta).toEqual([
      { relname: 'machine_maintenance_records', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'machine_status_history', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'machines', relrowsecurity: true, relforcerowsecurity: true },
    ]);

    const companyA = await onboardCompany('rls-a');
    const companyB = await onboardCompany('rls-b');

    const createRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${companyA.ownerToken}`)
      .send(
        makeMachinePayload({
          machineCode: 'VMC-RLS-01',
          machineName: 'Tenant A Haas VF2',
          serialNumber: 'RLS-SN-001',
        }),
      );
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.machineCode).toBe('VMC-RLS-01');
    const machineAId = createRes.body.data.id as string;

    // Cross-tenant query inside Company B RLS context returns zero rows
    const rowsVisibleToB = await executeTenantTransaction(companyB.companyId, (tx) =>
      tx.machine.findMany({ where: { id: machineAId } }),
    );
    expect(rowsVisibleToB).toHaveLength(0);

    // Company B cannot link a maintenance record to Company A's machine (RLS + composite FK)
    await expect(
      executeTenantTransaction(companyB.companyId, (tx) =>
        tx.machineMaintenance.create({
          data: {
            companyId: companyB.companyId,
            machineId: machineAId,
            maintenanceType: 'REPAIR',
            title: 'Cross-tenant hijack attempt',
          },
        }),
      ),
    ).rejects.toThrow();

    // Runtime role sw_erp_app cannot UPDATE status history or DELETE machines physically
    await expect(
      executeTenantTransaction(companyA.companyId, (tx) =>
        tx.$executeRawUnsafe(
          `UPDATE public.machine_status_history SET reason = 'Tampered' WHERE machine_id = '${machineAId}'::uuid`,
        ),
      ),
    ).rejects.toThrow();

    await expect(
      executeTenantTransaction(companyA.companyId, (tx) =>
        tx.$executeRawUnsafe(`DELETE FROM public.machines WHERE id = '${machineAId}'::uuid`),
      ),
    ).rejects.toThrow();
  });

  it('supports manual machine codes, case-insensitive uniqueness, concurrency, relationship preservation, filters, RBAC, and maintenance logs', async () => {
    const compA = await onboardCompany('ops-a');
    const compB = await onboardCompany('ops-b');
    const adminToken = await createAdminWithToken(compA.ownerToken);

    const plannerToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'planner_mch',
      fullName: 'Planner User',
    });

    const shopFloorToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'shopfloor_mch',
      fullName: 'Shop Floor User',
    });

    const qcToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.QC,
      username: 'qc_mch',
      fullName: 'QC User',
    });

    // Unauthenticated & forbidden role checks
    const unauthRes = await request(app).get('/api/v1/machines');
    expect(unauthRes.status).toBe(401);

    const shopCreateRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${shopFloorToken}`)
      .send(makeMachinePayload({ machineName: 'Unauthorized' }));
    expect(shopCreateRes.status).toBe(403);

    const plannerCreateRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${plannerToken}`)
      .send(makeMachinePayload({ machineName: 'Unauthorized' }));
    expect(plannerCreateRes.status).toBe(403);

    const qcListRes = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${qcToken}`);
    expect(qcListRes.status).toBe(403);

    const shopListRes = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${shopFloorToken}`);
    expect(shopListRes.status).toBe(403);

    // Verify chk_machines_code_format is dropped and idx_machines_company_code_ci_unique exists in PostgreSQL
    const dbMeta = await systemPrisma.$queryRaw<
      Array<{ has_old_chk: boolean; has_ci_idx: boolean }>
    >`
      SELECT
        EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.machines'::regclass
            AND conname = 'chk_machines_code_format'
        ) AS has_old_chk,
        EXISTS (
          SELECT 1 FROM pg_indexes
          WHERE schemaname = 'public'
            AND tablename = 'machines'
            AND indexname = 'idx_machines_company_code_ci_unique'
        ) AS has_ci_idx
    `;
    expect(dbMeta[0]).toEqual({ has_old_chk: false, has_ci_idx: true });

    // Reject mass assignment, empty machineCode, missing required fields, and invalid enums
    const badCreateRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send(
        makeMachinePayload({
          companyId: compB.companyId,
        }),
      );
    expect(badCreateRes.status).toBe(422);

    const emptyCodeRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send(makeMachinePayload({ machineCode: '   ' }));
    expect(emptyCodeRes.status).toBe(422);

    const missingCoolantRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send(makeMachinePayload({ coolantTypes: [] }));
    expect(missingCoolantRes.status).toBe(422);

    // Owner creates primary Haas VF-2SS machine with user-entered code "VMC-01"
    const vmcRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send(
        makeMachinePayload({
          machineCode: 'VMC-01',
          serialNumber: 'SN-VF2SS-1001',
          tableLengthMm: 914,
          tableWidthMm: 457,
          purchaseDate: '2024-12-20',
          installDate: '2025-01-10',
          warrantyStart: '2025-01-15',
          warrantyEnd: '2027-01-14',
          purchaseCost: '4500000.00',
          currencyCode: 'INR',
          notes: 'Primary production machine',
        }),
      );
    expect(vmcRes.status).toBe(201);
    expect(vmcRes.body.data.machineCode).toBe('VMC-01');
    expect(vmcRes.body.data.operationalStatus).toBe('ACTIVE');
    expect(vmcRes.body.data.spindlePowerKw).toBe('22.4');
    expect(vmcRes.body.data.hourlyRate).toBe('1350.00');
    expect(vmcRes.body.data.coolantTypes).toEqual(['FLOOD', 'THROUGH_SPINDLE_TSC']);
    expect(vmcRes.body.data.purchaseCost).toBe('4500000.00');
    const vmcId = vmcRes.body.data.id as string;

    // Duplicate exact & case-insensitive machineCode rejected in Company A (409 Conflict)
    const dupCodeExact = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(makeMachinePayload({ machineCode: 'VMC-01', serialNumber: 'SN-UNIQUE-901' }));
    expect(dupCodeExact.status).toBe(409);

    const dupCodeCase = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(makeMachinePayload({ machineCode: '  vmc-01 ', serialNumber: 'SN-UNIQUE-902' }));
    expect(dupCodeCase.status).toBe(409);

    // Duplicate serial number rejected (case-insensitive) in Company A, allowed in Company B
    const dupSerialA = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        makeMachinePayload({
          machineCode: 'CNC-DUP-SN',
          machineName: 'Duplicate Serial VMC',
          serialNumber: 'sn-vf2ss-1001',
        }),
      );
    expect(dupSerialA.status).toBe(409);

    // Arbitrary custom codes (MAKINO-A51, etc.) + null serial numbers work
    const emptySerialA = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        makeMachinePayload({
          machineCode: 'MAKINO-A51',
          machineName: '5AX-01 (DMG MORI DMU 50)',
          machineSubtype: 'FIVE_AXIS_MACHINING_CENTER',
          manufacturer: 'DMG MORI',
          model: 'DMU 50 3rd Gen',
          shopFloorBay: 'Precision Cell',
          axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
          xTravelMm: 650,
          yTravelMm: 520,
          zTravelMm: 475,
          maxWorkpieceWeightKg: 300,
          maxSpindleRpm: 20000,
          spindlePowerKw: 35,
          spindleTaper: 'HSK_A63',
          atcCapacity: 60,
          coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
          controllerBrand: 'SIEMENS',
          controllerModel: '840D sl',
          hourlyRate: 3200,
          serialNumber: '',
        }),
      );
    expect(emptySerialA.status).toBe(201);
    expect(emptySerialA.body.data.machineCode).toBe('MAKINO-A51');
    expect(emptySerialA.body.data.serialNumber).toBeNull();

    // Same machineCode "VMC-01" is allowed in a different company (Company B)
    const sameCodeB = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send(
        makeMachinePayload({
          machineCode: 'VMC-01',
          machineName: 'Company B VMC',
          serialNumber: 'SN-VF2SS-1001',
        }),
      );
    expect(sameCodeB.status).toBe(201);
    expect(sameCodeB.body.data.machineCode).toBe('VMC-01');

    // Concurrent attempts to create the same machineCode (mixed case): strictly 1 wins (201) and 1 fails (409)
    const concurrentDupRes = await Promise.all([
      request(app)
        .post('/api/v1/machines')
        .set('Authorization', `Bearer ${compA.ownerToken}`)
        .send(makeMachinePayload({ machineCode: 'CONC-01', machineName: 'Concurrent Winner A' })),
      request(app)
        .post('/api/v1/machines')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(makeMachinePayload({ machineCode: 'conc-01', machineName: 'Concurrent Contender B' })),
    ]);
    const dupStatuses = concurrentDupRes.map((r) => r.status).sort((a, b) => a - b);
    expect(dupStatuses).toEqual([201, 409]);

    // Existing legacy-style MCH-00001 format still works side-by-side without migration conflict
    const legacyFormatRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        makeMachinePayload({
          machineCode: 'MCH-00001',
          machineName: 'GNT-01 (Jyoti VMC 2012)',
          machineSubtype: 'GANTRY_DOUBLE_COLUMN',
          manufacturer: 'Jyoti',
          axesConfiguration: 'THREE_PLUS_ONE',
          xTravelMm: 2000,
          yTravelMm: 1250,
          zTravelMm: 800,
          maxWorkpieceWeightKg: 4500,
          maxSpindleRpm: 8000,
          spindlePowerKw: 26,
          spindleTaper: 'BT50',
          atcCapacity: 40,
          controllerBrand: 'FANUC',
          hourlyRate: 2600,
        }),
      );
    expect(legacyFormatRes.status).toBe(201);
    expect(legacyFormatRes.body.data.machineCode).toBe('MCH-00001');

    // List filters work across new schema columns
    const filterRes = await request(app)
      .get('/api/v1/machines?machineSubtype=FIVE_AXIS_MACHINING_CENTER&axesConfiguration=FIVE_AXIS_SIMULTANEOUS&spindleTaper=HSK_A63&controllerBrand=SIEMENS')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(filterRes.status).toBe(200);
    expect(filterRes.body.data).toHaveLength(1);
    expect(filterRes.body.data[0].machineCode).toBe('MAKINO-A51');

    const detailNoMaint = await request(app)
      .get(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(detailNoMaint.status).toBe(200);
    expect(detailNoMaint.body.data.maintenanceSummary).toBeUndefined();

    // Cross-tenant get returns 404
    const foreignGet = await request(app)
      .get(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(foreignGet.status).toBe(404);

    // Partial update preserves machineCode when omitted, and allows updating machineCode safely
    const patchRes = await request(app)
      .patch(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shopFloorBay: 'Floor 1 - Bay C',
        atcCapacity: 32,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
        hourlyRate: 1450,
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.machineCode).toBe('VMC-01');
    expect(patchRes.body.data.shopFloorBay).toBe('Floor 1 - Bay C');
    expect(patchRes.body.data.atcCapacity).toBe(32);
    expect(patchRes.body.data.coolantTypes).toEqual(['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST']);
    expect(patchRes.body.data.hourlyRate).toBe('1450.00');

    // Updating machineCode to conflict with another machine (case-insensitive) is rejected with 409
    const conflictingCodeEdit = await request(app)
      .patch(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ machineCode: 'makino-a51' });
    expect(conflictingCodeEdit.status).toBe(409);

    // Updating machineCode to a new unique code succeeds while preserving the permanent machine ID
    const codeEditRes = await request(app)
      .patch(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ machineCode: 'HMC-01' });
    expect(codeEditRes.status).toBe(200);
    expect(codeEditRes.body.data.id).toBe(vmcId);
    expect(codeEditRes.body.data.machineCode).toBe('HMC-01');

    // Operational status transition workflow + required reason + audit history
    const noReasonStatus = await request(app)
      .patch(`/api/v1/machines/${vmcId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ operationalStatus: 'MAINTENANCE' });
    expect(noReasonStatus.status).toBe(422);

    const toMaintStatus = await request(app)
      .patch(`/api/v1/machines/${vmcId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        operationalStatus: 'MAINTENANCE',
        reason: 'Scheduled spindle calibration',
        notes: 'Shift A maintenance window',
      });
    expect(toMaintStatus.status).toBe(200);
    expect(toMaintStatus.body.data.operationalStatus).toBe('MAINTENANCE');

    const backActiveStatus = await request(app)
      .patch(`/api/v1/machines/${vmcId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ operationalStatus: 'ACTIVE', reason: 'Calibration completed' });
    expect(backActiveStatus.status).toBe(200);
    expect(backActiveStatus.body.data.operationalStatus).toBe('ACTIVE');

    const historyRes = await request(app)
      .get(`/api/v1/machines/${vmcId}/status-history?sortOrder=asc`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data).toHaveLength(3);
    expect(historyRes.body.data.map((h: { newStatus: string }) => h.newStatus)).toEqual([
      'ACTIVE',
      'MAINTENANCE',
      'ACTIVE',
    ]);

    // Maintenance log creation, summary, completion immutability
    const maintCreate = await request(app)
      .post(`/api/v1/machines/${vmcId}/maintenance`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        maintenanceType: 'PREVENTIVE',
        title: 'Quarterly coolant flush and axis check',
        reportedAt: '2026-12-01T08:30:00.000Z',
        startedAt: '2026-12-01T09:00:00.000Z',
        cost: '3500.00',
        currencyCode: 'INR',
        nextMaintenanceDate: '2027-03-01',
        status: 'OPEN',
      });
    expect(maintCreate.status).toBe(201);
    const maintId = maintCreate.body.data.id as string;

    const detailWithMaint = await request(app)
      .get(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(detailWithMaint.status).toBe(200);
    expect(detailWithMaint.body.data.maintenanceSummary.totalRecords).toBe(1);

    const completeMaint = await request(app)
      .patch(`/api/v1/machines/${vmcId}/maintenance/${maintId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'COMPLETED',
        completedAt: '2026-12-01T10:30:00.000Z',
        downtimeMinutes: 90,
        resolutionNotes: 'Flushed sump and verified backlash within tolerance.',
      });
    expect(completeMaint.status).toBe(200);

    const editCompleted = await request(app)
      .patch(`/api/v1/machines/${vmcId}/maintenance/${maintId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ notes: 'Retroactive edit' });
    expect(editCompleted.status).toBe(409);

    // Archive excludes from default list, preserves history/maintenance, supports restore
    const archiveRes = await request(app)
      .delete(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(archiveRes.status).toBe(200);

    const defaultListAfterArchive = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(defaultListAfterArchive.status).toBe(200);
    expect(
      defaultListAfterArchive.body.data.some((m: { id: string }) => m.id === vmcId),
    ).toBe(false);

    const restoreRes = await request(app)
      .patch(`/api/v1/machines/${vmcId}/restore`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ reason: 'Returned to active floor schedule' });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.data.operationalStatus).toBe('ACTIVE');
    expect(restoreRes.body.data.machineCode).toBe('HMC-01');

    // Verify existing statusHistory and maintenanceRecords relationships remain intact after machineCode update
    const renameAfterMaint = await request(app)
      .patch(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ machineCode: 'HMC-01-RENAMED' });
    expect(renameAfterMaint.status).toBe(200);
    expect(renameAfterMaint.body.data.id).toBe(vmcId);
    expect(renameAfterMaint.body.data.machineCode).toBe('HMC-01-RENAMED');

    const getAfterRename = await request(app)
      .get(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(getAfterRename.status).toBe(200);
    expect(getAfterRename.body.data.maintenanceSummary.totalRecords).toBe(1);

    const historyAfterRename = await request(app)
      .get(`/api/v1/machines/${vmcId}/status-history`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(historyAfterRename.status).toBe(200);
    expect(historyAfterRename.body.data).toHaveLength(3);
  }, 30_000);

  it('supports tenant-safe custom machine attributes, RLS isolation, validation, and historical value preservation', async () => {
    const compA = await onboardCompany('attr-a');
    const compB = await onboardCompany('attr-b');

    const rlsRows = await systemPrisma.$queryRaw<
      Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname = 'machine_attribute_definitions'
    `;
    expect(rlsRows[0]?.relrowsecurity).toBe(true);
    expect(rlsRows[0]?.relforcerowsecurity).toBe(true);

    // Reserved standardized machine field key rejected
    const reservedRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Duplicate Subtype',
        key: 'machine_subtype',
        dataType: 'TEXT',
      });
    expect(reservedRes.status).toBe(422);

    // Create custom definitions across types
    const rotaryRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Rotary Table Diameter',
        key: 'rotary_table_diameter',
        dataType: 'NUMBER',
        unit: 'mm',
        validationRules: { min: 100, max: 1200 },
        isFilterable: true,
      });
    expect(rotaryRes.status).toBe(201);
    const rotaryId = rotaryRes.body.data.id as string;

    const guidewayRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Guideway Type',
        key: 'guideway_type',
        dataType: 'SINGLE_SELECT',
        isRequired: true,
        options: [
          { value: 'LINEAR', label: 'Linear', isActive: true },
          { value: 'BOX', label: 'Box', isActive: true },
        ],
      });
    expect(guidewayRes.status).toBe(201);

    // Create machine missing required custom attribute -> 422
    const missingReqRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send(makeMachinePayload({ customAttributes: { rotary_table_diameter: 250 } }));
    expect(missingReqRes.status).toBe(422);

    // Unknown custom attribute key -> 422
    const unknownKeyRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send(
        makeMachinePayload({
          customAttributes: { guideway_type: 'BOX', made_up_key: 'bad' },
        }),
      );
    expect(unknownKeyRes.status).toBe(422);

    // Valid create with customAttributes
    const createdMachine = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send(
        makeMachinePayload({
          customAttributes: {
            rotary_table_diameter: 320,
            guideway_type: 'BOX',
          },
        }),
      );
    expect(createdMachine.status).toBe(201);
    const machineId = createdMachine.body.data.id as string;
    expect(createdMachine.body.data.customAttributes).toEqual({
      rotary_table_diameter: 320,
      guideway_type: 'BOX',
    });

    // Unrelated machine edit preserves customAttributes
    const unrelatedPatch = await request(app)
      .patch(`/api/v1/machines/${machineId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ shopFloorBay: 'Floor 2 - Bay C' });
    expect(unrelatedPatch.status).toBe(200);
    expect(unrelatedPatch.body.data.customAttributes).toEqual({
      rotary_table_diameter: 320,
      guideway_type: 'BOX',
    });

    // List attributes reflects usageCount = 1 and blocks key/dataType mutation
    const listAttrs = await request(app)
      .get('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(listAttrs.status).toBe(200);
    const rotaryItem = (
      listAttrs.body.data as Array<{ id: string; usageCount: number }>
    ).find((a) => a.id === rotaryId);
    expect(rotaryItem?.usageCount).toBe(1);

    const mutateUsedType = await request(app)
      .patch(`/api/v1/machine-attributes/${rotaryId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ dataType: 'TEXT' });
    expect(mutateUsedType.status).toBe(409);

    // Deactivating attribute preserves machine value on reload & unrelated updates
    const deactivateRes = await request(app)
      .patch(`/api/v1/machine-attributes/${rotaryId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ isActive: false });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.isActive).toBe(false);

    const fetchAfterDeactivate = await request(app)
      .get(`/api/v1/machines/${machineId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(fetchAfterDeactivate.status).toBe(200);
    expect(fetchAfterDeactivate.body.data.customAttributes.rotary_table_diameter).toBe(320);

    // Tenant B cannot see or mutate Tenant A definitions or use Tenant A keys
    const crossTenantGet = await request(app)
      .get(`/api/v1/machine-attributes/${rotaryId}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(crossTenantGet.status).toBe(404);

    const crossTenantList = await request(app)
      .get('/api/v1/machine-attributes?includeInactive=true')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(crossTenantList.status).toBe(200);
    expect(crossTenantList.body.data).toHaveLength(0);

    const crossTenantKeyUse = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send(
        makeMachinePayload({
          customAttributes: { guideway_type: 'BOX' },
        }),
      );
    expect(crossTenantKeyUse.status).toBe(422);
  }, 30_000);
});
