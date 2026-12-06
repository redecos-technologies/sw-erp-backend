import { Prisma } from '../../generated/prisma/client.js';
import type { ListMachineAttributesQuery } from './machine-attributes.schemas.js';
import type {
  MachineAttributeDataType,
  MachineAttributeDefinitionDto,
  MachineAttributeOption,
  MachineAttributeValidationRules,
} from './machine-attributes.types.js';

export const machineAttributeSelect = {
  id: true,
  companyId: true,
  label: true,
  key: true,
  description: true,
  dataType: true,
  unit: true,
  isRequired: true,
  defaultValue: true,
  options: true,
  validationRules: true,
  isSearchable: true,
  isFilterable: true,
  isVisible: true,
  isActive: true,
  displayOrder: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.MachineAttributeDefinitionSelect;

type RawMachineAttribute = Prisma.MachineAttributeDefinitionGetPayload<{
  select: typeof machineAttributeSelect;
}>;

export function serializeMachineAttributeDefinition(
  row: RawMachineAttribute,
  usageCount = 0,
): MachineAttributeDefinitionDto {
  return {
    id: row.id,
    companyId: row.companyId,
    label: row.label,
    key: row.key,
    description: row.description,
    dataType: row.dataType as MachineAttributeDataType,
    unit: row.unit,
    isRequired: row.isRequired,
    defaultValue: row.defaultValue ?? null,
    options: (row.options as MachineAttributeOption[] | null) ?? null,
    validationRules: (row.validationRules as MachineAttributeValidationRules | null) ?? null,
    isSearchable: row.isSearchable,
    isFilterable: row.isFilterable,
    isVisible: row.isVisible,
    isActive: row.isActive,
    displayOrder: row.displayOrder,
    usageCount,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getAttributeUsageCountsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<Map<string, number>> {
  const rows = await tx.$queryRaw<Array<{ key: string; usage_count: number }>>`
    SELECT kv.key AS key, COUNT(*)::int AS usage_count
    FROM public.machines m
    CROSS JOIN LATERAL jsonb_each(m.custom_attributes) AS kv(key, val)
    WHERE m.company_id = ${companyId}::uuid
      AND kv.val IS NOT NULL
      AND kv.val <> 'null'::jsonb
    GROUP BY kv.key
  `;

  return new Map(rows.map((r) => [r.key, r.usage_count]));
}

export async function countMachinesUsingAttributeKeyInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  key: string,
): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ usage_count: number }>>`
    SELECT COUNT(*)::int AS usage_count
    FROM public.machines
    WHERE company_id = ${companyId}::uuid
      AND custom_attributes ? ${key}
      AND custom_attributes -> ${key} <> 'null'::jsonb
  `;
  return rows[0]?.usage_count ?? 0;
}

export async function getNextDisplayOrderInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<number> {
  const agg = await tx.machineAttributeDefinition.aggregate({
    where: { companyId },
    _max: { displayOrder: true },
  });
  return (agg._max.displayOrder ?? -1) + 1;
}

export async function listMachineAttributesInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListMachineAttributesQuery = {},
): Promise<MachineAttributeDefinitionDto[]> {
  const where: Prisma.MachineAttributeDefinitionWhereInput = {
    companyId,
    ...(query.includeInactive !== true ? { isActive: true } : {}),
    ...(query.dataType !== undefined ? { dataType: query.dataType } : {}),
    ...(query.isFilterable !== undefined ? { isFilterable: query.isFilterable } : {}),
    ...(query.isSearchable !== undefined ? { isSearchable: query.isSearchable } : {}),
    ...(query.isVisible !== undefined ? { isVisible: query.isVisible } : {}),
  };

  const [rows, usageCounts] = await Promise.all([
    tx.machineAttributeDefinition.findMany({
      where,
      select: machineAttributeSelect,
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    getAttributeUsageCountsInTx(tx, companyId),
  ]);

  return rows.map((row) =>
    serializeMachineAttributeDefinition(row, usageCounts.get(row.key) ?? 0),
  );
}

export async function listAllCompanyAttributeDefinitionsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<MachineAttributeDefinitionDto[]> {
  const rows = await tx.machineAttributeDefinition.findMany({
    where: { companyId },
    select: machineAttributeSelect,
    orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
  });

  return rows.map((row) => serializeMachineAttributeDefinition(row, 0));
}

export async function findMachineAttributeByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  id: string,
  lockForUpdate = false,
): Promise<MachineAttributeDefinitionDto | null> {
  if (lockForUpdate) {
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM public.machine_attribute_definitions
      WHERE id = ${id}::uuid
        AND company_id = ${companyId}::uuid
      FOR UPDATE
    `;
  }

  const row = await tx.machineAttributeDefinition.findFirst({
    where: { id, companyId },
    select: machineAttributeSelect,
  });

  if (!row) {
    return null;
  }

  const usageCount = await countMachinesUsingAttributeKeyInTx(tx, companyId, row.key);
  return serializeMachineAttributeDefinition(row, usageCount);
}

export async function createMachineAttributeInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.MachineAttributeDefinitionUncheckedCreateInput,
): Promise<MachineAttributeDefinitionDto> {
  const created = await tx.machineAttributeDefinition.create({
    data,
    select: machineAttributeSelect,
  });
  return serializeMachineAttributeDefinition(created, 0);
}

export async function updateMachineAttributeByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  id: string,
  data: Prisma.MachineAttributeDefinitionUncheckedUpdateManyInput,
  usageCount: number,
): Promise<MachineAttributeDefinitionDto | null> {
  const result = await tx.machineAttributeDefinition.updateMany({
    where: { id, companyId },
    data,
  });
  if (result.count === 0) {
    return null;
  }

  const updated = await tx.machineAttributeDefinition.findFirst({
    where: { id, companyId },
    select: machineAttributeSelect,
  });
  return updated ? serializeMachineAttributeDefinition(updated, usageCount) : null;
}
