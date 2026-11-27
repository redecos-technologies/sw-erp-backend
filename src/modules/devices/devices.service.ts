import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { logger } from '../../config/logger.js';
import { sessionConfig } from '../../config/session.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { invalidateDeviceSessionCacheByDevice } from '../../infrastructure/auth/device-session-cache.js';
import {
  signEnrollmentToken,
  signErpAccessToken,
} from '../../infrastructure/auth/token.service.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { listPermissionsForRole } from '../../infrastructure/prisma/system-operations.js';
import {
  executeTenantTransaction,
  withTenantTransaction,
} from '../../infrastructure/prisma/tenant-transaction.js';
import {
  DEVICE_STATUS,
  WEBAUTHN_CHALLENGE_TYPE,
  type DeviceStatus,
} from '../../shared/constants/devices.js';
import { assertUserRoleId, USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../shared/errors/index.js';
import type { DeviceFlowActor } from '../../shared/types/index.js';
import { authenticatePasswordForDeviceFlow } from '../auth/auth.service.js';
import { revokeSessionsByDeviceInTx } from '../sessions/sessions.repository.js';
import {
  issueSessionForAuthenticatedDeviceInTx,
  type SessionClientMetadata,
} from '../sessions/sessions.service.js';
import { findActiveOwnerInCompany, lockActiveCompanyRow } from '../users/users.repository.js';
import {
  issueAuthenticationOptionsInTx,
  issueRegistrationOptionsInTx,
} from './devices.challenges.js';
import {
  consumeChallengeAtomically,
  countCompanyDevices,
  createUserDeviceRecord,
  findCredentialForAuthentication,
  findDeviceInCompanyById,
  listDevicesInCompany,
  listPendingDevicesForOwner,
  updateDeviceStatusInCompany,
  type DeviceSummaryDto,
} from './devices.repository.js';
import type {
  AuthenticationVerifyInput,
  EnrollmentSessionInput,
  ListDevicesQuery,
  RegistrationVerifyInput,
} from './devices.schemas.js';
import {
  extractChallengeFromClientDataJSON,
  verifyWebAuthnAuthentication,
  verifyWebAuthnRegistration,
} from './devices.webauthn.js';

function cleanRegistrationResponse(
  raw: RegistrationVerifyInput['response'],
): RegistrationResponseJSON {
  return {
    id: raw.id,
    rawId: raw.rawId,
    type: raw.type,
    clientExtensionResults: raw.clientExtensionResults,
    ...(raw.authenticatorAttachment !== undefined
      ? { authenticatorAttachment: raw.authenticatorAttachment }
      : {}),
    response: {
      clientDataJSON: raw.response.clientDataJSON,
      attestationObject: raw.response.attestationObject,
      ...(raw.response.authenticatorData !== undefined
        ? { authenticatorData: raw.response.authenticatorData }
        : {}),
      ...(raw.response.transports !== undefined ? { transports: raw.response.transports } : {}),
      ...(raw.response.publicKeyAlgorithm !== undefined
        ? { publicKeyAlgorithm: raw.response.publicKeyAlgorithm }
        : {}),
      ...(raw.response.publicKey !== undefined ? { publicKey: raw.response.publicKey } : {}),
    },
  };
}

function cleanAuthenticationResponse(
  raw: AuthenticationVerifyInput['response'],
): AuthenticationResponseJSON {
  return {
    id: raw.id,
    rawId: raw.rawId,
    type: raw.type,
    clientExtensionResults: raw.clientExtensionResults,
    ...(raw.authenticatorAttachment !== undefined
      ? { authenticatorAttachment: raw.authenticatorAttachment }
      : {}),
    response: {
      clientDataJSON: raw.response.clientDataJSON,
      authenticatorData: raw.response.authenticatorData,
      signature: raw.response.signature,
      ...(raw.response.userHandle !== undefined ? { userHandle: raw.response.userHandle } : {}),
    },
  };
}

export async function createEnrollmentSession(input: EnrollmentSessionInput) {
  const verifiedUser = await authenticatePasswordForDeviceFlow(input);
  const deviceName = 'deviceName' in input ? input.deviceName : undefined;

  const enrollmentToken = signEnrollmentToken({
    sub: verifiedUser.userId,
    companyId: verifiedUser.companyId,
    email: verifiedUser.email,
    roleId: verifiedUser.roleId,
  });

  const registration = await executeTenantTransaction(verifiedUser.companyId, async (tx) =>
    issueRegistrationOptionsInTx(tx, {
      companyId: verifiedUser.companyId,
      userId: verifiedUser.userId,
      roleId: verifiedUser.roleId,
      userName: verifiedUser.identifierLabel,
      userDisplayName: verifiedUser.fullName,
      ...(deviceName !== undefined ? { deviceName } : {}),
    }),
  );

  return {
    status: 'DEVICE_ENROLLMENT_REQUIRED' as const,
    enrollmentToken,
    registrationOptions: registration.options,
    expiresAt: registration.expiresAt,
    user: {
      id: verifiedUser.userId,
      fullName: verifiedUser.fullName,
      roleId: verifiedUser.roleId,
    },
  };
}

export async function generateRegistrationOptionsForActor(
  actor: DeviceFlowActor,
  deviceName?: string,
) {
  return executeTenantTransaction(actor.companyId, async (tx) => {
    const user = await tx.user.findFirst({
      where: { id: actor.userId, companyId: actor.companyId, isActive: true },
      select: { id: true, email: true, username: true, fullName: true, roleId: true },
    });
    if (!user) {
      throw new UnauthorizedError('Active user not found in company');
    }

    const roleId = assertUserRoleId(user.roleId);
    const identifier = user.email ?? user.username ?? user.id;

    return issueRegistrationOptionsInTx(tx, {
      companyId: actor.companyId,
      userId: user.id,
      roleId,
      userName: identifier,
      userDisplayName: user.fullName,
      ...(deviceName !== undefined ? { deviceName } : {}),
    });
  });
}

export interface RegistrationVerificationResult {
  status: DeviceStatus;
  trustedViaOnboarding: boolean;
  device: DeviceSummaryDto;
  accessToken?: string;
  expiresIn?: number;
  sessionId?: string;
  rawRefreshToken?: string;
  user?: {
    id: string;
    fullName: string;
    roleId: UserRoleId;
  };
}

export async function verifyRegistrationForActor(
  actor: DeviceFlowActor,
  input: RegistrationVerifyInput,
  metadata?: SessionClientMetadata,
): Promise<RegistrationVerificationResult> {
  const clientChallenge = extractChallengeFromClientDataJSON(
    input.response.response.clientDataJSON,
  );
  const cleanedResponse = cleanRegistrationResponse(input.response);

  // Consume challenge in its own committed transaction so failed WebAuthn attempts
  // permanently burn the single-use challenge and cannot be replayed/probed.
  const consumed = await executeTenantTransaction(actor.companyId, (tx) =>
    consumeChallengeAtomically(tx, {
      companyId: actor.companyId,
      userId: actor.userId,
      challenge: clientChallenge,
      allowedTypes: [
        WEBAUTHN_CHALLENGE_TYPE.ONBOARDING_REGISTRATION,
        WEBAUTHN_CHALLENGE_TYPE.DEVICE_REGISTRATION,
      ],
    }),
  );

  if (!consumed) {
    throw new UnauthorizedError('Registration challenge is invalid, expired, or already used.');
  }

  let verifiedResult: Awaited<ReturnType<typeof verifyWebAuthnRegistration>>;
  try {
    verifiedResult = await verifyWebAuthnRegistration({
      response: cleanedResponse,
      expectedChallenge: consumed.challenge,
    });
  } catch (err) {
    throw new UnauthorizedError(
      err instanceof Error ? err.message : 'WebAuthn registration verification failed.',
    );
  }

  if (!verifiedResult.verified || !verifiedResult.registrationInfo) {
    throw new UnauthorizedError('WebAuthn registration verification failed.');
  }

  try {
    const txResult = await executeTenantTransaction(actor.companyId, async (tx) => {
      // Lock company row to serialize first-Owner auto-trust determination across concurrent attempts.
      const locked = await lockActiveCompanyRow(tx, actor.companyId);
      if (!locked) {
        throw new NotFoundError('Active company not found.');
      }

      const user = await tx.user.findFirst({
        where: { id: actor.userId, companyId: actor.companyId, isActive: true },
        select: { id: true, fullName: true, roleId: true, email: true },
      });
      if (!user) {
        throw new UnauthorizedError('User account is missing or inactive.');
      }

      const roleId = assertUserRoleId(user.roleId);
      const companyDeviceCount = await countCompanyDevices(tx, actor.companyId);

      // Strictly backend-enforced first Owner device auto-trust (client flags never trusted)
      const isFirstOwnerDevice = roleId === USER_ROLES.OWNER && companyDeviceCount === 0;
      const now = new Date();
      const { credential, credentialDeviceType, credentialBackedUp } =
        verifiedResult.registrationInfo;

      const createdDevice = await createUserDeviceRecord(tx, {
        companyId: actor.companyId,
        userId: user.id,
        credentialId: credential.id,
        publicKey: credential.publicKey,
        counter: BigInt(credential.counter),
        deviceName: input.deviceName ?? consumed.device_name ?? null,
        authenticatorType: credentialDeviceType,
        credentialBackedUp,
        transports: credential.transports ?? [],
        status: isFirstOwnerDevice ? DEVICE_STATUS.APPROVED : DEVICE_STATUS.PENDING,
        trustedViaOnboarding: isFirstOwnerDevice,
        approvedBy: isFirstOwnerDevice ? user.id : null,
        approvedAt: isFirstOwnerDevice ? now : null,
      });

      let sessionTokens: { sessionId: string; rawRefreshToken: string } | undefined;
      if (isFirstOwnerDevice) {
        await tx.user.update({
          where: { id: user.id },
          data: { lastLoginAt: now },
        });
        sessionTokens = await issueSessionForAuthenticatedDeviceInTx(tx, {
          companyId: actor.companyId,
          userId: user.id,
          deviceId: createdDevice.id,
          ...(metadata !== undefined ? { metadata } : {}),
        });
      }

      return {
        isFirstOwnerDevice,
        device: createdDevice,
        sessionTokens,
        user: {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          roleId,
        },
      };
    });

      if (txResult.isFirstOwnerDevice && txResult.sessionTokens) {
        const permissions = await listPermissionsForRole(txResult.user.roleId);
        const accessToken = signErpAccessToken({
          sub: txResult.user.id,
          companyId: actor.companyId,
          email: txResult.user.email,
          roleId: txResult.user.roleId,
          permissions,
          deviceId: txResult.device.id,
          sessionId: txResult.sessionTokens.sessionId,
        });

        logger.info(
          {
            companyId: actor.companyId,
            userId: txResult.user.id,
            deviceId: txResult.device.id,
            sessionId: txResult.sessionTokens.sessionId,
          },
          'Initial Owner device verified and automatically trusted during onboarding',
        );

        return {
          status: DEVICE_STATUS.APPROVED,
          trustedViaOnboarding: true,
          device: txResult.device,
          accessToken,
          expiresIn: sessionConfig.accessTokenTtlSeconds,
          sessionId: txResult.sessionTokens.sessionId,
          rawRefreshToken: txResult.sessionTokens.rawRefreshToken,
          user: {
            id: txResult.user.id,
            fullName: txResult.user.fullName,
            roleId: txResult.user.roleId,
          },
        };
      }

      logger.info(
        {
          companyId: actor.companyId,
          userId: txResult.user.id,
          deviceId: txResult.device.id,
        },
        'Additional device registered with PENDING status awaiting Owner approval',
      );

      return {
        status: DEVICE_STATUS.PENDING,
        trustedViaOnboarding: false,
        device: txResult.device,
      };
    } catch (error) {
      if (isUniqueConstraintError(error, 'credential_id')) {
        throw new ConflictError('This authenticator credential is already registered.');
      }
      if (
        isUniqueConstraintError(error, 'idx_user_devices_one_onboarding_trusted_per_company') ||
        isUniqueConstraintError(error, 'company_id')
      ) {
        throw new ConflictError(
          'Initial Owner device has already been registered for this company. Enroll as a pending device instead.',
        );
      }
      if (isUniqueConstraintError(error)) {
        throw new ConflictError('Device registration conflicts with an existing credential.');
      }
      throw error;
    }
  }

export async function generateAuthenticationOptionsForActor(actor: DeviceFlowActor) {
    return executeTenantTransaction(actor.companyId, async (tx) =>
      issueAuthenticationOptionsInTx(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
      }),
    );
  }

  export async function verifyAuthenticationForActor(
    actor: DeviceFlowActor,
    input: AuthenticationVerifyInput,
    metadata?: SessionClientMetadata,
  ) {
    const clientChallenge = extractChallengeFromClientDataJSON(
      input.response.response.clientDataJSON,
    );
    const cleanedResponse = cleanAuthenticationResponse(input.response);

    // Consume challenge in its own committed transaction so failed assertions burn the nonce.
    const consumed = await executeTenantTransaction(actor.companyId, (tx) =>
      consumeChallengeAtomically(tx, {
        companyId: actor.companyId,
        userId: actor.userId,
        challenge: clientChallenge,
        allowedTypes: [WEBAUTHN_CHALLENGE_TYPE.AUTHENTICATION],
      }),
    );

    if (!consumed) {
      throw new UnauthorizedError('Authentication challenge is invalid, expired, or already used.');
    }

    const txResult = await executeTenantTransaction(actor.companyId, async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: actor.userId, companyId: actor.companyId },
        select: {
          id: true,
          fullName: true,
          email: true,
          roleId: true,
          isActive: true,
          company: { select: { isActive: true } },
        },
      });
      if (!user) {
        throw new UnauthorizedError('User not found in company');
      }
      if (!user.company.isActive) {
        throw new ForbiddenError('Company account is suspended');
      }
      if (!user.isActive) {
        throw new ForbiddenError('Account is deactivated');
      }

      const device = await findCredentialForAuthentication(
        tx,
        actor.companyId,
        actor.userId,
        cleanedResponse.id,
      );

      if (!device) {
        throw new UnauthorizedError('Authenticator credential is not registered to this user.');
      }

      if (device.status === DEVICE_STATUS.PENDING) {
        throw new ForbiddenError('Device is pending Owner approval.', {
          code: 'DEVICE_PENDING_APPROVAL',
        });
      }
      if (device.status === DEVICE_STATUS.REJECTED) {
        throw new ForbiddenError('Device registration was rejected by the Owner.', {
          code: 'DEVICE_REJECTED',
        });
      }
      if (device.status === DEVICE_STATUS.REVOKED) {
        throw new ForbiddenError('Device access has been revoked by the Owner.', {
          code: 'DEVICE_REVOKED',
        });
      }
      if (device.status !== DEVICE_STATUS.APPROVED) {
        throw new ForbiddenError('Device is not approved for authentication.');
      }

      let verification: Awaited<ReturnType<typeof verifyWebAuthnAuthentication>>;
      try {
        verification = await verifyWebAuthnAuthentication({
          response: cleanedResponse,
          expectedChallenge: consumed.challenge,
          credential: {
            id: device.credentialId,
            publicKey: new Uint8Array(device.publicKey),
            counter: Number(device.counter),
            transports: device.transports,
          },
        });
      } catch (err) {
        throw new UnauthorizedError(
          err instanceof Error ? err.message : 'WebAuthn authentication verification failed.',
        );
      }

      if (!verification.verified) {
        throw new UnauthorizedError('WebAuthn authentication verification failed.');
      }

      const now = new Date();

      await tx.userDevice.update({
        where: { id: device.id },
        data: {
          counter: BigInt(verification.authenticationInfo.newCounter),
          lastUsedAt: now,
        },
      });

      await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: now },
      });

      const sessionTokens = await issueSessionForAuthenticatedDeviceInTx(tx, {
        companyId: actor.companyId,
        userId: user.id,
        deviceId: device.id,
        ...(metadata !== undefined ? { metadata } : {}),
      });

      return {
        deviceId: device.id,
        sessionTokens,
        user: {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          roleId: assertUserRoleId(user.roleId),
        },
      };
    });

    const permissions = await listPermissionsForRole(txResult.user.roleId);
    const accessToken = signErpAccessToken({
      sub: txResult.user.id,
      companyId: actor.companyId,
      email: txResult.user.email,
      roleId: txResult.user.roleId,
      permissions,
      deviceId: txResult.deviceId,
      sessionId: txResult.sessionTokens.sessionId,
    });

    logger.info(
      {
        companyId: actor.companyId,
        userId: txResult.user.id,
        deviceId: txResult.deviceId,
        sessionId: txResult.sessionTokens.sessionId,
      },
      'WebAuthn device authentication succeeded',
    );

    return {
      accessToken,
      expiresIn: sessionConfig.accessTokenTtlSeconds,
      sessionId: txResult.sessionTokens.sessionId,
      rawRefreshToken: txResult.sessionTokens.rawRefreshToken,
      deviceId: txResult.deviceId,
      user: {
        id: txResult.user.id,
        fullName: txResult.user.fullName,
        roleId: txResult.user.roleId,
      },
    };
  }

  async function assertActiveOwnerInLockedCompany(
    tx: Prisma.TransactionClient,
    companyId: string,
    actorUserId: string,
    actorRoleId: UserRoleId,
  ): Promise<void> {
    if (actorRoleId !== USER_ROLES.OWNER) {
      throw new ForbiddenError('Only the active company owner can manage devices.');
    }

    const locked = await lockActiveCompanyRow(tx, companyId);
    if (!locked) {
      throw new NotFoundError('Active company not found.');
    }

    const activeOwner = await findActiveOwnerInCompany(tx, companyId);
    if (!activeOwner || activeOwner.id !== actorUserId) {
      throw new ForbiddenError('Only the current active company owner can perform this action.');
    }
  }

  export async function listDevicesForOwner(query: ListDevicesQuery): Promise<DeviceSummaryDto[]> {
    const actor = getRequiredTenantContext();
    if (actor.roleId !== USER_ROLES.OWNER) {
      throw new ForbiddenError('Only the active company owner can view company devices.');
    }

    return withTenantTransaction(async (tx) => listDevicesInCompany(tx, actor.companyId, query));
  }

  export async function listPendingDevices(): Promise<DeviceSummaryDto[]> {
    const actor = getRequiredTenantContext();
    if (actor.roleId !== USER_ROLES.OWNER) {
      throw new ForbiddenError('Only the active company owner can view pending devices.');
    }

    return withTenantTransaction(async (tx) => listPendingDevicesForOwner(tx, actor.companyId));
  }

  export async function getDeviceDetails(deviceId: string): Promise<DeviceSummaryDto> {
    const actor = getRequiredTenantContext();
    if (actor.roleId !== USER_ROLES.OWNER) {
      throw new ForbiddenError('Only the active company owner can view device details.');
    }

    return withTenantTransaction(async (tx) => {
      const device = await findDeviceInCompanyById(tx, actor.companyId, deviceId);
      if (!device) {
        throw new NotFoundError('Device not found in this company.');
      }
      return device;
    });
  }

  export async function approveDevice(deviceId: string): Promise<DeviceSummaryDto> {
    const actor = getRequiredTenantContext();

    return withTenantTransaction(async (tx) => {
      await assertActiveOwnerInLockedCompany(tx, actor.companyId, actor.userId, actor.roleId);

      const existing = await findDeviceInCompanyById(tx, actor.companyId, deviceId);
      if (!existing) {
        throw new NotFoundError('Device not found in this company.');
      }
      if (existing.status === DEVICE_STATUS.APPROVED) {
        throw new ConflictError('Device is already approved.');
      }
      if (existing.status !== DEVICE_STATUS.PENDING) {
        throw new BadRequestError(`Cannot approve a device with status '${existing.status}'.`);
      }

      const updated = await updateDeviceStatusInCompany(tx, existing.id, {
        status: DEVICE_STATUS.APPROVED,
        approvedBy: actor.userId,
        approvedAt: new Date(),
      });

      logger.info(
        {
          companyId: actor.companyId,
          deviceId: existing.id,
          approvedBy: actor.userId,
        },
        'Device approved by Owner',
      );

      return updated;
    });
  }

  export async function rejectDevice(deviceId: string): Promise<DeviceSummaryDto> {
    const actor = getRequiredTenantContext();

    const updated = await withTenantTransaction(async (tx) => {
      await assertActiveOwnerInLockedCompany(tx, actor.companyId, actor.userId, actor.roleId);

      const existing = await findDeviceInCompanyById(tx, actor.companyId, deviceId);
      if (!existing) {
        throw new NotFoundError('Device not found in this company.');
      }
      if (existing.status === DEVICE_STATUS.REJECTED) {
        throw new ConflictError('Device is already rejected.');
      }
      if (existing.status !== DEVICE_STATUS.PENDING) {
        throw new BadRequestError(`Cannot reject a device with status '${existing.status}'.`);
      }

        const updatedDevice = await updateDeviceStatusInCompany(tx, existing.id, {
          status: DEVICE_STATUS.REJECTED,
          rejectedBy: actor.userId,
          rejectedAt: new Date(),
        });
        await revokeSessionsByDeviceInTx(tx, actor.companyId, existing.id, 'DEVICE_REJECTED');
        return updatedDevice;
      });

      invalidateDeviceSessionCacheByDevice(actor.companyId, deviceId);
      logger.info(
        { companyId: actor.companyId, deviceId, rejectedBy: actor.userId },
        'Pending device rejected by Owner',
      );
      return updated;
    }

export async function revokeDevice(deviceId: string): Promise<DeviceSummaryDto> {
      const actor = getRequiredTenantContext();

      const updated = await withTenantTransaction(async (tx) => {
        await assertActiveOwnerInLockedCompany(tx, actor.companyId, actor.userId, actor.roleId);

        const existing = await findDeviceInCompanyById(tx, actor.companyId, deviceId);
        if (!existing) {
          throw new NotFoundError('Device not found in this company.');
        }
        if (existing.status === DEVICE_STATUS.REVOKED) {
          throw new ConflictError('Device is already revoked.');
        }
        if (existing.status === DEVICE_STATUS.REJECTED) {
          throw new BadRequestError('Cannot revoke a device that was already rejected.');
        }

          const updatedDevice = await updateDeviceStatusInCompany(tx, existing.id, {
            status: DEVICE_STATUS.REVOKED,
            revokedBy: actor.userId,
            revokedAt: new Date(),
          });
          await revokeSessionsByDeviceInTx(tx, actor.companyId, existing.id, 'DEVICE_REVOKED');
          return updatedDevice;
        });

        invalidateDeviceSessionCacheByDevice(actor.companyId, deviceId);
        logger.info(
          { companyId: actor.companyId, deviceId, revokedBy: actor.userId },
          'Device revoked by Owner; existing sessions invalidated',
        );
        return updated;
      }
