import { logger } from '../../config/logger.js';
import type { Prisma } from '../../generated/prisma/client.js';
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
import { listAllCompanyAttributeDefinitionsInTx } from '../machine-attributes/machine-attributes.repository.js';
import type { ListMachinesResult } from '../machines/machines.types.js';
import {
  createMachineFilterSetInTx,
  deleteMachineFilterSetByIdInTx,
  filterMachinesInTx,
  findMachineFilterSetByIdInTx,
  listMachineFilterSetsInTx,
  updateMachineFilterSetByIdInTx,
} from './machine-filters.repository.js';
import type {
  CreateMachineFilterSetInput,
  DuplicateMachineFilterSetInput,
  FilterMachinesInput,
  UpdateMachineFilterSetInput,
} from './machine-filters.schemas.js';
import type {
  MachineFilterConfig,
  MachineFilterSetDto,
  MachineFilterWarning,
} from './machine-filters.types.js';
import {
  inspectSavedFilterSetWarnings,
  validateAndInspectMachineFilter,
} from './machine-filters.validator.js';

const READ_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
];

const WRITE_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
];

function assertFilterReadRole(roleId: UserRoleId): void {
  if (!READ_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('You do not have permission to view or apply machine filters.');
  }
}

function assertFilterWriteRole(roleId: UserRoleId): void {
  if (!WRITE_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError(
      'Only Owner, Admin, or Programmer / Planner can save, edit, or delete machine filter sets.',
    );
  }
}

function mapFilterSetConflictError(error: unknown): never {
  if (
    isUniqueConstraintError(error, 'name') ||
    isUniqueConstraintError(error, 'idx_machine_filter_sets_company_name_unique')
  ) {
    throw new ConflictError('A saved machine filter set with this name already exists.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Machine filter set violates a unique constraint.');
  }
  throw error;
}

export async function listMachineFilterSets(): Promise<MachineFilterSetDto[]> {
  const actor = getRequiredTenantContext();
  assertFilterReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const [sets, definitions] = await Promise.all([
      listMachineFilterSetsInTx(tx, actor.companyId),
      listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId),
    ]);

    return sets.map((set) => ({
      ...set,
      warnings: inspectSavedFilterSetWarnings(set.filterConfig, definitions),
    }));
  });
}

export async function getMachineFilterSetById(filterSetId: string): Promise<MachineFilterSetDto> {
  const actor = getRequiredTenantContext();
  assertFilterReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const [found, definitions] = await Promise.all([
      findMachineFilterSetByIdInTx(tx, actor.companyId, filterSetId),
      listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId),
    ]);

    if (!found) {
      throw new NotFoundError('Machine filter set not found.');
    }

    return {
      ...found,
      warnings: inspectSavedFilterSetWarnings(found.filterConfig, definitions),
    };
  });
}

export async function createMachineFilterSet(
  input: CreateMachineFilterSetInput,
): Promise<MachineFilterSetDto> {
  const actor = getRequiredTenantContext();
  assertFilterWriteRole(actor.roleId);

  try {
    const created = await withTenantTransaction(async (tx) => {
      const definitions = await listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId);
      const validated = validateAndInspectMachineFilter({
        filterConfig: input.filterConfig,
        definitions,
        mode: 'strict',
      });

      const saved = await createMachineFilterSetInTx(tx, {
        companyId: actor.companyId,
        name: input.name,
        description: input.description ?? null,
        filterConfig: validated.filterConfig as unknown as Prisma.InputJsonValue,
        createdById: actor.userId,
        updatedById: actor.userId,
      });

      return {
        ...saved,
        warnings: validated.warnings,
      };
    });

    logger.info(
      {
        companyId: actor.companyId,
        filterSetId: created.id,
        name: created.name,
        actorUserId: actor.userId,
      },
      'Machine filter set created',
    );

    return created;
  } catch (error) {
    mapFilterSetConflictError(error);
  }
}

export async function updateMachineFilterSet(
  filterSetId: string,
  input: UpdateMachineFilterSetInput,
): Promise<MachineFilterSetDto> {
  const actor = getRequiredTenantContext();
  assertFilterWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one field must be provided to update the filter set.');
  }

  try {
    const updated = await withTenantTransaction(async (tx) => {
      const existing = await findMachineFilterSetByIdInTx(tx, actor.companyId, filterSetId);
      if (!existing) {
        throw new NotFoundError('Machine filter set not found.');
      }

      const definitions = await listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId);
      let nextConfig = existing.filterConfig;
      let warnings: MachineFilterWarning[];

      if (input.filterConfig !== undefined) {
        const validated = validateAndInspectMachineFilter({
          filterConfig: input.filterConfig,
          definitions,
          mode: 'saved-update',
          previousConditions: existing.filterConfig.conditions,
        });
        nextConfig = validated.filterConfig;
        warnings = validated.warnings;
      } else {
        warnings = inspectSavedFilterSetWarnings(existing.filterConfig, definitions);
      }

      const saved = await updateMachineFilterSetByIdInTx(tx, actor.companyId, filterSetId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.filterConfig !== undefined
          ? { filterConfig: nextConfig as unknown as Prisma.InputJsonValue }
          : {}),
        updatedById: actor.userId,
      });

      if (!saved) {
        throw new NotFoundError('Machine filter set not found.');
      }

      return {
        ...saved,
        warnings,
      };
    });

    logger.info(
      {
        companyId: actor.companyId,
        filterSetId: updated.id,
        actorUserId: actor.userId,
      },
      'Machine filter set updated',
    );

    return updated;
  } catch (error) {
    mapFilterSetConflictError(error);
  }
}

export async function duplicateMachineFilterSet(
  filterSetId: string,
  input?: DuplicateMachineFilterSetInput,
): Promise<MachineFilterSetDto> {
  const actor = getRequiredTenantContext();
  assertFilterWriteRole(actor.roleId);

  try {
    const duplicated = await withTenantTransaction(async (tx) => {
      const [source, existingAll, definitions] = await Promise.all([
        findMachineFilterSetByIdInTx(tx, actor.companyId, filterSetId),
        listMachineFilterSetsInTx(tx, actor.companyId),
        listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId),
      ]);

      if (!source) {
        throw new NotFoundError('Machine filter set not found.');
      }

      const existingNames = new Set(existingAll.map((s) => s.name.trim().toLowerCase()));
      let targetName = input?.name?.trim();
      if (!targetName) {
        const base = `${source.name} (Copy)`;
        targetName = base;
        let counter = 2;
        while (existingNames.has(targetName.toLowerCase())) {
          targetName = `${source.name} (Copy ${counter})`;
          counter += 1;
        }
      }

      const saved = await createMachineFilterSetInTx(tx, {
        companyId: actor.companyId,
        name: targetName.slice(0, 120),
        description: source.description,
        filterConfig: source.filterConfig as unknown as Prisma.InputJsonValue,
        createdById: actor.userId,
        updatedById: actor.userId,
      });

      return {
        ...saved,
        warnings: inspectSavedFilterSetWarnings(saved.filterConfig, definitions),
      };
    });

    logger.info(
      {
        companyId: actor.companyId,
        sourceFilterSetId: filterSetId,
        newFilterSetId: duplicated.id,
        actorUserId: actor.userId,
      },
      'Machine filter set duplicated',
    );

    return duplicated;
  } catch (error) {
    mapFilterSetConflictError(error);
  }
}

export async function deleteMachineFilterSet(filterSetId: string): Promise<void> {
  const actor = getRequiredTenantContext();
  assertFilterWriteRole(actor.roleId);

  const deleted = await withTenantTransaction((tx) =>
    deleteMachineFilterSetByIdInTx(tx, actor.companyId, filterSetId),
  );

  if (!deleted) {
    throw new NotFoundError('Machine filter set not found.');
  }

  logger.info(
    {
      companyId: actor.companyId,
      filterSetId,
      actorUserId: actor.userId,
    },
    'Machine filter set deleted',
  );
}

export interface FilterMachinesResult extends ListMachinesResult {
  appliedFilterSetId: string | null;
  warnings: MachineFilterWarning[];
}

export async function filterMachines(input: FilterMachinesInput): Promise<FilterMachinesResult> {
  const actor = getRequiredTenantContext();
  assertFilterReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const definitions = await listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId);

    let effectiveFilter: MachineFilterConfig | undefined;
    let warnings: MachineFilterWarning[] = [];
    let appliedFilterSetId: string | null = null;

    if (input.filterSetId !== undefined) {
      const savedSet = await findMachineFilterSetByIdInTx(tx, actor.companyId, input.filterSetId);
      if (!savedSet) {
        throw new NotFoundError('Machine filter set not found.');
      }
      appliedFilterSetId = savedSet.id;

      if (input.filter !== undefined) {
        const validated = validateAndInspectMachineFilter({
          filterConfig: input.filter,
          definitions,
          mode: 'saved-update',
          previousConditions: savedSet.filterConfig.conditions,
        });
        effectiveFilter = validated.filterConfig;
        warnings = validated.warnings;
      } else {
        const validated = validateAndInspectMachineFilter({
          filterConfig: savedSet.filterConfig,
          definitions,
          mode: 'saved-apply',
        });
        effectiveFilter = validated.filterConfig;
        warnings = validated.warnings;
      }
    } else if (input.filter !== undefined) {
      const validated = validateAndInspectMachineFilter({
        filterConfig: input.filter,
        definitions,
        mode: 'strict',
      });
      effectiveFilter = validated.filterConfig;
      warnings = validated.warnings;
    }

    const { items, totalItems } = await filterMachinesInTx(tx, {
      companyId: actor.companyId,
      page: input.page,
      limit: input.limit,
      sortBy: input.sortBy,
      sortOrder: input.sortOrder,
      includeArchived: input.includeArchived,
      search: input.search,
      filterConfig: effectiveFilter,
      definitions,
    });

    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / input.limit);

    return {
      items,
      pagination: {
        page: input.page,
        limit: input.limit,
        totalItems,
        totalPages,
      },
      appliedFilterSetId,
      warnings,
    };
  });
}
