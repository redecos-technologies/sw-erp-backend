import { logger } from '../../config/logger.js';
import { Prisma } from '../../generated/prisma/client.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/index.js';
import {
  allocateNextMachineCodeInTx,
  createMachineInTx,
  createMaintenanceInTx,
  findMachineByIdInTx,
  findMaintenanceByIdInTx,
  listMachinesInTx,
  listMachineStatusHistoryInTx,
  listMaintenanceInTx,
  parseDateOnlyInput,
  recordMachineStatusHistoryInTx,
  updateMachineByIdInTx,
  updateMaintenanceByIdInTx,
} from './machines.repository.js';
import {
  machineSpecificationsSchema,
  type CreateMachineInput,
  type CreateMaintenanceInput,
  type ListMachinesQuery,
  type ListMaintenanceQuery,
  type ListStatusHistoryQuery,
  type MachineSpecificationsInput,
  type RestoreMachineInput,
  type UpdateMachineInput,
  type UpdateMachineStatusInput,
  type UpdateMaintenanceInput,
} from './machines.schemas.js';
import {
  MACHINE_STATUS,
  MAINTENANCE_STATUS,
  type ListMachineMaintenanceResult,
  type ListMachinesResult,
  type ListMachineStatusHistoryResult,
  type MachineDetailDto,
  type MachineMaintenanceDto,
  type MachineSpecificationsDto,
  type MachineStatus,
  type MaintenanceStatus,
} from './machines.types.js';

const READ_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
];

const WRITE_ALLOWED_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];

const ALLOWED_MACHINE_STATUS_TRANSITIONS: Record<MachineStatus, readonly MachineStatus[]> = {
  [MACHINE_STATUS.ACTIVE]: [
    MACHINE_STATUS.INACTIVE,
    MACHINE_STATUS.UNDER_MAINTENANCE,
    MACHINE_STATUS.BREAKDOWN,
    MACHINE_STATUS.DECOMMISSIONED,
  ],
  [MACHINE_STATUS.INACTIVE]: [
    MACHINE_STATUS.ACTIVE,
    MACHINE_STATUS.UNDER_MAINTENANCE,
    MACHINE_STATUS.DECOMMISSIONED,
  ],
  [MACHINE_STATUS.UNDER_MAINTENANCE]: [
    MACHINE_STATUS.ACTIVE,
    MACHINE_STATUS.INACTIVE,
    MACHINE_STATUS.BREAKDOWN,
    MACHINE_STATUS.DECOMMISSIONED,
  ],
  [MACHINE_STATUS.BREAKDOWN]: [
    MACHINE_STATUS.ACTIVE,
    MACHINE_STATUS.UNDER_MAINTENANCE,
    MACHINE_STATUS.INACTIVE,
    MACHINE_STATUS.DECOMMISSIONED,
  ],
  [MACHINE_STATUS.DECOMMISSIONED]: [],
};

const ALLOWED_MAINTENANCE_STATUS_TRANSITIONS: Record<
  MaintenanceStatus,
  readonly MaintenanceStatus[]
> = {
  [MAINTENANCE_STATUS.OPEN]: [
    MAINTENANCE_STATUS.IN_PROGRESS,
    MAINTENANCE_STATUS.COMPLETED,
    MAINTENANCE_STATUS.CANCELLED,
  ],
  [MAINTENANCE_STATUS.IN_PROGRESS]: [
    MAINTENANCE_STATUS.COMPLETED,
    MAINTENANCE_STATUS.CANCELLED,
  ],
  [MAINTENANCE_STATUS.COMPLETED]: [],
  [MAINTENANCE_STATUS.CANCELLED]: [],
};

function assertMachineReadRole(roleId: UserRoleId): void {
  if (!READ_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('You do not have permission to view machines.');
  }
}

function assertMachineWriteRole(roleId: UserRoleId): void {
  if (!WRITE_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Owner or Admin can manage machines and maintenance records.');
  }
}

function mapMachineConflictError(error: unknown): never {
  if (
    isUniqueConstraintError(error, 'serial_number') ||
    isUniqueConstraintError(error, 'idx_machines_company_serial_unique')
  ) {
    throw new ConflictError('A machine with this serial number already exists in your company.');
  }
  if (
    isUniqueConstraintError(error, 'machine_code') ||
    isUniqueConstraintError(error, 'uq_machines_company_code')
  ) {
    throw new ConflictError('Machine code conflict occurred; please retry.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Machine violates a unique constraint.');
  }
  throw error;
}

function normalizeSpecs(
  input: MachineSpecificationsInput,
  existing?: MachineSpecificationsDto | null,
): Record<string, unknown> {
  const merged: Record<string, unknown> = existing ? { ...existing } : {};

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (value === null) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }

  merged['schemaVersion'] = input.schemaVersion ?? existing?.schemaVersion ?? 1;
  return machineSpecificationsSchema.parse(merged);
}

function assertDateOrdering(
  installationDate: string | null,
  commissioningDate: string | null,
  warrantyStartDate: string | null,
  warrantyEndDate: string | null,
): void {
  if (installationDate && commissioningDate && commissioningDate < installationDate) {
    throw new BadRequestError('Commissioning date cannot precede installation date.');
  }
  if (warrantyStartDate && warrantyEndDate && warrantyEndDate < warrantyStartDate) {
    throw new BadRequestError('Warranty end date cannot precede warranty start date.');
  }
}

export async function createMachine(input: CreateMachineInput): Promise<MachineDetailDto> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  try {
    const created = await withTenantTransaction(async (tx) => {
      const machineCode = await allocateNextMachineCodeInTx(tx, actor.companyId);

      const specsValue =
        input.specifications === undefined || input.specifications === null
          ? Prisma.DbNull
          : (normalizeSpecs(input.specifications) as Prisma.InputJsonValue);

      const createdMachine = await createMachineInTx(tx, {
        companyId: actor.companyId,
        machineCode,
        machineName: input.machineName,
        machineType: input.machineType,
        machineCategory: input.machineCategory ?? null,
        manufacturer: input.manufacturer ?? null,
        model: input.model ?? null,
        serialNumber: input.serialNumber ?? null,
        description: input.description ?? null,
        specifications: specsValue,
        locationName: input.locationName ?? null,
        purchaseDate: parseDateOnlyInput(input.purchaseDate) ?? null,
        installationDate: parseDateOnlyInput(input.installationDate) ?? null,
        commissioningDate: parseDateOnlyInput(input.commissioningDate) ?? null,
        warrantyStartDate: parseDateOnlyInput(input.warrantyStartDate) ?? null,
        warrantyEndDate: parseDateOnlyInput(input.warrantyEndDate) ?? null,
        purchaseReference: input.purchaseReference ?? null,
        purchaseCost:
          input.purchaseCost !== undefined && input.purchaseCost !== null
            ? new Prisma.Decimal(input.purchaseCost)
            : null,
        currencyCode: input.currencyCode ?? null,
        status: MACHINE_STATUS.ACTIVE,
        notes: input.notes ?? null,
        createdById: actor.userId,
        updatedById: actor.userId,
      });

      await recordMachineStatusHistoryInTx(tx, {
        companyId: actor.companyId,
        machineId: createdMachine.id,
        previousStatus: null,
        newStatus: MACHINE_STATUS.ACTIVE,
        reason: 'Initial machine registration',
        changedById: actor.userId,
      });

      return createdMachine;
    });

    logger.info(
      {
        companyId: actor.companyId,
        machineId: created.id,
        machineCode: created.machineCode,
        actorUserId: actor.userId,
      },
      'Machine created',
    );

    return created;
  } catch (error) {
    mapMachineConflictError(error);
  }
}

export async function listMachines(query: ListMachinesQuery): Promise<ListMachinesResult> {
  const actor = getRequiredTenantContext();
  assertMachineReadRole(actor.roleId);

  const { items, totalItems } = await withTenantTransaction((tx) =>
    listMachinesInTx(tx, actor.companyId, query),
  );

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

export async function getMachineById(machineId: string): Promise<MachineDetailDto> {
  const actor = getRequiredTenantContext();
  assertMachineReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const machine = await findMachineByIdInTx(tx, actor.companyId, machineId, true);
    if (!machine) {
      throw new NotFoundError('Machine not found.');
    }
    return machine;
  });
}

export async function updateMachine(
  machineId: string,
  input: UpdateMachineInput,
): Promise<MachineDetailDto> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one machine field must be provided for update.');
  }

  try {
    const updated = await withTenantTransaction(async (tx) => {
      const existing = await findMachineByIdInTx(tx, actor.companyId, machineId);
      if (!existing) {
        throw new NotFoundError('Machine not found.');
      }

      const resultingInstall =
        input.installationDate !== undefined ? input.installationDate : existing.installationDate;
      const resultingCommissioning =
        input.commissioningDate !== undefined
          ? input.commissioningDate
          : existing.commissioningDate;
      const resultingWarrantyStart =
        input.warrantyStartDate !== undefined
          ? input.warrantyStartDate
          : existing.warrantyStartDate;
      const resultingWarrantyEnd =
        input.warrantyEndDate !== undefined ? input.warrantyEndDate : existing.warrantyEndDate;

      assertDateOrdering(
        resultingInstall,
        resultingCommissioning,
        resultingWarrantyStart,
        resultingWarrantyEnd,
      );

      let specificationsUpdate: Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue | undefined;
      if (input.specifications === null) {
        specificationsUpdate = Prisma.DbNull;
      } else if (input.specifications !== undefined) {
        specificationsUpdate = normalizeSpecs(
          input.specifications,
          existing.specifications,
        ) as Prisma.InputJsonValue;
      }

      const data: Prisma.MachineUncheckedUpdateManyInput = {
        ...(input.machineName !== undefined ? { machineName: input.machineName } : {}),
        ...(input.machineType !== undefined ? { machineType: input.machineType } : {}),
        ...(input.machineCategory !== undefined
          ? { machineCategory: input.machineCategory }
          : {}),
        ...(input.manufacturer !== undefined ? { manufacturer: input.manufacturer } : {}),
        ...(input.model !== undefined ? { model: input.model } : {}),
        ...(input.serialNumber !== undefined ? { serialNumber: input.serialNumber } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(specificationsUpdate !== undefined ? { specifications: specificationsUpdate } : {}),
        ...(input.locationName !== undefined ? { locationName: input.locationName } : {}),
        ...(input.purchaseDate !== undefined
          ? { purchaseDate: parseDateOnlyInput(input.purchaseDate) ?? null }
          : {}),
        ...(input.installationDate !== undefined
          ? { installationDate: parseDateOnlyInput(input.installationDate) ?? null }
          : {}),
        ...(input.commissioningDate !== undefined
          ? { commissioningDate: parseDateOnlyInput(input.commissioningDate) ?? null }
          : {}),
        ...(input.warrantyStartDate !== undefined
          ? { warrantyStartDate: parseDateOnlyInput(input.warrantyStartDate) ?? null }
          : {}),
        ...(input.warrantyEndDate !== undefined
          ? { warrantyEndDate: parseDateOnlyInput(input.warrantyEndDate) ?? null }
          : {}),
        ...(input.purchaseReference !== undefined
          ? { purchaseReference: input.purchaseReference }
          : {}),
        ...(input.purchaseCost !== undefined
          ? {
              purchaseCost:
                input.purchaseCost !== null ? new Prisma.Decimal(input.purchaseCost) : null,
            }
          : {}),
        ...(input.currencyCode !== undefined ? { currencyCode: input.currencyCode } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        updatedById: actor.userId,
      };

      const saved = await updateMachineByIdInTx(tx, actor.companyId, machineId, data);
      if (!saved) {
        throw new NotFoundError('Machine not found.');
      }
      return saved;
    });

    logger.info(
      {
        companyId: actor.companyId,
        machineId: updated.id,
        actorUserId: actor.userId,
      },
      'Machine updated',
    );

    return updated;
  } catch (error) {
    mapMachineConflictError(error);
  }
}

export async function archiveMachine(machineId: string): Promise<{ alreadyArchived: boolean }> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  const result = await withTenantTransaction(async (tx) => {
    const existing = await findMachineByIdInTx(tx, actor.companyId, machineId);
    if (!existing) {
      return { found: false as const, alreadyArchived: false };
    }

    if (existing.archivedAt !== null) {
      return { found: true as const, alreadyArchived: true };
    }

    const nextStatus =
      existing.status === MACHINE_STATUS.DECOMMISSIONED
        ? MACHINE_STATUS.DECOMMISSIONED
        : MACHINE_STATUS.INACTIVE;

    await updateMachineByIdInTx(tx, actor.companyId, machineId, {
      status: nextStatus,
      archivedAt: new Date(),
      updatedById: actor.userId,
    });

    if (nextStatus !== existing.status) {
      await recordMachineStatusHistoryInTx(tx, {
        companyId: actor.companyId,
        machineId,
        previousStatus: existing.status,
        newStatus: nextStatus,
        reason: 'Machine archived',
        changedById: actor.userId,
      });
    }

    return { found: true as const, alreadyArchived: false };
  });

  if (!result.found) {
    throw new NotFoundError('Machine not found.');
  }

  logger.info(
    {
      companyId: actor.companyId,
      machineId,
      alreadyArchived: result.alreadyArchived,
      actorUserId: actor.userId,
    },
    'Machine archived',
  );

  return { alreadyArchived: result.alreadyArchived };
}

export async function restoreMachine(
  machineId: string,
  input?: RestoreMachineInput,
): Promise<MachineDetailDto> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  const restored = await withTenantTransaction(async (tx) => {
    const existing = await findMachineByIdInTx(tx, actor.companyId, machineId);
    if (!existing) {
      throw new NotFoundError('Machine not found.');
    }

    if (existing.status === MACHINE_STATUS.DECOMMISSIONED) {
      throw new ConflictError('Decommissioned machines cannot be restored.');
    }

    if (existing.archivedAt === null && existing.status !== MACHINE_STATUS.INACTIVE) {
      throw new ConflictError('Only archived or inactive machines can be restored.');
    }

    const saved = await updateMachineByIdInTx(tx, actor.companyId, machineId, {
      status: MACHINE_STATUS.ACTIVE,
      archivedAt: null,
      updatedById: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Machine not found.');
    }

    await recordMachineStatusHistoryInTx(tx, {
      companyId: actor.companyId,
      machineId,
      previousStatus: existing.status,
      newStatus: MACHINE_STATUS.ACTIVE,
      reason: input?.reason ?? 'Machine restored',
      notes: input?.notes ?? null,
      changedById: actor.userId,
    });

    return saved;
  });

  logger.info(
    {
      companyId: actor.companyId,
      machineId,
      actorUserId: actor.userId,
    },
    'Machine restored',
  );

  return restored;
}

export async function updateMachineStatus(
  machineId: string,
  input: UpdateMachineStatusInput,
): Promise<MachineDetailDto> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  const updated = await withTenantTransaction(async (tx) => {
    const existing = await findMachineByIdInTx(tx, actor.companyId, machineId);
    if (!existing) {
      throw new NotFoundError('Machine not found.');
    }

    if (existing.status === input.status) {
      throw new BadRequestError(`Machine is already in status ${input.status}.`);
    }

    const allowedTargets = ALLOWED_MACHINE_STATUS_TRANSITIONS[existing.status];
    if (!allowedTargets.includes(input.status)) {
      throw new ConflictError(
        `Cannot transition machine status from ${existing.status} to ${input.status}.`,
      );
    }

    const now = new Date();
    const archivedAt =
      input.status === MACHINE_STATUS.INACTIVE
        ? (existing.archivedAt ?? now)
        : input.status === MACHINE_STATUS.DECOMMISSIONED
          ? (existing.archivedAt ?? null)
          : null;

    const saved = await updateMachineByIdInTx(tx, actor.companyId, machineId, {
      status: input.status,
      archivedAt,
      updatedById: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Machine not found.');
    }

    await recordMachineStatusHistoryInTx(tx, {
      companyId: actor.companyId,
      machineId,
      previousStatus: existing.status,
      newStatus: input.status,
      reason: input.reason ?? null,
      notes: input.notes ?? null,
      changedById: actor.userId,
      changedAt: now,
    });

    return saved;
  });

  logger.info(
    {
      companyId: actor.companyId,
      machineId,
      newStatus: input.status,
      actorUserId: actor.userId,
    },
    'Machine status updated',
  );

  return updated;
}

export async function listMachineStatusHistory(
  machineId: string,
  query: ListStatusHistoryQuery,
): Promise<ListMachineStatusHistoryResult> {
  const actor = getRequiredTenantContext();
  assertMachineReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const existing = await findMachineByIdInTx(tx, actor.companyId, machineId);
    if (!existing) {
      throw new NotFoundError('Machine not found.');
    }

    const { items, totalItems } = await listMachineStatusHistoryInTx(
      tx,
      actor.companyId,
      machineId,
      query,
    );

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit),
      },
    };
  });
}

export async function createMaintenanceRecord(
  machineId: string,
  input: CreateMaintenanceInput,
): Promise<MachineMaintenanceDto> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  const created = await withTenantTransaction(async (tx) => {
    const machine = await findMachineByIdInTx(tx, actor.companyId, machineId);
    if (!machine) {
      throw new NotFoundError('Machine not found.');
    }

    if (machine.status === MACHINE_STATUS.DECOMMISSIONED) {
      throw new ConflictError('Cannot log maintenance on a decommissioned machine.');
    }

    const startedAt = input.startedAt ? new Date(input.startedAt) : null;
    let completedAt = input.completedAt ? new Date(input.completedAt) : null;

    if (input.status === MAINTENANCE_STATUS.COMPLETED && !completedAt) {
      completedAt = new Date();
    }

    if (startedAt && completedAt && completedAt.getTime() < startedAt.getTime()) {
      throw new BadRequestError('Completion timestamp cannot precede start timestamp.');
    }

    return createMaintenanceInTx(tx, {
      companyId: actor.companyId,
      machineId,
      maintenanceType: input.maintenanceType,
      title: input.title,
      description: input.description ?? null,
      reportedAt: input.reportedAt ? new Date(input.reportedAt) : new Date(),
      startedAt,
      completedAt,
      reportedById: actor.userId,
      updatedById: actor.userId,
      downtimeMinutes: input.downtimeMinutes ?? null,
      cost: input.cost !== undefined && input.cost !== null ? new Prisma.Decimal(input.cost) : null,
      currencyCode: input.currencyCode ?? null,
      nextMaintenanceDate: parseDateOnlyInput(input.nextMaintenanceDate) ?? null,
      status: input.status,
      resolutionNotes: input.resolutionNotes ?? null,
      notes: input.notes ?? null,
    });
  });

  logger.info(
    {
      companyId: actor.companyId,
      machineId,
      maintenanceId: created.id,
      maintenanceType: created.maintenanceType,
      actorUserId: actor.userId,
    },
    'Machine maintenance record created',
  );

  return created;
}

export async function listMaintenanceRecords(
  machineId: string,
  query: ListMaintenanceQuery,
): Promise<ListMachineMaintenanceResult> {
  const actor = getRequiredTenantContext();
  assertMachineReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const machine = await findMachineByIdInTx(tx, actor.companyId, machineId);
    if (!machine) {
      throw new NotFoundError('Machine not found.');
    }

    const { items, totalItems } = await listMaintenanceInTx(
      tx,
      actor.companyId,
      machineId,
      query,
    );

    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit),
      },
    };
  });
}

export async function getMaintenanceRecordById(
  machineId: string,
  maintenanceId: string,
): Promise<MachineMaintenanceDto> {
  const actor = getRequiredTenantContext();
  assertMachineReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const record = await findMaintenanceByIdInTx(tx, actor.companyId, machineId, maintenanceId);
    if (!record) {
      throw new NotFoundError('Maintenance record not found.');
    }
    return record;
  });
}

export async function updateMaintenanceRecord(
  machineId: string,
  maintenanceId: string,
  input: UpdateMaintenanceInput,
): Promise<MachineMaintenanceDto> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one maintenance field must be provided for update.');
  }

  const updated = await withTenantTransaction(async (tx) => {
    const existing = await findMaintenanceByIdInTx(tx, actor.companyId, machineId, maintenanceId);
    if (!existing) {
      throw new NotFoundError('Maintenance record not found.');
    }

    // Completed and cancelled maintenance history entries are immutable to preserve audit trail.
    if (
      existing.status === MAINTENANCE_STATUS.COMPLETED ||
      existing.status === MAINTENANCE_STATUS.CANCELLED
    ) {
      throw new ConflictError(
        `Maintenance record with status ${existing.status} cannot be modified.`,
      );
    }

    if (input.status !== undefined && input.status !== existing.status) {
      const allowed = ALLOWED_MAINTENANCE_STATUS_TRANSITIONS[existing.status];
      if (!allowed.includes(input.status)) {
        throw new ConflictError(
          `Cannot transition maintenance status from ${existing.status} to ${input.status}.`,
        );
      }
    }

    const targetStatus = input.status ?? existing.status;
    const resultingResolutionNotes =
      input.resolutionNotes !== undefined ? input.resolutionNotes : existing.resolutionNotes;
    if (targetStatus === MAINTENANCE_STATUS.COMPLETED && !resultingResolutionNotes) {
      throw new BadRequestError(
        'Resolution notes are required when marking a maintenance record COMPLETED.',
      );
    }

    const resultingStartedAt =
      input.startedAt !== undefined
        ? input.startedAt
          ? new Date(input.startedAt)
          : null
        : existing.startedAt;

    let resultingCompletedAt =
      input.completedAt !== undefined
        ? input.completedAt
          ? new Date(input.completedAt)
          : null
        : existing.completedAt;

    if (targetStatus === MAINTENANCE_STATUS.COMPLETED && !resultingCompletedAt) {
      resultingCompletedAt = new Date();
    }

    if (
      resultingStartedAt &&
      resultingCompletedAt &&
      resultingCompletedAt.getTime() < resultingStartedAt.getTime()
    ) {
      throw new BadRequestError('Completion timestamp cannot precede start timestamp.');
    }

    const data: Prisma.MachineMaintenanceUncheckedUpdateManyInput = {
      ...(input.maintenanceType !== undefined ? { maintenanceType: input.maintenanceType } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.startedAt !== undefined ? { startedAt: resultingStartedAt } : {}),
      ...(input.completedAt !== undefined || targetStatus === MAINTENANCE_STATUS.COMPLETED
        ? { completedAt: resultingCompletedAt }
        : {}),
      ...(input.downtimeMinutes !== undefined ? { downtimeMinutes: input.downtimeMinutes } : {}),
      ...(input.cost !== undefined
        ? { cost: input.cost !== null ? new Prisma.Decimal(input.cost) : null }
        : {}),
      ...(input.currencyCode !== undefined ? { currencyCode: input.currencyCode } : {}),
      ...(input.nextMaintenanceDate !== undefined
        ? { nextMaintenanceDate: parseDateOnlyInput(input.nextMaintenanceDate) ?? null }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.resolutionNotes !== undefined ? { resolutionNotes: input.resolutionNotes } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      updatedById: actor.userId,
    };

    const saved = await updateMaintenanceByIdInTx(
      tx,
      actor.companyId,
      machineId,
      maintenanceId,
      data,
    );
    if (!saved) {
      throw new NotFoundError('Maintenance record not found.');
    }
    return saved;
  });

  logger.info(
    {
      companyId: actor.companyId,
      machineId,
      maintenanceId,
      actorUserId: actor.userId,
    },
    'Machine maintenance record updated',
  );

  return updated;
}
