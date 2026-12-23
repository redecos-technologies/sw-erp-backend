import { Prisma } from '../../generated/prisma/client.js';
import { getDateKeyInTimeZone } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import type {
  MachineAxesConfiguration,
  MachineCoolantType,
  MachineOperationalStatus,
  MachineSpindleTaper,
  MachineSubType,
} from '../machines/machines.types.js';
import {
  auditEventSelect,
  batchSelect,
  planningPartSelect,
  revisionDetailSelect,
  revisionSummarySelect,
  serializeAuditEvent,
  serializeBatch,
  serializePlanningPart,
  serializeRevisionDetail,
  serializeRevisionSummary,
  serializeUomQuantity,
} from '../production-plans/production-plans.repository.js';
import type {
  OperationCategory,
  PlanRevisionStatus,
  ProductionBatchStatus,
  ProductionBatchType,
  ProductionPlanStatus,
} from '../production-plans/production-plans.types.js';
import type { WorkOrderPriority, WorkOrderUnitOfMeasure } from '../work-orders/work-orders.types.js';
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

const SHOP_FLOOR_VISIBLE_REVISION_STATUSES: readonly PlanRevisionStatus[] = [
  'RELEASED',
  'SUPERSEDED',
];

const OVERDUE_ELIGIBLE_BATCH_STATUSES = new Set<ProductionBatchStatus>([
  'PLANNED',
  'RELEASED_TO_FLOOR',
  'IN_PROGRESS',
]);

function toIsoDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isBatchOverdue(params: {
  batchStatus: ProductionBatchStatus;
  dueDateStr: string;
  todayStr: string;
  workOrderStatus: string;
  partArchivedAt: Date | null;
}): boolean {
  return (
    OVERDUE_ELIGIBLE_BATCH_STATUSES.has(params.batchStatus) &&
    params.workOrderStatus === 'RELEASED' &&
    params.partArchivedAt === null &&
    params.dueDateStr < params.todayStr
  );
}

export async function getShopFloorSummaryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<ShopFloorSummaryDto> {
  const [rows, companyTimeZone] = await Promise.all([
    tx.productionBatch.findMany({
      where: {
        companyId,
        planRevision: {
          status: { in: [...SHOP_FLOOR_VISIBLE_REVISION_STATUSES] },
        },
      },
      select: {
        status: true,
        workOrderPart: {
          select: {
            dueDate: true,
            archivedAt: true,
            workOrder: { select: { status: true } },
          },
        },
      },
    }),
    getCompanyTimeZoneInTx(tx, companyId),
  ]);

  const todayStr = getDateKeyInTimeZone(companyTimeZone);

  const summary: ShopFloorSummaryDto = {
    totalPlannedCount: 0,
    releasedToFloorCount: 0,
    inProgressCount: 0,
    completedCount: 0,
    overdueBatchesCount: 0,
    cancelledCount: 0,
  };

  for (const row of rows) {
    const status = row.status as ProductionBatchStatus;
    if (status === 'PLANNED') {
      summary.totalPlannedCount += 1;
    } else if (status === 'RELEASED_TO_FLOOR') {
      summary.releasedToFloorCount += 1;
    } else if (status === 'IN_PROGRESS') {
      summary.inProgressCount += 1;
    } else if (status === 'COMPLETED') {
      summary.completedCount += 1;
    } else if (status === 'CANCELLED') {
      summary.cancelledCount += 1;
    }

    if (
      isBatchOverdue({
        batchStatus: status,
        dueDateStr: toIsoDateOnly(row.workOrderPart.dueDate),
        todayStr,
        workOrderStatus: row.workOrderPart.workOrder.status,
        partArchivedAt: row.workOrderPart.archivedAt,
      })
    ) {
      summary.overdueBatchesCount += 1;
    }
  }

  return summary;
}

export async function listShopFloorBatchesInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListShopFloorBatchesQuery,
): Promise<{ items: ShopFloorBatchQueueItemDto[]; totalItems: number }> {
  const where: Prisma.ProductionBatchWhereInput = {
    companyId,
    planRevision: {
      status: { in: [...SHOP_FLOOR_VISIBLE_REVISION_STATUSES] },
    },
    ...(query.status !== 'ALL' ? { status: query.status } : {}),
    ...((query.priority !== 'ALL' ||
      query.dueFrom !== undefined ||
      query.dueTo !== undefined) && {
      workOrderPart: {
        ...(query.priority !== 'ALL' ? { priority: query.priority } : {}),
        ...((query.dueFrom !== undefined || query.dueTo !== undefined) && {
          dueDate: {
            ...(query.dueFrom ? { gte: new Date(`${query.dueFrom}T00:00:00.000Z`) } : {}),
            ...(query.dueTo ? { lte: new Date(`${query.dueTo}T00:00:00.000Z`) } : {}),
          },
        }),
      },
    }),
    // Search excludes all customer identity & commercial PO fields intentionally
    ...(query.search
      ? {
          OR: [
            { batchNumber: { contains: query.search, mode: 'insensitive' } },
            { productionPlan: { planNumber: { contains: query.search, mode: 'insensitive' } } },
            {
              workOrderPart: {
                OR: [
                  { partNumber: { contains: query.search, mode: 'insensitive' } },
                  { partName: { contains: query.search, mode: 'insensitive' } },
                  { drawingNumber: { contains: query.search, mode: 'insensitive' } },
                  { material: { contains: query.search, mode: 'insensitive' } },
                  {
                    workOrder: {
                      workOrderNumber: { contains: query.search, mode: 'insensitive' },
                    },
                  },
                ],
              },
            },
          ],
        }
      : {}),
  };

  const [rows, companyTimeZone] = await Promise.all([
    tx.productionBatch.findMany({
      where,
      select: {
        id: true,
        batchNumber: true,
        batchType: true,
        status: true,
        batchQuantity: true,
        goodQuantity: true,
        rejectedQuantity: true,
        reworkQuantity: true,
        scrapQuantity: true,
        notes: true,
        createdAt: true,
        updatedAt: true,
        productionPlan: {
          select: {
            id: true,
            planNumber: true,
            status: true,
            activeReleasedRevisionId: true,
            activeReleasedRevision: {
              select: { revisionNumber: true },
            },
          },
        },
        planRevision: {
          select: {
            id: true,
            revisionNumber: true,
            status: true,
            operations: {
              where: { archivedAt: null },
              orderBy: { sequenceOrder: 'asc' },
              select: {
                id: true,
                sequenceOrder: true,
                operationNumber: true,
                operationName: true,
                operationCategory: true,
                assignedMachineId: true,
                assignedMachine: {
                  select: {
                    machineCode: true,
                    machineName: true,
                    shopFloorBay: true,
                  },
                },
              },
            },
          },
        },
        workOrderPart: {
          select: {
            ...planningPartSelect,
            archivedAt: true,
          },
        },
      },
    }),
    getCompanyTimeZoneInTx(tx, companyId),
  ]);

  const todayStr = getDateKeyInTimeZone(companyTimeZone);

  const mapped: ShopFloorBatchQueueItemDto[] = rows
    .map((row) => {
      const partDto = serializePlanningPart(row.workOrderPart);
      const uom = partDto.unitOfMeasure as WorkOrderUnitOfMeasure;
      const batchStatus = row.status as ProductionBatchStatus;
      const overdue = isBatchOverdue({
        batchStatus,
        dueDateStr: partDto.dueDate,
        todayStr,
        workOrderStatus: row.workOrderPart.workOrder.status,
        partArchivedAt: row.workOrderPart.archivedAt,
      });

      const firstOp = row.planRevision.operations[0] ?? null;

      return {
        id: row.id,
        batchNumber: row.batchNumber,
        batchType: row.batchType as ProductionBatchType,
        status: batchStatus,
        batchQuantity: serializeUomQuantity(row.batchQuantity, uom),
        goodQuantity: serializeUomQuantity(row.goodQuantity, uom),
        rejectedQuantity: serializeUomQuantity(row.rejectedQuantity, uom),
        reworkQuantity: serializeUomQuantity(row.reworkQuantity, uom),
        scrapQuantity: serializeUomQuantity(row.scrapQuantity, uom),
        unitOfMeasure: uom,
        notes: row.notes,
        isOverdue: overdue,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        productionPlanId: row.productionPlan.id,
        planNumber: row.productionPlan.planNumber,
        planStatus: row.productionPlan.status as ProductionPlanStatus,
        activeReleasedRevisionId: row.productionPlan.activeReleasedRevisionId,
        activeReleasedRevisionNumber:
          row.productionPlan.activeReleasedRevision?.revisionNumber ?? null,
        planRevisionId: row.planRevision.id,
        pinnedRevisionNumber: row.planRevision.revisionNumber,
        pinnedRevisionStatus: row.planRevision.status as PlanRevisionStatus,
        pinnedRevisionOperationCount: row.planRevision.operations.length,
        leadOperation: firstOp
          ? {
              id: firstOp.id,
              sequenceOrder: firstOp.sequenceOrder,
              operationNumber: firstOp.operationNumber,
              operationName: firstOp.operationName,
              operationCategory: firstOp.operationCategory as OperationCategory,
              assignedMachineId: firstOp.assignedMachineId,
              assignedMachineCode: firstOp.assignedMachine?.machineCode ?? null,
              assignedMachineName: firstOp.assignedMachine?.machineName ?? null,
              shopFloorBay: firstOp.assignedMachine?.shopFloorBay ?? null,
            }
          : null,
        workOrderPart: partDto,
      };
    })
    .filter((item) => {
      if (query.overdueOnly && !item.isOverdue) {
        return false;
      }
      return true;
    });

  const priorityRank: Record<WorkOrderPriority, number> = {
    URGENT: 1,
    STRICT: 2,
    FLEXIBLE: 3,
  };

  const statusRank: Record<ProductionBatchStatus, number> = {
    PLANNED: 1,
    RELEASED_TO_FLOOR: 2,
    IN_PROGRESS: 3,
    COMPLETED: 4,
    CANCELLED: 5,
  };

  mapped.sort((a, b) => {
    let cmp = 0;
    switch (query.sortBy) {
      case 'dueDate':
        cmp = a.workOrderPart.dueDate.localeCompare(b.workOrderPart.dueDate);
        break;
      case 'priority':
        cmp = priorityRank[a.workOrderPart.priority] - priorityRank[b.workOrderPart.priority];
        break;
      case 'batchNumber':
        cmp = a.batchNumber.localeCompare(b.batchNumber);
        break;
      case 'status':
        cmp = statusRank[a.status] - statusRank[b.status];
        break;
      case 'createdAt':
        cmp = a.createdAt.getTime() - b.createdAt.getTime();
        break;
    }
    if (cmp === 0) {
      cmp = a.batchNumber.localeCompare(b.batchNumber);
    }
    return query.sortOrder === 'asc' ? cmp : -cmp;
  });

  const totalItems = mapped.length;
  const start = (query.page - 1) * query.limit;
  return {
    items: mapped.slice(start, start + query.limit),
    totalItems,
  };
}

export async function findShopFloorBatchByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  batchId: string,
): Promise<ShopFloorBatchDetailDto | null> {
  const [row, companyTimeZone] = await Promise.all([
    tx.productionBatch.findFirst({
      where: {
        id: batchId,
        companyId,
        planRevision: {
          status: { in: [...SHOP_FLOOR_VISIBLE_REVISION_STATUSES] },
        },
      },
      select: {
        ...batchSelect,
        workOrderPart: {
          select: {
            ...planningPartSelect,
            archivedAt: true,
          },
        },
        planRevision: {
          select: revisionDetailSelect,
        },
        productionPlan: {
          select: {
            id: true,
            planNumber: true,
            status: true,
            activeReleasedRevisionId: true,
            activeReleasedRevision: {
              select: revisionSummarySelect,
            },
            batches: {
              where: { batchType: 'STANDARD', status: { not: 'CANCELLED' } },
              select: { batchQuantity: true },
            },
            revisions: {
              where: { status: { in: [...SHOP_FLOOR_VISIBLE_REVISION_STATUSES] } },
              select: { id: true },
            },
            auditEvents: {
              orderBy: { createdAt: 'desc' },
              take: 100,
              select: auditEventSelect,
            },
          },
        },
      },
    }),
    getCompanyTimeZoneInTx(tx, companyId),
  ]);

  if (!row) {
    return null;
  }

  const partDto = serializePlanningPart(row.workOrderPart);
  const uom = partDto.unitOfMeasure as WorkOrderUnitOfMeasure;
  const batchDto = serializeBatch(row, uom);
  const todayStr = getDateKeyInTimeZone(companyTimeZone);

  const overdue = isBatchOverdue({
    batchStatus: batchDto.status,
    dueDateStr: partDto.dueDate,
    todayStr,
    workOrderStatus: row.workOrderPart.workOrder.status,
    partArchivedAt: row.workOrderPart.archivedAt,
  });

  let committed = new Prisma.Decimal(0);
  for (const b of row.productionPlan.batches) {
    committed = committed.plus(b.batchQuantity);
  }
  const activeRelSummary = row.productionPlan.activeReleasedRevision
    ? serializeRevisionSummary(row.productionPlan.activeReleasedRevision, uom)
    : null;
  const remaining = activeRelSummary
    ? Prisma.Decimal.max(
        new Prisma.Decimal(0),
        row.productionPlan.activeReleasedRevision!.plannedQuantity.minus(committed),
      )
    : null;

  const visibleRevisionIds = new Set(row.productionPlan.revisions.map((r) => r.id));
  const filteredAuditEvents = row.productionPlan.auditEvents
    .filter((evt) => evt.planRevisionId === null || visibleRevisionIds.has(evt.planRevisionId))
    .map(serializeAuditEvent);

  return {
    batch: batchDto,
    isOverdue: overdue,
    workOrderPart: partDto,
    productionPlan: {
      id: row.productionPlan.id,
      planNumber: row.productionPlan.planNumber,
      status: row.productionPlan.status as ProductionPlanStatus,
      activeReleasedRevisionId: row.productionPlan.activeReleasedRevisionId,
      activeReleasedRevisionNumber: activeRelSummary?.revisionNumber ?? null,
      committedBatchQuantity: serializeUomQuantity(committed, uom),
      remainingUncommittedQuantity: remaining ? serializeUomQuantity(remaining, uom) : null,
    },
    pinnedRevision: serializeRevisionDetail(row.planRevision, uom),
    activeReleasedRevision: activeRelSummary,
    auditEvents: filteredAuditEvents,
  };
}

export async function listShopFloorMachinesInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListShopFloorMachinesQuery,
): Promise<ShopFloorMachineAvailabilityDto[]> {
  const machineWhere: Prisma.MachineWhereInput = {
    companyId,
    archivedAt: null,
    ...(query.status !== 'ALL' ? { operationalStatus: query.status } : {}),
    ...(query.subtype !== 'ALL' ? { machineSubtype: query.subtype } : {}),
    ...(query.search
      ? {
          OR: [
            { machineCode: { contains: query.search, mode: 'insensitive' } },
            { machineName: { contains: query.search, mode: 'insensitive' } },
            { shopFloorBay: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [machines, operations] = await Promise.all([
    tx.machine.findMany({
      where: machineWhere,
      orderBy: [{ shopFloorBay: 'asc' }, { machineCode: 'asc' }],
      select: {
        id: true,
        machineCode: true,
        machineName: true,
        machineSubtype: true,
        operationalStatus: true,
        shopFloorBay: true,
        axesConfiguration: true,
        maxSpindleRpm: true,
        spindleTaper: true,
        atcCapacity: true,
        coolantTypes: true,
      },
    }),
    tx.productionOperation.findMany({
      where: {
        companyId,
        archivedAt: null,
        assignedMachineId: { not: null },
        planRevision: {
          status: 'RELEASED',
          productionPlan: {
            status: { in: ['RELEASED', 'REVISION_IN_PROGRESS'] },
          },
        },
      },
      orderBy: [{ sequenceOrder: 'asc' }, { operationNumber: 'asc' }],
      select: {
        id: true,
        assignedMachineId: true,
        operationNumber: true,
        operationName: true,
        planRevision: {
          select: {
            id: true,
            revisionNumber: true,
            status: true,
            productionPlan: {
              select: {
                id: true,
                planNumber: true,
                workOrderPart: {
                  select: {
                    partNumber: true,
                    workOrder: {
                      select: { workOrderNumber: true },
                    },
                  },
                },
              },
            },
            batches: {
              where: {
                status: { in: ['PLANNED', 'RELEASED_TO_FLOOR', 'IN_PROGRESS'] },
              },
              select: { id: true },
            },
          },
        },
      },
    }),
  ]);

  const opsByMachine = new Map<string, ShopFloorMachineAvailabilityDto['assignedOperations']>();
  for (const op of operations) {
    if (!op.assignedMachineId) continue;
    const list = opsByMachine.get(op.assignedMachineId) ?? [];
    list.push({
      productionPlanId: op.planRevision.productionPlan.id,
      planNumber: op.planRevision.productionPlan.planNumber,
      planRevisionId: op.planRevision.id,
      revisionNumber: op.planRevision.revisionNumber,
      revisionStatus: op.planRevision.status as PlanRevisionStatus,
      operationId: op.id,
      operationNumber: op.operationNumber,
      operationName: op.operationName,
      workOrderNumber: op.planRevision.productionPlan.workOrderPart.workOrder.workOrderNumber,
      partNumber: op.planRevision.productionPlan.workOrderPart.partNumber,
      activeBatchCount: op.planRevision.batches.length,
    });
    opsByMachine.set(op.assignedMachineId, list);
  }

  return machines.map((m) => ({
    id: m.id,
    machineCode: m.machineCode,
    machineName: m.machineName,
    machineSubtype: (m.machineSubtype as MachineSubType | null) ?? null,
    operationalStatus: m.operationalStatus as MachineOperationalStatus,
    shopFloorBay: m.shopFloorBay,
    axesConfiguration: (m.axesConfiguration as MachineAxesConfiguration | null) ?? null,
    maxSpindleRpm: m.maxSpindleRpm,
    spindleTaper: (m.spindleTaper as MachineSpindleTaper | null) ?? null,
    atcCapacity: m.atcCapacity,
    coolantTypes: m.coolantTypes as MachineCoolantType[],
    assignedOperations: opsByMachine.get(m.id) ?? [],
  }));
}
