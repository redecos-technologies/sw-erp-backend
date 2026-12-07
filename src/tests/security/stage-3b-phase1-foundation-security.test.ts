import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import { disconnectDatabase, systemPrisma } from '../../infrastructure/prisma/prisma-client.js';
import { executeTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import {
  buildTenantObjectStorageKey,
  getObjectStorageProvider,
  StorageProviderNotConfiguredError,
} from '../../infrastructure/storage/object-storage.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

describe('Stage 3B Phase 1 — Production Planning Foundation, RLS, Privileges & Customer Redaction', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `p1-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `p1-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerPhase1Pass!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Phase1 Precision ${label} ${suffix}`,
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
    const email = `p1-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminPhase1Pass!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Phase1 Admin',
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
    const password = 'EmpPhase1Pass!';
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
      Array<{
        plans_tbl: string | null;
        revs_tbl: string | null;
        ops_tbl: string | null;
        tool_reqs_tbl: string | null;
        atts_tbl: string | null;
        batches_tbl: string | null;
        audit_tbl: string | null;
      }>
    >`
      SELECT
        to_regclass('public.production_plans')::text AS plans_tbl,
        to_regclass('public.production_plan_revisions')::text AS revs_tbl,
        to_regclass('public.production_operations')::text AS ops_tbl,
        to_regclass('public.production_operation_tool_requirements')::text AS tool_reqs_tbl,
        to_regclass('public.production_operation_attachments')::text AS atts_tbl,
        to_regclass('public.production_batches')::text AS batches_tbl,
        to_regclass('public.production_plan_audit_events')::text AS audit_tbl
    `;
    const row = check[0];
    if (
      !row?.plans_tbl ||
      !row?.revs_tbl ||
      !row?.ops_tbl ||
      !row?.tool_reqs_tbl ||
      !row?.atts_tbl ||
      !row?.batches_tbl ||
      !row?.audit_tbl
    ) {
      throw new Error('Stage 3B Phase 1 tables missing. Run prisma migrate deploy first.');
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
            'DELETE FROM public.qc_piece_inspections WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.qc_pieces WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query(
            'DELETE FROM public.qc_submissions WHERE company_id = $1::uuid',
            [cid],
          );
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

  it('1. verifies FORCE RLS, runtime privileges, append-only audit log, and updated RBAC permissions', async () => {
    const newTables = [
      'production_plans',
      'production_plan_revisions',
      'production_operations',
      'production_operation_tool_requirements',
      'production_operation_attachments',
      'production_batches',
      'production_plan_audit_events',
    ];

    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname = ANY(${newTables}::text[])
      ORDER BY relname
    `;
    expect(rlsMeta).toHaveLength(7);
    for (const row of rlsMeta) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const privMeta = await systemPrisma.$queryRaw<
      Array<{
        tbl: string;
        can_select: boolean;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
      }>
    >`
      SELECT
        tbl,
        has_table_privilege('sw_erp_app', 'public.' || tbl, 'SELECT') AS can_select,
        has_table_privilege('sw_erp_app', 'public.' || tbl, 'INSERT') AS can_insert,
        has_table_privilege('sw_erp_app', 'public.' || tbl, 'UPDATE') AS can_update,
        has_table_privilege('sw_erp_app', 'public.' || tbl, 'DELETE') AS can_delete
      FROM unnest(${newTables}::text[]) AS tbl
      ORDER BY tbl
    `;
    for (const row of privMeta) {
      expect(row.can_select).toBe(true);
      expect(row.can_insert).toBe(true);
      expect(row.can_delete).toBe(false);
      if (row.tbl === 'production_plan_audit_events') {
        expect(row.can_update).toBe(false);
      } else {
        expect(row.can_update).toBe(true);
      }
    }

    const perms = await systemPrisma.$queryRaw<Array<{ key: string; role_ids: number[] }>>`
      SELECT p.key, array_agg(rp.role_id::int ORDER BY rp.role_id) AS role_ids
      FROM public.permissions p
      JOIN public.role_permissions rp ON rp.permission_id = p.id
      WHERE p.key IN (
        'production_plan:read',
        'production_batch:read',
        'production_batch:create',
        'machine_filter_set:manage',
        'customer:read'
      )
      GROUP BY p.key
      ORDER BY p.key
    `;
    expect(perms).toEqual([
      { key: 'customer:read', role_ids: [1, 2, 6] },
      { key: 'machine_filter_set:manage', role_ids: [1, 2, 3] },
      { key: 'production_batch:create', role_ids: [3, 4] },
      { key: 'production_batch:read', role_ids: [1, 2, 3, 4, 5, 6] },
      { key: 'production_plan:read', role_ids: [1, 2, 3, 4, 5] },
    ]);
  });

  it('2. verifies DB constraints, 1:1 part-plan uniqueness, CNC release checks, batch quantity bounds, and cross-tenant isolation', async () => {
    const compA = await onboardCompany('db-a');
    const compB = await onboardCompany('db-b');

    const custARes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ customerName: 'Secret Aerospace Pvt Ltd' });
    expect(custARes.status).toBe(201);

    const woARes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        customerId: custARes.body.data.id as string,
        title: 'Impeller Housing',
        customerPoNumber: 'SECRET-PO-991',
        parts: [
          {
            partNumber: 'IMP-500',
            material: 'Ti-6Al-4V',
            requiredQuantity: '10',
            unitOfMeasure: 'NOS',
            priority: 'URGENT',
            dueDate: '2026-12-30',
          },
        ],
      });
    expect(woARes.status).toBe(201);
    const partAId = woARes.body.data.parts[0].id as string;

    const machineARes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        machineCode: 'P1-MCH-01',
        machineName: '5-Axis Mill 01',
        machineSubtype: 'FIVE_AXIS_MACHINING_CENTER',
        axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
        xTravelMm: 600,
        yTravelMm: 500,
        zTravelMm: 450,
        maxWorkpieceWeightKg: 400,
        maxSpindleRpm: 18000,
        spindlePowerKw: 22,
        spindleTaper: 'HSK_A63',
        atcCapacity: 48,
        coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
        hourlyRate: 3000,
      });
    expect(machineARes.status).toBe(201);
    const machineAId = machineARes.body.data.id as string;

    // Create 1:1 Plan + Rev 1 + Operation + Tool Requirement + Attachment + Batch in Company A
    const createdIds = await executeTenantTransaction(compA.companyId, async (tx) => {
      const plan = await tx.productionPlan.create({
        data: {
          companyId: compA.companyId,
          planNumber: 'PLN-000001',
          workOrderPartId: partAId,
          status: 'DRAFT',
          createdById: compA.ownerId,
          updatedById: compA.ownerId,
        },
      });

      const rev1 = await tx.productionPlanRevision.create({
        data: {
          companyId: compA.companyId,
          productionPlanId: plan.id,
          revisionNumber: 1,
          status: 'DRAFT',
          plannedQuantity: '12',
          quantityIncreaseReason: '2 extra pieces for setup verification',
          stockForm: 'BILLET',
          stockLengthMm: '220',
          stockWidthMm: '180',
          stockHeightMm: '120',
          stockWeightKg: '14.500',
          createdById: compA.ownerId,
          updatedById: compA.ownerId,
        },
      });

      await tx.productionPlan.updateMany({
        where: { id: plan.id, companyId: compA.companyId },
        data: { currentRevisionId: rev1.id },
      });

      const op1 = await tx.productionOperation.create({
        data: {
          companyId: compA.companyId,
          planRevisionId: rev1.id,
          sequenceOrder: 1,
          operationNumber: 'OP-010',
          operationName: 'Rough 5-Axis Milling',
          operationCategory: 'CNC_MACHINING',
          assignedMachineId: machineAId,
          estimatedSetupMinutes: '45',
          estimatedCycleMinutesPerPiece: '18.50',
          cncProgramNumber: 'O1010',
          cncProgramRevision: 'R1',
          status: 'READY',
        },
      });

      const toolReq = await tx.productionOperationToolRequirement.create({
        data: {
          companyId: compA.companyId,
          productionOperationId: op1.id,
          sequenceOrder: 1,
          pocketNumber: 'T01',
          toolSubType: 'END_MILL',
          d1Mm: '10.000',
          flutes: 4,
          minLReachMm: '35.000',
          substrate: 'CARBIDE',
          coating: 'TIALN',
          coolant: 'THROUGH_SPINDLE',
          isoGroups: ['S'],
        },
      });

      await tx.productionOperationAttachment.create({
        data: {
          companyId: compA.companyId,
          productionOperationId: op1.id,
          attachmentType: 'SETUP_SHEET',
          fileName: 'op10-setup.pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 102400n,
          storageBucket: 'sw-erp-attachments',
          storageKey: buildTenantObjectStorageKey({
            companyId: compA.companyId,
            scope: 'production-operations',
            ownerId: op1.id,
            attachmentId: randomUUID(),
            fileName: '../op10-setup.pdf',
          }),
          uploadStatus: 'AVAILABLE',
          uploadedById: compA.ownerId,
        },
      });

      const batch1 = await tx.productionBatch.create({
        data: {
          companyId: compA.companyId,
          batchNumber: 'BTH-000001',
          workOrderPartId: partAId,
          productionPlanId: plan.id,
          planRevisionId: rev1.id,
          batchQuantity: '6',
          goodQuantity: '4',
          reworkQuantity: '1',
          scrapQuantity: '1',
          status: 'IN_PROGRESS',
        },
      });

      await tx.productionPlanAuditEvent.create({
        data: {
          companyId: compA.companyId,
          productionPlanId: plan.id,
          planRevisionId: rev1.id,
          eventType: 'PLAN_CREATED',
          newStatus: 'DRAFT',
          actorUserId: compA.ownerId,
        },
      });

      return { planId: plan.id, rev1Id: rev1.id, op1Id: op1.id, toolReqId: toolReq.id, batch1Id: batch1.id };
    });

    // Duplicate plan for same WorkOrderPart rejected (uq_production_plans_company_part)
    await expect(
      executeTenantTransaction(compA.companyId, async (tx) =>
        tx.productionPlan.create({
          data: {
            companyId: compA.companyId,
            planNumber: 'PLN-000002',
            workOrderPartId: partAId,
            status: 'DRAFT',
          },
        }),
      ),
    ).rejects.toThrow();

    // Second simultaneous DRAFT revision for same plan rejected (idx_plan_revisions_one_draft)
    await expect(
      executeTenantTransaction(compA.companyId, async (tx) =>
        tx.productionPlanRevision.create({
          data: {
            companyId: compA.companyId,
            productionPlanId: createdIds.planId,
            revisionNumber: 2,
            status: 'DRAFT',
            plannedQuantity: '12',
          },
        }),
      ),
    ).rejects.toThrow();

    // CNC_MACHINING operation cannot be RELEASED without cncProgramNumber; NON_CNC_MANUAL can
    await expect(
      executeTenantTransaction(compA.companyId, async (tx) =>
        tx.productionOperation.create({
          data: {
            companyId: compA.companyId,
            planRevisionId: createdIds.rev1Id,
            sequenceOrder: 2,
            operationNumber: 'OP-020',
            operationName: 'Finish Bore',
            operationCategory: 'CNC_MACHINING',
            assignedMachineId: machineAId,
            estimatedCycleMinutesPerPiece: '10',
            cncProgramNumber: null,
            status: 'RELEASED',
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      executeTenantTransaction(compA.companyId, async (tx) =>
        tx.productionOperation.create({
          data: {
            companyId: compA.companyId,
            planRevisionId: createdIds.rev1Id,
            sequenceOrder: 2,
            operationNumber: 'OP-020',
            operationName: 'Manual Deburring',
            operationCategory: 'NON_CNC_MANUAL',
            assignedMachineId: machineAId,
            estimatedCycleMinutesPerPiece: '5',
            cncProgramNumber: null,
            status: 'RELEASED',
          },
        }),
      ),
    ).resolves.toBeTruthy();

    // Batch double-counting check: good + rejected + rework + scrap > batchQuantity rejected by DB CHECK
    await expect(
      executeTenantTransaction(compA.companyId, async (tx) =>
        tx.productionBatch.create({
          data: {
            companyId: compA.companyId,
            batchNumber: 'BTH-000002',
            workOrderPartId: partAId,
            productionPlanId: createdIds.planId,
            planRevisionId: createdIds.rev1Id,
            batchQuantity: '5',
            goodQuantity: '4',
            reworkQuantity: '2',
          },
        }),
      ),
    ).rejects.toThrow();

    // Cross-tenant RLS & composite FK isolation: Company B sees 0 rows and cannot reference Company A entities
    const compBCount = await executeTenantTransaction(compB.companyId, async (tx) =>
      tx.productionPlan.count(),
    );
    expect(compBCount).toBe(0);

    await expect(
      executeTenantTransaction(compB.companyId, async (tx) =>
        tx.productionPlan.create({
          data: {
            companyId: compB.companyId,
            planNumber: 'PLN-000001',
            workOrderPartId: partAId,
            status: 'DRAFT',
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it('3. enforces backend customer redaction, search restrictions, and preserves integer-piece QC compatibility', async () => {
    const comp = await onboardCompany('redact');
    const adminToken = await createAdminWithToken(comp.ownerToken);

    const plannerToken = await createEmployeeWithToken({
      companySlug: comp.companySlug,
      ownerToken: comp.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'red_planner',
      fullName: 'Planner Redact',
    });
    const shopToken = await createEmployeeWithToken({
      companySlug: comp.companySlug,
      ownerToken: comp.ownerToken,
      adminToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'red_shop',
      fullName: 'Shop Redact',
    });
    const qcToken = await createEmployeeWithToken({
      companySlug: comp.companySlug,
      ownerToken: comp.ownerToken,
      adminToken,
      roleId: USER_ROLES.QC,
      username: 'red_qc',
      fullName: 'QC Redact',
    });
    const dispatchToken = await createEmployeeWithToken({
      companySlug: comp.companySlug,
      ownerToken: comp.ownerToken,
      adminToken,
      roleId: USER_ROLES.DISPATCH_BILLING,
      username: 'red_dispatch',
      fullName: 'Dispatch Redact',
    });

    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ customerName: 'Confidential Defence Systems' });
    expect(custRes.status).toBe(201);
    const customerId = custRes.body.data.id as string;

    const woRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        customerId,
        title: 'Titanium Bracket',
        customerPoNumber: 'CONF-PO-777',
        customerPoDate: '2026-12-01',
        orderDate: '2026-12-01',
        parts: [
          {
            partNumber: 'TI-BRK-01',
            partName: 'Mount Bracket',
            material: 'Ti-6Al-4V',
            requiredQuantity: '3',
            unitOfMeasure: 'NOS',
            priority: 'URGENT',
            dueDate: '2026-12-28',
          },
        ],
      });
    expect(woRes.status).toBe(201);
    const woId = woRes.body.data.id as string;
    const partId = woRes.body.data.parts[0].id as string;

    const relRes = await request(app)
      .post(`/api/v1/work-orders/${woId}/release`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(relRes.status).toBe(200);

    // Owner, Admin, Dispatch see full customer & PO data and can search by customer name & PO
    for (const token of [comp.ownerToken, adminToken, dispatchToken]) {
      const listRes = await request(app)
        .get('/api/v1/work-orders?search=Confidential')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.data[0].customer.customerName).toBe('Confidential Defence Systems');
      expect(listRes.body.data[0].customerPoNumber).toBe('CONF-PO-777');

      const detailRes = await request(app)
        .get(`/api/v1/work-orders/${woId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.customerId).toBe(customerId);
      expect(detailRes.body.data.customerPoDate).toBe('2026-12-01');
    }

    // Planner, Shop Floor, QC receive redacted customer/PO fields & cannot infer via search or customerId filter
    for (const token of [plannerToken, shopToken, qcToken]) {
      const listRes = await request(app)
        .get('/api/v1/work-orders')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.data[0].customer).toBeNull();
      expect(listRes.body.data[0].customerId).toBeNull();
      expect(listRes.body.data[0].customerPoNumber).toBeNull();

      const searchCustomerRes = await request(app)
        .get('/api/v1/work-orders?search=Confidential')
        .set('Authorization', `Bearer ${token}`);
      expect(searchCustomerRes.status).toBe(200);
      expect(searchCustomerRes.body.data).toHaveLength(0);

      const searchPoRes = await request(app)
        .get('/api/v1/work-orders?search=CONF-PO-777')
        .set('Authorization', `Bearer ${token}`);
      expect(searchPoRes.status).toBe(200);
      expect(searchPoRes.body.data).toHaveLength(0);

      const filterByCustomerRes = await request(app)
        .get(`/api/v1/work-orders?customerId=${customerId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(filterByCustomerRes.status).toBe(403);

      const detailRes = await request(app)
        .get(`/api/v1/work-orders/${woId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.customer).toBeNull();
      expect(detailRes.body.data.customerId).toBeNull();
      expect(detailRes.body.data.customerPoNumber).toBeNull();
      expect(detailRes.body.data.customerPoDate).toBeNull();
      expect(detailRes.body.data.parts).toHaveLength(1);
    }

    // Existing integer-piece QC submission & inspection works unchanged, while redacting customer for QC role
    const qcCreateRes = await request(app)
      .post('/api/v1/qc/submissions')
      .set('Authorization', `Bearer ${qcToken}`)
      .send({
        workOrderId: woId,
        workOrderPartId: partId,
        submittedQuantity: 2,
      });
    expect(qcCreateRes.status).toBe(201);
    expect(qcCreateRes.body.data.pieces).toHaveLength(2);
    expect(qcCreateRes.body.data.customerId).toBeNull();
    expect(qcCreateRes.body.data.customerCode).toBeNull();
    expect(qcCreateRes.body.data.customerName).toBeNull();

    const qcListByCustomerSearch = await request(app)
      .get('/api/v1/qc/submissions?search=Confidential')
      .set('Authorization', `Bearer ${qcToken}`);
    expect(qcListByCustomerSearch.status).toBe(200);
    expect(qcListByCustomerSearch.body.data.items).toHaveLength(0);

    // Owner/Admin still see customer in QC list, and Dispatch sees customer on invoice-eligibility
    const ownerQcList = await request(app)
      .get('/api/v1/qc/submissions?search=Confidential')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ownerQcList.status).toBe(200);
    expect(ownerQcList.body.data.items).toHaveLength(1);
    expect(ownerQcList.body.data.items[0].customerName).toBe('Confidential Defence Systems');

    const pieceId = qcCreateRes.body.data.pieces[0].id as string;
    const inspectRes = await request(app)
      .post(`/api/v1/qc/pieces/${pieceId}/inspect`)
      .set('Authorization', `Bearer ${qcToken}`)
      .send({ outcome: 'ACCEPTED', remarks: 'CMM pass' });
    expect(inspectRes.status).toBe(200);
    expect(inspectRes.body.data.acceptedQuantity).toBe(1);
    expect(inspectRes.body.data.customerName).toBeNull();

    const eligRes = await request(app)
      .get('/api/v1/qc/invoice-eligibility')
      .set('Authorization', `Bearer ${dispatchToken}`);
    expect(eligRes.status).toBe(200);
    expect(eligRes.body.data[0].customerName).toBe('Confidential Defence Systems');
    expect(eligRes.body.data[0].remainingEligibleQuantity).toBe(1);
  });

  it('4. verifies provider-agnostic attachment storage abstraction fails closed until configured', async () => {
    const companyId = randomUUID();
    const opId = randomUUID();
    const attId = randomUUID();

    const key = buildTenantObjectStorageKey({
      companyId,
      scope: 'production-operations',
      ownerId: opId,
      attachmentId: attId,
      fileName: '../../evil path/Setup Sheet #1.pdf',
    });
    expect(key).toBe(`${companyId}/production-operations/${opId}/${attId}-Setup_Sheet__1.pdf`);

    const provider = getObjectStorageProvider();
    expect(provider.providerName).toBe('S3_COMPATIBLE');
    await expect(
      provider.createPresignedUploadUrl({
        bucket: 'sw-erp-attachments',
        key,
        contentType: 'application/pdf',
        contentLengthBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(StorageProviderNotConfiguredError);
  });
});
