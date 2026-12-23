import type {
  MachineAxesConfiguration,
  MachineControllerBrand,
  MachineCoolantType,
  MachineOperationalStatus,
  MachineSpindleTaper,
  MachineSubType,
} from '../machines/machines.types.js';
import type { Iso513MaterialGroup, SurfaceFinishRequirement } from '../machines/planner-reference.js';
import type {
  ComputedLifeStatus,
  IsoGroup,
  ToolCoating,
  ToolCondition,
  ToolCoolant,
  ToolStatus,
  ToolSubType,
  ToolSubstrate,
} from '../tools/tools.types.js';
import type { WorkOrderPriority, WorkOrderUnitOfMeasure } from '../work-orders/work-orders.types.js';

export const PRODUCTION_PLAN_STATUSES = [
  'DRAFT',
  'RELEASED',
  'REVISION_IN_PROGRESS',
  'CANCELLED',
] as const;
export type ProductionPlanStatus = (typeof PRODUCTION_PLAN_STATUSES)[number];

export const PLAN_QUEUE_STATUSES = [
  'ALL',
  'UNPLANNED',
  ...PRODUCTION_PLAN_STATUSES,
] as const;
export type PlanQueueStatusFilter = (typeof PLAN_QUEUE_STATUSES)[number];

export const PLAN_REVISION_STATUSES = [
  'DRAFT',
  'RELEASED',
  'SUPERSEDED',
  'CANCELLED',
] as const;
export type PlanRevisionStatus = (typeof PLAN_REVISION_STATUSES)[number];

export const STOCK_FORMS = [
  'BAR',
  'PLATE',
  'BLOCK',
  'BILLET',
  'FORGING',
  'CASTING',
  'OTHER',
] as const;
export type StockForm = (typeof STOCK_FORMS)[number];

export const OPERATION_CATEGORIES = ['CNC_MACHINING', 'NON_CNC_MANUAL'] as const;
export type OperationCategory = (typeof OPERATION_CATEGORIES)[number];

export const PRODUCTION_OPERATION_STATUSES = [
  'DRAFT',
  'READY',
  'RELEASED',
  'CANCELLED',
] as const;
export type ProductionOperationStatus = (typeof PRODUCTION_OPERATION_STATUSES)[number];

export const ATTACHMENT_TYPES = [
  'DRAWING',
  'SETUP_SHEET',
  'CAM_PROGRAM',
  'TOOL_LIST',
  'FIXTURE_PHOTO',
  'OTHER',
] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];

export const PRODUCTION_BATCH_TYPES = ['STANDARD', 'REWORK'] as const;
export type ProductionBatchType = (typeof PRODUCTION_BATCH_TYPES)[number];

export const PRODUCTION_BATCH_STATUSES = [
  'PLANNED',
  'RELEASED_TO_FLOOR',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
] as const;
export type ProductionBatchStatus = (typeof PRODUCTION_BATCH_STATUSES)[number];

export const PRODUCTION_PLAN_AUDIT_EVENT_TYPES = [
  'PLAN_CREATED',
  'REVISION_CREATED',
  'PLAN_RELEASED',
  'REVISION_SUPERSEDED',
  'PLAN_CANCELLED',
  'BATCH_CREATED',
  'QUANTITY_INCREASED',
] as const;
export type ProductionPlanAuditEventType = (typeof PRODUCTION_PLAN_AUDIT_EVENT_TYPES)[number];

export const PLAN_QUEUE_SORT_FIELDS = [
  'dueDate',
  'priority',
  'partNumber',
  'workOrderNumber',
  'createdAt',
] as const;
export type PlanQueueSortField = (typeof PLAN_QUEUE_SORT_FIELDS)[number];

export const PLAN_LIST_SORT_FIELDS = [
  'planNumber',
  'status',
  'createdAt',
  'updatedAt',
] as const;
export type PlanListSortField = (typeof PLAN_LIST_SORT_FIELDS)[number];

export interface PlanningPartSummaryDto {
  id: string;
  workOrderId: string;
  workOrderNumber: string;
  workOrderStatus: string;
  workOrderTitle: string | null;
  workOrderOrderDate: string;
  workOrderDueDate: string | null;
  positionNumber: number;
  partNumber: string;
  partName: string | null;
  drawingNumber: string | null;
  drawingRevision: string | null;
  material: string;
  requiredQuantity: string;
  unitOfMeasure: WorkOrderUnitOfMeasure;
  priority: WorkOrderPriority;
  dueDate: string;
  technicalNotes: string | null;
}

export interface PlanningQueueItemDto {
  workOrderPart: PlanningPartSummaryDto;
  planningStatus: 'UNPLANNED' | ProductionPlanStatus;
  productionPlanId: string | null;
  planNumber: string | null;
  currentRevisionNumber: number | null;
  activeReleasedRevisionNumber: number | null;
  plannedQuantity: string | null;
  committedBatchQuantity: string;
  remainingUncommittedQuantity: string | null;
  isOverdue: boolean;
}

export interface PlanningSummaryDto {
  totalActiveReleasedParts: number;
  awaitingPlanningCount: number;
  draftCount: number;
  releasedCount: number;
  revisionInProgressCount: number;
  cancelledCount: number;
  overdueAwaitingPlanningCount: number;
}

export interface AssignedMachineSummaryDto {
  id: string;
  machineCode: string;
  machineName: string;
  machineSubtype: MachineSubType | null;
  shopFloorBay: string | null;
  operationalStatus: MachineOperationalStatus;
  axesConfiguration: MachineAxesConfiguration | null;
  xTravelMm: number | null;
  yTravelMm: number | null;
  zTravelMm: number | null;
  maxWorkpieceWeightKg: number | null;
  maxSpindleRpm: number | null;
  spindleTaper: MachineSpindleTaper | null;
  atcCapacity: number | null;
  coolantTypes: MachineCoolantType[];
  controllerBrand: MachineControllerBrand | null;
  archivedAt: Date | null;
}

export interface PreferredToolSummaryDto {
  id: string;
  toolCode: string;
  toolName: string;
  subType: ToolSubType;
  d1Mm: string | null;
  lReachMm: string | null;
  remainingLifeHours: string;
  lifeStatus: ComputedLifeStatus;
  toolCondition: ToolCondition;
  status: ToolStatus;
  archivedAt: Date | null;
}

export interface OperationToolRequirementDto {
  id: string;
  companyId: string;
  productionOperationId: string;
  sequenceOrder: number;
  pocketNumber: string | null;
  isRequired: boolean;
  toolSubType: ToolSubType;
  d1Mm: string | null;
  rMm: string | null;
  flutes: number | null;
  minApMaxMm: string | null;
  minLReachMm: string | null;
  d2ShankMm: string | null;
  minOalMm: string | null;
  substrate: ToolSubstrate | null;
  coating: ToolCoating | null;
  coolant: ToolCoolant | null;
  isoGroups: IsoGroup[] | null;
  estimatedCuttingMinutes: string | null;
  technicalNotes: string | null;
  preferredToolId: string | null;
  preferredTool: PreferredToolSummaryDto | null;
  availableMatchingToolsCount?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface OperationAttachmentDto {
  id: string;
  companyId: string;
  productionOperationId: string;
  attachmentType: AttachmentType;
  fileName: string;
  mimeType: string;
  fileSizeBytes: string;
  storageProvider: string;
  storageBucket: string;
  storageKey: string;
  checksumSha256: string | null;
  uploadStatus: string;
  notes: string | null;
  uploadedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductionOperationDto {
  id: string;
  companyId: string;
  planRevisionId: string;
  sequenceOrder: number;
  operationNumber: string;
  operationName: string;
  operationCategory: OperationCategory;
  description: string | null;
  technicalInstructions: string | null;
  assignedMachineId: string | null;
  assignedMachine: AssignedMachineSummaryDto | null;
  maintenanceWarningAcknowledged: boolean;
  maintenanceAckNotes: string | null;
  workpieceLengthMm: string | null;
  workpieceWidthMm: string | null;
  workpieceHeightMm: string | null;
  workpieceWeightKg: string | null;
  estimatedSetupMinutes: string;
  estimatedCycleMinutesPerPiece: string;
  cncProgramNumber: string | null;
  cncProgramRevision: string | null;
  cncProgramReference: string | null;
  status: ProductionOperationStatus;
  toolRequirements: OperationToolRequirementDto[];
  attachments: OperationAttachmentDto[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PlanRevisionSummaryDto {
  id: string;
  productionPlanId: string;
  revisionNumber: number;
  status: PlanRevisionStatus;
  plannedQuantity: string;
  quantityIncreaseReason: string | null;
  stockForm: StockForm | null;
  stockLengthMm: string | null;
  stockWidthMm: string | null;
  stockHeightMm: string | null;
  stockWeightKg: string | null;
  stockNotes: string | null;
  supersedesRevisionId: string | null;
  changeReason: string | null;
  notes: string | null;
  releasedById: string | null;
  releasedAt: Date | null;
  cancelledById: string | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  operationCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlanRevisionDetailDto extends PlanRevisionSummaryDto {
  companyId: string;
  totalEstimatedSetupMinutes: string;
  totalEstimatedCycleMinutesPerPiece: string;
  operations: ProductionOperationDto[];
}

export interface ProductionBatchDto {
  id: string;
  companyId: string;
  batchNumber: string;
  workOrderPartId: string;
  productionPlanId: string;
  planRevisionId: string;
  planRevisionNumber: number;
  parentBatchId: string | null;
  batchQuantity: string;
  goodQuantity: string;
  rejectedQuantity: string;
  reworkQuantity: string;
  scrapQuantity: string;
  batchType: ProductionBatchType;
  status: ProductionBatchStatus;
  notes: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductionPlanAuditEventDto {
  id: string;
  productionPlanId: string;
  planRevisionId: string | null;
  eventType: ProductionPlanAuditEventType;
  previousStatus: string | null;
  newStatus: string | null;
  actorUserId: string | null;
  remarks: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export interface ProductionPlanListItemDto {
  id: string;
  planNumber: string;
  workOrderPartId: string;
  workOrderPart: PlanningPartSummaryDto;
  status: ProductionPlanStatus;
  currentRevisionId: string | null;
  activeReleasedRevisionId: string | null;
  currentRevisionNumber: number | null;
  activeReleasedRevisionNumber: number | null;
  plannedQuantity: string | null;
  committedBatchQuantity: string;
  remainingUncommittedQuantity: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductionPlanDetailDto {
  id: string;
  companyId: string;
  planNumber: string;
  workOrderPartId: string;
  workOrderPart: PlanningPartSummaryDto;
  status: ProductionPlanStatus;
  currentRevisionId: string | null;
  activeReleasedRevisionId: string | null;
  currentRevision: PlanRevisionDetailDto | null;
  activeReleasedRevision: PlanRevisionDetailDto | null;
  revisions: PlanRevisionSummaryDto[];
  batches: ProductionBatchDto[];
  committedBatchQuantity: string;
  remainingUncommittedQuantity: string | null;
  auditEvents: ProductionPlanAuditEventDto[];
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlanValidationIssue {
  code: string;
  severity: 'ERROR' | 'WARNING';
  scope: 'PLAN' | 'REVISION' | 'OPERATION' | 'MACHINE' | 'TOOL';
  message: string;
  operationId?: string;
  operationNumber?: string;
  toolRequirementId?: string;
}

export interface PlanValidationResultDto {
  valid: boolean;
  planId: string;
  revisionId: string;
  revisionNumber: number;
  errors: PlanValidationIssue[];
  warnings: PlanValidationIssue[];
}

export const MATERIAL_MATCH_STATUSES = [
  'MATCH',
  'PARTIAL_MATCH',
  'MISMATCH',
  'INSUFFICIENT_SPECS',
] as const;
export type MaterialMatchStatus = (typeof MATERIAL_MATCH_STATUSES)[number];

export interface MaterialCompatibilityCountsDto {
  matchCount: number;
  partialMatchCount: number;
  mismatchCount: number;
  insufficientSpecsCount: number;
}

export interface EligibleMachineEvaluationDto {
  machineId: string;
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
  eligible: boolean;
  matchesPreferences: boolean;
  requiresMaintenanceAcknowledgement: boolean;
  rotatedOrientationMatched: boolean;
  failedReasons: string[];
  preferenceMismatches: string[];
  warnings: string[];
  materialMatchStatus: MaterialMatchStatus | null;
  materialMatchedReasons: string[];
  materialMismatchedReasons: string[];
  materialMissingSpecs: string[];
}

export interface EligibleMachinesResultDto {
  workpieceEnvelopeMm: {
    lengthMm: number | null;
    widthMm: number | null;
    heightMm: number | null;
    weightKg: number | null;
    clearanceXMm: number;
    clearanceYMm: number;
    clearanceZMm: number;
    materialGroup: Iso513MaterialGroup | null;
    materialMatchMode: 'FILTER' | 'ANNOTATE' | null;
    surfaceFinishRequirement: SurfaceFinishRequirement | null;
  };
  items: EligibleMachineEvaluationDto[];
  counts: {
    totalMatching: number;
    eligibleCount: number;
    ineligibleCount: number;
    maintenanceCount: number;
    preferenceMatchCount: number;
  };
  materialCounts: MaterialCompatibilityCountsDto | null;
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
  appliedFilterSetId: string | null;
  filterWarnings: Array<{
    source: string;
    field: string;
    label: string;
    reason: string;
    message: string;
  }>;
}
