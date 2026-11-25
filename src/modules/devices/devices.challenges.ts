import { webAuthnConfig } from '../../config/webauthn.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  DEVICE_STATUS,
  WEBAUTHN_CHALLENGE_TYPE,
  type WebAuthnChallengeType,
} from '../../shared/constants/devices.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { ForbiddenError } from '../../shared/errors/index.js';
import {
  countCompanyDevices,
  createWebAuthnChallenge,
  findUserDevicesForLogin,
} from './devices.repository.js';
import {
  buildWebAuthnAuthenticationOptions,
  buildWebAuthnRegistrationOptions,
} from './devices.webauthn.js';

/**
 * Generates WebAuthn registration options and stores a single-use short-lived challenge
 * within the caller's active company-scoped transaction.
 */
export async function issueRegistrationOptionsInTx(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    userId: string;
    roleId: UserRoleId;
    userName: string;
    userDisplayName: string;
    deviceName?: string;
  },
) {
  const existingUserDevices = await findUserDevicesForLogin(tx, params.companyId, params.userId);
  const existingCompanyDeviceCount = await countCompanyDevices(tx, params.companyId);

  const challengeType: WebAuthnChallengeType =
    params.roleId === USER_ROLES.OWNER && existingCompanyDeviceCount === 0
      ? WEBAUTHN_CHALLENGE_TYPE.ONBOARDING_REGISTRATION
      : WEBAUTHN_CHALLENGE_TYPE.DEVICE_REGISTRATION;

  const excludeCredentials = existingUserDevices
    .filter((d) => d.status === DEVICE_STATUS.APPROVED || d.status === DEVICE_STATUS.PENDING)
    .map((d) => ({ id: d.credentialId, transports: d.transports }));

  const options = await buildWebAuthnRegistrationOptions({
    userId: params.userId,
    userName: params.userName,
    userDisplayName: params.userDisplayName,
    excludeCredentials,
  });

  const expiresAt = new Date(Date.now() + webAuthnConfig.challengeTtlMs);

  await createWebAuthnChallenge(tx, {
    companyId: params.companyId,
    userId: params.userId,
    challenge: options.challenge,
    type: challengeType,
    deviceName: params.deviceName ?? null,
    expiresAt,
  });

  return { options, challengeType, expiresAt };
}

/**
 * Generates WebAuthn authentication options scoped to APPROVED credentials for the user
 * and stores a single-use short-lived challenge inside the active transaction.
 */
export async function issueAuthenticationOptionsInTx(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    userId: string;
  },
) {
  const devices = await findUserDevicesForLogin(tx, params.companyId, params.userId);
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
    if (devices.some((d) => d.status === DEVICE_STATUS.REJECTED)) {
      throw new ForbiddenError('Your device registration was rejected by the company owner.', {
        code: 'DEVICE_REJECTED',
      });
    }
    throw new ForbiddenError('No registered device found. Please enroll a device first.', {
      code: 'DEVICE_REGISTRATION_REQUIRED',
    });
  }

  const options = await buildWebAuthnAuthenticationOptions({
    allowCredentials: approvedDevices.map((d) => ({
      id: d.credentialId,
      transports: d.transports,
    })),
  });

  const expiresAt = new Date(Date.now() + webAuthnConfig.challengeTtlMs);

  await createWebAuthnChallenge(tx, {
    companyId: params.companyId,
    userId: params.userId,
    challenge: options.challenge,
    type: WEBAUTHN_CHALLENGE_TYPE.AUTHENTICATION,
    deviceName: null,
    expiresAt,
  });

  return { options, expiresAt };
}
