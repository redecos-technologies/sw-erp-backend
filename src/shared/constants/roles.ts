export const USER_ROLES = {
  OWNER: 1,
  ADMIN: 2,
  PROGRAMMER_PLANNER: 3,
  SHOP_FLOOR_IC: 4,
  QC: 5,
  DISPATCH_BILLING: 6,
} as const;

export type UserRoleId = (typeof USER_ROLES)[keyof typeof USER_ROLES];

export const USER_ROLE_LABELS: Record<UserRoleId, string> = {
  [USER_ROLES.OWNER]: 'Owner',
  [USER_ROLES.ADMIN]: 'Admin',
  [USER_ROLES.PROGRAMMER_PLANNER]: 'Programmer / Planner',
  [USER_ROLES.SHOP_FLOOR_IC]: 'Shop Floor IC',
  [USER_ROLES.QC]: 'QC',
  [USER_ROLES.DISPATCH_BILLING]: 'Dispatch / Billing',
};

const VALID_ROLE_IDS: ReadonlySet<number> = new Set(Object.values(USER_ROLES));

export function isUserRoleId(value: number): value is UserRoleId {
  return Number.isInteger(value) && VALID_ROLE_IDS.has(value);
}

/**
 * Narrows a numeric role_id read from PostgreSQL/Prisma (@db.SmallInt -> number)
 * to UserRoleId without unsafe type assertions.
 */
export function assertUserRoleId(value: number): UserRoleId {
  if (!isUserRoleId(value)) {
    throw new Error(`Invalid system role_id encountered: ${value}`);
  }
  return value;
}
