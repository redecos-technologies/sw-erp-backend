export const MACHINE_ATTRIBUTE_DATA_TYPES = [
  'TEXT',
  'NUMBER',
  'DECIMAL',
  'BOOLEAN',
  'DATE',
  'SINGLE_SELECT',
  'MULTI_SELECT',
] as const;

export type MachineAttributeDataType = (typeof MACHINE_ATTRIBUTE_DATA_TYPES)[number];

export interface MachineAttributeOption {
  value: string;
  label: string;
  isActive: boolean;
}

export interface MachineAttributeValidationRules {
  min?: number | null | undefined;
  max?: number | null | undefined;
  decimalPrecision?: number | null | undefined;
  maxLength?: number | null | undefined;
}

export interface MachineAttributeDefinitionDto {
  id: string;
  companyId: string;
  label: string;
  key: string;
  description: string | null;
  dataType: MachineAttributeDataType;
  unit: string | null;
  isRequired: boolean;
  defaultValue: unknown;
  options: MachineAttributeOption[] | null;
  validationRules: MachineAttributeValidationRules | null;
  isSearchable: boolean;
  isFilterable: boolean;
  isVisible: boolean;
  isActive: boolean;
  displayOrder: number;
  usageCount: number;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type MachineCustomAttributesMap = Record<string, unknown>;

/**
 * Standardized Machine columns (both snake_case and normalized lowercase camelCase)
 * plus system metadata keys that custom attribute keys may never collide with.
 */
export const RESERVED_MACHINE_ATTRIBUTE_KEYS = new Set<string>([
  'id',
  'company_id',
  'companyid',
  'machine_code',
  'machinecode',
  'machine_name',
  'machinename',
  'machine_subtype',
  'machinesubtype',
  'manufacturer',
  'model',
  'shop_floor_bay',
  'shopfloorbay',
  'operational_status',
  'operationalstatus',
  'axes_configuration',
  'axesconfiguration',
  'x_travel_mm',
  'xtravelmm',
  'y_travel_mm',
  'ytravelmm',
  'z_travel_mm',
  'ztravelmm',
  'table_length_mm',
  'tablelengthmm',
  'table_width_mm',
  'tablewidthmm',
  'max_workpiece_weight_kg',
  'maxworkpieceweightkg',
  'max_spindle_rpm',
  'maxspindlerpm',
  'spindle_power_kw',
  'spindlepowerkw',
  'spindle_taper',
  'spindletaper',
  'atc_capacity',
  'atccapacity',
  'coolant_types',
  'coolanttypes',
  'controller_brand',
  'controllerbrand',
  'controller_model',
  'controllermodel',
  'hourly_rate',
  'hourlyrate',
  'serial_number',
  'serialnumber',
  'purchase_date',
  'purchasedate',
  'install_date',
  'installdate',
  'warranty_start',
  'warrantystart',
  'warranty_end',
  'warrantyend',
  'purchase_cost',
  'purchasecost',
  'currency_code',
  'currencycode',
  'notes',
  'spec_incomplete',
  'specincomplete',
  'archived_at',
  'archivedat',
  'custom_attributes',
  'customattributes',
  'created_by_id',
  'createdbyid',
  'updated_by_id',
  'updatedbyid',
  'created_at',
  'createdat',
  'updated_at',
  'updatedat',
]);
