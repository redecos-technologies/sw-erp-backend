import { Prisma } from '../../generated/prisma/client.js';
import type { MachineAttributeDefinitionDto } from '../machine-attributes/machine-attributes.types.js';
import type {
  MachineAxesConfiguration,
  MachineControllerBrand,
  MachineCoolantType,
  MachineListItemDto,
  MachineOperationalStatus,
  MachineSortField,
  MachineSpindleTaper,
  MachineSubType,
} from '../machines/machines.types.js';
import {
  buildMachinesFilterWhereSql,
  buildMachinesOrderBySql,
} from './machine-filters.sql.js';
import type {
  MachineEligibilitySqlFilters,
  MachineFilterConfig,
  MachineFilterSetDto,
  MachineFilterWarning,
} from './machine-filters.types.js';

export const machineFilterSetSelect = {
  id: true,
  companyId: true,
  name: true,
  description: true,
  filterConfig: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.MachineFilterSetSelect;

type RawMachineFilterSet = Prisma.MachineFilterSetGetPayload<{
  select: typeof machineFilterSetSelect;
}>;

export function serializeMachineFilterSet(
  row: RawMachineFilterSet,
  warnings: MachineFilterWarning[] = [],
): MachineFilterSetDto {
  return {
    id: row.id,
    companyId: row.companyId,
    name: row.name,
    description: row.description,
    filterConfig: row.filterConfig as unknown as MachineFilterConfig,
    warnings,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listMachineFilterSetsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<MachineFilterSetDto[]> {
  const rows = await tx.machineFilterSet.findMany({
    where: { companyId },
    select: machineFilterSetSelect,
    orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
  });

  return rows.map((row) => serializeMachineFilterSet(row));
}

export async function findMachineFilterSetByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  id: string,
): Promise<MachineFilterSetDto | null> {
  const row = await tx.machineFilterSet.findFirst({
    where: { id, companyId },
    select: machineFilterSetSelect,
  });

  return row ? serializeMachineFilterSet(row) : null;
}

export async function createMachineFilterSetInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.MachineFilterSetUncheckedCreateInput,
): Promise<MachineFilterSetDto> {
  const created = await tx.machineFilterSet.create({
    data,
    select: machineFilterSetSelect,
  });
  return serializeMachineFilterSet(created);
}

export async function updateMachineFilterSetByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  id: string,
  data: Prisma.MachineFilterSetUncheckedUpdateManyInput,
): Promise<MachineFilterSetDto | null> {
  const updated = await tx.machineFilterSet.updateMany({
    where: { id, companyId },
    data,
  });
  if (updated.count === 0) {
    return null;
  }

  return findMachineFilterSetByIdInTx(tx, companyId, id);
}

export async function deleteMachineFilterSetByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  id: string,
): Promise<boolean> {
  const deleted = await tx.machineFilterSet.deleteMany({
    where: { id, companyId },
  });
  return deleted.count > 0;
}

interface RawFilteredMachineRow {
  id: string;
  machine_code: string;
  machine_name: string;
  machine_subtype: string | null;
  manufacturer: string | null;
  model: string | null;
  shop_floor_bay: string | null;
  operational_status: string;
  axes_configuration: string | null;
  x_travel_mm: number | null;
  y_travel_mm: number | null;
  z_travel_mm: number | null;
  table_length_mm: number | null;
  table_width_mm: number | null;
  max_workpiece_weight_kg: number | null;
  max_spindle_rpm: number | null;
  spindle_power_kw: Prisma.Decimal | string | null;
  spindle_taper: string | null;
  atc_capacity: number | null;
  coolant_types: string[] | null;
  controller_brand: string | null;
  controller_model: string | null;
  hourly_rate: Prisma.Decimal | string | null;
  serial_number: string | null;
  custom_attributes: unknown;
  spec_incomplete: boolean;
  archived_at: Date | null;
  created_at: Date;
}

function serializeDecimalOpt(value: Prisma.Decimal | string | null): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : value.toString();
}

function serializeMoneyOpt(value: Prisma.Decimal | string | null): string | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'string' ? Number(value) : Number(value.toString());
  return Number.isFinite(num) ? num.toFixed(2) : String(value);
}

function serializeRawFilteredMachineRow(row: RawFilteredMachineRow): MachineListItemDto {
  const customAttrs =
    row.custom_attributes !== null &&
    typeof row.custom_attributes === 'object' &&
    !Array.isArray(row.custom_attributes)
      ? (row.custom_attributes as Record<string, unknown>)
      : {};

  return {
    id: row.id,
    machineCode: row.machine_code,
    machineName: row.machine_name,
    machineSubtype: (row.machine_subtype as MachineSubType | null) ?? null,
    manufacturer: row.manufacturer,
    model: row.model,
    shopFloorBay: row.shop_floor_bay,
    operationalStatus: row.operational_status as MachineOperationalStatus,
    axesConfiguration: (row.axes_configuration as MachineAxesConfiguration | null) ?? null,
    xTravelMm: row.x_travel_mm,
    yTravelMm: row.y_travel_mm,
    zTravelMm: row.z_travel_mm,
    tableLengthMm: row.table_length_mm,
    tableWidthMm: row.table_width_mm,
    maxWorkpieceWeightKg: row.max_workpiece_weight_kg,
    maxSpindleRpm: row.max_spindle_rpm,
    spindlePowerKw: serializeDecimalOpt(row.spindle_power_kw),
    spindleTaper: (row.spindle_taper as MachineSpindleTaper | null) ?? null,
    atcCapacity: row.atc_capacity,
    coolantTypes: (row.coolant_types ?? []) as MachineCoolantType[],
    controllerBrand: (row.controller_brand as MachineControllerBrand | null) ?? null,
    controllerModel: row.controller_model,
    hourlyRate: serializeMoneyOpt(row.hourly_rate),
    serialNumber: row.serial_number,
    customAttributes: customAttrs,
    specIncomplete: row.spec_incomplete,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
  };
}

export async function filterMachinesInTx(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    page: number;
    limit: number;
    sortBy: MachineSortField;
    sortOrder: 'asc' | 'desc';
    includeArchived: boolean;
    search?: string | undefined;
    filterConfig?: MachineFilterConfig | undefined;
    definitions: readonly MachineAttributeDefinitionDto[];
    sqlFilters?: MachineEligibilitySqlFilters | undefined;
  },
): Promise<{ items: MachineListItemDto[]; totalItems: number }> {
  const whereSql = buildMachinesFilterWhereSql({
    companyId: params.companyId,
    includeArchived: params.includeArchived,
    search: params.search,
    filterConfig: params.filterConfig,
    definitions: params.definitions,
    sqlFilters: params.sqlFilters,
  });
  const orderBySql = buildMachinesOrderBySql(params.sortBy, params.sortOrder);
  const offset = (params.page - 1) * params.limit;

  const [rows, countRows] = await Promise.all([
    tx.$queryRaw<RawFilteredMachineRow[]>`
      SELECT
        m.id,
        m.machine_code,
        m.machine_name,
        m.machine_subtype::text AS machine_subtype,
        m.manufacturer,
        m.model,
        m.shop_floor_bay,
        m.operational_status::text AS operational_status,
        m.axes_configuration::text AS axes_configuration,
        m.x_travel_mm,
        m.y_travel_mm,
        m.z_travel_mm,
        m.table_length_mm,
        m.table_width_mm,
        m.max_workpiece_weight_kg,
        m.max_spindle_rpm,
        m.spindle_power_kw,
        m.spindle_taper::text AS spindle_taper,
        m.atc_capacity,
        m.coolant_types::text[] AS coolant_types,
        m.controller_brand::text AS controller_brand,
        m.controller_model,
        m.hourly_rate,
        m.serial_number,
        m.custom_attributes,
        m.spec_incomplete,
        m.archived_at,
        m.created_at
      FROM public.machines m
      WHERE ${whereSql}
      ORDER BY ${orderBySql}
      LIMIT ${params.limit}
      OFFSET ${offset}
    `,
    tx.$queryRaw<Array<{ total_items: number }>>`
      SELECT COUNT(*)::int AS total_items
      FROM public.machines m
      WHERE ${whereSql}
    `,
  ]);

  return {
    items: rows.map(serializeRawFilteredMachineRow),
    totalItems: countRows[0]?.total_items ?? 0,
  };
}
