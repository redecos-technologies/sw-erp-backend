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

describe('Global Timezone & UTC Timestamp Standard — Live PostgreSQL & API Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompanyWithTimezone(label: string, timezone?: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `tz-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `tz-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerTzPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Timezone Test ${label} ${suffix}`,
        companySlug,
        fullName: `Owner ${label}`,
        email: ownerEmail,
        password: ownerPassword,
        ...(timezone ? { timezone } : {}),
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
      company: regRes.body.data.company as { id: string; timezone: string },
      ownerToken: verifyRes.body.data.accessToken as string,
      ownerId: verifyRes.body.data.user.id as string,
    };
  }

  async function createAdminWithToken(ownerToken: string): Promise<string> {
    const email = `tz-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminTzPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Timezone Admin',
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
            'DELETE FROM public.shift_schedules WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.shift_weekly_template_slots WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query(
            'DELETE FROM public.shift_definitions WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.tool_history WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query('DELETE FROM public.tools WHERE company_id = $1::uuid', [cid]);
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

  it('verifies PostgreSQL schema uses TIMESTAMPTZ(3) for event timestamps, preserves DATE/TIME columns, and applied migration cleanly', async () => {
    const naiveTimestampCols = await systemPrisma.$queryRaw<
      Array<{ table_name: string; column_name: string; data_type: string }>
    >`
      SELECT table_name, column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND data_type = 'timestamp without time zone'
    `;
    expect(naiveTimestampCols).toEqual([]);

    const sampleEventCols = await systemPrisma.$queryRaw<
      Array<{ table_name: string; column_name: string; data_type: string; datetime_precision: number | null }>
    >`
      SELECT table_name, column_name, data_type, datetime_precision
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'companies' AND column_name IN ('created_at', 'updated_at'))
          OR (table_name = 'production_plan_revisions' AND column_name IN ('released_at', 'cancelled_at', 'created_at'))
          OR (table_name = 'production_batches' AND column_name IN ('created_at', 'updated_at'))
          OR (table_name = 'production_plan_audit_events' AND column_name = 'created_at')
          OR (table_name = 'machine_maintenance_records' AND column_name IN ('started_at', 'completed_at', 'reported_at'))
        )
      ORDER BY table_name, column_name
    `;
    expect(sampleEventCols.length).toBeGreaterThanOrEqual(10);
    for (const col of sampleEventCols) {
      expect(col.data_type).toBe('timestamp with time zone');
      expect(Number(col.datetime_precision)).toBe(3);
    }

    const preservedDateCols = await systemPrisma.$queryRaw<
      Array<{ table_name: string; column_name: string; data_type: string }>
    >`
      SELECT table_name, column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'work_orders' AND column_name IN ('customer_po_date', 'order_date'))
          OR (table_name = 'work_order_parts' AND column_name = 'due_date')
          OR (table_name = 'qc_submissions' AND column_name = 'submission_date')
          OR (table_name = 'shift_schedules' AND column_name = 'schedule_date')
          OR (table_name = 'machines' AND column_name IN ('purchase_date', 'install_date', 'warranty_start', 'warranty_end'))
        )
    `;
    expect(preservedDateCols.length).toBe(9);
    for (const col of preservedDateCols) {
      expect(col.data_type).toBe('date');
    }

    const migrationRows = await systemPrisma.$queryRaw<
      Array<{ migration_name: string; rolled_back_at: Date | null; finished_at: Date | null }>
    >`
      SELECT migration_name, rolled_back_at, finished_at
      FROM "_prisma_migrations"
      WHERE migration_name = '20261209120000_global_timezone_standard'
    `;
    expect(migrationRows).toHaveLength(1);
    expect(migrationRows[0]?.rolled_back_at).toBeNull();
    expect(migrationRows[0]?.finished_at).not.toBeNull();
  });

  it('enforces company IANA validation, user preference fallback, cross-tenant isolation, TIMESTAMPTZ offset normalization, and DST-safe shift resolution', async () => {
    // Reject non-IANA company timezone on onboarding
    const badReg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: 'Bad Offset Co',
        companySlug: `bad-tz-${randomUUID().slice(0, 6)}`,
        fullName: 'Bad Owner',
        email: `bad-tz-${randomUUID().slice(0, 6)}@example.com`,
        password: 'BadTzPassword1!',
        timezone: '+05:30',
      });
    expect(badReg.status).toBe(422);

    // Company A configures America/New_York; Company B defaults to Asia/Kolkata
    const compA = await onboardCompanyWithTimezone('us', 'America/New_York');
    const compB = await onboardCompanyWithTimezone('in');
    expect(compA.company.timezone).toBe('America/New_York');
    expect(compB.company.timezone).toBe('Asia/Kolkata');

    // Verify GET /users/me/preferences defaults and company fallback
    const prefA0 = await request(app)
      .get('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(prefA0.status).toBe(200);
    expect(prefA0.body.data).toEqual({
      userId: compA.ownerId,
      timezone: null,
      timeFormat: '24h',
      companyTimezone: 'America/New_York',
      effectiveTimezone: 'America/New_York',
    });

    // Reject invalid user timezone and reject spoofed companyId
    const badPrefTz = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ timezone: 'EST' });
    expect(badPrefTz.status).toBe(422);

    const spoofPref = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ timezone: 'Europe/London', companyId: compB.companyId });
    expect(spoofPref.status).toBe(422);

    // Valid personal override + timeFormat update in Company A
    const prefA1 = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ timezone: 'Europe/London', timeFormat: '12h' });
    expect(prefA1.status).toBe(200);
    expect(prefA1.body.data).toEqual({
      userId: compA.ownerId,
      timezone: 'Europe/London',
      timeFormat: '12h',
      companyTimezone: 'America/New_York',
      effectiveTimezone: 'Europe/London',
    });

    // Company B remains completely isolated (Asia/Kolkata, 24h)
    const prefB0 = await request(app)
      .get('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(prefB0.status).toBe(200);
    expect(prefB0.body.data).toEqual({
      userId: compB.ownerId,
      timezone: null,
      timeFormat: '24h',
      companyTimezone: 'Asia/Kolkata',
      effectiveTimezone: 'Asia/Kolkata',
    });

    // Reset Company A user override back to null -> effectiveTimezone falls back to company timezone
    const prefA2 = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ timezone: null });
    expect(prefA2.status).toBe(200);
    expect(prefA2.body.data.effectiveTimezone).toBe('America/New_York');

    // Create Admin in Company A to test Machine Maintenance TIMESTAMPTZ round-trip & Shift DST timeline
    const adminAToken = await createAdminWithToken(compA.ownerToken);

    const machineRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        machineCode: `TZ-${randomUUID().slice(0, 4).toUpperCase()}`,
        machineName: 'TZ Precision Mill',
        machineSubtype: 'VMC',
        manufacturer: 'Haas',
        model: 'VF-2SS',
        shopFloorBay: 'Bay 1',
        operationalStatus: 'ACTIVE',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 762,
        yTravelMm: 406,
        zTravelMm: 508,
        maxWorkpieceWeightKg: 1000,
        maxSpindleRpm: 12000,
        spindlePowerKw: 22.4,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        controllerBrand: 'HAAS',
        controllerModel: 'NGC',
        hourlyRate: 1000,
        purchaseDate: '2026-01-15',
      });
    expect(machineRes.status).toBe(201);
    const machineId = machineRes.body.data.id as string;
    expect(machineRes.body.data.purchaseDate).toBe('2026-01-15');
    expect(machineRes.body.data.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // Reject timezone-free startedAt
    const naiveMaintRes = await request(app)
      .post(`/api/v1/machines/${machineId}/maintenance`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        maintenanceType: 'PREVENTIVE',
        title: 'Naive timestamp check',
        startedAt: '2026-12-09T10:30:00',
      });
    expect(naiveMaintRes.status).toBe(422);

    // Normalize +05:30 offset -> canonical UTC ISO-8601 Z in TIMESTAMPTZ(3)
    const offsetMaintRes = await request(app)
      .post(`/api/v1/machines/${machineId}/maintenance`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        maintenanceType: 'PREVENTIVE',
        title: 'Spindle calibration',
        startedAt: '2026-12-09T10:30:00+05:30',
        completedAt: '2026-12-09T12:15:00+05:30',
        status: 'COMPLETED',
        resolutionNotes: 'Calibrated within 0.005 mm tolerance',
        nextMaintenanceDate: '2027-06-09',
      });
    expect(offsetMaintRes.status).toBe(201);
    expect(offsetMaintRes.body.data.startedAt).toBe('2026-12-09T05:00:00.000Z');
    expect(offsetMaintRes.body.data.completedAt).toBe('2026-12-09T06:45:00.000Z');
    expect(offsetMaintRes.body.data.nextMaintenanceDate).toBe('2027-06-09');

    // Recurring local shift resolved via Company A's America/New_York timezone on 2026-03-08 (DST spring-forward)
    const shiftDefRes = await request(app)
      .post('/api/v1/shifts/definitions')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        shiftCode: 'DST-AM',
        shiftName: 'Early DST Shift',
        startTime: '00:00',
        endTime: '06:00',
        colorHex: '#0F766E',
      });
    expect(shiftDefRes.status).toBe(201);
    const shiftDefId = shiftDefRes.body.data.id as string;

    const assignRes = await request(app)
      .post('/api/v1/shifts/schedules')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        startDate: '2026-03-08',
        endDate: '2026-03-08',
        shiftDefinitionIds: [shiftDefId],
      });
    expect(assignRes.status).toBe(201);

    const timelineRes = await request(app)
      .get('/api/v1/shifts/timeline?date=2026-03-08')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(timelineRes.status).toBe(200);
    expect(timelineRes.body.data.companyTimezone).toBe('America/New_York');
    const scheduledSegments = (
      timelineRes.body.data.segments as Array<{
        isUnscheduled: boolean;
        startAtUtc?: string;
        endAtUtc?: string;
      }>
    ).filter((s) => !s.isUnscheduled);
    expect(scheduledSegments).toHaveLength(1);
    expect(scheduledSegments[0]?.startAtUtc).toBe('2026-03-08T05:00:00.000Z');
    expect(scheduledSegments[0]?.endAtUtc).toBe('2026-03-08T10:00:00.000Z');

    // Company timezone endpoint validation + cross-tenant isolation
    const badCompanyPatch = await request(app)
      .patch('/api/v1/companies/me')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ timezone: '+04:00' });
    expect(badCompanyPatch.status).toBe(422);

    const compAPatch = await request(app)
      .patch('/api/v1/companies/me')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ timezone: 'Asia/Dubai' });
    expect(compAPatch.status).toBe(200);
    expect(compAPatch.body.data.timezone).toBe('Asia/Dubai');

    const compBCheck = await request(app)
      .get('/api/v1/companies/me')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(compBCheck.status).toBe(200);
    expect(compBCheck.body.data.timezone).toBe('Asia/Kolkata');

    // Restore Company A to America/New_York and verify tool resharpening eventDate respects company timezone
    const compARestore = await request(app)
      .patch('/api/v1/companies/me')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ timezone: 'America/New_York' });
    expect(compARestore.status).toBe(200);

    const toolRes = await request(app)
      .post('/api/v1/tools')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        toolName: 'TZ Carbide Endmill',
        subType: 'END_MILL',
        d1Mm: '10.000',
        rMm: '0.000',
        apMaxMm: '22.000',
        lReachMm: '35.000',
        d2ShankMm: '10.000',
        oalMm: '75.000',
        remainingLifeHours: '12.00',
        toolCondition: 'USED',
      });
    expect(toolRes.status).toBe(201);
    const toolId = toolRes.body.data.id as string;

    const toolResharp = await request(app)
      .post(`/api/v1/tools/${toolId}/resharpening`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        serviceType: 'RESHARPENING',
        serviceDate: '2026-12-09',
        lifeRestoredHours: '10.00',
        remarks: 'Reground in NY morning window',
      });
    expect(toolResharp.status).toBe(201);
    // Midnight 2026-12-09 in America/New_York (EST UTC-5) = 2026-12-09T05:00:00.000Z
    expect(toolResharp.body.data.historyEntry.eventDate).toBe('2026-12-09T05:00:00.000Z');

    const toolHistoryQuery = await request(app)
      .get(`/api/v1/tools/${toolId}/resharpening-history?fromDate=2026-12-09&toDate=2026-12-09`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(toolHistoryQuery.status).toBe(200);
    expect(toolHistoryQuery.body.data).toHaveLength(1);
    expect(toolHistoryQuery.body.data[0].eventDate).toBe('2026-12-09T05:00:00.000Z');
  });
});
