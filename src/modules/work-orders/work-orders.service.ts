import { logger } from '../../config/logger.js';
import { Prisma } from '../../generated/prisma/client.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { getDateKeyInTimeZone } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors/index.js';
import {
  allocateNextWorkOrderNumberInTx,
  countActivePartsInTx,
  createWorkOrderInTx,
  createWorkOrderPartInTx,
  findActivePartByIdInTx,
  findActivePartsWithDueDateBeforeInTx,
  findCustomerForWorkOrderInTx,
  findNextPartPositionInTx,
  findWorkOrderByIdInTx,
  getWorkOrderSummaryInTx,
  listWorkOrderPartsInTx,
  listWorkOrdersInTx,
  lockWorkOrderForUpdateInTx,
  softArchivePartByIdInTx,
  updateActivePartByIdInTx,
  updateWorkOrderByIdInTx,
} from './work-orders.repository.js';
import {
  isValidQuantityForUom,
  type CancelWorkOrderInput,
  type CreateWorkOrderInput,
  type CreateWorkOrderPartInput,
  type ListWorkOrderPartsQuery,
  type ListWorkOrdersQuery,
  type ReleaseWorkOrderInput,
  type UpdateWorkOrderInput,
  type UpdateWorkOrderPartInput,
} from './work-orders.schemas.js';
import {
  WORK_ORDER_STATUS,
  type ListWorkOrderPartsResult,
  type ListWorkOrdersResult,
  type WorkOrderDetailDto,
  type WorkOrderListItemDto,
  type WorkOrderPartDto,
  type WorkOrderSummaryDto,
  type WorkOrderUnitOfMeasure,
} from './work-orders.types.js';

const READ_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
  USER_ROLES.QC,
  USER_ROLES.DISPATCH_BILLING,
];

const WRITE_ALLOWED_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];

const CUSTOMER_VISIBLE_WORK_ORDER_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.DISPATCH_BILLING,
];

export function canViewCustomerOnWorkOrder(roleId: UserRoleId): boolean {
  return CUSTOMER_VISIBLE_WORK_ORDER_ROLES.includes(roleId);
}

function redactWorkOrderListItem(item: WorkOrderListItemDto): WorkOrderListItemDto {
  return {
    ...item,
    customerId: null,
    customer: null,
    customerPoNumber: null,
  };
}

function redactWorkOrderDetail(detail: WorkOrderDetailDto): WorkOrderDetailDto {
  return {
    ...detail,
    customerId: null,
    customer: null,
    customerPoNumber: null,
    customerPoDate: null,
  };
}

function assertWorkOrderReadRole(roleId: UserRoleId): void {
  if (!READ_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('You do not have permission to view work orders.');
  }
}

function assertWorkOrderWriteRole(roleId: UserRoleId): void {
  if (!WRITE_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Owner or Admin can create, update, release, or cancel work orders.');
  }
}

function toUtcDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

function mapWorkOrderConflictError(error: unknown): never {
  if (
    isUniqueConstraintError(error, 'position_number') ||
    isUniqueConstraintError(error, 'idx_work_order_parts_unique_position')
  ) {
    throw new ConflictError('A part with this positionNumber already exists on the work order.');
  }
  if (
    isUniqueConstraintError(error, 'work_order_number') ||
    isUniqueConstraintError(error, 'uq_work_orders_company_number')
  ) {
    throw new ConflictError('Work order number conflict occurred; please retry.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Work order operation violates a unique constraint.');
  }
  throw error;
}

function resolveInitialPartPositions(
  parts: readonly CreateWorkOrderPartInput[],
): Array<CreateWorkOrderPartInput & { positionNumber: number }> {
  const used = new Set<number>();
  for (const part of parts) {
    if (part.positionNumber !== undefined) {
      used.add(part.positionNumber);
    }
  }

  let nextAutoPos = 1;
  return parts.map((part) => {
    if (part.positionNumber !== undefined) {
      return { ...part, positionNumber: part.positionNumber };
    }
    while (used.has(nextAutoPos)) {
      nextAutoPos += 1;
    }
    const assigned = nextAutoPos;
    used.add(assigned);
    nextAutoPos += 1;
    return { ...part, positionNumber: assigned };
  });
}

export async function createWorkOrder(input: CreateWorkOrderInput): Promise<WorkOrderDetailDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderWriteRole(actor.roleId);

  const normalizedParts = input.parts ? resolveInitialPartPositions(input.parts) : [];

  try {
    const created = await withTenantTransaction(async (tx) => {
      const companyTimeZone = await getCompanyTimeZoneInTx(tx, actor.companyId);
      const effectiveOrderDateStr =
        input.orderDate ?? getDateKeyInTimeZone(companyTimeZone);

      if (input.dueDate && input.dueDate < effectiveOrderDateStr) {
        throw new BadRequestError('dueDate cannot precede orderDate.');
      }

      const invalidInitialParts = normalizedParts.filter(
        (part) => part.dueDate < effectiveOrderDateStr,
      );
      if (invalidInitialParts.length > 0) {
        const details = invalidInitialParts
          .map((part) => `#${part.positionNumber} ${part.partNumber} (due ${part.dueDate})`)
          .join(', ');
        throw new BadRequestError(
          `Part dueDate cannot precede orderDate (${effectiveOrderDateStr}) for: ${details}`,
          {
            conflictingParts: invalidInitialParts.map((p) => ({
              positionNumber: p.positionNumber,
              partNumber: p.partNumber,
              dueDate: p.dueDate,
            })),
          },
        );
      }

      const customer = await findCustomerForWorkOrderInTx(tx, actor.companyId, input.customerId);
      if (!customer) {
        throw new NotFoundError('Customer not found.');
      }
      if (customer.status !== 'ACTIVE') {
        throw new ConflictError('Cannot create a work order for an inactive or archived customer.');
      }

      const workOrderNumber = await allocateNextWorkOrderNumberInTx(tx, actor.companyId);

      const workOrder = await createWorkOrderInTx(tx, {
        companyId: actor.companyId,
        workOrderNumber,
        customerId: input.customerId,
        title: input.title ?? null,
        customerPoNumber: input.customerPoNumber ?? null,
        customerPoDate: input.customerPoDate ? toUtcDate(input.customerPoDate) : null,
        orderDate: toUtcDate(effectiveOrderDateStr),
        dueDate: input.dueDate ? toUtcDate(input.dueDate) : null,
        status: WORK_ORDER_STATUS.DRAFT,
        notes: input.notes ?? null,
        createdById: actor.userId,
        updatedById: actor.userId,
      });

      if (normalizedParts.length === 0) {
        return workOrder;
      }

      for (const part of normalizedParts) {
        await createWorkOrderPartInTx(tx, {
          companyId: actor.companyId,
          workOrderId: workOrder.id,
          positionNumber: part.positionNumber,
          partNumber: part.partNumber,
          partName: part.partName ?? null,
          drawingNumber: part.drawingNumber ?? null,
          drawingRevision: part.drawingRevision ?? null,
          material: part.material,
          requiredQuantity: new Prisma.Decimal(part.requiredQuantity),
          unitOfMeasure: part.unitOfMeasure,
          priority: part.priority,
          dueDate: toUtcDate(part.dueDate),
          technicalNotes: part.technicalNotes ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
        });
      }

      const fullWorkOrder = await findWorkOrderByIdInTx(tx, actor.companyId, workOrder.id);
      if (!fullWorkOrder) {
        throw new NotFoundError('Work order not found.');
      }
      return fullWorkOrder;
    });

    logger.info(
      {
        companyId: actor.companyId,
        workOrderId: created.id,
        workOrderNumber: created.workOrderNumber,
        customerId: created.customerId,
        partCount: created.parts.length,
        actorUserId: actor.userId,
      },
      'Work order created',
    );

    return created;
  } catch (error) {
    mapWorkOrderConflictError(error);
  }
}

export async function listWorkOrders(query: ListWorkOrdersQuery): Promise<ListWorkOrdersResult> {
  const actor = getRequiredTenantContext();
  assertWorkOrderReadRole(actor.roleId);

  const includeCustomerData = canViewCustomerOnWorkOrder(actor.roleId);
  if (!includeCustomerData && query.customerId !== undefined) {
    throw new ForbiddenError('Your role does not have permission to filter work orders by customer.');
  }

  const { items, totalItems } = await withTenantTransaction((tx) =>
    listWorkOrdersInTx(tx, actor.companyId, query, { includeCustomerData }),
  );

  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit);

  return {
    items: includeCustomerData ? items : items.map(redactWorkOrderListItem),
    pagination: {
      page: query.page,
      limit: query.limit,
      totalItems,
      totalPages,
    },
  };
}

export async function getWorkOrderSummary(): Promise<WorkOrderSummaryDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderReadRole(actor.roleId);

  return withTenantTransaction((tx) => getWorkOrderSummaryInTx(tx, actor.companyId));
}

export async function getWorkOrderById(workOrderId: string): Promise<WorkOrderDetailDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderReadRole(actor.roleId);

  const includeCustomerData = canViewCustomerOnWorkOrder(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const workOrder = await findWorkOrderByIdInTx(tx, actor.companyId, workOrderId);
    if (!workOrder) {
      throw new NotFoundError('Work order not found.');
    }
    return includeCustomerData ? workOrder : redactWorkOrderDetail(workOrder);
  });
}

export async function updateWorkOrder(
  workOrderId: string,
  input: UpdateWorkOrderInput,
): Promise<WorkOrderDetailDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one work order field must be provided for update.');
  }

  const updated = await withTenantTransaction(async (tx) => {
    const locked = await lockWorkOrderForUpdateInTx(tx, actor.companyId, workOrderId);
    if (!locked) {
      throw new NotFoundError('Work order not found.');
    }

    if (locked.status === WORK_ORDER_STATUS.CANCELLED) {
      throw new ConflictError('Cancelled work orders are read-only and cannot be modified.');
    }

    if (locked.status === WORK_ORDER_STATUS.RELEASED) {
      const restrictedFields: string[] = [];
      if (input.customerId !== undefined) restrictedFields.push('customerId');
      if (input.orderDate !== undefined) restrictedFields.push('orderDate');
      if (input.title !== undefined) restrictedFields.push('title');

      if (restrictedFields.length > 0) {
        throw new ConflictError(
          `Cannot modify ${restrictedFields.join(', ')} on a RELEASED work order; only dueDate, customerPoNumber, customerPoDate, and notes may be updated.`,
        );
      }
    }

    if (input.customerId !== undefined && input.customerId !== locked.customer_id) {
      const customer = await findCustomerForWorkOrderInTx(tx, actor.companyId, input.customerId);
      if (!customer) {
        throw new NotFoundError('Customer not found.');
      }
      if (customer.status !== 'ACTIVE') {
        throw new ConflictError('Cannot assign a work order to an inactive or archived customer.');
      }
    }

    const effectiveOrderDate = input.orderDate ?? locked.order_date.toISOString().slice(0, 10);
    const effectiveDueDate =
      input.dueDate !== undefined
        ? input.dueDate
        : locked.due_date
          ? locked.due_date.toISOString().slice(0, 10)
          : null;
    if (effectiveDueDate !== null && effectiveDueDate < effectiveOrderDate) {
      throw new BadRequestError('dueDate cannot precede orderDate.');
    }

    if (input.orderDate !== undefined) {
      const conflictingParts = await findActivePartsWithDueDateBeforeInTx(
        tx,
        actor.companyId,
        workOrderId,
        toUtcDate(effectiveOrderDate),
      );
      if (conflictingParts.length > 0) {
        const partDescriptions = conflictingParts
          .map((part) => `#${part.positionNumber} (${part.partNumber}, due ${part.dueDate})`)
          .join(', ');
        throw new BadRequestError(
          `Cannot update orderDate to ${effectiveOrderDate}; the following active part due dates precede it and must be corrected first: ${partDescriptions}`,
          {
            fieldErrors: [
              {
                path: 'orderDate',
                message: `Active part due dates precede ${effectiveOrderDate}: ${partDescriptions}`,
              },
            ],
            conflictingParts,
          },
        );
      }
    }

    const saved = await updateWorkOrderByIdInTx(tx, actor.companyId, workOrderId, {
      ...(input.customerId !== undefined ? { customerId: input.customerId } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.customerPoNumber !== undefined
        ? { customerPoNumber: input.customerPoNumber }
        : {}),
      ...(input.customerPoDate !== undefined
        ? { customerPoDate: input.customerPoDate ? toUtcDate(input.customerPoDate) : null }
        : {}),
      ...(input.orderDate !== undefined ? { orderDate: toUtcDate(input.orderDate) } : {}),
      ...(input.dueDate !== undefined
        ? { dueDate: input.dueDate ? toUtcDate(input.dueDate) : null }
        : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      updatedById: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Work order not found.');
    }
    return saved;
  });

  logger.info(
    {
      companyId: actor.companyId,
      workOrderId: updated.id,
      workOrderNumber: updated.workOrderNumber,
      status: updated.status,
      updatedFields: Object.keys(input),
      actorUserId: actor.userId,
    },
    'Work order updated',
  );

  return updated;
}

export async function releaseWorkOrder(
  workOrderId: string,
  input: ReleaseWorkOrderInput,
): Promise<WorkOrderDetailDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderWriteRole(actor.roleId);

  const released = await withTenantTransaction(async (tx) => {
    const locked = await lockWorkOrderForUpdateInTx(tx, actor.companyId, workOrderId);
    if (!locked) {
      throw new NotFoundError('Work order not found.');
    }

    if (locked.status === WORK_ORDER_STATUS.RELEASED) {
      throw new ConflictError('Work order is already RELEASED.');
    }
    if (locked.status === WORK_ORDER_STATUS.CANCELLED) {
      throw new ConflictError('Cannot release a CANCELLED work order.');
    }

    const customer = await findCustomerForWorkOrderInTx(tx, actor.companyId, locked.customer_id);
    if (!customer || customer.status !== 'ACTIVE') {
      throw new ConflictError('Cannot release a work order whose customer is inactive.');
    }

    const activePartCount = await countActivePartsInTx(tx, actor.companyId, workOrderId);
    if (activePartCount === 0) {
      throw new ConflictError('Work order must contain at least one active part before release.');
    }

    const conflictingParts = await findActivePartsWithDueDateBeforeInTx(
      tx,
      actor.companyId,
      workOrderId,
      locked.order_date,
    );
    if (conflictingParts.length > 0) {
      const partDescriptions = conflictingParts
        .map((part) => `#${part.positionNumber} (${part.partNumber}, due ${part.dueDate})`)
        .join(', ');
      throw new BadRequestError(
        `Cannot release work order; active part due dates precede orderDate: ${partDescriptions}`,
        { conflictingParts },
      );
    }

    const now = new Date();
    const saved = await updateWorkOrderByIdInTx(tx, actor.companyId, workOrderId, {
      status: WORK_ORDER_STATUS.RELEASED,
      releasedById: actor.userId,
      releasedAt: now,
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      updatedById: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Work order not found.');
    }
    return saved;
  });

  logger.info(
    {
      companyId: actor.companyId,
      workOrderId: released.id,
      workOrderNumber: released.workOrderNumber,
      releasedById: actor.userId,
      releasedAt: released.releasedAt,
    },
    'Work order released',
  );

  return released;
}

export async function cancelWorkOrder(
  workOrderId: string,
  input: CancelWorkOrderInput,
): Promise<WorkOrderDetailDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderWriteRole(actor.roleId);

  const cancelled = await withTenantTransaction(
    async (tx) => {
      // Canonical lock order: work_orders -> work_order_parts -> production_plans -> revisions -> batches
      const locked = await lockWorkOrderForUpdateInTx(tx, actor.companyId, workOrderId);
      if (!locked) {
        throw new NotFoundError('Work order not found.');
      }

      if (locked.status === WORK_ORDER_STATUS.CANCELLED) {
        throw new ConflictError('Work order is already CANCELLED.');
      }

      const now = new Date();

      const lockedParts = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT p.id
        FROM public.work_order_parts p
        WHERE p.company_id = ${actor.companyId}::uuid
          AND p.work_order_id = ${workOrderId}::uuid
        ORDER BY p.id ASC
        FOR UPDATE OF p
      `;

      if (lockedParts.length > 0) {
        const partIds = lockedParts.map((p) => p.id);
        const downstreamPlans = await tx.$queryRaw<
          Array<{ id: string; plan_number: string; status: string; current_revision_id: string | null }>
        >`
          SELECT pl.id, pl.plan_number, pl.status, pl.current_revision_id
          FROM public.production_plans pl
          WHERE pl.company_id = ${actor.companyId}::uuid
            AND pl.work_order_part_id = ANY(${partIds}::uuid[])
            AND pl.status <> 'CANCELLED'
          ORDER BY pl.id ASC
          FOR UPDATE OF pl
        `;

        if (downstreamPlans.length > 0) {
          const planIds = downstreamPlans.map((p) => p.id);

          const draftRevs = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT r.id
            FROM public.production_plan_revisions r
            WHERE r.company_id = ${actor.companyId}::uuid
              AND r.production_plan_id = ANY(${planIds}::uuid[])
              AND r.status = 'DRAFT'
            ORDER BY r.id ASC
            FOR UPDATE OF r
          `;

          const lockedBatches = await tx.$queryRaw<
            Array<{ id: string; batch_number: string; status: string }>
          >`
            SELECT b.id, b.batch_number, b.status
            FROM public.production_batches b
            WHERE b.company_id = ${actor.companyId}::uuid
              AND b.production_plan_id = ANY(${planIds}::uuid[])
            ORDER BY b.id ASC
            FOR UPDATE OF b
          `;

          const blocker = lockedBatches.find((b) =>
            b.status === 'RELEASED_TO_FLOOR' ||
            b.status === 'IN_PROGRESS' ||
            b.status === 'COMPLETED',
          );
          if (blocker) {
            throw new ConflictError(
              `Cannot cancel work order while downstream batch ${blocker.batch_number} is ${blocker.status}.`,
            );
          }

          const plannedBatchIds = lockedBatches
            .filter((b) => b.status === 'PLANNED')
            .map((b) => b.id);

          if (plannedBatchIds.length > 0) {
            await tx.productionBatch.updateMany({
              where: {
                companyId: actor.companyId,
                id: { in: plannedBatchIds },
                status: 'PLANNED',
              },
              data: {
                status: 'CANCELLED',
                updatedById: actor.userId,
              },
            });
          }

          // Preserve historical RELEASED and SUPERSEDED revisions & their operations;
          // only DRAFT revisions (and their operations) transition to CANCELLED.
          if (draftRevs.length > 0) {
            const draftRevIds = draftRevs.map((r) => r.id);
            await tx.productionOperation.updateMany({
              where: {
                companyId: actor.companyId,
                planRevisionId: { in: draftRevIds },
                archivedAt: null,
              },
              data: {
                status: 'CANCELLED',
                updatedById: actor.userId,
              },
            });

            await tx.productionPlanRevision.updateMany({
              where: {
                companyId: actor.companyId,
                id: { in: draftRevIds },
              },
              data: {
                status: 'CANCELLED',
                cancelledById: actor.userId,
                cancelledAt: now,
                cancellationReason: `Parent work order cancelled: ${input.cancellationReason}`,
                updatedById: actor.userId,
              },
            });
          }

          await tx.productionPlan.updateMany({
            where: {
              companyId: actor.companyId,
              id: { in: planIds },
            },
            data: {
              status: 'CANCELLED',
              activeReleasedRevisionId: null,
              updatedById: actor.userId,
            },
          });

          for (const plan of downstreamPlans) {
            await tx.productionPlanAuditEvent.create({
              data: {
                companyId: actor.companyId,
                productionPlanId: plan.id,
                planRevisionId: plan.current_revision_id,
                eventType: 'PLAN_CANCELLED',
                previousStatus: plan.status,
                newStatus: 'CANCELLED',
                actorUserId: actor.userId,
                remarks: `Cancelled via parent work order ${locked.work_order_number}: ${input.cancellationReason}`,
                metadata: {
                  workOrderId,
                  workOrderNumber: locked.work_order_number,
                  cancellationReason: input.cancellationReason,
                  cancelledById: actor.userId,
                  cancelledAt: now.toISOString(),
                },
              },
            });
          }
        }
      }

      const saved = await updateWorkOrderByIdInTx(tx, actor.companyId, workOrderId, {
        status: WORK_ORDER_STATUS.CANCELLED,
        cancelledById: actor.userId,
        cancelledAt: now,
        cancellationReason: input.cancellationReason,
        updatedById: actor.userId,
      });
      if (!saved) {
        throw new NotFoundError('Work order not found.');
      }
      return saved;
    },
    { retryOnTransientConflict: true },
  );

  logger.info(
    {
      companyId: actor.companyId,
      workOrderId: cancelled.id,
      workOrderNumber: cancelled.workOrderNumber,
      cancelledById: actor.userId,
      cancelledAt: cancelled.cancelledAt,
      cancellationReason: cancelled.cancellationReason,
    },
    'Work order cancelled',
  );

  return cancelled;
}

export async function listWorkOrderParts(
  workOrderId: string,
  query: ListWorkOrderPartsQuery,
): Promise<ListWorkOrderPartsResult> {
  const actor = getRequiredTenantContext();
  assertWorkOrderReadRole(actor.roleId);

  const { items, totalItems } = await withTenantTransaction(async (tx) => {
    const workOrder = await findWorkOrderByIdInTx(tx, actor.companyId, workOrderId);
    if (!workOrder) {
      throw new NotFoundError('Work order not found.');
    }
    return listWorkOrderPartsInTx(tx, actor.companyId, workOrderId, query);
  });

  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit);

  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      totalItems,
      totalPages,
    },
  };
}

export async function getWorkOrderPartById(
  workOrderId: string,
  partId: string,
): Promise<WorkOrderPartDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const workOrder = await findWorkOrderByIdInTx(tx, actor.companyId, workOrderId);
    if (!workOrder) {
      throw new NotFoundError('Work order not found.');
    }
    const part = await findActivePartByIdInTx(tx, actor.companyId, workOrderId, partId);
    if (!part) {
      throw new NotFoundError('Work order part not found.');
    }
    return part;
  });
}

export async function addWorkOrderPart(
  workOrderId: string,
  input: CreateWorkOrderPartInput,
): Promise<WorkOrderPartDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderWriteRole(actor.roleId);

  try {
    const created = await withTenantTransaction(async (tx) => {
      // Row-lock parent Work Order so concurrent part additions serialize position numbers
      // and concurrent release operations cannot race with adding a part.
      const locked = await lockWorkOrderForUpdateInTx(tx, actor.companyId, workOrderId);
      if (!locked) {
        throw new NotFoundError('Work order not found.');
      }

      if (locked.status !== WORK_ORDER_STATUS.DRAFT) {
        throw new ConflictError(
          `Cannot add parts when work order status is ${locked.status}.`,
        );
      }

      const orderDateStr = locked.order_date.toISOString().slice(0, 10);
      if (input.dueDate < orderDateStr) {
        throw new BadRequestError(
          `Part dueDate (${input.dueDate}) cannot precede work order orderDate (${orderDateStr}).`,
          { fieldErrors: [{ path: 'dueDate', message: `dueDate cannot precede orderDate (${orderDateStr})` }] },
        );
      }

      const positionNumber =
        input.positionNumber ?? (await findNextPartPositionInTx(tx, actor.companyId, workOrderId));

      return createWorkOrderPartInTx(tx, {
        companyId: actor.companyId,
        workOrderId,
        positionNumber,
        partNumber: input.partNumber,
        partName: input.partName ?? null,
        drawingNumber: input.drawingNumber ?? null,
        drawingRevision: input.drawingRevision ?? null,
        material: input.material,
        requiredQuantity: new Prisma.Decimal(input.requiredQuantity),
        unitOfMeasure: input.unitOfMeasure,
        priority: input.priority,
        dueDate: toUtcDate(input.dueDate),
        technicalNotes: input.technicalNotes ?? null,
        createdById: actor.userId,
        updatedById: actor.userId,
      });
    });

    logger.info(
      {
        companyId: actor.companyId,
        workOrderId,
        partId: created.id,
        positionNumber: created.positionNumber,
        partNumber: created.partNumber,
        actorUserId: actor.userId,
      },
      'Work order part added',
    );

    return created;
  } catch (error) {
    mapWorkOrderConflictError(error);
  }
}

export async function updateWorkOrderPart(
  workOrderId: string,
  partId: string,
  input: UpdateWorkOrderPartInput,
): Promise<WorkOrderPartDto> {
  const actor = getRequiredTenantContext();
  assertWorkOrderWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one part field must be provided for update.');
  }

  try {
    const updated = await withTenantTransaction(async (tx) => {
      const locked = await lockWorkOrderForUpdateInTx(tx, actor.companyId, workOrderId);
      if (!locked) {
        throw new NotFoundError('Work order not found.');
      }

      if (locked.status !== WORK_ORDER_STATUS.DRAFT) {
        throw new ConflictError(
          `Cannot modify parts when work order status is ${locked.status}.`,
        );
      }

      const existing = await findActivePartByIdInTx(tx, actor.companyId, workOrderId, partId);
      if (!existing) {
        throw new NotFoundError('Work order part not found.');
      }

      const orderDateStr = locked.order_date.toISOString().slice(0, 10);
      if (input.dueDate !== undefined && input.dueDate < orderDateStr) {
        throw new BadRequestError(
          `Part dueDate (${input.dueDate}) cannot precede work order orderDate (${orderDateStr}).`,
          { fieldErrors: [{ path: 'dueDate', message: `dueDate cannot precede orderDate (${orderDateStr})` }] },
        );
      }

      const effectiveUom: WorkOrderUnitOfMeasure = input.unitOfMeasure ?? existing.unitOfMeasure;
      const effectiveQty = input.requiredQuantity ?? existing.requiredQuantity;

      if (!isValidQuantityForUom(effectiveQty, effectiveUom)) {
        throw new ValidationError(
          `Unit ${effectiveUom} requires an integer requiredQuantity`,
          { fieldErrors: [{ path: 'requiredQuantity', message: `Unit ${effectiveUom} requires an integer requiredQuantity` }] },
        );
      }

      const saved = await updateActivePartByIdInTx(tx, actor.companyId, workOrderId, partId, {
        ...(input.positionNumber !== undefined ? { positionNumber: input.positionNumber } : {}),
        ...(input.partNumber !== undefined ? { partNumber: input.partNumber } : {}),
        ...(input.partName !== undefined ? { partName: input.partName } : {}),
        ...(input.drawingNumber !== undefined ? { drawingNumber: input.drawingNumber } : {}),
        ...(input.drawingRevision !== undefined ? { drawingRevision: input.drawingRevision } : {}),
        ...(input.material !== undefined ? { material: input.material } : {}),
        ...(input.requiredQuantity !== undefined
          ? { requiredQuantity: new Prisma.Decimal(input.requiredQuantity) }
          : {}),
        ...(input.unitOfMeasure !== undefined ? { unitOfMeasure: input.unitOfMeasure } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.dueDate !== undefined ? { dueDate: toUtcDate(input.dueDate) } : {}),
        ...(input.technicalNotes !== undefined ? { technicalNotes: input.technicalNotes } : {}),
        updatedById: actor.userId,
      });

      if (!saved) {
        throw new NotFoundError('Work order part not found.');
      }
      return saved;
    });

    logger.info(
      {
        companyId: actor.companyId,
        workOrderId,
        partId: updated.id,
        updatedFields: Object.keys(input),
        actorUserId: actor.userId,
      },
      'Work order part updated',
    );

    return updated;
  } catch (error) {
    mapWorkOrderConflictError(error);
  }
}

export async function removeWorkOrderPart(workOrderId: string, partId: string): Promise<void> {
  const actor = getRequiredTenantContext();
  assertWorkOrderWriteRole(actor.roleId);

  await withTenantTransaction(async (tx) => {
    const locked = await lockWorkOrderForUpdateInTx(tx, actor.companyId, workOrderId);
    if (!locked) {
      throw new NotFoundError('Work order not found.');
    }

    if (locked.status !== WORK_ORDER_STATUS.DRAFT) {
      throw new ConflictError(
        `Cannot remove parts when work order status is ${locked.status}.`,
      );
    }

    const removed = await softArchivePartByIdInTx(
      tx,
      actor.companyId,
      workOrderId,
      partId,
      actor.userId,
    );
    if (!removed) {
      throw new NotFoundError('Work order part not found.');
    }
  });

  logger.info(
    {
      companyId: actor.companyId,
      workOrderId,
      partId,
      actorUserId: actor.userId,
    },
    'Work order part soft-archived',
  );
}
