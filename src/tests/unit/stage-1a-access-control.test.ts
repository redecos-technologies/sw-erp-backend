import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import {
  clearDeviceSessionCache,
  validateApprovedDeviceSession,
} from '../../infrastructure/auth/device-session-cache.js';
import {
  signEnrollmentToken,
  signErpAccessToken,
} from '../../infrastructure/auth/token.service.js';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { DEVICE_STATUS } from '../../shared/constants/devices.js';
import {
  assertUserRoleId,
  isUserRoleId,
  USER_ROLES,
  USER_ROLE_LABELS,
  type UserRoleId,
} from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../shared/errors/index.js';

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

import * as authService from '../../modules/auth/auth.service.js';
import * as usersService from '../../modules/users/users.service.js';

describe('Stage 1A — Numeric Role Constants & Guards', () => {
  it('defines immutable numeric role IDs 1 through 6 matching specification', () => {
    expect(USER_ROLES.OWNER).toBe(1);
    expect(USER_ROLES.ADMIN).toBe(2);
    expect(USER_ROLES.PROGRAMMER_PLANNER).toBe(3);
    expect(USER_ROLES.SHOP_FLOOR_IC).toBe(4);
    expect(USER_ROLES.QC).toBe(5);
    expect(USER_ROLES.DISPATCH_BILLING).toBe(6);

    expect(Object.keys(USER_ROLE_LABELS)).toHaveLength(6);
    expect(isUserRoleId(1)).toBe(true);
    expect(isUserRoleId(6)).toBe(true);
    expect(isUserRoleId(0)).toBe(false);
    expect(isUserRoleId(7)).toBe(false);
    expect(isUserRoleId(2.5)).toBe(false);

    expect(assertUserRoleId(USER_ROLES.QC)).toBe(5);
    expect(() => assertUserRoleId(99)).toThrow(/Invalid system role_id/);
  });

  it('enforces CREATION_PERMISSIONS matrix across all 6 actor/target combinations (T-AUTHZ-01..07)', () => {
    const allRoles = Object.values(USER_ROLES) as UserRoleId[];

    for (const targetRole of allRoles) {
      if (targetRole === USER_ROLES.ADMIN) {
        expect(() =>
          usersService.assertCanCreateAccount(USER_ROLES.OWNER, targetRole),
        ).not.toThrow();
      } else {
        expect(() => usersService.assertCanCreateAccount(USER_ROLES.OWNER, targetRole)).toThrow(
          ForbiddenError,
        );
      }
    }

    for (const targetRole of allRoles) {
      if (targetRole === USER_ROLES.OWNER || targetRole === USER_ROLES.ADMIN) {
        expect(() => usersService.assertCanCreateAccount(USER_ROLES.ADMIN, targetRole)).toThrow(
          ForbiddenError,
        );
      } else {
        expect(() =>
          usersService.assertCanCreateAccount(USER_ROLES.ADMIN, targetRole),
        ).not.toThrow();
      }
    }

    const employeeRoles: UserRoleId[] = [
      USER_ROLES.PROGRAMMER_PLANNER,
      USER_ROLES.SHOP_FLOOR_IC,
      USER_ROLES.QC,
      USER_ROLES.DISPATCH_BILLING,
    ];
    for (const actorRole of employeeRoles) {
      for (const targetRole of allRoles) {
        expect(() => usersService.assertCanCreateAccount(actorRole, targetRole)).toThrow(
          ForbiddenError,
        );
      }
    }
  });
});

describe('Stage 1A — Owner Lifecycle Guards & Ownership Transfer', () => {
  const companyId = randomUUID();
  const ownerId = randomUUID();
  const employeeId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
    clearDeviceSessionCache();
  });

  it('guards block direct deactivation, deletion, and role modification of active Owner', async () => {
    const fakeTx = {
      user: {
        findFirst: vi.fn().mockResolvedValue({
          id: ownerId,
          companyId,
          roleId: USER_ROLES.OWNER,
        }),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(usersService.guardOwnerDeactivation(companyId, ownerId, fakeTx)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(usersService.guardOwnerDeletion(companyId, ownerId, fakeTx)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(usersService.guardOwnerRoleChange(companyId, ownerId, fakeTx)).rejects.toThrow(
      ForbiddenError,
    );

    await expect(
      usersService.guardOwnerDeactivation(companyId, employeeId, fakeTx),
    ).resolves.toBeUndefined();
  });

  it('rejects non-Owner actors calling transferOwnership with 403 (T-OWN-14)', async () => {
    await runWithTenantContext(
      { companyId, userId: employeeId, roleId: USER_ROLES.ADMIN },
      async () => {
        await expect(
          usersService.transferOwnership(randomUUID(), 'next-owner@example.com'),
        ).rejects.toThrow(ForbiddenError);
      },
    );
    expect(hoistedMocks.withTenantTransaction).not.toHaveBeenCalled();
  });

  it('re-checks currentOwner inside FOR UPDATE lock so stale owners fail cleanly (T-OWN-06)', async () => {
    const staleOwnerId = randomUUID();
    const realCurrentOwnerId = randomUUID();

    hoistedMocks.withTenantTransaction.mockImplementation(
      async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
          $queryRaw: vi.fn().mockResolvedValue([{ id: companyId }]),
          user: {
            findFirst: vi.fn().mockResolvedValueOnce({
              id: realCurrentOwnerId,
              companyId,
              roleId: USER_ROLES.OWNER,
            }),
          },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    await runWithTenantContext(
      { companyId, userId: staleOwnerId, roleId: USER_ROLES.OWNER },
      async () => {
        await expect(
          usersService.transferOwnership(employeeId, 'new-owner@example.com'),
        ).rejects.toThrow(ForbiddenError);
      },
    );
  });

  it('verifies target belongs to same company, is active, and holds an employee role (T-OWN-15)', async () => {
    hoistedMocks.withTenantTransaction.mockImplementationOnce(
      async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const findFirst = vi
          .fn()
          .mockResolvedValueOnce({ id: ownerId, companyId, roleId: USER_ROLES.OWNER })
          .mockResolvedValueOnce(null);
        const tx = {
          $queryRaw: vi.fn().mockResolvedValue([{ id: companyId }]),
          user: { findFirst },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    await runWithTenantContext(
      { companyId, userId: ownerId, roleId: USER_ROLES.OWNER },
      async () => {
        await expect(
          usersService.transferOwnership(employeeId, 'new-owner@example.com'),
        ).rejects.toThrow(NotFoundError);
      },
    );

    hoistedMocks.withTenantTransaction.mockImplementationOnce(
      async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const findFirst = vi
          .fn()
          .mockResolvedValueOnce({ id: ownerId, companyId, roleId: USER_ROLES.OWNER })
          .mockResolvedValueOnce({
            id: employeeId,
            companyId,
            roleId: USER_ROLES.PROGRAMMER_PLANNER,
            isActive: false,
            username: 'jdoe',
          });
        const tx = {
          $queryRaw: vi.fn().mockResolvedValue([{ id: companyId }]),
          user: { findFirst },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    await runWithTenantContext(
      { companyId, userId: ownerId, roleId: USER_ROLES.OWNER },
      async () => {
        await expect(
          usersService.transferOwnership(employeeId, 'new-owner@example.com'),
        ).rejects.toThrow(BadRequestError);
      },
    );

    hoistedMocks.withTenantTransaction.mockImplementationOnce(
      async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const findFirst = vi
          .fn()
          .mockResolvedValueOnce({ id: ownerId, companyId, roleId: USER_ROLES.OWNER })
          .mockResolvedValueOnce({
            id: employeeId,
            companyId,
            roleId: USER_ROLES.ADMIN,
            isActive: true,
            username: null,
          });
        const tx = {
          $queryRaw: vi.fn().mockResolvedValue([{ id: companyId }]),
          user: { findFirst },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    await runWithTenantContext(
      { companyId, userId: ownerId, roleId: USER_ROLES.OWNER },
      async () => {
        await expect(
          usersService.transferOwnership(employeeId, 'new-owner@example.com'),
        ).rejects.toThrow(ForbiddenError);
      },
    );
  });

  it('demotes existing Owner (roleId = 2) BEFORE promoting target employee (roleId = 1, email set, username = null)', async () => {
    const updateCalls: Array<{ where: unknown; data: unknown }> = [];

    hoistedMocks.withTenantTransaction.mockImplementationOnce(
      async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const findFirst = vi
          .fn()
          .mockResolvedValueOnce({ id: ownerId, companyId, roleId: USER_ROLES.OWNER })
          .mockResolvedValueOnce({
            id: employeeId,
            companyId,
            roleId: USER_ROLES.PROGRAMMER_PLANNER,
            isActive: true,
            username: 'jdoe',
          })
          .mockResolvedValueOnce(null);

        const update = vi
          .fn()
          .mockImplementation(async (args: { where: unknown; data: unknown }) => {
            updateCalls.push(args);
            return args;
          });

        const tx = {
          $queryRaw: vi.fn().mockResolvedValue([{ id: companyId }]),
          user: { findFirst, update },
          userSession: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
          refreshToken: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    const result = await runWithTenantContext(
      { companyId, userId: ownerId, roleId: USER_ROLES.OWNER },
      async () => usersService.transferOwnership(employeeId, 'new-owner@example.com'),
    );

    expect(result).toEqual({
      previousOwnerId: ownerId,
      newOwnerId: employeeId,
      roleId: USER_ROLES.OWNER,
    });
    expect(updateCalls).toEqual([
      { where: { id: ownerId }, data: { roleId: USER_ROLES.ADMIN } },
      {
        where: { id: employeeId },
        data: {
          roleId: USER_ROLES.OWNER,
          email: 'new-owner@example.com',
          username: null,
        },
      },
    ]);
  });
});

describe('Stage 1A & Device Auth — Auth Service & Security Middlewares', () => {
  const companyId = randomUUID();
  const userId = randomUUID();
  const deviceId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
    clearDeviceSessionCache();
  });

  it('gates email & username logins behind WebAuthn challenges and never issues ERP JWT on password alone', async () => {
    const hash = await argon2.hash('StrongPass123!', { type: argon2.argon2id });

    // Missing user -> 401
    hoistedMocks.lookupUserByEmailForAuth.mockResolvedValueOnce(undefined);
    await expect(
      authService.login({ email: 'nobody@example.com', password: 'StrongPass123!' }),
    ).rejects.toThrow(UnauthorizedError);

    // Inactive company -> 403
    hoistedMocks.lookupUserByEmailForAuth.mockResolvedValueOnce({
      user_id: userId,
      company_id: companyId,
      role_id: USER_ROLES.OWNER,
      password_hash: hash,
      full_name: 'Alice Owner',
      is_active: true,
      company_active: false,
    });
    await expect(
      authService.login({ email: 'alice@example.com', password: 'StrongPass123!' }),
    ).rejects.toThrow(ForbiddenError);

    // Approved employee device -> returns WEBAUTHN_REQUIRED with authChallengeToken (no accessToken)
    hoistedMocks.lookupUserByUsernameForAuth.mockResolvedValueOnce({
      user_id: userId,
      company_id: companyId,
      role_id: USER_ROLES.QC,
      password_hash: hash,
      full_name: 'Bob Inspector',
      is_active: true,
      company_active: true,
    });
    hoistedMocks.executeTenantTransaction.mockImplementationOnce(
      async (_cid: string, cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
          userDevice: {
            findMany: vi.fn().mockResolvedValue([
              {
                id: deviceId,
                credentialId: 'cred-123',
                transports: ['internal'],
                status: DEVICE_STATUS.APPROVED,
              },
            ]),
          },
          webAuthnChallenge: {
            create: vi.fn().mockResolvedValue({
              id: randomUUID(),
              challenge: 'test-challenge',
              expiresAt: new Date(Date.now() + 60_000),
            }),
          },
        } as unknown as Prisma.TransactionClient;
        return cb(tx);
      },
    );

    const loginRes = await authService.login({
      companySlug: 'acme-cnc',
      username: 'bob.qc',
      password: 'StrongPass123!',
    });

    expect(loginRes.status).toBe('WEBAUTHN_REQUIRED');
    if (loginRes.status === 'WEBAUTHN_REQUIRED') {
      expect(typeof loginRes.authChallengeToken).toBe('string');
      expect(loginRes.authenticationOptions.allowCredentials?.[0]?.id).toBe('cred-123');
    }
    expect(loginRes.user).toEqual({
      id: userId,
      fullName: 'Bob Inspector',
      roleId: USER_ROLES.QC,
    });
  });

  it('maps P2002 slug duplicate during company registration to ConflictError', async () => {
    const knownError = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`slug`)',
      {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['slug'] },
      },
    );
    hoistedMocks.executeCompanyOnboardingTransaction.mockRejectedValueOnce(knownError);

    await expect(
      authService.registerCompany({
        companyName: 'Acme CNC',
        companySlug: 'acme-cnc',
        fullName: 'Alice Owner',
        email: 'alice@acme.com',
        password: 'StrongPass123!',
      }),
    ).rejects.toThrow(ConflictError);
  });

  it('validates async device-aware authenticate, authorize, and resolveCompany middleware chain', async () => {
    // Restricted enrollment token MUST be rejected by authenticate middleware
    const restrictedToken = signEnrollmentToken({
      sub: userId,
      companyId,
      email: null,
      roleId: USER_ROLES.QC,
    });
    const nextMock = vi.fn();
    await authenticate(
      { headers: { authorization: `Bearer ${restrictedToken}` } } as unknown as Request,
      {} as Response,
      nextMock as unknown as NextFunction,
    );
    expect(nextMock).toHaveBeenCalledWith(expect.any(UnauthorizedError));

    const sessionId = randomUUID();

    // Normal ERP JWT with APPROVED device + ACTIVE session passes cleanly
    const token = signErpAccessToken({
      sub: userId,
      companyId,
      email: null,
      roleId: USER_ROLES.QC,
      permissions: ['qc:inspect'],
      deviceId,
      sessionId,
    });

    hoistedMocks.executeTenantTransaction.mockImplementation(
      async (_cid: string, cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
            userSession: {
              findFirst: vi.fn().mockResolvedValue({
                id: sessionId,
                status: 'ACTIVE',
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: { isActive: true, roleId: USER_ROLES.QC },
                company: { isActive: true },
                device: { status: DEVICE_STATUS.APPROVED },
              }),
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
    );

    const req = {
      headers: { authorization: `Bearer ${token}` },
    } as unknown as Request;
    const res = {} as Response;
    const okNext = vi.fn();

    await authenticate(req, res, okNext as unknown as NextFunction);
    expect(okNext).toHaveBeenCalledWith();
    expect(req.user).toEqual({
      id: userId,
      email: null,
      companyId,
      roleId: USER_ROLES.QC,
      permissions: ['qc:inspect'],
      deviceId,
      sessionId,
    });

    const guard = authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN]);
    expect(() => guard(req, res, okNext as unknown as NextFunction)).toThrow(ForbiddenError);

    const qcGuard = authorize([USER_ROLES.QC]);
    qcGuard(req, res, okNext as unknown as NextFunction);

    let resolvedCompanyId: string | undefined;
    resolveCompany(req, res, (() => {
      resolvedCompanyId = req.tenant?.companyId;
    }) as NextFunction);

    expect(resolvedCompanyId).toBe(companyId);
    expect(req.tenant).toEqual({
      companyId,
      userId,
      roleId: USER_ROLES.QC,
    });

    // Revoked device invalidates existing session on next verification
    clearDeviceSessionCache();
    hoistedMocks.executeTenantTransaction.mockImplementationOnce(
      async (_cid: string, cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
            userSession: {
              findFirst: vi.fn().mockResolvedValue({
                id: sessionId,
                status: 'ACTIVE',
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: { isActive: true, roleId: USER_ROLES.QC },
                company: { isActive: true },
                device: { status: DEVICE_STATUS.REVOKED },
              }),
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
    );

    await expect(
      validateApprovedDeviceSession(companyId, userId, deviceId, USER_ROLES.QC, sessionId),
    ).rejects.toThrow(UnauthorizedError);

    // Stale JWT after role change / ownership transfer MUST be rejected
    clearDeviceSessionCache();
    hoistedMocks.executeTenantTransaction.mockImplementationOnce(
      async (_cid: string, cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        const tx = {
            userSession: {
              findFirst: vi.fn().mockResolvedValue({
                id: sessionId,
                status: 'ACTIVE',
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: { isActive: true, roleId: USER_ROLES.ADMIN },
                company: { isActive: true },
                device: { status: DEVICE_STATUS.APPROVED },
              }),
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
    );

    await expect(
      validateApprovedDeviceSession(companyId, userId, deviceId, USER_ROLES.OWNER, sessionId),
    ).rejects.toThrow(UnauthorizedError);
  });
});
