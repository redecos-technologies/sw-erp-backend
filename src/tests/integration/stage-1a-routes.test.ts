import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../generated/prisma/client.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import {
  signEnrollmentToken,
  signErpAccessToken,
} from '../../infrastructure/auth/token.service.js';
import { DEVICE_STATUS, SESSION_STATUS } from '../../shared/constants/devices.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';

const hoistedMocks = vi.hoisted(() => ({
  lookupUserByEmailForAuth: vi.fn(),
  lookupUserByUsernameForAuth: vi.fn(),
  listPermissionsForRole: vi.fn(),
  executeCompanyOnboardingTransaction: vi.fn(),
  executeTenantTransaction: vi.fn(),
  withTenantTransaction: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/system-operations.js', () => ({
  lookupUserByEmailForAuth: hoistedMocks.lookupUserByEmailForAuth,
  lookupUserByUsernameForAuth: hoistedMocks.lookupUserByUsernameForAuth,
  listPermissionsForRole: hoistedMocks.listPermissionsForRole,
  executeCompanyOnboardingTransaction: hoistedMocks.executeCompanyOnboardingTransaction,
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  executeTenantTransaction: hoistedMocks.executeTenantTransaction,
  withTenantTransaction: hoistedMocks.withTenantTransaction,
}));

import { app } from '../../app.js';

const deviceRoleMap = new Map<string, number>();

function signTestToken(params: {
  userId: string;
  companyId: string;
  roleId: UserRoleId;
  deviceId?: string;
  sessionId?: string;
  email?: string | null;
}): string {
  const deviceId = params.deviceId ?? randomUUID();
  const sessionId = params.sessionId ?? randomUUID();
  deviceRoleMap.set(deviceId, params.roleId);
  return signErpAccessToken({
    sub: params.userId,
    companyId: params.companyId,
    email: params.email ?? null,
    roleId: params.roleId,
    permissions: [],
    deviceId,
    sessionId,
  });
}

describe('Stage 1A HTTP Routes (Integration)', () => {
  const companyId = randomUUID();
  const ownerId = randomUUID();
  const adminId = randomUUID();
  const employeeId = randomUUID();
  const approvedDeviceId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
    clearDeviceSessionCache();
    hoistedMocks.executeTenantTransaction.mockImplementation(
      async (_cid: string, cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
              userSession: {
                findFirst: vi
                  .fn()
                  .mockImplementation(async (args?: { where?: { id?: string; deviceId?: string } }) => ({
                    id: args?.where?.id ?? randomUUID(),
                    status: SESSION_STATUS.ACTIVE,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                      isActive: true,
                      roleId: deviceRoleMap.get(args?.where?.deviceId ?? '') ?? USER_ROLES.QC,
                    },
                    company: { isActive: true },
                device: { status: DEVICE_STATUS.APPROVED },
              })),
          },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );
  });

  it('POST /api/v1/auth/register creates company + Owner and requires initial WebAuthn enrollment', async () => {
    hoistedMocks.executeCompanyOnboardingTransaction.mockImplementationOnce(
      async (
        generatedCompanyId: string,
        cb: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) => {
        const tx = {
          company: {
            create: vi.fn().mockResolvedValue({
              id: generatedCompanyId,
              name: 'Precision Moulds Pvt Ltd',
              slug: 'precision-moulds',
            }),
          },
          user: {
            create: vi.fn().mockResolvedValue({
              id: ownerId,
              fullName: 'Aswin Owner',
              roleId: USER_ROLES.OWNER,
            }),
          },
          userDevice: {
            findMany: vi.fn().mockResolvedValue([]),
            count: vi.fn().mockResolvedValue(0),
          },
          webAuthnChallenge: {
            create: vi.fn().mockResolvedValue({
              id: randomUUID(),
              challenge: 'onboarding-challenge',
              expiresAt: new Date(Date.now() + 300_000),
            }),
          },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    const res = await request(app).post('/api/v1/auth/register').send({
      companyName: 'Precision Moulds Pvt Ltd',
      companySlug: 'precision-moulds',
      fullName: 'Aswin Owner',
      email: 'owner@precision.com',
      password: 'VeryStrongPassword1!',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('DEVICE_ENROLLMENT_REQUIRED');
    expect(res.body.data.onboardingRequired).toBe(true);
    expect(res.body.data.accessToken).toBeUndefined();
    expect(typeof res.body.data.enrollmentToken).toBe('string');
    expect(typeof res.body.data.registrationOptions.challenge).toBe('string');
    expect(res.body.data.user.roleId).toBe(USER_ROLES.OWNER);
    expect(res.body.data.user.passwordHash).toBeUndefined();
  });

  it('POST /api/v1/auth/login initiates WebAuthn challenge for Owner/Admin and rejects mixed credentials', async () => {
    const hash = await argon2.hash('OwnerPass123!', { type: argon2.argon2id });
    hoistedMocks.lookupUserByEmailForAuth.mockResolvedValueOnce({
      user_id: ownerId,
      company_id: companyId,
      role_id: USER_ROLES.OWNER,
      password_hash: hash,
      full_name: 'Aswin Owner',
      is_active: true,
      company_active: true,
    });
    hoistedMocks.executeTenantTransaction.mockImplementationOnce(
      async (_cid: string, cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
          userDevice: {
            findMany: vi.fn().mockResolvedValue([
              {
                id: approvedDeviceId,
                credentialId: 'owner-cred-1',
                transports: ['internal'],
                status: DEVICE_STATUS.APPROVED,
              },
            ]),
          },
          webAuthnChallenge: {
            create: vi.fn().mockResolvedValue({
              id: randomUUID(),
              challenge: 'auth-challenge',
              expiresAt: new Date(Date.now() + 300_000),
            }),
          },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    const okRes = await request(app).post('/api/v1/auth/login').send({
      email: 'owner@precision.com',
      password: 'OwnerPass123!',
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.status).toBe('WEBAUTHN_REQUIRED');
    expect(okRes.body.data.accessToken).toBeUndefined();
    expect(typeof okRes.body.data.authChallengeToken).toBe('string');
    expect(okRes.body.data.user.roleId).toBe(USER_ROLES.OWNER);

    const mixedRes = await request(app).post('/api/v1/auth/login').send({
      email: 'owner@precision.com',
      companySlug: 'precision-moulds',
      username: 'owner',
      password: 'OwnerPass123!',
    });
    expect(mixedRes.status).toBe(422);
  });

  it('GET /api/v1/auth/me requires ERP access token and rejects restricted enrollment tokens', async () => {
    const unauth = await request(app).get('/api/v1/auth/me');
    expect(unauth.status).toBe(401);

    const enrollmentToken = signEnrollmentToken({
      sub: employeeId,
      companyId,
      email: null,
      roleId: USER_ROLES.QC,
    });
    const restrictedAttempt = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${enrollmentToken}`);
    expect(restrictedAttempt.status).toBe(401);

    const testSessionId = randomUUID();
    const token = signTestToken({
      userId: employeeId,
      companyId,
      roleId: USER_ROLES.QC,
      deviceId: approvedDeviceId,
      sessionId: testSessionId,
      email: null,
    });

    const authed = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(authed.status).toBe(200);
    expect(authed.body.data).toEqual({
      id: employeeId,
      email: null,
      companyId,
      roleId: USER_ROLES.QC,
      permissions: [],
      deviceId: approvedDeviceId,
      sessionId: testSessionId,
    });
  });

  it('POST /api/v1/users enforces role creation hierarchy (T-AUTHZ-02, T-AUTHZ-04, T-AUTHZ-06, T-AUTHZ-07)', async () => {
    const ownerToken = signTestToken({
      userId: ownerId,
      companyId,
      roleId: USER_ROLES.OWNER,
      email: 'owner@precision.com',
    });
    const adminToken = signTestToken({
      userId: adminId,
      companyId,
      roleId: USER_ROLES.ADMIN,
      email: 'admin@precision.com',
    });
    const employeeToken = signTestToken({
      userId: employeeId,
      companyId,
      roleId: USER_ROLES.PROGRAMMER_PLANNER,
      email: null,
    });

    const ownerCreateOwner = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        roleId: USER_ROLES.OWNER,
        fullName: 'Second Owner',
        email: 'second@precision.com',
        password: 'StrongPassword1!',
      });
    expect(ownerCreateOwner.status).toBe(403);

    const adminCreateAdmin = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        fullName: 'Second Admin',
        email: 'admin2@precision.com',
        password: 'StrongPassword1!',
      });
    expect(adminCreateAdmin.status).toBe(403);

    const empCreateEmp = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        roleId: USER_ROLES.QC,
        fullName: 'Unauthorized Create',
        username: 'unauth.qc',
        password: 'StrongPassword1!',
      });
    expect(empCreateEmp.status).toBe(403);

    const clientCompanyIdInjected = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        companyId: randomUUID(),
        roleId: USER_ROLES.QC,
        fullName: 'QC Inspector',
        username: 'qc.user',
        password: 'StrongPassword1!',
      });
    expect(clientCompanyIdInjected.status).toBe(422);

    hoistedMocks.withTenantTransaction.mockImplementationOnce(
      async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
          user: {
            create: vi.fn().mockResolvedValue({
              id: randomUUID(),
              companyId,
              roleId: USER_ROLES.QC,
              email: null,
              username: 'qc.user',
              fullName: 'QC Inspector',
              isActive: true,
              lastLoginAt: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            }),
          },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    const createdRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        roleId: USER_ROLES.QC,
        fullName: 'QC Inspector',
        username: 'qc.user',
        password: 'StrongPassword1!',
      });
    expect(createdRes.status).toBe(201);
    expect(createdRes.body.data.companyId).toBe(companyId);
    expect(createdRes.body.data.roleId).toBe(USER_ROLES.QC);
  });

  it('POST /api/v1/users/transfer-ownership authorizes only Owner', async () => {
    const adminToken = signTestToken({
      userId: adminId,
      companyId,
      roleId: USER_ROLES.ADMIN,
      email: 'admin@precision.com',
    });
    const denied = await request(app)
      .post('/api/v1/users/transfer-ownership')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        newOwnerId: employeeId,
        newOwnerEmail: 'promoted@precision.com',
      });
    expect(denied.status).toBe(403);
  });

  it('PATCH /api/v1/companies/me forbids non-Owner/Admin roles', async () => {
    const qcToken = signTestToken({
      userId: employeeId,
      companyId,
      roleId: USER_ROLES.QC,
      email: null,
    });

    const forbidden = await request(app)
      .patch('/api/v1/companies/me')
      .set('Authorization', `Bearer ${qcToken}`)
      .send({ name: 'Tampered Name' });
    expect(forbidden.status).toBe(403);
  });
});
