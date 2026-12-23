import { logger } from '../../config/logger.js';
import { Prisma } from '../../generated/prisma/client.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors/index.js';
import { listAllCompanyAttributeDefinitionsInTx } from '../machine-attributes/machine-attributes.repository.js';
import {
  filterMachinesInTx,
  findMachineFilterSetByIdInTx,
} from '../machine-filters/machine-filters.repository.js';
import type {
  MachineEligibilitySqlFilters,
  MachineFilterConfig,
  MachineFilterWarning,
} from '../machine-filters/machine-filters.types.js';
import { validateAndInspectMachineFilter } from '../machine-filters/machine-filters.validator.js';
import type {
  MachineAxesConfiguration,
  MachineControllerBrand,
  MachineCoolantType,
  MachineListItemDto,
  MachineOperationalStatus,
  MachineSpindleTaper,
  MachineSubType,
} from '../machines/machines.types.js';
import {
  type Iso513MaterialGroup,
  PLANNER_AXIS_SATISFACTION_MAP,
} from '../machines/planner-reference.js';
import { evaluateMaterialCompatibility } from './material-compatibility.js';
import { isValidQuantityForUom } from '../work-orders/work-orders.schemas.js';
import type { WorkOrderUnitOfMeasure } from '../work-orders/work-orders.types.js';
import {
  allocateNextBatchNumberInTx,
  allocateNextPlanNumberInTx,
  applyOperationSequenceOrderInTx,
  applyToolRequirementSequenceOrderInTx,
  countMatchingAvailableToolsInTx,
  findActiveOperationInTx,
  findPlanRevisionByIdInTx,
  findProductionPlanByIdInTx,
  getPlanningSummaryInTx,
  listActiveOperationIdsInTx,
  listPlanRevisionsInTx,
  listPlanningQueueInTx,
  listProductionPlansInTx,
  lockPlanRevisionForUpdateInTx,
  lockProductionPlanForUpdateInTx,
  lockWorkOrderPartForPlanningInTx,
  serializeBatch,
  serializeOperation,
  serializeToolRequirement,
  serializeUomQuantity,
  sumCommittedStandardBatchesInTx,
} from './production-plans.repository.js';
import type {
  CancelProductionPlanInput,
  CreateOperationInput,
  CreatePlanRevisionInput,
  CreateProductionBatchInput,
  CreateProductionPlanInput,
  CreateToolRequirementInput,
  EligibleMachinesInput,
  ListPlanningQueueQuery,
  ListProductionPlansQuery,
  ReleasePlanRevisionInput,
  ReorderOperationsInput,
  UpdateOperationInput,
  UpdatePlanRevisionInput,
  UpdateToolRequirementInput,
} from './production-plans.schemas.js';
import {
  PLAN_REVISION_STATUSES,
  type EligibleMachineEvaluationDto,
  type EligibleMachinesResultDto,
  type OperationToolRequirementDto,
  type PlanRevisionDetailDto,
  type PlanRevisionSummaryDto,
  type PlanValidationIssue,
  type PlanValidationResultDto,
  type PlanningQueueItemDto,
  type PlanningSummaryDto,
  type ProductionBatchDto,
  type ProductionOperationDto,
  type ProductionOperationStatus,
  type ProductionPlanDetailDto,
  type ProductionPlanListItemDto,
} from './production-plans.types.js';

const PLAN_READ_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
  USER_ROLES.QC,
];

const PLANNER_MACHINE_SEARCH_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
];

const PLAN_WRITE_ROLES: readonly UserRoleId[] = [USER_ROLES.PROGRAMMER_PLANNER];

const BATCH_READ_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
  USER_ROLES.QC,
  USER_ROLES.DISPATCH_BILLING,
];

const BATCH_CREATE_ROLES: readonly UserRoleId[] = [
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
];

const FLUTED_SUB_TYPES = new Set<string>([
  'END_MILL',
  'BALL_NOSE',
  'CHAMFER_MILL',
  'FACE_MILL',
  'DRILL',
  'REAMER',
  'TAP',
]);

function assertAllowedRole(
  roleId: UserRoleId,
  allowedRoles: readonly UserRoleId[],
  message: string,
): void {
  if (!allowedRoles.includes(roleId)) {
    throw new ForbiddenError(message);
  }
}

function normalizeOptionalDecimal(val: string | null | undefined): Prisma.Decimal | null {
  if (val === undefined || val === null) return null;
  return new Prisma.Decimal(val);
}

function deriveOperationStatus(input: {
  operationCategory: string;
  assignedMachineId: string | null;
  cncProgramNumber: string | null;
}): ProductionOperationStatus {
  if (!input.assignedMachineId) {
    return 'DRAFT';
  }
  if (input.operationCategory === 'CNC_MACHINING') {
    if (!input.cncProgramNumber || input.cncProgramNumber.trim() === '') {
      return 'DRAFT';
    }
  }
  return 'READY';
}

function validateToolCrossFieldsOrThrow(data: {
  toolSubType: string;
  flutes: number | null;
  minApMaxMm: string | null;
  minLReachMm: string | null;
  minOalMm: string | null;
}): void {
  const fieldErrors: Record<string, string[]> = {};
  if (
    !FLUTED_SUB_TYPES.has(data.toolSubType) &&
    data.toolSubType !== 'OTHER' &&
    data.flutes !== null
  ) {
    fieldErrors['flutes'] = [`flutes is not applicable for toolSubType ${data.toolSubType}`];
  }
  if (data.minApMaxMm && data.minOalMm && Number(data.minApMaxMm) > Number(data.minOalMm)) {
    fieldErrors['minApMaxMm'] = ['minApMaxMm cannot exceed minOalMm'];
  }
  if (data.minLReachMm && data.minOalMm && Number(data.minLReachMm) > Number(data.minOalMm)) {
    fieldErrors['minLReachMm'] = ['minLReachMm cannot exceed minOalMm'];
  }
  if (data.minApMaxMm && data.minLReachMm && Number(data.minApMaxMm) > Number(data.minLReachMm)) {
    fieldErrors['minApMaxMm'] = ['minApMaxMm cannot exceed minLReachMm'];
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new ValidationError('Invalid tool requirement specification.', fieldErrors);
  }
}

async function hydrateToolMatchCountsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  operations: ProductionOperationDto[],
): Promise<void> {
  for (const op of operations) {
    for (const req of op.toolRequirements) {
      req.availableMatchingToolsCount = await countMatchingAvailableToolsInTx(tx, companyId, {
        toolSubType: req.toolSubType,
        d1Mm: req.d1Mm,
        minApMaxMm: req.minApMaxMm,
        minLReachMm: req.minLReachMm,
        minOalMm: req.minOalMm,
        substrate: req.substrate,
        coating: req.coating,
        coolant: req.coolant,
        isoGroups: req.isoGroups,
      });
    }
  }
}

async function validateAssignedMachineInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
  maintenanceAck: boolean,
  maintenanceAckNotes: string | null | undefined,
) {
  const machine = await tx.machine.findFirst({
    where: { id: machineId, companyId },
    select: {
      id: true,
      machineCode: true,
      machineName: true,
      operationalStatus: true,
      archivedAt: true,
      axesConfiguration: true,
      xTravelMm: true,
      yTravelMm: true,
      zTravelMm: true,
      maxWorkpieceWeightKg: true,
    },
  });

  if (!machine) {
    throw new NotFoundError('Assigned machine not found.');
  }
  if (machine.archivedAt !== null) {
    throw new ConflictError('Archived machines cannot be assigned to production operations.');
  }
  if (machine.operationalStatus === 'BREAKDOWN') {
    throw new ConflictError(
      `Machine "${machine.machineCode}" is in BREAKDOWN status and cannot be assigned.`,
    );
  }
  if (machine.operationalStatus === 'MAINTENANCE') {
    if (!maintenanceAck) {
      throw new ConflictError(
        `Machine "${machine.machineCode}" is in MAINTENANCE status. Explicit planner acknowledgement (maintenanceWarningAcknowledged = true) and non-empty maintenanceAckNotes are required before assignment.`,
      );
    }
    const trimmedNotes = maintenanceAckNotes?.trim() ?? '';
    if (trimmedNotes.length === 0) {
      throw new ValidationError(
        `Machine "${machine.machineCode}" is in MAINTENANCE status and requires non-empty maintenanceAckNotes.`,
        {
          maintenanceAckNotes: [
            'Provide non-empty acknowledgement notes when assigning a machine in MAINTENANCE status.',
          ],
        },
      );
    }
    return { machine, trimmedMaintenanceAckNotes: trimmedNotes };
  }
  return { machine, trimmedMaintenanceAckNotes: null as string | null };
}

async function validatePreferredToolInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  preferredToolId: string,
): Promise<void> {
  const tool = await tx.tool.findFirst({
    where: { id: preferredToolId, companyId },
    select: { id: true, toolCode: true, status: true, archivedAt: true },
  });
  if (!tool) {
    throw new NotFoundError('Preferred tool not found.');
  }
  if (tool.archivedAt !== null || tool.status === 'RETIRED') {
    throw new ConflictError(
      `Preferred tool "${tool.toolCode}" is archived or retired and cannot be referenced.`,
    );
  }
}

async function recordAuditEventInTx(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    productionPlanId: string;
    planRevisionId?: string | null;
    eventType:
    | 'PLAN_CREATED'
    | 'REVISION_CREATED'
    | 'PLAN_RELEASED'
    | 'REVISION_SUPERSEDED'
    | 'PLAN_CANCELLED'
    | 'BATCH_CREATED'
    | 'QUANTITY_INCREASED';
    previousStatus?: string | null;
    newStatus?: string | null;
    actorUserId: string;
    remarks?: string | null;
    metadata?: Record<string, unknown> | null;
  },
): Promise<void> {
  await tx.productionPlanAuditEvent.create({
    data: {
      companyId: params.companyId,
      productionPlanId: params.productionPlanId,
      planRevisionId: params.planRevisionId ?? null,
      eventType: params.eventType,
      previousStatus: params.previousStatus ?? null,
      newStatus: params.newStatus ?? null,
      actorUserId: params.actorUserId,
      remarks: params.remarks ?? null,
      ...(params.metadata !== undefined && params.metadata !== null
        ? { metadata: params.metadata as Prisma.InputJsonValue }
        : {}),
    },
  });
}

function validateAndCheckPlannedQuantity(params: {
  plannedQuantityStr: string;
  requiredQuantity: Prisma.Decimal;
  committedStandardBatches: Prisma.Decimal;
  unitOfMeasure: WorkOrderUnitOfMeasure;
  quantityIncreaseReason: string | null;
}): Prisma.Decimal {
  if (!isValidQuantityForUom(params.plannedQuantityStr, params.unitOfMeasure)) {
    throw new ValidationError(
      `plannedQuantity is invalid for unit of measure ${params.unitOfMeasure}.`,
      {
        plannedQuantity: [
          `Quantity must match ${params.unitOfMeasure} precision rules (whole number for NOS/PCS/SET; up to 3 decimals for KG/M).`,
        ],
      },
    );
  }

  const plannedQty = new Prisma.Decimal(params.plannedQuantityStr);
  if (plannedQty.lt(params.requiredQuantity)) {
    throw new ValidationError(
      `Planned quantity (${params.plannedQuantityStr}) cannot be lower than Work Order Part required quantity (${serializeUomQuantity(params.requiredQuantity, params.unitOfMeasure)}).`,
      {
        plannedQuantity: [
          `Must be at least the required quantity (${serializeUomQuantity(params.requiredQuantity, params.unitOfMeasure)}).`,
        ],
      },
    );
  }

  if (plannedQty.lt(params.committedStandardBatches)) {
    throw new ConflictError(
      `Planned quantity (${params.plannedQuantityStr}) cannot be lower than already committed batch quantity (${serializeUomQuantity(params.committedStandardBatches, params.unitOfMeasure)}).`,
    );
  }

  if (
    plannedQty.gt(params.requiredQuantity) &&
    (!params.quantityIncreaseReason || params.quantityIncreaseReason.trim().length < 3)
  ) {
    throw new ValidationError(
      'Increasing planned quantity above Work Order Part required quantity requires a documented reason (at least 3 characters).',
      {
        quantityIncreaseReason: [
          'Provide a reason (minimum 3 characters) whenever plannedQuantity exceeds requiredQuantity.',
        ],
      },
    );
  }

  return plannedQty;
}

async function runRevisionValidationInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  planId: string,
  revisionId: string,
): Promise<PlanValidationResultDto> {
  const lockedPlan = await lockProductionPlanForUpdateInTx(tx, companyId, planId);
  if (!lockedPlan) {
    throw new NotFoundError('Production plan not found.');
  }

  const revLookup = await findPlanRevisionByIdInTx(tx, companyId, planId, revisionId);
  if (!revLookup) {
    throw new NotFoundError('Production plan revision not found.');
  }

  const { revision, unitOfMeasure } = revLookup;
  const errors: PlanValidationIssue[] = [];
  const warnings: PlanValidationIssue[] = [];

  if (lockedPlan.work_order_status !== 'RELEASED') {
    errors.push({
      code: 'WORK_ORDER_NOT_RELEASED',
      severity: 'ERROR',
      scope: 'PLAN',
      message: `Parent Work Order must be RELEASED (currently ${lockedPlan.work_order_status}).`,
    });
  }

  if (lockedPlan.part_archived_at !== null) {
    errors.push({
      code: 'WORK_ORDER_PART_ARCHIVED',
      severity: 'ERROR',
      scope: 'PLAN',
      message: 'Work Order Part is archived and cannot be released.',
    });
  }

  if (lockedPlan.status === 'CANCELLED') {
    errors.push({
      code: 'PLAN_CANCELLED',
      severity: 'ERROR',
      scope: 'PLAN',
      message: 'Production plan is CANCELLED.',
    });
  }

  if (revision.status !== 'DRAFT') {
    errors.push({
      code: 'REVISION_NOT_DRAFT',
      severity: 'ERROR',
      scope: 'REVISION',
      message: `Only DRAFT revisions can be released (current revision status is ${revision.status}).`,
    });
  }

  const committed = await sumCommittedStandardBatchesInTx(tx, companyId, planId);
  const requiredQty = new Prisma.Decimal(lockedPlan.required_quantity);
  const plannedQty = new Prisma.Decimal(revision.plannedQuantity);

  if (!isValidQuantityForUom(revision.plannedQuantity, unitOfMeasure)) {
    errors.push({
      code: 'INVALID_UOM_QUANTITY',
      severity: 'ERROR',
      scope: 'REVISION',
      message: `Planned quantity "${revision.plannedQuantity}" violates ${unitOfMeasure} precision rules.`,
    });
  }

  if (plannedQty.lt(requiredQty)) {
    errors.push({
      code: 'PLANNED_QTY_BELOW_REQUIRED',
      severity: 'ERROR',
      scope: 'REVISION',
      message: `Planned quantity (${revision.plannedQuantity}) cannot be lower than Work Order Part required quantity (${serializeUomQuantity(requiredQty, unitOfMeasure)}).`,
    });
  }

  if (plannedQty.lt(committed)) {
    errors.push({
      code: 'PLANNED_QTY_BELOW_COMMITTED',
      severity: 'ERROR',
      scope: 'REVISION',
      message: `Planned quantity (${revision.plannedQuantity}) is below already committed batch quantity (${serializeUomQuantity(committed, unitOfMeasure)}).`,
    });
  }

  if (
    plannedQty.gt(requiredQty) &&
    (!revision.quantityIncreaseReason || revision.quantityIncreaseReason.trim().length < 3)
  ) {
    errors.push({
      code: 'QUANTITY_INCREASE_REASON_REQUIRED',
      severity: 'ERROR',
      scope: 'REVISION',
      message: 'A documented reason is required when plannedQuantity exceeds requiredQuantity.',
    });
  }

  if (
    !revision.stockLengthMm ||
    !revision.stockWidthMm ||
    !revision.stockHeightMm ||
    !revision.stockWeightKg
  ) {
    warnings.push({
      code: 'RAW_STOCK_INCOMPLETE',
      severity: 'WARNING',
      scope: 'REVISION',
      message:
        'Raw stock dimensions or weight are incomplete on this revision. Record billet/bar envelope and weight where applicable.',
    });
  }

  if (revision.operations.length === 0) {
    errors.push({
      code: 'NO_OPERATIONS',
      severity: 'ERROR',
      scope: 'REVISION',
      message: 'At least one Production Operation is required before releasing a plan revision.',
    });
  }

  for (const op of revision.operations) {
    if (!op.assignedMachineId || !op.assignedMachine) {
      errors.push({
        code: 'OPERATION_MACHINE_REQUIRED',
        severity: 'ERROR',
        scope: 'OPERATION',
        operationId: op.id,
        operationNumber: op.operationNumber,
        message: `Operation ${op.operationNumber} (${op.operationName}) must have an assigned machine.`,
      });
    } else {
      const m = op.assignedMachine;
      if (m.archivedAt !== null) {
        errors.push({
          code: 'MACHINE_ARCHIVED',
          severity: 'ERROR',
          scope: 'MACHINE',
          operationId: op.id,
          operationNumber: op.operationNumber,
          message: `Operation ${op.operationNumber}: assigned machine "${m.machineCode}" is archived.`,
        });
      } else if (m.operationalStatus === 'BREAKDOWN') {
        errors.push({
          code: 'MACHINE_IN_BREAKDOWN',
          severity: 'ERROR',
          scope: 'MACHINE',
          operationId: op.id,
          operationNumber: op.operationNumber,
          message: `Operation ${op.operationNumber}: assigned machine "${m.machineCode}" is in BREAKDOWN status.`,
        });
      } else if (m.operationalStatus === 'MAINTENANCE') {
        const hasAckNotes = Boolean(op.maintenanceAckNotes && op.maintenanceAckNotes.trim().length > 0);
        if (!op.maintenanceWarningAcknowledged) {
          errors.push({
            code: 'MACHINE_MAINTENANCE_UNACKNOWLEDGED',
            severity: 'ERROR',
            scope: 'MACHINE',
            operationId: op.id,
            operationNumber: op.operationNumber,
            message: `Operation ${op.operationNumber}: machine "${m.machineCode}" is in MAINTENANCE status and requires explicit Planner acknowledgement and notes.`,
          });
        } else if (!hasAckNotes) {
          errors.push({
            code: 'MACHINE_MAINTENANCE_NOTES_REQUIRED',
            severity: 'ERROR',
            scope: 'MACHINE',
            operationId: op.id,
            operationNumber: op.operationNumber,
            message: `Operation ${op.operationNumber}: machine "${m.machineCode}" is in MAINTENANCE status and requires non-empty maintenanceAckNotes.`,
          });
        } else {
          warnings.push({
            code: 'MACHINE_IN_MAINTENANCE_ACKNOWLEDGED',
            severity: 'WARNING',
            scope: 'MACHINE',
            operationId: op.id,
            operationNumber: op.operationNumber,
            message: `Operation ${op.operationNumber}: machine "${m.machineCode}" is in MAINTENANCE status (acknowledged by Planner).`,
          });
        }
      }

      const wpL = op.workpieceLengthMm ?? revision.stockLengthMm;
      const wpW = op.workpieceWidthMm ?? revision.stockWidthMm;
      const wpH = op.workpieceHeightMm ?? revision.stockHeightMm;
      const wpWeight = op.workpieceWeightKg ?? revision.stockWeightKg;

      if (wpWeight && m.maxWorkpieceWeightKg !== null && Number(wpWeight) > m.maxWorkpieceWeightKg) {
        errors.push({
          code: 'WORKPIECE_EXCEEDS_MACHINE_WEIGHT',
          severity: 'ERROR',
          scope: 'MACHINE',
          operationId: op.id,
          operationNumber: op.operationNumber,
          message: `Operation ${op.operationNumber}: workpiece weight (${wpWeight} kg) exceeds machine "${m.machineCode}" limit (${m.maxWorkpieceWeightKg} kg).`,
        });
      }

      if (wpL && wpW && m.xTravelMm !== null && m.yTravelMm !== null) {
        const l = Number(wpL);
        const w = Number(wpW);
        const normalFit = l <= m.xTravelMm && w <= m.yTravelMm;
        const rotatedFit = w <= m.xTravelMm && l <= m.yTravelMm;
        if (!normalFit && !rotatedFit) {
          errors.push({
            code: 'WORKPIECE_EXCEEDS_MACHINE_XY_TRAVEL',
            severity: 'ERROR',
            scope: 'MACHINE',
            operationId: op.id,
            operationNumber: op.operationNumber,
            message: `Operation ${op.operationNumber}: workpiece XY (${wpL} x ${wpW} mm) exceeds machine "${m.machineCode}" travel (${m.xTravelMm} x ${m.yTravelMm} mm).`,
          });
        }
      }

      if (wpH && m.zTravelMm !== null && Number(wpH) > m.zTravelMm) {
        errors.push({
          code: 'WORKPIECE_EXCEEDS_MACHINE_Z_TRAVEL',
          severity: 'ERROR',
          scope: 'MACHINE',
          operationId: op.id,
          operationNumber: op.operationNumber,
          message: `Operation ${op.operationNumber}: workpiece height (${wpH} mm) exceeds machine "${m.machineCode}" Z travel (${m.zTravelMm} mm).`,
        });
      }
    }

    if (
      op.operationCategory === 'CNC_MACHINING' &&
      (!op.cncProgramNumber || op.cncProgramNumber.trim() === '')
    ) {
      errors.push({
        code: 'CNC_PROGRAM_NUMBER_REQUIRED',
        severity: 'ERROR',
        scope: 'OPERATION',
        operationId: op.id,
        operationNumber: op.operationNumber,
        message: `Operation ${op.operationNumber}: cncProgramNumber is required for CNC_MACHINING operations before release.`,
      });
    }

    for (const req of op.toolRequirements) {
      if (req.preferredTool) {
        if (req.preferredTool.archivedAt !== null || req.preferredTool.status === 'RETIRED') {
          errors.push({
            code: 'PREFERRED_TOOL_UNAVAILABLE',
            severity: 'ERROR',
            scope: 'TOOL',
            operationId: op.id,
            operationNumber: op.operationNumber,
            toolRequirementId: req.id,
            message: `Operation ${op.operationNumber}: preferred tool "${req.preferredTool.toolCode}" is archived or retired.`,
          });
        } else if (
          req.preferredTool.status !== 'AVAILABLE' ||
          Number(req.preferredTool.remainingLifeHours) <= 0
        ) {
          warnings.push({
            code: 'PREFERRED_TOOL_NOT_CURRENTLY_AVAILABLE',
            severity: 'WARNING',
            scope: 'TOOL',
            operationId: op.id,
            operationNumber: op.operationNumber,
            toolRequirementId: req.id,
            message: `Operation ${op.operationNumber}: preferred tool "${req.preferredTool.toolCode}" currently has status ${req.preferredTool.status}. Shop Floor IC may substitute another matching physical tool at execution.`,
          });
        }
      }

      if (req.isRequired) {
        const matchCount = await countMatchingAvailableToolsInTx(tx, companyId, {
          toolSubType: req.toolSubType,
          d1Mm: req.d1Mm,
          minApMaxMm: req.minApMaxMm,
          minLReachMm: req.minLReachMm,
          minOalMm: req.minOalMm,
          substrate: req.substrate,
          coating: req.coating,
          coolant: req.coolant,
          isoGroups: req.isoGroups,
        });
        if (matchCount === 0) {
          warnings.push({
            code: 'NO_AVAILABLE_MATCHING_TOOL',
            severity: 'WARNING',
            scope: 'TOOL',
            operationId: op.id,
            operationNumber: op.operationNumber,
            toolRequirementId: req.id,
            message: `Operation ${op.operationNumber} tool #${req.sequenceOrder} (${req.toolSubType}): 0 AVAILABLE physical tools in crib currently satisfy this requirement.`,
          });
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    planId,
    revisionId,
    revisionNumber: revision.revisionNumber,
    errors,
    warnings,
  };
}

export async function listPlanningQueue(query: ListPlanningQueueQuery): Promise<{
  items: PlanningQueueItemDto[];
  pagination: { page: number; limit: number; totalItems: number; totalPages: number };
}> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(actor.roleId, PLAN_READ_ROLES, 'You do not have permission to view the planning queue');

  const { items, totalItems } = await withTenantTransaction(async (tx) =>
    listPlanningQueueInTx(tx, actor.companyId, query),
  );

  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
    },
  };
}

export async function getPlanningSummary(): Promise<PlanningSummaryDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(actor.roleId, PLAN_READ_ROLES, 'You do not have permission to view planning summary');

  return withTenantTransaction(async (tx) => getPlanningSummaryInTx(tx, actor.companyId));
}

export async function listProductionPlans(query: ListProductionPlansQuery): Promise<{
  items: ProductionPlanListItemDto[];
  pagination: { page: number; limit: number; totalItems: number; totalPages: number };
}> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(actor.roleId, PLAN_READ_ROLES, 'You do not have permission to view production plans');

  const isShopFloor = actor.roleId === USER_ROLES.SHOP_FLOOR_IC;
  const effectiveQuery: ListProductionPlansQuery =
  isShopFloor && query.status === 'DRAFT'
    ? { ...query, status: 'RELEASED' }
    : query;

  const { items, totalItems } = await withTenantTransaction(async (tx) =>
    listProductionPlansInTx(tx, actor.companyId, effectiveQuery, {
      requireActiveReleasedRevision: isShopFloor,
    }),
  );

  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / query.limit)),
    },
  };
}

export async function getProductionPlanById(planId: string): Promise<ProductionPlanDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(actor.roleId, PLAN_READ_ROLES, 'You do not have permission to view this production plan');

  return withTenantTransaction(async (tx) => {
    const plan = await findProductionPlanByIdInTx(tx, actor.companyId, planId);
    if (!plan) {
      throw new NotFoundError('Production plan not found.');
    }

    if (actor.roleId === USER_ROLES.SHOP_FLOOR_IC && !plan.activeReleasedRevisionId) {
      throw new ForbiddenError('Only released production plans are available to Shop Floor In-Charge.');
    }

    if (plan.activeReleasedRevision) {
      await hydrateToolMatchCountsInTx(tx, actor.companyId, plan.activeReleasedRevision.operations);
    }

    if (actor.roleId === USER_ROLES.SHOP_FLOOR_IC && plan.currentRevision?.status === 'DRAFT') {
      plan.currentRevision = null;
      plan.revisions = plan.revisions.filter((r) => r.status !== 'DRAFT');
    } else if (plan.currentRevision) {
      await hydrateToolMatchCountsInTx(tx, actor.companyId, plan.currentRevision.operations);
    }

    return plan;
  });
}

export async function createProductionPlan(
  input: CreateProductionPlanInput,
): Promise<ProductionPlanDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can create production plans',
  );

  const created = await withTenantTransaction(
    async (tx) => {
      const lockedPart = await lockWorkOrderPartForPlanningInTx(
        tx,
        actor.companyId,
        input.workOrderPartId,
      );
      if (!lockedPart) {
        throw new NotFoundError('Work order part not found.');
      }
      if (lockedPart.archived_at !== null) {
        throw new ConflictError('Cannot create a production plan for an archived work order part.');
      }
      if (lockedPart.work_order_status !== 'RELEASED') {
        throw new ConflictError(
          `Work Order must be RELEASED before creating a production plan (currently ${lockedPart.work_order_status}).`,
        );
      }

      const existing = await tx.productionPlan.findFirst({
        where: { companyId: actor.companyId, workOrderPartId: input.workOrderPartId },
        select: { id: true, planNumber: true },
      });
      if (existing) {
        throw new ConflictError(
          `A production plan (${existing.planNumber}) already exists for this work order part.`,
        );
      }

      const uom = lockedPart.unit_of_measure as WorkOrderUnitOfMeasure;
      const requiredQty = new Prisma.Decimal(lockedPart.required_quantity);
      const plannedQtyStr =
        input.plannedQuantity ?? serializeUomQuantity(requiredQty, uom);

      const plannedQty = validateAndCheckPlannedQuantity({
        plannedQuantityStr: plannedQtyStr,
        requiredQuantity: requiredQty,
        committedStandardBatches: new Prisma.Decimal(0),
        unitOfMeasure: uom,
        quantityIncreaseReason: input.quantityIncreaseReason ?? null,
      });

      const planNumber = await allocateNextPlanNumberInTx(tx, actor.companyId);

      let planRow: { id: string };
      try {
        planRow = await tx.productionPlan.create({
          data: {
            companyId: actor.companyId,
            planNumber,
            workOrderPartId: input.workOrderPartId,
            status: 'DRAFT',
            createdById: actor.userId,
            updatedById: actor.userId,
          },
          select: { id: true },
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new ConflictError('A production plan already exists for this work order part.');
        }
        throw error;
      }

      const rev1 = await tx.productionPlanRevision.create({
        data: {
          companyId: actor.companyId,
          productionPlanId: planRow.id,
          revisionNumber: 1,
          status: 'DRAFT',
          plannedQuantity: plannedQty,
          quantityIncreaseReason: input.quantityIncreaseReason ?? null,
          stockForm: input.stockForm ?? null,
          stockLengthMm: normalizeOptionalDecimal(input.stockLengthMm),
          stockWidthMm: normalizeOptionalDecimal(input.stockWidthMm),
          stockHeightMm: normalizeOptionalDecimal(input.stockHeightMm),
          stockWeightKg: normalizeOptionalDecimal(input.stockWeightKg),
          stockNotes: input.stockNotes ?? null,
          notes: input.notes ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
        select: { id: true },
      });

      await tx.productionPlan.update({
        where: { id: planRow.id },
        data: { currentRevisionId: rev1.id },
      });

      await recordAuditEventInTx(tx, {
        companyId: actor.companyId,
        productionPlanId: planRow.id,
        planRevisionId: rev1.id,
        eventType: 'PLAN_CREATED',
        previousStatus: null,
        newStatus: 'DRAFT',
        actorUserId: actor.userId,
        remarks: `Production plan ${planNumber} created for part ${lockedPart.part_number} (Revision 1 DRAFT)`,
        metadata: {
          workOrderPartId: input.workOrderPartId,
          plannedQuantity: serializeUomQuantity(plannedQty, uom),
          unitOfMeasure: uom,
        },
      });

      if (plannedQty.gt(requiredQty)) {
        await recordAuditEventInTx(tx, {
          companyId: actor.companyId,
          productionPlanId: planRow.id,
          planRevisionId: rev1.id,
          eventType: 'QUANTITY_INCREASED',
          previousStatus: serializeUomQuantity(requiredQty, uom),
          newStatus: serializeUomQuantity(plannedQty, uom),
          actorUserId: actor.userId,
          remarks: input.quantityIncreaseReason ?? null,
          metadata: { revisionNumber: 1 },
        });
      }

      const fullPlan = await findProductionPlanByIdInTx(tx, actor.companyId, planRow.id);
      if (!fullPlan) {
        throw new NotFoundError('Production plan not found after creation.');
      }
      return fullPlan;
    },
    { retryOnTransientConflict: true },
  );

  logger.info(
    { companyId: actor.companyId, planId: created.id, planNumber: created.planNumber, userId: actor.userId },
    'Production plan created',
  );

  return created;
}

export async function listPlanRevisions(planId: string): Promise<PlanRevisionSummaryDto[]> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(actor.roleId, PLAN_READ_ROLES, 'You do not have permission to view plan revisions');

  return withTenantTransaction(async (tx) => {
    const plan = await tx.productionPlan.findFirst({
      where: { id: planId, companyId: actor.companyId },
      select: { id: true, activeReleasedRevisionId: true },
    });
    if (!plan) {
      throw new NotFoundError('Production plan not found.');
    }
    if (actor.roleId === USER_ROLES.SHOP_FLOOR_IC && !plan.activeReleasedRevisionId) {
      throw new ForbiddenError('Only released production plans are available to Shop Floor In-Charge.');
    }

    const revisions = await listPlanRevisionsInTx(tx, actor.companyId, planId);
    if (!revisions) {
      throw new NotFoundError('Production plan not found.');
    }
    return actor.roleId === USER_ROLES.SHOP_FLOOR_IC
      ? revisions.filter((r) => r.status !== 'DRAFT')
      : revisions;
  });
}

export async function getPlanRevisionById(
  planId: string,
  revisionId: string,
): Promise<PlanRevisionDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(actor.roleId, PLAN_READ_ROLES, 'You do not have permission to view plan revisions');

  return withTenantTransaction(async (tx) => {
    const result = await findPlanRevisionByIdInTx(tx, actor.companyId, planId, revisionId);
    if (!result) {
      throw new NotFoundError('Production plan revision not found.');
    }
    if (actor.roleId === USER_ROLES.SHOP_FLOOR_IC && result.revision.status === 'DRAFT') {
      throw new ForbiddenError('Unreleased DRAFT revisions are not visible to Shop Floor In-Charge.');
    }

    await hydrateToolMatchCountsInTx(tx, actor.companyId, result.revision.operations);
    return result.revision;
  });
}

export async function createPlanRevision(
  planId: string,
  input: CreatePlanRevisionInput,
): Promise<PlanRevisionDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can create production plan revisions',
  );

  const createdRevision = await withTenantTransaction(
    async (tx) => {
      const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
      if (!lockedPlan) {
        throw new NotFoundError('Production plan not found.');
      }
      if (lockedPlan.status === 'CANCELLED') {
        throw new ConflictError('Cannot create a revision for a CANCELLED production plan.');
      }
      if (lockedPlan.part_archived_at !== null || lockedPlan.work_order_status !== 'RELEASED') {
        throw new ConflictError(
          'Cannot create a new revision when the parent Work Order is not RELEASED or part is archived.',
        );
      }
      if (lockedPlan.status === 'DRAFT' || lockedPlan.status === 'REVISION_IN_PROGRESS') {
        throw new ConflictError(
          'A DRAFT revision already exists for this production plan. Complete or abandon it before starting another revision.',
        );
      }
      if (!lockedPlan.active_released_revision_id) {
        throw new ConflictError('No active released revision exists to supersede.');
      }

      const existingDraft = await tx.productionPlanRevision.findFirst({
        where: { companyId: actor.companyId, productionPlanId: planId, status: 'DRAFT' },
        select: { id: true },
      });
      if (existingDraft) {
        throw new ConflictError('A DRAFT revision already exists for this production plan.');
      }

      const sourceLookup = await findPlanRevisionByIdInTx(
        tx,
        actor.companyId,
        planId,
        lockedPlan.active_released_revision_id,
      );
      if (!sourceLookup) {
        throw new NotFoundError('Active released revision not found.');
      }
      const sourceRev = sourceLookup.revision;
      const uom = sourceLookup.unitOfMeasure;
      const requiredQty = new Prisma.Decimal(lockedPlan.required_quantity);
      const committed = await sumCommittedStandardBatchesInTx(tx, actor.companyId, planId);

      const plannedQtyStr = input.plannedQuantity ?? sourceRev.plannedQuantity;
      const sourcePlannedDec = new Prisma.Decimal(sourceRev.plannedQuantity);
      const requestedDec = new Prisma.Decimal(plannedQtyStr);

      const effectiveIncreaseReason =
        input.quantityIncreaseReason !== undefined
          ? input.quantityIncreaseReason
          : requestedDec.gt(sourcePlannedDec)
            ? null
            : sourceRev.quantityIncreaseReason;

      const plannedQty = validateAndCheckPlannedQuantity({
        plannedQuantityStr: plannedQtyStr,
        requiredQuantity: requiredQty,
        committedStandardBatches: committed,
        unitOfMeasure: uom,
        quantityIncreaseReason: effectiveIncreaseReason,
      });

      const maxRevAgg = await tx.productionPlanRevision.aggregate({
        where: { companyId: actor.companyId, productionPlanId: planId },
        _max: { revisionNumber: true },
      });
      const nextRevisionNumber = (maxRevAgg._max.revisionNumber ?? 1) + 1;

      const newRev = await tx.productionPlanRevision.create({
        data: {
          companyId: actor.companyId,
          productionPlanId: planId,
          revisionNumber: nextRevisionNumber,
          status: 'DRAFT',
          plannedQuantity: plannedQty,
          quantityIncreaseReason: effectiveIncreaseReason,
          stockForm: input.stockForm !== undefined ? input.stockForm : sourceRev.stockForm,
          stockLengthMm:
            input.stockLengthMm !== undefined
              ? normalizeOptionalDecimal(input.stockLengthMm)
              : normalizeOptionalDecimal(sourceRev.stockLengthMm),
          stockWidthMm:
            input.stockWidthMm !== undefined
              ? normalizeOptionalDecimal(input.stockWidthMm)
              : normalizeOptionalDecimal(sourceRev.stockWidthMm),
          stockHeightMm:
            input.stockHeightMm !== undefined
              ? normalizeOptionalDecimal(input.stockHeightMm)
              : normalizeOptionalDecimal(sourceRev.stockHeightMm),
          stockWeightKg:
            input.stockWeightKg !== undefined
              ? normalizeOptionalDecimal(input.stockWeightKg)
              : normalizeOptionalDecimal(sourceRev.stockWeightKg),
          stockNotes: input.stockNotes !== undefined ? input.stockNotes : sourceRev.stockNotes,
          supersedesRevisionId: sourceRev.id,
          changeReason: input.changeReason,
          notes: input.notes !== undefined ? input.notes : sourceRev.notes,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
        select: { id: true },
      });

      // Clone active operations, tool requirements, and attachment metadata into new DRAFT revision
      for (const op of sourceRev.operations) {
        const clonedOpStatus = deriveOperationStatus({
          operationCategory: op.operationCategory,
          assignedMachineId: op.assignedMachineId,
          cncProgramNumber: op.cncProgramNumber,
        });

        const clonedOp = await tx.productionOperation.create({
          data: {
            companyId: actor.companyId,
            planRevisionId: newRev.id,
            sequenceOrder: op.sequenceOrder,
            operationNumber: op.operationNumber,
            operationName: op.operationName,
            operationCategory: op.operationCategory,
            description: op.description,
            technicalInstructions: op.technicalInstructions,
            assignedMachineId: op.assignedMachineId,
            maintenanceWarningAcknowledged: op.maintenanceWarningAcknowledged,
            maintenanceAckNotes: op.maintenanceAckNotes,
            workpieceLengthMm: normalizeOptionalDecimal(op.workpieceLengthMm),
            workpieceWidthMm: normalizeOptionalDecimal(op.workpieceWidthMm),
            workpieceHeightMm: normalizeOptionalDecimal(op.workpieceHeightMm),
            workpieceWeightKg: normalizeOptionalDecimal(op.workpieceWeightKg),
            estimatedSetupMinutes: new Prisma.Decimal(op.estimatedSetupMinutes),
            estimatedCycleMinutesPerPiece: new Prisma.Decimal(op.estimatedCycleMinutesPerPiece),
            cncProgramNumber: op.cncProgramNumber,
            cncProgramRevision: op.cncProgramRevision,
            cncProgramReference: op.cncProgramReference,
            status: clonedOpStatus,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
          select: { id: true },
        });

        for (const req of op.toolRequirements) {
          await tx.productionOperationToolRequirement.create({
            data: {
              companyId: actor.companyId,
              productionOperationId: clonedOp.id,
              sequenceOrder: req.sequenceOrder,
              pocketNumber: req.pocketNumber,
              isRequired: req.isRequired,
              toolSubType: req.toolSubType,
              d1Mm: normalizeOptionalDecimal(req.d1Mm),
              rMm: normalizeOptionalDecimal(req.rMm),
              flutes: req.flutes,
              minApMaxMm: normalizeOptionalDecimal(req.minApMaxMm),
              minLReachMm: normalizeOptionalDecimal(req.minLReachMm),
              d2ShankMm: normalizeOptionalDecimal(req.d2ShankMm),
              minOalMm: normalizeOptionalDecimal(req.minOalMm),
              substrate: req.substrate,
              coating: req.coating,
              coolant: req.coolant,
              isoGroups: req.isoGroups ?? Prisma.JsonNull,
              estimatedCuttingMinutes: normalizeOptionalDecimal(req.estimatedCuttingMinutes),
              technicalNotes: req.technicalNotes,
              preferredToolId: req.preferredToolId,
              createdById: actor.userId,
              updatedById: actor.userId,
            },
          });
        }

        for (const att of op.attachments) {
          await tx.productionOperationAttachment.create({
            data: {
              companyId: actor.companyId,
              productionOperationId: clonedOp.id,
              attachmentType: att.attachmentType,
              fileName: att.fileName,
              mimeType: att.mimeType,
              fileSizeBytes: BigInt(att.fileSizeBytes),
              storageProvider: att.storageProvider,
              storageBucket: att.storageBucket,
              storageKey: att.storageKey,
              checksumSha256: att.checksumSha256,
              uploadStatus: att.uploadStatus,
              notes: att.notes,
              uploadedById: att.uploadedById,
            },
          });
        }
      }

      await tx.productionPlan.update({
        where: { id: planId },
        data: {
          currentRevisionId: newRev.id,
          status: 'REVISION_IN_PROGRESS',
          updatedById: actor.userId,
        },
      });

      await recordAuditEventInTx(tx, {
        companyId: actor.companyId,
        productionPlanId: planId,
        planRevisionId: newRev.id,
        eventType: 'REVISION_CREATED',
        previousStatus: lockedPlan.status,
        newStatus: 'REVISION_IN_PROGRESS',
        actorUserId: actor.userId,
        remarks: input.changeReason,
        metadata: {
          revisionNumber: nextRevisionNumber,
          supersedesRevisionId: sourceRev.id,
          supersedesRevisionNumber: sourceRev.revisionNumber,
        },
      });

      if (plannedQty.gt(sourcePlannedDec)) {
        await recordAuditEventInTx(tx, {
          companyId: actor.companyId,
          productionPlanId: planId,
          planRevisionId: newRev.id,
          eventType: 'QUANTITY_INCREASED',
          previousStatus: sourceRev.plannedQuantity,
          newStatus: serializeUomQuantity(plannedQty, uom),
          actorUserId: actor.userId,
          remarks: effectiveIncreaseReason,
          metadata: { revisionNumber: nextRevisionNumber },
        });
      }

      const detail = await findPlanRevisionByIdInTx(tx, actor.companyId, planId, newRev.id);
      if (!detail) {
        throw new NotFoundError('Revision not found after creation.');
      }
      await hydrateToolMatchCountsInTx(tx, actor.companyId, detail.revision.operations);
      return detail.revision;
    },
    { retryOnTransientConflict: true },
  );

  logger.info(
    {
      companyId: actor.companyId,
      planId,
      revisionId: createdRevision.id,
      revisionNumber: createdRevision.revisionNumber,
    },
    'Production plan revision created',
  );

  return createdRevision;
}

export async function updatePlanRevision(
  planId: string,
  revisionId: string,
  input: UpdatePlanRevisionInput,
): Promise<PlanRevisionDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can update production plan revisions',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) {
      throw new NotFoundError('Production plan not found.');
    }
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) {
      throw new NotFoundError('Production plan revision not found.');
    }
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status} and is immutable.`,
      );
    }

    const uom = lockedPlan.unit_of_measure as WorkOrderUnitOfMeasure;
    const requiredQty = new Prisma.Decimal(lockedPlan.required_quantity);
    const oldPlannedQty = new Prisma.Decimal(lockedRev.planned_quantity);
    const committed = await sumCommittedStandardBatchesInTx(tx, actor.companyId, planId);

    const nextPlannedQtyStr =
      input.plannedQuantity !== undefined
        ? input.plannedQuantity
        : serializeUomQuantity(oldPlannedQty, uom);
    const nextReason =
      input.quantityIncreaseReason !== undefined
        ? input.quantityIncreaseReason
        : lockedRev.quantity_increase_reason;

    const validatedPlannedQty = validateAndCheckPlannedQuantity({
      plannedQuantityStr: nextPlannedQtyStr,
      requiredQuantity: requiredQty,
      committedStandardBatches: committed,
      unitOfMeasure: uom,
      quantityIncreaseReason: nextReason,
    });

    await tx.productionPlanRevision.update({
      where: { id: revisionId },
      data: {
        ...(input.plannedQuantity !== undefined ? { plannedQuantity: validatedPlannedQty } : {}),
        ...(input.quantityIncreaseReason !== undefined
          ? { quantityIncreaseReason: input.quantityIncreaseReason }
          : {}),
        ...(input.stockForm !== undefined ? { stockForm: input.stockForm } : {}),
        ...(input.stockLengthMm !== undefined
          ? { stockLengthMm: normalizeOptionalDecimal(input.stockLengthMm) }
          : {}),
        ...(input.stockWidthMm !== undefined
          ? { stockWidthMm: normalizeOptionalDecimal(input.stockWidthMm) }
          : {}),
        ...(input.stockHeightMm !== undefined
          ? { stockHeightMm: normalizeOptionalDecimal(input.stockHeightMm) }
          : {}),
        ...(input.stockWeightKg !== undefined
          ? { stockWeightKg: normalizeOptionalDecimal(input.stockWeightKg) }
          : {}),
        ...(input.stockNotes !== undefined ? { stockNotes: input.stockNotes } : {}),
        ...(input.changeReason !== undefined ? { changeReason: input.changeReason } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        updatedById: actor.userId,
      },
    });

    if (validatedPlannedQty.gt(oldPlannedQty)) {
      await recordAuditEventInTx(tx, {
        companyId: actor.companyId,
        productionPlanId: planId,
        planRevisionId: revisionId,
        eventType: 'QUANTITY_INCREASED',
        previousStatus: serializeUomQuantity(oldPlannedQty, uom),
        newStatus: serializeUomQuantity(validatedPlannedQty, uom),
        actorUserId: actor.userId,
        remarks: nextReason,
        metadata: { revisionNumber: lockedRev.revision_number },
      });
    }

    const detail = await findPlanRevisionByIdInTx(tx, actor.companyId, planId, revisionId);
    if (!detail) {
      throw new NotFoundError('Production plan revision not found.');
    }
    await hydrateToolMatchCountsInTx(tx, actor.companyId, detail.revision.operations);
    return detail.revision;
  },
    { retryOnTransientConflict: true },
  );
}

export async function abandonDraftPlanRevision(
  planId: string,
  revisionId: string,
  cancellationReason: string,
): Promise<ProductionPlanDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can abandon draft revisions',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) {
      throw new NotFoundError('Production plan not found.');
    }
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Production plan is already CANCELLED.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) {
      throw new NotFoundError('Production plan revision not found.');
    }
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError('Only DRAFT revisions can be abandoned.');
    }
    if (!lockedPlan.active_released_revision_id) {
      throw new ConflictError(
        'Cannot delete the initial DRAFT revision of an unreleased plan. Cancel the production plan instead.',
      );
    }

    const now = new Date();
    await tx.productionOperation.updateMany({
      where: { companyId: actor.companyId, planRevisionId: revisionId, archivedAt: null },
      data: { status: 'CANCELLED', updatedById: actor.userId },
    });

    await tx.productionPlanRevision.update({
      where: { id: revisionId },
      data: {
        status: 'CANCELLED',
        cancelledById: actor.userId,
        cancelledAt: now,
        cancellationReason,
        updatedById: actor.userId,
      },
    });

    await tx.productionPlan.update({
      where: { id: planId },
      data: {
        currentRevisionId: lockedPlan.active_released_revision_id,
        status: 'RELEASED',
        updatedById: actor.userId,
      },
    });

    await recordAuditEventInTx(tx, {
      companyId: actor.companyId,
      productionPlanId: planId,
      planRevisionId: revisionId,
      eventType: 'PLAN_CANCELLED',
      previousStatus: 'REVISION_IN_PROGRESS',
      newStatus: 'RELEASED',
      actorUserId: actor.userId,
      remarks: `Abandoned DRAFT revision v${lockedRev.revision_number}: ${cancellationReason}`,
      metadata: {
        abandonedRevisionId: revisionId,
        abandonedRevisionNumber: lockedRev.revision_number,
        restoredRevisionId: lockedPlan.active_released_revision_id,
      },
    });

    const plan = await findProductionPlanByIdInTx(tx, actor.companyId, planId);
    if (!plan) {
      throw new NotFoundError('Production plan not found.');
    }
    return plan;
  });
}

export async function addOperation(
  planId: string,
  revisionId: string,
  input: CreateOperationInput,
): Promise<ProductionOperationDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can manage production operations',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) throw new NotFoundError('Production plan not found.');
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) throw new NotFoundError('Production plan revision not found.');
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status}; operations cannot be modified after release.`,
      );
    }

    let maintenanceAck = false;
    let maintenanceAckNotes: string | null = null;
    if (input.assignedMachineId) {
      const { machine, trimmedMaintenanceAckNotes } = await validateAssignedMachineInTx(
        tx,
        actor.companyId,
        input.assignedMachineId,
        input.maintenanceWarningAcknowledged,
        input.maintenanceAckNotes,
      );
      if (machine.operationalStatus === 'MAINTENANCE') {
        maintenanceAck = true;
        maintenanceAckNotes = trimmedMaintenanceAckNotes;
      }
    }

    const existingOps = await tx.productionOperation.findMany({
      where: { companyId: actor.companyId, planRevisionId: revisionId, archivedAt: null },
      orderBy: { sequenceOrder: 'asc' },
      select: { sequenceOrder: true, operationNumber: true },
    });

    const nextSeq =
      existingOps.length > 0
        ? Math.max(...existingOps.map((o) => o.sequenceOrder)) + 1
        : 1;

    let operationNumber = input.operationNumber?.trim();
    if (!operationNumber) {
      let candidateIndex = nextSeq * 10;
      const usedNumbers = new Set(existingOps.map((o) => o.operationNumber.toUpperCase()));
      while (usedNumbers.has(`OP-${String(candidateIndex).padStart(3, '0')}`)) {
        candidateIndex += 10;
      }
      operationNumber = `OP-${String(candidateIndex).padStart(3, '0')}`;
    } else if (
      existingOps.some((o) => o.operationNumber.toUpperCase() === operationNumber!.toUpperCase())
    ) {
      throw new ConflictError(
        `Operation number "${operationNumber}" already exists in this revision.`,
      );
    }

    const opStatus = deriveOperationStatus({
      operationCategory: input.operationCategory,
      assignedMachineId: input.assignedMachineId ?? null,
      cncProgramNumber: input.cncProgramNumber ?? null,
    });

    let createdId: string;
    try {
      const created = await tx.productionOperation.create({
        data: {
          companyId: actor.companyId,
          planRevisionId: revisionId,
          sequenceOrder: nextSeq,
          operationNumber,
          operationName: input.operationName,
          operationCategory: input.operationCategory,
          description: input.description ?? null,
          technicalInstructions: input.technicalInstructions ?? null,
          assignedMachineId: input.assignedMachineId ?? null,
          maintenanceWarningAcknowledged: maintenanceAck,
          maintenanceAckNotes,
          workpieceLengthMm: normalizeOptionalDecimal(input.workpieceLengthMm),
          workpieceWidthMm: normalizeOptionalDecimal(input.workpieceWidthMm),
          workpieceHeightMm: normalizeOptionalDecimal(input.workpieceHeightMm),
          workpieceWeightKg: normalizeOptionalDecimal(input.workpieceWeightKg),
          estimatedSetupMinutes: new Prisma.Decimal(input.estimatedSetupMinutes),
          estimatedCycleMinutesPerPiece: new Prisma.Decimal(input.estimatedCycleMinutesPerPiece),
          cncProgramNumber: input.cncProgramNumber ?? null,
          cncProgramRevision: input.cncProgramRevision ?? null,
          cncProgramReference: input.cncProgramReference ?? null,
          status: opStatus,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
        select: { id: true },
      });
      createdId = created.id;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictError(
          `Operation number or sequence conflicts with an existing operation in this revision.`,
        );
      }
      throw error;
    }

    const dto = await findActiveOperationInTx(tx, actor.companyId, revisionId, createdId);
    if (!dto) throw new NotFoundError('Operation not found after creation.');
    return dto;
  });
}

export async function updateOperation(
  planId: string,
  revisionId: string,
  operationId: string,
  input: UpdateOperationInput,
): Promise<ProductionOperationDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can manage production operations',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) throw new NotFoundError('Production plan not found.');
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) throw new NotFoundError('Production plan revision not found.');
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status}; operations cannot be modified after release.`,
      );
    }

    const existing = await findActiveOperationInTx(tx, actor.companyId, revisionId, operationId);
    if (!existing) {
      throw new NotFoundError('Production operation not found.');
    }

    if (
      input.operationNumber !== undefined &&
      input.operationNumber.toUpperCase() !== existing.operationNumber.toUpperCase()
    ) {
      const duplicate = await tx.productionOperation.findFirst({
        where: {
          companyId: actor.companyId,
          planRevisionId: revisionId,
          archivedAt: null,
          operationNumber: input.operationNumber,
          id: { not: operationId },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictError(
          `Operation number "${input.operationNumber}" already exists in this revision.`,
        );
      }
    }

    const nextMachineId =
      input.assignedMachineId !== undefined ? input.assignedMachineId : existing.assignedMachineId;
    const machineChanged =
      input.assignedMachineId !== undefined &&
      input.assignedMachineId !== existing.assignedMachineId;

    let nextMaintAck =
      input.maintenanceWarningAcknowledged !== undefined
        ? input.maintenanceWarningAcknowledged
        : machineChanged
          ? false
          : existing.maintenanceWarningAcknowledged;
    let nextMaintNotes =
      input.maintenanceAckNotes !== undefined
        ? input.maintenanceAckNotes
        : machineChanged
          ? null
          : existing.maintenanceAckNotes;

    if (nextMachineId) {
      const { machine, trimmedMaintenanceAckNotes } = await validateAssignedMachineInTx(
        tx,
        actor.companyId,
        nextMachineId,
        nextMaintAck,
        nextMaintNotes,
      );
      if (machine.operationalStatus !== 'MAINTENANCE') {
        nextMaintAck = false;
        nextMaintNotes = null;
      } else {
        nextMaintNotes = trimmedMaintenanceAckNotes;
      }
    } else {
      nextMaintAck = false;
      nextMaintNotes = null;
    }

    const nextCategory = input.operationCategory ?? existing.operationCategory;
    const nextProgramNumber =
      input.cncProgramNumber !== undefined ? input.cncProgramNumber : existing.cncProgramNumber;

    const nextStatus = deriveOperationStatus({
      operationCategory: nextCategory,
      assignedMachineId: nextMachineId,
      cncProgramNumber: nextProgramNumber,
    });

    try {
      await tx.productionOperation.update({
        where: { id: operationId },
        data: {
          ...(input.operationNumber !== undefined ? { operationNumber: input.operationNumber } : {}),
          ...(input.operationName !== undefined ? { operationName: input.operationName } : {}),
          ...(input.operationCategory !== undefined
            ? { operationCategory: input.operationCategory }
            : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.technicalInstructions !== undefined
            ? { technicalInstructions: input.technicalInstructions }
            : {}),
          ...(input.assignedMachineId !== undefined
            ? { assignedMachineId: input.assignedMachineId }
            : {}),
          maintenanceWarningAcknowledged: nextMaintAck,
          maintenanceAckNotes: nextMaintNotes,
          ...(input.workpieceLengthMm !== undefined
            ? { workpieceLengthMm: normalizeOptionalDecimal(input.workpieceLengthMm) }
            : {}),
          ...(input.workpieceWidthMm !== undefined
            ? { workpieceWidthMm: normalizeOptionalDecimal(input.workpieceWidthMm) }
            : {}),
          ...(input.workpieceHeightMm !== undefined
            ? { workpieceHeightMm: normalizeOptionalDecimal(input.workpieceHeightMm) }
            : {}),
          ...(input.workpieceWeightKg !== undefined
            ? { workpieceWeightKg: normalizeOptionalDecimal(input.workpieceWeightKg) }
            : {}),
          ...(input.estimatedSetupMinutes !== undefined
            ? { estimatedSetupMinutes: new Prisma.Decimal(input.estimatedSetupMinutes) }
            : {}),
          ...(input.estimatedCycleMinutesPerPiece !== undefined
            ? {
              estimatedCycleMinutesPerPiece: new Prisma.Decimal(
                input.estimatedCycleMinutesPerPiece,
              ),
            }
            : {}),
          ...(input.cncProgramNumber !== undefined
            ? { cncProgramNumber: input.cncProgramNumber }
            : {}),
          ...(input.cncProgramRevision !== undefined
            ? { cncProgramRevision: input.cncProgramRevision }
            : {}),
          ...(input.cncProgramReference !== undefined
            ? { cncProgramReference: input.cncProgramReference }
            : {}),
          status: nextStatus,
          updatedById: actor.userId,
        },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictError(
          `Operation number "${input.operationNumber ?? ''}" already exists in this revision.`,
        );
      }
      throw error;
    }

    const updated = await findActiveOperationInTx(tx, actor.companyId, revisionId, operationId);
    if (!updated) throw new NotFoundError('Production operation not found.');
    await hydrateToolMatchCountsInTx(tx, actor.companyId, [updated]);
    return updated;
  });
}

export async function removeOperation(
  planId: string,
  revisionId: string,
  operationId: string,
): Promise<{ removedOperationId: string; remainingCount: number }> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can remove production operations',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) throw new NotFoundError('Production plan not found.');
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) throw new NotFoundError('Production plan revision not found.');
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status}; operations cannot be deleted after release.`,
      );
    }

    const existing = await findActiveOperationInTx(tx, actor.companyId, revisionId, operationId);
    if (!existing) {
      throw new NotFoundError('Production operation not found.');
    }

    const now = new Date();
    await tx.productionOperationToolRequirement.updateMany({
      where: { companyId: actor.companyId, productionOperationId: operationId, archivedAt: null },
      data: { archivedAt: now, updatedById: actor.userId },
    });

    await tx.productionOperation.update({
      where: { id: operationId },
      data: {
        status: 'CANCELLED',
        archivedAt: now,
        updatedById: actor.userId,
      },
    });

    const remaining = await listActiveOperationIdsInTx(tx, actor.companyId, revisionId);
    if (remaining.length > 0) {
      await applyOperationSequenceOrderInTx(
        tx,
        actor.companyId,
        revisionId,
        remaining.map((r) => r.id),
        actor.userId,
      );
    }

    return {
      removedOperationId: operationId,
      remainingCount: remaining.length,
    };
  });
}

export async function reorderOperations(
  planId: string,
  revisionId: string,
  input: ReorderOperationsInput,
): Promise<ProductionOperationDto[]> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can reorder production operations',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) throw new NotFoundError('Production plan not found.');
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) throw new NotFoundError('Production plan revision not found.');
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status}; operations cannot be reordered after release.`,
      );
    }

    const activeOps = await listActiveOperationIdsInTx(tx, actor.companyId, revisionId);
    const activeSet = new Set(activeOps.map((o) => o.id));
    if (
      input.orderedOperationIds.length !== activeOps.length ||
      !input.orderedOperationIds.every((id) => activeSet.has(id))
    ) {
      throw new ValidationError(
        'orderedOperationIds must match the exact set of active operations in this revision.',
        {
          orderedOperationIds: [
            `Expected exact ${activeOps.length} active operation ID(s) belonging to this revision.`,
          ],
        },
      );
    }

    await applyOperationSequenceOrderInTx(
      tx,
      actor.companyId,
      revisionId,
      input.orderedOperationIds,
      actor.userId,
    );

    const updatedRev = await findPlanRevisionByIdInTx(tx, actor.companyId, planId, revisionId);
    if (!updatedRev) {
      throw new NotFoundError('Production plan revision not found.');
    }
    await hydrateToolMatchCountsInTx(tx, actor.companyId, updatedRev.revision.operations);
    return updatedRev.revision.operations;
  });
}

export async function addToolRequirement(
  planId: string,
  revisionId: string,
  operationId: string,
  input: CreateToolRequirementInput,
): Promise<OperationToolRequirementDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can manage operation tool requirements',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) throw new NotFoundError('Production plan not found.');
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) throw new NotFoundError('Production plan revision not found.');
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status}; tool requirements cannot be modified after release.`,
      );
    }

    const op = await findActiveOperationInTx(tx, actor.companyId, revisionId, operationId);
    if (!op) throw new NotFoundError('Production operation not found.');

    if (input.preferredToolId) {
      await validatePreferredToolInTx(tx, actor.companyId, input.preferredToolId);
    }

    const existingReqs = await tx.productionOperationToolRequirement.findMany({
      where: { companyId: actor.companyId, productionOperationId: operationId, archivedAt: null },
      orderBy: { sequenceOrder: 'asc' },
      select: { id: true, sequenceOrder: true },
    });
    const appendSeq =
      existingReqs.length > 0
        ? Math.max(...existingReqs.map((r) => r.sequenceOrder)) + 1
        : 1;

    const created = await tx.productionOperationToolRequirement.create({
      data: {
        companyId: actor.companyId,
        productionOperationId: operationId,
        sequenceOrder: appendSeq,
        pocketNumber: input.pocketNumber ?? null,
        isRequired: input.isRequired,
        toolSubType: input.toolSubType,
        d1Mm: normalizeOptionalDecimal(input.d1Mm),
        rMm: normalizeOptionalDecimal(input.rMm),
        flutes: input.flutes ?? null,
        minApMaxMm: normalizeOptionalDecimal(input.minApMaxMm),
        minLReachMm: normalizeOptionalDecimal(input.minLReachMm),
        d2ShankMm: normalizeOptionalDecimal(input.d2ShankMm),
        minOalMm: normalizeOptionalDecimal(input.minOalMm),
        substrate: input.substrate ?? null,
        coating: input.coating ?? null,
        coolant: input.coolant ?? null,
        isoGroups: input.isoGroups ?? Prisma.JsonNull,
        estimatedCuttingMinutes: normalizeOptionalDecimal(input.estimatedCuttingMinutes),
        technicalNotes: input.technicalNotes ?? null,
        preferredToolId: input.preferredToolId ?? null,
        createdById: actor.userId,
        updatedById: actor.userId,
      },
      select: { id: true },
    });

    if (input.sequenceOrder !== undefined && input.sequenceOrder <= existingReqs.length) {
      const reorderedIds = existingReqs.map((r) => r.id);
      const insertAt = Math.max(0, Math.min(reorderedIds.length, input.sequenceOrder - 1));
      reorderedIds.splice(insertAt, 0, created.id);
      await applyToolRequirementSequenceOrderInTx(
        tx,
        actor.companyId,
        operationId,
        reorderedIds,
        actor.userId,
      );
    }

    const row = await tx.productionOperationToolRequirement.findFirst({
      where: { id: created.id, companyId: actor.companyId },
      include: {
        preferredTool: {
          select: {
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
          },
        },
      },
    });
    if (!row) throw new NotFoundError('Tool requirement not found after creation.');

    const dto = serializeToolRequirement(row);
    dto.availableMatchingToolsCount = await countMatchingAvailableToolsInTx(tx, actor.companyId, {
      toolSubType: dto.toolSubType,
      d1Mm: dto.d1Mm,
      minApMaxMm: dto.minApMaxMm,
      minLReachMm: dto.minLReachMm,
      minOalMm: dto.minOalMm,
      substrate: dto.substrate,
      coating: dto.coating,
      coolant: dto.coolant,
      isoGroups: dto.isoGroups,
    });
    return dto;
  });
}

export async function updateToolRequirement(
  planId: string,
  revisionId: string,
  operationId: string,
  requirementId: string,
  input: UpdateToolRequirementInput,
): Promise<OperationToolRequirementDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can manage operation tool requirements',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) throw new NotFoundError('Production plan not found.');
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) throw new NotFoundError('Production plan revision not found.');
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status}; tool requirements cannot be modified after release.`,
      );
    }

    const op = await findActiveOperationInTx(tx, actor.companyId, revisionId, operationId);
    if (!op) throw new NotFoundError('Production operation not found.');

    const existing = op.toolRequirements.find((r) => r.id === requirementId);
    if (!existing) throw new NotFoundError('Tool requirement not found.');

    validateToolCrossFieldsOrThrow({
      toolSubType: input.toolSubType ?? existing.toolSubType,
      flutes: input.flutes !== undefined ? input.flutes : existing.flutes,
      minApMaxMm: input.minApMaxMm !== undefined ? input.minApMaxMm : existing.minApMaxMm,
      minLReachMm: input.minLReachMm !== undefined ? input.minLReachMm : existing.minLReachMm,
      minOalMm: input.minOalMm !== undefined ? input.minOalMm : existing.minOalMm,
    });

    if (input.preferredToolId) {
      await validatePreferredToolInTx(tx, actor.companyId, input.preferredToolId);
    }

    await tx.productionOperationToolRequirement.update({
      where: { id: requirementId },
      data: {
        ...(input.pocketNumber !== undefined ? { pocketNumber: input.pocketNumber } : {}),
        ...(input.isRequired !== undefined ? { isRequired: input.isRequired } : {}),
        ...(input.toolSubType !== undefined ? { toolSubType: input.toolSubType } : {}),
        ...(input.d1Mm !== undefined ? { d1Mm: normalizeOptionalDecimal(input.d1Mm) } : {}),
        ...(input.rMm !== undefined ? { rMm: normalizeOptionalDecimal(input.rMm) } : {}),
        ...(input.flutes !== undefined ? { flutes: input.flutes } : {}),
        ...(input.minApMaxMm !== undefined
          ? { minApMaxMm: normalizeOptionalDecimal(input.minApMaxMm) }
          : {}),
        ...(input.minLReachMm !== undefined
          ? { minLReachMm: normalizeOptionalDecimal(input.minLReachMm) }
          : {}),
        ...(input.d2ShankMm !== undefined
          ? { d2ShankMm: normalizeOptionalDecimal(input.d2ShankMm) }
          : {}),
        ...(input.minOalMm !== undefined
          ? { minOalMm: normalizeOptionalDecimal(input.minOalMm) }
          : {}),
        ...(input.substrate !== undefined ? { substrate: input.substrate } : {}),
        ...(input.coating !== undefined ? { coating: input.coating } : {}),
        ...(input.coolant !== undefined ? { coolant: input.coolant } : {}),
        ...(input.isoGroups !== undefined
          ? { isoGroups: input.isoGroups === null ? Prisma.JsonNull : input.isoGroups }
          : {}),
        ...(input.estimatedCuttingMinutes !== undefined
          ? { estimatedCuttingMinutes: normalizeOptionalDecimal(input.estimatedCuttingMinutes) }
          : {}),
        ...(input.technicalNotes !== undefined ? { technicalNotes: input.technicalNotes } : {}),
        ...(input.preferredToolId !== undefined
          ? { preferredToolId: input.preferredToolId }
          : {}),
        updatedById: actor.userId,
      },
    });

    if (input.sequenceOrder !== undefined && input.sequenceOrder !== existing.sequenceOrder) {
      const siblingIds = op.toolRequirements
        .filter((r) => r.id !== requirementId)
        .map((r) => r.id);
      const insertAt = Math.max(0, Math.min(siblingIds.length, input.sequenceOrder - 1));
      siblingIds.splice(insertAt, 0, requirementId);
      await applyToolRequirementSequenceOrderInTx(
        tx,
        actor.companyId,
        operationId,
        siblingIds,
        actor.userId,
      );
    }

    const row = await tx.productionOperationToolRequirement.findFirst({
      where: { id: requirementId, companyId: actor.companyId },
      include: {
        preferredTool: {
          select: {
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
          },
        },
      },
    });
    if (!row) throw new NotFoundError('Tool requirement not found.');

    const dto = serializeToolRequirement(row);
    dto.availableMatchingToolsCount = await countMatchingAvailableToolsInTx(tx, actor.companyId, {
      toolSubType: dto.toolSubType,
      d1Mm: dto.d1Mm,
      minApMaxMm: dto.minApMaxMm,
      minLReachMm: dto.minLReachMm,
      minOalMm: dto.minOalMm,
      substrate: dto.substrate,
      coating: dto.coating,
      coolant: dto.coolant,
      isoGroups: dto.isoGroups,
    });
    return dto;
  });
}

export async function removeToolRequirement(
  planId: string,
  revisionId: string,
  operationId: string,
  requirementId: string,
): Promise<{ removedToolRequirementId: string; remainingCount: number }> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can remove operation tool requirements',
  );

  return withTenantTransaction(async (tx) => {
    const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
    if (!lockedPlan) throw new NotFoundError('Production plan not found.');
    if (lockedPlan.status === 'CANCELLED') {
      throw new ConflictError('Cannot modify a CANCELLED production plan.');
    }

    const lockedRev = await lockPlanRevisionForUpdateInTx(tx, actor.companyId, planId, revisionId);
    if (!lockedRev) throw new NotFoundError('Production plan revision not found.');
    if (lockedRev.status !== 'DRAFT') {
      throw new ConflictError(
        `Revision v${lockedRev.revision_number} is ${lockedRev.status}; tool requirements cannot be deleted after release.`,
      );
    }

    const op = await findActiveOperationInTx(tx, actor.companyId, revisionId, operationId);
    if (!op) throw new NotFoundError('Production operation not found.');

    const existing = op.toolRequirements.find((r) => r.id === requirementId);
    if (!existing) throw new NotFoundError('Tool requirement not found.');

    await tx.productionOperationToolRequirement.update({
      where: { id: requirementId },
      data: { archivedAt: new Date(), updatedById: actor.userId },
    });

    const remainingIds = op.toolRequirements
      .filter((r) => r.id !== requirementId)
      .map((r) => r.id);
    if (remainingIds.length > 0) {
      await applyToolRequirementSequenceOrderInTx(
        tx,
        actor.companyId,
        operationId,
        remainingIds,
        actor.userId,
      );
    }

    return {
      removedToolRequirementId: requirementId,
      remainingCount: remainingIds.length,
    };
  });
}

export async function validatePlanRevision(
  planId: string,
  revisionId: string,
): Promise<PlanValidationResultDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can validate production plans',
  );

  return withTenantTransaction(async (tx) =>
    runRevisionValidationInTx(tx, actor.companyId, planId, revisionId),
  );
}

export async function releasePlanRevision(
  planId: string,
  revisionId: string,
  input?: ReleasePlanRevisionInput,
): Promise<ProductionPlanDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can release production plans',
  );

  const released = await withTenantTransaction(
    async (tx) => {
      const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
      if (!lockedPlan) {
        throw new NotFoundError('Production plan not found.');
      }

      const lockedTargetRev = await lockPlanRevisionForUpdateInTx(
        tx,
        actor.companyId,
        planId,
        revisionId,
      );
      if (!lockedTargetRev) {
        throw new NotFoundError('Production plan revision not found.');
      }

      const validation = await runRevisionValidationInTx(tx, actor.companyId, planId, revisionId);
      if (!validation.valid) {
        throw new ConflictError(
          validation.errors[0]?.message ?? 'Production plan revision failed pre-release validation.',
          {
            errors: validation.errors,
            warnings: validation.warnings,
          },
        );
      }

      const now = new Date();
      const priorReleasedRevId = lockedPlan.active_released_revision_id;
      let priorReleasedRevNum: number | null = null;

      // Supersede the previous RELEASED revision first to honor idx_plan_revisions_one_released
      if (priorReleasedRevId && priorReleasedRevId !== revisionId) {
        const priorLocked = await lockPlanRevisionForUpdateInTx(
          tx,
          actor.companyId,
          planId,
          priorReleasedRevId,
        );
        if (priorLocked && priorLocked.status === PLAN_REVISION_STATUSES[1]) {
          priorReleasedRevNum = priorLocked.revision_number;
          await tx.productionPlanRevision.update({
            where: { id: priorReleasedRevId },
            data: {
              status: 'SUPERSEDED',
              updatedById: actor.userId,
            },
          });
        }
      }

      await tx.productionOperation.updateMany({
        where: {
          companyId: actor.companyId,
          planRevisionId: revisionId,
          archivedAt: null,
        },
        data: {
          status: 'RELEASED',
          updatedById: actor.userId,
        },
      });

      await tx.productionPlanRevision.update({
        where: { id: revisionId },
        data: {
          status: 'RELEASED',
          releasedById: actor.userId,
          releasedAt: now,
          updatedById: actor.userId,
        },
      });

      await tx.productionPlan.update({
        where: { id: planId },
        data: {
          status: 'RELEASED',
          currentRevisionId: revisionId,
          activeReleasedRevisionId: revisionId,
          updatedById: actor.userId,
        },
      });

      if (priorReleasedRevId && priorReleasedRevNum !== null) {
        await recordAuditEventInTx(tx, {
          companyId: actor.companyId,
          productionPlanId: planId,
          planRevisionId: priorReleasedRevId,
          eventType: 'REVISION_SUPERSEDED',
          previousStatus: 'RELEASED',
          newStatus: 'SUPERSEDED',
          actorUserId: actor.userId,
          remarks: `Superseded by revision v${lockedTargetRev.revision_number}`,
          metadata: {
            supersededByRevisionId: revisionId,
            supersededByRevisionNumber: lockedTargetRev.revision_number,
          },
        });
      }

      await recordAuditEventInTx(tx, {
        companyId: actor.companyId,
        productionPlanId: planId,
        planRevisionId: revisionId,
        eventType: 'PLAN_RELEASED',
        previousStatus: lockedPlan.status,
        newStatus: 'RELEASED',
        actorUserId: actor.userId,
        remarks:
          input?.notes ??
          `Revision v${lockedTargetRev.revision_number} released for shop floor batching`,
        metadata: {
          revisionNumber: lockedTargetRev.revision_number,
          warningCount: validation.warnings.length,
        },
      });

      const fullPlan = await findProductionPlanByIdInTx(tx, actor.companyId, planId);
      if (!fullPlan) throw new NotFoundError('Production plan not found.');
      if (fullPlan.activeReleasedRevision) {
        await hydrateToolMatchCountsInTx(
          tx,
          actor.companyId,
          fullPlan.activeReleasedRevision.operations,
        );
      }
      if (fullPlan.currentRevision && fullPlan.currentRevision.id !== fullPlan.activeReleasedRevision?.id) {
        await hydrateToolMatchCountsInTx(tx, actor.companyId, fullPlan.currentRevision.operations);
      }
      return fullPlan;
    },
    { retryOnTransientConflict: true },
  );

  logger.info(
    {
      companyId: actor.companyId,
      planId: released.id,
      planNumber: released.planNumber,
      activeReleasedRevisionId: released.activeReleasedRevisionId,
    },
    'Production plan revision released',
  );

  return released;
}

export async function cancelProductionPlan(
  planId: string,
  input: CancelProductionPlanInput,
): Promise<ProductionPlanDetailDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLAN_WRITE_ROLES,
    'Only Programmer / Planner users can cancel production plans',
  );

  const cancelled = await withTenantTransaction(
    async (tx) => {
      // Canonical lock order: work_orders -> work_order_parts -> production_plans -> revisions -> batches
      const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
      if (!lockedPlan) throw new NotFoundError('Production plan not found.');
      if (lockedPlan.status === 'CANCELLED') {
        throw new ConflictError('Production plan is already CANCELLED.');
      }

      const draftRevs = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT r.id
        FROM public.production_plan_revisions r
        WHERE r.company_id = ${actor.companyId}::uuid
          AND r.production_plan_id = ${planId}::uuid
          AND r.status = 'DRAFT'
        ORDER BY r.id ASC
        FOR UPDATE OF r
      `;

      const lockedBatches = await tx.$queryRaw<
        Array<{ id: string; batch_number: string; status: string }>
      >`
        SELECT b.id, b.batch_number, b.status
        FROM public.production_batches b
        WHERE b.company_id = ${actor.companyId}::uuid
          AND b.production_plan_id = ${planId}::uuid
        ORDER BY b.id ASC
        FOR UPDATE OF b
      `;

      const activeFloorBatch = lockedBatches.find((b) =>
        b.status === 'RELEASED_TO_FLOOR' ||
        b.status === 'IN_PROGRESS' ||
        b.status === 'COMPLETED',
      );
      if (activeFloorBatch) {
        throw new ConflictError(
          `Cannot cancel production plan while batch ${activeFloorBatch.batch_number} is ${activeFloorBatch.status}.`,
        );
      }

      const now = new Date();
      const plannedBatchIds = lockedBatches
        .filter((b) => b.status === 'PLANNED')
        .map((b) => b.id);

      if (plannedBatchIds.length > 0) {
        await tx.productionBatch.updateMany({
          where: {
            companyId: actor.companyId,
            id: { in: plannedBatchIds },
            status: 'PLANNED',
          },
          data: {
            status: 'CANCELLED',
            updatedById: actor.userId,
          },
        });
      }

      // Preserve historical RELEASED and SUPERSEDED revisions & their operations;
      // only DRAFT revisions (and their operations) transition to CANCELLED.
      if (draftRevs.length > 0) {
        const draftRevIds = draftRevs.map((r) => r.id);
        await tx.productionOperation.updateMany({
          where: {
            companyId: actor.companyId,
            planRevisionId: { in: draftRevIds },
            archivedAt: null,
          },
          data: {
            status: 'CANCELLED',
            updatedById: actor.userId,
          },
        });

        await tx.productionPlanRevision.updateMany({
          where: {
            companyId: actor.companyId,
            id: { in: draftRevIds },
          },
          data: {
            status: 'CANCELLED',
            cancelledById: actor.userId,
            cancelledAt: now,
            cancellationReason: input.cancellationReason,
            updatedById: actor.userId,
          },
        });
      }

      await tx.productionPlan.update({
        where: { id: planId },
        data: {
          status: 'CANCELLED',
          activeReleasedRevisionId: null,
          updatedById: actor.userId,
        },
      });

      await recordAuditEventInTx(tx, {
        companyId: actor.companyId,
        productionPlanId: planId,
        planRevisionId: lockedPlan.current_revision_id,
        eventType: 'PLAN_CANCELLED',
        previousStatus: lockedPlan.status,
        newStatus: 'CANCELLED',
        actorUserId: actor.userId,
        remarks: input.cancellationReason,
        metadata: {
          cancellationReason: input.cancellationReason,
          cancelledById: actor.userId,
          cancelledAt: now.toISOString(),
        },
      });

      const fullPlan = await findProductionPlanByIdInTx(tx, actor.companyId, planId);
      if (!fullPlan) throw new NotFoundError('Production plan not found.');
      return fullPlan;
    },
    { retryOnTransientConflict: true },
  );

  logger.info(
    { companyId: actor.companyId, planId: cancelled.id, planNumber: cancelled.planNumber },
    'Production plan cancelled',
  );

  return cancelled;
}

export async function listPlanBatches(planId: string): Promise<{
  planId: string;
  planNumber: string;
  unitOfMeasure: WorkOrderUnitOfMeasure;
  activeReleasedRevisionId: string | null;
  plannedQuantity: string | null;
  committedBatchQuantity: string;
  remainingUncommittedQuantity: string | null;
  items: ProductionBatchDto[];
}> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    BATCH_READ_ROLES,
    'You do not have permission to view production batches',
  );

  return withTenantTransaction(async (tx) => {
    const plan = await findProductionPlanByIdInTx(tx, actor.companyId, planId);
    if (!plan) {
      throw new NotFoundError('Production plan not found.');
    }
    if (actor.roleId === USER_ROLES.SHOP_FLOOR_IC && !plan.activeReleasedRevisionId) {
      throw new ForbiddenError('Only released production plans have shop floor batches.');
    }

    return {
      planId: plan.id,
      planNumber: plan.planNumber,
      unitOfMeasure: plan.workOrderPart.unitOfMeasure,
      activeReleasedRevisionId: plan.activeReleasedRevisionId,
      plannedQuantity:
        plan.activeReleasedRevision?.plannedQuantity ?? plan.currentRevision?.plannedQuantity ?? null,
      committedBatchQuantity: plan.committedBatchQuantity,
      remainingUncommittedQuantity: plan.remainingUncommittedQuantity,
      items: plan.batches,
    };
  });
}

export async function createProductionBatch(
  planId: string,
  input: CreateProductionBatchInput,
): Promise<{
  batch: ProductionBatchDto;
  unitOfMeasure: WorkOrderUnitOfMeasure;
  activeReleasedRevisionNumber: number;
  plannedQuantity: string;
  committedBatchQuantity: string;
  remainingUncommittedQuantity: string;
}> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    BATCH_CREATE_ROLES,
    'Only Programmer / Planner or Shop Floor In-Charge users can create production batches',
  );

  const result = await withTenantTransaction(
    async (tx) => {
      const lockedPlan = await lockProductionPlanForUpdateInTx(tx, actor.companyId, planId);
      if (!lockedPlan) {
        throw new NotFoundError('Production plan not found.');
      }

      if (lockedPlan.work_order_status !== 'RELEASED' || lockedPlan.part_archived_at !== null) {
        throw new ConflictError(
          'Cannot create batches unless the parent Work Order is RELEASED and the part is active.',
        );
      }

      if (
        (lockedPlan.status !== 'RELEASED' && lockedPlan.status !== 'REVISION_IN_PROGRESS') ||
        !lockedPlan.active_released_revision_id
      ) {
        throw new ConflictError(
          'Batches can only be created when the production plan has an active RELEASED revision.',
        );
      }

      const activeRev = await lockPlanRevisionForUpdateInTx(
        tx,
        actor.companyId,
        planId,
        lockedPlan.active_released_revision_id,
      );
      if (!activeRev || activeRev.status !== 'RELEASED') {
        throw new ConflictError('Active released revision is unavailable for batch creation.');
      }

      const uom = lockedPlan.unit_of_measure as WorkOrderUnitOfMeasure;
      if (!isValidQuantityForUom(input.batchQuantity, uom)) {
        throw new ValidationError(
          `batchQuantity is invalid for unit of measure ${uom}.`,
          {
            batchQuantity: [
              `Batch quantity must match ${uom} precision rules (whole number for NOS/PCS/SET; up to 3 decimals for KG/M).`,
            ],
          },
        );
      }

      const batchQty = new Prisma.Decimal(input.batchQuantity);
      const revPlannedQty = new Prisma.Decimal(activeRev.planned_quantity);
      const committedBefore = await sumCommittedStandardBatchesInTx(tx, actor.companyId, planId);
      const remainingBefore = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        revPlannedQty.minus(committedBefore),
      );

      if (committedBefore.plus(batchQty).gt(revPlannedQty)) {
        throw new ConflictError(
          `Requested batch quantity (${serializeUomQuantity(batchQty, uom)}) exceeds remaining uncommitted quantity (${serializeUomQuantity(remainingBefore, uom)}) on released revision v${activeRev.revision_number}.`,
        );
      }

      const batchNumber = await allocateNextBatchNumberInTx(tx, actor.companyId);

      const createdRow = await tx.productionBatch.create({
        data: {
          companyId: actor.companyId,
          batchNumber,
          workOrderPartId: lockedPlan.work_order_part_id,
          productionPlanId: planId,
          planRevisionId: activeRev.id,
          batchQuantity: batchQty,
          goodQuantity: new Prisma.Decimal(0),
          rejectedQuantity: new Prisma.Decimal(0),
          reworkQuantity: new Prisma.Decimal(0),
          scrapQuantity: new Prisma.Decimal(0),
          batchType: 'STANDARD',
          status: 'PLANNED',
          notes: input.notes ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
        include: {
          planRevision: { select: { revisionNumber: true } },
        },
      });

      const committedAfter = committedBefore.plus(batchQty);
      const remainingAfter = Prisma.Decimal.max(
        new Prisma.Decimal(0),
        revPlannedQty.minus(committedAfter),
      );

      await recordAuditEventInTx(tx, {
        companyId: actor.companyId,
        productionPlanId: planId,
        planRevisionId: activeRev.id,
        eventType: 'BATCH_CREATED',
        previousStatus: serializeUomQuantity(committedBefore, uom),
        newStatus: serializeUomQuantity(committedAfter, uom),
        actorUserId: actor.userId,
        remarks: `Created batch ${batchNumber} for ${serializeUomQuantity(batchQty, uom)} ${uom} against revision v${activeRev.revision_number}`,
        metadata: {
          batchId: createdRow.id,
          batchNumber,
          batchQuantity: serializeUomQuantity(batchQty, uom),
          unitOfMeasure: uom,
          planRevisionId: activeRev.id,
          revisionNumber: activeRev.revision_number,
        },
      });

      return {
        batch: serializeBatch(createdRow, uom),
        unitOfMeasure: uom,
        activeReleasedRevisionNumber: activeRev.revision_number,
        plannedQuantity: serializeUomQuantity(revPlannedQty, uom),
        committedBatchQuantity: serializeUomQuantity(committedAfter, uom),
        remainingUncommittedQuantity: serializeUomQuantity(remainingAfter, uom),
      };
    },
    { retryOnTransientConflict: true },
  );

  logger.info(
    {
      companyId: actor.companyId,
      planId,
      batchId: result.batch.id,
      batchNumber: result.batch.batchNumber,
      revisionId: result.batch.planRevisionId,
    },
    'Production batch created',
  );

  return result;
}

function evaluateMachineEligibility(
  machine: MachineListItemDto,
  criteria: {
    lengthMm: number | null;
    widthMm: number | null;
    heightMm: number | null;
    weightKg: number | null;
    clearanceXMm: number;
    clearanceYMm: number;
    clearanceZMm: number;
    allow90DegXyRotation: boolean;
    requiredAxes?: MachineAxesConfiguration | undefined;
    preferredSubtype?: string | undefined;
    requiresTsc: boolean;
    requiredCoolantTypes?: readonly MachineCoolantType[] | undefined;
    minToolsRequired?: number | undefined;
    manufacturer?: string | undefined;
    model?: string | undefined;
    shopFloorBay?: string | undefined;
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
    materialGroup?: Iso513MaterialGroup | undefined;
  },
): EligibleMachineEvaluationDto {
  const failedReasons: string[] = [];
  const preferenceMismatches: string[] = [];
  const warnings: string[] = [];
  let requiresMaintenanceAcknowledgement = false;
  let rotatedOrientationMatched = false;

  // Hard eligibility safety rules (never downgraded to preference mismatches)
  if (machine.operationalStatus === 'BREAKDOWN') {
    failedReasons.push('Machine is currently in BREAKDOWN status and is blocked from assignment.');
  } else if (machine.operationalStatus === 'MAINTENANCE') {
    requiresMaintenanceAcknowledgement = true;
    warnings.push(
      'Machine is currently in MAINTENANCE status. Explicit planner acknowledgement is required.',
    );
  }

  if (criteria.requiredAxes) {
    if (!machine.axesConfiguration) {
      failedReasons.push(
        `Machine axes configuration is not specified (requires ${criteria.requiredAxes}).`,
      );
    } else {
      const satisfiedTargets = PLANNER_AXIS_SATISFACTION_MAP[machine.axesConfiguration];
      if (!satisfiedTargets.includes(criteria.requiredAxes)) {
        failedReasons.push(
          `Machine axes (${machine.axesConfiguration}) cannot satisfy required ${criteria.requiredAxes}.`,
        );
      }
    }
  }

  const requiredCoolants = new Set<MachineCoolantType>(criteria.requiredCoolantTypes ?? []);
  if (criteria.requiresTsc) {
    requiredCoolants.add('THROUGH_SPINDLE_TSC');
  }
  for (const coolant of requiredCoolants) {
    if (!machine.coolantTypes.includes(coolant)) {
      if (coolant === 'THROUGH_SPINDLE_TSC') {
        failedReasons.push(
          'Machine does not support Through-Spindle Coolant (THROUGH_SPINDLE_TSC).',
        );
      } else {
        failedReasons.push(`Machine does not support required coolant capability (${coolant}).`);
      }
    }
  }

  if (criteria.minToolsRequired !== undefined) {
    if (machine.atcCapacity === null) {
      warnings.push('Machine ATC capacity is not specified; verify magazine capacity manually.');
    } else if (machine.atcCapacity < criteria.minToolsRequired) {
      failedReasons.push(
        `Machine ATC capacity (${machine.atcCapacity}) is below minimum required tools (${criteria.minToolsRequired}).`,
      );
    }
  }

  if (criteria.weightKg !== null) {
    if (machine.maxWorkpieceWeightKg === null) {
      warnings.push('Machine maximum workpiece weight limit is not specified.');
    } else if (criteria.weightKg > machine.maxWorkpieceWeightKg) {
      failedReasons.push(
        `Workpiece weight (${criteria.weightKg} kg) exceeds machine limit (${machine.maxWorkpieceWeightKg} kg).`,
      );
    }
  }

  const hasL = criteria.lengthMm !== null;
  const hasW = criteria.widthMm !== null;
  const hasH = criteria.heightMm !== null;

  if (hasL || hasW) {
    if (machine.xTravelMm === null || machine.yTravelMm === null) {
      warnings.push('Machine X/Y travel specifications are incomplete.');
    } else {
      const reqX = hasL ? criteria.lengthMm! + criteria.clearanceXMm : 0;
      const reqY = hasW ? criteria.widthMm! + criteria.clearanceYMm : 0;
      const normalFits = (!hasL || machine.xTravelMm >= reqX) && (!hasW || machine.yTravelMm >= reqY);
      const rotatedFits =
        criteria.allow90DegXyRotation &&
        hasL &&
        hasW &&
        machine.xTravelMm >= criteria.widthMm! + criteria.clearanceXMm &&
        machine.yTravelMm >= criteria.lengthMm! + criteria.clearanceYMm;

      if (!normalFits && !rotatedFits) {
        failedReasons.push(
          `Workpiece XY dimensions with clearances (${reqX} x ${reqY} mm) exceed machine X/Y travel (${machine.xTravelMm} x ${machine.yTravelMm} mm).`,
        );
      } else if (!normalFits && rotatedFits) {
        rotatedOrientationMatched = true;
        warnings.push('Fits machine XY envelope only when workpiece is rotated 90 degrees.');
      }
    }
  }

  if (hasH) {
    const reqZ = criteria.heightMm! + criteria.clearanceZMm;
    if (machine.zTravelMm === null) {
      warnings.push('Machine Z travel specification is not specified.');
    } else if (machine.zTravelMm < reqZ) {
      failedReasons.push(
        `Workpiece height with Z clearance (${reqZ} mm) exceeds machine Z travel (${machine.zTravelMm} mm).`,
      );
    }
  }

  // Planner Preference Filters (narrow/annotate without fabricating safety failures)
  if (criteria.preferredSubtype && criteria.preferredSubtype !== 'ANY') {
    if (machine.machineSubtype !== criteria.preferredSubtype) {
      preferenceMismatches.push(
        `Subtype (${machine.machineSubtype ?? 'UNSET'}) differs from preferred ${criteria.preferredSubtype}.`,
      );
    }
  }
  if (criteria.manufacturer) {
    const needle = criteria.manufacturer.trim().toLowerCase();
    if (!machine.manufacturer || !machine.manufacturer.toLowerCase().includes(needle)) {
      preferenceMismatches.push(
        `Manufacturer (${machine.manufacturer ?? 'UNSET'}) does not match "${criteria.manufacturer}".`,
      );
    }
  }
  if (criteria.model) {
    const needle = criteria.model.trim().toLowerCase();
    if (!machine.model || !machine.model.toLowerCase().includes(needle)) {
      preferenceMismatches.push(
        `Model (${machine.model ?? 'UNSET'}) does not match "${criteria.model}".`,
      );
    }
  }
  if (criteria.shopFloorBay) {
    const needle = criteria.shopFloorBay.trim().toLowerCase();
    if (!machine.shopFloorBay || !machine.shopFloorBay.toLowerCase().includes(needle)) {
      preferenceMismatches.push(
        `Shop-floor bay (${machine.shopFloorBay ?? 'UNSET'}) does not match "${criteria.shopFloorBay}".`,
      );
    }
  }
  if (criteria.minXTravelMm !== undefined) {
    if (machine.xTravelMm === null || machine.xTravelMm < criteria.minXTravelMm) {
      preferenceMismatches.push(
        `X travel (${machine.xTravelMm ?? 'UNSET'} mm) is below preferred minimum ${criteria.minXTravelMm} mm.`,
      );
    }
  }
  if (criteria.minYTravelMm !== undefined) {
    if (machine.yTravelMm === null || machine.yTravelMm < criteria.minYTravelMm) {
      preferenceMismatches.push(
        `Y travel (${machine.yTravelMm ?? 'UNSET'} mm) is below preferred minimum ${criteria.minYTravelMm} mm.`,
      );
    }
  }
  if (criteria.minZTravelMm !== undefined) {
    if (machine.zTravelMm === null || machine.zTravelMm < criteria.minZTravelMm) {
      preferenceMismatches.push(
        `Z travel (${machine.zTravelMm ?? 'UNSET'} mm) is below preferred minimum ${criteria.minZTravelMm} mm.`,
      );
    }
  }
  if (criteria.minTableLengthMm !== undefined) {
    if (machine.tableLengthMm === null || machine.tableLengthMm < criteria.minTableLengthMm) {
      preferenceMismatches.push(
        `Table length (${machine.tableLengthMm ?? 'UNSET'} mm) is below preferred minimum ${criteria.minTableLengthMm} mm.`,
      );
    }
  }
  if (criteria.minTableWidthMm !== undefined) {
    if (machine.tableWidthMm === null || machine.tableWidthMm < criteria.minTableWidthMm) {
      preferenceMismatches.push(
        `Table width (${machine.tableWidthMm ?? 'UNSET'} mm) is below preferred minimum ${criteria.minTableWidthMm} mm.`,
      );
    }
  }
  if (criteria.minMaxWorkpieceWeightKg !== undefined) {
    if (
      machine.maxWorkpieceWeightKg === null ||
      machine.maxWorkpieceWeightKg < criteria.minMaxWorkpieceWeightKg
    ) {
      preferenceMismatches.push(
        `Max workpiece weight (${machine.maxWorkpieceWeightKg ?? 'UNSET'} kg) is below preferred minimum ${criteria.minMaxWorkpieceWeightKg} kg.`,
      );
    }
  }
  if (criteria.minSpindleRpm !== undefined) {
    if (machine.maxSpindleRpm === null || machine.maxSpindleRpm < criteria.minSpindleRpm) {
      preferenceMismatches.push(
        `Spindle RPM (${machine.maxSpindleRpm ?? 'UNSET'}) is below preferred minimum ${criteria.minSpindleRpm} RPM.`,
      );
    }
  }
  if (criteria.minSpindlePowerKw !== undefined) {
    const power = machine.spindlePowerKw !== null ? Number(machine.spindlePowerKw) : null;
    if (power === null || !Number.isFinite(power) || power < criteria.minSpindlePowerKw) {
      preferenceMismatches.push(
        `Spindle power (${machine.spindlePowerKw ?? 'UNSET'} kW) is below preferred minimum ${criteria.minSpindlePowerKw} kW.`,
      );
    }
  }
  if (criteria.spindleTaper) {
    if (machine.spindleTaper !== criteria.spindleTaper) {
      preferenceMismatches.push(
        `Spindle taper (${machine.spindleTaper ?? 'UNSET'}) differs from preferred ${criteria.spindleTaper}.`,
      );
    }
  }
  if (criteria.controllerBrand) {
    if (machine.controllerBrand !== criteria.controllerBrand) {
      preferenceMismatches.push(
        `Controller (${machine.controllerBrand ?? 'UNSET'}) differs from preferred ${criteria.controllerBrand}.`,
      );
    }
  }

  const materialCompat = evaluateMaterialCompatibility(machine, criteria.materialGroup);

  return {
    machineId: machine.id,
    machineCode: machine.machineCode,
    machineName: machine.machineName,
    machineSubtype: machine.machineSubtype,
    manufacturer: machine.manufacturer,
    model: machine.model,
    shopFloorBay: machine.shopFloorBay,
    operationalStatus: machine.operationalStatus,
    axesConfiguration: machine.axesConfiguration,
    xTravelMm: machine.xTravelMm,
    yTravelMm: machine.yTravelMm,
    zTravelMm: machine.zTravelMm,
    tableLengthMm: machine.tableLengthMm,
    tableWidthMm: machine.tableWidthMm,
    maxWorkpieceWeightKg: machine.maxWorkpieceWeightKg,
    maxSpindleRpm: machine.maxSpindleRpm,
    spindlePowerKw: machine.spindlePowerKw,
    spindleTaper: machine.spindleTaper,
    atcCapacity: machine.atcCapacity,
    coolantTypes: machine.coolantTypes,
    controllerBrand: machine.controllerBrand,
    controllerModel: machine.controllerModel,
    hourlyRate: machine.hourlyRate,
    eligible: failedReasons.length === 0,
    matchesPreferences: preferenceMismatches.length === 0,
    requiresMaintenanceAcknowledgement,
    rotatedOrientationMatched,
    failedReasons,
    preferenceMismatches,
    warnings,
    materialMatchStatus: materialCompat.materialMatchStatus,
    materialMatchedReasons: materialCompat.materialMatchedReasons,
    materialMismatchedReasons: materialCompat.materialMismatchedReasons,
    materialMissingSpecs: materialCompat.materialMissingSpecs,
  };
}

export async function findEligibleMachinesForRevision(
  planId: string,
  revisionId: string,
  input: EligibleMachinesInput,
): Promise<EligibleMachinesResultDto> {
  const actor = getRequiredTenantContext();
  assertAllowedRole(
    actor.roleId,
    PLANNER_MACHINE_SEARCH_ROLES,
    'You do not have permission to evaluate eligible machines',
  );

  return withTenantTransaction(async (tx) => {
    const revLookup = await findPlanRevisionByIdInTx(tx, actor.companyId, planId, revisionId);
    if (!revLookup) {
      throw new NotFoundError('Production plan revision not found.');
    }
    const { revision } = revLookup;

    let selectedOp: ProductionOperationDto | undefined;
    if (input.operationId) {
      selectedOp = revision.operations.find((o) => o.id === input.operationId);
      if (!selectedOp) {
        throw new NotFoundError('Production operation not found on this revision.');
      }
    }

    const toNumOrNull = (v: string | null | undefined): number | null => {
      if (v === undefined || v === null) return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const lengthMm =
      toNumOrNull(input.workpieceLengthMm) ??
      toNumOrNull(selectedOp?.workpieceLengthMm) ??
      toNumOrNull(revision.stockLengthMm);
    const widthMm =
      toNumOrNull(input.workpieceWidthMm) ??
      toNumOrNull(selectedOp?.workpieceWidthMm) ??
      toNumOrNull(revision.stockWidthMm);
    const heightMm =
      toNumOrNull(input.workpieceHeightMm) ??
      toNumOrNull(selectedOp?.workpieceHeightMm) ??
      toNumOrNull(revision.stockHeightMm);
    const weightKg =
      toNumOrNull(input.workpieceWeightKg) ??
      toNumOrNull(selectedOp?.workpieceWeightKg) ??
      toNumOrNull(revision.stockWeightKg);

    const definitions = await listAllCompanyAttributeDefinitionsInTx(tx, actor.companyId);

    let appliedFilterSetId: string | null = null;
    const mergedConditions: MachineFilterConfig['conditions'] = [];
    const filterWarnings: Array<{
      source: string;
      field: string;
      label: string;
      reason: string;
      message: string;
    }> = [];

    if (input.filterSetId) {
      const savedSet = await findMachineFilterSetByIdInTx(tx, actor.companyId, input.filterSetId);
      if (!savedSet) {
        throw new NotFoundError('Machine filter set not found.');
      }
      appliedFilterSetId = savedSet.id;
      const inspected = validateAndInspectMachineFilter({
        filterConfig: savedSet.filterConfig,
        definitions,
        mode: 'saved-apply',
      });
      mergedConditions.push(...inspected.filterConfig.conditions);
      for (const w of inspected.warnings as MachineFilterWarning[]) {
        filterWarnings.push({ source: 'SAVED_FILTER_SET', ...w });
      }
    }

    if (input.filter) {
      const inspected = validateAndInspectMachineFilter({
        filterConfig: input.filter as MachineFilterConfig,
        definitions,
        mode: 'strict',
      });
      mergedConditions.push(...inspected.filterConfig.conditions);
      for (const w of inspected.warnings as MachineFilterWarning[]) {
        filterWarnings.push({ source: 'INLINE_FILTER', ...w });
      }
    }

    const effectiveFilterConfig: MachineFilterConfig | undefined =
      mergedConditions.length > 0 ? { logic: 'AND', conditions: mergedConditions } : undefined;

    const effectiveOperationalStatuses: MachineOperationalStatus[] | undefined =
      input.operationalStatuses && input.operationalStatuses.length > 0
        ? input.includeMaintenance
          ? input.operationalStatuses
          : input.operationalStatuses.filter((s) => s !== 'MAINTENANCE')
        : input.includeMaintenance
          ? undefined
          : ['ACTIVE', 'BREAKDOWN'];

    const preferredSubtypeFilter: MachineSubType | undefined =
      input.preferredSubtype && input.preferredSubtype !== 'ANY'
        ? input.preferredSubtype
        : undefined;

    const sqlFilters: MachineEligibilitySqlFilters = {
      operationalStatuses:
        effectiveOperationalStatuses && effectiveOperationalStatuses.length === 0
          ? (['ACTIVE'] as const).slice(0, 0)
          : effectiveOperationalStatuses,
      ...(input.preferenceMatchMode === 'FILTER'
        ? {
            manufacturer: input.manufacturer,
            model: input.model,
            shopFloorBay: input.shopFloorBay,
            preferredSubtype: preferredSubtypeFilter,
            minXTravelMm: input.minXTravelMm,
            minYTravelMm: input.minYTravelMm,
            minZTravelMm: input.minZTravelMm,
            minTableLengthMm: input.minTableLengthMm,
            minTableWidthMm: input.minTableWidthMm,
            minMaxWorkpieceWeightKg: input.minMaxWorkpieceWeightKg,
            minSpindleRpm: input.minSpindleRpm,
            minSpindlePowerKw: input.minSpindlePowerKw,
            spindleTaper: input.spindleTaper,
            controllerBrand: input.controllerBrand,
          }
        : {}),
    };

    const forceEmptyStatusResult =
      effectiveOperationalStatuses !== undefined && effectiveOperationalStatuses.length === 0;

    const { items: filteredMachines } = forceEmptyStatusResult
      ? { items: [] as MachineListItemDto[] }
      : await filterMachinesInTx(tx, {
          companyId: actor.companyId,
          page: 1,
          limit: 1000,
          sortBy: input.sortBy,
          sortOrder: input.sortOrder,
          includeArchived: false,
          search: input.search,
          filterConfig: effectiveFilterConfig,
          definitions,
          sqlFilters,
        });

    const evaluated = filteredMachines.map((m) =>
      evaluateMachineEligibility(m, {
        lengthMm,
        widthMm,
        heightMm,
        weightKg,
        clearanceXMm: input.clearanceXMm,
        clearanceYMm: input.clearanceYMm,
        clearanceZMm: input.clearanceZMm,
        allow90DegXyRotation: input.allow90DegXyRotation,
        requiredAxes: input.requiredAxes,
        preferredSubtype: input.preferredSubtype,
        requiresTsc: input.requiresTsc,
        requiredCoolantTypes: input.requiredCoolantTypes,
        minToolsRequired: input.minToolsRequired,
        manufacturer: input.manufacturer,
        model: input.model,
        shopFloorBay: input.shopFloorBay,
        minXTravelMm: input.minXTravelMm,
        minYTravelMm: input.minYTravelMm,
        minZTravelMm: input.minZTravelMm,
        minTableLengthMm: input.minTableLengthMm,
        minTableWidthMm: input.minTableWidthMm,
        minMaxWorkpieceWeightKg: input.minMaxWorkpieceWeightKg,
        minSpindleRpm: input.minSpindleRpm,
        minSpindlePowerKw: input.minSpindlePowerKw,
        spindleTaper: input.spindleTaper,
        controllerBrand: input.controllerBrand,
        materialGroup: input.materialGroup,
      }),
    );

    // Server-side material preference filtering before counts & pagination (never downgrades hard eligibility checks)
    const afterMaterialFilter =
      input.materialGroup && input.materialMatchMode === 'FILTER'
        ? evaluated.filter((e) => e.materialMatchStatus === 'MATCH')
        : evaluated;

    // Deterministic non-ranking partition: eligible + matching preferences first, then eligible, then ineligible (preserving SQL sort order)
    const ordered = [
      ...afterMaterialFilter.filter((e) => e.eligible && e.matchesPreferences),
      ...afterMaterialFilter.filter((e) => e.eligible && !e.matchesPreferences),
      ...afterMaterialFilter.filter((e) => !e.eligible),
    ];

    const totalItems = ordered.length;
    const eligibleCount = ordered.filter((e) => e.eligible).length;
    const ineligibleCount = totalItems - eligibleCount;
    const maintenanceCount = ordered.filter((e) => e.operationalStatus === 'MAINTENANCE').length;
    const preferenceMatchCount = ordered.filter((e) => e.eligible && e.matchesPreferences).length;
    const materialCounts = input.materialGroup
      ? {
          matchCount: ordered.filter((e) => e.materialMatchStatus === 'MATCH').length,
          partialMatchCount: ordered.filter((e) => e.materialMatchStatus === 'PARTIAL_MATCH')
            .length,
          mismatchCount: ordered.filter((e) => e.materialMatchStatus === 'MISMATCH').length,
          insufficientSpecsCount: ordered.filter(
            (e) => e.materialMatchStatus === 'INSUFFICIENT_SPECS',
          ).length,
        }
      : null;
    const start = (input.page - 1) * input.limit;

    return {
      workpieceEnvelopeMm: {
        lengthMm,
        widthMm,
        heightMm,
        weightKg,
        clearanceXMm: input.clearanceXMm,
        clearanceYMm: input.clearanceYMm,
        clearanceZMm: input.clearanceZMm,
        materialGroup: input.materialGroup ?? null,
        materialMatchMode: input.materialGroup ? input.materialMatchMode : null,
        surfaceFinishRequirement: input.surfaceFinishRequirement ?? null,
      },
      items: ordered.slice(start, start + input.limit),
      counts: {
        totalMatching: totalItems,
        eligibleCount,
        ineligibleCount,
        maintenanceCount,
        preferenceMatchCount,
      },
      materialCounts,
      pagination: {
        page: input.page,
        limit: input.limit,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / input.limit)),
      },
      appliedFilterSetId,
      filterWarnings,
    };
  });
}
