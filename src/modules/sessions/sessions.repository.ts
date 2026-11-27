import type { Prisma } from '../../generated/prisma/client.js';
import { SESSION_STATUS } from '../../shared/constants/devices.js';

export interface ActiveSessionSummaryDto {
  id: string;
  deviceId: string;
  status: string;
  userAgent: string | null;
  ipAddress: string | null;
  lastActivityAt: Date;
  expiresAt: Date;
  createdAt: Date;
  isCurrent: boolean;
  device: {
    id: string;
    deviceName: string | null;
    authenticatorType: string;
    status: string;
  };
}

export async function createUserSessionWithRefreshTokenInTx(
  tx: Prisma.TransactionClient,
  data: {
    companyId: string;
    userId: string;
    deviceId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
  },
): Promise<{ sessionId: string; expiresAt: Date }> {
  const now = new Date();
  const session = await tx.userSession.create({
    data: {
      companyId: data.companyId,
      userId: data.userId,
      deviceId: data.deviceId,
      status: SESSION_STATUS.ACTIVE,
      userAgent: data.userAgent,
      ipAddress: data.ipAddress,
      lastActivityAt: now,
      expiresAt: data.expiresAt,
    },
    select: {
      id: true,
      expiresAt: true,
    },
  });

  await tx.refreshToken.create({
    data: {
      companyId: data.companyId,
      userId: data.userId,
      sessionId: session.id,
      tokenHash: data.tokenHash,
      expiresAt: data.expiresAt,
    },
  });

  return {
    sessionId: session.id,
    expiresAt: session.expiresAt,
  };
}

export async function listActiveUserSessionsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
  currentSessionId: string,
): Promise<ActiveSessionSummaryDto[]> {
  const now = new Date();
  const rows = await tx.userSession.findMany({
    where: {
      companyId,
      userId,
      status: SESSION_STATUS.ACTIVE,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    select: {
      id: true,
      deviceId: true,
      status: true,
      userAgent: true,
      ipAddress: true,
      lastActivityAt: true,
      expiresAt: true,
      createdAt: true,
      device: {
        select: {
          id: true,
          deviceName: true,
          authenticatorType: true,
          status: true,
        },
      },
    },
    orderBy: [{ lastActivityAt: 'desc' }],
  });

  return rows.map((row) => ({
    ...row,
    isCurrent: row.id === currentSessionId,
  }));
}

export async function findUserSessionByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
  sessionId: string,
): Promise<{ id: string; status: string } | null> {
  return tx.userSession.findFirst({
    where: {
      id: sessionId,
      companyId,
      userId,
    },
    select: {
      id: true,
      status: true,
    },
  });
}

export async function revokeSessionByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  sessionId: string,
  reason: string,
): Promise<void> {
  const now = new Date();

  await tx.userSession.updateMany({
    where: {
      id: sessionId,
      companyId,
      status: SESSION_STATUS.ACTIVE,
    },
    data: {
      status: SESSION_STATUS.REVOKED,
      revokedAt: now,
      revokedReason: reason,
    },
  });

  await tx.refreshToken.updateMany({
    where: {
      sessionId,
      companyId,
      revokedAt: null,
    },
    data: {
      revokedAt: now,
    },
  });
}

export async function revokeSessionsByDeviceInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  deviceId: string,
  reason: string,
): Promise<void> {
  const now = new Date();
  const sessions = await tx.userSession.findMany({
    where: {
      companyId,
      deviceId,
      status: SESSION_STATUS.ACTIVE,
    },
    select: { id: true },
  });

  if (sessions.length === 0) {
    return;
  }

  const sessionIds = sessions.map((s) => s.id);

  await tx.userSession.updateMany({
    where: {
      id: { in: sessionIds },
      companyId,
    },
    data: {
      status: SESSION_STATUS.REVOKED,
      revokedAt: now,
      revokedReason: reason,
    },
  });

  await tx.refreshToken.updateMany({
    where: {
      companyId,
      sessionId: { in: sessionIds },
      revokedAt: null,
    },
    data: {
      revokedAt: now,
    },
  });
}

export async function revokeSessionsByUserInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
  reason: string,
): Promise<void> {
  const now = new Date();

  await tx.userSession.updateMany({
    where: {
      companyId,
      userId,
      status: SESSION_STATUS.ACTIVE,
    },
    data: {
      status: SESSION_STATUS.REVOKED,
      revokedAt: now,
      revokedReason: reason,
    },
  });

  await tx.refreshToken.updateMany({
    where: {
      companyId,
      userId,
      revokedAt: null,
    },
    data: {
      revokedAt: now,
    },
  });
}

export async function findRefreshTokenAndLockSessionInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  tokenHash: string,
) {
  const initial = await tx.refreshToken.findFirst({
    where: {
      companyId,
      tokenHash,
    },
    select: {
      id: true,
      sessionId: true,
    },
  });

  if (!initial) {
    return null;
  }

  // Serialize concurrent refresh/rotation attempts on the same session family.
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM public.user_sessions
    WHERE id = ${initial.sessionId}::uuid
      AND company_id = ${companyId}::uuid
    FOR UPDATE
  `;

  return tx.refreshToken.findFirst({
    where: {
      id: initial.id,
      companyId,
    },
    select: {
      id: true,
      companyId: true,
      userId: true,
      sessionId: true,
      expiresAt: true,
      usedAt: true,
      revokedAt: true,
      session: {
        select: {
          id: true,
          status: true,
          expiresAt: true,
          deviceId: true,
          user: {
            select: {
              id: true,
              fullName: true,
              email: true,
              roleId: true,
              isActive: true,
            },
          },
          company: {
            select: {
              id: true,
              isActive: true,
            },
          },
          device: {
            select: {
              id: true,
              status: true,
            },
          },
        },
      },
    },
  });
}

export async function rotateRefreshTokenInTx(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    userId: string;
    sessionId: string;
    currentTokenId: string;
    nextTokenHash: string;
    nextExpiresAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
  },
): Promise<void> {
  const now = new Date();

  const nextToken = await tx.refreshToken.create({
    data: {
      companyId: params.companyId,
      userId: params.userId,
      sessionId: params.sessionId,
      tokenHash: params.nextTokenHash,
      expiresAt: params.nextExpiresAt,
    },
    select: { id: true },
  });

  await tx.refreshToken.update({
    where: { id: params.currentTokenId },
    data: {
      usedAt: now,
      replacedById: nextToken.id,
    },
  });

  await tx.userSession.update({
    where: { id: params.sessionId },
    data: {
      lastActivityAt: now,
      expiresAt: params.nextExpiresAt,
      ...(params.userAgent !== null ? { userAgent: params.userAgent } : {}),
      ...(params.ipAddress !== null ? { ipAddress: params.ipAddress } : {}),
    },
  });
}
