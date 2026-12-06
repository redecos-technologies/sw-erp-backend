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

describe('GST Lookup Cache & Shift Management — Live PostgreSQL & Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `gs-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `gs-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerGsPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Shift & GST Shop ${label} ${suffix}`,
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

  async function createAdminWithToken(ownerToken: string) {
    const email = `gs-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminGsPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'GS Admin',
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
    const password = 'EmployeeGsPass1!';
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
          await migratorPool.query('DELETE FROM public.shift_schedules WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.shift_weekly_template_slots WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.shift_definitions WHERE company_id = $1::uuid', [cid]);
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

  it('enforces FORCE RLS, DELETE revocation, seeded permissions, transactional GST cache + tenant isolation', async () => {
    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('gst_cache', 'shift_definitions', 'shift_weekly_template_slots', 'shift_schedules')
      ORDER BY relname
    `;
    expect(rlsMeta).toHaveLength(4);
    for (const row of rlsMeta) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const delPriv = await systemPrisma.$queryRaw<
      Array<{ tbl: string; can_delete: boolean }>
    >`
      SELECT tbl, has_table_privilege('sw_erp_app', 'public.' || tbl, 'DELETE') AS can_delete
      FROM unnest(ARRAY['gst_cache', 'shift_definitions', 'shift_weekly_template_slots', 'shift_schedules']) AS tbl
      ORDER BY tbl
    `;
    for (const row of delPriv) {
      expect(row.can_delete).toBe(false);
    }

    const perms = await systemPrisma.$queryRaw<
      Array<{ key: string; role_ids: number[] }>
    >`
      SELECT p.key, array_agg(rp.role_id::int ORDER BY rp.role_id) AS role_ids
      FROM public.permissions p
      JOIN public.role_permissions rp ON rp.permission_id = p.id
      WHERE p.key IN ('gst:lookup', 'shift:read', 'shift:manage')
      GROUP BY p.key
      ORDER BY p.key
    `;
    expect(perms).toEqual([
      { key: 'gst:lookup', role_ids: [1, 2] },
      { key: 'shift:manage', role_ids: [2] },
      { key: 'shift:read', role_ids: [1, 2] },
    ]);

    const compA = await onboardCompany('gst-a');
    const compB = await onboardCompany('gst-b');

    // Unauthenticated GST lookup is blocked (401)
    const unauthRes = await request(app).get('/api/v1/gst/lookup/29AABCA1234F1Z5');
    expect(unauthRes.status).toBe(401);

    // Invalid GSTIN returns 422 validation error
    const badGstinRes = await request(app)
      .get('/api/v1/gst/lookup/INVALIDGST')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(badGstinRes.status).toBe(422);

    // Cache miss before customer creation
    const missRes = await request(app)
      .get('/api/v1/gst/lookup/29aabca1234f1z5')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(missRes.status).toBe(200);
    expect(missRes.body.data.found).toBe(false);
    expect(missRes.body.data.normalizedGstin).toBe('29AABCA1234F1Z5');

    // Creating a customer with GSTIN saves both Customer and MANUAL/UNVERIFIED gst_cache transactionally
    const custCreateRes = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        customerName: 'Apex Aerospace Components Pvt Ltd',
        displayName: 'Apex Aerospace',
        gstin: '29aabca1234f1z5',
        billingAddress: {
          addressLine1: 'Plot 14, Peenya',
          city: 'Bengaluru',
          state: 'Karnataka',
          stateCode: '29',
          postalCode: '560058',
        },
      });
    expect(custCreateRes.status).toBe(201);

    // Cache hit for Tenant A
    const hitRes = await request(app)
      .get('/api/v1/gst/lookup/29AABCA1234F1Z5')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(hitRes.status).toBe(200);
    expect(hitRes.body.data.found).toBe(true);
    expect(hitRes.body.data.record.legalName).toBe('Apex Aerospace Components Pvt Ltd');
    expect(hitRes.body.data.record.source).toBe('MANUAL');
    expect(hitRes.body.data.record.verificationStatus).toBe('UNVERIFIED');
    expect(hitRes.body.data.record.state).toBe('Karnataka');

    // Tenant B sees a cache MISS for Tenant A's manually entered GSTIN (strict tenant isolation!)
    const crossTenantMiss = await request(app)
      .get('/api/v1/gst/lookup/29AABCA1234F1Z5')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(crossTenantMiss.status).toBe(200);
    expect(crossTenantMiss.body.data.found).toBe(false);

    // Transactional rollback test: force customer/cache failure inside executeTenantTransaction -> zero orphan customer rows
    const testRollbackGstin = '27AABCR9999D1Z2';
    await expect(
      executeTenantTransaction(compA.companyId, async (tx) => {
        await tx.customer.create({
          data: {
            companyId: compA.companyId,
            customerCode: 'CUST-999901',
            customerName: 'Rollback Check Co',
            gstin: testRollbackGstin,
            createdById: compA.ownerId,
            updatedById: compA.ownerId,
          },
        });
        // Violate gst_cache state_code check constraint ('BAD' fails ^[0-9]{2}$) inside same transaction
        await tx.gstCache.create({
          data: {
            companyId: compA.companyId,
            gstin: testRollbackGstin,
            legalName: 'Rollback Check Co',
            stateCode: 'BAD',
          },
        });
      }),
    ).rejects.toThrow();

    const orphanCustomer = await executeTenantTransaction(compA.companyId, (tx) =>
      tx.customer.findFirst({ where: { companyId: compA.companyId, gstin: testRollbackGstin } }),
    );
    expect(orphanCustomer).toBeNull();
  });

  it('supports shift definitions, overnight shifts, historical snapshot preservation, weekly/weekend templates, overrides, timeline & RBAC', async () => {
    const compA = await onboardCompany('shf-a');
    const compB = await onboardCompany('shf-b');
    const adminToken = await createAdminWithToken(compA.ownerToken);

    const plannerToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'shf_planner',
      fullName: 'Planner Shf',
    });

    // Owner cannot create shift definitions (403); Planner cannot read (403)
    const ownerCreateDeny = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ shiftCode: 'MORN', shiftName: 'Morning', startTime: '06:00', endTime: '14:00' });
    expect(ownerCreateDeny.status).toBe(403);

    const plannerReadDeny = await request(app)
      .get('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${plannerToken}`);
    expect(plannerReadDeny.status).toBe(403);

    // Admin creates Morning (06:00-14:00), Evening (14:00-22:00), Night (22:00-06:00 overnight), and Weekend Day (08:00-16:00)
    const morningRes = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shiftCode: 'MORN',
        shiftName: 'Morning Shift',
        startTime: '06:00',
        endTime: '14:00',
        colorHex: '#2563EB',
      });
    expect(morningRes.status).toBe(201);
    expect(morningRes.body.data.isOvernight).toBe(false);
    expect(morningRes.body.data.durationMinutes).toBe(480);

    const eveningRes = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shiftCode: 'EVEN',
        shiftName: 'Evening Shift',
        startTime: '14:00',
        endTime: '22:00',
        colorHex: '#0EA5E9',
      });
    expect(eveningRes.status).toBe(201);

    const nightRes = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shiftCode: 'NIGHT',
        shiftName: 'Night Shift',
        startTime: '22:00',
        endTime: '06:00',
        colorHex: '#7C3AED',
      });
    expect(nightRes.status).toBe(201);
    expect(nightRes.body.data.isOvernight).toBe(true);
    expect(nightRes.body.data.durationMinutes).toBe(480);

    const weekendRes = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shiftCode: 'WKND',
        shiftName: 'Weekend Shift',
        startTime: '08:00',
        endTime: '16:00',
        colorHex: '#10B981',
      });
    expect(weekendRes.status).toBe(201);

    const mornId = morningRes.body.data.id as string;
    const evenId = eveningRes.body.data.id as string;
    const nightId = nightRes.body.data.id as string;
    const wkndId = weekendRes.body.data.id as string;

    // Configure Weekly Template: Mon-Fri = Morning+Evening+Night; Sat = Weekend Shift; Sun = Unscheduled
    const tplRes = await request(app)
      .put('/api/v1/shifts/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        templateName: 'DEFAULT',
        days: [
          { dayOfWeek: 0, shiftDefinitionIds: [] },
          { dayOfWeek: 1, shiftDefinitionIds: [mornId, evenId, nightId] },
          { dayOfWeek: 2, shiftDefinitionIds: [mornId, evenId, nightId] },
          { dayOfWeek: 3, shiftDefinitionIds: [mornId, evenId, nightId] },
          { dayOfWeek: 4, shiftDefinitionIds: [mornId, evenId, nightId] },
          { dayOfWeek: 5, shiftDefinitionIds: [mornId, evenId, nightId] },
          { dayOfWeek: 6, shiftDefinitionIds: [wkndId] },
        ],
      });
    expect(tplRes.status).toBe(200);

    // Apply template to a week (Mon 2026-12-07 .. Sun 2026-12-13)
    const applyRes = await request(app)
      .post('/api/v1/shifts/templates/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        templateName: 'DEFAULT',
        startDate: '2026-12-07',
        endDate: '2026-12-13',
      });
    expect(applyRes.status).toBe(200);
    // Sunday 2026-12-13 has 0 shifts (unscheduled)
    const sundaySummary = (applyRes.body.data.days as Array<{ date: string; isUnscheduled: boolean }>).find(
      (d) => d.date === '2026-12-13',
    );
    expect(sundaySummary?.isUnscheduled).toBe(true);

    // Individual date override on Wed 2026-12-09 (use Weekend shift only instead of 3 shifts)
    const overrideRes = await request(app)
      .put('/api/v1/shifts/schedules/override')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        date: '2026-12-09',
        shiftDefinitionIds: [wkndId],
        notes: 'Maintenance half-day',
      });
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body.data.hasOverride).toBe(true);
    expect(overrideRes.body.data.shifts).toHaveLength(1);
    expect(overrideRes.body.data.shifts[0].shiftCode).toBe('WKND');

    // Adjacent day Thu 2026-12-10 keeps all 3 shifts untouched
    const weekCheck = await request(app)
      .get('/api/v1/shifts/schedules?startDate=2026-12-07&endDate=2026-12-13')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(weekCheck.status).toBe(200);
    const thuSummary = (weekCheck.body.data.days as Array<{ date: string; shifts: unknown[] }>).find(
      (d) => d.date === '2026-12-10',
    );
    expect(thuSummary?.shifts).toHaveLength(3);

    // Edit Morning Shift definition (06:00-14:00 -> 07:00-15:00) and verify existing schedule snapshots remain 06:00-14:00!
    const editDefRes = await request(app)
      .patch(`/api/v1/shifts/definitions/${mornId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startTime: '07:00', endTime: '15:00' });
    expect(editDefRes.status).toBe(200);

    // Machine Timeline for Tue 2026-12-08 includes overnight carry-over 00:00-06:00 from Mon Night Shift + 06:00-14:00 historical snapshot!
    const timelineRes = await request(app)
      .get('/api/v1/shifts/timeline?date=2026-12-08')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(timelineRes.status).toBe(200);
    expect(timelineRes.body.data.hasScheduledShifts).toBe(true);
    const carrySeg = timelineRes.body.data.segments.find(
      (s: { isOvernightCarryOver: boolean }) => s.isOvernightCarryOver,
    );
    expect(carrySeg).toBeTruthy();
    expect(carrySeg.startTime).toBe('00:00');
    expect(carrySeg.endTime).toBe('06:00');
    const morningSeg = timelineRes.body.data.segments.find(
      (s: { shiftCode: string | null }) => s.shiftCode === 'MORN',
    );
    expect(morningSeg.startTime).toBe('06:00');
    expect(morningSeg.endTime).toBe('14:00');

    // Timeline for unscheduled Sun 2026-12-13 returns explicit Unscheduled full-day segment
    const unschedTimeline = await request(app)
      .get('/api/v1/shifts/timeline?date=2026-12-13')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(unschedTimeline.status).toBe(200);
    expect(unschedTimeline.body.data.hasScheduledShifts).toBe(false);
    expect(unschedTimeline.body.data.segments[0].isUnscheduled).toBe(true);

    // Tenant B sees empty shift definitions (tenant isolation)
    const compBDefs = await request(app)
      .get('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(compBDefs.status).toBe(200);
    expect(compBDefs.body.data).toHaveLength(0);
  });

  it('preserves explicit empty-day Unscheduled overrides when reapplying templates with preserveOverrides=true and replaces cleanly when preserveOverrides=false', async () => {
    const compA = await onboardCompany('empty-ov');
    const adminToken = await createAdminWithToken(compA.ownerToken);

    const mornRes = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shiftCode: 'DAY',
        shiftName: 'Day Shift',
        startTime: '06:00',
        endTime: '14:00',
        colorHex: '#2563EB',
      });
    expect(mornRes.status).toBe(201);

    const wkndRes = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        shiftCode: 'SUNSP',
        shiftName: 'Sunday Special',
        startTime: '08:00',
        endTime: '16:00',
        colorHex: '#D97706',
      });
    expect(wkndRes.status).toBe(201);

    const dayId = mornRes.body.data.id as string;
    const sunId = wkndRes.body.data.id as string;

    // 1. Create a weekly schedule template INCLUDING Sunday scheduled
    const tplRes = await request(app)
      .put('/api/v1/shifts/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        templateName: 'DEFAULT',
        days: [
          { dayOfWeek: 0, shiftDefinitionIds: [sunId] }, // Sunday scheduled by template
          { dayOfWeek: 1, shiftDefinitionIds: [dayId] },
          { dayOfWeek: 2, shiftDefinitionIds: [dayId] },
          { dayOfWeek: 3, shiftDefinitionIds: [dayId] },
          { dayOfWeek: 4, shiftDefinitionIds: [dayId] },
          { dayOfWeek: 5, shiftDefinitionIds: [dayId] },
          { dayOfWeek: 6, shiftDefinitionIds: [sunId] },
        ],
      });
    expect(tplRes.status).toBe(200);

    // Apply weekly template to Mon 2026-12-14 .. Sun 2026-12-20
    const initialApply = await request(app)
      .post('/api/v1/shifts/templates/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        templateName: 'DEFAULT',
        startDate: '2026-12-14',
        endDate: '2026-12-20',
      });
    expect(initialApply.status).toBe(200);
    const initialSun = (initialApply.body.data.days as Array<{ date: string; isUnscheduled: boolean; hasOverride: boolean; shifts: Array<{ shiftCode: string }> }>).find(
      (d) => d.date === '2026-12-20',
    );
    expect(initialSun?.isUnscheduled).toBe(false);
    expect(initialSun?.hasOverride).toBe(false);
    expect(initialSun?.shifts.map((s) => s.shiftCode)).toEqual(['SUNSP']);

    // 2. Override scheduled Sunday 2026-12-20 to Unscheduled (empty shiftDefinitionIds)
    const emptyOverrideRes = await request(app)
      .put('/api/v1/shifts/schedules/override')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        date: '2026-12-20',
        shiftDefinitionIds: [],
        notes: 'Sunday plant shutoff',
      });
    expect(emptyOverrideRes.status).toBe(200);
    expect(emptyOverrideRes.body.data.hasOverride).toBe(true);
    expect(emptyOverrideRes.body.data.isUnscheduled).toBe(true);
    expect(emptyOverrideRes.body.data.shifts).toEqual([]);

    // 6a. Add a normal date override on Wednesday 2026-12-16
    const wedOverrideRes = await request(app)
      .put('/api/v1/shifts/schedules/override')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        date: '2026-12-16',
        shiftDefinitionIds: [sunId],
        notes: 'Mid-week calibration shift',
      });
    expect(wedOverrideRes.status).toBe(200);
    expect(wedOverrideRes.body.data.hasOverride).toBe(true);
    expect(wedOverrideRes.body.data.shifts.map((s: { shiftCode: string }) => s.shiftCode)).toEqual(['SUNSP']);

    // 3. Reapply weekly template with preserveOverrides=true
    const preserveApply = await request(app)
      .post('/api/v1/shifts/templates/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        templateName: 'DEFAULT',
        startDate: '2026-12-14',
        endDate: '2026-12-20',
        preserveOverrides: true,
      });
    expect(preserveApply.status).toBe(200);
    const preservedDays = preserveApply.body.data.days as Array<{
      date: string;
      hasOverride: boolean;
      isUnscheduled: boolean;
      shifts: Array<{ shiftCode: string }>;
    }>;

    // 4. Confirm Sunday remains Unscheduled and flagged as override
    const preservedSun = preservedDays.find((d) => d.date === '2026-12-20');
    expect(preservedSun?.hasOverride).toBe(true);
    expect(preservedSun?.isUnscheduled).toBe(true);
    expect(preservedSun?.shifts).toEqual([]);

    // 6b. Confirm normal date override on Wednesday is also preserved
    const preservedWed = preservedDays.find((d) => d.date === '2026-12-16');
    expect(preservedWed?.hasOverride).toBe(true);
    expect(preservedWed?.isUnscheduled).toBe(false);
    expect(preservedWed?.shifts.map((s) => s.shiftCode)).toEqual(['SUNSP']);

    // 5. Confirm non-overridden dates (Mon & Thu) receive weekly template cleanly
    const mon = preservedDays.find((d) => d.date === '2026-12-14');
    const thu = preservedDays.find((d) => d.date === '2026-12-17');
    expect(mon?.hasOverride).toBe(false);
    expect(mon?.shifts.map((s) => s.shiftCode)).toEqual(['DAY']);
    expect(thu?.hasOverride).toBe(false);
    expect(thu?.shifts.map((s) => s.shiftCode)).toEqual(['DAY']);

    // Verify timeline for explicit Unscheduled Sunday returns Unscheduled bands
    const sunTimelineRes = await request(app)
      .get('/api/v1/shifts/timeline?date=2026-12-20')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(sunTimelineRes.status).toBe(200);
    expect(sunTimelineRes.body.data.hasScheduledShifts).toBe(false);
    expect(sunTimelineRes.body.data.segments[0].isUnscheduled).toBe(true);

    // 7. Reapply with preserveOverrides=false -> replaces both empty-day & scheduled overrides
    const forceApply = await request(app)
      .post('/api/v1/shifts/templates/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        templateName: 'DEFAULT',
        startDate: '2026-12-14',
        endDate: '2026-12-20',
        preserveOverrides: false,
      });
    expect(forceApply.status).toBe(200);
    const forcedDays = forceApply.body.data.days as Array<{
      date: string;
      hasOverride: boolean;
      isUnscheduled: boolean;
      shifts: Array<{ shiftCode: string }>;
    }>;

    const replacedSun = forcedDays.find((d) => d.date === '2026-12-20');
    const replacedWed = forcedDays.find((d) => d.date === '2026-12-16');
    expect(replacedSun?.hasOverride).toBe(false);
    expect(replacedSun?.isUnscheduled).toBe(false);
    expect(replacedSun?.shifts.map((s) => s.shiftCode)).toEqual(['SUNSP']);
    expect(replacedWed?.hasOverride).toBe(false);
    expect(replacedWed?.shifts.map((s) => s.shiftCode)).toEqual(['DAY']);
  });
});
