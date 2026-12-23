import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/index.js';
import {
  findShopFloorBatchByIdInTx,
  getShopFloorSummaryInTx,
  listShopFloorBatchesInTx,
  listShopFloorMachinesInTx,
} from './shop-floor.repository.js';
import type {
  ListShopFloorBatchesQuery,
  ListShopFloorMachinesQuery,
} from './shop-floor.schemas.js';
import type {
  ShopFloorBatchDetailDto,
  ShopFloorBatchQueueItemDto,
  ShopFloorMachineAvailabilityDto,
  ShopFloorSummaryDto,
} from './shop-floor.types.js';

const SHOP_FLOOR_READ_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.SHOP_FLOOR_IC,
];

function assertShopFloorReadRole(roleId: UserRoleId): void {
  if (!SHOP_FLOOR_READ_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Owner, Admin, or Shop Floor In-Charge can access Shop Floor.');
  }
}

export async function getShopFloorSummary(): Promise<ShopFloorSummaryDto> {
  const actor = getRequiredTenantContext();
  assertShopFloorReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => getShopFloorSummaryInTx(tx, actor.companyId));
}

export async function listShopFloorBatches(query: ListShopFloorBatchesQuery): Promise<{
  items: ShopFloorBatchQueueItemDto[];
  pagination: { page: number; limit: number; totalItems: number; totalPages: number };
}> {
  const actor = getRequiredTenantContext();
  assertShopFloorReadRole(actor.roleId);

  const { items, totalItems } = await withTenantTransaction(async (tx) =>
    listShopFloorBatchesInTx(tx, actor.companyId, query),
  );

  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
    },
  };
}

export async function getShopFloorBatchById(batchId: string): Promise<ShopFloorBatchDetailDto> {
  const actor = getRequiredTenantContext();
  assertShopFloorReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const detail = await findShopFloorBatchByIdInTx(tx, actor.companyId, batchId);
    if (!detail) {
      throw new NotFoundError('Production batch not found.');
    }
    return detail;
  });
}

export async function listShopFloorMachines(
  query: ListShopFloorMachinesQuery,
): Promise<{ items: ShopFloorMachineAvailabilityDto[] }> {
  const actor = getRequiredTenantContext();
  assertShopFloorReadRole(actor.roleId);

  const items = await withTenantTransaction(async (tx) =>
    listShopFloorMachinesInTx(tx, actor.companyId, query),
  );
  return { items };
}
