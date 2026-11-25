import { DEVICE_STATUS } from '../../shared/constants/devices.js';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/index.js';
import { executeTenantTransaction } from '../prisma/tenant-transaction.js';

/**
 * Short-TTL in-memory cache (15s) to validate active device sessions without
 * hitting PostgreSQL on every API request in single-instance deployments.
 *
 * Explicit invalidation is triggered immediately whenever a device is revoked or
 * rejected, or when a user is deactivated, deleted, role-changed, or transferred.
 *
 * Limitation: In multi-instance horizontal scaling, revocation propagation relies
 * on either Redis pub/sub invalidation or setting TTL to 0.
 */
export const DEVICE_SESSION_CACHE_TTL_MS = 15_000;

interface CachedSessionState {
  expiresAtMs: number;
  roleId: number;
}

const sessionCache = new Map<string, CachedSessionState>();

function buildCacheKey(companyId: string, userId: string, deviceId: string): string {
  return `${companyId}:${userId}:${deviceId}`;
}

export function invalidateDeviceSessionCacheByDevice(companyId: string, deviceId: string): void {
  const suffix = `:${deviceId}`;
  const prefix = `${companyId}:`;
  for (const key of sessionCache.keys()) {
    if (key.startsWith(prefix) && key.endsWith(suffix)) {
      sessionCache.delete(key);
    }
  }
}

export function invalidateDeviceSessionCacheByUser(companyId: string, userId: string): void {
  const prefix = `${companyId}:${userId}:`;
  for (const key of sessionCache.keys()) {
    if (key.startsWith(prefix)) {
      sessionCache.delete(key);
    }
  }
}

export function invalidateDeviceSessionCacheByCompany(companyId: string): void {
  const prefix = `${companyId}:`;
  for (const key of sessionCache.keys()) {
    if (key.startsWith(prefix)) {
      sessionCache.delete(key);
    }
  }
}

export function clearDeviceSessionCache(): void {
  sessionCache.clear();
}

export async function validateApprovedDeviceSession(
  companyId: string,
  userId: string,
  deviceId: string,
  expectedRoleId: number,
): Promise<void> {
  const key = buildCacheKey(companyId, userId, deviceId);
  const now = Date.now();
  const cached = sessionCache.get(key);

  if (cached && cached.expiresAtMs > now) {
    if (cached.roleId !== expectedRoleId) {
      sessionCache.delete(key);
      throw new UnauthorizedError('User permissions have changed; please re-authenticate');
    }
    return;
  }
  if (cached) {
    sessionCache.delete(key);
  }

  const record = await executeTenantTransaction(companyId, async (tx) =>
    tx.userDevice.findFirst({
      where: {
        id: deviceId,
        userId,
        companyId,
      },
      select: {
        id: true,
        status: true,
        user: {
          select: { isActive: true, roleId: true },
        },
        company: {
          select: { isActive: true },
        },
      },
    }),
  );

  if (!record) {
    throw new UnauthorizedError('Registered device session not found');
  }
  if (!record.company.isActive) {
    throw new ForbiddenError('Company account is suspended');
  }
  if (!record.user.isActive) {
    throw new ForbiddenError('Account is deactivated');
  }
  if (record.user.roleId !== expectedRoleId) {
    throw new UnauthorizedError('User permissions have changed; please re-authenticate');
  }
  if (record.status !== DEVICE_STATUS.APPROVED) {
    throw new UnauthorizedError('Device access is not approved or has been revoked');
  }

  sessionCache.set(key, {
    expiresAtMs: now + DEVICE_SESSION_CACHE_TTL_MS,
    roleId: record.user.roleId,
  });
}

export async function validateActiveDeviceFlowActor(
  companyId: string,
  userId: string,
): Promise<void> {
  const user = await executeTenantTransaction(companyId, async (tx) =>
    tx.user.findFirst({
      where: { id: userId, companyId },
      select: {
        isActive: true,
        company: { select: { isActive: true } },
      },
    }),
  );

  if (!user) {
    throw new UnauthorizedError('Account not found in active company');
  }
  if (!user.company.isActive) {
    throw new ForbiddenError('Company account is suspended');
  }
  if (!user.isActive) {
    throw new ForbiddenError('Account is deactivated');
  }
}
