import { Prisma } from '../../generated/prisma/client.js';
import { getDateKeyInTimeZone } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import type {
  MachineAxesConfiguration,
  MachineControllerBrand,
  MachineCoolantType,
  MachineOperationalStatus,
  MachineSpindleTaper,
  MachineSubType,
} from '../machines/machines.types.js';
import { computeLifeStatus } from '../tools/tools.repository.js';
import type {
  IsoGroup,
  ToolCoating,
  ToolCondition,
  ToolCoolant,
  ToolStatus,
  ToolSubType,
  ToolSubstrate,
} from '../tools/tools.types.js';
import {
  INTEGER_UOMS,
  type WorkOrderPriority,
  type WorkOrderUnitOfMeasure,
} from '../work-orders/work-orders.types.js';
import type {
  ListPlanningQueueQuery,
  ListProductionPlansQuery,
} from './production-plans.schemas.js';
import type {
  AssignedMachineSummaryDto,
  AttachmentType,
  OperationAttachmentDto,
  OperationCategory,
  OperationToolRequirementDto,
  PlanRevisionDetailDto,
  PlanRevisionStatus,
  PlanRevisionSummaryDto,
  PlanningPartSummaryDto,
  PlanningQueueItemDto,
  PlanningSummaryDto,
  PreferredToolSummaryDto,
  ProductionBatchDto,
  ProductionBatchStatus,
  ProductionBatchType,
  ProductionOperationDto,
  ProductionOperationStatus,
  ProductionPlanAuditEventDto,
  ProductionPlanAuditEventType,
  ProductionPlanDetailDto,
  ProductionPlanListItemDto,
  ProductionPlanStatus,
  StockForm,
} from './production-plans.types.js';

const PLAN_SEQUENCE_ENTITY = 'PRODUCTION_PLAN';
const BATCH_SEQUENCE_ENTITY = 'PRODUCTION_BATCH';

export const planningPartSelect = {
  id: true,
  workOrderId: true,
  positionNumber: true,
  partNumber: true,
  partName: true,
  drawingNumber: true,
  drawingRevision: true,
  material: true,
  requiredQuantity: true,
  unitOfMeasure: true,
  priority: true,
  dueDate: true,
  technicalNotes: true,
  workOrder: {
    select: {
      id: true,
      workOrderNumber: true,
      status: true,
      title: true,
      orderDate: true,
      dueDate: true,
    },
  },
} satisfies Prisma.WorkOrderPartSelect;

const assignedMachineSelect = {
  id: true,
  machineCode: true,
  machineName: true,
  machineSubtype: true,
  shopFloorBay: true,
  operationalStatus: true,
  axesConfiguration: true,
  xTravelMm: true,
  yTravelMm: true,
  zTravelMm: true,
  maxWorkpieceWeightKg: true,
  maxSpindleRpm: true,
  spindleTaper: true,
  atcCapacity: true,
  coolantTypes: true,
  controllerBrand: true,
  archivedAt: true,
} satisfies Prisma.MachineSelect;

const preferredToolSelect = {
  id: true,
  toolCode: true,
  toolName: true,
  subType: true,
  d1Mm: true,
  lReachMm: true,
  remainingLifeHours: true,
  toolCondition: true,
  status: true,
  archivedAt: true,
} satisfies Prisma.ToolSelect;

const toolRequirementSelect = {
  id: true,
  companyId: true,
  productionOperationId: true,
  sequenceOrder: true,
  pocketNumber: true,
  isRequired: true,
  toolSubType: true,
  d1Mm: true,
  rMm: true,
  flutes: true,
  minApMaxMm: true,
  minLReachMm: true,
  d2ShankMm: true,
  minOalMm: true,
  substrate: true,
  coating: true,
  coolant: true,
  isoGroups: true,
  estimatedCuttingMinutes: true,
  technicalNotes: true,
  preferredToolId: true,
  preferredTool: { select: preferredToolSelect },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProductionOperationToolRequirementSelect;

const attachmentSelect = {
  id: true,
  companyId: true,
  productionOperationId: true,
  attachmentType: true,
  fileName: true,
  mimeType: true,
  fileSizeBytes: true,
  storageProvider: true,
  storageBucket: true,
  storageKey: true,
  checksumSha256: true,
  uploadStatus: true,
  notes: true,
  uploadedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProductionOperationAttachmentSelect;

const operationSelect = {
  id: true,
  companyId: true,
  planRevisionId: true,
  sequenceOrder: true,
  operationNumber: true,
  operationName: true,
  operationCategory: true,
  description: true,
  technicalInstructions: true,
  assignedMachineId: true,
  assignedMachine: { select: assignedMachineSelect },
  maintenanceWarningAcknowledged: true,
  maintenanceAckNotes: true,
  workpieceLengthMm: true,
  workpieceWidthMm: true,
  workpieceHeightMm: true,
  workpieceWeightKg: true,
  estimatedSetupMinutes: true,
  estimatedCycleMinutesPerPiece: true,
  cncProgramNumber: true,
  cncProgramRevision: true,
  cncProgramReference: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  toolRequirements: {
    where: { archivedAt: null },
    orderBy: { sequenceOrder: 'asc' },
    select: toolRequirementSelect,
  },
  attachments: {
    where: { archivedAt: null },
    orderBy: { createdAt: 'asc' },
    select: attachmentSelect,
  },
} satisfies Prisma.ProductionOperationSelect;

export const revisionSummarySelect = {
  id: true,
  companyId: true,
  productionPlanId: true,
  revisionNumber: true,
  status: true,
  plannedQuantity: true,
  quantityIncreaseReason: true,
  stockForm: true,
  stockLengthMm: true,
  stockWidthMm: true,
  stockHeightMm: true,
  stockWeightKg: true,
  stockNotes: true,
  supersedesRevisionId: true,
  changeReason: true,
  notes: true,
  releasedById: true,
  releasedAt: true,
  cancelledById: true,
  cancelledAt: true,
  cancellationReason: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      operations: {
        where: { archivedAt: null },
      },
    },
  },
} satisfies Prisma.ProductionPlanRevisionSelect;

export const revisionDetailSelect = {
  ...revisionSummarySelect,
  operations: {
    where: { archivedAt: null },
    orderBy: { sequenceOrder: 'asc' },
    select: operationSelect,
  },
} satisfies Prisma.ProductionPlanRevisionSelect;

export const batchSelect = {
  id: true,
  companyId: true,
  batchNumber: true,
  workOrderPartId: true,
  productionPlanId: true,
  planRevisionId: true,
  planRevision: { select: { revisionNumber: true } },
  parentBatchId: true,
  batchQuantity: true,
  goodQuantity: true,
  rejectedQuantity: true,
  reworkQuantity: true,
  scrapQuantity: true,
  batchType: true,
  status: true,
  notes: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProductionBatchSelect;

export const auditEventSelect = {
  id: true,
  productionPlanId: true,
  planRevisionId: true,
  eventType: true,
  previousStatus: true,
  newStatus: true,
  actorUserId: true,
  remarks: true,
  metadata: true,
  createdAt: true,
} satisfies Prisma.ProductionPlanAuditEventSelect;

const planDetailSelect = {
  id: true,
  companyId: true,
  planNumber: true,
  workOrderPartId: true,
  workOrderPart: { select: planningPartSelect },
  status: true,
  currentRevisionId: true,
  activeReleasedRevisionId: true,
  currentRevision: { select: revisionDetailSelect },
  activeReleasedRevision: { select: revisionDetailSelect },
  revisions: {
    orderBy: { revisionNumber: 'desc' },
    select: revisionSummarySelect,
  },
  batches: {
    orderBy: { createdAt: 'asc' },
    select: batchSelect,
  },
  auditEvents: {
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: auditEventSelect,
  },
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProductionPlanSelect;

const planListSelect = {
  id: true,
  planNumber: true,
  workOrderPartId: true,
  workOrderPart: { select: planningPartSelect },
  status: true,
  currentRevisionId: true,
  activeReleasedRevisionId: true,
  currentRevision: {
    select: {
      revisionNumber: true,
      plannedQuantity: true,
    },
  },
  activeReleasedRevision: {
    select: {
      revisionNumber: true,
      plannedQuantity: true,
    },
  },
  batches: {
    where: {
      batchType: 'STANDARD',
      status: { not: 'CANCELLED' },
    },
    select: {
      batchQuantity: true,
    },
  },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProductionPlanSelect;

type RawPlanningPart = Prisma.WorkOrderPartGetPayload<{ select: typeof planningPartSelect }>;
type RawAssignedMachine = Prisma.MachineGetPayload<{ select: typeof assignedMachineSelect }>;
type RawPreferredTool = Prisma.ToolGetPayload<{ select: typeof preferredToolSelect }>;
type RawToolRequirement = Prisma.ProductionOperationToolRequirementGetPayload<{
  select: typeof toolRequirementSelect;
}>;
type RawAttachment = Prisma.ProductionOperationAttachmentGetPayload<{
  select: typeof attachmentSelect;
}>;
type RawOperation = Prisma.ProductionOperationGetPayload<{ select: typeof operationSelect }>;
type RawRevisionSummary = Prisma.ProductionPlanRevisionGetPayload<{
  select: typeof revisionSummarySelect;
}>;
type RawRevisionDetail = Prisma.ProductionPlanRevisionGetPayload<{
  select: typeof revisionDetailSelect;
}>;
type RawBatch = Prisma.ProductionBatchGetPayload<{ select: typeof batchSelect }>;
type RawAuditEvent = Prisma.ProductionPlanAuditEventGetPayload<{
  select: typeof auditEventSelect;
}>;
type RawPlanDetail = Prisma.ProductionPlanGetPayload<{ select: typeof planDetailSelect }>;
type RawPlanListItem = Prisma.ProductionPlanGetPayload<{ select: typeof planListSelect }>;

function toIsoDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function serializeUomQuantity(
  qty: Prisma.Decimal,
  uom: WorkOrderUnitOfMeasure,
): string {
  return INTEGER_UOMS.has(uom) ? qty.toFixed(0) : qty.toFixed(3);
}

function serializeDecimalOpt(val: Prisma.Decimal | null, scale: number): string | null {
  return val ? val.toFixed(scale) : null;
}

export function serializePlanningPart(row: RawPlanningPart): PlanningPartSummaryDto {
  const unitOfMeasure = row.unitOfMeasure as WorkOrderUnitOfMeasure;
  return {
    id: row.id,
    workOrderId: row.workOrderId,
    workOrderNumber: row.workOrder.workOrderNumber,
    workOrderStatus: row.workOrder.status,
    workOrderTitle: row.workOrder.title,
    workOrderOrderDate: toIsoDateOnly(row.workOrder.orderDate),
    workOrderDueDate: row.workOrder.dueDate ? toIsoDateOnly(row.workOrder.dueDate) : null,
    positionNumber: row.positionNumber,
    partNumber: row.partNumber,
    partName: row.partName,
    drawingNumber: row.drawingNumber,
    drawingRevision: row.drawingRevision,
    material: row.material,
    requiredQuantity: serializeUomQuantity(row.requiredQuantity, unitOfMeasure),
    unitOfMeasure,
    priority: row.priority as WorkOrderPriority,
    dueDate: toIsoDateOnly(row.dueDate),
    technicalNotes: row.technicalNotes,
  };
}

function serializeAssignedMachine(row: RawAssignedMachine): AssignedMachineSummaryDto {
  return {
    id: row.id,
    machineCode: row.machineCode,
    machineName: row.machineName,
    machineSubtype: (row.machineSubtype as MachineSubType | null) ?? null,
    shopFloorBay: row.shopFloorBay,
    operationalStatus: row.operationalStatus as MachineOperationalStatus,
    axesConfiguration: (row.axesConfiguration as MachineAxesConfiguration | null) ?? null,
    xTravelMm: row.xTravelMm,
    yTravelMm: row.yTravelMm,
    zTravelMm: row.zTravelMm,
    maxWorkpieceWeightKg: row.maxWorkpieceWeightKg,
    maxSpindleRpm: row.maxSpindleRpm,
    spindleTaper: (row.spindleTaper as MachineSpindleTaper | null) ?? null,
    atcCapacity: row.atcCapacity,
    coolantTypes: row.coolantTypes as MachineCoolantType[],
    controllerBrand: (row.controllerBrand as MachineControllerBrand | null) ?? null,
    archivedAt: row.archivedAt,
  };
}

function serializePreferredTool(row: RawPreferredTool): PreferredToolSummaryDto {
  return {
    id: row.id,
    toolCode: row.toolCode,
    toolName: row.toolName,
    subType: row.subType as ToolSubType,
    d1Mm: serializeDecimalOpt(row.d1Mm, 3),
    lReachMm: serializeDecimalOpt(row.lReachMm, 3),
    remainingLifeHours: row.remainingLifeHours.toFixed(2),
    lifeStatus: computeLifeStatus(row.remainingLifeHours),
    toolCondition: row.toolCondition as ToolCondition,
    status: row.status as ToolStatus,
    archivedAt: row.archivedAt,
  };
}

export function serializeToolRequirement(row: RawToolRequirement): OperationToolRequirementDto {
  return {
    id: row.id,
    companyId: row.companyId,
    productionOperationId: row.productionOperationId,
    sequenceOrder: row.sequenceOrder,
    pocketNumber: row.pocketNumber,
    isRequired: row.isRequired,
    toolSubType: row.toolSubType as ToolSubType,
    d1Mm: serializeDecimalOpt(row.d1Mm, 3),
    rMm: serializeDecimalOpt(row.rMm, 3),
    flutes: row.flutes,
    minApMaxMm: serializeDecimalOpt(row.minApMaxMm, 3),
    minLReachMm: serializeDecimalOpt(row.minLReachMm, 3),
    d2ShankMm: serializeDecimalOpt(row.d2ShankMm, 3),
    minOalMm: serializeDecimalOpt(row.minOalMm, 3),
    substrate: (row.substrate as ToolSubstrate | null) ?? null,
    coating: (row.coating as ToolCoating | null) ?? null,
    coolant: (row.coolant as ToolCoolant | null) ?? null,
    isoGroups: Array.isArray(row.isoGroups) ? (row.isoGroups as IsoGroup[]) : null,
    estimatedCuttingMinutes: serializeDecimalOpt(row.estimatedCuttingMinutes, 2),
    technicalNotes: row.technicalNotes,
    preferredToolId: row.preferredToolId,
    preferredTool: row.preferredTool ? serializePreferredTool(row.preferredTool) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function serializeAttachment(row: RawAttachment): OperationAttachmentDto {
  return {
    id: row.id,
    companyId: row.companyId,
    productionOperationId: row.productionOperationId,
    attachmentType: row.attachmentType as AttachmentType,
    fileName: row.fileName,
    mimeType: row.mimeType,
    fileSizeBytes: row.fileSizeBytes.toString(),
    storageProvider: row.storageProvider,
    storageBucket: row.storageBucket,
    storageKey: row.storageKey,
    checksumSha256: row.checksumSha256,
    uploadStatus: row.uploadStatus,
    notes: row.notes,
    uploadedById: row.uploadedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeOperation(row: RawOperation): ProductionOperationDto {
  return {
    id: row.id,
    companyId: row.companyId,
    planRevisionId: row.planRevisionId,
    sequenceOrder: row.sequenceOrder,
    operationNumber: row.operationNumber,
    operationName: row.operationName,
    operationCategory: row.operationCategory as OperationCategory,
    description: row.description,
    technicalInstructions: row.technicalInstructions,
    assignedMachineId: row.assignedMachineId,
    assignedMachine: row.assignedMachine ? serializeAssignedMachine(row.assignedMachine) : null,
    maintenanceWarningAcknowledged: row.maintenanceWarningAcknowledged,
    maintenanceAckNotes: row.maintenanceAckNotes,
    workpieceLengthMm: serializeDecimalOpt(row.workpieceLengthMm, 2),
    workpieceWidthMm: serializeDecimalOpt(row.workpieceWidthMm, 2),
    workpieceHeightMm: serializeDecimalOpt(row.workpieceHeightMm, 2),
    workpieceWeightKg: serializeDecimalOpt(row.workpieceWeightKg, 3),
    estimatedSetupMinutes: row.estimatedSetupMinutes.toFixed(2),
    estimatedCycleMinutesPerPiece: row.estimatedCycleMinutesPerPiece.toFixed(2),
    cncProgramNumber: row.cncProgramNumber,
    cncProgramRevision: row.cncProgramRevision,
    cncProgramReference: row.cncProgramReference,
    status: row.status as ProductionOperationStatus,
    toolRequirements: row.toolRequirements.map(serializeToolRequirement),
    attachments: row.attachments.map(serializeAttachment),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeRevisionSummary(
  row: RawRevisionSummary,
  uom: WorkOrderUnitOfMeasure,
): PlanRevisionSummaryDto {
  return {
    id: row.id,
    productionPlanId: row.productionPlanId,
    revisionNumber: row.revisionNumber,
    status: row.status as PlanRevisionStatus,
    plannedQuantity: serializeUomQuantity(row.plannedQuantity, uom),
    quantityIncreaseReason: row.quantityIncreaseReason,
    stockForm: (row.stockForm as StockForm | null) ?? null,
    stockLengthMm: serializeDecimalOpt(row.stockLengthMm, 2),
    stockWidthMm: serializeDecimalOpt(row.stockWidthMm, 2),
    stockHeightMm: serializeDecimalOpt(row.stockHeightMm, 2),
    stockWeightKg: serializeDecimalOpt(row.stockWeightKg, 3),
    stockNotes: row.stockNotes,
    supersedesRevisionId: row.supersedesRevisionId,
    changeReason: row.changeReason,
    notes: row.notes,
    releasedById: row.releasedById,
    releasedAt: row.releasedAt,
    cancelledById: row.cancelledById,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    operationCount: row._count.operations,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeRevisionDetail(
  row: RawRevisionDetail,
  uom: WorkOrderUnitOfMeasure,
): PlanRevisionDetailDto {
  const operations = row.operations.map(serializeOperation);
  let totalSetup = new Prisma.Decimal(0);
  let totalCycle = new Prisma.Decimal(0);
  for (const op of row.operations) {
    totalSetup = totalSetup.plus(op.estimatedSetupMinutes);
    totalCycle = totalCycle.plus(op.estimatedCycleMinutesPerPiece);
  }

  return {
    ...serializeRevisionSummary(row, uom),
    companyId: row.companyId,
    totalEstimatedSetupMinutes: totalSetup.toFixed(2),
    totalEstimatedCycleMinutesPerPiece: totalCycle.toFixed(2),
    operations,
  };
}

export function serializeBatch(
  row: RawBatch,
  uom: WorkOrderUnitOfMeasure,
): ProductionBatchDto {
  return {
    id: row.id,
    companyId: row.companyId,
    batchNumber: row.batchNumber,
    workOrderPartId: row.workOrderPartId,
    productionPlanId: row.productionPlanId,
    planRevisionId: row.planRevisionId,
    planRevisionNumber: row.planRevision.revisionNumber,
    parentBatchId: row.parentBatchId,
    batchQuantity: serializeUomQuantity(row.batchQuantity, uom),
    goodQuantity: serializeUomQuantity(row.goodQuantity, uom),
    rejectedQuantity: serializeUomQuantity(row.rejectedQuantity, uom),
    reworkQuantity: serializeUomQuantity(row.reworkQuantity, uom),
    scrapQuantity: serializeUomQuantity(row.scrapQuantity, uom),
    batchType: row.batchType as ProductionBatchType,
    status: row.status as ProductionBatchStatus,
    notes: row.notes,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeAuditEvent(row: RawAuditEvent): ProductionPlanAuditEventDto {
  return {
    id: row.id,
    productionPlanId: row.productionPlanId,
    planRevisionId: row.planRevisionId,
    eventType: row.eventType as ProductionPlanAuditEventType,
    previousStatus: row.previousStatus,
    newStatus: row.newStatus,
    actorUserId: row.actorUserId,
    remarks: row.remarks,
    metadata:
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : null,
    createdAt: row.createdAt,
  };
}

export function serializePlanDetail(row: RawPlanDetail): ProductionPlanDetailDto {
  const workOrderPart = serializePlanningPart(row.workOrderPart);
  const uom = workOrderPart.unitOfMeasure;
  const batches = row.batches.map((b) => serializeBatch(b, uom));

  let committed = new Prisma.Decimal(0);
  for (const b of row.batches) {
    if (b.batchType === 'STANDARD' && b.status !== 'CANCELLED') {
      committed = committed.plus(b.batchQuantity);
    }
  }

  const refRevision = row.activeReleasedRevision ?? row.currentRevision;
  const remaining = refRevision
    ? Prisma.Decimal.max(new Prisma.Decimal(0), refRevision.plannedQuantity.minus(committed))
    : null;

  return {
    id: row.id,
    companyId: row.companyId,
    planNumber: row.planNumber,
    workOrderPartId: row.workOrderPartId,
    workOrderPart,
    status: row.status as ProductionPlanStatus,
    currentRevisionId: row.currentRevisionId,
    activeReleasedRevisionId: row.activeReleasedRevisionId,
    currentRevision: row.currentRevision ? serializeRevisionDetail(row.currentRevision, uom) : null,
    activeReleasedRevision: row.activeReleasedRevision
      ? serializeRevisionDetail(row.activeReleasedRevision, uom)
      : null,
    revisions: row.revisions.map((r) => serializeRevisionSummary(r, uom)),
    batches,
    committedBatchQuantity: serializeUomQuantity(committed, uom),
    remainingUncommittedQuantity: remaining ? serializeUomQuantity(remaining, uom) : null,
    auditEvents: row.auditEvents.map(serializeAuditEvent),
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function serializePlanListItem(row: RawPlanListItem): ProductionPlanListItemDto {
  const workOrderPart = serializePlanningPart(row.workOrderPart);
  const uom = workOrderPart.unitOfMeasure;

  let committed = new Prisma.Decimal(0);
  for (const b of row.batches) {
    committed = committed.plus(b.batchQuantity);
  }

  const refRevision = row.activeReleasedRevision ?? row.currentRevision;
  const remaining = refRevision
    ? Prisma.Decimal.max(new Prisma.Decimal(0), refRevision.plannedQuantity.minus(committed))
    : null;

  return {
    id: row.id,
    planNumber: row.planNumber,
    workOrderPartId: row.workOrderPartId,
    workOrderPart,
    status: row.status as ProductionPlanStatus,
    currentRevisionId: row.currentRevisionId,
    activeReleasedRevisionId: row.activeReleasedRevisionId,
    currentRevisionNumber: row.currentRevision?.revisionNumber ?? null,
    activeReleasedRevisionNumber: row.activeReleasedRevision?.revisionNumber ?? null,
    plannedQuantity: refRevision ? serializeUomQuantity(refRevision.plannedQuantity, uom) : null,
    committedBatchQuantity: serializeUomQuantity(committed, uom),
    remainingUncommittedQuantity: remaining ? serializeUomQuantity(remaining, uom) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function allocateSequenceInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  entityKey: string,
  prefix: string,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ last_value: bigint }>>`
    INSERT INTO public.company_sequences (company_id, entity_key, last_value, updated_at)
    VALUES (${companyId}::uuid, ${entityKey}, 1, NOW())
    ON CONFLICT (company_id, entity_key)
    DO UPDATE SET
      last_value = public.company_sequences.last_value + 1,
      updated_at = NOW()
    RETURNING last_value
  `;
  const nextValue = rows[0]?.last_value ?? 1n;
  return `${prefix}-${String(nextValue).padStart(6, '0')}`;
}

export async function allocateNextPlanNumberInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<string> {
  return allocateSequenceInTx(tx, companyId, PLAN_SEQUENCE_ENTITY, 'PLN');
}

export async function allocateNextBatchNumberInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<string> {
  return allocateSequenceInTx(tx, companyId, BATCH_SEQUENCE_ENTITY, 'BTH');
}

export interface LockedPartAndOrderRow {
  part_id: string;
  company_id: string;
  work_order_id: string;
  work_order_status: string;
  part_number: string;
  required_quantity: Prisma.Decimal;
  unit_of_measure: string;
  archived_at: Date | null;
}

/**
 * Canonical parent-to-child locking order across planning and cancellation:
 *   work_orders -> work_order_parts -> production_plans -> production_plan_revisions -> production_batches
 * Locking rows sequentially in separate FOR UPDATE queries prevents PostgreSQL
 * join-order inversions that can cause deadlocks (40P01).
 */
export async function lockWorkOrderPartForPlanningInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderPartId: string,
): Promise<LockedPartAndOrderRow | null> {
  const refRows = await tx.$queryRaw<Array<{ work_order_id: string }>>`
    SELECT p.work_order_id
    FROM public.work_order_parts p
    WHERE p.company_id = ${companyId}::uuid
      AND p.id = ${workOrderPartId}::uuid
  `;
  const ref = refRows[0];
  if (!ref) return null;

  const woRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT w.id, w.status
    FROM public.work_orders w
    WHERE w.company_id = ${companyId}::uuid
      AND w.id = ${ref.work_order_id}::uuid
    FOR UPDATE
  `;
  const wo = woRows[0];
  if (!wo) return null;

  const partRows = await tx.$queryRaw<
    Array<{
      part_id: string;
      company_id: string;
      work_order_id: string;
      part_number: string;
      required_quantity: Prisma.Decimal;
      unit_of_measure: string;
      archived_at: Date | null;
    }>
  >`
    SELECT
      p.id AS part_id,
      p.company_id,
      p.work_order_id,
      p.part_number,
      p.required_quantity,
      p.unit_of_measure,
      p.archived_at
    FROM public.work_order_parts p
    WHERE p.company_id = ${companyId}::uuid
      AND p.id = ${workOrderPartId}::uuid
    FOR UPDATE
  `;
  const part = partRows[0];
  if (!part) return null;

  return {
    ...part,
    work_order_status: wo.status,
  };
}

export interface LockedPlanRow {
  id: string;
  company_id: string;
  plan_number: string;
  work_order_part_id: string;
  current_revision_id: string | null;
  active_released_revision_id: string | null;
  status: string;
  work_order_id: string;
  work_order_status: string;
  required_quantity: Prisma.Decimal;
  unit_of_measure: string;
  part_archived_at: Date | null;
}

export async function lockProductionPlanForUpdateInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  planId: string,
): Promise<LockedPlanRow | null> {
  const refRows = await tx.$queryRaw<
    Array<{ work_order_id: string; work_order_part_id: string }>
  >`
    SELECT p.work_order_id, pl.work_order_part_id
    FROM public.production_plans pl
    INNER JOIN public.work_order_parts p
      ON p.company_id = pl.company_id AND p.id = pl.work_order_part_id
    WHERE pl.company_id = ${companyId}::uuid
      AND pl.id = ${planId}::uuid
  `;
  const ref = refRows[0];
  if (!ref) return null;

  const woRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT w.id, w.status
    FROM public.work_orders w
    WHERE w.company_id = ${companyId}::uuid
      AND w.id = ${ref.work_order_id}::uuid
    FOR UPDATE
  `;
  const wo = woRows[0];
  if (!wo) return null;

  const partRows = await tx.$queryRaw<
    Array<{
      id: string;
      work_order_id: string;
      required_quantity: Prisma.Decimal;
      unit_of_measure: string;
      archived_at: Date | null;
    }>
  >`
    SELECT
      p.id,
      p.work_order_id,
      p.required_quantity,
      p.unit_of_measure,
      p.archived_at
    FROM public.work_order_parts p
    WHERE p.company_id = ${companyId}::uuid
      AND p.id = ${ref.work_order_part_id}::uuid
    FOR UPDATE
  `;
  const part = partRows[0];
  if (!part) return null;

  const planRows = await tx.$queryRaw<
    Array<{
      id: string;
      company_id: string;
      plan_number: string;
      work_order_part_id: string;
      current_revision_id: string | null;
      active_released_revision_id: string | null;
      status: string;
    }>
  >`
    SELECT
      pl.id,
      pl.company_id,
      pl.plan_number,
      pl.work_order_part_id,
      pl.current_revision_id,
      pl.active_released_revision_id,
      pl.status
    FROM public.production_plans pl
    WHERE pl.company_id = ${companyId}::uuid
      AND pl.id = ${planId}::uuid
    FOR UPDATE
  `;
  const plan = planRows[0];
  if (!plan) return null;

  return {
    ...plan,
    work_order_id: part.work_order_id,
    work_order_status: wo.status,
    required_quantity: part.required_quantity,
    unit_of_measure: part.unit_of_measure,
    part_archived_at: part.archived_at,
  };
}

export interface LockedRevisionRow {
  id: string;
  company_id: string;
  production_plan_id: string;
  revision_number: number;
  status: string;
  planned_quantity: Prisma.Decimal;
  quantity_increase_reason: string | null;
  stock_length_mm: Prisma.Decimal | null;
  stock_width_mm: Prisma.Decimal | null;
  stock_height_mm: Prisma.Decimal | null;
  stock_weight_kg: Prisma.Decimal | null;
}

export async function lockPlanRevisionForUpdateInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  planId: string,
  revisionId: string,
): Promise<LockedRevisionRow | null> {
  const rows = await tx.$queryRaw<LockedRevisionRow[]>`
    SELECT
      r.id,
      r.company_id,
      r.production_plan_id,
      r.revision_number,
      r.status,
      r.planned_quantity,
      r.quantity_increase_reason,
      r.stock_length_mm,
      r.stock_width_mm,
      r.stock_height_mm,
      r.stock_weight_kg
    FROM public.production_plan_revisions r
    WHERE r.company_id = ${companyId}::uuid
      AND r.production_plan_id = ${planId}::uuid
      AND r.id = ${revisionId}::uuid
    FOR UPDATE OF r
  `;
  return rows[0] ?? null;
}

export async function sumCommittedStandardBatchesInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  planId: string,
): Promise<Prisma.Decimal> {
  const agg = await tx.productionBatch.aggregate({
    where: {
      companyId,
      productionPlanId: planId,
      batchType: 'STANDARD',
      status: { not: 'CANCELLED' },
    },
    _sum: { batchQuantity: true },
  });
  return agg._sum.batchQuantity ?? new Prisma.Decimal(0);
}

export async function findProductionPlanByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  planId: string,
): Promise<ProductionPlanDetailDto | null> {
  const row = await tx.productionPlan.findFirst({
    where: { id: planId, companyId },
    select: planDetailSelect,
  });
  return row ? serializePlanDetail(row) : null;
}

export async function findPlanRevisionByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  planId: string,
  revisionId: string,
): Promise<{ revision: PlanRevisionDetailDto; unitOfMeasure: WorkOrderUnitOfMeasure } | null> {
  const row = await tx.productionPlanRevision.findFirst({
    where: { id: revisionId, productionPlanId: planId, companyId },
    select: {
      ...revisionDetailSelect,
      productionPlan: {
        select: {
          workOrderPart: { select: { unitOfMeasure: true } },
        },
      },
    },
  });
  if (!row) return null;
  const uom = row.productionPlan.workOrderPart.unitOfMeasure as WorkOrderUnitOfMeasure;
  return {
    revision: serializeRevisionDetail(row, uom),
    unitOfMeasure: uom,
  };
}

export async function listPlanRevisionsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  planId: string,
): Promise<PlanRevisionSummaryDto[] | null> {
  const plan = await tx.productionPlan.findFirst({
    where: { id: planId, companyId },
    select: {
      workOrderPart: { select: { unitOfMeasure: true } },
      revisions: {
        orderBy: { revisionNumber: 'desc' },
        select: revisionSummarySelect,
      },
    },
  });
  if (!plan) return null;
  const uom = plan.workOrderPart.unitOfMeasure as WorkOrderUnitOfMeasure;
  return plan.revisions.map((r) => serializeRevisionSummary(r, uom));
}

export async function listPlanningQueueInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListPlanningQueueQuery,
): Promise<{ items: PlanningQueueItemDto[]; totalItems: number }> {
  const where: Prisma.WorkOrderPartWhereInput = {
    companyId,
    archivedAt: null,
    workOrder: {
      status: 'RELEASED',
    },
    ...(query.workOrderId ? { workOrderId: query.workOrderId } : {}),
    ...(query.priority ? { priority: query.priority } : {}),
    ...((query.dueFrom !== undefined || query.dueTo !== undefined) && {
      dueDate: {
        ...(query.dueFrom ? { gte: new Date(`${query.dueFrom}T00:00:00.000Z`) } : {}),
        ...(query.dueTo ? { lte: new Date(`${query.dueTo}T00:00:00.000Z`) } : {}),
      },
    }),
    ...(query.search
      ? {
          OR: [
            { partNumber: { contains: query.search, mode: 'insensitive' } },
            { partName: { contains: query.search, mode: 'insensitive' } },
            { drawingNumber: { contains: query.search, mode: 'insensitive' } },
            { material: { contains: query.search, mode: 'insensitive' } },
            { workOrder: { workOrderNumber: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const rows = await tx.workOrderPart.findMany({
    where,
    select: {
      ...planningPartSelect,
      productionPlan: {
        select: {
          id: true,
          planNumber: true,
          status: true,
          currentRevision: { select: { revisionNumber: true, plannedQuantity: true } },
          activeReleasedRevision: { select: { revisionNumber: true, plannedQuantity: true } },
          batches: {
            where: { batchType: 'STANDARD', status: { not: 'CANCELLED' } },
            select: { batchQuantity: true },
          },
        },
      },
    },
  });

  const companyTimeZone = await getCompanyTimeZoneInTx(tx, companyId);
  const todayStr = getDateKeyInTimeZone(companyTimeZone);

  const mapped: PlanningQueueItemDto[] = rows
    .map((row) => {
      const partDto = serializePlanningPart(row);
      const uom = partDto.unitOfMeasure;
      const plan = row.productionPlan;
      const planningStatus: PlanningQueueItemDto['planningStatus'] = plan
        ? (plan.status as ProductionPlanStatus)
        : 'UNPLANNED';

      let committed = new Prisma.Decimal(0);
      if (plan) {
        for (const b of plan.batches) {
          committed = committed.plus(b.batchQuantity);
        }
      }
      const refRev = plan?.activeReleasedRevision ?? plan?.currentRevision ?? null;
      const remaining = refRev
        ? Prisma.Decimal.max(new Prisma.Decimal(0), refRev.plannedQuantity.minus(committed))
        : null;

      return {
        workOrderPart: partDto,
        planningStatus,
        productionPlanId: plan?.id ?? null,
        planNumber: plan?.planNumber ?? null,
        currentRevisionNumber: plan?.currentRevision?.revisionNumber ?? null,
        activeReleasedRevisionNumber: plan?.activeReleasedRevision?.revisionNumber ?? null,
        plannedQuantity: refRev ? serializeUomQuantity(refRev.plannedQuantity, uom) : null,
        committedBatchQuantity: serializeUomQuantity(committed, uom),
        remainingUncommittedQuantity: remaining ? serializeUomQuantity(remaining, uom) : null,
        isOverdue: partDto.dueDate < todayStr,
      };
    })
    .filter((item) => {
      if (query.planningStatus !== 'ALL' && item.planningStatus !== query.planningStatus) {
        return false;
      }
      if (query.overdueOnly && !item.isOverdue) {
        return false;
      }
      return true;
    });

  const priorityRank: Record<WorkOrderPriority, number> = {
    URGENT: 1,
    STRICT: 2,
    FLEXIBLE: 3,
  };

  mapped.sort((a, b) => {
    let cmp = 0;
    switch (query.sortBy) {
      case 'dueDate':
        cmp = a.workOrderPart.dueDate.localeCompare(b.workOrderPart.dueDate);
        break;
      case 'priority':
        cmp = priorityRank[a.workOrderPart.priority] - priorityRank[b.workOrderPart.priority];
        break;
      case 'partNumber':
        cmp = a.workOrderPart.partNumber.localeCompare(b.workOrderPart.partNumber);
        break;
      case 'workOrderNumber':
        cmp = a.workOrderPart.workOrderNumber.localeCompare(b.workOrderPart.workOrderNumber);
        break;
      case 'createdAt':
        cmp = a.workOrderPart.workOrderOrderDate.localeCompare(
          b.workOrderPart.workOrderOrderDate,
        );
        break;
    }
    if (cmp === 0) {
      cmp = a.workOrderPart.positionNumber - b.workOrderPart.positionNumber;
    }
    return query.sortOrder === 'asc' ? cmp : -cmp;
  });

  const totalItems = mapped.length;
  const start = (query.page - 1) * query.limit;
  return {
    items: mapped.slice(start, start + query.limit),
    totalItems,
  };
}

export async function getPlanningSummaryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<PlanningSummaryDto> {
  const rows = await tx.workOrderPart.findMany({
    where: {
      companyId,
      archivedAt: null,
      workOrder: { status: 'RELEASED' },
    },
    select: {
      dueDate: true,
      productionPlan: {
        select: { status: true },
      },
    },
  });

  const companyTimeZone = await getCompanyTimeZoneInTx(tx, companyId);
  const todayStr = getDateKeyInTimeZone(companyTimeZone);
  const summary: PlanningSummaryDto = {
    totalActiveReleasedParts: rows.length,
    awaitingPlanningCount: 0,
    draftCount: 0,
    releasedCount: 0,
    revisionInProgressCount: 0,
    cancelledCount: 0,
    overdueAwaitingPlanningCount: 0,
  };

  for (const row of rows) {
    const status = row.productionPlan?.status ?? 'UNPLANNED';
    if (status === 'UNPLANNED') {
      summary.awaitingPlanningCount += 1;
      if (toIsoDateOnly(row.dueDate) < todayStr) {
        summary.overdueAwaitingPlanningCount += 1;
      }
    } else if (status === 'DRAFT') {
      summary.draftCount += 1;
    } else if (status === 'RELEASED') {
      summary.releasedCount += 1;
    } else if (status === 'REVISION_IN_PROGRESS') {
      summary.revisionInProgressCount += 1;
    } else if (status === 'CANCELLED') {
      summary.cancelledCount += 1;
    }
  }

  return summary;
}

export async function listProductionPlansInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListProductionPlansQuery,
  options?: { requireActiveReleasedRevision?: boolean },
): Promise<{ items: ProductionPlanListItemDto[]; totalItems: number }> {
  const where: Prisma.ProductionPlanWhereInput = {
    companyId,
    ...(options?.requireActiveReleasedRevision
      ? { activeReleasedRevisionId: { not: null } }
      : {}),
    ...(query.status !== 'ALL' ? { status: query.status } : {}),
    ...(query.workOrderId || query.priority
      ? {
          workOrderPart: {
            archivedAt: null,
            ...(query.workOrderId ? { workOrderId: query.workOrderId } : {}),
            ...(query.priority ? { priority: query.priority } : {}),
          },
        }
      : {}),
    ...(query.search
      ? {
          OR: [
            { planNumber: { contains: query.search, mode: 'insensitive' } },
            {
              workOrderPart: {
                partNumber: { contains: query.search, mode: 'insensitive' },
              },
            },
            {
              workOrderPart: {
                partName: { contains: query.search, mode: 'insensitive' },
              },
            },
            {
              workOrderPart: {
                workOrder: {
                  workOrderNumber: { contains: query.search, mode: 'insensitive' },
                },
              },
            },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.limit;
  const orderBy: Prisma.ProductionPlanOrderByWithRelationInput = {
    [query.sortBy]: query.sortOrder,
  };

  const [rows, totalItems] = await Promise.all([
    tx.productionPlan.findMany({
      where,
      orderBy,
      skip,
      take: query.limit,
      select: planListSelect,
    }),
    tx.productionPlan.count({ where }),
  ]);

  return {
    items: rows.map(serializePlanListItem),
    totalItems,
  };
}

export async function findActiveOperationInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  revisionId: string,
  operationId: string,
): Promise<ProductionOperationDto | null> {
  const row = await tx.productionOperation.findFirst({
    where: {
      id: operationId,
      planRevisionId: revisionId,
      companyId,
      archivedAt: null,
    },
    select: operationSelect,
  });
  return row ? serializeOperation(row) : null;
}

export async function listActiveOperationIdsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  revisionId: string,
): Promise<Array<{ id: string; sequenceOrder: number }>> {
  return tx.productionOperation.findMany({
    where: {
      companyId,
      planRevisionId: revisionId,
      archivedAt: null,
    },
    orderBy: { sequenceOrder: 'asc' },
    select: { id: true, sequenceOrder: true },
  });
}

/**
 * Atomically updates sequence_order for active operations using a two-pass positive offset
 * so partial unique index `idx_prod_ops_rev_seq_active` and positive CHECK never fail mid-update.
 */
export async function applyOperationSequenceOrderInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  revisionId: string,
  orderedIds: readonly string[],
  actorUserId: string,
): Promise<void> {
  if (orderedIds.length === 0) return;

  const maxAgg = await tx.productionOperation.aggregate({
    where: { companyId, planRevisionId: revisionId },
    _max: { sequenceOrder: true },
  });
  const baseOffset = (maxAgg._max.sequenceOrder ?? 0) + 1000;

  for (let i = 0; i < orderedIds.length; i += 1) {
    await tx.$executeRaw`
      UPDATE public.production_operations
      SET sequence_order = ${baseOffset + i + 1}, updated_by_id = ${actorUserId}::uuid, updated_at = NOW()
      WHERE company_id = ${companyId}::uuid
        AND plan_revision_id = ${revisionId}::uuid
        AND id = ${orderedIds[i]!}::uuid
        AND archived_at IS NULL
    `;
  }
  for (let i = 0; i < orderedIds.length; i += 1) {
    await tx.$executeRaw`
      UPDATE public.production_operations
      SET sequence_order = ${i + 1}, updated_by_id = ${actorUserId}::uuid, updated_at = NOW()
      WHERE company_id = ${companyId}::uuid
        AND plan_revision_id = ${revisionId}::uuid
        AND id = ${orderedIds[i]!}::uuid
        AND archived_at IS NULL
    `;
  }
}

export async function applyToolRequirementSequenceOrderInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  operationId: string,
  orderedIds: readonly string[],
  actorUserId: string,
): Promise<void> {
  if (orderedIds.length === 0) return;

  const maxAgg = await tx.productionOperationToolRequirement.aggregate({
    where: { companyId, productionOperationId: operationId },
    _max: { sequenceOrder: true },
  });
  const baseOffset = (maxAgg._max.sequenceOrder ?? 0) + 1000;

  for (let i = 0; i < orderedIds.length; i += 1) {
    await tx.$executeRaw`
      UPDATE public.production_operation_tool_requirements
      SET sequence_order = ${baseOffset + i + 1}, updated_by_id = ${actorUserId}::uuid, updated_at = NOW()
      WHERE company_id = ${companyId}::uuid
        AND production_operation_id = ${operationId}::uuid
        AND id = ${orderedIds[i]!}::uuid
        AND archived_at IS NULL
    `;
  }
  for (let i = 0; i < orderedIds.length; i += 1) {
    await tx.$executeRaw`
      UPDATE public.production_operation_tool_requirements
      SET sequence_order = ${i + 1}, updated_by_id = ${actorUserId}::uuid, updated_at = NOW()
      WHERE company_id = ${companyId}::uuid
        AND production_operation_id = ${operationId}::uuid
        AND id = ${orderedIds[i]!}::uuid
        AND archived_at IS NULL
    `;
  }
}

export async function countMatchingAvailableToolsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  req: {
    toolSubType: string;
    d1Mm: string | null;
    minApMaxMm: string | null;
    minLReachMm: string | null;
    minOalMm: string | null;
    substrate: string | null;
    coating: string | null;
    coolant: string | null;
    isoGroups: IsoGroup[] | null;
  },
): Promise<number> {
  const candidates = await tx.tool.findMany({
    where: {
      companyId,
      archivedAt: null,
      status: 'AVAILABLE',
      subType: req.toolSubType,
      remainingLifeHours: { gt: new Prisma.Decimal(0) },
      ...(req.d1Mm ? { d1Mm: new Prisma.Decimal(req.d1Mm) } : {}),
      ...(req.substrate ? { substrate: req.substrate } : {}),
      ...(req.coating ? { coating: req.coating } : {}),
      ...(req.coolant ? { coolant: req.coolant } : {}),
    },
    select: {
      apMaxMm: true,
      lReachMm: true,
      oalMm: true,
      isoGroups: true,
    },
  });

  return candidates.filter((tool) => {
    if (req.minApMaxMm && (!tool.apMaxMm || tool.apMaxMm.lt(new Prisma.Decimal(req.minApMaxMm)))) {
      return false;
    }
    if (
      req.minLReachMm &&
      (!tool.lReachMm || tool.lReachMm.lt(new Prisma.Decimal(req.minLReachMm)))
    ) {
      return false;
    }
    if (req.minOalMm && (!tool.oalMm || tool.oalMm.lt(new Prisma.Decimal(req.minOalMm)))) {
      return false;
    }
    if (req.isoGroups && req.isoGroups.length > 0) {
      const toolIso = Array.isArray(tool.isoGroups) ? (tool.isoGroups as string[]) : [];
      if (!req.isoGroups.every((g) => toolIso.includes(g))) {
        return false;
      }
    }
    return true;
  }).length;
}
