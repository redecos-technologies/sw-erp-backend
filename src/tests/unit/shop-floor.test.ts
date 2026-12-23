import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { ForbiddenError } from '../../shared/errors/index.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  listShopFloorBatchesQuerySchema,
  listShopFloorMachinesQuerySchema,
} from '../../modules/shop-floor/shop-floor.schemas.js';

const hoisted = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  withTenantTransaction: hoisted.withTenantTransaction,
}));

import * as shopFloorService from '../../modules/shop-floor/shop-floor.service.js';

function runAs<T>(roleId: (typeof USER_ROLES)[keyof typeof USER_ROLES], fn: () => Promise<T>) {
  return runWithTenantContext(
    {
      userId: 'user-sf-1',
      companyId: 'comp-sf-1',
      roleId,
    },
    fn,
  );
}

describe('Stage 4A Shop Floor Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates queue query parameters and rejects invalid due-date ordering', () => {
    const valid = listShopFloorBatchesQuerySchema.parse({
      page: '2',
      limit: '10',
      search: 'IMP-100',
      status: 'PLANNED',
      priority: 'URGENT',
      dueFrom: '2026-12-01',
      dueTo: '2026-12-31',
      overdueOnly: 'true',
      sortBy: 'priority',
      sortOrder: 'asc',
    });
    expect(valid.page).toBe(2);
    expect(valid.limit).toBe(10);
    expect(valid.overdueOnly).toBe(true);
    expect(valid.sortBy).toBe('priority');

    expect(() =>
      listShopFloorBatchesQuerySchema.parse({
        dueFrom: '2026-12-20',
        dueTo: '2026-12-10',
      }),
    ).toThrow(/dueTo cannot precede dueFrom/);

    expect(() =>
      listShopFloorMachinesQuerySchema.parse({
        status: 'INVALID_STATUS',
      }),
    ).toThrow();
  });

  it('enforces read-only access for Owner, Admin, and Shop Floor IC while blocking Planner, QC, and Dispatch', async () => {
    for (const blockedRole of [
      USER_ROLES.PROGRAMMER_PLANNER,
      USER_ROLES.QC,
      USER_ROLES.DISPATCH_BILLING,
    ]) {
      await expect(runAs(blockedRole, () => shopFloorService.getShopFloorSummary())).rejects.toThrow(
        ForbiddenError,
      );
      await expect(
        runAs(blockedRole, () =>
          shopFloorService.listShopFloorBatches(listShopFloorBatchesQuerySchema.parse({})),
        ),
      ).rejects.toThrow(ForbiddenError);
      await expect(
        runAs(blockedRole, () =>
          shopFloorService.getShopFloorBatchById('11111111-1111-4111-8111-111111111111'),
        ),
      ).rejects.toThrow(ForbiddenError);
      await expect(
        runAs(blockedRole, () =>
          shopFloorService.listShopFloorMachines(listShopFloorMachinesQuerySchema.parse({})),
        ),
      ).rejects.toThrow(ForbiddenError);
    }

    expect(hoisted.withTenantTransaction).not.toHaveBeenCalled();
  });
});
