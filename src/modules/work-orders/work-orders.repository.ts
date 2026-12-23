import type { Prisma } from '../../generated/prisma/client.js';
import { getDateKeyInTimeZone } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import type { ListWorkOrderPartsQuery, ListWorkOrdersQuery } from './work-orders.schemas.js';
import {
  INTEGER_UOMS,
  type WorkOrderDetailDto,
  type WorkOrderListItemDto,
  type WorkOrderPartDto,
  type WorkOrderPriority,
  type WorkOrderStatus,
  type WorkOrderSummaryDto,
  type WorkOrderUnitOfMeasure,
} from './work-orders.types.js';

const WORK_ORDER_SEQUENCE_ENTITY = 'WORK_ORDER';

export const workOrderCustomerSelect = {
  id: true,
  customerCode: true,
  customerName: true,
  status: true,
} as const;

export const workOrderPartSelect = {
  id: true,
  companyId: true,
  workOrderId: true,
  positionNumber: true,
  partNumber: true,
  partName: true,
  drawingNumber: true,
  drawingRevision: true,
  material: true,
  requiredQuantity: true,
  unitOfMeasure: true,
  priority: true,
  dueDate: true,
  technicalNotes: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const workOrderDetailSelect = {
  id: true,
  companyId: true,
  workOrderNumber: true,
  customerId: true,
  customer: {
    select: workOrderCustomerSelect,
  },
  title: true,
  customerPoNumber: true,
  customerPoDate: true,
  orderDate: true,
  dueDate: true,
  status: true,
  notes: true,
  releasedById: true,
  releasedAt: true,
  cancelledById: true,
  cancelledAt: true,
  cancellationReason: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
  parts: {
    where: { archivedAt: null },
    orderBy: { positionNumber: 'asc' },
    select: workOrderPartSelect,
  },
} as const;

export const workOrderListSelect = {
  id: true,
  workOrderNumber: true,
  customerId: true,
  customer: {
    select: workOrderCustomerSelect,
  },
  title: true,
  customerPoNumber: true,
  orderDate: true,
  dueDate: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  parts: {
    where: { archivedAt: null },
    select: {
      priority: true,
      dueDate: true,
    },
  },
} as const;

type RawWorkOrderDetail = Prisma.WorkOrderGetPayload<{ select: typeof workOrderDetailSelect }>;
type RawWorkOrderListItem = Prisma.WorkOrderGetPayload<{ select: typeof workOrderListSelect }>;
type RawWorkOrderPart = Prisma.WorkOrderPartGetPayload<{ select: typeof workOrderPartSelect }>;

export interface LockedWorkOrderRow {
  id: string;
  company_id: string;
  work_order_number: string;
  customer_id: string;
  order_date: Date;
  due_date: Date | null;
  status: string;
}

export interface CustomerValidationRow {
  id: string;
  status: string;
}

export interface ConflictingPartDueDateRow {
  id: string;
  positionNumber: number;
  partNumber: string;
  dueDate: string;
}

function toIsoDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function serializeQuantity(qty: Prisma.Decimal, uom: WorkOrderUnitOfMeasure): string {
  return INTEGER_UOMS.has(uom) ? qty.toFixed(0) : qty.toFixed(3);
}

export function serializeWorkOrderPart(row: RawWorkOrderPart): WorkOrderPartDto {
  const unitOfMeasure = row.unitOfMeasure as WorkOrderUnitOfMeasure;
  return {
    id: row.id,
    companyId: row.companyId,
    workOrderId: row.workOrderId,
    positionNumber: row.positionNumber,
    partNumber: row.partNumber,
    partName: row.partName,
    drawingNumber: row.drawingNumber,
    drawingRevision: row.drawingRevision,
    material: row.material,
    requiredQuantity: serializeQuantity(row.requiredQuantity, unitOfMeasure),
    unitOfMeasure,
    priority: row.priority as WorkOrderPriority,
    dueDate: toIsoDateOnly(row.dueDate),
    technicalNotes: row.technicalNotes,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeWorkOrderDetail(row: RawWorkOrderDetail): WorkOrderDetailDto {
  return {
    id: row.id,
    companyId: row.companyId,
    workOrderNumber: row.workOrderNumber,
    customerId: row.customerId,
    customer: row.customer,
    title: row.title,
    customerPoNumber: row.customerPoNumber,
    customerPoDate: row.customerPoDate ? toIsoDateOnly(row.customerPoDate) : null,
    orderDate: toIsoDateOnly(row.orderDate),
    dueDate: row.dueDate ? toIsoDateOnly(row.dueDate) : null,
    status: row.status as WorkOrderStatus,
    notes: row.notes,
    releasedById: row.releasedById,
    releasedAt: row.releasedAt,
    cancelledById: row.cancelledById,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    parts: row.parts.map(serializeWorkOrderPart),
  };
}

export function serializeWorkOrderListItem(row: RawWorkOrderListItem): WorkOrderListItemDto {
  const partPrioritySummary = { strict: 0, flexible: 0, urgent: 0 };
  let earliestPartDueDate: string | null = null;

  for (const part of row.parts) {
    if (part.priority === 'STRICT') partPrioritySummary.strict += 1;
    else if (part.priority === 'FLEXIBLE') partPrioritySummary.flexible += 1;
    else if (part.priority === 'URGENT') partPrioritySummary.urgent += 1;

    const partDue = toIsoDateOnly(part.dueDate);
    if (earliestPartDueDate === null || partDue < earliestPartDueDate) {
      earliestPartDueDate = partDue;
    }
  }

  return {
    id: row.id,
    workOrderNumber: row.workOrderNumber,
    customerId: row.customerId,
    customer: row.customer,
    title: row.title,
    customerPoNumber: row.customerPoNumber,
    orderDate: toIsoDateOnly(row.orderDate),
    dueDate: row.dueDate ? toIsoDateOnly(row.dueDate) : null,
    status: row.status as WorkOrderStatus,
    partCount: row.parts.length,
    partPrioritySummary,
    earliestPartDueDate,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Atomically allocates the next sequential per-company work order code (`WO-000001`, ...).
 */
export async function allocateNextWorkOrderNumberInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ last_value: bigint }>>`
    INSERT INTO public.company_sequences (company_id, entity_key, last_value, updated_at)
    VALUES (${companyId}::uuid, ${WORK_ORDER_SEQUENCE_ENTITY}, 1, NOW())
    ON CONFLICT (company_id, entity_key)
    DO UPDATE SET
      last_value = public.company_sequences.last_value + 1,
      updated_at = NOW()
    RETURNING last_value
  `;

  const nextValue = rows[0]?.last_value ?? 1n;
  return `WO-${String(nextValue).padStart(6, '0')}`;
}

export async function findCustomerForWorkOrderInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  customerId: string,
): Promise<CustomerValidationRow | null> {
  return tx.customer.findFirst({
    where: {
      id: customerId,
      companyId,
    },
    select: {
      id: true,
      status: true,
    },
  });
}

export async function lockWorkOrderForUpdateInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
): Promise<LockedWorkOrderRow | null> {
  const rows = await tx.$queryRaw<LockedWorkOrderRow[]>`
    SELECT
      id,
      company_id,
      work_order_number,
      customer_id,
      order_date,
      due_date,
      status
    FROM public.work_orders
    WHERE id = ${workOrderId}::uuid
      AND company_id = ${companyId}::uuid
    FOR UPDATE
  `;

  return rows[0] ?? null;
}

export async function createWorkOrderInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.WorkOrderUncheckedCreateInput,
): Promise<WorkOrderDetailDto> {
  const created = await tx.workOrder.create({
    data,
    select: workOrderDetailSelect,
  });
  return serializeWorkOrderDetail(created);
}

export async function findWorkOrderByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
): Promise<WorkOrderDetailDto | null> {
  const row = await tx.workOrder.findFirst({
    where: {
      id: workOrderId,
      companyId,
    },
    select: workOrderDetailSelect,
  });
  return row ? serializeWorkOrderDetail(row) : null;
}

export async function updateWorkOrderByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
  data: Prisma.WorkOrderUncheckedUpdateManyInput,
): Promise<WorkOrderDetailDto | null> {
  const result = await tx.workOrder.updateMany({
    where: {
      id: workOrderId,
      companyId,
    },
    data,
  });
  if (result.count === 0) {
    return null;
  }
  return findWorkOrderByIdInTx(tx, companyId, workOrderId);
}

export async function listWorkOrdersInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListWorkOrdersQuery,
  options?: { includeCustomerData?: boolean },
): Promise<{ items: WorkOrderListItemDto[]; totalItems: number }> {
  const includeCustomerData = options?.includeCustomerData ?? true;
  const partFilter: Prisma.WorkOrderPartWhereInput | undefined =
    query.priority !== undefined || query.dueFrom !== undefined || query.dueTo !== undefined
      ? {
          archivedAt: null,
          ...(query.priority !== undefined ? { priority: query.priority } : {}),
          ...((query.dueFrom !== undefined || query.dueTo !== undefined) && {
            dueDate: {
              ...(query.dueFrom !== undefined
                ? { gte: new Date(`${query.dueFrom}T00:00:00.000Z`) }
                : {}),
              ...(query.dueTo !== undefined
                ? { lte: new Date(`${query.dueTo}T00:00:00.000Z`) }
                : {}),
            },
          }),
        }
      : undefined;

  const searchOr: Prisma.WorkOrderWhereInput[] | undefined = query.search
    ? [
        { workOrderNumber: { contains: query.search, mode: 'insensitive' } },
        { title: { contains: query.search, mode: 'insensitive' } },
        ...(includeCustomerData
          ? [
              { customerPoNumber: { contains: query.search, mode: 'insensitive' as const } },
              {
                customer: {
                  customerName: { contains: query.search, mode: 'insensitive' as const },
                },
              },
            ]
          : []),
        {
          parts: {
            some: {
              archivedAt: null,
              partNumber: { contains: query.search, mode: 'insensitive' },
            },
          },
        },
      ]
    : undefined;

  const where: Prisma.WorkOrderWhereInput = {
    companyId,
    ...(query.status !== 'ALL' ? { status: query.status } : {}),
    ...(includeCustomerData && query.customerId !== undefined
      ? { customerId: query.customerId }
      : {}),
    ...(partFilter !== undefined ? { parts: { some: partFilter } } : {}),
    ...(searchOr !== undefined ? { OR: searchOr } : {}),
  };

  const skip = (query.page - 1) * query.limit;
  const orderBy: Prisma.WorkOrderOrderByWithRelationInput = {
    [query.sortBy]: query.sortOrder,
  };

  const [rows, totalItems] = await Promise.all([
    tx.workOrder.findMany({
      where,
      orderBy,
      skip,
      take: query.limit,
      select: workOrderListSelect,
    }),
    tx.workOrder.count({ where }),
  ]);

  return {
    items: rows.map(serializeWorkOrderListItem),
    totalItems,
  };
}

export async function getWorkOrderSummaryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<WorkOrderSummaryDto> {
  const companyTimeZone = await getCompanyTimeZoneInTx(tx, companyId);
  const todayUtc = new Date(`${getDateKeyInTimeZone(companyTimeZone)}T00:00:00.000Z`);

  const [statusGroups, priorityGroups, overdueCount] = await Promise.all([
    tx.workOrder.groupBy({
      by: ['status'],
      where: { companyId },
      _count: { _all: true },
    }),
    tx.workOrderPart.groupBy({
      by: ['priority'],
      where: {
        companyId,
        archivedAt: null,
        workOrder: {
          status: { not: 'CANCELLED' },
        },
      },
      _count: { _all: true },
    }),
    tx.workOrderPart.count({
      where: {
        companyId,
        archivedAt: null,
        workOrder: {
          status: { not: 'CANCELLED' },
        },
        dueDate: { lt: todayUtc },
      },
    }),
  ]);

  const byStatus = { draft: 0, released: 0, cancelled: 0 };
  for (const group of statusGroups) {
    if (group.status === 'DRAFT') byStatus.draft = group._count._all;
    else if (group.status === 'RELEASED') byStatus.released = group._count._all;
    else if (group.status === 'CANCELLED') byStatus.cancelled = group._count._all;
  }

  const byPriority = { strict: 0, flexible: 0, urgent: 0 };
  for (const group of priorityGroups) {
    if (group.priority === 'STRICT') byPriority.strict = group._count._all;
    else if (group.priority === 'FLEXIBLE') byPriority.flexible = group._count._all;
    else if (group.priority === 'URGENT') byPriority.urgent = group._count._all;
  }

  return {
    total: byStatus.draft + byStatus.released + byStatus.cancelled,
    byStatus,
    byPriority,
    overdueCount,
  };
}

export async function countActivePartsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
): Promise<number> {
  return tx.workOrderPart.count({
    where: {
      companyId,
      workOrderId,
      archivedAt: null,
    },
  });
}

export async function findActivePartsWithDueDateBeforeInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
  orderDate: Date,
): Promise<ConflictingPartDueDateRow[]> {
  const rows = await tx.workOrderPart.findMany({
    where: {
      companyId,
      workOrderId,
      archivedAt: null,
      dueDate: { lt: orderDate },
    },
    orderBy: { positionNumber: 'asc' },
    select: {
      id: true,
      positionNumber: true,
      partNumber: true,
      dueDate: true,
    },
  });

  return rows.map((row) => ({
    id: row.id,
    positionNumber: row.positionNumber,
    partNumber: row.partNumber,
    dueDate: toIsoDateOnly(row.dueDate),
  }));
}

export async function findNextPartPositionInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ max_pos: number | null }>>`
    SELECT MAX(position_number) AS max_pos
    FROM public.work_order_parts
    WHERE company_id = ${companyId}::uuid
      AND work_order_id = ${workOrderId}::uuid
      AND archived_at IS NULL
  `;
  return (rows[0]?.max_pos ?? 0) + 1;
}

export async function createWorkOrderPartInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.WorkOrderPartUncheckedCreateInput,
): Promise<WorkOrderPartDto> {
  const created = await tx.workOrderPart.create({
    data,
    select: workOrderPartSelect,
  });
  return serializeWorkOrderPart(created);
}

export async function findActivePartByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
  partId: string,
): Promise<WorkOrderPartDto | null> {
  const row = await tx.workOrderPart.findFirst({
    where: {
      id: partId,
      companyId,
      workOrderId,
      archivedAt: null,
    },
    select: workOrderPartSelect,
  });
  return row ? serializeWorkOrderPart(row) : null;
}

export async function updateActivePartByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
  partId: string,
  data: Prisma.WorkOrderPartUncheckedUpdateManyInput,
): Promise<WorkOrderPartDto | null> {
  const result = await tx.workOrderPart.updateMany({
    where: {
      id: partId,
      companyId,
      workOrderId,
      archivedAt: null,
    },
    data,
  });
  if (result.count === 0) {
    return null;
  }
  return findActivePartByIdInTx(tx, companyId, workOrderId, partId);
}

export async function softArchivePartByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
  partId: string,
  actorUserId: string,
): Promise<boolean> {
  const result = await tx.workOrderPart.updateMany({
    where: {
      id: partId,
      companyId,
      workOrderId,
      archivedAt: null,
    },
    data: {
      archivedAt: new Date(),
      updatedById: actorUserId,
    },
  });
  return result.count > 0;
}

export async function listWorkOrderPartsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId: string,
  query: ListWorkOrderPartsQuery,
): Promise<{ items: WorkOrderPartDto[]; totalItems: number }> {
  const where: Prisma.WorkOrderPartWhereInput = {
    companyId,
    workOrderId,
    archivedAt: null,
    ...(query.unitOfMeasure !== undefined ? { unitOfMeasure: query.unitOfMeasure } : {}),
    ...(query.priority !== undefined ? { priority: query.priority } : {}),
    ...(query.search
      ? {
          OR: [
            { partNumber: { contains: query.search, mode: 'insensitive' } },
            { partName: { contains: query.search, mode: 'insensitive' } },
            { drawingNumber: { contains: query.search, mode: 'insensitive' } },
            { material: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.limit;

  const [rows, totalItems] = await Promise.all([
    tx.workOrderPart.findMany({
      where,
      orderBy: { positionNumber: 'asc' },
      skip,
      take: query.limit,
      select: workOrderPartSelect,
    }),
    tx.workOrderPart.count({ where }),
  ]);

  return {
    items: rows.map(serializeWorkOrderPart),
    totalItems,
  };
}
