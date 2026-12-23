import { Prisma } from '../../generated/prisma/client.js';
import type {
  MachineAttributeDataType,
  MachineAttributeDefinitionDto,
} from '../machine-attributes/machine-attributes.types.js';
import type { MachineSortField } from '../machines/machines.types.js';
import {
  STANDARD_MACHINE_FILTER_FIELD_MAP,
  type MachineEligibilitySqlFilters,
  type MachineFilterCondition,
  type MachineFilterConfig,
} from './machine-filters.types.js';

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

const MACHINE_SORT_SQL_COLUMNS: Record<MachineSortField, string> = {
  machineCode: 'm.machine_code',
  machineName: 'm.machine_name',
  machineSubtype: 'm.machine_subtype',
  axesConfiguration: 'm.axes_configuration',
  maxSpindleRpm: 'm.max_spindle_rpm',
  spindlePowerKw: 'm.spindle_power_kw',
  hourlyRate: 'm.hourly_rate',
  operationalStatus: 'm.operational_status',
  createdAt: 'm.created_at',
  updatedAt: 'm.updated_at',
};

function buildStandardConditionSql(cond: MachineFilterCondition): Prisma.Sql {
  const meta = STANDARD_MACHINE_FILTER_FIELD_MAP.get(cond.field);
  if (!meta) {
    return Prisma.sql`FALSE`;
  }

  const col = Prisma.raw(meta.sqlColumn);
  const colText = meta.isEnumText ? Prisma.raw(`${meta.sqlColumn}::text`) : col;

  switch (meta.dataType) {
    case 'TEXT': {
      const val = String(cond.value ?? '');
      const escaped = escapeLikePattern(val);
      switch (cond.operator) {
        case 'EQUALS':
          return Prisma.sql`LOWER(COALESCE(${col}, '')) = LOWER(${val})`;
        case 'NOT_EQUALS':
          return Prisma.sql`(${col} IS NULL OR LOWER(${col}) <> LOWER(${val}))`;
        case 'CONTAINS':
          return Prisma.sql`${col} ILIKE ${`%${escaped}%`} ESCAPE '\\'`;
        case 'NOT_CONTAINS':
          return Prisma.sql`(${col} IS NULL OR ${col} NOT ILIKE ${`%${escaped}%`} ESCAPE '\\')`;
        case 'STARTS_WITH':
          return Prisma.sql`${col} ILIKE ${`${escaped}%`} ESCAPE '\\'`;
        default:
          return Prisma.sql`FALSE`;
      }
    }

    case 'NUMBER':
    case 'DECIMAL': {
      if (cond.operator === 'BETWEEN') {
        const range = cond.value as { min: number; max: number };
        return Prisma.sql`(${col} IS NOT NULL AND ${col} >= ${range.min} AND ${col} <= ${range.max})`;
      }
      const num = Number(cond.value);
      switch (cond.operator) {
        case 'EQUALS':
          return Prisma.sql`${col} = ${num}`;
        case 'GT':
          return Prisma.sql`${col} > ${num}`;
        case 'LT':
          return Prisma.sql`${col} < ${num}`;
        case 'GTE':
          return Prisma.sql`${col} >= ${num}`;
        case 'LTE':
          return Prisma.sql`${col} <= ${num}`;
        default:
          return Prisma.sql`FALSE`;
      }
    }

    case 'SINGLE_SELECT': {
      const val = String(cond.value ?? '');
      if (cond.operator === 'IS') {
        return Prisma.sql`${colText} = ${val}`;
      }
      if (cond.operator === 'IS_NOT') {
        return Prisma.sql`(${col} IS NULL OR ${colText} <> ${val})`;
      }
      return Prisma.sql`FALSE`;
    }

    case 'MULTI_SELECT': {
      if (meta.isEnumArray && meta.enumName === 'machine_coolant_type') {
        if (cond.operator === 'CONTAINS') {
          const val = String(cond.value ?? '');
          return Prisma.sql`${col} @> ARRAY[${val}]::"machine_coolant_type"[]`;
        }
        const vals = Array.isArray(cond.value) ? cond.value.map(String) : [];
        if (cond.operator === 'CONTAINS_ANY') {
          return Prisma.sql`${col} && ${vals}::"machine_coolant_type"[]`;
        }
        if (cond.operator === 'CONTAINS_ALL') {
          return Prisma.sql`${col} @> ${vals}::"machine_coolant_type"[]`;
        }
      }
      return Prisma.sql`FALSE`;
    }

    default:
      return Prisma.sql`FALSE`;
  }
}

function buildCustomConditionSql(
  cond: MachineFilterCondition,
  dataType: MachineAttributeDataType | undefined,
): Prisma.Sql {
  if (!dataType) {
    // Missing attribute definition — safely exclude rows without failing SQL execution
    return Prisma.sql`FALSE`;
  }

  const key = cond.field;

  switch (dataType) {
    case 'TEXT': {
      const val = String(cond.value ?? '');
      const escaped = escapeLikePattern(val);
      switch (cond.operator) {
        case 'EQUALS':
          return Prisma.sql`(jsonb_typeof(m.custom_attributes -> ${key}) = 'string' AND LOWER(m.custom_attributes ->> ${key}) = LOWER(${val}))`;
        case 'NOT_EQUALS':
          return Prisma.sql`(NOT (m.custom_attributes ? ${key}) OR m.custom_attributes -> ${key} = 'null'::jsonb OR LOWER(m.custom_attributes ->> ${key}) <> LOWER(${val}))`;
        case 'CONTAINS':
          return Prisma.sql`(jsonb_typeof(m.custom_attributes -> ${key}) = 'string' AND (m.custom_attributes ->> ${key}) ILIKE ${`%${escaped}%`} ESCAPE '\\')`;
        case 'NOT_CONTAINS':
          return Prisma.sql`(NOT (m.custom_attributes ? ${key}) OR m.custom_attributes -> ${key} = 'null'::jsonb OR (m.custom_attributes ->> ${key}) NOT ILIKE ${`%${escaped}%`} ESCAPE '\\')`;
        case 'STARTS_WITH':
          return Prisma.sql`(jsonb_typeof(m.custom_attributes -> ${key}) = 'string' AND (m.custom_attributes ->> ${key}) ILIKE ${`${escaped}%`} ESCAPE '\\')`;
        default:
          return Prisma.sql`FALSE`;
      }
    }

    case 'NUMBER':
    case 'DECIMAL': {
      const isNumberGuard = Prisma.sql`jsonb_typeof(m.custom_attributes -> ${key}) = 'number'`;
      const numericExpr = Prisma.sql`(m.custom_attributes ->> ${key})::numeric`;
      if (cond.operator === 'BETWEEN') {
        const range = cond.value as { min: number; max: number };
        return Prisma.sql`(${isNumberGuard} AND ${numericExpr} >= ${range.min} AND ${numericExpr} <= ${range.max})`;
      }
      const num = Number(cond.value);
      switch (cond.operator) {
        case 'EQUALS':
          return Prisma.sql`(${isNumberGuard} AND ${numericExpr} = ${num})`;
        case 'GT':
          return Prisma.sql`(${isNumberGuard} AND ${numericExpr} > ${num})`;
        case 'LT':
          return Prisma.sql`(${isNumberGuard} AND ${numericExpr} < ${num})`;
        case 'GTE':
          return Prisma.sql`(${isNumberGuard} AND ${numericExpr} >= ${num})`;
        case 'LTE':
          return Prisma.sql`(${isNumberGuard} AND ${numericExpr} <= ${num})`;
        default:
          return Prisma.sql`FALSE`;
      }
    }

    case 'BOOLEAN': {
      const isBoolGuard = Prisma.sql`jsonb_typeof(m.custom_attributes -> ${key}) = 'boolean'`;
      if (cond.operator === 'IS_TRUE') {
        return Prisma.sql`(${isBoolGuard} AND (m.custom_attributes ->> ${key})::boolean = true)`;
      }
      if (cond.operator === 'IS_FALSE') {
        return Prisma.sql`(${isBoolGuard} AND (m.custom_attributes ->> ${key})::boolean = false)`;
      }
      return Prisma.sql`FALSE`;
    }

    case 'DATE': {
      const isDateGuard = Prisma.sql`jsonb_typeof(m.custom_attributes -> ${key}) = 'string' AND (m.custom_attributes ->> ${key}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;
      const dateExpr = Prisma.sql`(m.custom_attributes ->> ${key})::date`;
      if (cond.operator === 'BETWEEN') {
        const range = cond.value as { from: string; to: string };
        return Prisma.sql`(${isDateGuard} AND ${dateExpr} >= ${range.from}::date AND ${dateExpr} <= ${range.to}::date)`;
      }
      const dateStr = String(cond.value ?? '');
      if (cond.operator === 'BEFORE') {
        return Prisma.sql`(${isDateGuard} AND ${dateExpr} < ${dateStr}::date)`;
      }
      if (cond.operator === 'AFTER') {
        return Prisma.sql`(${isDateGuard} AND ${dateExpr} > ${dateStr}::date)`;
      }
      return Prisma.sql`FALSE`;
    }

    case 'SINGLE_SELECT': {
      const val = String(cond.value ?? '');
      if (cond.operator === 'IS') {
        return Prisma.sql`(jsonb_typeof(m.custom_attributes -> ${key}) = 'string' AND (m.custom_attributes ->> ${key}) = ${val})`;
      }
      if (cond.operator === 'IS_NOT') {
        return Prisma.sql`(NOT (m.custom_attributes ? ${key}) OR m.custom_attributes -> ${key} = 'null'::jsonb OR (m.custom_attributes ->> ${key}) <> ${val})`;
      }
      return Prisma.sql`FALSE`;
    }

    case 'MULTI_SELECT': {
      const isArrayGuard = Prisma.sql`jsonb_typeof(m.custom_attributes -> ${key}) = 'array'`;
      if (cond.operator === 'CONTAINS') {
        const val = String(cond.value ?? '');
        return Prisma.sql`(${isArrayGuard} AND (m.custom_attributes -> ${key}) ? ${val})`;
      }
      const vals = Array.isArray(cond.value) ? cond.value.map(String) : [];
      if (cond.operator === 'CONTAINS_ANY') {
        return Prisma.sql`(${isArrayGuard} AND (m.custom_attributes -> ${key}) ?| ${vals}::text[])`;
      }
      if (cond.operator === 'CONTAINS_ALL') {
        return Prisma.sql`(${isArrayGuard} AND (m.custom_attributes -> ${key}) ?& ${vals}::text[])`;
      }
      return Prisma.sql`FALSE`;
    }
  }
}

export function buildMachinesFilterWhereSql(params: {
  companyId: string;
  includeArchived: boolean;
  search?: string | undefined;
  filterConfig?: MachineFilterConfig | undefined;
  definitions: readonly MachineAttributeDefinitionDto[];
  sqlFilters?: MachineEligibilitySqlFilters | undefined;
}): Prisma.Sql {
  const { companyId, includeArchived, search, filterConfig, definitions, sqlFilters } = params;
  const defByKey = new Map(definitions.map((d) => [d.key, d]));

  const clauses: Prisma.Sql[] = [Prisma.sql`m.company_id = ${companyId}::uuid`];

  if (!includeArchived) {
    clauses.push(Prisma.sql`m.archived_at IS NULL`);
  }

  if (search !== undefined && search.trim() !== '') {
    const pattern = `%${escapeLikePattern(search.trim())}%`;
    clauses.push(Prisma.sql`(
      m.machine_code ILIKE ${pattern} ESCAPE '\\'
      OR m.machine_name ILIKE ${pattern} ESCAPE '\\'
      OR m.manufacturer ILIKE ${pattern} ESCAPE '\\'
      OR m.model ILIKE ${pattern} ESCAPE '\\'
      OR m.shop_floor_bay ILIKE ${pattern} ESCAPE '\\'
      OR m.serial_number ILIKE ${pattern} ESCAPE '\\'
      OR m.controller_model ILIKE ${pattern} ESCAPE '\\'
    )`);
  }

  if (filterConfig && filterConfig.conditions.length > 0) {
    for (const cond of filterConfig.conditions) {
      if (cond.source === 'STANDARD') {
        clauses.push(buildStandardConditionSql(cond));
      } else {
        const def = defByKey.get(cond.field);
        clauses.push(buildCustomConditionSql(cond, def?.dataType));
      }
    }
  }

  if (sqlFilters) {
    if (sqlFilters.manufacturer) {
      const pattern = `%${escapeLikePattern(sqlFilters.manufacturer.trim())}%`;
      clauses.push(Prisma.sql`m.manufacturer ILIKE ${pattern} ESCAPE '\\'`);
    }
    if (sqlFilters.model) {
      const pattern = `%${escapeLikePattern(sqlFilters.model.trim())}%`;
      clauses.push(Prisma.sql`m.model ILIKE ${pattern} ESCAPE '\\'`);
    }
    if (sqlFilters.shopFloorBay) {
      const pattern = `%${escapeLikePattern(sqlFilters.shopFloorBay.trim())}%`;
      clauses.push(Prisma.sql`m.shop_floor_bay ILIKE ${pattern} ESCAPE '\\'`);
    }
    if (sqlFilters.preferredSubtype) {
      clauses.push(Prisma.sql`m.machine_subtype::text = ${sqlFilters.preferredSubtype}`);
    }
    if (sqlFilters.minXTravelMm !== undefined) {
      clauses.push(Prisma.sql`(m.x_travel_mm IS NOT NULL AND m.x_travel_mm >= ${sqlFilters.minXTravelMm})`);
    }
    if (sqlFilters.minYTravelMm !== undefined) {
      clauses.push(Prisma.sql`(m.y_travel_mm IS NOT NULL AND m.y_travel_mm >= ${sqlFilters.minYTravelMm})`);
    }
    if (sqlFilters.minZTravelMm !== undefined) {
      clauses.push(Prisma.sql`(m.z_travel_mm IS NOT NULL AND m.z_travel_mm >= ${sqlFilters.minZTravelMm})`);
    }
    if (sqlFilters.minTableLengthMm !== undefined) {
      clauses.push(Prisma.sql`(m.table_length_mm IS NOT NULL AND m.table_length_mm >= ${sqlFilters.minTableLengthMm})`);
    }
    if (sqlFilters.minTableWidthMm !== undefined) {
      clauses.push(Prisma.sql`(m.table_width_mm IS NOT NULL AND m.table_width_mm >= ${sqlFilters.minTableWidthMm})`);
    }
    if (sqlFilters.minMaxWorkpieceWeightKg !== undefined) {
      clauses.push(
        Prisma.sql`(m.max_workpiece_weight_kg IS NOT NULL AND m.max_workpiece_weight_kg >= ${sqlFilters.minMaxWorkpieceWeightKg})`,
      );
    }
    if (sqlFilters.minSpindleRpm !== undefined) {
      clauses.push(Prisma.sql`(m.max_spindle_rpm IS NOT NULL AND m.max_spindle_rpm >= ${sqlFilters.minSpindleRpm})`);
    }
    if (sqlFilters.minSpindlePowerKw !== undefined) {
      clauses.push(
        Prisma.sql`(m.spindle_power_kw IS NOT NULL AND m.spindle_power_kw >= ${sqlFilters.minSpindlePowerKw})`,
      );
    }
    if (sqlFilters.spindleTaper) {
      clauses.push(Prisma.sql`m.spindle_taper::text = ${sqlFilters.spindleTaper}`);
    }
    if (sqlFilters.controllerBrand) {
      clauses.push(Prisma.sql`m.controller_brand::text = ${sqlFilters.controllerBrand}`);
    }
    if (sqlFilters.operationalStatuses && sqlFilters.operationalStatuses.length > 0) {
      const statuses = [...sqlFilters.operationalStatuses];
      clauses.push(Prisma.sql`m.operational_status::text = ANY(${statuses}::text[])`);
    }
  }

  return Prisma.join(clauses, ' AND ');
}

export function buildMachinesOrderBySql(
  sortBy: MachineSortField,
  sortOrder: 'asc' | 'desc',
): Prisma.Sql {
  const col = MACHINE_SORT_SQL_COLUMNS[sortBy];
  const dir = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const nullsPlacement = sortOrder === 'asc' ? 'NULLS LAST' : 'NULLS LAST';
  return Prisma.raw(`${col} ${dir} ${nullsPlacement}, m.id ASC`);
}
