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

describe('Dynamic Machine Filter Builder & Saved Filter Sets — Live PostgreSQL & Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompany(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `mflt-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `mflt-owner-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerFilterPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Filter Test Shop ${label} ${suffix}`,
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
    const email = `mflt-adm-${randomUUID().slice(0, 6)}@example.com`;
    const password = 'AdminFilterPass1!';
    const createRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email,
        fullName: 'Filter Admin',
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
    const password = 'EmployeeFilterPass1!';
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
        filter_sets_tbl: string | null;
        attrs_tbl: string | null;
        machines_tbl: string | null;
      }>
    >`
      SELECT
        to_regclass('public.machine_filter_sets')::text         AS filter_sets_tbl,
        to_regclass('public.machine_attribute_definitions')::text AS attrs_tbl,
        to_regclass('public.machines')::text                    AS machines_tbl
    `;
    if (!check[0]?.filter_sets_tbl || !check[0]?.attrs_tbl || !check[0]?.machines_tbl) {
      throw new Error('Machine filter schema missing. Run prisma migrate deploy first.');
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
            'DELETE FROM public.machine_filter_sets WHERE company_id = $1::uuid',
            [cid],
          );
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
          await migratorPool.query('DELETE FROM public.refresh_tokens WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query('DELETE FROM public.user_sessions WHERE company_id = $1::uuid', [
            cid,
          ]);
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

  it('verifies FORCE RLS, database indexes, and full filtering + saved filter set lifecycle with tenant isolation', async () => {
    // 1. Verify PostgreSQL FORCE RLS and indexes on machine_filter_sets & machines
    const rlsMeta = await systemPrisma.$queryRaw<
      Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('machine_filter_sets', 'machines', 'machine_attribute_definitions')
    `;
    expect(rlsMeta).toHaveLength(3);
    for (const row of rlsMeta) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const indexMeta = await systemPrisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'idx_machine_filter_sets_company_name_unique',
          'machines_coolant_types_gin_idx',
          'machines_custom_attributes_gin_idx',
          'machines_company_id_max_spindle_rpm_idx'
        )
    `;
    expect(indexMeta.map((i) => i.indexname)).toHaveLength(4);

    // 2. Onboard Company A + Admin + Planner + Shop Floor + Company B
    const compA = await onboardCompany('A');
    const compB = await onboardCompany('B');
    const adminAToken = await createAdminWithToken(compA.ownerToken);

    const plannerAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      username: 'planner_a',
      fullName: 'Planner A',
    });

    const shopFloorAToken = await createEmployeeWithToken({
      companySlug: compA.companySlug,
      ownerToken: compA.ownerToken,
      adminToken: adminAToken,
      roleId: USER_ROLES.SHOP_FLOOR_IC,
      username: 'shop_a',
      fullName: 'Shop Floor A',
    });

    // 3. Create custom attributes in Company A (NUMBER, DECIMAL, SINGLE_SELECT, MULTI_SELECT, BOOLEAN, DATE, TEXT, non-filterable)
    const rotaryDefRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Rotary Table Diameter',
        key: 'rotary_table_diameter',
        dataType: 'NUMBER',
        unit: 'mm',
        validationRules: { min: 50, max: 2000 },
        isFilterable: true,
        isVisible: true,
      });
    expect(rotaryDefRes.status).toBe(201);
    const rotaryDefId = rotaryDefRes.body.data.id as string;

    const runoutDefRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Spindle Runout',
        key: 'spindle_runout_um',
        dataType: 'DECIMAL',
        unit: 'um',
        validationRules: { min: 0.1, max: 50, decimalPrecision: 2 },
        isFilterable: true,
      });
    expect(runoutDefRes.status).toBe(201);

    const capsDefRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Special Capabilities',
        key: 'special_capabilities',
        dataType: 'MULTI_SELECT',
        options: [
          { value: 'PROBING', label: 'Probing', isActive: true },
          { value: 'TSC_70BAR', label: '70 Bar TSC', isActive: true },
          { value: 'HSC', label: 'High Speed', isActive: true },
        ],
        isFilterable: true,
      });
    expect(capsDefRes.status).toBe(201);

    const guidewayDefRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Guideway Type',
        key: 'guideway_type',
        dataType: 'SINGLE_SELECT',
        options: [
          { value: 'LINEAR', label: 'Linear', isActive: true },
          { value: 'BOX', label: 'Box Way', isActive: true },
        ],
        isFilterable: true,
      });
    expect(guidewayDefRes.status).toBe(201);

    const palletDefRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Pallet Changer',
        key: 'has_pallet_changer',
        dataType: 'BOOLEAN',
        isFilterable: true,
      });
    expect(palletDefRes.status).toBe(201);

    const calDefRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Calibration Due Date',
        key: 'calibration_due_date',
        dataType: 'DATE',
        isFilterable: true,
      });
    expect(calDefRes.status).toBe(201);

    const hiddenDefRes = await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        label: 'Internal Note',
        key: 'internal_note',
        dataType: 'TEXT',
        isFilterable: false,
      });
    expect(hiddenDefRes.status).toBe(201);

    // 4. Create 4 machines in Company A (including one numeric edge-case 900 vs 1200 & one archived) and 1 in Company B
    let filterSeq = 0;
    const createMachine = async (
      token: string,
      payload: Record<string, unknown>,
    ): Promise<string> => {
      filterSeq += 1;
      const defaults = {
        machineCode: `FLT-${String(filterSeq).padStart(3, '0')}`,
        machineSubtype: 'VMC',
        manufacturer: 'Generic CNC',
        model: 'Model X',
        operationalStatus: 'ACTIVE',
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 600,
        yTravelMm: 450,
        zTravelMm: 400,
        tableLengthMm: 700,
        tableWidthMm: 450,
        maxWorkpieceWeightKg: 500,
        maxSpindleRpm: 12000,
        spindlePowerKw: 15,
        spindleTaper: 'BT40',
        atcCapacity: 24,
        coolantTypes: ['FLOOD'],
        controllerBrand: 'FANUC',
        controllerModel: '0i-MF',
        hourlyRate: 1500,
      };
      const res = await request(app)
        .post('/api/v1/machines')
        .set('Authorization', `Bearer ${token}`)
        .send({ ...defaults, ...payload });
      expect(res.status).toBe(201);
      return res.body.data.id as string;
    };

    // M1: Matches full 5-axis precision profile (15000 RPM, 40 ATC, rotary=320, runout=1.5, TSC_70BAR+PROBING)
    const m1Id = await createMachine(compA.ownerToken, {
      machineName: 'DMG Mori DMU 50 Precision',
      machineSubtype: 'VMC',
      manufacturer: 'DMG Mori',
      model: 'DMU 50',
      operationalStatus: 'ACTIVE',
      axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
      xTravelMm: 500,
      yTravelMm: 450,
      zTravelMm: 400,
      maxSpindleRpm: 15000,
      spindlePowerKw: 18.5,
      spindleTaper: 'HSK_A63',
      atcCapacity: 40,
      coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
      controllerBrand: 'SIEMENS',
      controllerModel: '840D sl',
      hourlyRate: 2400,
      customAttributes: {
        rotary_table_diameter: 320,
        spindle_runout_um: 1.5,
        special_capabilities: ['PROBING', 'TSC_70BAR', 'HSC'],
        guideway_type: 'LINEAR',
        has_pallet_changer: true,
        calibration_due_date: '2027-06-30',
        internal_note: 'Bay 1',
      },
    });

    // M2: Almost matches M1, EXCEPT ATC capacity is 24 (< 30) and rotary_table_diameter = 900 (tests numeric vs string ordering + strict AND exclusion)
    await createMachine(compA.ownerToken, {
      machineName: 'Haas UMC 750 Compact',
      machineSubtype: 'VMC',
      manufacturer: 'Haas',
      model: 'UMC-750',
      operationalStatus: 'ACTIVE',
      axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
      maxSpindleRpm: 12000,
      atcCapacity: 24,
      coolantTypes: ['FLOOD', 'AIR_BLAST'],
      controllerBrand: 'HAAS',
      hourlyRate: 1850,
      customAttributes: {
        rotary_table_diameter: 900,
        spindle_runout_um: 3.25,
        special_capabilities: ['PROBING'],
        guideway_type: 'BOX',
        has_pallet_changer: false,
        calibration_due_date: '2026-12-31',
      },
    });

    // M3: High-rotary-table 5-axis (rotary=1200, runout=2.1), ACTIVE
    const m3Id = await createMachine(compA.ownerToken, {
      machineName: 'Makino D500 Large Rotary',
      machineSubtype: 'VMC',
      manufacturer: 'Makino',
      model: 'D500',
      operationalStatus: 'ACTIVE',
      axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
      maxSpindleRpm: 14000,
      atcCapacity: 60,
      coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'AIR_BLAST'],
      controllerBrand: 'FANUC',
      hourlyRate: 3200,
      customAttributes: {
        rotary_table_diameter: 1200,
        spindle_runout_um: 2.1,
        special_capabilities: ['PROBING', 'TSC_70BAR'],
        guideway_type: 'BOX',
        has_pallet_changer: true,
        calibration_due_date: '2027-03-15',
      },
    });

    // M4: Archived machine in Company A
    const m4Id = await createMachine(compA.ownerToken, {
      machineName: 'Legacy Archived Mill',
      machineSubtype: 'VMC',
      manufacturer: 'Mazak',
      maxSpindleRpm: 16000,
      atcCapacity: 40,
      axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
      coolantTypes: ['FLOOD'],
      customAttributes: { rotary_table_diameter: 400 },
    });
    const archiveRes = await request(app)
      .delete(`/api/v1/machines/${m4Id}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(archiveRes.status).toBe(200);

    // Company B machine that ALSO has identical specs — must NEVER appear in Company A queries
    await createMachine(compB.ownerToken, {
      machineName: 'Company B Precision Mill',
      machineSubtype: 'VMC',
      manufacturer: 'DMG Mori',
      axesConfiguration: 'FIVE_AXIS_SIMULTANEOUS',
      maxSpindleRpm: 18000,
      atcCapacity: 60,
      coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
    });

    // Test 1: Single standard field filter
    const singleStd = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        filter: {
          logic: 'AND',
          conditions: [{ source: 'STANDARD', field: 'manufacturer', operator: 'STARTS_WITH', value: 'Mak' }],
        },
      });
    expect(singleStd.status).toBe(200);
    expect(singleStd.body.data.map((m: { id: string }) => m.id)).toEqual([m3Id]);

    // Test 2 & 3 & 4 & 5: Combined 5-condition AND filter across standard + custom fields
    const combinedRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        sortBy: 'maxSpindleRpm',
        sortOrder: 'desc',
        filter: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' },
            {
              source: 'STANDARD',
              field: 'axesConfiguration',
              operator: 'IS',
              value: 'FIVE_AXIS_SIMULTANEOUS',
            },
            { source: 'STANDARD', field: 'maxSpindleRpm', operator: 'GTE', value: 12000 },
            { source: 'STANDARD', field: 'atcCapacity', operator: 'GTE', value: 30 },
            { source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GTE', value: 250 },
          ],
        },
      });
    expect(combinedRes.status).toBe(200);
    // M2 excluded because atcCapacity=24 (< 30) despite passing all other 4 conditions; M4 excluded because archived; B excluded by tenant isolation
    expect(combinedRes.body.data.map((m: { id: string }) => m.id)).toEqual([m1Id, m3Id]);
    expect(combinedRes.body.pagination.totalItems).toBe(2);

    // Test 6: Numeric comparison for custom NUMBER & DECIMAL ("1200" > 950 numerically even though "1200" < "950" lexicographically!)
    const numericCustomRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        filter: {
          logic: 'AND',
          conditions: [
            { source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GT', value: 950 },
            {
              source: 'CUSTOM',
              field: 'spindle_runout_um',
              operator: 'BETWEEN',
              value: { min: 1.0, max: 2.5 },
            },
          ],
        },
      });
    expect(numericCustomRes.status).toBe(200);
    expect(numericCustomRes.body.data.map((m: { id: string }) => m.id)).toEqual([m3Id]);

    // Test 7: Multi-select CONTAINS, CONTAINS_ANY, CONTAINS_ALL on both standard & custom fields + BOOLEAN + DATE
    const multiAllRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        filter: {
          logic: 'AND',
          conditions: [
            {
              source: 'STANDARD',
              field: 'coolantTypes',
              operator: 'CONTAINS_ALL',
              value: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
            },
            {
              source: 'CUSTOM',
              field: 'special_capabilities',
              operator: 'CONTAINS_ANY',
              value: ['HSC', 'TSC_70BAR'],
            },
            { source: 'CUSTOM', field: 'has_pallet_changer', operator: 'IS_TRUE' },
            { source: 'CUSTOM', field: 'calibration_due_date', operator: 'AFTER', value: '2027-04-01' },
          ],
        },
      });
    expect(multiAllRes.status).toBe(200);
    expect(multiAllRes.body.data.map((m: { id: string }) => m.id)).toEqual([m1Id]);

    // Test 8: Invalid field / operator / value rejection (422)
    const invalidOpRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        filter: {
          logic: 'AND',
          conditions: [{ source: 'STANDARD', field: 'maxSpindleRpm', operator: 'CONTAINS', value: '12' }],
        },
      });
    expect(invalidOpRes.status).toBe(422);

    const nonFilterableAttrRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        filter: {
          logic: 'AND',
          conditions: [{ source: 'CUSTOM', field: 'internal_note', operator: 'CONTAINS', value: 'Bay' }],
        },
      });
    expect(nonFilterableAttrRes.status).toBe(422);

    // RBAC: Shop Floor denied; Planner allowed to filter, list, and manage saved filter sets
    const shopFilterRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${shopFloorAToken}`)
      .send({});
    expect(shopFilterRes.status).toBe(403);

    const shopSaveRes = await request(app)
      .post('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${shopFloorAToken}`)
      .send({
        name: 'Shop Floor Try Save',
        filterConfig: {
          logic: 'AND',
          conditions: [{ source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' }],
        },
      });
    expect(shopSaveRes.status).toBe(403);

    const plannerSaveRes = await request(app)
      .post('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        name: 'Planner Saved Filter',
        filterConfig: {
          logic: 'AND',
          conditions: [{ source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' }],
        },
      });
    expect(plannerSaveRes.status).toBe(201);
    const plannerFsId = plannerSaveRes.body.data.id as string;

    const plannerPatchRes = await request(app)
      .patch(`/api/v1/machine-filter-sets/${plannerFsId}`)
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ name: 'Planner Saved Filter Updated' });
    expect(plannerPatchRes.status).toBe(200);

    const plannerDeleteRes = await request(app)
      .delete(`/api/v1/machine-filter-sets/${plannerFsId}`)
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(plannerDeleteRes.status).toBe(200);

    // Test 10: Save, Load, Edit, Duplicate, Delete Filter Set
    const createFsRes = await request(app)
      .post('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        name: 'Precision 5-Axis Machines',
        description: 'High speed 5-axis centres with rotary table >= 250mm',
        filterConfig: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' },
            {
              source: 'STANDARD',
              field: 'axesConfiguration',
              operator: 'IS',
              value: 'FIVE_AXIS_SIMULTANEOUS',
            },
            { source: 'STANDARD', field: 'maxSpindleRpm', operator: 'GTE', value: 12000 },
            { source: 'STANDARD', field: 'atcCapacity', operator: 'GTE', value: 30 },
            { source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GTE', value: 250 },
          ],
        },
      });
    expect(createFsRes.status).toBe(201);
    const fsId = createFsRes.body.data.id as string;

    // Duplicate case-insensitive name rejected with 409
    const dupNameRes = await request(app)
      .post('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        name: 'precision 5-axis machines',
        filterConfig: createFsRes.body.data.filterConfig,
      });
    expect(dupNameRes.status).toBe(409);

    // Planner can list & apply saved filter set
    const plannerListFs = await request(app)
      .get('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${plannerAToken}`);
    expect(plannerListFs.status).toBe(200);
    expect(plannerListFs.body.data.map((s: { id: string }) => s.id)).toEqual([fsId]);

    // Test 11: Company B cannot see or load Company A's saved filter set (404 / empty list)
    const compBListFs = await request(app)
      .get('/api/v1/machine-filter-sets')
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(compBListFs.status).toBe(200);
    expect(compBListFs.body.data).toEqual([]);

    const compBGetFs = await request(app)
      .get(`/api/v1/machine-filter-sets/${fsId}`)
      .set('Authorization', `Bearer ${compB.ownerToken}`);
    expect(compBGetFs.status).toBe(404);

    // Duplicate saved filter set
    const duplicateRes = await request(app)
      .post(`/api/v1/machine-filter-sets/${fsId}/duplicate`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({});
    expect(duplicateRes.status).toBe(201);
    const dupFsId = duplicateRes.body.data.id as string;
    expect(duplicateRes.body.data.name).toBe('Precision 5-Axis Machines (Copy)');

    // Update duplicate name & conditions
    const updateFsRes = await request(app)
      .patch(`/api/v1/machine-filter-sets/${dupFsId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        name: 'Updated 5-Axis Set',
        filterConfig: {
          logic: 'AND',
          conditions: [{ source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GTE', value: 1000 }],
        },
      });
    expect(updateFsRes.status).toBe(200);
    expect(updateFsRes.body.data.name).toBe('Updated 5-Axis Set');

    // Test 9: Deactivate rotary_table_diameter -> rejected in new filters, emits warning in saved filter set & still evaluates historical values
    const deactivateRes = await request(app)
      .patch(`/api/v1/machine-attributes/${rotaryDefId}/status`)
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({ isActive: false });
    expect(deactivateRes.status).toBe(200);

    const newWithInactiveRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${compA.ownerToken}`)
      .send({
        filter: {
          logic: 'AND',
          conditions: [{ source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GTE', value: 250 }],
        },
      });
    expect(newWithInactiveRes.status).toBe(422);

    const applySavedWithInactiveRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({ filterSetId: fsId });
    expect(applySavedWithInactiveRes.status).toBe(200);
    expect(applySavedWithInactiveRes.body.meta.warnings).toHaveLength(1);
    expect(applySavedWithInactiveRes.body.meta.warnings[0].reason).toBe('INACTIVE_ATTRIBUTE');
    expect(applySavedWithInactiveRes.body.data.map((m: { id: string }) => m.id)).toEqual([
      m3Id,
      m1Id,
    ]);

    // Test 13: Search + includeArchived + pagination combined with saved filter set
    const searchSavedRes = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${plannerAToken}`)
      .send({
        filterSetId: fsId,
        search: 'DMU',
        includeArchived: true,
        page: 1,
        limit: 1,
      });
    expect(searchSavedRes.status).toBe(200);
    expect(searchSavedRes.body.data.map((m: { id: string }) => m.id)).toEqual([m1Id]);
    expect(searchSavedRes.body.pagination.totalItems).toBe(1);

    // Delete duplicated & original filter sets
    const deleteDupRes = await request(app)
      .delete(`/api/v1/machine-filter-sets/${dupFsId}`)
      .set('Authorization', `Bearer ${compA.ownerToken}`);
    expect(deleteDupRes.status).toBe(200);

    // Test 12: Direct DB transaction RLS check (trying to insert/query cross-tenant in executeTenantTransaction throws/is blocked)
    await expect(
      executeTenantTransaction(compB.companyId, async (tx) =>
        tx.machineFilterSet.findMany({
          where: { id: fsId },
        }),
      ).then((rows) => rows.length),
    ).resolves.toBe(0);
  });

  it('executes large-dataset server-side filtering across standard and JSONB attributes within latency bounds', async () => {
    const perfComp = await onboardCompany('PERF');

    await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${perfComp.ownerToken}`)
      .send({
        label: 'Rotary Table Diameter',
        key: 'rotary_table_diameter',
        dataType: 'NUMBER',
        unit: 'mm',
        isFilterable: true,
      });

    await request(app)
      .post('/api/v1/machine-attributes')
      .set('Authorization', `Bearer ${perfComp.ownerToken}`)
      .send({
        label: 'Special Capabilities',
        key: 'special_capabilities',
        dataType: 'MULTI_SELECT',
        options: [
          { value: 'PROBING', label: 'Probing', isActive: true },
          { value: 'TSC_70BAR', label: '70 Bar TSC', isActive: true },
        ],
        isFilterable: true,
      });

    // Seed 160 machines directly in PostgreSQL under the isolated perf tenant
    await executeTenantTransaction(perfComp.companyId, async (tx) => {
      const rows = Array.from({ length: 160 }, (_, idx) => {
        const i = idx + 1;
        const matchesTarget = i <= 35; // 35 matching rows out of 160
        return {
          companyId: perfComp.companyId,
          machineCode: `MCH-${String(i).padStart(5, '0')}`,
          machineName: `Perf CNC ${i}`,
          machineSubtype: matchesTarget ? ('VMC' as const) : ('HMC' as const),
          manufacturer: 'PerfMfg',
          model: `P-${i}`,
          axesConfiguration: matchesTarget
            ? ('FIVE_AXIS_SIMULTANEOUS' as const)
            : ('THREE_AXIS' as const),
          xTravelMm: 600,
          yTravelMm: 500,
          zTravelMm: 450,
          tableLengthMm: 700,
          tableWidthMm: 500,
          maxWorkpieceWeightKg: 500,
          maxSpindleRpm: matchesTarget ? 15000 + i * 10 : 8000,
          spindlePowerKw: 18,
          spindleTaper: 'HSK_A63' as const,
          atcCapacity: matchesTarget ? 40 : 20,
          coolantTypes: matchesTarget
            ? (['FLOOD', 'THROUGH_SPINDLE_TSC'] as ('FLOOD' | 'THROUGH_SPINDLE_TSC')[])
            : (['FLOOD'] as ('FLOOD' | 'THROUGH_SPINDLE_TSC')[]),
          controllerBrand: 'FANUC' as const,
          hourlyRate: 2000,
          operationalStatus: 'ACTIVE' as const,
          customAttributes: {
            rotary_table_diameter: matchesTarget ? 300 + i : 150,
            special_capabilities: matchesTarget ? ['PROBING', 'TSC_70BAR'] : ['PROBING'],
          },
          createdById: perfComp.ownerId,
          updatedById: perfComp.ownerId,
        };
      });

      await tx.machine.createMany({ data: rows });
    });

    const startMs = performance.now();
    const res = await request(app)
      .post('/api/v1/machines/filter')
      .set('Authorization', `Bearer ${perfComp.ownerToken}`)
      .send({
        page: 2,
        limit: 15,
        sortBy: 'machineCode',
        sortOrder: 'asc',
        filter: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' },
            { source: 'STANDARD', field: 'maxSpindleRpm', operator: 'GTE', value: 15000 },
            {
              source: 'STANDARD',
              field: 'coolantTypes',
              operator: 'CONTAINS',
              value: 'THROUGH_SPINDLE_TSC',
            },
            { source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GTE', value: 300 },
            {
              source: 'CUSTOM',
              field: 'special_capabilities',
              operator: 'CONTAINS_ALL',
              value: ['PROBING', 'TSC_70BAR'],
            },
          ],
        },
      });
    const elapsedMs = performance.now() - startMs;

    expect(res.status).toBe(200);
    expect(res.body.pagination.totalItems).toBe(35);
    expect(res.body.pagination.totalPages).toBe(3);
    expect(res.body.data).toHaveLength(15);
    expect(res.body.data[0].machineCode).toBe('MCH-00016');
    expect(elapsedMs).toBeLessThan(1500);
  });
});
