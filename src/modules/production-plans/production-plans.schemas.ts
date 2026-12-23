import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { machineFilterConfigSchema } from '../machine-filters/machine-filters.schemas.js';
import {
  MACHINE_AXES_CONFIGURATIONS,
  MACHINE_CONTROLLER_BRANDS,
  MACHINE_COOLANT_TYPES,
  MACHINE_OPERATIONAL_STATUSES,
  MACHINE_SORT_FIELDS,
  MACHINE_SPINDLE_TAPERS,
  MACHINE_SUBTYPES,
} from '../machines/machines.types.js';
import {
  ISO_513_MATERIAL_GROUP_CODES,
  PLANNER_JOB_DEFAULT_CLEARANCES,
  SURFACE_FINISH_REQUIREMENT_CODES,
} from '../machines/planner-reference.js';
import {
  ISO_GROUPS,
  TOOL_COATINGS,
  TOOL_COOLANT_OPTIONS,
  TOOL_SUBSTRATES,
  TOOL_SUB_TYPES,
} from '../tools/tools.types.js';
import { isValidIsoDateOnly } from '../work-orders/work-orders.schemas.js';
import { WORK_ORDER_PRIORITIES } from '../work-orders/work-orders.types.js';
import {
  PLAN_LIST_SORT_FIELDS,
  PLAN_QUEUE_SORT_FIELDS,
  PLAN_QUEUE_STATUSES,
  PRODUCTION_PLAN_STATUSES,
  OPERATION_CATEGORIES,
  STOCK_FORMS,
} from './production-plans.types.js';

const QUANTITY_REGEX = /^\d{1,9}(\.\d{1,3})?$/;
const DIM_2DP_REGEX = /^\d{1,8}(\.\d{1,2})?$/;
const WEIGHT_3DP_REGEX = /^\d{1,7}(\.\d{1,3})?$/;
const TOOL_DIM_3DP_REGEX = /^\d{1,7}(\.\d{1,3})?$/;
const MINUTES_2DP_REGEX = /^\d{1,8}(\.\d{1,2})?$/;

const optionalTrimmedString = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Must be at most ${max} characters` })
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const positiveQuantitySchema = z
  .string()
  .trim()
  .regex(QUANTITY_REGEX, {
    message: 'Quantity must be a positive decimal with up to 9 integer and 3 fractional digits',
  })
  .refine((val) => Number(val) > 0, { message: 'Quantity must be greater than zero' });

const positiveDim2dpNullableSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => DIM_2DP_REGEX.test(v) && Number(v) > 0, {
    message: 'Dimension must be a positive number with up to 2 decimal places',
  })
  .nullable()
  .optional();

const positiveWeight3dpNullableSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => WEIGHT_3DP_REGEX.test(v) && Number(v) > 0, {
    message: 'Weight must be a positive number with up to 3 decimal places',
  })
  .nullable()
  .optional();

const positiveToolDimSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => TOOL_DIM_3DP_REGEX.test(v) && Number(v) > 0, {
    message: 'Tool dimension must be greater than zero with up to 3 decimal places',
  })
  .nullable()
  .optional();

const nonNegativeToolDimSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => TOOL_DIM_3DP_REGEX.test(v) && Number(v) >= 0, {
    message: 'Tool radius must be zero or greater with up to 3 decimal places',
  })
  .nullable()
  .optional();

const nonNegativeMinutesSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => MINUTES_2DP_REGEX.test(v) && Number(v) >= 0, {
    message: 'Minutes must be zero or greater with up to 2 decimal places',
  });

const positiveMinutesSchema = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => MINUTES_2DP_REGEX.test(v) && Number(v) > 0, {
    message: 'Cycle time per piece must be greater than zero with up to 2 decimal places',
  });

const isoDateOnlySchema = z.string().trim().refine(isValidIsoDateOnly, {
  message: 'Date must be a valid YYYY-MM-DD calendar date',
});

export const planIdParamsSchema = z.object({ planId: uuidSchema }).strict();
export const revisionParamsSchema = z
  .object({ planId: uuidSchema, revId: uuidSchema })
  .strict();
export const operationParamsSchema = z
  .object({ planId: uuidSchema, revId: uuidSchema, opId: uuidSchema })
  .strict();
export const toolRequirementParamsSchema = z
  .object({
    planId: uuidSchema,
    revId: uuidSchema,
    opId: uuidSchema,
    reqId: uuidSchema,
  })
  .strict();

export const listPlanningQueueQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(120).optional(),
    planningStatus: z.enum(PLAN_QUEUE_STATUSES).default('ALL'),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    workOrderId: uuidSchema.optional(),
    dueFrom: isoDateOnlySchema.optional(),
    dueTo: isoDateOnlySchema.optional(),
    overdueOnly: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    sortBy: z.enum(PLAN_QUEUE_SORT_FIELDS).default('dueDate'),
    sortOrder: z.enum(['asc', 'desc']).default('asc'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.dueFrom && data.dueTo && data.dueTo < data.dueFrom) {
      ctx.addIssue({
        code: 'custom',
        path: ['dueTo'],
        message: 'dueTo cannot precede dueFrom',
      });
    }
  });

export const listProductionPlansQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(120).optional(),
    status: z.enum([...PRODUCTION_PLAN_STATUSES, 'ALL']).default('ALL'),
    workOrderId: uuidSchema.optional(),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    sortBy: z.enum(PLAN_LIST_SORT_FIELDS).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export const createProductionPlanBodySchema = z
  .object({
    workOrderPartId: uuidSchema,
    plannedQuantity: positiveQuantitySchema.optional(),
    quantityIncreaseReason: optionalTrimmedString(1000),
    stockForm: z.enum(STOCK_FORMS).nullable().optional(),
    stockLengthMm: positiveDim2dpNullableSchema,
    stockWidthMm: positiveDim2dpNullableSchema,
    stockHeightMm: positiveDim2dpNullableSchema,
    stockWeightKg: positiveWeight3dpNullableSchema,
    stockNotes: optionalTrimmedString(2000),
    notes: optionalTrimmedString(2000),
  })
  .strict();

export const createPlanRevisionBodySchema = z
  .object({
    changeReason: z
      .string()
      .trim()
      .min(3, { message: 'Change reason must be at least 3 characters' })
      .max(1000, { message: 'Change reason must be at most 1000 characters' }),
    plannedQuantity: positiveQuantitySchema.optional(),
    quantityIncreaseReason: optionalTrimmedString(1000),
    stockForm: z.enum(STOCK_FORMS).nullable().optional(),
    stockLengthMm: positiveDim2dpNullableSchema,
    stockWidthMm: positiveDim2dpNullableSchema,
    stockHeightMm: positiveDim2dpNullableSchema,
    stockWeightKg: positiveWeight3dpNullableSchema,
    stockNotes: optionalTrimmedString(2000),
    notes: optionalTrimmedString(2000),
  })
  .strict();

export const updatePlanRevisionBodySchema = z
  .object({
    plannedQuantity: positiveQuantitySchema.optional(),
    quantityIncreaseReason: optionalTrimmedString(1000),
    stockForm: z.enum(STOCK_FORMS).nullable().optional(),
    stockLengthMm: positiveDim2dpNullableSchema,
    stockWidthMm: positiveDim2dpNullableSchema,
    stockHeightMm: positiveDim2dpNullableSchema,
    stockWeightKg: positiveWeight3dpNullableSchema,
    stockNotes: optionalTrimmedString(2000),
    changeReason: optionalTrimmedString(1000),
    notes: optionalTrimmedString(2000),
  })
  .strict();

export const releasePlanRevisionBodySchema = z
  .object({
    notes: optionalTrimmedString(2000),
  })
  .strict()
  .optional();

export const cancelProductionPlanBodySchema = z
  .object({
    cancellationReason: z
      .string()
      .trim()
      .min(3, { message: 'Cancellation reason must be at least 3 characters' })
      .max(1000, { message: 'Cancellation reason must be at most 1000 characters' }),
  })
  .strict();

export const createOperationBodySchema = z
  .object({
    operationNumber: z.string().trim().min(1).max(30).optional(),
    operationName: z
      .string()
      .trim()
      .min(1, { message: 'Operation name is required' })
      .max(150, { message: 'Operation name must be at most 150 characters' }),
    operationCategory: z.enum(OPERATION_CATEGORIES).default('CNC_MACHINING'),
    description: optionalTrimmedString(2000),
    technicalInstructions: optionalTrimmedString(4000),
    assignedMachineId: uuidSchema.nullable().optional(),
    maintenanceWarningAcknowledged: z.boolean().default(false),
    maintenanceAckNotes: optionalTrimmedString(1000),
    workpieceLengthMm: positiveDim2dpNullableSchema,
    workpieceWidthMm: positiveDim2dpNullableSchema,
    workpieceHeightMm: positiveDim2dpNullableSchema,
    workpieceWeightKg: positiveWeight3dpNullableSchema,
    estimatedSetupMinutes: nonNegativeMinutesSchema.default('0'),
    estimatedCycleMinutesPerPiece: positiveMinutesSchema,
    cncProgramNumber: optionalTrimmedString(100),
    cncProgramRevision: optionalTrimmedString(40),
    cncProgramReference: optionalTrimmedString(500),
  })
  .strict();

export const updateOperationBodySchema = z
  .object({
    operationNumber: z.string().trim().min(1).max(30).optional(),
    operationName: z
      .string()
      .trim()
      .min(1, { message: 'Operation name cannot be empty' })
      .max(150, { message: 'Operation name must be at most 150 characters' })
      .optional(),
    operationCategory: z.enum(OPERATION_CATEGORIES).optional(),
    description: optionalTrimmedString(2000),
    technicalInstructions: optionalTrimmedString(4000),
    assignedMachineId: uuidSchema.nullable().optional(),
    maintenanceWarningAcknowledged: z.boolean().optional(),
    maintenanceAckNotes: optionalTrimmedString(1000),
    workpieceLengthMm: positiveDim2dpNullableSchema,
    workpieceWidthMm: positiveDim2dpNullableSchema,
    workpieceHeightMm: positiveDim2dpNullableSchema,
    workpieceWeightKg: positiveWeight3dpNullableSchema,
    estimatedSetupMinutes: nonNegativeMinutesSchema.optional(),
    estimatedCycleMinutesPerPiece: positiveMinutesSchema.optional(),
    cncProgramNumber: optionalTrimmedString(100),
    cncProgramRevision: optionalTrimmedString(40),
    cncProgramReference: optionalTrimmedString(500),
  })
  .strict();

export const reorderOperationsBodySchema = z
  .object({
    orderedOperationIds: z
      .array(uuidSchema)
      .min(1, { message: 'orderedOperationIds must contain at least one operation' })
      .max(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    const unique = new Set(data.orderedOperationIds);
    if (unique.size !== data.orderedOperationIds.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['orderedOperationIds'],
        message: 'orderedOperationIds must not contain duplicate operation IDs',
      });
    }
  });

const FLUTED_SUB_TYPES = new Set<string>([
  'END_MILL',
  'BALL_NOSE',
  'CHAMFER_MILL',
  'FACE_MILL',
  'DRILL',
  'REAMER',
  'TAP',
]);

function validateToolRequirementFields(
  data: {
    toolSubType?: string | undefined;
    flutes?: number | null | undefined;
    minApMaxMm?: string | null | undefined;
    minLReachMm?: string | null | undefined;
    minOalMm?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (
    data.toolSubType &&
    !FLUTED_SUB_TYPES.has(data.toolSubType) &&
    data.toolSubType !== 'OTHER' &&
    data.flutes !== undefined &&
    data.flutes !== null
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['flutes'],
      message: `flutes is not applicable for toolSubType ${data.toolSubType}`,
    });
  }
  if (data.minApMaxMm && data.minOalMm && Number(data.minApMaxMm) > Number(data.minOalMm)) {
    ctx.addIssue({
      code: 'custom',
      path: ['minApMaxMm'],
      message: 'minApMaxMm cannot exceed minOalMm',
    });
  }
  if (data.minLReachMm && data.minOalMm && Number(data.minLReachMm) > Number(data.minOalMm)) {
    ctx.addIssue({
      code: 'custom',
      path: ['minLReachMm'],
      message: 'minLReachMm cannot exceed minOalMm',
    });
  }
  if (data.minApMaxMm && data.minLReachMm && Number(data.minApMaxMm) > Number(data.minLReachMm)) {
    ctx.addIssue({
      code: 'custom',
      path: ['minApMaxMm'],
      message: 'minApMaxMm cannot exceed minLReachMm',
    });
  }
}

export const createToolRequirementBodySchema = z
  .object({
    sequenceOrder: z.number().int().min(1).max(500).optional(),
    pocketNumber: optionalTrimmedString(30),
    isRequired: z.boolean().default(true),
    toolSubType: z.enum(TOOL_SUB_TYPES),
    d1Mm: positiveToolDimSchema,
    rMm: nonNegativeToolDimSchema,
    flutes: z.number().int().min(1).max(64).nullable().optional(),
    minApMaxMm: positiveToolDimSchema,
    minLReachMm: positiveToolDimSchema,
    d2ShankMm: positiveToolDimSchema,
    minOalMm: positiveToolDimSchema,
    substrate: z.enum(TOOL_SUBSTRATES).nullable().optional(),
    coating: z.enum(TOOL_COATINGS).nullable().optional(),
    coolant: z.enum(TOOL_COOLANT_OPTIONS).nullable().optional(),
    isoGroups: z
      .array(z.enum(ISO_GROUPS))
      .max(ISO_GROUPS.length)
      .transform((arr) => Array.from(new Set(arr)))
      .nullable()
      .optional(),
    estimatedCuttingMinutes: nonNegativeMinutesSchema.nullable().optional(),
    technicalNotes: optionalTrimmedString(2000),
    preferredToolId: uuidSchema.nullable().optional(),
  })
  .strict()
  .superRefine(validateToolRequirementFields);

export const updateToolRequirementBodySchema = z
  .object({
    sequenceOrder: z.number().int().min(1).max(500).optional(),
    pocketNumber: optionalTrimmedString(30),
    isRequired: z.boolean().optional(),
    toolSubType: z.enum(TOOL_SUB_TYPES).optional(),
    d1Mm: positiveToolDimSchema,
    rMm: nonNegativeToolDimSchema,
    flutes: z.number().int().min(1).max(64).nullable().optional(),
    minApMaxMm: positiveToolDimSchema,
    minLReachMm: positiveToolDimSchema,
    d2ShankMm: positiveToolDimSchema,
    minOalMm: positiveToolDimSchema,
    substrate: z.enum(TOOL_SUBSTRATES).nullable().optional(),
    coating: z.enum(TOOL_COATINGS).nullable().optional(),
    coolant: z.enum(TOOL_COOLANT_OPTIONS).nullable().optional(),
    isoGroups: z
      .array(z.enum(ISO_GROUPS))
      .max(ISO_GROUPS.length)
      .transform((arr) => Array.from(new Set(arr)))
      .nullable()
      .optional(),
    estimatedCuttingMinutes: nonNegativeMinutesSchema.nullable().optional(),
    technicalNotes: optionalTrimmedString(2000),
    preferredToolId: uuidSchema.nullable().optional(),
  })
  .strict()
  .superRefine(validateToolRequirementFields);

export const createProductionBatchBodySchema = z
  .object({
    batchQuantity: positiveQuantitySchema,
    notes: optionalTrimmedString(2000),
  })
  .strict();

export const eligibleMachinesBodySchema = z
  .object({
    operationId: uuidSchema.optional(),
    page: z.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    search: z
      .string()
      .trim()
      .max(100)
      .transform((v) => (v === '' ? undefined : v))
      .optional(),
    sortBy: z.enum(MACHINE_SORT_FIELDS).default('machineCode'),
    sortOrder: z.enum(['asc', 'desc']).default('asc'),
    filterSetId: uuidSchema.optional(),
    filter: machineFilterConfigSchema.optional(),
    workpieceLengthMm: positiveDim2dpNullableSchema,
    workpieceWidthMm: positiveDim2dpNullableSchema,
    workpieceHeightMm: positiveDim2dpNullableSchema,
    workpieceWeightKg: positiveWeight3dpNullableSchema,
    clearanceXMm: z.number().min(0).max(1000).default(PLANNER_JOB_DEFAULT_CLEARANCES.clearanceXMm),
    clearanceYMm: z.number().min(0).max(1000).default(PLANNER_JOB_DEFAULT_CLEARANCES.clearanceYMm),
    clearanceZMm: z.number().min(0).max(1000).default(PLANNER_JOB_DEFAULT_CLEARANCES.clearanceZMm),
    allow90DegXyRotation: z.boolean().default(true),
    requiredAxes: z.enum(MACHINE_AXES_CONFIGURATIONS).optional(),
    preferredSubtype: z.enum([...MACHINE_SUBTYPES, 'ANY']).optional(),
    materialGroup: z.enum(ISO_513_MATERIAL_GROUP_CODES).optional(),
    materialMatchMode: z.enum(['FILTER', 'ANNOTATE']).default('FILTER'),
    surfaceFinishRequirement: z.enum(SURFACE_FINISH_REQUIREMENT_CODES).optional(),
    requiresTsc: z.boolean().default(false),
    minToolsRequired: z.number().int().min(1).max(500).optional(),
    includeMaintenance: z.boolean().default(true),
    // Advanced Machine Specification Filters (validated against Machine Master schema)
    manufacturer: z
      .string()
      .trim()
      .max(100)
      .transform((v) => (v === '' ? undefined : v))
      .optional(),
    model: z
      .string()
      .trim()
      .max(100)
      .transform((v) => (v === '' ? undefined : v))
      .optional(),
    shopFloorBay: z
      .string()
      .trim()
      .max(100)
      .transform((v) => (v === '' ? undefined : v))
      .optional(),
    minXTravelMm: z.number().int().min(1).max(50000).optional(),
    minYTravelMm: z.number().int().min(1).max(50000).optional(),
    minZTravelMm: z.number().int().min(1).max(50000).optional(),
    minTableLengthMm: z.number().int().min(1).max(50000).optional(),
    minTableWidthMm: z.number().int().min(1).max(50000).optional(),
    minMaxWorkpieceWeightKg: z.number().int().min(1).max(500000).optional(),
    minSpindleRpm: z.number().int().min(1).max(200000).optional(),
    minSpindlePowerKw: z.number().positive().max(1000).optional(),
    spindleTaper: z.enum(MACHINE_SPINDLE_TAPERS).optional(),
    controllerBrand: z.enum(MACHINE_CONTROLLER_BRANDS).optional(),
    requiredCoolantTypes: z.array(z.enum(MACHINE_COOLANT_TYPES)).max(4).optional(),
    operationalStatuses: z.array(z.enum(MACHINE_OPERATIONAL_STATUSES)).min(1).max(3).optional(),
    preferenceMatchMode: z.enum(['FILTER', 'ANNOTATE']).default('FILTER'),
  })
  .strict();

export type ListPlanningQueueQuery = z.infer<typeof listPlanningQueueQuerySchema>;
export type ListProductionPlansQuery = z.infer<typeof listProductionPlansQuerySchema>;
export type CreateProductionPlanInput = z.infer<typeof createProductionPlanBodySchema>;
export type CreatePlanRevisionInput = z.infer<typeof createPlanRevisionBodySchema>;
export type UpdatePlanRevisionInput = z.infer<typeof updatePlanRevisionBodySchema>;
export type ReleasePlanRevisionInput = z.infer<typeof releasePlanRevisionBodySchema>;
export type CancelProductionPlanInput = z.infer<typeof cancelProductionPlanBodySchema>;
export type CreateOperationInput = z.infer<typeof createOperationBodySchema>;
export type UpdateOperationInput = z.infer<typeof updateOperationBodySchema>;
export type ReorderOperationsInput = z.infer<typeof reorderOperationsBodySchema>;
export type CreateToolRequirementInput = z.infer<typeof createToolRequirementBodySchema>;
export type UpdateToolRequirementInput = z.infer<typeof updateToolRequirementBodySchema>;
export type CreateProductionBatchInput = z.infer<typeof createProductionBatchBodySchema>;
export type EligibleMachinesInput = z.infer<typeof eligibleMachinesBodySchema>;
