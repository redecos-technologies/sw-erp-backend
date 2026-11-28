export const TOOL_SUB_TYPES = [
  'END_MILL',
  'FACE_MILL',
  'BALL_NOSE',
  'DRILL',
  'REAMER',
  'TAP',
  'BORING_BAR',
  'TURNING_INSERT',
  'MILLING_INSERT',
  'THREADING_TOOL',
  'CHAMFER_MILL',
  'OTHER',
] as const;

export type ToolSubType = (typeof TOOL_SUB_TYPES)[number];

export const TOOL_SUBSTRATES = [
  'CARBIDE',
  'HSS',
  'COBALT_HSS',
  'CERMET',
  'CERAMIC',
  'CBN',
  'PCD',
  'OTHER',
] as const;

export type ToolSubstrate = (typeof TOOL_SUBSTRATES)[number];

export const TOOL_COATINGS = [
  'UNCOATED',
  'TIN',
  'TICN',
  'TIALN',
  'ALTIN',
  'ALCRN',
  'DLC',
  'DIAMOND',
  'OTHER',
] as const;

export type ToolCoating = (typeof TOOL_COATINGS)[number];

export const TOOL_COOLANT_OPTIONS = [
  'YES',
  'NO',
  'THROUGH_SPINDLE',
  'FLOOD',
  'MIST',
] as const;

export type ToolCoolant = (typeof TOOL_COOLANT_OPTIONS)[number];

export const ISO_GROUPS = ['P', 'M', 'K', 'N', 'S', 'H'] as const;

export type IsoGroup = (typeof ISO_GROUPS)[number];

export const TOOL_CONDITIONS = [
  'NEW',
  'USED',
  'RESHARPENED',
  'REFURBISHED',
  'DAMAGED',
] as const;

export type ToolCondition = (typeof TOOL_CONDITIONS)[number];

export const TOOL_CONDITION = {
  NEW: 'NEW',
  USED: 'USED',
  RESHARPENED: 'RESHARPENED',
  REFURBISHED: 'REFURBISHED',
  DAMAGED: 'DAMAGED',
} as const;

export const TOOL_STATUSES = [
  'AVAILABLE',
  'IN_USE',
  'UNDER_RESHARPENING',
  'DAMAGED',
  'RETIRED',
  'LOST',
] as const;

export type ToolStatus = (typeof TOOL_STATUSES)[number];

export const TOOL_STATUS = {
  AVAILABLE: 'AVAILABLE',
  IN_USE: 'IN_USE',
  UNDER_RESHARPENING: 'UNDER_RESHARPENING',
  DAMAGED: 'DAMAGED',
  RETIRED: 'RETIRED',
  LOST: 'LOST',
} as const;

export const TOOL_SORT_FIELDS = [
  'toolCode',
  'toolName',
  'subType',
  'remainingLifeHours',
  'toolCondition',
  'status',
  'createdAt',
  'updatedAt',
] as const;

export type ToolSortField = (typeof TOOL_SORT_FIELDS)[number];

export const TOOL_LIFE_STATUS_FILTERS = ['ALL', 'LOW', 'EXHAUSTED'] as const;

export type ToolLifeStatusFilter = (typeof TOOL_LIFE_STATUS_FILTERS)[number];

export type ComputedLifeStatus = 'HEALTHY' | 'LOW' | 'EXHAUSTED';

export const TOOL_HISTORY_EVENT_TYPES = [
  'REGISTRATION',
  'CONSUMPTION',
  'ADJUSTMENT',
  'RESET',
  'CONDITION_CHANGE',
  'STATUS_CHANGE',
  'RESHARPENING',
  'REFURBISHMENT',
  'RETIREMENT',
  'ALLOCATION',
  'RELEASE',
] as const;

export type ToolHistoryEventType = (typeof TOOL_HISTORY_EVENT_TYPES)[number];

export const TOOL_ADJUSTMENT_TYPES = ['INCREASE', 'DECREASE', 'SET'] as const;

export type ToolAdjustmentType = (typeof TOOL_ADJUSTMENT_TYPES)[number];

export const TOOL_SERVICE_TYPES = ['RESHARPENING', 'REFURBISHMENT'] as const;

export type ToolServiceType = (typeof TOOL_SERVICE_TYPES)[number];

export interface ToolDto {
  id: string;
  companyId: string;
  toolCode: string;
  toolName: string;
  serialNumber: string | null;
  subType: ToolSubType;
  d1Mm: string | null;
  rMm: string | null;
  flutes: number | null;
  apMaxMm: string | null;
  lReachMm: string | null;
  d2ShankMm: string | null;
  oalMm: string | null;
  substrate: ToolSubstrate | null;
  coating: ToolCoating | null;
  helixDeg: string | null;
  coolant: ToolCoolant | null;
  isoGroups: IsoGroup[] | null;
  remainingLifeHours: string;
  lifeStatus: ComputedLifeStatus;
  toolCondition: ToolCondition;
  status: ToolStatus;
  createdBy: string | null;
  updatedBy: string | null;
  notes: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ToolListItemDto {
  id: string;
  toolCode: string;
  toolName: string;
  serialNumber: string | null;
  subType: ToolSubType;
  d1Mm: string | null;
  rMm: string | null;
  flutes: number | null;
  apMaxMm: string | null;
  lReachMm: string | null;
  d2ShankMm: string | null;
  oalMm: string | null;
  substrate: ToolSubstrate | null;
  coating: ToolCoating | null;
  coolant: ToolCoolant | null;
  isoGroups: IsoGroup[] | null;
  remainingLifeHours: string;
  lifeStatus: ComputedLifeStatus;
  toolCondition: ToolCondition;
  status: ToolStatus;
  createdAt: Date;
}

export interface ToolHistoryDto {
  id: string;
  companyId: string;
  toolId: string;
  toolAllocationId: string | null;
  eventType: ToolHistoryEventType;
  eventDate: Date;
  actualUsageHours: string | null;
  remainingLifeBefore: string | null;
  remainingLifeAfter: string | null;
  employeeId: string | null;
  performedByEmployeeId: string | null;
  conditionBefore: ToolCondition | null;
  conditionAfter: ToolCondition | null;
  statusBefore: ToolStatus | null;
  statusAfter: ToolStatus | null;
  serviceProvider: string | null;
  cost: string | null;
  currencyCode: string | null;
  reference: string | null;
  sourceId: string | null;
  remarks: string | null;
  createdAt: Date;
}

export interface ToolPagination {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface ListToolsResult {
  items: ToolListItemDto[];
  pagination: ToolPagination;
}

export interface ListToolHistoryResult {
  items: ToolHistoryDto[];
  pagination: ToolPagination;
}
