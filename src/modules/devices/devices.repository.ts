import { Prisma } from '../../generated/prisma/client.js';
import {
  DEVICE_STATUS,
  type DeviceStatus,
  type WebAuthnChallengeType,
} from '../../shared/constants/devices.js';

export const deviceSummarySelect = {
  id: true,
  companyId: true,
  userId: true,
  credentialId: true,
  counter: true,
  deviceName: true,
  authenticatorType: true,
  credentialBackedUp: true,
  transports: true,
  status: true,
  trustedViaOnboarding: true,
  approvedBy: true,
  approvedAt: true,
  rejectedBy: true,
  rejectedAt: true,
  revokedBy: true,
  revokedAt: true,
  registeredAt: true,
  lastUsedAt: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: {
      id: true,
      fullName: true,
      email: true,
      username: true,
      roleId: true,
      isActive: true,
    },
  },
} as const;

type RawDeviceSummary = Prisma.UserDeviceGetPayload<{ select: typeof deviceSummarySelect }>;

export interface DeviceSummaryDto extends Omit<RawDeviceSummary, 'counter'> {
  counter: number;
}

export function serializeDeviceSummary(record: RawDeviceSummary): DeviceSummaryDto {
  return {
    ...record,
    counter: Number(record.counter),
  };
}

export async function createWebAuthnChallenge(
  tx: Prisma.TransactionClient,
  data: {
    companyId: string;
    userId: string;
    challenge: string;
    type: WebAuthnChallengeType;
    deviceName: string | null;
    expiresAt: Date;
  },
): Promise<{ id: string; challenge: string; expiresAt: Date }> {
  return tx.webAuthnChallenge.create({
    data,
    select: {
      id: true,
      challenge: true,
      expiresAt: true,
    },
  });
}

export interface ConsumedChallengeRow {
  id: string;
  challenge: string;
  type: string;
  device_name: string | null;
}

/**
 * Atomically verifies and consumes a single-use, unexpired WebAuthn challenge
 * scoped to the verified company and user.
 */
export async function consumeChallengeAtomically(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    userId: string;
    challenge: string;
    allowedTypes: readonly WebAuthnChallengeType[];
  },
): Promise<ConsumedChallengeRow | null> {
  const rows = await tx.$queryRaw<ConsumedChallengeRow[]>`
    UPDATE public.webauthn_challenges
    SET consumed_at = NOW()
    WHERE company_id = ${params.companyId}::uuid
      AND user_id = ${params.userId}::uuid
      AND challenge = ${params.challenge}
      AND type IN (${Prisma.join(params.allowedTypes)})
      AND consumed_at IS NULL
      AND expires_at > NOW()
    RETURNING id, challenge, type, device_name
  `;
  return rows[0] ?? null;
}

export async function countCompanyDevices(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<number> {
  return tx.userDevice.count({
    where: { companyId },
  });
}

export async function findUserDevicesForLogin(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
): Promise<
  Array<{
    id: string;
    credentialId: string;
    transports: string[];
    status: string;
  }>
> {
  return tx.userDevice.findMany({
    where: { companyId, userId },
    select: {
      id: true,
      credentialId: true,
      transports: true,
      status: true,
    },
    orderBy: { registeredAt: 'asc' },
  });
}

export async function findCredentialForAuthentication(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
  credentialId: string,
) {
  return tx.userDevice.findFirst({
    where: {
      companyId,
      userId,
      credentialId,
    },
    select: {
      id: true,
      companyId: true,
      userId: true,
      credentialId: true,
      publicKey: true,
      counter: true,
      transports: true,
      status: true,
    },
  });
}

export async function createUserDeviceRecord(
  tx: Prisma.TransactionClient,
  data: {
    companyId: string;
    userId: string;
    credentialId: string;
    publicKey: Uint8Array;
    counter: bigint;
    deviceName: string | null;
    authenticatorType: string;
    credentialBackedUp: boolean;
    transports: string[];
    status: DeviceStatus;
    trustedViaOnboarding: boolean;
    approvedBy: string | null;
    approvedAt: Date | null;
  },
): Promise<DeviceSummaryDto> {
  const created = await tx.userDevice.create({
    data: {
      companyId: data.companyId,
      userId: data.userId,
      credentialId: data.credentialId,
      publicKey: Uint8Array.from(data.publicKey),
      counter: data.counter,
      deviceName: data.deviceName,
      authenticatorType: data.authenticatorType,
      credentialBackedUp: data.credentialBackedUp,
      transports: data.transports,
      status: data.status,
      trustedViaOnboarding: data.trustedViaOnboarding,
      approvedBy: data.approvedBy,
      approvedAt: data.approvedAt,
    },
    select: deviceSummarySelect,
  });

  return serializeDeviceSummary(created);
}

export async function listDevicesInCompany(
  tx: Prisma.TransactionClient,
  companyId: string,
  filters: {
    status?: DeviceStatus | undefined;
    userId?: string | undefined;
  },
): Promise<DeviceSummaryDto[]> {
  const rows = await tx.userDevice.findMany({
    where: {
      companyId,
      ...(filters.status !== undefined ? { status: filters.status } : {}),
      ...(filters.userId !== undefined ? { userId: filters.userId } : {}),
    },
    select: deviceSummarySelect,
    orderBy: [{ registeredAt: 'desc' }],
  });
  return rows.map(serializeDeviceSummary);
}

export async function findDeviceInCompanyById(
  tx: Prisma.TransactionClient,
  companyId: string,
  deviceId: string,
): Promise<DeviceSummaryDto | null> {
  const row = await tx.userDevice.findFirst({
    where: { id: deviceId, companyId },
    select: deviceSummarySelect,
  });
  return row ? serializeDeviceSummary(row) : null;
}

export async function updateDeviceStatusInCompany(
  tx: Prisma.TransactionClient,
  deviceId: string,
  data: {
    status: DeviceStatus;
    approvedBy?: string;
    approvedAt?: Date;
    rejectedBy?: string;
    rejectedAt?: Date;
    revokedBy?: string;
    revokedAt?: Date;
  },
): Promise<DeviceSummaryDto> {
  const updated = await tx.userDevice.update({
    where: { id: deviceId },
    data,
    select: deviceSummarySelect,
  });
  return serializeDeviceSummary(updated);
}

export async function listPendingDevicesForOwner(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<DeviceSummaryDto[]> {
  return listDevicesInCompany(tx, companyId, { status: DEVICE_STATUS.PENDING });
}
