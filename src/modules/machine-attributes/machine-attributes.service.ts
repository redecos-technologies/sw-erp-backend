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
  countMachinesUsingAttributeKeyInTx,
  createMachineAttributeInTx,
  findMachineAttributeByIdInTx,
  getNextDisplayOrderInTx,
  listMachineAttributesInTx,
  updateMachineAttributeByIdInTx,
} from './machine-attributes.repository.js';
import type {
  CreateMachineAttributeInput,
  ListMachineAttributesQuery,
  ReorderMachineAttributesInput,
  UpdateMachineAttributeInput,
  UpdateMachineAttributeStatusInput,
} from './machine-attributes.schemas.js';
import type { MachineAttributeDefinitionDto } from './machine-attributes.types.js';
import { validateDefinitionConfiguration } from './machine-attributes.validator.js';

const READ_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
];

const WRITE_ALLOWED_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];

function assertAttributeReadRole(roleId: UserRoleId): void {
  if (!READ_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('You do not have permission to view custom machine fields.');
  }
}

function assertAttributeWriteRole(roleId: UserRoleId): void {
  if (!WRITE_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Owner or Admin can manage custom machine fields.');
  }
}

function toJsonInputOrNull(
  value: unknown,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  if (value === undefined || value === null) {
    return Prisma.DbNull;
  }
  return value as Prisma.InputJsonValue;
}

function mapAttributeConflictError(error: unknown): never {
  if (
    isUniqueConstraintError(error, 'key') ||
    isUniqueConstraintError(error, 'uq_machine_attribute_definitions_company_key')
  ) {
    throw new ConflictError('A custom machine field with this key already exists in your company.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Custom machine attribute violates a unique constraint.');
  }
  throw error;
}

export async function listMachineAttributes(
  query: ListMachineAttributesQuery = {},
): Promise<MachineAttributeDefinitionDto[]> {
  const actor = getRequiredTenantContext();
  assertAttributeReadRole(actor.roleId);

  return withTenantTransaction((tx) =>
    listMachineAttributesInTx(tx, actor.companyId, query),
  );
}

export async function getMachineAttributeById(
  attributeId: string,
): Promise<MachineAttributeDefinitionDto> {
  const actor = getRequiredTenantContext();
  assertAttributeReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const found = await findMachineAttributeByIdInTx(tx, actor.companyId, attributeId);
    if (!found) {
      throw new NotFoundError('Custom machine attribute definition not found.');
    }
    return found;
  });
}

export async function createMachineAttribute(
  input: CreateMachineAttributeInput,
): Promise<MachineAttributeDefinitionDto> {
  const actor = getRequiredTenantContext();
  assertAttributeWriteRole(actor.roleId);

  const normalized = validateDefinitionConfiguration({
    dataType: input.dataType,
    options: input.options ?? null,
    validationRules: input.validationRules ?? null,
    defaultValue: input.defaultValue ?? null,
  });

  try {
    const created = await withTenantTransaction(async (tx) => {
      const displayOrder =
        input.displayOrder !== undefined
          ? input.displayOrder
          : await getNextDisplayOrderInTx(tx, actor.companyId);

      return createMachineAttributeInTx(tx, {
        companyId: actor.companyId,
        label: input.label,
        key: input.key,
        description: input.description ?? null,
        dataType: input.dataType,
        unit: input.unit ?? null,
        isRequired: input.isRequired,
        defaultValue: toJsonInputOrNull(normalized.defaultValue),
        options: toJsonInputOrNull(normalized.options),
        validationRules: toJsonInputOrNull(normalized.validationRules),
        isSearchable: input.isSearchable,
        isFilterable: input.isFilterable,
        isVisible: input.isVisible,
        isActive: input.isActive,
        displayOrder,
        createdById: actor.userId,
        updatedById: actor.userId,
      });
    });

    logger.info(
      {
        companyId: actor.companyId,
        attributeId: created.id,
        key: created.key,
        actorUserId: actor.userId,
      },
      'Custom machine attribute created',
    );

    return created;
  } catch (error) {
    mapAttributeConflictError(error);
  }
}

export async function updateMachineAttribute(
  attributeId: string,
  input: UpdateMachineAttributeInput,
): Promise<MachineAttributeDefinitionDto> {
  const actor = getRequiredTenantContext();
  assertAttributeWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one attribute field must be provided for update.');
  }

  try {
    const updated = await withTenantTransaction(async (tx) => {
      const existing = await findMachineAttributeByIdInTx(tx, actor.companyId, attributeId, true);
      if (!existing) {
        throw new NotFoundError('Custom machine attribute definition not found.');
      }

      if (existing.usageCount > 0) {
        if (input.key !== undefined && input.key !== existing.key) {
          throw new ConflictError(
            `Cannot change field key "${existing.key}" because ${existing.usageCount} machine(s) already use this field.`,
          );
        }
        if (input.dataType !== undefined && input.dataType !== existing.dataType) {
          throw new ConflictError(
            `Cannot change data type of "${existing.label}" because ${existing.usageCount} machine(s) already store values for it.`,
          );
        }
      }

      const nextDataType = input.dataType ?? existing.dataType;
      const nextOptions = input.options !== undefined ? input.options : existing.options;
      const nextRules =
        input.validationRules !== undefined ? input.validationRules : existing.validationRules;
      const nextDefault =
        input.defaultValue !== undefined ? input.defaultValue : existing.defaultValue;

      const normalized = validateDefinitionConfiguration({
        dataType: nextDataType,
        options: nextOptions,
        validationRules: nextRules,
        defaultValue: nextDefault,
      });

      const nextKey = input.key ?? existing.key;
      const nextUsageCount =
        nextKey === existing.key
          ? existing.usageCount
          : await countMachinesUsingAttributeKeyInTx(tx, actor.companyId, nextKey);

      const saved = await updateMachineAttributeByIdInTx(
        tx,
        actor.companyId,
        attributeId,
        {
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.key !== undefined ? { key: input.key } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.dataType !== undefined ? { dataType: input.dataType } : {}),
          ...(input.unit !== undefined ? { unit: input.unit } : {}),
          ...(input.isRequired !== undefined ? { isRequired: input.isRequired } : {}),
          ...(input.defaultValue !== undefined
            ? { defaultValue: toJsonInputOrNull(normalized.defaultValue) }
            : {}),
          ...(input.options !== undefined || input.dataType !== undefined
            ? { options: toJsonInputOrNull(normalized.options) }
            : {}),
          ...(input.validationRules !== undefined || input.dataType !== undefined
            ? { validationRules: toJsonInputOrNull(normalized.validationRules) }
            : {}),
          ...(input.isSearchable !== undefined ? { isSearchable: input.isSearchable } : {}),
          ...(input.isFilterable !== undefined ? { isFilterable: input.isFilterable } : {}),
          ...(input.isVisible !== undefined ? { isVisible: input.isVisible } : {}),
          ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
          updatedById: actor.userId,
        },
        nextUsageCount,
      );

      if (!saved) {
        throw new NotFoundError('Custom machine attribute definition not found.');
      }
      return saved;
    });

    logger.info(
      {
        companyId: actor.companyId,
        attributeId: updated.id,
        key: updated.key,
        actorUserId: actor.userId,
      },
      'Custom machine attribute updated',
    );

    return updated;
  } catch (error) {
    mapAttributeConflictError(error);
  }
}

export async function updateMachineAttributeStatus(
  attributeId: string,
  input: UpdateMachineAttributeStatusInput,
): Promise<MachineAttributeDefinitionDto> {
  const actor = getRequiredTenantContext();
  assertAttributeWriteRole(actor.roleId);

  const updated = await withTenantTransaction(async (tx) => {
    const existing = await findMachineAttributeByIdInTx(tx, actor.companyId, attributeId, true);
    if (!existing) {
      throw new NotFoundError('Custom machine attribute definition not found.');
    }

    const saved = await updateMachineAttributeByIdInTx(
      tx,
      actor.companyId,
      attributeId,
      {
        isActive: input.isActive,
        updatedById: actor.userId,
      },
      existing.usageCount,
    );
    if (!saved) {
      throw new NotFoundError('Custom machine attribute definition not found.');
    }
    return saved;
  });

  logger.info(
    {
      companyId: actor.companyId,
      attributeId: updated.id,
      key: updated.key,
      isActive: updated.isActive,
      actorUserId: actor.userId,
    },
    'Custom machine attribute status updated',
  );

  return updated;
}

export async function reorderMachineAttributes(
  input: ReorderMachineAttributesInput,
): Promise<MachineAttributeDefinitionDto[]> {
  const actor = getRequiredTenantContext();
  assertAttributeWriteRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const existingAll = await listMachineAttributesInTx(tx, actor.companyId, {
      includeInactive: true,
    });
    const existingIds = new Set(existingAll.map((d) => d.id));

    for (const id of input.orderedIds) {
      if (!existingIds.has(id)) {
        throw new NotFoundError(`Custom machine attribute definition ${id} not found.`);
      }
    }

    const orderedSet = new Set(input.orderedIds);
    const remainingIds = existingAll
      .filter((d) => !orderedSet.has(d.id))
      .map((d) => d.id);
    const finalOrder = [...input.orderedIds, ...remainingIds];

    for (let idx = 0; idx < finalOrder.length; idx++) {
      const id = finalOrder[idx]!;
      await tx.machineAttributeDefinition.updateMany({
        where: { id, companyId: actor.companyId },
        data: {
          displayOrder: idx,
          updatedById: actor.userId,
        },
      });
    }

    return listMachineAttributesInTx(tx, actor.companyId, { includeInactive: true });
  });
}
