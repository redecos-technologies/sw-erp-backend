import type { MachineAttributeDataType } from '../machine-attributes/machine-attributes.types.js';
import {
  MACHINE_AXES_CONFIGURATIONS,
  MACHINE_CONTROLLER_BRANDS,
  MACHINE_COOLANT_TYPES,
  MACHINE_OPERATIONAL_STATUSES,
  MACHINE_SPINDLE_TAPERS,
  MACHINE_SUBTYPES,
  type MachineControllerBrand,
  type MachineOperationalStatus,
  type MachineSpindleTaper,
  type MachineSubType,
} from '../machines/machines.types.js';

export const MACHINE_FILTER_SOURCES = ['STANDARD', 'CUSTOM'] as const;
export type MachineFilterSource = (typeof MACHINE_FILTER_SOURCES)[number];

export const MACHINE_FILTER_LOGIC_VALUES = ['AND'] as const;
export type MachineFilterLogic = (typeof MACHINE_FILTER_LOGIC_VALUES)[number];

export const MACHINE_FILTER_OPERATORS = [
  // TEXT
  'EQUALS',
  'NOT_EQUALS',
  'CONTAINS',
  'NOT_CONTAINS',
  'STARTS_WITH',
  // NUMBER / DECIMAL
  'GT',
  'LT',
  'GTE',
  'LTE',
  'BETWEEN',
  // BOOLEAN
  'IS_TRUE',
  'IS_FALSE',
  // DATE
  'BEFORE',
  'AFTER',
  // SINGLE_SELECT
  'IS',
  'IS_NOT',
  // MULTI_SELECT (CONTAINS is shared with TEXT; CONTAINS_ANY / CONTAINS_ALL below)
  'CONTAINS_ANY',
  'CONTAINS_ALL',
] as const;

export type MachineFilterOperator = (typeof MACHINE_FILTER_OPERATORS)[number];

export const OPERATORS_BY_DATA_TYPE: Record<
  MachineAttributeDataType,
  readonly MachineFilterOperator[]
> = {
  TEXT: ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'NOT_CONTAINS', 'STARTS_WITH'],
  NUMBER: ['EQUALS', 'GT', 'LT', 'GTE', 'LTE', 'BETWEEN'],
  DECIMAL: ['EQUALS', 'GT', 'LT', 'GTE', 'LTE', 'BETWEEN'],
  BOOLEAN: ['IS_TRUE', 'IS_FALSE'],
  DATE: ['BEFORE', 'AFTER', 'BETWEEN'],
  SINGLE_SELECT: ['IS', 'IS_NOT'],
  MULTI_SELECT: ['CONTAINS', 'CONTAINS_ANY', 'CONTAINS_ALL'],
};

export interface StandardMachineFilterFieldMeta {
  field: string;
  label: string;
  dataType: MachineAttributeDataType;
  sqlColumn: string;
  isEnumText?: boolean;
  isEnumArray?: boolean;
  enumName?: string;
  unit?: string;
  options?: readonly { value: string; label: string }[];
}

export const STANDARD_MACHINE_FILTER_FIELDS: readonly StandardMachineFilterFieldMeta[] = [
  { field: 'machineCode', label: 'Machine Code', dataType: 'TEXT', sqlColumn: 'm.machine_code' },
  { field: 'machineName', label: 'Machine Name', dataType: 'TEXT', sqlColumn: 'm.machine_name' },
  {
    field: 'machineSubtype',
    label: 'Machine Subtype',
    dataType: 'SINGLE_SELECT',
    sqlColumn: 'm.machine_subtype',
    isEnumText: true,
    options: MACHINE_SUBTYPES.map((v) => ({ value: v, label: v })),
  },
  { field: 'manufacturer', label: 'Manufacturer', dataType: 'TEXT', sqlColumn: 'm.manufacturer' },
  { field: 'model', label: 'Model', dataType: 'TEXT', sqlColumn: 'm.model' },
  { field: 'shopFloorBay', label: 'Shop-Floor Bay', dataType: 'TEXT', sqlColumn: 'm.shop_floor_bay' },
  {
    field: 'operationalStatus',
    label: 'Operational Status',
    dataType: 'SINGLE_SELECT',
    sqlColumn: 'm.operational_status',
    isEnumText: true,
    options: MACHINE_OPERATIONAL_STATUSES.map((v) => ({ value: v, label: v })),
  },
  {
    field: 'axesConfiguration',
    label: 'Axes Configuration',
    dataType: 'SINGLE_SELECT',
    sqlColumn: 'm.axes_configuration',
    isEnumText: true,
    options: MACHINE_AXES_CONFIGURATIONS.map((v) => ({ value: v, label: v })),
  },
  {
    field: 'xTravelMm',
    label: 'X Travel',
    dataType: 'NUMBER',
    sqlColumn: 'm.x_travel_mm',
    unit: 'mm',
  },
  {
    field: 'yTravelMm',
    label: 'Y Travel',
    dataType: 'NUMBER',
    sqlColumn: 'm.y_travel_mm',
    unit: 'mm',
  },
  {
    field: 'zTravelMm',
    label: 'Z Travel',
    dataType: 'NUMBER',
    sqlColumn: 'm.z_travel_mm',
    unit: 'mm',
  },
  {
    field: 'tableLengthMm',
    label: 'Table Length',
    dataType: 'NUMBER',
    sqlColumn: 'm.table_length_mm',
    unit: 'mm',
  },
  {
    field: 'tableWidthMm',
    label: 'Table Width',
    dataType: 'NUMBER',
    sqlColumn: 'm.table_width_mm',
    unit: 'mm',
  },
  {
    field: 'maxWorkpieceWeightKg',
    label: 'Maximum Workpiece Weight',
    dataType: 'NUMBER',
    sqlColumn: 'm.max_workpiece_weight_kg',
    unit: 'kg',
  },
  {
    field: 'maxSpindleRpm',
    label: 'Maximum Spindle RPM',
    dataType: 'NUMBER',
    sqlColumn: 'm.max_spindle_rpm',
    unit: 'RPM',
  },
  {
    field: 'spindlePowerKw',
    label: 'Spindle Power',
    dataType: 'DECIMAL',
    sqlColumn: 'm.spindle_power_kw',
    unit: 'kW',
  },
  {
    field: 'spindleTaper',
    label: 'Spindle Taper',
    dataType: 'SINGLE_SELECT',
    sqlColumn: 'm.spindle_taper',
    isEnumText: true,
    options: MACHINE_SPINDLE_TAPERS.map((v) => ({ value: v, label: v })),
  },
  {
    field: 'atcCapacity',
    label: 'ATC Capacity',
    dataType: 'NUMBER',
    sqlColumn: 'm.atc_capacity',
    unit: 'pockets',
  },
  {
    field: 'coolantTypes',
    label: 'Coolant Types',
    dataType: 'MULTI_SELECT',
    sqlColumn: 'm.coolant_types',
    isEnumArray: true,
    enumName: 'machine_coolant_type',
    options: MACHINE_COOLANT_TYPES.map((v) => ({ value: v, label: v })),
  },
  {
    field: 'controllerBrand',
    label: 'Controller Brand',
    dataType: 'SINGLE_SELECT',
    sqlColumn: 'm.controller_brand',
    isEnumText: true,
    options: MACHINE_CONTROLLER_BRANDS.map((v) => ({ value: v, label: v })),
  },
  {
    field: 'controllerModel',
    label: 'Controller Model',
    dataType: 'TEXT',
    sqlColumn: 'm.controller_model',
  },
  {
    field: 'hourlyRate',
    label: 'Hourly Rate',
    dataType: 'DECIMAL',
    sqlColumn: 'm.hourly_rate',
    unit: 'INR/hr',
  },
] as const;

export const STANDARD_MACHINE_FILTER_FIELD_MAP = new Map<string, StandardMachineFilterFieldMeta>(
  STANDARD_MACHINE_FILTER_FIELDS.map((f) => [f.field, f]),
);

export interface MachineFilterCondition {
  source: MachineFilterSource;
  field: string;
  operator: MachineFilterOperator;
  value?: unknown;
}

export interface MachineFilterConfig {
  logic: MachineFilterLogic;
  conditions: MachineFilterCondition[];
}

export interface MachineFilterWarning {
  field: string;
  label: string;
  reason: 'INACTIVE_ATTRIBUTE' | 'NON_FILTERABLE_ATTRIBUTE' | 'MISSING_ATTRIBUTE';
  message: string;
}

export interface MachineFilterSetDto {
  id: string;
  companyId: string;
  name: string;
  description: string | null;
  filterConfig: MachineFilterConfig;
  warnings: MachineFilterWarning[];
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MachineEligibilitySqlFilters {
  manufacturer?: string | undefined;
  model?: string | undefined;
  shopFloorBay?: string | undefined;
  preferredSubtype?: MachineSubType | undefined;
  minXTravelMm?: number | undefined;
  minYTravelMm?: number | undefined;
  minZTravelMm?: number | undefined;
  minTableLengthMm?: number | undefined;
  minTableWidthMm?: number | undefined;
  minMaxWorkpieceWeightKg?: number | undefined;
  minSpindleRpm?: number | undefined;
  minSpindlePowerKw?: number | undefined;
  spindleTaper?: MachineSpindleTaper | undefined;
  controllerBrand?: MachineControllerBrand | undefined;
  operationalStatuses?: readonly MachineOperationalStatus[] | undefined;
}
