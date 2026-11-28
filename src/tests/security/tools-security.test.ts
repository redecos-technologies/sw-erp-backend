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

describe('Stage 2C Single-Table Tool Management — Live PostgreSQL & Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `tool-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `tool-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerToolPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Tool Test Shop ${label} ${suffix}`,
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
    const email = `tool-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminToolPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Tool Admin',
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
    const password = 'EmployeeToolPass1!';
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
        tools_tbl: string | null;
        allocations_tbl: string | null;
        history_tbl: string | null;
        legacy_instances_tbl: string | null;
      }>
    >`
      SELECT
        to_regclass('public.tools')::text            AS tools_tbl,
        to_regclass('public.tool_allocations')::text AS allocations_tbl,
        to_regclass('public.tool_history')::text     AS history_tbl,
        to_regclass('public.tool_instances')::text   AS legacy_instances_tbl
    `;
    if (!check[0]?.tools_tbl || !check[0]?.allocations_tbl || !check[0]?.history_tbl) {
      throw new Error('Single-table tool schema missing. Run prisma migrate deploy first.');
    }
    if (check[0]?.legacy_instances_tbl !== null) {
      throw new Error('Legacy tool_instances table still present.');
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
          await migratorPool.query('DELETE FROM public.tool_history WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query(
            'DELETE FROM public.tool_allocations WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.tools WHERE company_id = $1::uuid', [cid]);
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

  it('enforces FORCE RLS, append-only history privileges, retired legacy tables, and cross-tenant FK boundaries', async () => {
    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('tools', 'tool_allocations', 'tool_history')
    `;
    expect(rlsMeta).toHaveLength(3);
    for (const row of rlsMeta) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const legacyCheck = await systemPrisma.$queryRaw<
      Array<{
        t_inst: string | null;
        t_life: string | null;
        t_cond: string | null;
        t_stat: string | null;
        t_resh: string | null;
      }>
    >`
      SELECT
        to_regclass('public.tool_instances')::text            AS t_inst,
        to_regclass('public.tool_life_transactions')::text    AS t_life,
        to_regclass('public.tool_condition_history')::text    AS t_cond,
        to_regclass('public.tool_status_history')::text       AS t_stat,
        to_regclass('public.tool_resharpening_records')::text AS t_resh
    `;
    expect(legacyCheck[0]).toEqual({
      t_inst: null,
      t_life: null,
      t_cond: null,
      t_stat: null,
      t_resh: null,
    });

    const privCheck = await systemPrisma.$queryRaw<
      Array<{
        can_delete_tools: boolean;
        can_delete_allocations: boolean;
        can_delete_history: boolean;
        can_update_history: boolean;
      }>
    >`
      SELECT
        has_table_privilege('sw_erp_app', 'public.tools', 'DELETE')            AS can_delete_tools,
        has_table_privilege('sw_erp_app', 'public.tool_allocations', 'DELETE') AS can_delete_allocations,
        has_table_privilege('sw_erp_app', 'public.tool_history', 'DELETE')     AS can_delete_history,
        has_table_privilege('sw_erp_app', 'public.tool_history', 'UPDATE')     AS can_update_history
    `;
    expect(privCheck[0]?.can_delete_tools).toBe(false);
    expect(privCheck[0]?.can_delete_allocations).toBe(false);
    expect(privCheck[0]?.can_delete_history).toBe(false);
    expect(privCheck[0]?.can_update_history).toBe(false);

    // Cross-tenant FK prevention inside PostgreSQL
    const compA = await onboardCompany('fk-a');
    const compB = await onboardCompany('fk-b');
    const toolRes = await request(app)
      .post('/api/v1/tools')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        toolName: '10 mm Carbide End Mill',
        subType: 'END_MILL',
        d1Mm: '10.000',
        flutes: 4,
        remainingLifeHours: '100.00',
      });
    expect(toolRes.status).toBe(201);
    const compAToolId = toolRes.body.data.id as string;

    await expect(
      executeTenantTransaction(compB.companyId, async (tx) =>
        tx.toolHistory.create({
          data: {
            companyId: compB.companyId,
            toolId: compAToolId,
            eventType: 'ADJUSTMENT',
            eventDate: new Date(),
            performedByEmployeeId: compB.ownerId,
            remarks: 'Cross-tenant FK attempt',
          },
        }),
      ),
    ).rejects.toThrow();

    // Verify removed /tool-instances endpoint returns 404
    const legacyRouteRes = await request(app)
      .get('/api/v1/tool-instances')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(legacyRouteRes.status).toBe(404);
  });

  it('creates independent physical tools concurrently, enforces independent life, resharpening, history, RBAC, and tenant isolation', async () => {
    const compA = await onboardCompany('ops-a');
    const compB = await onboardCompany('ops-b');
    const adminToken = await createAdminWithToken(compA.ownerToken);
    const plannerToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'tool_planner',
      fullName: 'Planner One',
    });
    const shopFloorToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'tool_operator',
      fullName: 'Operator One',
    });

    // Planner can list/read but cannot create tools; Shop Floor IC cannot read tools
    const plannerDeniedCreate = await request(app)
      .post('/api/v1/tools')
      .set('Authorization', `Bearer ${plannerToken}`)
      .send({ toolName: 'Denied Mill', subType: 'END_MILL' });
    expect(plannerDeniedCreate.status).toBe(403);

    const operatorDeniedGet = await request(app)
      .get('/api/v1/tools')
      .set('Authorization', `Bearer ${shopFloorToken}`);
    expect(operatorDeniedGet.status).toBe(403);

    // Create 3 physical 10 mm Carbide End Mills concurrently -> distinct physical records & tool codes
    const baseSpec = {
      toolName: 'Carbide End Mill',
      subType: 'END_MILL',
      d1Mm: '10.000',
      rMm: '0.000',
      flutes: 4,
      apMaxMm: '5.000',
      lReachMm: '25.000',
      d2ShankMm: '10.000',
      oalMm: '75.000',
      substrate: 'CARBIDE',
      coating: 'TIALN',
      helixDeg: '30.00',
      coolant: 'YES',
      isoGroups: ['P', 'M'],
      remainingLifeHours: '100.00',
      toolCondition: 'NEW',
    };

    const [t1Res, t2Res, t3Res] = await Promise.all([
      request(app)
        .post('/api/v1/tools')
        .set('Authorization', `Bearer ${compA.ownerToken}`)
        .send({ ...baseSpec, serialNumber: 'EM-001', remainingLifeHours: '10.00' }),
      request(app)
        .post('/api/v1/tools')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ ...baseSpec, serialNumber: 'EM-002', remainingLifeHours: '100.00' }),
      request(app)
        .post('/api/v1/tools')
        .set('Authorization', `Bearer ${compA.ownerToken}`)
        .send({ ...baseSpec, serialNumber: 'EM-003', remainingLifeHours: '72.00' }),
    ]);
    expect(t1Res.status).toBe(201);
    expect(t2Res.status).toBe(201);
    expect(t3Res.status).toBe(201);

    const codes = new Set([
      t1Res.body.data.toolCode,
      t2Res.body.data.toolCode,
      t3Res.body.data.toolCode,
    ]);
    expect(codes).toEqual(new Set(['TOOL-000001', 'TOOL-000002', 'TOOL-000003']));

    const tool1Id = t1Res.body.data.id as string;
    const tool2Id = t2Res.body.data.id as string;
    const tool3Id = t3Res.body.data.id as string;

    // Duplicate serialNumber (case-insensitive) within same company -> 409
    const dupSerialRes = await request(app)
      .post('/api/v1/tools')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...baseSpec, serialNumber: 'em-001' });
    expect(dupSerialRes.status).toBe(409);

    // Same serialNumber in Company B is allowed
    const compBSameSerial = await request(app)
      .post('/api/v1/tools')
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({ ...baseSpec, serialNumber: 'EM-001' });
    expect(compBSameSerial.status).toBe(201);
    expect(compBSameSerial.body.data.toolCode).toBe('TOOL-000001');

    // Update T1 metadata only
    const patchT1 = await request(app)
      .patch(`/api/v1/tools/${tool1Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'Assigned to VMC cell 2' });
    expect(patchT1.status).toBe(200);
    expect(patchT1.body.data.notes).toBe('Assigned to VMC cell 2');

    // Concurrent consumption race on Tool 1 (10.00h remaining): two parallel 6.00h draws -> one succeeds (4.00h left), one 409
    const [raceA, raceB] = await Promise.all([
      request(app)
        .post(`/api/v1/tools/${tool1Id}/life/consume`)
        .set('Authorization', `Bearer ${compA.ownerToken}`)
        .send({ actualUsageHours: '6.00', remarks: 'Concurrent pass A' }),
      request(app)
        .post(`/api/v1/tools/${tool1Id}/life/consume`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ actualUsageHours: '6.00', remarks: 'Concurrent pass B' }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort();
    expect(raceStatuses).toEqual([201, 409]);

    const t1AfterRace = await request(app)
      .get(`/api/v1/tools/${tool1Id}`)
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(t1AfterRace.status).toBe(200);
    expect(t1AfterRace.body.data.remainingLifeHours).toBe('4.00');

    // Verify Tool 2 and Tool 3 were completely unaffected
    const [t2Check, t3Check] = await Promise.all([
      request(app).get(`/api/v1/tools/${tool2Id}`).set('Authorization', `Bearer ${plannerToken}`),
      request(app).get(`/api/v1/tools/${tool3Id}`).set('Authorization', `Bearer ${plannerToken}`),
    ]);
    expect(t2Check.body.data.remainingLifeHours).toBe('100.00');
    expect(t3Check.body.data.remainingLifeHours).toBe('72.00');

    // Idempotent consumption via sourceId on Tool 1 (4.00 - 1.50 = 2.50)
    const eventSourceId = randomUUID();
    const firstConsume = await request(app)
      .post(`/api/v1/tools/${tool1Id}/life/consume`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        actualUsageHours: '1.50',
        remarks: 'Op #2 finishing',
        sourceId: eventSourceId,
      });
    expect(firstConsume.status).toBe(201);
    expect(firstConsume.body.data.tool.remainingLifeHours).toBe('2.50');

    const replayConsume = await request(app)
      .post(`/api/v1/tools/${tool1Id}/life/consume`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        actualUsageHours: '1.50',
        remarks: 'Op #2 finishing replay',
        sourceId: eventSourceId,
      });
    expect(replayConsume.status).toBe(409);

    // Manual life adjustment (INCREASE +2.50 -> 5.00)
    const adjustRes = await request(app)
      .post(`/api/v1/tools/${tool1Id}/life/adjustments`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        adjustmentType: 'INCREASE',
        adjustmentHours: '2.50',
        remarks: 'Inspection correction',
      });
    expect(adjustRes.status).toBe(201);
    expect(adjustRes.body.data.tool.remainingLifeHours).toBe('5.00');

    // Filter by subType, isoGroup, and low life (Tool 1 = 5.00h <= 10.00 threshold)
    const filteredList = await request(app)
      .get('/api/v1/tools?subType=END_MILL&isoGroup=M&lifeStatus=LOW&lowLifeHoursThreshold=10')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(filteredList.status).toBe(200);
    expect(filteredList.body.data).toHaveLength(1);
    expect(filteredList.body.data[0].id).toBe(tool1Id);

    // Condition & Status workflow + Resharpening restoring 45.00h (5.00 -> 50.00) and marking AVAILABLE
    const condRes = await request(app)
      .patch(`/api/v1/tools/${tool1Id}/condition`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ toolCondition: 'USED', remarks: 'Edge wear observed' });
    expect(condRes.status).toBe(200);
    expect(condRes.body.data.toolCondition).toBe('USED');

    const statusRes = await request(app)
      .patch(`/api/v1/tools/${tool1Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'UNDER_RESHARPENING', remarks: 'Sent to tool room for regrind' });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.status).toBe('UNDER_RESHARPENING');

    const resharpRes = await request(app)
      .post(`/api/v1/tools/${tool1Id}/resharpening`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        serviceType: 'RESHARPENING',
        serviceDate: '2026-11-28',
        serviceProvider: 'Precision Tool Room',
        cost: '500.00',
        currencyCode: 'INR',
        lifeRestoredHours: '45.00',
        markAvailable: true,
        remarks: 'Flute regrind completed',
      });
    expect(resharpRes.status).toBe(201);
    expect(resharpRes.body.data.tool.toolCondition).toBe('RESHARPENED');
    expect(resharpRes.body.data.tool.status).toBe('AVAILABLE');
    expect(resharpRes.body.data.tool.remainingLifeHours).toBe('50.00');

    // Life history, resharpening history, and unified tool history
    const [lifeHistory, resharpHistory, unifiedHistory] = await Promise.all([
      request(app)
        .get(`/api/v1/tools/${tool1Id}/life/history?limit=50`)
        .set('Authorization', `Bearer ${plannerToken}`),
      request(app)
        .get(`/api/v1/tools/${tool1Id}/resharpening-history?limit=50`)
        .set('Authorization', `Bearer ${plannerToken}`),
      request(app)
        .get(`/api/v1/tools/${tool1Id}/history?limit=50`)
        .set('Authorization', `Bearer ${plannerToken}`),
    ]);

    expect(lifeHistory.status).toBe(200);
    expect(lifeHistory.body.data.length).toBeGreaterThanOrEqual(5);

    expect(resharpHistory.status).toBe(200);
    expect(resharpHistory.body.data).toHaveLength(1);
    expect(resharpHistory.body.data[0].eventType).toBe('RESHARPENING');

    expect(unifiedHistory.status).toBe(200);
    const eventTypes = new Set(
      unifiedHistory.body.data.map((e: { eventType: string }) => e.eventType),
    );
    expect(eventTypes).toEqual(
      new Set([
        'REGISTRATION',
        'CONSUMPTION',
        'ADJUSTMENT',
        'CONDITION_CHANGE',
        'STATUS_CHANGE',
        'RESHARPENING',
      ]),
    );

    // Retire Tool 3 (soft archive)
    const retireRes = await request(app)
      .delete(`/api/v1/tools/${tool3Id}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(retireRes.status).toBe(200);

    const activeList = await request(app)
      .get('/api/v1/tools')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(activeList.status).toBe(200);
    expect(activeList.body.data.some((t: { id: string }) => t.id === tool3Id)).toBe(false);

    // Cross-tenant GET/PATCH/consume returns 404 for Comp B
    const foreignGet = await request(app)
      .get(`/api/v1/tools/${tool1Id}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(foreignGet.status).toBe(404);

    const foreignConsume = await request(app)
      .post(`/api/v1/tools/${tool1Id}/life/consume`)
      .set('Authorization', `Bearer ${compB.ownerToken}`)
      .send({ actualUsageHours: '1.00', remarks: 'Cross-tenant attempt' });
    expect(foreignConsume.status).toBe(404);
  });
});
