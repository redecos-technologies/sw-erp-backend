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
  listAllCompanyAttributeDefinitionsInTx,
} from '../machine-attributes/machine-attributes.repository.js';
import { validateAndNormalizeMachineCustomAttributes } from '../machine-attributes/machine-attributes.validator.js';
import {
  createMachineInTx,
  createMaintenanceInTx,
  findMachineByIdInTx,
  findMachineCodeConflictInTx,
  findMaintenanceByIdInTx,
  listMachinesInTx,
  listMachineStatusHistoryInTx,
  listMaintenanceInTx,
  parseDateOnlyInput,
  recordMachineStatusHistoryInTx,
  updateMachineByIdInTx,
  updateMaintenanceByIdInTx,
} from './machines.repository.js';
import type {
  CreateMachineInput,
  CreateMaintenanceInput,
  ListMachinesQuery,
  ListMaintenanceQuery,
  ListStatusHistoryQuery,
  RestoreMachineInput,
  UpdateMachineInput,
  UpdateMachineStatusInput,
  UpdateMaintenanceInput,
} from './machines.schemas.js';
import {
  MACHINE_OPERATIONAL_STATUS,
  MAINTENANCE_STATUS,
  type ListMachineMaintenanceResult,
  type ListMachinesResult,
  type ListMachineStatusHistoryResult,
  type MachineDetailDto,
  type MachineMaintenanceDto,
  type MachineOperationalStatus,
  type MaintenanceStatus,
} from './machines.types.js';

const READ_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
];

const WRITE_ALLOWED_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];

const ALLOWED_MACHINE_STATUS_TRANSITIONS: Record<
  MachineOperationalStatus,
  readonly MachineOperationalStatus[]
> = {
  [MACHINE_OPERATIONAL_STATUS.ACTIVE]: [
    MACHINE_OPERATIONAL_STATUS.MAINTENANCE,
    MACHINE_OPERATIONAL_STATUS.BREAKDOWN,
  ],
  [MACHINE_OPERATIONAL_STATUS.MAINTENANCE]: [
    MACHINE_OPERATIONAL_STATUS.ACTIVE,
    MACHINE_OPERATIONAL_STATUS.BREAKDOWN,
  ],
  [MACHINE_OPERATIONAL_STATUS.BREAKDOWN]: [
    MACHINE_OPERATIONAL_STATUS.ACTIVE,
    MACHINE_OPERATIONAL_STATUS.MAINTENANCE,
  ],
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
    isUniqueConstraintError(error, 'uq_machines_company_code') ||
    isUniqueConstraintError(error, 'idx_machines_company_code_ci_unique')
  ) {
    throw new ConflictError('A machine with this machine code already exists in your company.', [
      {
        path: 'machineCode',
        message: 'A machine with this machine code already exists in your company.',
      },
    ]);
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Machine violates a unique constraint.');
  }
  throw error;
}

function assertDateOrdering(
  purchaseDate: string | null,
  installDate: string | null,
  warrantyStart: string | null,
  warrantyEnd: string | null,
): void {
  if (purchaseDate && installDate && installDate < purchaseDate) {
    throw new BadRequestError('Install date cannot precede purchase date.');
  }
  if (warrantyStart && warrantyEnd && warrantyEnd < warrantyStart) {
    throw new BadRequestError('Warranty end date cannot precede warranty start date.');
  }
}

function isMergedSpecificationComplete(merged: {
  machineSubtype: string | null;
  axesConfiguration: string | null;
  xTravelMm: number | null;
  yTravelMm: number | null;
  zTravelMm: number | null;
  maxWorkpieceWeightKg: number | null;
  maxSpindleRpm: number | null;
  spindlePowerKw: string | null;
  spindleTaper: string | null;
  atcCapacity: number | null;
  coolantTypes: string[];
  hourlyRate: string | null;
}): boolean {
  return (
    merged.machineSubtype !== null &&
    merged.axesConfiguration !== null &&
    merged.xTravelMm !== null &&
    merged.yTravelMm !== null &&
    merged.zTravelMm !== null &&
    merged.maxWorkpieceWeightKg !== null &&
    merged.maxSpindleRpm !== null &&
    merged.spindlePowerKw !== null &&
    merged.spindleTaper !== null &&
    merged.atcCapacity !== null &&
    merged.coolantTypes.length >= 1 &&
    merged.hourlyRate !== null
  );
}

export async function createMachine(input: CreateMachineInput): Promise<MachineDetailDto> {
  const actor = getRequiredTenantContext();
  assertMachineWriteRole(actor.roleId);

  try {
    const created = await withTenantTransaction(async (tx) => {
      const definitions = await listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId);
      const customAttributes = validateAndNormalizeMachineCustomAttributes({
        mode: 'create',
        definitions,
        existingAttributes: {},
        incomingAttributes: input.customAttributes,
      });

      const machineCode = input.machineCode.trim();
      const existingCodeConflict = await findMachineCodeConflictInTx(
        tx,
        actor.companyId,
        machineCode,
      );
      if (existingCodeConflict) {
        throw new ConflictError('A machine with this machine code already exists in your company.', [
          {
            path: 'machineCode',
            message: 'A machine with this machine code already exists in your company.',
          },
        ]);
      }

      const createdMachine = await createMachineInTx(tx, {
        companyId: actor.companyId,
        // Group 1: Identity & Status
        machineCode,
        machineName: input.machineName,
        machineSubtype: input.machineSubtype,
        manufacturer: input.manufacturer ?? null,
        model: input.model ?? null,
        shopFloorBay: input.shopFloorBay ?? null,
        operationalStatus: input.operationalStatus,
        // Group 2: Kinematics & Envelope
        axesConfiguration: input.axesConfiguration,
        xTravelMm: input.xTravelMm,
        yTravelMm: input.yTravelMm,
        zTravelMm: input.zTravelMm,
        tableLengthMm: input.tableLengthMm ?? null,
        tableWidthMm: input.tableWidthMm ?? null,
        maxWorkpieceWeightKg: input.maxWorkpieceWeightKg,
        // Group 3: Spindle, Tooling & Control
        maxSpindleRpm: input.maxSpindleRpm,
        spindlePowerKw: new Prisma.Decimal(input.spindlePowerKw),
        spindleTaper: input.spindleTaper,
        atcCapacity: input.atcCapacity,
        coolantTypes: input.coolantTypes,
        controllerBrand: input.controllerBrand ?? null,
        controllerModel: input.controllerModel ?? null,
        // Group 4: Commercial Costing
        hourlyRate: new Prisma.Decimal(input.hourlyRate),
        // Group 5: Asset & Admin
        serialNumber: input.serialNumber ?? null,
        purchaseDate: parseDateOnlyInput(input.purchaseDate) ?? null,
        installDate: parseDateOnlyInput(input.installDate) ?? null,
        warrantyStart: parseDateOnlyInput(input.warrantyStart) ?? null,
        warrantyEnd: parseDateOnlyInput(input.warrantyEnd) ?? null,
        purchaseCost:
          input.purchaseCost !== undefined && input.purchaseCost !== null
            ? new Prisma.Decimal(input.purchaseCost)
            : null,
        currencyCode: input.currencyCode ?? null,
        notes: input.notes ?? null,
        customAttributes: customAttributes as Prisma.InputJsonValue,
        specIncomplete: false,
        createdById: actor.userId,
        updatedById: actor.userId,
      });

      await recordMachineStatusHistoryInTx(tx, {
        companyId: actor.companyId,
        machineId: createdMachine.id,
        previousStatus: null,
        newStatus: createdMachine.operationalStatus,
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

      const resultingPurchaseDate =
        input.purchaseDate !== undefined ? input.purchaseDate : existing.purchaseDate;
      const resultingInstallDate =
        input.installDate !== undefined ? input.installDate : existing.installDate;
      const resultingWarrantyStart =
        input.warrantyStart !== undefined ? input.warrantyStart : existing.warrantyStart;
      const resultingWarrantyEnd =
        input.warrantyEnd !== undefined ? input.warrantyEnd : existing.warrantyEnd;

      assertDateOrdering(
        resultingPurchaseDate,
        resultingInstallDate,
        resultingWarrantyStart,
        resultingWarrantyEnd,
      );

      const mergedRequired = {
        machineSubtype: input.machineSubtype ?? existing.machineSubtype,
        axesConfiguration: input.axesConfiguration ?? existing.axesConfiguration,
        xTravelMm: input.xTravelMm ?? existing.xTravelMm,
        yTravelMm: input.yTravelMm ?? existing.yTravelMm,
        zTravelMm: input.zTravelMm ?? existing.zTravelMm,
        maxWorkpieceWeightKg: input.maxWorkpieceWeightKg ?? existing.maxWorkpieceWeightKg,
        maxSpindleRpm: input.maxSpindleRpm ?? existing.maxSpindleRpm,
        spindlePowerKw: input.spindlePowerKw ?? existing.spindlePowerKw,
        spindleTaper: input.spindleTaper ?? existing.spindleTaper,
        atcCapacity: input.atcCapacity ?? existing.atcCapacity,
        coolantTypes: input.coolantTypes ?? existing.coolantTypes,
        hourlyRate: input.hourlyRate ?? existing.hourlyRate,
      };

      const specIncomplete = !isMergedSpecificationComplete(mergedRequired);

      let nextCustomAttributes: Record<string, unknown> | undefined;
      if (input.customAttributes !== undefined) {
        const definitions = await listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId);
        nextCustomAttributes = validateAndNormalizeMachineCustomAttributes({
          mode: 'update',
          definitions,
          existingAttributes: existing.customAttributes,
          incomingAttributes: input.customAttributes,
        });
      }

      if (input.machineCode !== undefined) {
        const nextCode = input.machineCode.trim();
        const existingCodeConflict = await findMachineCodeConflictInTx(
          tx,
          actor.companyId,
          nextCode,
          machineId,
        );
        if (existingCodeConflict) {
          throw new ConflictError(
            'A machine with this machine code already exists in your company.',
            [
              {
                path: 'machineCode',
                message: 'A machine with this machine code already exists in your company.',
              },
            ],
          );
        }
      }

      const data: Prisma.MachineUncheckedUpdateManyInput = {
        ...(input.machineCode !== undefined ? { machineCode: input.machineCode.trim() } : {}),
        ...(input.machineName !== undefined ? { machineName: input.machineName } : {}),
        ...(input.machineSubtype !== undefined ? { machineSubtype: input.machineSubtype } : {}),
        ...(input.manufacturer !== undefined ? { manufacturer: input.manufacturer } : {}),
        ...(input.model !== undefined ? { model: input.model } : {}),
        ...(input.shopFloorBay !== undefined ? { shopFloorBay: input.shopFloorBay } : {}),
        ...(input.operationalStatus !== undefined
          ? { operationalStatus: input.operationalStatus }
          : {}),
        ...(input.axesConfiguration !== undefined
          ? { axesConfiguration: input.axesConfiguration }
          : {}),
        ...(input.xTravelMm !== undefined ? { xTravelMm: input.xTravelMm } : {}),
        ...(input.yTravelMm !== undefined ? { yTravelMm: input.yTravelMm } : {}),
        ...(input.zTravelMm !== undefined ? { zTravelMm: input.zTravelMm } : {}),
        ...(input.tableLengthMm !== undefined ? { tableLengthMm: input.tableLengthMm } : {}),
        ...(input.tableWidthMm !== undefined ? { tableWidthMm: input.tableWidthMm } : {}),
        ...(input.maxWorkpieceWeightKg !== undefined
          ? { maxWorkpieceWeightKg: input.maxWorkpieceWeightKg }
          : {}),
        ...(input.maxSpindleRpm !== undefined ? { maxSpindleRpm: input.maxSpindleRpm } : {}),
        ...(input.spindlePowerKw !== undefined
          ? { spindlePowerKw: new Prisma.Decimal(input.spindlePowerKw) }
          : {}),
        ...(input.spindleTaper !== undefined ? { spindleTaper: input.spindleTaper } : {}),
        ...(input.atcCapacity !== undefined ? { atcCapacity: input.atcCapacity } : {}),
        ...(input.coolantTypes !== undefined ? { coolantTypes: input.coolantTypes } : {}),
        ...(input.controllerBrand !== undefined ? { controllerBrand: input.controllerBrand } : {}),
        ...(input.controllerModel !== undefined ? { controllerModel: input.controllerModel } : {}),
        ...(input.hourlyRate !== undefined
          ? { hourlyRate: new Prisma.Decimal(input.hourlyRate) }
          : {}),
        ...(input.serialNumber !== undefined ? { serialNumber: input.serialNumber } : {}),
        ...(input.purchaseDate !== undefined
          ? { purchaseDate: parseDateOnlyInput(input.purchaseDate) ?? null }
          : {}),
        ...(input.installDate !== undefined
          ? { installDate: parseDateOnlyInput(input.installDate) ?? null }
          : {}),
        ...(input.warrantyStart !== undefined
          ? { warrantyStart: parseDateOnlyInput(input.warrantyStart) ?? null }
          : {}),
        ...(input.warrantyEnd !== undefined
          ? { warrantyEnd: parseDateOnlyInput(input.warrantyEnd) ?? null }
          : {}),
        ...(input.purchaseCost !== undefined
          ? {
            purchaseCost:
              input.purchaseCost !== null ? new Prisma.Decimal(input.purchaseCost) : null,
          }
          : {}),
        ...(input.currencyCode !== undefined ? { currencyCode: input.currencyCode } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(nextCustomAttributes !== undefined
          ? { customAttributes: nextCustomAttributes as Prisma.InputJsonValue }
          : {}),
        specIncomplete,
        updatedById: actor.userId,
      };

      const saved = await updateMachineByIdInTx(tx, actor.companyId, machineId, data);
      if (!saved) {
        throw new NotFoundError('Machine not found.');
      }

      if (
        input.operationalStatus !== undefined &&
        input.operationalStatus !== existing.operationalStatus
      ) {
        await recordMachineStatusHistoryInTx(tx, {
          companyId: actor.companyId,
          machineId,
          previousStatus: existing.operationalStatus,
          newStatus: input.operationalStatus,
          reason: 'Updated via machine edit',
          changedById: actor.userId,
        });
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

    await updateMachineByIdInTx(tx, actor.companyId, machineId, {
      archivedAt: new Date(),
      updatedById: actor.userId,
    });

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

    if (existing.archivedAt === null) {
      throw new ConflictError('Only archived machines can be restored.');
    }

    const saved = await updateMachineByIdInTx(tx, actor.companyId, machineId, {
      operationalStatus: MACHINE_OPERATIONAL_STATUS.ACTIVE,
      archivedAt: null,
      updatedById: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Machine not found.');
    }

    if (existing.operationalStatus !== MACHINE_OPERATIONAL_STATUS.ACTIVE) {
      await recordMachineStatusHistoryInTx(tx, {
        companyId: actor.companyId,
        machineId,
        previousStatus: existing.operationalStatus,
        newStatus: MACHINE_OPERATIONAL_STATUS.ACTIVE,
        reason: input?.reason ?? 'Machine restored',
        notes: input?.notes ?? null,
        changedById: actor.userId,
      });
    }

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

    if (existing.operationalStatus === input.operationalStatus) {
      throw new BadRequestError(`Machine is already in status ${input.operationalStatus}.`);
    }

    const allowedTargets = ALLOWED_MACHINE_STATUS_TRANSITIONS[existing.operationalStatus];
    if (!allowedTargets.includes(input.operationalStatus)) {
      throw new ConflictError(
        `Cannot transition machine status from ${existing.operationalStatus} to ${input.operationalStatus}.`,
      );
    }

    const now = new Date();
    const saved = await updateMachineByIdInTx(tx, actor.companyId, machineId, {
      operationalStatus: input.operationalStatus,
      updatedById: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Machine not found.');
    }

    await recordMachineStatusHistoryInTx(tx, {
      companyId: actor.companyId,
      machineId,
      previousStatus: existing.operationalStatus,
      newStatus: input.operationalStatus,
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
      newStatus: input.operationalStatus,
      actorUserId: actor.userId,
    },
    'Machine operational status updated',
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
