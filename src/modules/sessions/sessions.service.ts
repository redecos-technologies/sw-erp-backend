import { logger } from '../../config/logger.js';
import { sessionConfig } from '../../config/session.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  invalidateDeviceSessionCacheBySession,
  invalidateDeviceSessionCacheByUser,
} from '../../infrastructure/auth/device-session-cache.js';
import {
  generateOpaqueRefreshToken,
  hashRefreshToken,
  parseRefreshTokenCompanyId,
  signErpAccessToken,
} from '../../infrastructure/auth/token.service.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { listPermissionsForRole } from '../../infrastructure/prisma/system-operations.js';
import {
  executeTenantTransaction,
  withTenantTransaction,
} from '../../infrastructure/prisma/tenant-transaction.js';
import { DEVICE_STATUS, SESSION_STATUS } from '../../shared/constants/devices.js';
import { assertUserRoleId, type UserRoleId } from '../../shared/constants/roles.js';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../../shared/errors/index.js';
import {
  createUserSessionWithRefreshTokenInTx,
  findRefreshTokenAndLockSessionInTx,
  findUserSessionByIdInTx,
  listActiveUserSessionsInTx,
  revokeSessionByIdInTx,
  revokeSessionsByUserInTx,
  rotateRefreshTokenInTx,
  type ActiveSessionSummaryDto,
} from './sessions.repository.js';

export interface SessionClientMetadata {
  userAgent: string | null;
  ipAddress: string | null;
}

export interface IssuedSessionTokens {
  sessionId: string;
  rawRefreshToken: string;
  sessionExpiresAt: Date;
}

export async function issueSessionForAuthenticatedDeviceInTx(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    userId: string;
    deviceId: string;
    metadata?: SessionClientMetadata;
  },
): Promise<IssuedSessionTokens> {
  const { rawToken, tokenHash } = generateOpaqueRefreshToken(params.companyId);
  const expiresAt = new Date(Date.now() + sessionConfig.refreshTokenTtlMs);

  const created = await createUserSessionWithRefreshTokenInTx(tx, {
    companyId: params.companyId,
    userId: params.userId,
    deviceId: params.deviceId,
    tokenHash,
    expiresAt,
    userAgent: params.metadata?.userAgent ?? null,
    ipAddress: params.metadata?.ipAddress ?? null,
  });

  return {
    sessionId: created.sessionId,
    rawRefreshToken: rawToken,
    sessionExpiresAt: created.expiresAt,
  };
}

export interface RefreshSessionResult {
  accessToken: string;
  expiresIn: number;
  sessionId: string;
  deviceId: string;
  rawRefreshToken: string;
  user: {
    id: string;
    fullName: string;
    roleId: UserRoleId;
  };
}

type RefreshTxOutcome =
  | { outcome: 'NOT_FOUND' }
  | { outcome: 'REUSE_DETECTED'; sessionId: string; userId: string }
  | { outcome: 'EXPIRED_OR_REVOKED'; sessionId: string }
  | { outcome: 'COMPANY_SUSPENDED'; sessionId: string }
  | { outcome: 'USER_DEACTIVATED'; sessionId: string }
  | { outcome: 'DEVICE_NOT_APPROVED'; sessionId: string; deviceStatus: string }
  | {
      outcome: 'ROTATED';
      sessionId: string;
      deviceId: string;
      rawRefreshToken: string;
      user: {
        id: string;
        fullName: string;
        email: string | null;
        roleId: UserRoleId;
      };
    };

export async function refreshSessionFromToken(
  rawRefreshToken: string,
  metadata?: SessionClientMetadata,
): Promise<RefreshSessionResult> {
  const companyId = parseRefreshTokenCompanyId(rawRefreshToken);
  const tokenHash = hashRefreshToken(rawRefreshToken);

  const txOutcome = await executeTenantTransaction<RefreshTxOutcome>(companyId, async (tx) => {
    const token = await findRefreshTokenAndLockSessionInTx(tx, companyId, tokenHash);
    if (!token) {
      return { outcome: 'NOT_FOUND' };
    }

    const now = new Date();
    const { session } = token;

    // Reuse detection: any previously used or revoked refresh token immediately
    // revokes the entire session family inside this committed transaction.
    if (token.usedAt !== null || token.revokedAt !== null) {
      await revokeSessionByIdInTx(tx, companyId, session.id, 'TOKEN_REUSE_DETECTED');
      return {
        outcome: 'REUSE_DETECTED',
        sessionId: session.id,
        userId: session.user.id,
      };
    }

    if (
      session.status !== SESSION_STATUS.ACTIVE ||
      token.expiresAt <= now ||
      session.expiresAt <= now
    ) {
      if (session.status === SESSION_STATUS.ACTIVE) {
        await revokeSessionByIdInTx(tx, companyId, session.id, 'SESSION_EXPIRED');
      }
      return { outcome: 'EXPIRED_OR_REVOKED', sessionId: session.id };
    }

    if (!session.company.isActive) {
      await revokeSessionByIdInTx(tx, companyId, session.id, 'COMPANY_SUSPENDED');
      return { outcome: 'COMPANY_SUSPENDED', sessionId: session.id };
    }

    if (!session.user.isActive) {
      await revokeSessionByIdInTx(tx, companyId, session.id, 'USER_DEACTIVATED');
      return { outcome: 'USER_DEACTIVATED', sessionId: session.id };
    }

    if (session.device.status !== DEVICE_STATUS.APPROVED) {
      await revokeSessionByIdInTx(tx, companyId, session.id, `DEVICE_${session.device.status}`);
      return {
        outcome: 'DEVICE_NOT_APPROVED',
        sessionId: session.id,
        deviceStatus: session.device.status,
      };
    }

    const next = generateOpaqueRefreshToken(companyId);
    const nextExpiresAt = new Date(now.getTime() + sessionConfig.refreshTokenTtlMs);

    await rotateRefreshTokenInTx(tx, {
      companyId,
      userId: session.user.id,
      sessionId: session.id,
      currentTokenId: token.id,
      nextTokenHash: next.tokenHash,
      nextExpiresAt,
      userAgent: metadata?.userAgent ?? null,
      ipAddress: metadata?.ipAddress ?? null,
    });

    return {
      outcome: 'ROTATED',
      sessionId: session.id,
      deviceId: session.deviceId,
      rawRefreshToken: next.rawToken,
      user: {
        id: session.user.id,
        fullName: session.user.fullName,
        email: session.user.email,
        roleId: assertUserRoleId(session.user.roleId),
      },
    };
  });

  if (txOutcome.outcome === 'NOT_FOUND') {
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  if (txOutcome.outcome === 'REUSE_DETECTED') {
    invalidateDeviceSessionCacheBySession(companyId, txOutcome.sessionId);
    logger.warn(
      { companyId, sessionId: txOutcome.sessionId, userId: txOutcome.userId },
      'Refresh token reuse detected; session revoked',
    );
    throw new UnauthorizedError('Refresh token reuse detected; session has been revoked');
  }

  if (txOutcome.outcome === 'EXPIRED_OR_REVOKED') {
    invalidateDeviceSessionCacheBySession(companyId, txOutcome.sessionId);
    throw new UnauthorizedError('Refresh token is expired or session has been revoked');
  }

  if (txOutcome.outcome === 'COMPANY_SUSPENDED') {
    invalidateDeviceSessionCacheBySession(companyId, txOutcome.sessionId);
    throw new ForbiddenError('Company account is suspended');
  }

  if (txOutcome.outcome === 'USER_DEACTIVATED') {
    invalidateDeviceSessionCacheBySession(companyId, txOutcome.sessionId);
    throw new ForbiddenError('Account is deactivated');
  }

  if (txOutcome.outcome === 'DEVICE_NOT_APPROVED') {
    invalidateDeviceSessionCacheBySession(companyId, txOutcome.sessionId);
    throw new UnauthorizedError('Device access is not approved or has been revoked');
  }

  const permissions = await listPermissionsForRole(txOutcome.user.roleId);
  const accessToken = signErpAccessToken({
    sub: txOutcome.user.id,
    companyId,
    email: txOutcome.user.email,
    roleId: txOutcome.user.roleId,
    permissions,
    deviceId: txOutcome.deviceId,
    sessionId: txOutcome.sessionId,
  });

  return {
    accessToken,
    expiresIn: sessionConfig.accessTokenTtlSeconds,
    sessionId: txOutcome.sessionId,
    deviceId: txOutcome.deviceId,
    rawRefreshToken: txOutcome.rawRefreshToken,
    user: {
      id: txOutcome.user.id,
      fullName: txOutcome.user.fullName,
      roleId: txOutcome.user.roleId,
    },
  };
}

export async function logoutBySessionOrRefreshToken(params: {
  accessSession?: { companyId: string; sessionId: string };
  rawRefreshToken?: string;
}): Promise<void> {
  if (params.accessSession) {
    const { companyId, sessionId } = params.accessSession;
    await executeTenantTransaction(companyId, (tx) =>
      revokeSessionByIdInTx(tx, companyId, sessionId, 'LOGOUT'),
    );
    invalidateDeviceSessionCacheBySession(companyId, sessionId);
    return;
  }

  if (params.rawRefreshToken) {
    let companyId: string;
    try {
      companyId = parseRefreshTokenCompanyId(params.rawRefreshToken);
    } catch {
      // Logout remains idempotent when a malformed cookie is cleared
      return;
    }

    const tokenHash = hashRefreshToken(params.rawRefreshToken);
    const revokedSessionId = await executeTenantTransaction<string | null>(companyId, async (tx) => {
      const token = await findRefreshTokenAndLockSessionInTx(tx, companyId, tokenHash);
      if (!token) {
        return null;
      }
      await revokeSessionByIdInTx(tx, companyId, token.sessionId, 'LOGOUT');
      return token.sessionId;
    });

    if (revokedSessionId) {
      invalidateDeviceSessionCacheBySession(companyId, revokedSessionId);
    }
  }
}

export async function logoutAllCurrentUserSessions(): Promise<void> {
  const actor = getRequiredTenantContext();
  await withTenantTransaction((tx) =>
    revokeSessionsByUserInTx(tx, actor.companyId, actor.userId, 'LOGOUT_ALL'),
  );
  invalidateDeviceSessionCacheByUser(actor.companyId, actor.userId);
}

export async function listCurrentUserActiveSessions(
  currentSessionId: string,
): Promise<ActiveSessionSummaryDto[]> {
  const actor = getRequiredTenantContext();
  return withTenantTransaction((tx) =>
    listActiveUserSessionsInTx(tx, actor.companyId, actor.userId, currentSessionId),
  );
}

export async function revokeCurrentUserSessionById(
  sessionId: string,
  currentSessionId: string,
): Promise<{ revokedSessionId: string; isCurrentSession: boolean }> {
  const actor = getRequiredTenantContext();

  await withTenantTransaction(async (tx) => {
    const existing = await findUserSessionByIdInTx(tx, actor.companyId, actor.userId, sessionId);
    if (!existing) {
      throw new NotFoundError('Session not found for this user.');
    }
    if (existing.status !== SESSION_STATUS.ACTIVE) {
      throw new NotFoundError('Session is already revoked or expired.');
    }

    await revokeSessionByIdInTx(tx, actor.companyId, existing.id, 'USER_SESSION_REVOKED');
  });

  invalidateDeviceSessionCacheBySession(actor.companyId, sessionId);
  return {
    revokedSessionId: sessionId,
    isCurrentSession: sessionId === currentSessionId,
  };
}
