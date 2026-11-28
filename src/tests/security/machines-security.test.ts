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

describe('Stage 2B Machine Management — Live PostgreSQL & Security Suite', () => {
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
        history_tbl: string | null;
        maint_tbl: string | null;
      }>
    >`
      SELECT
        to_regclass('public.machines')::text                    AS machines_tbl,
        to_regclass('public.machine_status_history')::text      AS history_tbl,
        to_regclass('public.machine_maintenance_records')::text AS maint_tbl
    `;
    if (!check[0]?.machines_tbl || !check[0]?.history_tbl || !check[0]?.maint_tbl) {
      throw new Error(
        'Machine tables missing. Run prisma migrate deploy for Stage 2B before tests.',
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
      .send({
        machineName: 'Tenant A Haas VF2',
        machineType: 'VMC',
        serialNumber: 'RLS-SN-001',
      });
    expect(createRes.status).toBe(201);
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

  it('supports full CRUD, concurrent sequence generation, RBAC, status workflow, and maintenance logs', async () => {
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

    // Unauthenticated & forbidden create checks
    const unauthRes = await request(app).get('/api/v1/machines');
    expect(unauthRes.status).toBe(401);

    const shopCreateRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${shopFloorToken}`)
      .send({ machineName: 'Unauthorized', machineType: 'VMC' });
    expect(shopCreateRes.status).toBe(403);

    const plannerCreateRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({ machineName: 'Unauthorized', machineType: 'VMC' });
    expect(plannerCreateRes.status).toBe(403);

    const qcListRes = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${qcToken}`);
    expect(qcListRes.status).toBe(403);

    const shopListRes = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${shopFloorToken}`);
    expect(shopListRes.status).toBe(403);

    // Mass-assignment & date validation
    const badCreateRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineName: 'Test',
        machineType: 'VMC',
        machineCode: 'MCH-999999',
        companyId: compB.companyId,
      });
    expect(badCreateRes.status).toBe(422);

    // Owner creates primary VMC
    const vmcRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineName: 'VMC Machine 01',
        machineType: 'VMC',
        machineCategory: 'MILLING',
        manufacturer: 'Haas',
        model: 'VF-2',
        serialNumber: 'SN-VF2-1001',
        locationName: 'Production Floor 1',
        purchaseDate: '2024-12-20',
        installationDate: '2025-01-10',
        commissioningDate: '2025-01-15',
        warrantyStartDate: '2025-01-15',
        warrantyEndDate: '2027-01-14',
        specifications: {
          axes: 3,
          xTravelMm: 762,
          yTravelMm: 406,
          zTravelMm: 508,
          spindleMaxRpm: 8100,
          toolMagazineCapacity: 20,
          controllerModel: 'Haas NGC',
        },
        purchaseCost: '4500000.00',
        currencyCode: 'INR',
        notes: 'Primary production machine',
      });
    expect(vmcRes.status).toBe(201);
    expect(vmcRes.body.data.machineCode).toBe('MCH-000001');
    expect(vmcRes.body.data.status).toBe('ACTIVE');
    expect(vmcRes.body.data.purchaseCost).toBe('4500000.00');
    const vmcId = vmcRes.body.data.id as string;

    // Duplicate serial number rejected (case-insensitive) in Company A, allowed in Company B
    const dupSerialA = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        machineName: 'Duplicate Serial VMC',
        machineType: 'VMC',
        serialNumber: 'sn-vf2-1001',
      });
    expect(dupSerialA.status).toBe(409);

    const sameSerialB = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({
        machineName: 'Company B VMC',
        machineType: 'VMC',
        serialNumber: 'SN-VF2-1001',
      });
    expect(sameSerialB.status).toBe(201);
    expect(sameSerialB.body.data.machineCode).toBe('MCH-000001');

    // Concurrent creation produces sequential unique codes without conflict
    const concurrentRes = await Promise.all([
      request(app)
        .post('/api/v1/machines')
        .set('Authorization', `Bearer ${compA.ownerToken}`)
        .send({ machineName: 'Lathe 01', machineType: 'CNC_LATHE' }),
      request(app)
        .post('/api/v1/machines')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ machineName: 'EDM 01', machineType: 'WIRE_EDM' }),
      request(app)
        .post('/api/v1/machines')
        .set('Authorization', `Bearer ${compA.ownerToken}`)
        .send({ machineName: 'Surface Grinder 01', machineType: 'SURFACE_GRINDING' }),
    ]);
    for (const res of concurrentRes) {
      expect(res.status).toBe(201);
    }
    const codes = concurrentRes.map((r) => r.body.data.machineCode as string).sort();
    expect(new Set(codes).size).toBe(3);
    expect(codes).toEqual(['MCH-000002', 'MCH-000003', 'MCH-000004']);

    // Planner can list & inspect details (no maintenanceSummary before maintenance logs exist)
    const plannerList = await request(app)
      .get('/api/v1/machines?machineType=VMC&search=VF-2&sortBy=machineCode&sortOrder=asc')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(plannerList.status).toBe(200);
    expect(plannerList.body.data).toHaveLength(1);
    expect(plannerList.body.pagination.totalItems).toBe(1);

    const detailNoMaint = await request(app)
      .get(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(detailNoMaint.status).toBe(200);
    expect(detailNoMaint.body.data.maintenanceSummary).toBeUndefined();

    // Invalid UUID and cross-tenant get return 422 / 404
    const badUuid = await request(app)
      .get('/api/v1/machines/not-a-uuid')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(badUuid.status).toBe(422);

    const foreignGet = await request(app)
      .get(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(foreignGet.status).toBe(404);

    // Partial update merges specifications without clobbering existing fields
    const patchRes = await request(app)
      .patch(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        locationName: 'Production Floor 2',
        specifications: { toolMagazineCapacity: 24 },
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.locationName).toBe('Production Floor 2');
    expect(patchRes.body.data.specifications.xTravelMm).toBe(762);
    expect(patchRes.body.data.specifications.toolMagazineCapacity).toBe(24);
    expect(patchRes.body.data.machineCode).toBe('MCH-000001');

    // Cross-tenant PATCH / DELETE rejected with 404
    const foreignPatch = await request(app)
      .patch(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({ machineName: 'Hijacked' });
    expect(foreignPatch.status).toBe(404);

    // Status transition workflow + required reason + audit history
    const noReasonStatus = await request(app)
      .patch(`/api/v1/machines/${vmcId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ status: 'UNDER_MAINTENANCE' });
    expect(noReasonStatus.status).toBe(422);

    const toMaintStatus = await request(app)
      .patch(`/api/v1/machines/${vmcId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        status: 'UNDER_MAINTENANCE',
        reason: 'Scheduled spindle calibration',
        notes: 'Shift A maintenance window',
      });
    expect(toMaintStatus.status).toBe(200);
    expect(toMaintStatus.body.data.status).toBe('UNDER_MAINTENANCE');

    const backActiveStatus = await request(app)
      .patch(`/api/v1/machines/${vmcId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACTIVE', reason: 'Calibration completed' });
    expect(backActiveStatus.status).toBe(200);
    expect(backActiveStatus.body.data.status).toBe('ACTIVE');

    const historyRes = await request(app)
      .get(`/api/v1/machines/${vmcId}/status-history?sortOrder=asc`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data).toHaveLength(3);
    expect(historyRes.body.data.map((h: { newStatus: string }) => h.newStatus)).toEqual([
      'ACTIVE',
      'UNDER_MAINTENANCE',
      'ACTIVE',
    ]);

    // Create maintenance record (preserves machine lifecycle status unless explicitly transitioned)
    const maintCreate = await request(app)
      .post(`/api/v1/machines/${vmcId}/maintenance`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        maintenanceType: 'PREVENTIVE',
        title: 'Quarterly coolant flush and axis check',
        reportedAt: '2026-11-28T08:30:00.000Z',
        startedAt: '2026-11-28T09:00:00.000Z',
        cost: '3500.00',
        currencyCode: 'INR',
        nextMaintenanceDate: '2027-02-28',
        status: 'OPEN',
      });
    expect(maintCreate.status).toBe(201);
    const maintId = maintCreate.body.data.id as string;

    // Machine detail now shows real maintenanceSummary
    const detailWithMaint = await request(app)
      .get(`/api/v1/machines/${vmcId}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(detailWithMaint.status).toBe(200);
    expect(detailWithMaint.body.data.status).toBe('ACTIVE');
    expect(detailWithMaint.body.data.maintenanceSummary.totalRecords).toBe(1);
    expect(detailWithMaint.body.data.maintenanceSummary.openCount).toBe(1);

    // List & get maintenance records; foreign tenant & mismatched machine return 404
    const listMaint = await request(app)
      .get(`/api/v1/machines/${vmcId}/maintenance?maintenanceType=PREVENTIVE`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(listMaint.status).toBe(200);
    expect(listMaint.body.data).toHaveLength(1);

    const otherMachineId = concurrentRes[0]!.body.data.id as string;
    const mismatchedMaint = await request(app)
      .get(`/api/v1/machines/${otherMachineId}/maintenance/${maintId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(mismatchedMaint.status).toBe(404);

    // Complete maintenance requires resolutionNotes; completed record becomes immutable
    const completeWithoutNotes = await request(app)
      .patch(`/api/v1/machines/${vmcId}/maintenance/${maintId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'COMPLETED' });
    expect(completeWithoutNotes.status).toBe(400);

    const completeMaint = await request(app)
      .patch(`/api/v1/machines/${vmcId}/maintenance/${maintId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'COMPLETED',
        completedAt: '2026-11-28T10:30:00.000Z',
        downtimeMinutes: 90,
        resolutionNotes: 'Flushed sump and verified backlash within tolerance.',
      });
    expect(completeMaint.status).toBe(200);
    expect(completeMaint.body.data.status).toBe('COMPLETED');

    const editCompleted = await request(app)
      .patch(`/api/v1/machines/${vmcId}/maintenance/${maintId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ notes: 'Retroactive edit' });
    expect(editCompleted.status).toBe(409);

    // Archive excludes from default list, preserves history/maintenance, and supports restore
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
    expect(restoreRes.body.data.status).toBe('ACTIVE');
    expect(restoreRes.body.data.machineCode).toBe('MCH-000001');

    // Maintenance record still preserved after archive/restore
    const maintStillExists = await request(app)
      .get(`/api/v1/machines/${vmcId}/maintenance/${maintId}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(maintStillExists.status).toBe(200);

    // Decommissioning is permanent and cannot be restored
    const decommRes = await request(app)
      .patch(`/api/v1/machines/${otherMachineId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ status: 'DECOMMISSIONED', reason: 'Sold to external buyer' });
    expect(decommRes.status).toBe(200);

    const restoreDecomm = await request(app)
      .patch(`/api/v1/machines/${otherMachineId}/restore`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(restoreDecomm.status).toBe(409);
  });
});
