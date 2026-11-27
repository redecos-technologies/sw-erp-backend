import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import { disconnectDatabase, systemPrisma } from '../../infrastructure/prisma/prisma-client.js';
import { executeTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import * as devicesService from '../../modules/devices/devices.service.js';
import {
  DEVICE_STATUS,
  TOKEN_TYPE,
  WEBAUTHN_CHALLENGE_TYPE,
} from '../../shared/constants/devices.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

interface CreatedCompanyFixture {
  companyId: string;
  companySlug: string;
  ownerId: string;
  ownerEmail: string;
  ownerPassword: string;
  ownerToken: string;
  ownerDeviceId: string;
  ownerAuth: VirtualPlatformAuthenticator;
}

describe('WebAuthn Device Access Control — Comprehensive Live Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompanyWithTrustedOwnerDevice(
    label: string,
  ): Promise<CreatedCompanyFixture> {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `${label}-${suffix}`.toLowerCase();
    const ownerEmail = `${label}-owner-${suffix}@example.com`;
    const ownerPassword = 'OwnerStrongPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Shop ${label} ${suffix}`,
        companySlug,
        fullName: `Owner ${label}`,
        email: ownerEmail,
        password: ownerPassword,
      });
    expect(regRes.status).toBe(201);
    const companyId = regRes.body.data.company.id as string;
    const ownerId = regRes.body.data.user.id as string;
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
      ownerId,
      ownerEmail,
      ownerPassword,
      ownerToken: verifyRes.body.data.accessToken as string,
      ownerDeviceId: verifyRes.body.data.device.id as string,
      ownerAuth,
    };
  }

  async function loginWithApprovedDevice(
    credentials:
      | { email: string; password: string }
      | { companySlug: string; username: string; password: string },
    authenticator: VirtualPlatformAuthenticator,
  ) {
    const loginRes = await request(app).post('/api/v1/auth/login').send(credentials);
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.status).toBe('WEBAUTHN_REQUIRED');

    const verifyRes = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes.body.data.authChallengeToken as string}`)
      .send({
        response: authenticator.createAuthenticationResponse(
          loginRes.body.data.authenticationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(verifyRes.status).toBe(200);
    return verifyRes.body.data as {
      accessToken: string;
      deviceId: string;
      user: { id: string; fullName: string; roleId: number };
    };
  }

  beforeAll(async () => {
    const check = await systemPrisma.$queryRaw<
      Array<{ devices_tbl: string | null; challenges_tbl: string | null }>
    >`
      SELECT
        to_regclass('public.user_devices')::text        AS devices_tbl,
        to_regclass('public.webauthn_challenges')::text AS challenges_tbl
    `;
    if (!check[0]?.devices_tbl || !check[0]?.challenges_tbl) {
      throw new Error(
        'user_devices or webauthn_challenges table missing. Run prisma migrate deploy first.',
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
      if (migratorPool) {
        await migratorPool.end();
      }
      await disconnectDatabase();
    }
  });

  it('1. auto-approves first Owner device via onboarding and supports failed onboarding recovery', async () => {
    const suffix = randomUUID().slice(0, 8);
    const ownerEmail = `onboard-${suffix}@example.com`;
    const ownerPass = 'OnboardPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Onboard Shop ${suffix}`,
        companySlug: `onboard-shop-${suffix}`,
        fullName: 'First Owner',
        email: ownerEmail,
        password: ownerPass,
      });

    expect(regRes.status).toBe(201);
    expect(regRes.body.data.status).toBe('DEVICE_ENROLLMENT_REQUIRED');
    expect(regRes.body.data.accessToken).toBeUndefined();
    const companyId = regRes.body.data.company.id as string;
    const ownerId = regRes.body.data.user.id as string;
    createdCompanyIds.push(companyId);

    // Failed initial ceremony (wrong origin) leaves company at 0 devices -> recoverable via /auth/login
    const badAuth = new VirtualPlatformAuthenticator();
    const failedVerify = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${regRes.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Failed Device',
        response: badAuth.createRegistrationResponse(
          regRes.body.data.registrationOptions,
          'https://evil.example.com',
        ),
      });
    expect(failedVerify.status).toBe(401);

    const recoverLogin = await request(app).post('/api/v1/auth/login').send({
      email: ownerEmail,
      password: ownerPass,
    });
    expect(recoverLogin.status).toBe(200);
    expect(recoverLogin.body.data.status).toBe('DEVICE_REGISTRATION_REQUIRED');
    expect(recoverLogin.body.data.accessToken).toBeUndefined();

    const ownerAuth = new VirtualPlatformAuthenticator();
    const verify1 = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${recoverLogin.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Owner Primary Workstation',
        response: ownerAuth.createRegistrationResponse(
          recoverLogin.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });

    expect(verify1.status).toBe(201);
    expect(verify1.body.data.status).toBe(DEVICE_STATUS.APPROVED);
    expect(verify1.body.data.trustedViaOnboarding).toBe(true);
    expect(typeof verify1.body.data.accessToken).toBe('string');

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${verify1.body.data.accessToken as string}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.deviceId).toBe(verify1.body.data.device.id);
    expect(meRes.body.data.userId ?? meRes.body.data.id).toBe(ownerId);
  });

  it('2. forces second Owner device to PENDING approval with no accessToken', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('owner2nd');

    const enroll2 = await request(app).post('/api/v1/devices/enrollment/session').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
      deviceName: 'Owner Secondary Tablet',
    });
    expect(enroll2.status).toBe(200);

    const secondAuth = new VirtualPlatformAuthenticator();
    const verify2 = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${enroll2.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Owner Secondary Tablet',
        response: secondAuth.createRegistrationResponse(
          enroll2.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });

    expect(verify2.status).toBe(201);
    expect(verify2.body.data.status).toBe(DEVICE_STATUS.PENDING);
    expect(verify2.body.data.trustedViaOnboarding).toBe(false);
    expect(verify2.body.data.accessToken).toBeUndefined();
  });

  it('prevents concurrent first-Owner auto-trust race conditions with FOR UPDATE & partial unique index', async () => {
    const suffix = randomUUID().slice(0, 8);
    const ownerEmail = `race-${suffix}@example.com`;

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Race Shop ${suffix}`,
        companySlug: `race-shop-${suffix}`,
        fullName: 'Race Owner',
        email: ownerEmail,
        password: 'RaceStrongPassword1!',
      });
    const companyId = regRes.body.data.company.id as string;
    const ownerId = regRes.body.data.user.id as string;
    createdCompanyIds.push(companyId);

    const enrollmentToken = regRes.body.data.enrollmentToken as string;
    const opts2Res = await request(app)
      .post('/api/v1/devices/register/options')
      .set('Authorization', `Bearer ${enrollmentToken}`)
      .send({ deviceName: 'Race Device 2' });
    expect(opts2Res.status).toBe(200);

    const authA = new VirtualPlatformAuthenticator();
    const authB = new VirtualPlatformAuthenticator();
    const actor = {
      userId: ownerId,
      email: ownerEmail,
      companyId,
      roleId: USER_ROLES.OWNER,
      tokenType: TOKEN_TYPE.DEVICE_ENROLLMENT,
      deviceId: null,
      sessionId: null,
    } as const;

    const [resA, resB] = await Promise.all([
      devicesService.verifyRegistrationForActor(actor, {
        deviceName: 'Race Device 1',
        response: {
          ...authA.createRegistrationResponse(
            regRes.body.data.registrationOptions,
            webAuthnConfig.origin,
          ),
          clientExtensionResults: {},
        },
      }),
      devicesService.verifyRegistrationForActor(actor, {
        deviceName: 'Race Device 2',
        response: {
          ...authB.createRegistrationResponse(opts2Res.body.data.options, webAuthnConfig.origin),
          clientExtensionResults: {},
        },
      }),
    ]);

    expect([resA, resB].filter((r) => r.trustedViaOnboarding)).toHaveLength(1);
    expect([resA, resB].filter((r) => r.status === DEVICE_STATUS.APPROVED)).toHaveLength(1);
    expect([resA, resB].filter((r) => r.status === DEVICE_STATUS.PENDING)).toHaveLength(1);

    await expect(
      executeTenantTransaction(companyId, async (tx) =>
        tx.userDevice.create({
          data: {
            companyId,
            userId: ownerId,
            credentialId: `forged-${suffix}`,
            publicKey: new Uint8Array([1, 2, 3]),
            counter: BigInt(0),
            authenticatorType: 'singleDevice',
            status: DEVICE_STATUS.APPROVED,
            trustedViaOnboarding: true,
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it('3 & 5. creates Admin device as PENDING, blocks login, and succeeds only after Owner approval', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('admpend');
    const suffix = randomUUID().slice(0, 8);
    const adminEmail = `admin-${suffix}@example.com`;
    const adminPass = 'AdminStrong1!';

    const createAdmin = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${shop.ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        fullName: 'Plant Admin',
        email: adminEmail,
        password: adminPass,
      });
    expect(createAdmin.status).toBe(201);

    const adminLogin1 = await request(app).post('/api/v1/auth/login').send({
      email: adminEmail,
      password: adminPass,
    });
    expect(adminLogin1.status).toBe(200);
    expect(adminLogin1.body.data.status).toBe('DEVICE_REGISTRATION_REQUIRED');

    const adminAuth = new VirtualPlatformAuthenticator();
    const adminReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${adminLogin1.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin PC',
        response: adminAuth.createRegistrationResponse(
          adminLogin1.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(adminReg.status).toBe(201);
    expect(adminReg.body.data.status).toBe(DEVICE_STATUS.PENDING);
    expect(adminReg.body.data.accessToken).toBeUndefined();
    const adminDeviceId = adminReg.body.data.device.id as string;

    const pendingLogin = await request(app).post('/api/v1/auth/login').send({
      email: adminEmail,
      password: adminPass,
    });
    expect(pendingLogin.status).toBe(403);
    expect(pendingLogin.body.error.details?.code).toBe('DEVICE_PENDING_APPROVAL');

    // Owner approves Admin device -> WebAuthn login now succeeds
    const approveRes = await request(app)
      .patch(`/api/v1/devices/${adminDeviceId}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe(DEVICE_STATUS.APPROVED);

    const adminSession = await loginWithApprovedDevice(
      { email: adminEmail, password: adminPass },
      adminAuth,
    );
    expect(adminSession.deviceId).toBe(adminDeviceId);
  });

  it('4. creates Employee device as PENDING, blocks login until Owner approval, and blocks rejected devices', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('emppend');
    const suffix = randomUUID().slice(0, 8);
    const adminEmail = `adm-${suffix}@example.com`;
    const adminPass = 'AdminPass123!';

    await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${shop.ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        fullName: 'Admin',
        email: adminEmail,
        password: adminPass,
      });

    const admLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: adminPass });
    const admAuth = new VirtualPlatformAuthenticator();
    const admReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${admLogin.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Desktop',
        response: admAuth.createRegistrationResponse(
          admLogin.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    await request(app)
      .patch(`/api/v1/devices/${admReg.body.data.device.id as string}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);
    const adminSession = await loginWithApprovedDevice(
      { email: adminEmail, password: adminPass },
      admAuth,
    );

    const empUsername = `qc.${suffix}`;
    const empPass = 'EmpStrong123!';
    const createEmp = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        roleId: USER_ROLES.QC,
        fullName: 'QC Inspector',
        username: empUsername,
        password: empPass,
      });
    expect(createEmp.status).toBe(201);

    const empLogin1 = await request(app).post('/api/v1/auth/login').send({
      companySlug: shop.companySlug,
      username: empUsername,
      password: empPass,
    });
    expect(empLogin1.status).toBe(200);
    expect(empLogin1.body.data.status).toBe('DEVICE_REGISTRATION_REQUIRED');

    const empAuth = new VirtualPlatformAuthenticator();
    const empReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${empLogin1.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'QC Kiosk',
        response: empAuth.createRegistrationResponse(
          empLogin1.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(empReg.status).toBe(201);
    expect(empReg.body.data.status).toBe(DEVICE_STATUS.PENDING);
    expect(empReg.body.data.accessToken).toBeUndefined();
    const empDeviceId = empReg.body.data.device.id as string;

    const pendingAttempt = await request(app).post('/api/v1/auth/login').send({
      companySlug: shop.companySlug,
      username: empUsername,
      password: empPass,
    });
    expect(pendingAttempt.status).toBe(403);
    expect(pendingAttempt.body.error.details?.code).toBe('DEVICE_PENDING_APPROVAL');

    // Owner approves -> employee succeeds
    const approveEmp = await request(app)
      .patch(`/api/v1/devices/${empDeviceId}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);
    expect(approveEmp.status).toBe(200);

    const empSession = await loginWithApprovedDevice(
      { companySlug: shop.companySlug, username: empUsername, password: empPass },
      empAuth,
    );
    expect(empSession.deviceId).toBe(empDeviceId);
    expect(empSession.user.roleId).toBe(USER_ROLES.QC);

    // Owner rejecting a pending employee device blocks login with DEVICE_REJECTED
    const emp2Username = `qc2.${suffix}`;
    await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        roleId: USER_ROLES.QC,
        fullName: 'QC Inspector 2',
        username: emp2Username,
        password: empPass,
      });
    const emp2Login = await request(app).post('/api/v1/auth/login').send({
      companySlug: shop.companySlug,
      username: emp2Username,
      password: empPass,
    });
    const emp2Auth = new VirtualPlatformAuthenticator();
    const emp2Reg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${emp2Login.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Rejected QC Device',
        response: emp2Auth.createRegistrationResponse(
          emp2Login.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    const emp2DeviceId = emp2Reg.body.data.device.id as string;

    const rejectEmp2 = await request(app)
      .patch(`/api/v1/devices/${emp2DeviceId}/reject`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);
    expect(rejectEmp2.status).toBe(200);
    expect(rejectEmp2.body.data.status).toBe(DEVICE_STATUS.REJECTED);

    const rejectedLogin = await request(app).post('/api/v1/auth/login').send({
      companySlug: shop.companySlug,
      username: emp2Username,
      password: empPass,
    });
    expect(rejectedLogin.status).toBe(403);
    expect(rejectedLogin.body.error.details?.code).toBe('DEVICE_REJECTED');
  });

  it('6. forbids Admin and Employee roles from viewing, approving, rejecting, or revoking devices', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('admforbid');
    const suffix = randomUUID().slice(0, 8);
    const adminEmail = `adm-${suffix}@example.com`;
    const adminPass = 'AdminPass123!';

    await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${shop.ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        fullName: 'Admin',
        email: adminEmail,
        password: adminPass,
      });

    const admLogin1 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: adminPass });
    const admAuth1 = new VirtualPlatformAuthenticator();
    const admReg1 = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${admLogin1.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Dev 1',
        response: admAuth1.createRegistrationResponse(
          admLogin1.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    const dev1Id = admReg1.body.data.device.id as string;
    await request(app)
      .patch(`/api/v1/devices/${dev1Id}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);

    const adminSession = await loginWithApprovedDevice(
      { email: adminEmail, password: adminPass },
      admAuth1,
    );

    // Enroll a 2nd Admin device so there is a PENDING target
    const admEnroll2 = await request(app).post('/api/v1/devices/enrollment/session').send({
      email: adminEmail,
      password: adminPass,
      deviceName: 'Admin Dev 2',
    });
    const admAuth2 = new VirtualPlatformAuthenticator();
    const admReg2 = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${admEnroll2.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Dev 2',
        response: admAuth2.createRegistrationResponse(
          admEnroll2.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    const dev2Id = admReg2.body.data.device.id as string;

    expect(
      (
        await request(app)
          .get('/api/v1/devices')
          .set('Authorization', `Bearer ${adminSession.accessToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/devices/pending')
          .set('Authorization', `Bearer ${adminSession.accessToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/devices/${dev2Id}/approve`)
          .set('Authorization', `Bearer ${adminSession.accessToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/devices/${dev2Id}/reject`)
          .set('Authorization', `Bearer ${adminSession.accessToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/devices/${dev1Id}/revoke`)
          .set('Authorization', `Bearer ${adminSession.accessToken}`)
      ).status,
    ).toBe(403);
  });

  it('7. enforces cross-company device isolation at HTTP and PostgreSQL FORCE RLS layers', async () => {
    const shopA = await onboardCompanyWithTrustedOwnerDevice('rlsa');
    const shopB = await onboardCompanyWithTrustedOwnerDevice('rlsb');

    // Direct PostgreSQL RLS without tenant context returns 0 rows
    expect(await systemPrisma.userDevice.findMany()).toHaveLength(0);
    expect(await systemPrisma.webAuthnChallenge.findMany()).toHaveLength(0);

    // Company B Owner cannot read, approve, reject, or revoke Company A's device
    const listB = await request(app)
      .get('/api/v1/devices')
      .set('Authorization', `Bearer ${shopB.ownerToken}`);
    expect(listB.status).toBe(200);
    expect(
      (listB.body.data as Array<{ companyId: string }>).every(
        (d) => d.companyId === shopB.companyId,
      ),
    ).toBe(true);

    expect(
      (
        await request(app)
          .get(`/api/v1/devices/${shopA.ownerDeviceId}`)
          .set('Authorization', `Bearer ${shopB.ownerToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/devices/${shopA.ownerDeviceId}/approve`)
          .set('Authorization', `Bearer ${shopB.ownerToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/devices/${shopA.ownerDeviceId}/reject`)
          .set('Authorization', `Bearer ${shopB.ownerToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/devices/${shopA.ownerDeviceId}/revoke`)
          .set('Authorization', `Bearer ${shopB.ownerToken}`)
      ).status,
    ).toBe(404);
  });

  it('8. rejects invalid WebAuthn signatures, wrong RP ID, and unregistered credentials, burning the challenge', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('badsig');

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const authChallengeToken = loginRes.body.data.authChallengeToken as string;

    // 8a. Tampered signature -> 401
    const badSigRes = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${authChallengeToken}`)
      .send({
        response: shop.ownerAuth.createAuthenticationResponse(
          loginRes.body.data.authenticationOptions,
          webAuthnConfig.origin,
          { tamperSignature: true },
        ),
      });
    expect(badSigRes.status).toBe(401);

    // 8b. Failed attempt MUST burn the single-use challenge even when using the valid signature afterward
    const replayAfterFail = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${authChallengeToken}`)
      .send({
        response: shop.ownerAuth.createAuthenticationResponse(
          loginRes.body.data.authenticationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(replayAfterFail.status).toBe(401);

    // 8c. Wrong RP ID -> 401
    const optsRp = await request(app)
      .post('/api/v1/devices/authenticate/options')
      .set('Authorization', `Bearer ${authChallengeToken}`);
    const wrongRpRes = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${authChallengeToken}`)
      .send({
        response: shop.ownerAuth.createAuthenticationResponse(
          optsRp.body.data.options,
          webAuthnConfig.origin,
          { rpId: 'attacker.example.com' },
        ),
      });
    expect(wrongRpRes.status).toBe(401);

    // 8d. Unregistered rogue authenticator -> 401
    const optsRogue = await request(app)
      .post('/api/v1/devices/authenticate/options')
      .set('Authorization', `Bearer ${authChallengeToken}`);
    const rogueAuth = new VirtualPlatformAuthenticator();
    const rogueRes = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${authChallengeToken}`)
      .send({
        response: rogueAuth.createAuthenticationResponse(
          optsRogue.body.data.options,
          webAuthnConfig.origin,
        ),
      });
    expect(rogueRes.status).toBe(401);
  });

  it('9. rejects expired registration and authentication challenges', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('exp');
    const expiredRegChallenge = `exp-reg-${randomUUID().slice(0, 8)}`;
    const expiredAuthChallenge = `exp-auth-${randomUUID().slice(0, 8)}`;

    await executeTenantTransaction(shop.companyId, async (tx) => {
      await tx.webAuthnChallenge.createMany({
        data: [
          {
            companyId: shop.companyId,
            userId: shop.ownerId,
            challenge: expiredRegChallenge,
            type: WEBAUTHN_CHALLENGE_TYPE.DEVICE_REGISTRATION,
            expiresAt: new Date(Date.now() - 60_000),
          },
          {
            companyId: shop.companyId,
            userId: shop.ownerId,
            challenge: expiredAuthChallenge,
            type: WEBAUTHN_CHALLENGE_TYPE.AUTHENTICATION,
            expiresAt: new Date(Date.now() - 60_000),
          },
        ],
      });
    });

    const enroll = await request(app).post('/api/v1/devices/enrollment/session').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const newAuth = new VirtualPlatformAuthenticator();
    const expRegVerify = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${enroll.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Expired Reg Device',
        response: newAuth.createRegistrationResponse(
          enroll.body.data.registrationOptions,
          webAuthnConfig.origin,
          { challenge: expiredRegChallenge },
        ),
      });
    expect(expRegVerify.status).toBe(401);

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const expAuthVerify = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes.body.data.authChallengeToken as string}`)
      .send({
        response: shop.ownerAuth.createAuthenticationResponse(
          loginRes.body.data.authenticationOptions,
          webAuthnConfig.origin,
          { challenge: expiredAuthChallenge },
        ),
      });
    expect(expAuthVerify.status).toBe(401);
  });

  it('10. rejects replayed registration and authentication challenges & cloned counter reuse', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('replay');

    // Registration challenge replay after success
    const enroll = await request(app).post('/api/v1/devices/enrollment/session').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const extraAuth1 = new VirtualPlatformAuthenticator();
    const extraAuth2 = new VirtualPlatformAuthenticator();

    const firstReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${enroll.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Extra 1',
        response: extraAuth1.createRegistrationResponse(
          enroll.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(firstReg.status).toBe(201);

    const replayedReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${enroll.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Extra 2',
        response: extraAuth2.createRegistrationResponse(
          enroll.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(replayedReg.status).toBe(401);

    // Authentication challenge replay after success + cloned/downgraded counter check
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const assertionPayload = shop.ownerAuth.createAuthenticationResponse(
      loginRes.body.data.authenticationOptions,
      webAuthnConfig.origin,
    );
    const firstAuth = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes.body.data.authChallengeToken as string}`)
      .send({ response: assertionPayload });
    expect(firstAuth.status).toBe(200);

    const replayedAuth = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes.body.data.authChallengeToken as string}`)
      .send({ response: assertionPayload });
    expect(replayedAuth.status).toBe(401);

    // Non-incrementing counter (stale/cloned authenticator) MUST be rejected
    const loginRes2 = await request(app).post('/api/v1/auth/login').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const staleCounterVerify = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes2.body.data.authChallengeToken as string}`)
      .send({
        response: shop.ownerAuth.createAuthenticationResponse(
          loginRes2.body.data.authenticationOptions,
          webAuthnConfig.origin,
          { counter: 1 },
        ),
      });
    expect(staleCounterVerify.status).toBe(401);
  });

  it('11 & 12. blocks revoked device login and immediately rejects existing JWTs while preserving other devices', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('revoke');
    const suffix = randomUUID().slice(0, 8);
    const adminEmail = `adm-${suffix}@example.com`;
    const adminPass = 'AdminPass123!';

    await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${shop.ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        fullName: 'Admin',
        email: adminEmail,
        password: adminPass,
      });

    // Admin registers Device 1 & Device 2; Owner approves both
    const l1 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: adminPass });
    const auth1 = new VirtualPlatformAuthenticator();
    const r1 = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${l1.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Device 1',
        response: auth1.createRegistrationResponse(
          l1.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    const dev1Id = r1.body.data.device.id as string;

    const e2 = await request(app)
      .post('/api/v1/devices/enrollment/session')
      .send({ email: adminEmail, password: adminPass, deviceName: 'Admin Device 2' });
    const auth2 = new VirtualPlatformAuthenticator();
    const r2 = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${e2.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Device 2',
        response: auth2.createRegistrationResponse(
          e2.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    const dev2Id = r2.body.data.device.id as string;

    await request(app)
      .patch(`/api/v1/devices/${dev1Id}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);
    await request(app)
      .patch(`/api/v1/devices/${dev2Id}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);

    const session1 = await loginWithApprovedDevice(
      { email: adminEmail, password: adminPass },
      auth1,
    );

    // Populate 15s in-memory cache with valid call
    expect(
      (
        await request(app)
          .get('/api/v1/companies/me')
          .set('Authorization', `Bearer ${session1.accessToken}`)
      ).status,
    ).toBe(200);

    // Revoke Device 1 -> existing JWT MUST immediately return 401
    const revokeRes = await request(app)
      .patch(`/api/v1/devices/${dev1Id}/revoke`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.status).toBe(DEVICE_STATUS.REVOKED);

    expect(
      (
        await request(app)
          .get('/api/v1/companies/me')
          .set('Authorization', `Bearer ${session1.accessToken}`)
      ).status,
    ).toBe(401);

    // Authenticating again with revoked Device 1 credential MUST fail
    const lDev2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: adminPass });
    expect(lDev2.status).toBe(200);
    const revokedCredLogin = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${lDev2.body.data.authChallengeToken as string}`)
      .send({
        response: auth1.createAuthenticationResponse(
          lDev2.body.data.authenticationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(revokedCredLogin.status).toBe(403);
    expect(revokedCredLogin.body.error.details?.code).toBe('DEVICE_REVOKED');

    // Device 2 still authenticates and accesses ERP cleanly
    const session2 = await loginWithApprovedDevice(
      { email: adminEmail, password: adminPass },
      auth2,
    );
    expect(
      (
        await request(app)
          .get('/api/v1/companies/me')
          .set('Authorization', `Bearer ${session2.accessToken}`)
      ).status,
    ).toBe(200);

    // Revoking Device 2 leaves 0 approved devices -> /auth/login itself returns 403 DEVICE_REVOKED
    await request(app)
      .patch(`/api/v1/devices/${dev2Id}/revoke`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);

    const blockedLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: adminPass });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.error.details?.code).toBe('DEVICE_REVOKED');
  });

  it('13. rejects restricted device_enrollment and device_authentication tokens across normal ERP routes', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('restricted');

    const enroll = await request(app).post('/api/v1/devices/enrollment/session').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const enrollmentToken = enroll.body.data.enrollmentToken as string;

    const login = await request(app).post('/api/v1/auth/login').send({
      email: shop.ownerEmail,
      password: shop.ownerPassword,
    });
    const authToken = login.body.data.authChallengeToken as string;

    for (const token of [enrollmentToken, authToken]) {
      expect(
        (await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status,
      ).toBe(401);
      expect(
        (await request(app).get('/api/v1/companies/me').set('Authorization', `Bearer ${token}`))
          .status,
      ).toBe(401);
      expect(
        (await request(app).get('/api/v1/users').set('Authorization', `Bearer ${token}`)).status,
      ).toBe(401);
      expect(
        (await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${token}`)).status,
      ).toBe(401);
    }

    // Also verify cross-purpose restricted tokens are rejected
    expect(
      (
        await request(app)
          .post('/api/v1/devices/authenticate/options')
          .set('Authorization', `Bearer ${enrollmentToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/v1/devices/register/options')
          .set('Authorization', `Bearer ${authToken}`)
          .send({})
      ).status,
    ).toBe(401);
  });

  it('14. invalidates old Owner authorization immediately upon ownership transfer and authorizes new Owner for device governance', async () => {
    const shop = await onboardCompanyWithTrustedOwnerDevice('transfer');
    const suffix = randomUUID().slice(0, 8);
    const adminEmail = `adm-${suffix}@example.com`;
    const adminPass = 'AdminPass123!';
    const empUsername = `lead.${suffix}`;
    const empPass = 'EmpStrong123!';
    const promotedEmail = `new-owner-${suffix}@example.com`;

    // Owner creates Admin; Admin creates Employee; both enroll & Owner approves their devices
    await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${shop.ownerToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        fullName: 'Admin',
        email: adminEmail,
        password: adminPass,
      });

    const admLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: adminPass });
    const admAuth = new VirtualPlatformAuthenticator();
    const admReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${admLogin.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin PC',
        response: admAuth.createRegistrationResponse(
          admLogin.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    await request(app)
      .patch(`/api/v1/devices/${admReg.body.data.device.id as string}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);
    const adminSession = await loginWithApprovedDevice(
      { email: adminEmail, password: adminPass },
      admAuth,
    );

    const empCreate = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminSession.accessToken}`)
      .send({
        roleId: USER_ROLES.PROGRAMMER_PLANNER,
        fullName: 'Promoted Lead',
        username: empUsername,
        password: empPass,
      });
    const empId = empCreate.body.data.id as string;

    const empLogin1 = await request(app).post('/api/v1/auth/login').send({
      companySlug: shop.companySlug,
      username: empUsername,
      password: empPass,
    });
    const empAuth = new VirtualPlatformAuthenticator();
    const empReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${empLogin1.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Promoted Lead Device',
        response: empAuth.createRegistrationResponse(
          empLogin1.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    const empDeviceId = empReg.body.data.device.id as string;
    await request(app)
      .patch(`/api/v1/devices/${empDeviceId}/approve`)
      .set('Authorization', `Bearer ${shop.ownerToken}`);

    // Confirm oldOwnerToken works & populates cache BEFORE transfer
    expect(
      (await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${shop.ownerToken}`))
        .status,
    ).toBe(200);

    // Transfer ownership to employee
    const transferRes = await request(app)
      .post('/api/v1/users/transfer-ownership')
      .set('Authorization', `Bearer ${shop.ownerToken}`)
      .send({
        newOwnerId: empId,
        newOwnerEmail: promotedEmail,
      });
    expect(transferRes.status).toBe(200);
    expect(transferRes.body.data.roleId).toBe(USER_ROLES.OWNER);

    // Stale pre-transfer Owner JWT MUST be immediately rejected (401) across ALL routes
    expect(
      (await request(app).get('/api/v1/devices').set('Authorization', `Bearer ${shop.ownerToken}`))
        .status,
    ).toBe(401);
    expect(
      (await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${shop.ownerToken}`))
        .status,
    ).toBe(401);

    // Even if old Owner re-authenticates via WebAuthn, their new role is Admin (2) and Owner device governance is 403
    const demotedSession = await loginWithApprovedDevice(
      { email: shop.ownerEmail, password: shop.ownerPassword },
      shop.ownerAuth,
    );
    expect(demotedSession.user.roleId).toBe(USER_ROLES.ADMIN);
    expect(
      (
        await request(app)
          .get('/api/v1/devices')
          .set('Authorization', `Bearer ${demotedSession.accessToken}`)
      ).status,
    ).toBe(403);

    // Promoted new Owner authenticates via new email + existing approved WebAuthn device and can govern devices!
    const newOwnerSession = await loginWithApprovedDevice(
      { email: promotedEmail, password: empPass },
      empAuth,
    );
    expect(newOwnerSession.user.roleId).toBe(USER_ROLES.OWNER);

    const newOwnerDevices = await request(app)
      .get('/api/v1/devices')
      .set('Authorization', `Bearer ${newOwnerSession.accessToken}`);
    expect(newOwnerDevices.status).toBe(200);

    // New Owner can revoke the demoted former Owner's device
    const revokeFormerOwnerDevice = await request(app)
      .patch(`/api/v1/devices/${shop.ownerDeviceId}/revoke`)
      .set('Authorization', `Bearer ${newOwnerSession.accessToken}`);
    expect(revokeFormerOwnerDevice.status).toBe(200);
    expect(revokeFormerOwnerDevice.body.data.status).toBe(DEVICE_STATUS.REVOKED);
  });
});
