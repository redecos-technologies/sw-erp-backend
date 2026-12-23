import type { Prisma } from '../../generated/prisma/client.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';

export const userPublicSelect = {
  id: true,
  companyId: true,
  roleId: true,
  email: true,
  username: true,
  fullName: true,
  timezone: true,
  timeFormat: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type UserPublicRecord = Prisma.UserGetPayload<{ select: typeof userPublicSelect }>;

/**
 * Acquires a row-level FOR UPDATE lock on the company record inside the active transaction
 * to serialize concurrent Owner lifecycle mutations for the tenant.
 */
export async function lockActiveCompanyRow(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM public.companies
    WHERE id = ${companyId}::uuid
      AND is_active = true
    FOR UPDATE
  `;
  return rows.length > 0;
}

export async function findActiveOwnerInCompany(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<{ id: string; companyId: string; roleId: number } | null> {
  return tx.user.findFirst({
    where: {
      companyId,
      roleId: USER_ROLES.OWNER,
      isActive: true,
    },
    select: {
      id: true,
      companyId: true,
      roleId: true,
    },
  });
}

export async function findUsersByCompany(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<UserPublicRecord[]> {
  return tx.user.findMany({
    where: { companyId },
    select: userPublicSelect,
    orderBy: [{ roleId: 'asc' }, { createdAt: 'asc' }],
  });
}

export async function findUserByIdInCompany(
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
): Promise<UserPublicRecord | null> {
  return tx.user.findFirst({
    where: { id: userId, companyId },
    select: userPublicSelect,
  });
}

export async function createUserInCompany(
  tx: Prisma.TransactionClient,
  data: {
    companyId: string;
    roleId: UserRoleId;
    email: string | null;
    username: string | null;
    passwordHash: string;
    fullName: string;
    timezone?: string | null;
  },
): Promise<UserPublicRecord> {
  return tx.user.create({
    data,
    select: userPublicSelect,
  });
}
