import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import { disconnectDatabase, systemPrisma } from '../../infrastructure/prisma/prisma-client.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

describe('Stage 3C Individual-Piece QC — Live PostgreSQL & Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `qc-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `qc-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerQcPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `QC Precision Works ${label} ${suffix}`,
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
    };
  }

  async function createAdminWithToken(ownerToken: string) {
    const email = `qc-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminQcPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'QC Admin',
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
    const password = 'EmpQcPass1!';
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
          await migratorPool.query('DELETE FROM public.qc_piece_inspections WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.qc_pieces WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.qc_submissions WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.work_order_parts WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.work_orders WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.gst_cache WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.customers WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.company_sequences WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.refresh_tokens WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.user_sessions WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.webauthn_challenges WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.user_devices WHERE company_id = $1::uuid', [cid]);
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

  it('enforces FORCE RLS, append-only privileges on qc_piece_inspections, and supports full individual-piece QC lifecycle, rework reinspection, invoice eligibility, and tenant isolation', async () => {
    // 1. Verify FORCE RLS and privilege hardening
    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('qc_submissions', 'qc_pieces', 'qc_piece_inspections')
      ORDER BY relname
    `;
    expect(rlsMeta).toHaveLength(3);
    for (const row of rlsMeta) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const privMeta = await systemPrisma.$queryRaw<
      Array<{ tbl: string; can_update: boolean; can_delete: boolean }>
    >`
      SELECT
        tbl,
        has_table_privilege('sw_erp_app', 'public.' || tbl, 'UPDATE') AS can_update,
        has_table_privilege('sw_erp_app', 'public.' || tbl, 'DELETE') AS can_delete
      FROM unnest(ARRAY['qc_submissions', 'qc_pieces', 'qc_piece_inspections']) AS tbl
      ORDER BY tbl
    `;
    const histPriv = privMeta.find((p) => p.tbl === 'qc_piece_inspections');
    expect(histPriv?.can_update).toBe(false);
    expect(histPriv?.can_delete).toBe(false);
    for (const row of privMeta) {
      expect(row.can_delete).toBe(false);
    }

    const compA = await onboardCompany('a');
    const compB = await onboardCompany('b');
    const adminA = await createAdminWithToken(compA.ownerToken);
    const qcTokenA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.QC,
      username: 'qc_inspector_a',
      fullName: 'Deepa QC',
    });
    const dispatchTokenA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.DISPATCH_BILLING,
      username: 'dispatch_a',
      fullName: 'Vikram Billing',
    });
    const plannerTokenA = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminA,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'planner_a',
      fullName: 'Arun Planner',
    });

    // Create customer + Work Order + Part (5 NOS) & Release
    const custRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ customerName: 'Southern Aero Systems' });
    expect(custRes.status).toBe(201);

    const woRes = await request(app)
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${adminA}`)
      .send({
        customerId: custRes.body.data.id,
        orderDate: '2026-12-01',
        parts: [
          {
            positionNumber: 1,
            partNumber: 'SAS-BRK-77',
            partName: 'Avionics Bracket',
            material: 'Ti-6Al-4V',
            requiredQuantity: '5',
            unitOfMeasure: 'NOS',
            priority: 'STRICT',
            dueDate: '2026-12-20',
          },
        ],
      });
    expect(woRes.status).toBe(201);
    const workOrderId = woRes.body.data.id as string;
    const partId = woRes.body.data.parts[0].id as string;

    // Cannot submit DRAFT work order to QC
    const draftSubmit = await request(app)
      .post('/api/v1/qc/submissions')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ workOrderId, workOrderPartId: partId, submittedQuantity: 5 });
    expect(draftSubmit.status).toBe(409);

    const releaseRes = await request(app)
      .post(`/api/v1/work-orders/${workOrderId}/release`)
      .set('Authorization', `Bearer ${adminA}`)
      .send({});
    expect(releaseRes.status).toBe(200);

    // Cannot submit more pieces than requiredQuantity (6 > 5)
    const exceedSubmit = await request(app)
      .post('/api/v1/qc/submissions')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ workOrderId, workOrderPartId: partId, submittedQuantity: 6 });
    expect(exceedSubmit.status).toBe(409);

    // Submit 5 pieces for individual QC
    const subRes = await request(app)
      .post('/api/v1/qc/submissions')
      .set('Authorization', `Bearer ${adminA}`)
      .send({ workOrderId, workOrderPartId: partId, submittedQuantity: 5 });
    expect(subRes.status).toBe(201);
    const submission = subRes.body.data;
    expect(submission.submittedQuantity).toBe(5);
    expect(submission.pendingQuantity).toBe(5);
    expect(submission.pieces.map((p: { pieceCode: string }) => p.pieceCode)).toEqual([
      'SAS-BRK-77-001',
      'SAS-BRK-77-002',
      'SAS-BRK-77-003',
      'SAS-BRK-77-004',
      'SAS-BRK-77-005',
    ]);

    const [p1, p2, p3, p4, p5] = submission.pieces as Array<{ id: string; pieceCode: string }>;

    // RBAC checks: Planner cannot read QC; Admin cannot inspect individual piece
    expect(
      (await request(app).get('/api/v1/qc/submissions').set('Authorization', `Bearer ${plannerTokenA}`)).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/v1/qc/pieces/${p1!.id}/inspect`)
          .set('Authorization', `Bearer ${adminA}`)
          .send({ outcome: 'ACCEPTED' })
      ).status,
    ).toBe(403);

    // Inspect pieces 001 (ACCEPTED), 002 (ACCEPTED), 003 (REJECTED), 004 (REWORK); leave 005 PENDING
    const i1 = await request(app)
      .post(`/api/v1/qc/pieces/${p1!.id}/inspect`)
      .set('Authorization', `Bearer ${qcTokenA}`)
      .send({ outcome: 'ACCEPTED', remarks: 'Piece 1 passed dimensional check' });
    expect(i1.status).toBe(200);

    const i2 = await request(app)
      .post(`/api/v1/qc/pieces/${p2!.id}/inspect`)
      .set('Authorization', `Bearer ${qcTokenA}`)
      .send({ outcome: 'ACCEPTED', remarks: 'Piece 2 passed dimensional check' });
    expect(i2.status).toBe(200);

    const i3 = await request(app)
      .post(`/api/v1/qc/pieces/${p3!.id}/inspect`)
      .set('Authorization', `Bearer ${qcTokenA}`)
      .send({ outcome: 'REJECTED', remarks: 'Bore oversize' });
    expect(i3.status).toBe(200);

    const i4 = await request(app)
      .post(`/api/v1/qc/pieces/${p4!.id}/inspect`)
      .set('Authorization', `Bearer ${qcTokenA}`)
      .send({ outcome: 'REWORK', remarks: 'Chamfer deburr required' });
    expect(i4.status).toBe(200);

    const afterCycle1 = i4.body.data;
    expect(afterCycle1.submittedQuantity).toBe(5);
    expect(afterCycle1.inspectedQuantity).toBe(4);
    expect(afterCycle1.pendingQuantity).toBe(1);
    expect(afterCycle1.acceptedQuantity).toBe(2);
    expect(afterCycle1.rejectedQuantity).toBe(1);
    expect(afterCycle1.reworkQuantity).toBe(1);
    expect(afterCycle1.eligibleForInvoiceQuantity).toBe(2);
    expect(afterCycle1.qcStatus).toBe('PARTIALLY_ACCEPTED');
    expect(afterCycle1.history).toHaveLength(4);

    // Duplicate inspection on already-ACCEPTED piece 001 and REJECTED piece 003 blocked (409)
    expect(
      (
        await request(app)
          .post(`/api/v1/qc/pieces/${p1!.id}/inspect`)
          .set('Authorization', `Bearer ${qcTokenA}`)
          .send({ outcome: 'REJECTED' })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(`/api/v1/qc/pieces/${p3!.id}/inspect`)
          .set('Authorization', `Bearer ${qcTokenA}`)
          .send({ outcome: 'ACCEPTED' })
      ).status,
    ).toBe(409);

    // Invoice eligibility strictly returns only accepted pieces [001, 002]
    const eligRes = await request(app)
      .get(`/api/v1/qc/invoice-eligibility?workOrderId=${workOrderId}`)
      .set('Authorization', `Bearer ${dispatchTokenA}`);
    expect(eligRes.status).toBe(200);
    expect(eligRes.body.data[0].remainingEligibleQuantity).toBe(2);
    expect(eligRes.body.data[0].eligiblePieces.map((e: { pieceCode: string }) => e.pieceCode)).toEqual([
      'SAS-BRK-77-001',
      'SAS-BRK-77-002',
    ]);

    // Cannot claim REJECTED, REWORK, or PENDING pieces for invoicing
    expect(
      (
        await request(app)
          .post('/api/v1/qc/invoice-eligibility/claim')
          .set('Authorization', `Bearer ${dispatchTokenA}`)
          .send({
            workOrderId,
            invoiceReference: 'INV-BAD-01',
            items: [{ workOrderPartId: partId, pieceIds: [p3!.id] }],
          })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post('/api/v1/qc/invoice-eligibility/claim')
          .set('Authorization', `Bearer ${dispatchTokenA}`)
          .send({
            workOrderId,
            invoiceReference: 'INV-BAD-02',
            items: [{ workOrderPartId: partId, pieceIds: [p4!.id] }],
          })
      ).status,
    ).toBe(409);

    // Claim accepted piece 001 for invoice INV-2026-0001
    const claimRes = await request(app)
      .post('/api/v1/qc/invoice-eligibility/claim')
      .set('Authorization', `Bearer ${dispatchTokenA}`)
      .send({
        workOrderId,
        invoiceReference: 'INV-2026-0001',
        items: [{ workOrderPartId: partId, pieceIds: [p1!.id] }],
      });
    expect(claimRes.status).toBe(200);

    // Re-claiming piece 001 fails (409 Conflict — no double invoicing)
    expect(
      (
        await request(app)
          .post('/api/v1/qc/invoice-eligibility/claim')
          .set('Authorization', `Bearer ${dispatchTokenA}`)
          .send({
            workOrderId,
            invoiceReference: 'INV-2026-0002',
            items: [{ workOrderPartId: partId, pieceIds: [p1!.id] }],
          })
      ).status,
    ).toBe(409);

    // Reinspection Cycle 2 on piece 004 (REWORK -> ACCEPTED) appends Cycle 2 without overwriting Cycle 1!
    const reinspectRes = await request(app)
      .post(`/api/v1/qc/pieces/${p4!.id}/inspect`)
      .set('Authorization', `Bearer ${qcTokenA}`)
      .send({ outcome: 'ACCEPTED', remarks: 'Rework chamfer verified OK' });
    expect(reinspectRes.status).toBe(200);
    const updatedDetail = reinspectRes.body.data;
    expect(updatedDetail.acceptedQuantity).toBe(3);
    expect(updatedDetail.reworkQuantity).toBe(0);
    expect(updatedDetail.pendingQuantity).toBe(1);
    expect(updatedDetail.eligibleForInvoiceQuantity).toBe(2); // p2 & p4 (p1 already invoiced)
    expect(updatedDetail.history).toHaveLength(5);

    const p4Detail = updatedDetail.pieces.find((p: { id: string }) => p.id === p4!.id);
    expect(p4Detail.inspectionCount).toBe(2);
    expect(p4Detail.history.map((h: { cycleNumber: number; outcome: string }) => [h.cycleNumber, h.outcome])).toEqual([
      [2, 'ACCEPTED'],
      [1, 'REWORK'],
    ]);

    // Inspect final pending piece p5 -> ACCEPTED
    const finalPiece = await request(app)
      .post(`/api/v1/qc/pieces/${p5!.id}/inspect`)
      .set('Authorization', `Bearer ${qcTokenA}`)
      .send({ outcome: 'ACCEPTED' });
    expect(finalPiece.status).toBe(200);
    expect(finalPiece.body.data.pendingQuantity).toBe(0);
    expect(finalPiece.body.data.acceptedQuantity).toBe(4);
    expect(finalPiece.body.data.eligibleForInvoiceQuantity).toBe(3);

    // Tenant isolation: Company B gets 404 on Company A submission & empty list/eligibility
    expect(
      (
        await request(app)
          .get(`/api/v1/qc/submissions/${submission.id as string}`)
          .set('Authorization', `Bearer ${compB.ownerToken}`)
      ).status,
    ).toBe(404);
    const listB = await request(app)
      .get('/api/v1/qc/submissions')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(listB.status).toBe(200);
    expect(listB.body.data.items).toEqual([]);
  }, 30_000);
});
