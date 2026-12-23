import { logger } from '../../config/logger.js';
import { Prisma } from '../../generated/prisma/client.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { zonedWallTimeToUtc } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/index.js';
import {
  allocateNextToolCodeInTx,
  createToolHistoryInTx,
  createToolInTx,
  findToolByIdInTx,
  findToolHistoryBySourceInTx,
  listToolHistoryInTx,
  listToolsInTx,
  lockToolForUpdateInTx,
  updateToolByIdInTx,
} from './tools.repository.js';
import type {
  AdjustToolLifeInput,
  ConsumeToolLifeInput,
  CreateResharpeningInput,
  CreateToolInput,
  ListToolHistoryQuery,
  ListToolsQuery,
  UpdateToolConditionInput,
  UpdateToolInput,
  UpdateToolStatusInput,
} from './tools.schemas.js';
import {
  TOOL_CONDITION,
  TOOL_STATUS,
  type ListToolHistoryResult,
  type ListToolsResult,
  type ToolCondition,
  type ToolDto,
  type ToolHistoryDto,
  type ToolHistoryEventType,
  type ToolStatus,
} from './tools.types.js';

const READ_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
];

const WRITE_ALLOWED_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];

const ALLOWED_STATUS_TRANSITIONS: Record<ToolStatus, readonly ToolStatus[]> = {
  [TOOL_STATUS.AVAILABLE]: [
    TOOL_STATUS.UNDER_RESHARPENING,
    TOOL_STATUS.DAMAGED,
    TOOL_STATUS.RETIRED,
    TOOL_STATUS.LOST,
  ],
  [TOOL_STATUS.IN_USE]: [
    TOOL_STATUS.AVAILABLE,
    TOOL_STATUS.UNDER_RESHARPENING,
    TOOL_STATUS.DAMAGED,
    TOOL_STATUS.LOST,
  ],
  [TOOL_STATUS.UNDER_RESHARPENING]: [
    TOOL_STATUS.AVAILABLE,
    TOOL_STATUS.DAMAGED,
    TOOL_STATUS.RETIRED,
    TOOL_STATUS.LOST,
  ],
  [TOOL_STATUS.DAMAGED]: [
    TOOL_STATUS.UNDER_RESHARPENING,
    TOOL_STATUS.RETIRED,
    TOOL_STATUS.LOST,
  ],
  [TOOL_STATUS.RETIRED]: [],
  [TOOL_STATUS.LOST]: [],
};

const ALLOWED_CONDITION_TRANSITIONS: Record<ToolCondition, readonly ToolCondition[]> = {
  [TOOL_CONDITION.NEW]: [
    TOOL_CONDITION.USED,
    TOOL_CONDITION.RESHARPENED,
    TOOL_CONDITION.REFURBISHED,
    TOOL_CONDITION.DAMAGED,
  ],
  [TOOL_CONDITION.USED]: [
    TOOL_CONDITION.RESHARPENED,
    TOOL_CONDITION.REFURBISHED,
    TOOL_CONDITION.DAMAGED,
  ],
  [TOOL_CONDITION.RESHARPENED]: [
    TOOL_CONDITION.USED,
    TOOL_CONDITION.REFURBISHED,
    TOOL_CONDITION.DAMAGED,
  ],
  [TOOL_CONDITION.REFURBISHED]: [
    TOOL_CONDITION.USED,
    TOOL_CONDITION.RESHARPENED,
    TOOL_CONDITION.DAMAGED,
  ],
  [TOOL_CONDITION.DAMAGED]: [TOOL_CONDITION.RESHARPENED, TOOL_CONDITION.REFURBISHED],
};

const LIFE_EVENT_TYPES: readonly ToolHistoryEventType[] = [
  'REGISTRATION',
  'CONSUMPTION',
  'ADJUSTMENT',
  'RESET',
  'RESHARPENING',
  'REFURBISHMENT',
];

const RESHARPENING_EVENT_TYPES: readonly ToolHistoryEventType[] = [
  'RESHARPENING',
  'REFURBISHMENT',
];

function assertToolReadRole(roleId: UserRoleId): void {
  if (!READ_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('You do not have permission to view tools.');
  }
}

function assertToolWriteRole(roleId: UserRoleId): void {
  if (!WRITE_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Owner or Admin can create or manage physical tools.');
  }
}

function resolveRemarks(remarks?: string | null, reason?: string | null): string | null {
  return remarks ?? reason ?? null;
}

function toOptionalDecimal(value: string | null | undefined): Prisma.Decimal | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Prisma.Decimal(value);
}

function mapToolConflictError(error: unknown): never {
  if (
    isUniqueConstraintError(error, 'serial_number') ||
    isUniqueConstraintError(error, 'idx_tools_company_serial_unique')
  ) {
    throw new ConflictError('A physical tool with this serial number already exists in your company.');
  }
  if (
    isUniqueConstraintError(error, 'source_id') ||
    isUniqueConstraintError(error, 'idx_tool_history_company_source_idempotent')
  ) {
    throw new ConflictError('Duplicate tool life event: sourceId has already been processed.');
  }
  if (
    isUniqueConstraintError(error, 'tool_code') ||
    isUniqueConstraintError(error, 'uq_tools_company_code')
  ) {
    throw new ConflictError('Tool code conflict occurred; please retry.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Tool operation violates a unique constraint.');
  }
  throw error;
}

export async function createTool(input: CreateToolInput): Promise<ToolDto> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  try {
    const created = await withTenantTransaction(async (tx) => {
      const toolCode = await allocateNextToolCodeInTx(tx, actor.companyId);
      const now = new Date();
      const initialLife = new Prisma.Decimal(input.remainingLifeHours);

      const tool = await createToolInTx(tx, {
        companyId: actor.companyId,
        toolCode,
        toolName: input.toolName,
        serialNumber: input.serialNumber ?? null,
        subType: input.subType,
        d1Mm: toOptionalDecimal(input.d1Mm) ?? null,
        rMm: toOptionalDecimal(input.rMm) ?? null,
        flutes: input.flutes ?? null,
        apMaxMm: toOptionalDecimal(input.apMaxMm) ?? null,
        lReachMm: toOptionalDecimal(input.lReachMm) ?? null,
        d2ShankMm: toOptionalDecimal(input.d2ShankMm) ?? null,
        oalMm: toOptionalDecimal(input.oalMm) ?? null,
        substrate: input.substrate ?? null,
        coating: input.coating ?? null,
        helixDeg: toOptionalDecimal(input.helixDeg) ?? null,
        coolant: input.coolant ?? null,
        isoGroups:
          input.isoGroups !== undefined && input.isoGroups !== null
            ? (input.isoGroups as Prisma.InputJsonValue)
            : Prisma.DbNull,
        remainingLifeHours: initialLife,
        toolCondition: input.toolCondition,
        status: TOOL_STATUS.AVAILABLE,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        notes: input.notes ?? null,
        createdAt: now,
        updatedAt: now,
      });

      await createToolHistoryInTx(tx, {
        companyId: actor.companyId,
        toolId: tool.id,
        eventType: 'REGISTRATION',
        eventDate: now,
        actualUsageHours: new Prisma.Decimal('0.00'),
        remainingLifeBefore: new Prisma.Decimal('0.00'),
        remainingLifeAfter: initialLife,
        performedByEmployeeId: actor.userId,
        conditionAfter: input.toolCondition,
        statusAfter: TOOL_STATUS.AVAILABLE,
        remarks: 'Initial physical tool registration',
        createdAt: now,
      });

      return tool;
    });

    logger.info(
      { companyId: actor.companyId, toolId: created.id, toolCode: created.toolCode },
      'Physical tool created',
    );
    return created;
  } catch (error) {
    mapToolConflictError(error);
  }
}

export async function listTools(query: ListToolsQuery): Promise<ListToolsResult> {
  const actor = getRequiredTenantContext();
  assertToolReadRole(actor.roleId);

  const { items, totalItems } = await withTenantTransaction((tx) =>
    listToolsInTx(tx, actor.companyId, query),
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
}

export async function getToolById(toolId: string): Promise<ToolDto> {
  const actor = getRequiredTenantContext();
  assertToolReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const tool = await findToolByIdInTx(tx, actor.companyId, toolId);
    if (!tool) {
      throw new NotFoundError('Physical tool not found.');
    }
    return tool;
  });
}

export async function updateTool(toolId: string, input: UpdateToolInput): Promise<ToolDto> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one tool field must be provided for update.');
  }

  try {
    const updated = await withTenantTransaction(async (tx) => {
      const existing = await findToolByIdInTx(tx, actor.companyId, toolId);
      if (!existing) {
        throw new NotFoundError('Physical tool not found.');
      }

      const resultingSubType = input.subType ?? existing.subType;
      const resultingFlutes = input.flutes !== undefined ? input.flutes : existing.flutes;
      const resultingApMax = input.apMaxMm !== undefined ? input.apMaxMm : existing.apMaxMm;
      const resultingLReach = input.lReachMm !== undefined ? input.lReachMm : existing.lReachMm;
      const resultingOal = input.oalMm !== undefined ? input.oalMm : existing.oalMm;

      if (
        resultingApMax &&
        resultingOal &&
        Number(resultingApMax) > Number(resultingOal)
      ) {
        throw new BadRequestError('apMaxMm cannot exceed overall length (oalMm).');
      }
      if (
        resultingLReach &&
        resultingOal &&
        Number(resultingLReach) > Number(resultingOal)
      ) {
        throw new BadRequestError('lReachMm cannot exceed overall length (oalMm).');
      }
      if (
        resultingApMax &&
        resultingLReach &&
        Number(resultingApMax) > Number(resultingLReach)
      ) {
        throw new BadRequestError('apMaxMm cannot exceed reach length (lReachMm).');
      }
      if (
        resultingSubType === 'TURNING_INSERT' &&
        resultingFlutes !== null &&
        resultingFlutes !== undefined
      ) {
        throw new BadRequestError('flutes is not applicable for TURNING_INSERT.');
      }

      const isoGroupsUpdate:
        | Prisma.NullableJsonNullValueInput
        | Prisma.InputJsonValue
        | undefined =
        input.isoGroups === null
          ? Prisma.DbNull
          : input.isoGroups !== undefined
            ? (input.isoGroups as Prisma.InputJsonValue)
            : undefined;

      const data: Prisma.ToolUncheckedUpdateManyInput = {
        ...(input.toolName !== undefined ? { toolName: input.toolName } : {}),
        ...(input.serialNumber !== undefined ? { serialNumber: input.serialNumber } : {}),
        ...(input.subType !== undefined ? { subType: input.subType } : {}),
        ...(input.d1Mm !== undefined ? { d1Mm: toOptionalDecimal(input.d1Mm) ?? null } : {}),
        ...(input.rMm !== undefined ? { rMm: toOptionalDecimal(input.rMm) ?? null } : {}),
        ...(input.flutes !== undefined ? { flutes: input.flutes } : {}),
        ...(input.apMaxMm !== undefined
          ? { apMaxMm: toOptionalDecimal(input.apMaxMm) ?? null }
          : {}),
        ...(input.lReachMm !== undefined
          ? { lReachMm: toOptionalDecimal(input.lReachMm) ?? null }
          : {}),
        ...(input.d2ShankMm !== undefined
          ? { d2ShankMm: toOptionalDecimal(input.d2ShankMm) ?? null }
          : {}),
        ...(input.oalMm !== undefined ? { oalMm: toOptionalDecimal(input.oalMm) ?? null } : {}),
        ...(input.substrate !== undefined ? { substrate: input.substrate } : {}),
        ...(input.coating !== undefined ? { coating: input.coating } : {}),
        ...(input.helixDeg !== undefined
          ? { helixDeg: toOptionalDecimal(input.helixDeg) ?? null }
          : {}),
        ...(input.coolant !== undefined ? { coolant: input.coolant } : {}),
        ...(isoGroupsUpdate !== undefined ? { isoGroups: isoGroupsUpdate } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        updatedBy: actor.userId,
      };

      const saved = await updateToolByIdInTx(tx, actor.companyId, toolId, data);
      if (!saved) {
        throw new NotFoundError('Physical tool not found.');
      }
      return saved;
    });

    logger.info({ companyId: actor.companyId, toolId: updated.id }, 'Physical tool updated');
    return updated;
  } catch (error) {
    mapToolConflictError(error);
  }
}

export async function retireTool(toolId: string): Promise<{ alreadyRetired: boolean }> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  const result = await withTenantTransaction(async (tx) => {
    const locked = await lockToolForUpdateInTx(tx, actor.companyId, toolId);
    if (!locked) {
      return { found: false as const, alreadyRetired: false };
    }

    if (locked.status === TOOL_STATUS.IN_USE) {
      throw new ConflictError('Cannot retire a physical tool that is currently IN_USE.');
    }

    if (locked.status === TOOL_STATUS.RETIRED && locked.archived_at !== null) {
      return { found: true as const, alreadyRetired: true };
    }

    const now = new Date();
    await updateToolByIdInTx(tx, actor.companyId, toolId, {
      status: TOOL_STATUS.RETIRED,
      archivedAt: locked.archived_at ?? now,
      updatedBy: actor.userId,
    });

    if (locked.status !== TOOL_STATUS.RETIRED) {
      await createToolHistoryInTx(tx, {
        companyId: actor.companyId,
        toolId,
        eventType: 'RETIREMENT',
        eventDate: now,
        statusBefore: locked.status,
        statusAfter: TOOL_STATUS.RETIRED,
        performedByEmployeeId: actor.userId,
        remarks: 'Physical tool retired/archived',
        createdAt: now,
      });
    }

    return { found: true as const, alreadyRetired: false };
  });

  if (!result.found) {
    throw new NotFoundError('Physical tool not found.');
  }

  logger.info(
    { companyId: actor.companyId, toolId, alreadyRetired: result.alreadyRetired },
    'Physical tool retired',
  );
  return { alreadyRetired: result.alreadyRetired };
}

export async function updateToolCondition(
  toolId: string,
  input: UpdateToolConditionInput,
): Promise<ToolDto> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const locked = await lockToolForUpdateInTx(tx, actor.companyId, toolId);
    if (!locked) {
      throw new NotFoundError('Physical tool not found.');
    }

    if (locked.status === TOOL_STATUS.RETIRED || locked.status === TOOL_STATUS.LOST) {
      throw new ConflictError(`Cannot update condition on a ${locked.status} tool.`);
    }

    const prevCondition = locked.tool_condition as ToolCondition;
    if (prevCondition === input.toolCondition) {
      throw new BadRequestError(`Tool condition is already ${input.toolCondition}.`);
    }

    const allowed = ALLOWED_CONDITION_TRANSITIONS[prevCondition];
    if (!allowed.includes(input.toolCondition)) {
      throw new ConflictError(
        `Cannot transition tool condition from ${prevCondition} to ${input.toolCondition}.`,
      );
    }

    const now = new Date();
    const saved = await updateToolByIdInTx(tx, actor.companyId, toolId, {
      toolCondition: input.toolCondition,
      updatedBy: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Physical tool not found.');
    }

    await createToolHistoryInTx(tx, {
      companyId: actor.companyId,
      toolId,
      eventType: 'CONDITION_CHANGE',
      eventDate: now,
      conditionBefore: prevCondition,
      conditionAfter: input.toolCondition,
      performedByEmployeeId: actor.userId,
      remarks: resolveRemarks(input.remarks, input.reason),
      createdAt: now,
    });

    return saved;
  });
}

export async function updateToolStatus(
  toolId: string,
  input: UpdateToolStatusInput,
): Promise<ToolDto> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const locked = await lockToolForUpdateInTx(tx, actor.companyId, toolId);
    if (!locked) {
      throw new NotFoundError('Physical tool not found.');
    }

    const prevStatus = locked.status as ToolStatus;
    if (prevStatus === input.status) {
      throw new BadRequestError(`Tool status is already ${input.status}.`);
    }

    if (input.status === TOOL_STATUS.IN_USE) {
      throw new ConflictError(
        'IN_USE status cannot be assigned directly; it is reserved for production operation allocation.',
      );
    }

    const allowed = ALLOWED_STATUS_TRANSITIONS[prevStatus];
    if (!allowed.includes(input.status)) {
      throw new ConflictError(`Cannot transition tool status from ${prevStatus} to ${input.status}.`);
    }

    const now = new Date();
    const saved = await updateToolByIdInTx(tx, actor.companyId, toolId, {
      status: input.status,
      archivedAt: input.status === TOOL_STATUS.RETIRED ? (locked.archived_at ?? now) : null,
      updatedBy: actor.userId,
    });
    if (!saved) {
      throw new NotFoundError('Physical tool not found.');
    }

    await createToolHistoryInTx(tx, {
      companyId: actor.companyId,
      toolId,
      eventType: 'STATUS_CHANGE',
      eventDate: now,
      statusBefore: prevStatus,
      statusAfter: input.status,
      performedByEmployeeId: actor.userId,
      remarks: resolveRemarks(input.remarks, input.reason),
      createdAt: now,
    });

    return saved;
  });
}

export async function consumeToolLife(
  toolId: string,
  input: ConsumeToolLifeInput,
): Promise<{ tool: ToolDto; historyEntry: ToolHistoryDto }> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  const rawHours = input.actualUsageHours ?? input.consumedHours;
  if (!rawHours) {
    throw new BadRequestError('actualUsageHours is required.');
  }

  try {
    return await withTenantTransaction(async (tx) => {
      const locked = await lockToolForUpdateInTx(tx, actor.companyId, toolId);
      if (!locked) {
        throw new NotFoundError('Physical tool not found.');
      }

      if (
        locked.status === TOOL_STATUS.RETIRED ||
        locked.status === TOOL_STATUS.LOST ||
        locked.status === TOOL_STATUS.DAMAGED ||
        locked.status === TOOL_STATUS.UNDER_RESHARPENING
      ) {
        throw new ConflictError(`Cannot consume tool life while tool status is ${locked.status}.`);
      }

      if (input.sourceId) {
        const duplicate = await findToolHistoryBySourceInTx(
          tx,
          actor.companyId,
          'CONSUMPTION',
          input.sourceId,
        );
        if (duplicate) {
          throw new ConflictError('Duplicate tool life event: sourceId has already been processed.');
        }
      }

      const lifeBefore = new Prisma.Decimal(locked.remaining_life_hours);
      const usage = new Prisma.Decimal(rawHours);

      if (usage.gt(lifeBefore)) {
        throw new ConflictError(
          `Usage hours (${usage.toFixed(2)}) exceed remaining tool life (${lifeBefore.toFixed(2)}).`,
        );
      }

      const lifeAfter = lifeBefore.minus(usage);
      const now = new Date();

      const updatedTool = await updateToolByIdInTx(tx, actor.companyId, toolId, {
        remainingLifeHours: lifeAfter,
        updatedBy: actor.userId,
      });
      if (!updatedTool) {
        throw new NotFoundError('Physical tool not found.');
      }

      const historyEntry = await createToolHistoryInTx(tx, {
        companyId: actor.companyId,
        toolId,
        eventType: 'CONSUMPTION',
        eventDate: now,
        actualUsageHours: usage,
        remainingLifeBefore: lifeBefore,
        remainingLifeAfter: lifeAfter,
        employeeId: input.employeeId ?? actor.userId,
        performedByEmployeeId: actor.userId,
        reference: input.reference ?? null,
        sourceId: input.sourceId ?? null,
        remarks: resolveRemarks(input.remarks, input.reason),
        createdAt: now,
      });

      return { tool: updatedTool, historyEntry };
    });
  } catch (error) {
    mapToolConflictError(error);
  }
}

export async function adjustToolLife(
  toolId: string,
  input: AdjustToolLifeInput,
): Promise<{ tool: ToolDto; historyEntry: ToolHistoryDto }> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const locked = await lockToolForUpdateInTx(tx, actor.companyId, toolId);
    if (!locked) {
      throw new NotFoundError('Physical tool not found.');
    }

    if (locked.status === TOOL_STATUS.RETIRED || locked.status === TOOL_STATUS.LOST) {
      throw new ConflictError(`Cannot adjust remaining life on a ${locked.status} tool.`);
    }

    const lifeBefore = new Prisma.Decimal(locked.remaining_life_hours);
    const amount = new Prisma.Decimal(input.adjustmentHours);

    let lifeAfter: Prisma.Decimal;
    if (input.adjustmentType === 'INCREASE') {
      lifeAfter = lifeBefore.plus(amount);
    } else if (input.adjustmentType === 'DECREASE') {
      lifeAfter = lifeBefore.minus(amount);
    } else {
      lifeAfter = amount;
    }

    if (lifeAfter.lt(0)) {
      throw new ConflictError('Adjustment would reduce remaining tool life below zero.');
    }

    const delta = lifeAfter.minus(lifeBefore).abs();
    const now = new Date();

    const updatedTool = await updateToolByIdInTx(tx, actor.companyId, toolId, {
      remainingLifeHours: lifeAfter,
      updatedBy: actor.userId,
    });
    if (!updatedTool) {
      throw new NotFoundError('Physical tool not found.');
    }

    const historyEntry = await createToolHistoryInTx(tx, {
      companyId: actor.companyId,
      toolId,
      eventType: input.adjustmentType === 'SET' ? 'RESET' : 'ADJUSTMENT',
      eventDate: now,
      actualUsageHours: delta,
      remainingLifeBefore: lifeBefore,
      remainingLifeAfter: lifeAfter,
      performedByEmployeeId: actor.userId,
      reference: input.adjustmentType,
      remarks: resolveRemarks(input.remarks, input.reason),
      createdAt: now,
    });

    return { tool: updatedTool, historyEntry };
  });
}

export async function createResharpeningRecord(
  toolId: string,
  input: CreateResharpeningInput,
): Promise<{ tool: ToolDto; historyEntry: ToolHistoryDto }> {
  const actor = getRequiredTenantContext();
  assertToolWriteRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const locked = await lockToolForUpdateInTx(tx, actor.companyId, toolId);
    if (!locked) {
      throw new NotFoundError('Physical tool not found.');
    }

    if (
      locked.status === TOOL_STATUS.RETIRED ||
      locked.status === TOOL_STATUS.LOST ||
      locked.status === TOOL_STATUS.IN_USE
    ) {
      throw new ConflictError(`Cannot record resharpening while tool status is ${locked.status}.`);
    }

    const conditionBefore = locked.tool_condition as ToolCondition;
    const conditionAfter =
      input.serviceType === 'REFURBISHMENT'
        ? TOOL_CONDITION.REFURBISHED
        : TOOL_CONDITION.RESHARPENED;

    const lifeBefore = new Prisma.Decimal(locked.remaining_life_hours);
    const restored =
      input.lifeRestoredHours !== undefined && input.lifeRestoredHours !== null
        ? new Prisma.Decimal(input.lifeRestoredHours)
        : null;
    const lifeAfter = restored ? lifeBefore.plus(restored) : lifeBefore;

    const shouldMarkAvailable =
      input.markAvailable &&
      (locked.status === TOOL_STATUS.UNDER_RESHARPENING ||
        locked.status === TOOL_STATUS.DAMAGED);

    const now = new Date();
    const companyTimeZone = await getCompanyTimeZoneInTx(tx, actor.companyId);
    const eventDate = zonedWallTimeToUtc(input.serviceDate, '00:00', companyTimeZone);
    const updatedTool = await updateToolByIdInTx(tx, actor.companyId, toolId, {
      toolCondition: conditionAfter,
      ...(restored ? { remainingLifeHours: lifeAfter } : {}),
      ...(shouldMarkAvailable ? { status: TOOL_STATUS.AVAILABLE } : {}),
      updatedBy: actor.userId,
    });
    if (!updatedTool) {
      throw new NotFoundError('Physical tool not found.');
    }

    const historyEntry = await createToolHistoryInTx(tx, {
      companyId: actor.companyId,
      toolId,
      eventType: input.serviceType,
      eventDate,
      actualUsageHours: restored,
      remainingLifeBefore: lifeBefore,
      remainingLifeAfter: lifeAfter,
      conditionBefore,
      conditionAfter,
      ...(shouldMarkAvailable
        ? { statusBefore: locked.status, statusAfter: TOOL_STATUS.AVAILABLE }
        : {}),
      serviceProvider: input.serviceProvider ?? null,
      cost: input.cost !== undefined && input.cost !== null ? new Prisma.Decimal(input.cost) : null,
      currencyCode: input.currencyCode ?? null,
      performedByEmployeeId: actor.userId,
      remarks: resolveRemarks(input.remarks, input.reason),
      createdAt: now,
    });

    return { tool: updatedTool, historyEntry };
  });
}

export async function listToolLifeHistory(
  toolId: string,
  query: ListToolHistoryQuery,
): Promise<ListToolHistoryResult> {
  const actor = getRequiredTenantContext();
  assertToolReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const tool = await findToolByIdInTx(tx, actor.companyId, toolId);
    if (!tool) {
      throw new NotFoundError('Physical tool not found.');
    }

    const { items, totalItems } = await listToolHistoryInTx(
      tx,
      actor.companyId,
      toolId,
      query,
      LIFE_EVENT_TYPES,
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

export async function listResharpeningHistory(
  toolId: string,
  query: ListToolHistoryQuery,
): Promise<ListToolHistoryResult> {
  const actor = getRequiredTenantContext();
  assertToolReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const tool = await findToolByIdInTx(tx, actor.companyId, toolId);
    if (!tool) {
      throw new NotFoundError('Physical tool not found.');
    }

    const { items, totalItems } = await listToolHistoryInTx(
      tx,
      actor.companyId,
      toolId,
      query,
      RESHARPENING_EVENT_TYPES,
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

export async function listToolHistory(
  toolId: string,
  query: ListToolHistoryQuery,
): Promise<ListToolHistoryResult> {
  const actor = getRequiredTenantContext();
  assertToolReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const tool = await findToolByIdInTx(tx, actor.companyId, toolId);
    if (!tool) {
      throw new NotFoundError('Physical tool not found.');
    }

    const { items, totalItems } = await listToolHistoryInTx(tx, actor.companyId, toolId, query);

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
