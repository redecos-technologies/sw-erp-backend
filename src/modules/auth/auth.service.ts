import { randomUUID } from 'node:crypto';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server';
import argon2 from 'argon2';
import { logger } from '../../config/logger.js';
import { invalidateDeviceSessionCacheByUser } from '../../infrastructure/auth/device-session-cache.js';
import {
  signDeviceAuthToken,
  signEnrollmentToken,
} from '../../infrastructure/auth/token.service.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import {
  executeCompanyOnboardingTransaction,
  lookupUserByEmailForAuth,
  lookupUserByUsernameForAuth,
  type AuthLookupRow,
} from '../../infrastructure/prisma/system-operations.js';
import {
  executeTenantTransaction,
  withTenantTransaction,
} from '../../infrastructure/prisma/tenant-transaction.js';
import { DEVICE_STATUS } from '../../shared/constants/devices.js';
import { DEFAULT_COMPANY_TIMEZONE } from '../../shared/utils/datetime.js';
import { assertUserRoleId, USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
} from '../../shared/errors/index.js';
import {
  issueAuthenticationOptionsInTx,
  issueRegistrationOptionsInTx,
} from '../devices/devices.challenges.js';
import { findUserDevicesForLogin } from '../devices/devices.repository.js';
import { revokeSessionsByUserInTx } from '../sessions/sessions.repository.js';
import type { ChangePasswordInput, LoginInput, RegisterCompanyInput } from './auth.schemas.js';

let dummyHashPromise: Promise<string> | undefined;

function getDummyArgon2Hash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = argon2.hash('sw-erp-timing-safety-dummy-secret', {
      type: argon2.argon2id,
    });
  }
  return dummyHashPromise;
}

export interface AuthUserSummary {
  id: string;
  fullName: string;
  roleId: UserRoleId;
}

export interface RegisterCompanyResult {
  status: 'DEVICE_ENROLLMENT_REQUIRED';
  onboardingRequired: true;
  enrollmentToken: string;
  registrationOptions: PublicKeyCredentialCreationOptionsJSON;
  expiresAt: Date;
  company: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
  };
  user: AuthUserSummary & { email: string };
}

export type LoginResult =
  | {
    status: 'DEVICE_REGISTRATION_REQUIRED';
    enrollmentToken: string;
    registrationOptions: PublicKeyCredentialCreationOptionsJSON;
    expiresAt: Date;
    user: AuthUserSummary;
  }
  | {
    status: 'WEBAUTHN_REQUIRED';
    authChallengeToken: string;
    authenticationOptions: PublicKeyCredentialRequestOptionsJSON;
    expiresAt: Date;
    user: AuthUserSummary;
  };

export interface VerifiedPasswordIdentity {
  userId: string;
  companyId: string;
  roleId: UserRoleId;
  fullName: string;
  email: string | null;
  identifierLabel: string;
}

async function verifyLookupRow(
  row: AuthLookupRow | undefined,
  password: string,
  email: string | null,
  identifierLabel: string,
): Promise<VerifiedPasswordIdentity> {
  if (!row) {
    const dummyHash = await getDummyArgon2Hash();
    await argon2.verify(dummyHash, password).catch(() => false);
    throw new UnauthorizedError('Invalid credentials');
  }

  const valid = await argon2.verify(row.password_hash, password);
  if (!valid) {
    throw new UnauthorizedError('Invalid credentials');
  }

  if (!row.company_active) {
    throw new ForbiddenError('Company account is suspended');
  }
  if (!row.is_active) {
    throw new ForbiddenError('Account is deactivated');
  }

  return {
    userId: row.user_id,
    companyId: row.company_id,
    roleId: assertUserRoleId(row.role_id),
    fullName: row.full_name,
    email,
    identifierLabel,
  };
}

/**
 * Verifies user password and active flags via SECURITY DEFINER lookup,
 * returning verified identity without issuing any ERP session token.
 */
export async function authenticatePasswordForDeviceFlow(
  input: LoginInput,
): Promise<VerifiedPasswordIdentity> {
  if ('email' in input) {
    const row = await lookupUserByEmailForAuth(input.email);
    return verifyLookupRow(row, input.password, input.email, input.email);
  }

  const row = await lookupUserByUsernameForAuth(input.companySlug, input.username);
  return verifyLookupRow(row, input.password, null, `${input.username}@${input.companySlug}`);
}

/**
 * Registers a new tenant company and initial Owner (role_id = 1) atomically,
 * returning a restricted enrollment session & WebAuthn registration options.
 * Normal ERP access tokens are never issued until first Owner WebAuthn succeeds.
 */
export async function registerCompany(input: RegisterCompanyInput): Promise<RegisterCompanyResult> {
  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
  const newCompanyId = randomUUID();

  try {
    const { company, owner, registration } = await executeCompanyOnboardingTransaction(
      newCompanyId,
      async (tx) => {
        const createdCompany = await tx.company.create({
          data: {
            id: newCompanyId,
            name: input.companyName,
            slug: input.companySlug,
            ...(input.industry !== undefined ? { industry: input.industry } : {}),
            ...(input.address !== undefined ? { address: input.address } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.companyEmail !== undefined ? { email: input.companyEmail } : {}),
            timezone: input.timezone ?? DEFAULT_COMPANY_TIMEZONE,
          },
          select: {
            id: true,
            name: true,
            slug: true,
            timezone: true,
          },
        });

        const createdOwner = await tx.user.create({
          data: {
            companyId: createdCompany.id,
            roleId: USER_ROLES.OWNER,
            email: input.email,
            passwordHash,
            fullName: input.fullName,
          },
          select: {
            id: true,
            fullName: true,
            roleId: true,
          },
        });

        const ownerRoleId = assertUserRoleId(createdOwner.roleId);
        const reg = await issueRegistrationOptionsInTx(tx, {
          companyId: createdCompany.id,
          userId: createdOwner.id,
          roleId: ownerRoleId,
          userName: input.email,
          userDisplayName: createdOwner.fullName,
        });

        return { company: createdCompany, owner: createdOwner, registration: reg };
      },
    );

    const ownerRoleId = assertUserRoleId(owner.roleId);
    const enrollmentToken = signEnrollmentToken({
      sub: owner.id,
      companyId: company.id,
      email: input.email,
      roleId: ownerRoleId,
    });

    logger.info(
      { companyId: company.id, ownerId: owner.id },
      'Company registered; initial Owner WebAuthn enrollment initiated',
    );

    return {
      status: 'DEVICE_ENROLLMENT_REQUIRED',
      onboardingRequired: true,
      enrollmentToken,
      registrationOptions: registration.options,
      expiresAt: registration.expiresAt,
      company,
      user: {
        id: owner.id,
        fullName: owner.fullName,
        email: input.email,
        roleId: ownerRoleId,
      },
    };
  } catch (error) {
    if (isUniqueConstraintError(error, 'slug')) {
      throw new ConflictError(
        'A company with this identifier already exists. Please choose a different one.',
      );
    }
    if (isUniqueConstraintError(error, 'email')) {
      throw new ConflictError('An account with this email address already exists.');
    }
    if (isUniqueConstraintError(error)) {
      throw new ConflictError('A company or user with these unique details already exists.');
    }
    throw error;
  }
}

/**
 * Step 1 of login: verifies credentials, active status, and inspects user devices.
 * Never issues a normal ERP JWT directly; returns WebAuthn authentication or
 * restricted device registration instructions.
 */
export async function login(input: LoginInput): Promise<LoginResult> {
  const verified = await authenticatePasswordForDeviceFlow(input);

  return executeTenantTransaction(verified.companyId, async (tx) => {
    const devices = await findUserDevicesForLogin(tx, verified.companyId, verified.userId);

    // No registered devices yet → restricted enrollment flow (recoverable for onboarding)
    if (devices.length === 0) {
      const registration = await issueRegistrationOptionsInTx(tx, {
        companyId: verified.companyId,
        userId: verified.userId,
        roleId: verified.roleId,
        userName: verified.identifierLabel,
        userDisplayName: verified.fullName,
      });

      const enrollmentToken = signEnrollmentToken({
        sub: verified.userId,
        companyId: verified.companyId,
        email: verified.email,
        roleId: verified.roleId,
      });

      return {
        status: 'DEVICE_REGISTRATION_REQUIRED',
        enrollmentToken,
        registrationOptions: registration.options,
        expiresAt: registration.expiresAt,
        user: {
          id: verified.userId,
          fullName: verified.fullName,
          roleId: verified.roleId,
        },
      };
    }

    const approvedDevices = devices.filter((d) => d.status === DEVICE_STATUS.APPROVED);
    if (approvedDevices.length === 0) {
      if (devices.some((d) => d.status === DEVICE_STATUS.PENDING)) {
        throw new ForbiddenError('Your registered device is awaiting Owner approval.', {
          code: 'DEVICE_PENDING_APPROVAL',
        });
      }
      if (devices.some((d) => d.status === DEVICE_STATUS.REVOKED)) {
        throw new ForbiddenError(
          'Your registered device access has been revoked. Contact the company owner.',
          { code: 'DEVICE_REVOKED' },
        );
      }
      throw new ForbiddenError('Your device registration was rejected by the company owner.', {
        code: 'DEVICE_REJECTED',
      });
    }

    const authOptions = await issueAuthenticationOptionsInTx(tx, {
      companyId: verified.companyId,
      userId: verified.userId,
    });

    const authChallengeToken = signDeviceAuthToken({
      sub: verified.userId,
      companyId: verified.companyId,
      email: verified.email,
      roleId: verified.roleId,
    });

    return {
      status: 'WEBAUTHN_REQUIRED',
      authChallengeToken,
      authenticationOptions: authOptions.options,
      expiresAt: authOptions.expiresAt,
      user: {
        id: verified.userId,
        fullName: verified.fullName,
        roleId: verified.roleId,
      },
    };
  });
}

export async function changePassword(input: ChangePasswordInput): Promise<{ changed: true }> {
  const actor = getRequiredTenantContext();

  if (input.currentPassword === input.newPassword) {
    throw new BadRequestError('New password must be different from your current password.');
  }

  await withTenantTransaction(async (tx) => {
    const user = await tx.user.findFirst({
      where: {
        id: actor.userId,
        companyId: actor.companyId,
      },
      select: {
        id: true,
        passwordHash: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedError('Active user account not found.');
    }

    const valid = await argon2.verify(user.passwordHash, input.currentPassword);
    if (!valid) {
      throw new UnauthorizedError('Current password is incorrect.');
    }

    const nextPasswordHash = await argon2.hash(input.newPassword, { type: argon2.argon2id });
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: nextPasswordHash },
    });

    await revokeSessionsByUserInTx(tx, actor.companyId, user.id, 'PASSWORD_CHANGED');
  });

  invalidateDeviceSessionCacheByUser(actor.companyId, actor.userId);
  logger.info(
    {
      companyId: actor.companyId,
      userId: actor.userId,
    },
    'User password updated; all active sessions invalidated',
  );

  return { changed: true };
}
