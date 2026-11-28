export const MACHINE_TYPES = [
  'VMC',
  'HMC',
  'CNC_MILLING',
  'CNC_LATHE',
  'WIRE_EDM',
  'EDM',
  'SURFACE_GRINDING',
  'CYLINDRICAL_GRINDING',
  'DRILLING',
  'BORING',
  'LASER_CUTTING',
  'OTHER',
] as const;

export type MachineType = (typeof MACHINE_TYPES)[number];

export const MACHINE_CATEGORIES = [
  'MILLING',
  'TURNING',
  'EDM',
  'GRINDING',
  'DRILLING',
  'BORING',
  'FABRICATION',
  'OTHER',
] as const;

export type MachineCategory = (typeof MACHINE_CATEGORIES)[number];

export const MACHINE_STATUS = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  UNDER_MAINTENANCE: 'UNDER_MAINTENANCE',
  BREAKDOWN: 'BREAKDOWN',
  DECOMMISSIONED: 'DECOMMISSIONED',
} as const;

export type MachineStatus = (typeof MACHINE_STATUS)[keyof typeof MACHINE_STATUS];

export const MACHINE_STATUSES = [
  MACHINE_STATUS.ACTIVE,
  MACHINE_STATUS.INACTIVE,
  MACHINE_STATUS.UNDER_MAINTENANCE,
  MACHINE_STATUS.BREAKDOWN,
  MACHINE_STATUS.DECOMMISSIONED,
] as const;

export const MACHINE_SORT_FIELDS = [
  'machineCode',
  'machineName',
  'machineType',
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

export interface MachineSpecificationsDto {
  schemaVersion: number;
  axes?: number | null;
  xTravelMm?: number | null;
  yTravelMm?: number | null;
  zTravelMm?: number | null;
  spindleMaxRpm?: number | null;
  tableSizeMm?: string | null;
  maxWorkpieceWeightKg?: number | null;
  controllerBrand?: string | null;
  controllerModel?: string | null;
  toolMagazineCapacity?: number | null;
  chuckSizeMm?: number | null;
  swingDiameterMm?: number | null;
  maxTurningLengthMm?: number | null;
  wireDiameterMm?: number | null;
  powerRatingKw?: number | null;
  coolantType?: string | null;
  notes?: string | null;
}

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
  machineType: MachineType;
  machineCategory: MachineCategory | null;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  locationName: string | null;
  specifications: MachineSpecificationsDto | null;
  status: MachineStatus;
  createdAt: Date;
}

export interface MachineDetailDto {
  id: string;
  companyId: string;
  machineCode: string;
  machineName: string;
  machineType: MachineType;
  machineCategory: MachineCategory | null;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  description: string | null;
  specifications: MachineSpecificationsDto | null;
  locationName: string | null;
  purchaseDate: string | null;
  installationDate: string | null;
  commissioningDate: string | null;
  warrantyStartDate: string | null;
  warrantyEndDate: string | null;
  purchaseReference: string | null;
  purchaseCost: string | null;
  currencyCode: string | null;
  status: MachineStatus;
  notes: string | null;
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
  previousStatus: MachineStatus | null;
  newStatus: MachineStatus;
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
