import argon2 from 'argon2';
import { logger } from '../../config/logger.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { invalidateDeviceSessionCacheByUser } from '../../infrastructure/auth/device-session-cache.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import {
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
} from '../../shared/errors/index.js';
import { revokeSessionsByUserInTx } from '../sessions/sessions.repository.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import { resolveEffectiveTimeZone, type UserTimeFormat } from '../../shared/utils/datetime.js';
import {
  createUserInCompany,
  findActiveOwnerInCompany,
  findUserByIdInCompany,
  findUsersByCompany,
  lockActiveCompanyRow,
  userPublicSelect,
  type UserPublicRecord,
} from './users.repository.js';
import type {
  CreateUserInput,
  UpdateMyPreferencesInput,
  UpdateUserRoleInput,
} from './users.schemas.js';

export const CREATION_PERMISSIONS: Record<UserRoleId, readonly UserRoleId[]> = {
  [USER_ROLES.OWNER]: [USER_ROLES.ADMIN],
  [USER_ROLES.ADMIN]: [
    USER_ROLES.PROGRAMMER_PLANNER,
    USER_ROLES.SHOP_FLOOR_IC,
    USER_ROLES.QC,
    USER_ROLES.DISPATCH_BILLING,
  ],
  [USER_ROLES.PROGRAMMER_PLANNER]: [],
  [USER_ROLES.SHOP_FLOOR_IC]: [],
  [USER_ROLES.QC]: [],
  [USER_ROLES.DISPATCH_BILLING]: [],
};

export function assertCanCreateAccount(actorRoleId: UserRoleId, targetRoleId: UserRoleId): void {
  const allowed = CREATION_PERMISSIONS[actorRoleId];
  if (!allowed.includes(targetRoleId)) {
    throw new ForbiddenError(
      `Role '${USER_ROLE_LABELS[actorRoleId]}' (${actorRoleId}) is not permitted to create accounts with role '${USER_ROLE_LABELS[targetRoleId]}' (${targetRoleId})`,
    );
  }
}

export async function guardOwnerDeactivation(
  companyId: string,
  targetUserId: string,
  tx: Prisma.TransactionClient,
): Promise<void> {
  const owner = await findActiveOwnerInCompany(tx, companyId);
  if (owner?.id === targetUserId) {
    throw new ForbiddenError(
      'Cannot deactivate the company owner. Transfer ownership before deactivating.',
    );
  }
}

export async function guardOwnerDeletion(
  companyId: string,
  targetUserId: string,
  tx: Prisma.TransactionClient,
): Promise<void> {
  const owner = await findActiveOwnerInCompany(tx, companyId);
  if (owner?.id === targetUserId) {
    throw new ForbiddenError(
      'Cannot delete the company owner. Transfer ownership before deletion.',
    );
  }
}

export async function guardOwnerRoleChange(
  companyId: string,
  targetUserId: string,
  tx: Prisma.TransactionClient,
): Promise<void> {
  const user = await tx.user.findFirst({
    where: { id: targetUserId, companyId },
    select: { roleId: true },
  });
  if (user?.roleId === USER_ROLES.OWNER) {
    throw new ForbiddenError(
      'Cannot change the owner role directly. Use the ownership transfer workflow.',
    );
  }
}

function assertManagerActor(roleId: UserRoleId): void {
  if (roleId !== USER_ROLES.OWNER && roleId !== USER_ROLES.ADMIN) {
    throw new ForbiddenError('Only Owner or Admin can manage user accounts.');
  }
}

function mapUserConflictError(error: unknown): never {
  if (isUniqueConstraintError(error, 'email')) {
    throw new ConflictError('Email address is already in use by another account.');
  }
  if (isUniqueConstraintError(error, 'username')) {
    throw new ConflictError('Username is already taken within this company.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('User violates a unique identity constraint.');
  }
  throw error;
}

export async function listUsers(): Promise<UserPublicRecord[]> {
  const actor = getRequiredTenantContext();
  assertManagerActor(actor.roleId);

  return withTenantTransaction(async (tx) => findUsersByCompany(tx, actor.companyId));
}

export async function getUserById(userId: string): Promise<UserPublicRecord> {
  const actor = getRequiredTenantContext();
  assertManagerActor(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const user = await findUserByIdInCompany(tx, actor.companyId, userId);
    if (!user) {
      throw new NotFoundError('User not found in this company.');
    }
    return user;
  });
}

export async function createUser(input: CreateUserInput): Promise<UserPublicRecord> {
  const actor = getRequiredTenantContext();
  assertCanCreateAccount(actor.roleId, input.roleId);

  const isTargetAdmin = input.roleId === USER_ROLES.ADMIN;
  const normalizedEmail = isTargetAdmin ? (input.email ?? null) : null;
  const normalizedUsername = isTargetAdmin ? null : (input.username ?? null);

  if (isTargetAdmin && !normalizedEmail) {
    throw new BadRequestError('Email is required for Admin accounts.');
  }
  if (!isTargetAdmin && !normalizedUsername) {
    throw new BadRequestError('Username is required for employee accounts.');
  }

  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });

  try {
    const created = await withTenantTransaction(async (tx) =>
      createUserInCompany(tx, {
        companyId: actor.companyId,
        roleId: input.roleId,
        email: normalizedEmail,
        username: normalizedUsername,
        passwordHash,
        fullName: input.fullName,
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      }),
    );

    logger.info(
      {
        companyId: actor.companyId,
        actorUserId: actor.userId,
        createdUserId: created.id,
        roleId: created.roleId,
      },
      'User account created',
    );

    return created;
  } catch (error) {
    mapUserConflictError(error);
  }
}

export async function deactivateUser(targetUserId: string): Promise<UserPublicRecord> {
  const actor = getRequiredTenantContext();
  assertManagerActor(actor.roleId);

  const updated = await withTenantTransaction(async (tx) => {
    const locked = await lockActiveCompanyRow(tx, actor.companyId);
    if (!locked) {
      throw new NotFoundError('Active company not found.');
    }

    await guardOwnerDeactivation(actor.companyId, targetUserId, tx);

    const target = await findUserByIdInCompany(tx, actor.companyId, targetUserId);
    if (!target) {
      throw new NotFoundError('User not found in this company.');
    }

    if (actor.roleId === USER_ROLES.ADMIN && target.roleId === USER_ROLES.ADMIN) {
      throw new ForbiddenError('Admin accounts can only be deactivated by the company owner.');
    }

      const deactivated = await tx.user.update({
        where: { id: target.id },
        data: { isActive: false },
        select: userPublicSelect,
      });
      await revokeSessionsByUserInTx(tx, actor.companyId, target.id, 'USER_DEACTIVATED');
      return deactivated;
    });

    invalidateDeviceSessionCacheByUser(actor.companyId, targetUserId);
    return updated;
  }

export async function deleteUser(targetUserId: string): Promise<void> {
    const actor = getRequiredTenantContext();
    assertManagerActor(actor.roleId);

    await withTenantTransaction(async (tx) => {
      const locked = await lockActiveCompanyRow(tx, actor.companyId);
      if (!locked) {
        throw new NotFoundError('Active company not found.');
      }

      await guardOwnerDeletion(actor.companyId, targetUserId, tx);

      const target = await findUserByIdInCompany(tx, actor.companyId, targetUserId);
      if (!target) {
        throw new NotFoundError('User not found in this company.');
      }

      if (actor.roleId === USER_ROLES.ADMIN && target.roleId === USER_ROLES.ADMIN) {
        throw new ForbiddenError('Admin accounts can only be deleted by the company owner.');
      }

      await tx.user.delete({ where: { id: target.id } });
    });

    invalidateDeviceSessionCacheByUser(actor.companyId, targetUserId);
  }

  export async function updateUserRole(
    targetUserId: string,
    input: UpdateUserRoleInput,
  ): Promise<UserPublicRecord> {
    const actor = getRequiredTenantContext();
    assertManagerActor(actor.roleId);

    if (input.roleId === USER_ROLES.OWNER) {
      throw new ForbiddenError(
        'Cannot assign the owner role directly. Use the ownership transfer workflow.',
      );
    }

    try {
      return await withTenantTransaction(async (tx) => {
        const locked = await lockActiveCompanyRow(tx, actor.companyId);
        if (!locked) {
          throw new NotFoundError('Active company not found.');
        }

        await guardOwnerRoleChange(actor.companyId, targetUserId, tx);

        const target = await findUserByIdInCompany(tx, actor.companyId, targetUserId);
        if (!target) {
          throw new NotFoundError('User not found in this company.');
        }

        if (actor.roleId === USER_ROLES.ADMIN) {
          if (target.roleId === USER_ROLES.ADMIN || input.roleId === USER_ROLES.ADMIN) {
            throw new ForbiddenError('Only the company owner can modify Admin role assignments.');
          }
        }

        const targetWillBeAdmin = input.roleId === USER_ROLES.ADMIN;
        const nextData = targetWillBeAdmin
          ? (() => {
            const nextEmail = input.email ?? target.email;
            if (!nextEmail) {
              throw new BadRequestError('Email is required when assigning the Admin role.');
            }
            return {
              roleId: USER_ROLES.ADMIN,
              email: nextEmail,
              username: null,
            };
          })()
          : (() => {
            const nextUsername = input.username ?? target.username;
            if (!nextUsername) {
              throw new BadRequestError('Username is required when assigning an employee role.');
            }
            return {
              roleId: input.roleId,
              email: null,
              username: nextUsername,
            };
          })();

        const updated = await tx.user.update({
          where: { id: target.id },
          data: nextData,
          select: userPublicSelect,
        });

        await revokeSessionsByUserInTx(tx, actor.companyId, target.id, 'ROLE_CHANGED');

        return updated;
      });
    } catch (error) {
      mapUserConflictError(error);
    } finally {
      invalidateDeviceSessionCacheByUser(actor.companyId, targetUserId);
    }
  }

  /**
   * Transfers company ownership atomically from the current active Owner (role_id = 1)
   * to an active employee (role_id 3–6) in the same verified company context.
   */
  export async function transferOwnership(
    newOwnerId: string,
    newOwnerEmail: string,
  ): Promise<{ previousOwnerId: string; newOwnerId: string; roleId: UserRoleId }> {
    const actor = getRequiredTenantContext();
    const { companyId, userId: actorUserId, roleId: actorRoleId } = actor;

    if (actorRoleId !== USER_ROLES.OWNER) {
      throw new ForbiddenError(
        'Only the current active company owner can initiate an ownership transfer.',
      );
    }

    if (newOwnerId === actorUserId) {
      throw new ConflictError('Cannot transfer ownership to yourself.');
    }

    try {
      return await withTenantTransaction(async (tx) => {
        // Step 1: Lock verified company row to serialize concurrent owner lifecycle mutations.
        const locked = await lockActiveCompanyRow(tx, companyId);
        if (!locked) {
          throw new NotFoundError('Active company not found.');
        }

        // Step 2: Re-verify the initiating actor IS the current active Owner inside FOR UPDATE lock.
        const currentOwner = await findActiveOwnerInCompany(tx, companyId);
        if (!currentOwner) {
          throw new NotFoundError('No active owner found for this company.');
        }
        if (
          currentOwner.companyId !== companyId ||
          currentOwner.id !== actorUserId ||
          currentOwner.roleId !== USER_ROLES.OWNER
        ) {
          throw new ForbiddenError(
            'Only the current active company owner can initiate an ownership transfer.',
          );
        }

        // Step 3: Verify the target is an active employee in the same verified company context.
        const target = await tx.user.findFirst({
          where: { id: newOwnerId, companyId },
          select: {
            id: true,
            companyId: true,
            roleId: true,
            isActive: true,
            username: true,
          },
        });
        if (!target || target.companyId !== companyId) {
          throw new NotFoundError('Target user not found in this company.');
        }
        if (!target.isActive) {
          throw new BadRequestError('Target employee is inactive and cannot receive ownership.');
        }
        if (target.roleId === USER_ROLES.OWNER) {
          throw new ConflictError('Target user is already the owner.');
        }
        if (target.roleId === USER_ROLES.ADMIN) {
          throw new ForbiddenError(
            'Cannot promote Admin directly to Owner. Demote to employee first if intended.',
          );
        }
        if (!isUserRoleId(target.roleId)) {
          throw new BadRequestError('Target user holds an unrecognized role ID.');
        }

        // Step 4: Check email conflicts visible within current tenant.
        const emailConflict = await tx.user.findFirst({
          where: { email: newOwnerEmail },
          select: { id: true },
        });
        if (emailConflict) {
          throw new ConflictError('Email address is already in use by another account.');
        }

        // Step 5: Demote the current Owner to Admin BEFORE promoting target employee.
        await tx.user.update({
          where: { id: currentOwner.id },
          data: { roleId: USER_ROLES.ADMIN },
        });

        // Step 6: Atomically promote the target employee to Owner (role_id = 1, email set, username NULL).
        await tx.user.update({
          where: { id: target.id },
          data: {
            roleId: USER_ROLES.OWNER,
            email: newOwnerEmail,
            username: null,
          },
        });

        // Step 7: Immediately revoke active sessions & refresh tokens for both accounts.
        await revokeSessionsByUserInTx(tx, companyId, currentOwner.id, 'OWNERSHIP_TRANSFER');
        await revokeSessionsByUserInTx(tx, companyId, target.id, 'OWNERSHIP_TRANSFER');

        logger.info(
          {
            companyId,
            previousOwnerId: currentOwner.id,
            newOwnerId: target.id,
          },
          'Company ownership transferred successfully',
        );

        return {
          previousOwnerId: currentOwner.id,
          newOwnerId: target.id,
          roleId: USER_ROLES.OWNER,
        };
      });
    } catch (error) {
      if (isUniqueConstraintError(error, 'email') || isUniqueConstraintError(error)) {
        throw new ConflictError('Email address is already in use by another account.');
      }
      throw error;
    } finally {
      invalidateDeviceSessionCacheByUser(companyId, actorUserId);
      invalidateDeviceSessionCacheByUser(companyId, newOwnerId);
    }
  }

export interface UserPreferencesDto {
  userId: string;
  timezone: string | null;
  timeFormat: UserTimeFormat;
  companyTimezone: string;
  effectiveTimezone: string;
}

export async function getMyPreferences(): Promise<UserPreferencesDto> {
  const actor = getRequiredTenantContext();

  return withTenantTransaction(async (tx) => {
    const [user, companyTimezone] = await Promise.all([
      tx.user.findFirst({
        where: { id: actor.userId, companyId: actor.companyId },
        select: { id: true, timezone: true, timeFormat: true, isActive: true },
      }),
      getCompanyTimeZoneInTx(tx, actor.companyId),
    ]);

    if (!user || !user.isActive) {
      throw new NotFoundError('Active user account not found.');
    }

    return {
      userId: user.id,
      timezone: user.timezone,
      timeFormat: (user.timeFormat === '12h' ? '12h' : '24h') satisfies UserTimeFormat,
      companyTimezone,
      effectiveTimezone: resolveEffectiveTimeZone(user.timezone, companyTimezone),
    };
  });
}

export async function updateMyPreferences(
  input: UpdateMyPreferencesInput,
): Promise<UserPreferencesDto> {
  const actor = getRequiredTenantContext();

  return withTenantTransaction(async (tx) => {
    const [existing, companyTimezone] = await Promise.all([
      tx.user.findFirst({
        where: { id: actor.userId, companyId: actor.companyId },
        select: { id: true, isActive: true },
      }),
      getCompanyTimeZoneInTx(tx, actor.companyId),
    ]);

    if (!existing || !existing.isActive) {
      throw new NotFoundError('Active user account not found.');
    }

    const updated = await tx.user.update({
      where: { id: existing.id },
      data: {
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.timeFormat !== undefined ? { timeFormat: input.timeFormat } : {}),
      },
      select: { id: true, timezone: true, timeFormat: true },
    });

    return {
      userId: updated.id,
      timezone: updated.timezone,
      timeFormat: (updated.timeFormat === '12h' ? '12h' : '24h') satisfies UserTimeFormat,
      companyTimezone,
      effectiveTimezone: resolveEffectiveTimeZone(updated.timezone, companyTimezone),
    };
  });
}
