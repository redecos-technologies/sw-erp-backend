export const MACHINE_SUBTYPES = [
  'VMC',
  'HMC',
  'FIVE_AXIS_MACHINING_CENTER',
  'GANTRY_DOUBLE_COLUMN',
] as const;

export type MachineSubType = (typeof MACHINE_SUBTYPES)[number];

export const MACHINE_OPERATIONAL_STATUS = {
  ACTIVE: 'ACTIVE',
  MAINTENANCE: 'MAINTENANCE',
  BREAKDOWN: 'BREAKDOWN',
} as const;

export type MachineOperationalStatus =
  (typeof MACHINE_OPERATIONAL_STATUS)[keyof typeof MACHINE_OPERATIONAL_STATUS];

export const MACHINE_OPERATIONAL_STATUSES = [
  MACHINE_OPERATIONAL_STATUS.ACTIVE,
  MACHINE_OPERATIONAL_STATUS.MAINTENANCE,
  MACHINE_OPERATIONAL_STATUS.BREAKDOWN,
] as const;

export const MACHINE_AXES_CONFIGURATIONS = [
  'THREE_AXIS',
  'THREE_PLUS_ONE',
  'FIVE_AXIS_SIMULTANEOUS',
] as const;

export type MachineAxesConfiguration = (typeof MACHINE_AXES_CONFIGURATIONS)[number];

export const MACHINE_SPINDLE_TAPERS = [
  'BT30',
  'BT40',
  'BT50',
  'HSK_A63',
  'HSK_A100',
  'HSK_E40',
  'CAT40',
  'ISO30',
] as const;

export type MachineSpindleTaper = (typeof MACHINE_SPINDLE_TAPERS)[number];

export const MACHINE_COOLANT_TYPES = [
  'FLOOD',
  'THROUGH_SPINDLE_TSC',
  'AIR_BLAST',
  'MQL_MIST',
] as const;

export type MachineCoolantType = (typeof MACHINE_COOLANT_TYPES)[number];

export const MACHINE_CONTROLLER_BRANDS = [
  'FANUC',
  'SIEMENS',
  'MITSUBISHI',
  'HAAS',
  'HEIDENHAIN',
  'BROTHER',
  'OTHER',
] as const;

export type MachineControllerBrand = (typeof MACHINE_CONTROLLER_BRANDS)[number];

export const MACHINE_SORT_FIELDS = [
  'machineCode',
  'machineName',
  'machineSubtype',
  'axesConfiguration',
  'maxSpindleRpm',
  'spindlePowerKw',
  'hourlyRate',
  'operationalStatus',
  'createdAt',
  'updatedAt',
] as const;

export type MachineSortField = (typeof MACHINE_SORT_FIELDS)[number];

export const MAINTENANCE_TYPES = [
  'PREVENTIVE',
  'BREAKDOWN',
  'REPAIR',
  'INSPECTION',
  'OTHER',
] as const;

export type MaintenanceType = (typeof MAINTENANCE_TYPES)[number];

export const MAINTENANCE_STATUS = {
  OPEN: 'OPEN',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

export type MaintenanceStatus = (typeof MAINTENANCE_STATUS)[keyof typeof MAINTENANCE_STATUS];

export const MAINTENANCE_STATUSES = [
  MAINTENANCE_STATUS.OPEN,
  MAINTENANCE_STATUS.IN_PROGRESS,
  MAINTENANCE_STATUS.COMPLETED,
  MAINTENANCE_STATUS.CANCELLED,
] as const;

export interface MachineMaintenanceSummaryDto {
  totalRecords: number;
  openCount: number;
  inProgressCount: number;
  completedCount: number;
  latestReportedAt: Date | null;
}

export interface MachineListItemDto {
  id: string;
  machineCode: string;
  machineName: string;
  machineSubtype: MachineSubType | null;
  manufacturer: string | null;
  model: string | null;
  shopFloorBay: string | null;
  operationalStatus: MachineOperationalStatus;
  axesConfiguration: MachineAxesConfiguration | null;
  xTravelMm: number | null;
  yTravelMm: number | null;
  zTravelMm: number | null;
  tableLengthMm: number | null;
  tableWidthMm: number | null;
  maxWorkpieceWeightKg: number | null;
  maxSpindleRpm: number | null;
  spindlePowerKw: string | null;
  spindleTaper: MachineSpindleTaper | null;
  atcCapacity: number | null;
  coolantTypes: MachineCoolantType[];
  controllerBrand: MachineControllerBrand | null;
  controllerModel: string | null;
  hourlyRate: string | null;
  serialNumber: string | null;
  customAttributes: Record<string, unknown>;
  specIncomplete: boolean;
  archivedAt: Date | null;
  createdAt: Date;
}

export interface MachineDetailDto {
  id: string;
  companyId: string;
  // Group 1: Identity & Status
  machineCode: string;
  machineName: string;
  machineSubtype: MachineSubType | null;
  manufacturer: string | null;
  model: string | null;
  shopFloorBay: string | null;
  operationalStatus: MachineOperationalStatus;
  // Group 2: Kinematics & Envelope
  axesConfiguration: MachineAxesConfiguration | null;
  xTravelMm: number | null;
  yTravelMm: number | null;
  zTravelMm: number | null;
  tableLengthMm: number | null;
  tableWidthMm: number | null;
  maxWorkpieceWeightKg: number | null;
  // Group 3: Spindle, Tooling & Control
  maxSpindleRpm: number | null;
  spindlePowerKw: string | null;
  spindleTaper: MachineSpindleTaper | null;
  atcCapacity: number | null;
  coolantTypes: MachineCoolantType[];
  controllerBrand: MachineControllerBrand | null;
  controllerModel: string | null;
  // Group 4: Commercial Costing
  hourlyRate: string | null;
  // Group 5: Asset & Admin
  serialNumber: string | null;
  purchaseDate: string | null;
  installDate: string | null;
  warrantyStart: string | null;
  warrantyEnd: string | null;
  purchaseCost: string | null;
  currencyCode: string | null;
  notes: string | null;
  // Group 6: Hybrid Custom Attributes
  customAttributes: Record<string, unknown>;
  // Lifecycle & audit metadata
  specIncomplete: boolean;
  archivedAt: Date | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
  maintenanceSummary?: MachineMaintenanceSummaryDto;
}

export interface MachineStatusHistoryDto {
  id: string;
  companyId: string;
  machineId: string;
  previousStatus: MachineOperationalStatus | null;
  newStatus: MachineOperationalStatus;
  reason: string | null;
  notes: string | null;
  changedById: string | null;
  changedAt: Date;
}

export interface MachineMaintenanceDto {
  id: string;
  companyId: string;
  machineId: string;
  maintenanceType: MaintenanceType;
  title: string;
  description: string | null;
  reportedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  reportedById: string | null;
  updatedById: string | null;
  downtimeMinutes: number | null;
  cost: string | null;
  currencyCode: string | null;
  nextMaintenanceDate: string | null;
  status: MaintenanceStatus;
  resolutionNotes: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MachinePagination {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface ListMachinesResult {
  items: MachineListItemDto[];
  pagination: MachinePagination;
}

export interface ListMachineStatusHistoryResult {
  items: MachineStatusHistoryDto[];
  pagination: MachinePagination;
}

export interface ListMachineMaintenanceResult {
  items: MachineMaintenanceDto[];
  pagination: MachinePagination;
}
