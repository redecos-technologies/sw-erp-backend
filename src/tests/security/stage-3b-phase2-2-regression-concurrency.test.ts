import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import { disconnectDatabase } from '../../infrastructure/prisma/prisma-client.js';
import { executeTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

describe('Stage 3B Phase 2.2 — Bug Fixes, Concurrency Serialization, Immutability & Regression Tests', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `p22-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `p22-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerPhase22Pass!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Phase22 Precision ${label} ${suffix}`,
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
    const email = `p22-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminPhase22Pass!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Phase22 Admin',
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
    const password = 'EmpPhase22Pass!';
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

  it('1. enforces MAINTENANCE ack + notes rules, status-change detection, incomplete specs & zero-tool warnings, and archived/BREAKDOWN blocks', async () => {
    const comp = await onboardCompany('maint');
    const adminToken = await createAdminWithToken(comp.ownerToken);
    const plannerToken = await createEmployeeWithToken({
      companySlug: comp.companySlug,
      ownerToken: comp.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'p22_planner_1',
      fullName: 'Planner One',
    });

    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerName: 'Maint Test Customer' });
    expect(custRes.status).toBe(201);

    // Seed ACTIVE, MAINTENANCE, BREAKDOWN, ARCHIVED, and INCOMPLETE-SPEC machines
    const activeRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({
        machineCode: 'M22-ACT',
        machineName: 'Active VMC',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(activeRes.status).toBe(201);
    const activeId = activeRes.body.data.id as string;

    const maintRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({
        machineCode: 'M22-MNT',
        machineName: 'Maint VMC',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(maintRes.status).toBe(201);
    const maintId = maintRes.body.data.id as string;
    await request(app)
      .patch(`/api/v1/machines/${maintId}/status`)
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({ operationalStatus: 'MAINTENANCE', reason: 'PM calibration' });

    const breakRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({
        machineCode: 'M22-BRK',
        machineName: 'Breakdown VMC',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(breakRes.status).toBe(201);
    const breakId = breakRes.body.data.id as string;
    await request(app)
      .patch(`/api/v1/machines/${breakId}/status`)
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({ operationalStatus: 'BREAKDOWN', reason: 'Spindle drive fault' });

    const arcRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({
        machineCode: 'M22-ARC',
        machineName: 'To Be Archived',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(arcRes.status).toBe(201);
    const archivedId = arcRes.body.data.id as string;
    const archiveAction = await request(app)
      .delete(`/api/v1/machines/${archivedId}`)
      .set('Authorization', `Bearer ${comp.ownerToken}`);
    expect(archiveAction.status).toBe(200);

    // Incomplete-spec ACTIVE machine (legacy/imported row with null travel, weight, ATC, axes)
    await executeTenantTransaction(comp.companyId, async (tx) => {
      await tx.machine.create({
        data: {
          companyId: comp.companyId,
          machineCode: 'M22-INC',
          machineName: 'Incomplete Spec VMC',
          operationalStatus: 'ACTIVE',
          specIncomplete: true,
        },
      });
    });

    // Seed Released Work Order
    const today = new Date().toISOString().slice(0, 10);
    const woRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        customerId: custRes.body.data.id,
        orderDate: today,
        dueDate: '2026-12-30',
        parts: [
          {
            partNumber: 'PART-M22',
            material: 'Al6061',
            requiredQuantity: '10',
            unitOfMeasure: 'NOS',
            priority: 'STRICT',
            dueDate: '2026-12-25',
          },
        ],
      });
    expect(woRes.status).toBe(201);
    const partId = woRes.body.data.parts[0].id as string;
    await request(app)
      .post(`/api/v1/work-orders/${woRes.body.data.id as string}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    const planRes = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({
        workOrderPartId: partId,
        stockForm: 'BLOCK',
        stockLengthMm: '200',
        stockWidthMm: '150',
        stockHeightMm: '80',
        stockWeightKg: '12',
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.data.id as string;
    const rev1Id = planRes.body.data.currentRevisionId as string;

    // Incomplete machine specs safely produce warnings in eligible-machines
    const eligRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/eligible-machines`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({ minToolsRequired: 10 });
    expect(eligRes.status).toBe(200);
    const incEval = (
      eligRes.body.data.items as Array<{
        machineCode: string;
        eligible: boolean;
        warnings: string[];
      }>
    ).find((m) => m.machineCode === 'M22-INC');
    expect(incEval).toBeTruthy();
    expect(incEval?.eligible).toBe(true);
    expect(incEval?.warnings.some((w) => w.includes('ATC'))).toBe(true);
    expect(incEval?.warnings.some((w) => w.includes('X/Y travel'))).toBe(true);
    expect(incEval?.warnings.some((w) => w.includes('Z travel'))).toBe(true);
    expect(incEval?.warnings.some((w) => w.includes('weight limit'))).toBe(true);

    // BREAKDOWN & archived blocked even with ack + notes
    const brkWithAck = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({
        operationName: 'Breakdown Attempt',
        operationCategory: 'NON_CNC_MANUAL',
        assignedMachineId: breakId,
        maintenanceWarningAcknowledged: true,
        maintenanceAckNotes: 'Trying override',
        estimatedCycleMinutesPerPiece: '5',
      });
    expect(brkWithAck.status).toBe(409);

    const arcWithAck = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({
        operationName: 'Archived Attempt',
        operationCategory: 'NON_CNC_MANUAL',
        assignedMachineId: archivedId,
        maintenanceWarningAcknowledged: true,
        maintenanceAckNotes: 'Trying override',
        estimatedCycleMinutesPerPiece: '5',
      });
    expect(arcWithAck.status).toBe(409);

    // MAINTENANCE tests: missing ack, missing notes, empty notes, whitespace-only notes, valid ack+notes
    const noAck = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({
        operationName: 'Maint Op',
        operationCategory: 'NON_CNC_MANUAL',
        assignedMachineId: maintId,
        maintenanceWarningAcknowledged: false,
        maintenanceAckNotes: 'Valid note text',
        estimatedCycleMinutesPerPiece: '5',
      });
    expect(noAck.status).toBe(409);

    for (const badNotes of [undefined, null, '', '   \t  ']) {
      const badNotesRes = await request(app)
        .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
        .set('Authorization', `Bearer ${plannerToken}`)
        .send({
          operationName: 'Maint Op',
          operationCategory: 'NON_CNC_MANUAL',
          assignedMachineId: maintId,
          maintenanceWarningAcknowledged: true,
          ...(badNotes !== undefined ? { maintenanceAckNotes: badNotes } : {}),
          estimatedCycleMinutesPerPiece: '5',
        });
      expect(badNotesRes.status).toBe(422);
    }

    const validMaintOp = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({
        operationName: 'Maint Op Valid',
        operationCategory: 'NON_CNC_MANUAL',
        assignedMachineId: maintId,
        maintenanceWarningAcknowledged: true,
        maintenanceAckNotes: '  Safe for manual deburring bench hold  ',
        estimatedCycleMinutesPerPiece: '5',
      });
    expect(validMaintOp.status).toBe(201);
    const maintOpId = validMaintOp.body.data.id as string;
    expect(validMaintOp.body.data.maintenanceAckNotes).toBe('Safe for manual deburring bench hold');

    // Update operation trying to clear maintenanceAckNotes fails (422)
    const clearNotesRes = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${maintOpId}`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({ maintenanceAckNotes: '   ' });
    expect(clearNotesRes.status).toBe(422);

    // Add second op on ACTIVE machine, then transition M22-ACT -> MAINTENANCE -> BREAKDOWN to test release validation
    const opActiveRes = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({
        operationName: 'CNC Finish Milling',
        operationCategory: 'CNC_MACHINING',
        assignedMachineId: activeId,
        cncProgramNumber: 'O8010',
        estimatedCycleMinutesPerPiece: '10',
      });
    expect(opActiveRes.status).toBe(201);
    const opActiveId = opActiveRes.body.data.id as string;

    // Add tool requirement with 0 matching physical tools -> validate produces NO_AVAILABLE_MATCHING_TOOL warning
    const zeroToolReq = await request(app)
      .post(
        `/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${opActiveId}/tool-requirements`,
      )
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({ toolSubType: 'BALL_NOSE', d1Mm: '6', flutes: 2, isRequired: true });
    expect(zeroToolReq.status).toBe(201);
    expect(zeroToolReq.body.data.availableMatchingToolsCount).toBe(0);

    // Transition M22-ACT to MAINTENANCE after draft op creation
    await request(app)
      .patch(`/api/v1/machines/${activeId}/status`)
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({ operationalStatus: 'MAINTENANCE', reason: 'Coolant pump check' });

    const valAfterMaint = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/validate`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(valAfterMaint.status).toBe(200);
    expect(valAfterMaint.body.data.valid).toBe(false);
    expect(
      valAfterMaint.body.data.errors.some(
        (e: { code: string }) => e.code === 'MACHINE_MAINTENANCE_UNACKNOWLEDGED',
      ),
    ).toBe(true);
    expect(
      valAfterMaint.body.data.warnings.some(
        (w: { code: string }) => w.code === 'NO_AVAILABLE_MATCHING_TOOL',
      ),
    ).toBe(true);

    const relBlockedMaint = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/release`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({});
    expect(relBlockedMaint.status).toBe(409);

    // Acknowledge with notes -> validate becomes valid (with warnings)
    const ackWithNotes = await request(app)
      .patch(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/operations/${opActiveId}`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({
        maintenanceWarningAcknowledged: true,
        maintenanceAckNotes: 'Pump verified for flood-free dry run',
      });
    expect(ackWithNotes.status).toBe(200);

    const valValid = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/validate`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(valValid.status).toBe(200);
    expect(valValid.body.data.valid).toBe(true);
    expect(
      valValid.body.data.warnings.some(
        (w: { code: string }) => w.code === 'NO_AVAILABLE_MATCHING_TOOL',
      ),
    ).toBe(true);

    // Now transition M22-ACT to BREAKDOWN before release -> validate & release MUST block regardless of ack+notes
    await request(app)
      .patch(`/api/v1/machines/${activeId}/status`)
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({ operationalStatus: 'BREAKDOWN', reason: 'Spindle encoder failed' });

    const valAfterBreak = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/validate`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(valAfterBreak.status).toBe(200);
    expect(valAfterBreak.body.data.valid).toBe(false);
    expect(
      valAfterBreak.body.data.errors.some((e: { code: string }) => e.code === 'MACHINE_IN_BREAKDOWN'),
    ).toBe(true);

    const relBlockedBreak = await request(app)
      .post(`/api/v1/production-plans/${planId}/revisions/${rev1Id}/release`)
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({});
    expect(relBlockedBreak.status).toBe(409);
  }, 60000);

  it('2. verifies quantity limits across revisions, full immutability on RELEASED & SUPERSEDED revisions, and cancellation preserving released history & blocking active batches', async () => {
    const compA = await onboardCompany('hist');
    const compB = await onboardCompany('iso');
    const adminA = await createAdminWithToken(compA.ownerToken);
    const adminB = await createAdminWithToken(compB.ownerToken);
    const plannerA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'p22_pl_a',
      fullName: 'Planner A',
    });
    const shopA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'p22_sh_a',
      fullName: 'Shop A',
    });
    const plannerB = await createEmployeeWithToken({
      companySlug: compB.companySlug,
      ownerToken: compB.ownerToken,
      adminToken: adminB,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'p22_pl_b',
      fullName: 'Planner B',
    });

    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ customerName: 'History Customer Corp' });
    expect(custRes.status).toBe(201);

    const mRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'H22-M1',
        machineName: 'VMC Hist',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(mRes.status).toBe(201);
    const machineId = mRes.body.data.id as string;

    const today = new Date().toISOString().slice(0, 10);
    // WO-A: required=100, rev1 planned=120, committed=80 -> 90; Rev 2 must fail < committed (e.g., 75 < 80 or 100 when committed=110)
    const woARes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminA}`)
      .send({
        customerId: custRes.body.data.id,
        orderDate: today,
        dueDate: '2026-12-30',
        parts: [
          {
            partNumber: 'HIST-100',
            material: 'SS304',
            requiredQuantity: '100',
            unitOfMeasure: 'NOS',
            priority: 'URGENT',
            dueDate: '2026-12-25',
          },
          {
            partNumber: 'HIST-WO-CANCEL',
            material: 'SS304',
            requiredQuantity: '50',
            unitOfMeasure: 'NOS',
            priority: 'STRICT',
            dueDate: '2026-12-25',
          },
        ],
      });
    expect(woARes.status).toBe(201);
    const woAId = woARes.body.data.id as string;
    const part1Id = woARes.body.data.parts[0].id as string;
    const part2Id = woARes.body.data.parts[1].id as string;
    await request(app)
      .post(`/api/v1/work-orders/${woAId}/release`)
      .set('Authorization', `Bearer ${adminA}`)
      .send({});

    // Create Plan 1 (required=100, planned=120)
    const p1Res = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        workOrderPartId: part1Id,
        plannedQuantity: '120',
        quantityIncreaseReason: '20 pcs setup/scrap buffer',
      });
    expect(p1Res.status).toBe(201);
    const p1Id = p1Res.body.data.id as string;
    const r1Id = p1Res.body.data.currentRevisionId as string;

    const r1OpRes = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        operationNumber: 'OP-010',
        operationName: 'Primary Milling',
        operationCategory: 'CNC_MACHINING',
        assignedMachineId: machineId,
        cncProgramNumber: 'O5010',
        estimatedCycleMinutesPerPiece: '8',
      });
    expect(r1OpRes.status).toBe(201);
    const r1OpId = r1OpRes.body.data.id as string;

    const r1ToolRes = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/${r1OpId}/tool-requirements`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ toolSubType: 'END_MILL', d1Mm: '10', flutes: 4 });
    expect(r1ToolRes.status).toBe(201);
    const r1ToolId = r1ToolRes.body.data.id as string;

    await request(app)
      .post(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/release`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({});

    // Commit 110 on Rev 1 (above required=100, below rev1=120)
    const b1Res = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/batches`)
      .set('Authorization', `Bearer ${shopA}`)
      .send({ batchQuantity: '80' });
    expect(b1Res.status).toBe(201);
    const b1Id = b1Res.body.data.batch.id as string;

    const b2Res = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/batches`)
      .set('Authorization', `Bearer ${shopA}`)
      .send({ batchQuantity: '30' });
    expect(b2Res.status).toBe(201);

    // Every mutation endpoint rejects RELEASED r1Id with 409
    for (const reqCall of [
      request(app)
        .patch(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}`)
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ notes: 'Mutate released' }),
      request(app)
        .delete(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}`)
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ cancellationReason: 'Try delete released' }),
      request(app)
        .patch(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/${r1OpId}`)
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ operationName: 'Mutate op' }),
      request(app)
        .delete(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/${r1OpId}`)
        .set('Authorization', `Bearer ${plannerA}`),
      request(app)
        .patch(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/reorder`)
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ orderedOperationIds: [r1OpId] }),
      request(app)
        .post(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/${r1OpId}/tool-requirements`)
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ toolSubType: 'DRILL', d1Mm: '5' }),
      request(app)
        .patch(
          `/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/${r1OpId}/tool-requirements/${r1ToolId}`,
        )
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ pocketNumber: 'T99' }),
      request(app)
        .delete(
          `/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/${r1OpId}/tool-requirements/${r1ToolId}`,
        )
        .set('Authorization', `Bearer ${plannerA}`),
    ]) {
      const res = await reqCall;
      expect(res.status).toBe(409);
    }

    // Cannot start Rev 2 with plannedQuantity (105) < committed (110), even though 105 >= required (100)!
    const rev2TooLowCreate = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/revisions`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        changeReason: 'Try reducing below committed',
        plannedQuantity: '105',
        quantityIncreaseReason: 'Only +5',
      });
    expect(rev2TooLowCreate.status).toBe(409);

    // Create Rev 2 with 120, try PATCH reducing to 105 -> 409 Conflict!
    const r2Res = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/revisions`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ changeReason: 'Rev 2 adjustment' });
    expect(r2Res.status).toBe(201);
    const r2Id = r2Res.body.data.id as string;

    const rev2PatchTooLow = await request(app)
      .patch(`/api/v1/production-plans/${p1Id}/revisions/${r2Id}`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ plannedQuantity: '105', quantityIncreaseReason: 'Too low' });
    expect(rev2PatchTooLow.status).toBe(409);

    // Release Rev 2 -> Rev 1 becomes SUPERSEDED -> verify SUPERSEDED Rev 1 rejects mutations too
    const r2Rel = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/revisions/${r2Id}/release`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({});
    expect(r2Rel.status).toBe(200);

    const patchSuperseded = await request(app)
      .patch(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}/operations/${r1OpId}`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ operationName: 'Mutate superseded' });
    expect(patchSuperseded.status).toBe(409);

    // Commit remaining 10 against Rev 2; verify Rev 3 created and then start Rev 3 DRAFT before cancelling Plan 1
    const b3Res = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/batches`)
      .set('Authorization', `Bearer ${shopA}`)
      .send({ batchQuantity: '10' });
    expect(b3Res.status).toBe(201);
    expect(b3Res.body.data.batch.planRevisionId).toBe(r2Id);

    const r3Draft = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/revisions`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ changeReason: 'Pending draft before plan cancellation' });
    expect(r3Draft.status).toBe(201);
    const r3Id = r3Draft.body.data.id as string;

    // Plan cancellation & WO cancellation MUST block RELEASED_TO_FLOOR, IN_PROGRESS, COMPLETED
    for (const blockingStatus of ['RELEASED_TO_FLOOR', 'IN_PROGRESS', 'COMPLETED']) {
      await executeTenantTransaction(compA.companyId, async (tx) => {
        await tx.productionBatch.update({
          where: { id: b1Id },
          data: { status: blockingStatus },
        });
      });

      const planCancelBlocked = await request(app)
        .post(`/api/v1/production-plans/${p1Id}/cancel`)
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ cancellationReason: `Should block ${blockingStatus}` });
      expect(planCancelBlocked.status).toBe(409);

      const woCancelBlocked = await request(app)
        .post(`/api/v1/work-orders/${woAId}/cancel`)
        .set('Authorization', `Bearer ${adminA}`)
        .send({ cancellationReason: `Should block ${blockingStatus}` });
      expect(woCancelBlocked.status).toBe(409);
    }

    // Revert batch back to PLANNED so Plan 1 cancellation succeeds
    await executeTenantTransaction(compA.companyId, async (tx) => {
      await tx.productionBatch.update({
        where: { id: b1Id },
        data: { status: 'PLANNED' },
      });
    });

    // Cancel Plan 1 directly: MUST cancel Rev 3 DRAFT & PLANNED batches, while PRESERVING Rev 1 (SUPERSEDED) & Rev 2 (RELEASED) and all RELEASED operations!
    const r2BeforeCancel = await request(app)
      .get(`/api/v1/production-plans/${p1Id}/revisions/${r2Id}`)
      .set('Authorization', `Bearer ${plannerA}`);
    expect(r2BeforeCancel.status).toBe(200);
    const r2ReleasedAtBefore = r2BeforeCancel.body.data.releasedAt as string;
    const r2ReleasedByBefore = r2BeforeCancel.body.data.releasedById as string;

    const cancelPlan1Res = await request(app)
      .post(`/api/v1/production-plans/${p1Id}/cancel`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ cancellationReason: 'Design invalidated by ECO' });
    expect(cancelPlan1Res.status).toBe(200);
    expect(cancelPlan1Res.body.data.status).toBe('CANCELLED');
    expect(cancelPlan1Res.body.data.activeReleasedRevisionId).toBeNull();

    // Check historical Rev 1 (SUPERSEDED), Rev 2 (RELEASED), and Rev 3 (CANCELLED)
    const r1Check = await request(app)
      .get(`/api/v1/production-plans/${p1Id}/revisions/${r1Id}`)
      .set('Authorization', `Bearer ${plannerA}`);
    expect(r1Check.status).toBe(200);
    expect(r1Check.body.data.status).toBe('SUPERSEDED');
    expect(r1Check.body.data.operations[0].status).toBe('RELEASED');

    const r2Check = await request(app)
      .get(`/api/v1/production-plans/${p1Id}/revisions/${r2Id}`)
      .set('Authorization', `Bearer ${plannerA}`);
    expect(r2Check.status).toBe(200);
    expect(r2Check.body.data.status).toBe('RELEASED');
    expect(r2Check.body.data.releasedAt).toBe(r2ReleasedAtBefore);
    expect(r2Check.body.data.releasedById).toBe(r2ReleasedByBefore);
    expect(r2Check.body.data.operations[0].status).toBe('RELEASED');
    expect(r2Check.body.data.operations[0].toolRequirements.length).toBe(1);

    const r3Check = await request(app)
      .get(`/api/v1/production-plans/${p1Id}/revisions/${r3Id}`)
      .set('Authorization', `Bearer ${plannerA}`);
    expect(r3Check.status).toBe(200);
    expect(r3Check.body.data.status).toBe('CANCELLED');
    expect(r3Check.body.data.operations[0].status).toBe('CANCELLED');

    // Now test Work Order cancellation preserving RELEASED Rev 1 & its RELEASED operations on Part 2!
    const p2Res = await request(app)
      .post('/api/v1/production-plans')
      .set('Authorization', `Bearer ${plannerA}`)
      .send({ workOrderPartId: part2Id });
    expect(p2Res.status).toBe(201);
    const p2Id = p2Res.body.data.id as string;
    const p2Rev1Id = p2Res.body.data.currentRevisionId as string;

    await request(app)
      .post(`/api/v1/production-plans/${p2Id}/revisions/${p2Rev1Id}/operations`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({
        operationName: 'Manual Finish',
        operationCategory: 'NON_CNC_MANUAL',
        assignedMachineId: machineId,
        estimatedCycleMinutesPerPiece: '3',
      });
    await request(app)
      .post(`/api/v1/production-plans/${p2Id}/revisions/${p2Rev1Id}/release`)
      .set('Authorization', `Bearer ${plannerA}`)
      .send({});

    const p2BatchRes = await request(app)
      .post(`/api/v1/production-plans/${p2Id}/batches`)
      .set('Authorization', `Bearer ${shopA}`)
      .send({ batchQuantity: '20' });
    expect(p2BatchRes.status).toBe(201);

    const cancelWoARes = await request(app)
      .post(`/api/v1/work-orders/${woAId}/cancel`)
      .set('Authorization', `Bearer ${adminA}`)
      .send({ cancellationReason: 'Customer withdrew PO' });
    expect(cancelWoARes.status).toBe(200);

    const p2AfterWoCancel = await request(app)
      .get(`/api/v1/production-plans/${p2Id}`)
      .set('Authorization', `Bearer ${plannerA}`);
    expect(p2AfterWoCancel.status).toBe(200);
    expect(p2AfterWoCancel.body.data.status).toBe('CANCELLED');
    expect(p2AfterWoCancel.body.data.activeReleasedRevisionId).toBeNull();
    expect(p2AfterWoCancel.body.data.batches[0].status).toBe('CANCELLED');
    expect(p2AfterWoCancel.body.data.batches[0].planRevisionId).toBe(p2Rev1Id);

    // Released revision and released operation MUST still be RELEASED
    const p2Rev1AfterWoCancel = await request(app)
      .get(`/api/v1/production-plans/${p2Id}/revisions/${p2Rev1Id}`)
      .set('Authorization', `Bearer ${plannerA}`);
    expect(p2Rev1AfterWoCancel.status).toBe(200);
    expect(p2Rev1AfterWoCancel.body.data.status).toBe('RELEASED');
    expect(p2Rev1AfterWoCancel.body.data.operations[0].status).toBe('RELEASED');
    expect(
      p2AfterWoCancel.body.data.auditEvents.some(
        (ev: { eventType: string; remarks: string | null }) =>
          ev.eventType === 'PLAN_CANCELLED' && ev.remarks?.includes('Customer withdrew PO'),
      ),
    ).toBe(true);

    // Cross-tenant isolation after fixes
    const crossPlanRes = await request(app)
      .get(`/api/v1/production-plans/${p2Id}`)
      .set('Authorization', `Bearer ${plannerB}`);
    expect(crossPlanRes.status).toBe(404);
  }, 60000);

  it('3. live PostgreSQL concurrency: cancelWorkOrder vs createProductionBatch, cancelWorkOrder vs createProductionPlan, cancelProductionPlan vs createProductionBatch serialize cleanly without deadlocks or orphans', async () => {
    const comp = await onboardCompany('conc');
    const adminToken = await createAdminWithToken(comp.ownerToken);
    const plannerToken = await createEmployeeWithToken({
      companySlug: comp.companySlug,
      ownerToken: comp.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'p22_conc_pl',
      fullName: 'Concurrency Planner',
    });
    const shopToken = await createEmployeeWithToken({
      companySlug: comp.companySlug,
      ownerToken: comp.ownerToken,
      adminToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'p22_conc_sh',
      fullName: 'Concurrency Shop',
    });

    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerName: 'Concurrency Customer' });
    expect(custRes.status).toBe(201);
    const customerId = custRes.body.data.id as string;

    const mRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${comp.ownerToken}`)
      .send({
        machineCode: 'C22-M1',
        machineName: 'Concurrency VMC',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(mRes.status).toBe(201);
    const machineId = mRes.body.data.id as string;
    const today = new Date().toISOString().slice(0, 10);

    // Helper to create & release a fresh WO with 1 part
    async function createReleasedWoPart(partCode: string) {
      const wo = await request(app)
        .post('/api/v1/work-orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          customerId,
          orderDate: today,
          dueDate: '2026-12-30',
          parts: [
            {
              partNumber: partCode,
              material: 'Al6061',
              requiredQuantity: '10',
              unitOfMeasure: 'NOS',
              priority: 'URGENT',
              dueDate: '2026-12-25',
            },
          ],
        });
      expect(wo.status).toBe(201);
      const woId = wo.body.data.id as string;
      const partId = wo.body.data.parts[0].id as string;
      await request(app)
        .post(`/api/v1/work-orders/${woId}/release`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      return { woId, partId };
    }

    // Helper to create & release a plan on a released WO part
    async function createReleasedPlan(partId: string) {
      const plan = await request(app)
        .post('/api/v1/production-plans')
        .set('Authorization', `Bearer ${plannerToken}`)
        .send({ workOrderPartId: partId });
      expect(plan.status).toBe(201);
      const planId = plan.body.data.id as string;
      const revId = plan.body.data.currentRevisionId as string;

      await request(app)
        .post(`/api/v1/production-plans/${planId}/revisions/${revId}/operations`)
        .set('Authorization', `Bearer ${plannerToken}`)
        .send({
          operationName: 'Manual Op',
          operationCategory: 'NON_CNC_MANUAL',
          assignedMachineId: machineId,
          estimatedCycleMinutesPerPiece: '5',
        });
      await request(app)
        .post(`/api/v1/production-plans/${planId}/revisions/${revId}/release`)
        .set('Authorization', `Bearer ${plannerToken}`)
        .send({});
      return { planId, revId };
    }

    // Race A (4 trials): cancelWorkOrder vs createProductionBatch
    for (let i = 0; i < 4; i += 1) {
      const { woId, partId } = await createReleasedWoPart(`RACE-A-${i}`);
      const { planId, revId } = await createReleasedPlan(partId);

      const [woCancelRes, batchRes] = await Promise.all([
        request(app)
          .post(`/api/v1/work-orders/${woId}/cancel`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ cancellationReason: `Race A cancel ${i}` }),
        request(app)
          .post(`/api/v1/production-plans/${planId}/batches`)
          .set('Authorization', `Bearer ${shopToken}`)
          .send({ batchQuantity: '5' }),
      ]);

      expect(woCancelRes.status).toBe(200);
      expect([201, 409]).toContain(batchRes.status); // Never 500 deadlock!

      const finalPlan = await request(app)
        .get(`/api/v1/production-plans/${planId}`)
        .set('Authorization', `Bearer ${plannerToken}`);
      expect(finalPlan.status).toBe(200);
      expect(finalPlan.body.data.status).toBe('CANCELLED');
      expect(finalPlan.body.data.activeReleasedRevisionId).toBeNull();

      // Any batch created before cancelWorkOrder won MUST also be CANCELLED; never orphaned PLANNED!
      const batches = finalPlan.body.data.batches as Array<{ status: string }>;
      expect(batches.every((b) => b.status === 'CANCELLED')).toBe(true);

      const revCheck = await request(app)
        .get(`/api/v1/production-plans/${planId}/revisions/${revId}`)
        .set('Authorization', `Bearer ${plannerToken}`);
      expect(revCheck.body.data.status).toBe('RELEASED');
    }

    // Race B (4 trials): cancelWorkOrder vs createProductionPlan
    for (let i = 0; i < 4; i += 1) {
      const { woId, partId } = await createReleasedWoPart(`RACE-B-${i}`);

      const [woCancelRes, planCreateRes] = await Promise.all([
        request(app)
          .post(`/api/v1/work-orders/${woId}/cancel`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ cancellationReason: `Race B cancel ${i}` }),
        request(app)
          .post('/api/v1/production-plans')
          .set('Authorization', `Bearer ${plannerToken}`)
          .send({ workOrderPartId: partId }),
      ]);

      expect(woCancelRes.status).toBe(200);
      expect([201, 409]).toContain(planCreateRes.status); // Never 500 deadlock!

      if (planCreateRes.status === 201) {
        const planId = planCreateRes.body.data.id as string;
        const finalPlan = await request(app)
          .get(`/api/v1/production-plans/${planId}`)
          .set('Authorization', `Bearer ${plannerToken}`);
        expect(finalPlan.status).toBe(200);
        // cancelWorkOrder serialized after createProductionPlan and cancelled the newly created DRAFT plan
        expect(finalPlan.body.data.status).toBe('CANCELLED');
      }
    }

    // Race C (4 trials): cancelProductionPlan vs createProductionBatch
    for (let i = 0; i < 4; i += 1) {
      const { partId } = await createReleasedWoPart(`RACE-C-${i}`);
      const { planId, revId } = await createReleasedPlan(partId);

      const [planCancelRes, batchRes] = await Promise.all([
        request(app)
          .post(`/api/v1/production-plans/${planId}/cancel`)
          .set('Authorization', `Bearer ${plannerToken}`)
          .send({ cancellationReason: `Race C cancel ${i}` }),
        request(app)
          .post(`/api/v1/production-plans/${planId}/batches`)
          .set('Authorization', `Bearer ${shopToken}`)
          .send({ batchQuantity: '4' }),
      ]);

      expect(planCancelRes.status).toBe(200);
      expect([201, 409]).toContain(batchRes.status); // Never 500 deadlock!

      const finalPlan = await request(app)
        .get(`/api/v1/production-plans/${planId}`)
        .set('Authorization', `Bearer ${plannerToken}`);
      expect(finalPlan.status).toBe(200);
      expect(finalPlan.body.data.status).toBe('CANCELLED');
      expect(finalPlan.body.data.activeReleasedRevisionId).toBeNull();

      const batches = finalPlan.body.data.batches as Array<{ status: string }>;
      expect(batches.every((b) => b.status === 'CANCELLED')).toBe(true);

      const revCheck = await request(app)
        .get(`/api/v1/production-plans/${planId}/revisions/${revId}`)
        .set('Authorization', `Bearer ${plannerToken}`);
      expect(revCheck.body.data.status).toBe('RELEASED');
    }
  }, 60000);

  it('4. live PostgreSQL pagination: listProductionPlans filters activeReleasedRevisionId in SQL for SHOP_FLOOR_IC without under-filling pages or leaking DRAFT plans across tenants', async () => {
    const compA = await onboardCompany('pag-a');
    const compB = await onboardCompany('pag-b');

    const adminA = await createAdminWithToken(compA.ownerToken);
    const plannerA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'pag_pl_a',
      fullName: 'Pagination Planner A',
    });
    const shopA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'pag_sh_a',
      fullName: 'Pagination Shop A',
    });

    const adminB = await createAdminWithToken(compB.ownerToken);
    const shopB = await createEmployeeWithToken({
      companySlug: compB.companySlug,
      ownerToken: compB.ownerToken,
      adminToken: adminB,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'pag_sh_b',
      fullName: 'Pagination Shop B',
    });

    const custA = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ customerName: 'Pagination Customer A' });
    expect(custA.status).toBe(201);

    const mRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'PAG-M1',
        machineName: 'Pagination VMC',
        machineSubtype: 'VMC',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 400,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        hourlyRate: 1800,
      });
    expect(mRes.status).toBe(201);
    const machineId = mRes.body.data.id as string;

    const today = new Date().toISOString().slice(0, 10);
    const woRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminA}`)
      .send({
        customerId: custA.body.data.id as string,
        orderDate: today,
        dueDate: '2026-12-30',
        parts: [1, 2, 3, 4, 5].map((n) => ({
          partNumber: `PAG-PART-${n}`,
          material: 'SS316L',
          requiredQuantity: '10',
          unitOfMeasure: 'NOS',
          priority: 'URGENT',
          dueDate: '2026-12-25',
        })),
      });
    expect(woRes.status).toBe(201);
    const woId = woRes.body.data.id as string;
    const partIds = (woRes.body.data.parts as Array<{ id: string }>).map((p) => p.id);

    await request(app)
      .post(`/api/v1/work-orders/${woId}/release`)
      .set('Authorization', `Bearer ${adminA}`)
      .send({});

    // Create 5 plans sequentially: PLN-1 (DRAFT), PLN-2 (RELEASED), PLN-3 (DRAFT), PLN-4 (RELEASED), PLN-5 (RELEASED)
    const planNumbers: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const pRes = await request(app)
        .post('/api/v1/production-plans')
        .set('Authorization', `Bearer ${plannerA}`)
        .send({ workOrderPartId: partIds[i] });
      expect(pRes.status).toBe(201);
      const pId = pRes.body.data.id as string;
      const revId = pRes.body.data.currentRevisionId as string;
      planNumbers.push(pRes.body.data.planNumber as string);

      if (i === 1 || i === 3 || i === 4) {
        await request(app)
          .post(`/api/v1/production-plans/${pId}/revisions/${revId}/operations`)
          .set('Authorization', `Bearer ${plannerA}`)
          .send({
            operationName: `Op ${i}`,
            operationCategory: 'NON_CNC_MANUAL',
            assignedMachineId: machineId,
            estimatedCycleMinutesPerPiece: '5',
          });
        const rel = await request(app)
          .post(`/api/v1/production-plans/${pId}/revisions/${revId}/release`)
          .set('Authorization', `Bearer ${plannerA}`)
          .send({});
        expect(rel.status).toBe(200);
      }
    }

    // Shop Floor IC page 1 (limit=2) MUST NOT be under-filled by DRAFT PLN-1/PLN-3
    const shopPage1 = await request(app)
      .get('/api/v1/production-plans?page=1&limit=2&sortBy=planNumber&sortOrder=asc')
      .set('Authorization', `Bearer ${shopA}`);
    expect(shopPage1.status).toBe(200);
    expect(shopPage1.body.pagination).toEqual({
      page: 1,
      limit: 2,
      totalItems: 3,
      totalPages: 2,
    });
    expect((shopPage1.body.data as Array<{ planNumber: string }>).map((d) => d.planNumber)).toEqual([
      planNumbers[1],
      planNumbers[3],
    ]);

    const shopPage2 = await request(app)
      .get('/api/v1/production-plans?page=2&limit=2&sortBy=planNumber&sortOrder=asc')
      .set('Authorization', `Bearer ${shopA}`);
    expect(shopPage2.status).toBe(200);
    expect(shopPage2.body.pagination).toEqual({
      page: 2,
      limit: 2,
      totalItems: 3,
      totalPages: 2,
    });
    expect((shopPage2.body.data as Array<{ planNumber: string }>).map((d) => d.planNumber)).toEqual([
      planNumbers[4],
    ]);

    // Explicitly querying status=DRAFT never exposes DRAFT-only plans to Shop Floor IC
    const shopDraftQuery = await request(app)
      .get('/api/v1/production-plans?status=DRAFT')
      .set('Authorization', `Bearer ${shopA}`);
    expect(shopDraftQuery.status).toBe(200);
    expect(
      (shopDraftQuery.body.data as Array<{ activeReleasedRevisionId: string | null }>).every(
        (p) => p.activeReleasedRevisionId !== null,
      ),
    ).toBe(true);

    // Planner still sees all 5 plans across 3 pages untouched
    const plannerPage1 = await request(app)
      .get('/api/v1/production-plans?page=1&limit=2&sortBy=planNumber&sortOrder=asc')
      .set('Authorization', `Bearer ${plannerA}`);
    expect(plannerPage1.status).toBe(200);
    expect(plannerPage1.body.pagination).toEqual({
      page: 1,
      limit: 2,
      totalItems: 5,
      totalPages: 3,
    });
    expect(
      (plannerPage1.body.data as Array<{ planNumber: string }>).map((d) => d.planNumber),
    ).toEqual([planNumbers[0], planNumbers[1]]);

    // Cross-tenant Shop Floor IC sees 0 records from Company A
    const shopBCross = await request(app)
      .get('/api/v1/production-plans')
      .set('Authorization', `Bearer ${shopB}`);
    expect(shopBCross.status).toBe(200);
    expect(shopBCross.body.data).toEqual([]);
    expect(shopBCross.body.pagination.totalItems).toBe(0);
  }, 60000);
});
