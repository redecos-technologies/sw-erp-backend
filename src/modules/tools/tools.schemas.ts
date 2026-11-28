import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import {
  ISO_GROUPS,
  TOOL_ADJUSTMENT_TYPES,
  TOOL_COATINGS,
  TOOL_CONDITIONS,
  TOOL_COOLANT_OPTIONS,
  TOOL_HISTORY_EVENT_TYPES,
  TOOL_LIFE_STATUS_FILTERS,
  TOOL_SERVICE_TYPES,
  TOOL_SORT_FIELDS,
  TOOL_STATUSES,
  TOOL_SUBSTRATES,
  TOOL_SUB_TYPES,
} from './tools.types.js';

const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;
const DECIMAL_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const DECIMAL_DIM_REGEX = /^\d{1,7}(\.\d{1,3})?$/;
const DECIMAL_HOURS_REGEX = /^\d{1,8}(\.\d{1,2})?$/;
const DECIMAL_HELIX_REGEX = /^\d{1,2}(\.\d{1,2})?$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_LOW_LIFE_HOURS_THRESHOLD = 10;

const optionalTrimmedString = (max: number) =>
  z.string().trim().min(1).max(max).nullable().optional();

const positiveDimSchema = z
  .string()
  .trim()
  .regex(DECIMAL_DIM_REGEX, {
    message: 'Dimension must be a valid decimal with up to 3 decimal places',
  })
  .refine((val) => Number(val) > 0, { message: 'Dimension must be greater than zero' })
  .nullable()
  .optional();

const nonNegativeDimSchema = z
  .string()
  .trim()
  .regex(DECIMAL_DIM_REGEX, {
    message: 'Radius must be a valid decimal with up to 3 decimal places',
  })
  .nullable()
  .optional();

const decimalHoursSchema = z.string().trim().regex(DECIMAL_HOURS_REGEX, {
  message: 'Hours must be a non-negative decimal with up to 8 integer and 2 fractional digits',
});

const decimalMoneySchema = z
  .string()
  .trim()
  .regex(DECIMAL_MONEY_REGEX, {
    message: 'Amount must be a non-negative decimal with up to 12 integer and 2 fractional digits',
  })
  .nullable()
  .optional();

const currencyCodeSchema = z
  .string()
  .trim()
  .transform((val) => val.toUpperCase())
  .refine((val) => CURRENCY_CODE_REGEX.test(val), {
    message: 'Currency code must be a 3-letter ISO-4217 code (e.g. INR, USD)',
  })
  .nullable()
  .optional();

export function isValidIsoDateOnly(value: string): boolean {
  if (!DATE_ONLY_REGEX.test(value)) {
    return false;
  }
  const [yStr, mStr, dStr] = value.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

const isoGroupsSchema = z
  .array(z.enum(ISO_GROUPS))
  .max(ISO_GROUPS.length)
  .transform((arr) => Array.from(new Set(arr)))
  .nullable()
  .optional();

const FLUTED_SUB_TYPES = new Set<string>([
  'END_MILL',
  'BALL_NOSE',
  'CHAMFER_MILL',
  'FACE_MILL',
  'DRILL',
  'REAMER',
  'TAP',
]);

function validateToolGeometry(
  data: {
    subType?: string | undefined;
    flutes?: number | null | undefined;
    apMaxMm?: string | null | undefined;
    lReachMm?: string | null | undefined;
    oalMm?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (
    data.subType &&
    !FLUTED_SUB_TYPES.has(data.subType) &&
    data.subType !== 'OTHER' &&
    data.flutes !== undefined &&
    data.flutes !== null
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['flutes'],
      message: `flutes is not applicable for tool subType ${data.subType}`,
    });
  }

  if (data.apMaxMm && data.oalMm && Number(data.apMaxMm) > Number(data.oalMm)) {
    ctx.addIssue({
      code: 'custom',
      path: ['apMaxMm'],
      message: 'apMaxMm cannot exceed overall length (oalMm)',
    });
  }

  if (data.lReachMm && data.oalMm && Number(data.lReachMm) > Number(data.oalMm)) {
    ctx.addIssue({
      code: 'custom',
      path: ['lReachMm'],
      message: 'lReachMm cannot exceed overall length (oalMm)',
    });
  }

  if (data.apMaxMm && data.lReachMm && Number(data.apMaxMm) > Number(data.lReachMm)) {
    ctx.addIssue({
      code: 'custom',
      path: ['apMaxMm'],
      message: 'apMaxMm cannot exceed reach length (lReachMm)',
    });
  }
}

export const toolIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const createToolBodySchema = z
  .object({
    toolName: z
      .string()
      .trim()
      .min(1, { message: 'Tool name is required' })
      .max(150, { message: 'Tool name must be at most 150 characters' }),
    serialNumber: optionalTrimmedString(100),
    subType: z.enum(TOOL_SUB_TYPES),
    d1Mm: positiveDimSchema,
    rMm: nonNegativeDimSchema,
    flutes: z.number().int().min(1).max(64).nullable().optional(),
    apMaxMm: positiveDimSchema,
    lReachMm: positiveDimSchema,
    d2ShankMm: positiveDimSchema,
    oalMm: positiveDimSchema,
    substrate: z.enum(TOOL_SUBSTRATES).nullable().optional(),
    coating: z.enum(TOOL_COATINGS).nullable().optional(),
    helixDeg: z
      .string()
      .trim()
      .regex(DECIMAL_HELIX_REGEX, { message: 'Helix angle must be a valid decimal up to 90.00' })
      .refine((val) => Number(val) >= 0 && Number(val) <= 90, {
        message: 'Helix angle must be between 0 and 90 degrees',
      })
      .nullable()
      .optional(),
    coolant: z.enum(TOOL_COOLANT_OPTIONS).nullable().optional(),
    isoGroups: isoGroupsSchema,
    remainingLifeHours: decimalHoursSchema.default('0.00'),
    toolCondition: z.enum(TOOL_CONDITIONS).default('NEW'),
    notes: optionalTrimmedString(2000),
  })
  .strict()
  .superRefine(validateToolGeometry);

export const updateToolBodySchema = z
  .object({
    toolName: z
      .string()
      .trim()
      .min(1, { message: 'Tool name cannot be empty' })
      .max(150, { message: 'Tool name must be at most 150 characters' })
      .optional(),
    serialNumber: optionalTrimmedString(100),
    subType: z.enum(TOOL_SUB_TYPES).optional(),
    d1Mm: positiveDimSchema,
    rMm: nonNegativeDimSchema,
    flutes: z.number().int().min(1).max(64).nullable().optional(),
    apMaxMm: positiveDimSchema,
    lReachMm: positiveDimSchema,
    d2ShankMm: positiveDimSchema,
    oalMm: positiveDimSchema,
    substrate: z.enum(TOOL_SUBSTRATES).nullable().optional(),
    coating: z.enum(TOOL_COATINGS).nullable().optional(),
    helixDeg: z
      .string()
      .trim()
      .regex(DECIMAL_HELIX_REGEX, { message: 'Helix angle must be a valid decimal up to 90.00' })
      .refine((val) => Number(val) >= 0 && Number(val) <= 90, {
        message: 'Helix angle must be between 0 and 90 degrees',
      })
      .nullable()
      .optional(),
    coolant: z.enum(TOOL_COOLANT_OPTIONS).nullable().optional(),
    isoGroups: isoGroupsSchema,
    notes: optionalTrimmedString(2000),
  })
  .strict()
  .superRefine(validateToolGeometry);

export const listToolsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(100).optional(),
    subType: z.enum(TOOL_SUB_TYPES).optional(),
    substrate: z.enum(TOOL_SUBSTRATES).optional(),
    coating: z.enum(TOOL_COATINGS).optional(),
    coolant: z.enum(TOOL_COOLANT_OPTIONS).optional(),
    isoGroup: z.enum(ISO_GROUPS).optional(),
    toolCondition: z.enum(TOOL_CONDITIONS).optional(),
    status: z.enum([...TOOL_STATUSES, 'ALL']).optional(),
    lifeStatus: z.enum(TOOL_LIFE_STATUS_FILTERS).default('ALL'),
    lowLifeHoursThreshold: z.coerce.number().min(0).max(10000).default(DEFAULT_LOW_LIFE_HOURS_THRESHOLD),
    includeArchived: z
      .enum(['true', 'false'])
      .transform((val) => val === 'true')
      .optional(),
    sortBy: z.enum(TOOL_SORT_FIELDS).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export const updateToolConditionBodySchema = z
  .object({
    toolCondition: z.enum(TOOL_CONDITIONS),
    remarks: optionalTrimmedString(1000),
    reason: optionalTrimmedString(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.remarks && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message: 'Remarks or reason is required when changing tool condition',
      });
    }
  });

export const updateToolStatusBodySchema = z
  .object({
    status: z.enum(TOOL_STATUSES),
    remarks: optionalTrimmedString(1000),
    reason: optionalTrimmedString(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.remarks && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message: 'Remarks or reason is required when changing tool status',
      });
    }
  });

export const consumeToolLifeBodySchema = z
  .object({
    actualUsageHours: decimalHoursSchema
      .refine((val) => Number(val) > 0, { message: 'actualUsageHours must be greater than zero' })
      .optional(),
    consumedHours: decimalHoursSchema
      .refine((val) => Number(val) > 0, { message: 'consumedHours must be greater than zero' })
      .optional(),
    reference: optionalTrimmedString(150),
    sourceId: uuidSchema.nullable().optional(),
    employeeId: uuidSchema.nullable().optional(),
    remarks: optionalTrimmedString(1000),
    reason: optionalTrimmedString(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.actualUsageHours && !data.consumedHours) {
      ctx.addIssue({
        code: 'custom',
        path: ['actualUsageHours'],
        message: 'actualUsageHours is required',
      });
    }
    if (!data.remarks && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message: 'Remarks or reason is required',
      });
    }
  });

export const adjustToolLifeBodySchema = z
  .object({
    adjustmentType: z.enum(TOOL_ADJUSTMENT_TYPES),
    adjustmentHours: decimalHoursSchema.refine((val) => Number(val) >= 0, {
      message: 'adjustmentHours cannot be negative',
    }),
    remarks: optionalTrimmedString(1000),
    reason: optionalTrimmedString(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      (data.adjustmentType === 'INCREASE' || data.adjustmentType === 'DECREASE') &&
      Number(data.adjustmentHours) <= 0
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['adjustmentHours'],
        message: `adjustmentHours must be greater than zero for ${data.adjustmentType}`,
      });
    }
    if (!data.remarks && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message: 'Remarks or reason is required for life adjustments',
      });
    }
  });

export const createResharpeningBodySchema = z
  .object({
    serviceType: z.enum(TOOL_SERVICE_TYPES).default('RESHARPENING'),
    serviceDate: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, {
        message: 'serviceDate must be a valid YYYY-MM-DD calendar date',
      }),
    serviceProvider: optionalTrimmedString(150),
    cost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    lifeRestoredHours: decimalHoursSchema
      .refine((val) => Number(val) > 0, {
        message: 'lifeRestoredHours must be greater than zero when provided',
      })
      .nullable()
      .optional(),
    markAvailable: z.boolean().default(false),
    remarks: optionalTrimmedString(1000),
    reason: optionalTrimmedString(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.remarks && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['remarks'],
        message: 'Remarks or reason is required',
      });
    }
  });

export const listToolHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    eventType: z.enum(TOOL_HISTORY_EVENT_TYPES).optional(),
    fromDate: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, { message: 'fromDate must be YYYY-MM-DD' })
      .optional(),
    toDate: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, { message: 'toDate must be YYYY-MM-DD' })
      .optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.fromDate && data.toDate && data.toDate < data.fromDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['toDate'],
        message: 'toDate cannot precede fromDate',
      });
    }
  });

export type CreateToolInput = z.infer<typeof createToolBodySchema>;
export type UpdateToolInput = z.infer<typeof updateToolBodySchema>;
export type ListToolsQuery = z.infer<typeof listToolsQuerySchema>;
export type UpdateToolConditionInput = z.infer<typeof updateToolConditionBodySchema>;
export type UpdateToolStatusInput = z.infer<typeof updateToolStatusBodySchema>;
export type ConsumeToolLifeInput = z.infer<typeof consumeToolLifeBodySchema>;
export type AdjustToolLifeInput = z.infer<typeof adjustToolLifeBodySchema>;
export type CreateResharpeningInput = z.infer<typeof createResharpeningBodySchema>;
export type ListToolHistoryQuery = z.infer<typeof listToolHistoryQuerySchema>;
