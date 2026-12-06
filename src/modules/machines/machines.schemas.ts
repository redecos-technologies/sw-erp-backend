import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import {
  MACHINE_AXES_CONFIGURATIONS,
  MACHINE_CONTROLLER_BRANDS,
  MACHINE_COOLANT_TYPES,
  MACHINE_OPERATIONAL_STATUS,
  MACHINE_OPERATIONAL_STATUSES,
  MACHINE_SORT_FIELDS,
  MACHINE_SPINDLE_TAPERS,
  MACHINE_SUBTYPES,
  MAINTENANCE_STATUSES,
  MAINTENANCE_TYPES,
} from './machines.types.js';

const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;
const DECIMAL_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const DECIMAL_RATE_REGEX = /^\d{1,10}(\.\d{1,2})?$/;
const DECIMAL_POWER_REGEX = /^\d{1,6}(\.\d{1,2})?$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalizes blank/whitespace-only optional strings to null so optional fields
 * like serialNumber never cause false unique conflicts on empty strings.
 */
const optionalNullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Must be at most ${max} characters` })
    .transform((val) => (val === '' ? null : val))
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

const isoDateOnlySchema = z
  .union([z.string().trim(), z.null()])
  .transform((val) => (val === '' ? null : val))
  .refine((val) => val === null || isValidIsoDateOnly(val), {
    message: 'Date must be a valid YYYY-MM-DD calendar date',
  })
  .optional();

const isoDateTimeSchema = z
  .string()
  .trim()
  .datetime({ offset: true, message: 'Must be a valid ISO-8601 timestamp with timezone' })
  .nullable()
  .optional();

const decimalMoneySchema = z
  .union([z.number(), z.string().trim()])
  .transform((val) => (typeof val === 'number' ? String(val) : val))
  .transform((val) => (val === '' ? null : val))
  .nullable()
  .refine((val) => val === null || DECIMAL_MONEY_REGEX.test(val), {
    message: 'Amount must be a non-negative decimal with up to 12 integer and 2 fractional digits',
  })
  .optional();

const currencyCodeSchema = z
  .union([z.string().trim(), z.null()])
  .transform((val) => (val === null || val === '' ? null : val.toUpperCase()))
  .refine((val) => val === null || CURRENCY_CODE_REGEX.test(val), {
    message: 'Currency code must be a 3-letter ISO-4217 code (e.g. INR, USD)',
  })
  .optional();

const requiredPositiveDecimalPowerSchema = z
  .union([z.number(), z.string().trim()])
  .transform((val) => (typeof val === 'number' ? String(val) : val))
  .refine(
    (val) => DECIMAL_POWER_REGEX.test(val) && Number(val) > 0,
    { message: 'Spindle power must be a decimal number greater than 0 (up to 2 decimal places)' },
  );

const requiredNonNegativeDecimalRateSchema = z
  .union([z.number(), z.string().trim()])
  .transform((val) => (typeof val === 'number' ? String(val) : val))
  .refine(
    (val) => DECIMAL_RATE_REGEX.test(val) && Number(val) >= 0,
    { message: 'Hourly machine rate must be a decimal number >= 0 (up to 2 decimal places)' },
  );

const requiredPositiveInt = (label: string, max = 1000000) =>
  z
    .number({ message: `${label} must be a whole number` })
    .int({ message: `${label} must be a whole number` })
    .positive({ message: `${label} must be greater than 0` })
    .max(max, { message: `${label} must be at most ${max}` });

const optionalPositiveInt = (label: string, max = 1000000) =>
  requiredPositiveInt(label, max).nullable().optional();

const coolantTypesArraySchema = z
  .array(z.enum(MACHINE_COOLANT_TYPES), {
    message: 'Coolant delivery types must be a list of valid coolant options',
  })
  .min(1, { message: 'Select at least one coolant delivery type' })
  .transform((items) => Array.from(new Set(items)));

export const machineIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const maintenanceRecordParamsSchema = z
  .object({
    id: uuidSchema,
    maintenanceId: uuidSchema,
  })
  .strict();

function validateMachineDateOrdering(
  data: {
    purchaseDate?: string | null | undefined;
    installDate?: string | null | undefined;
    warrantyStart?: string | null | undefined;
    warrantyEnd?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (data.purchaseDate && data.installDate && data.installDate < data.purchaseDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['installDate'],
      message: 'Install date cannot precede purchase date',
    });
  }
  if (data.warrantyStart && data.warrantyEnd && data.warrantyEnd < data.warrantyStart) {
    ctx.addIssue({
      code: 'custom',
      path: ['warrantyEnd'],
      message: 'Warranty end date cannot precede warranty start date',
    });
  }
}

const machineCodeSchema = z
  .string({ message: 'Machine code is required' })
  .trim()
  .min(1, { message: 'Machine code is required' })
  .max(64, { message: 'Machine code must be at most 64 characters' });

export const createMachineBodySchema = z
  .object({
    // Group 1: Identity & Status (machineCode is user-provided and unique per company case-insensitively)
    machineCode: machineCodeSchema,
    machineName: z
      .string()
      .trim()
      .min(1, { message: 'Machine name is required' })
      .max(150, { message: 'Machine name must be at most 150 characters' }),
    machineSubtype: z.enum(MACHINE_SUBTYPES),
    manufacturer: optionalNullableText(120),
    model: optionalNullableText(120),
    shopFloorBay: optionalNullableText(150),
    operationalStatus: z.enum(MACHINE_OPERATIONAL_STATUSES).default(MACHINE_OPERATIONAL_STATUS.ACTIVE),
    // Group 2: Kinematics & Envelope
    axesConfiguration: z.enum(MACHINE_AXES_CONFIGURATIONS),
    xTravelMm: requiredPositiveInt('X-Axis Travel (mm)', 50000),
    yTravelMm: requiredPositiveInt('Y-Axis Travel (mm)', 50000),
    zTravelMm: requiredPositiveInt('Z-Axis Travel (mm)', 50000),
    tableLengthMm: optionalPositiveInt('Table Length (mm)', 50000),
    tableWidthMm: optionalPositiveInt('Table Width (mm)', 50000),
    maxWorkpieceWeightKg: requiredPositiveInt('Max Workpiece Weight (kg)', 500000),
    // Group 3: Spindle, Tooling & Control
    maxSpindleRpm: requiredPositiveInt('Max Spindle Speed (RPM)', 200000),
    spindlePowerKw: requiredPositiveDecimalPowerSchema,
    spindleTaper: z.enum(MACHINE_SPINDLE_TAPERS),
    atcCapacity: z
      .number({ message: 'Tool Magazine (ATC) capacity must be a whole number' })
      .int({ message: 'Tool Magazine (ATC) capacity must be a whole number' })
      .min(1, { message: 'Tool Magazine (ATC) capacity must be at least 1 pocket' })
      .max(1000, { message: 'Tool Magazine (ATC) capacity must be at most 1000' }),
    coolantTypes: coolantTypesArraySchema,
    controllerBrand: z.enum(MACHINE_CONTROLLER_BRANDS).nullable().optional(),
    controllerModel: optionalNullableText(80),
    // Group 4: Commercial Costing
    hourlyRate: requiredNonNegativeDecimalRateSchema,
    // Group 5: Asset & Admin
    serialNumber: optionalNullableText(100),
    purchaseDate: isoDateOnlySchema,
    installDate: isoDateOnlySchema,
    warrantyStart: isoDateOnlySchema,
    warrantyEnd: isoDateOnlySchema,
    purchaseCost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    notes: optionalNullableText(2000),
    // Group 6: Custom Specifications
    customAttributes: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine(validateMachineDateOrdering);

export const updateMachineBodySchema = z
  .object({
    machineCode: machineCodeSchema.optional(),
    machineName: z
      .string()
      .trim()
      .min(1, { message: 'Machine name cannot be empty' })
      .max(150, { message: 'Machine name must be at most 150 characters' })
      .optional(),
    machineSubtype: z.enum(MACHINE_SUBTYPES).optional(),
    manufacturer: optionalNullableText(120),
    model: optionalNullableText(120),
    shopFloorBay: optionalNullableText(150),
    operationalStatus: z.enum(MACHINE_OPERATIONAL_STATUSES).optional(),
    axesConfiguration: z.enum(MACHINE_AXES_CONFIGURATIONS).optional(),
    xTravelMm: requiredPositiveInt('X-Axis Travel (mm)', 50000).optional(),
    yTravelMm: requiredPositiveInt('Y-Axis Travel (mm)', 50000).optional(),
    zTravelMm: requiredPositiveInt('Z-Axis Travel (mm)', 50000).optional(),
    tableLengthMm: optionalPositiveInt('Table Length (mm)', 50000),
    tableWidthMm: optionalPositiveInt('Table Width (mm)', 50000),
    maxWorkpieceWeightKg: requiredPositiveInt('Max Workpiece Weight (kg)', 500000).optional(),
    maxSpindleRpm: requiredPositiveInt('Max Spindle Speed (RPM)', 200000).optional(),
    spindlePowerKw: requiredPositiveDecimalPowerSchema.optional(),
    spindleTaper: z.enum(MACHINE_SPINDLE_TAPERS).optional(),
    atcCapacity: z
      .number({ message: 'Tool Magazine (ATC) capacity must be a whole number' })
      .int({ message: 'Tool Magazine (ATC) capacity must be a whole number' })
      .min(1, { message: 'Tool Magazine (ATC) capacity must be at least 1 pocket' })
      .max(1000, { message: 'Tool Magazine (ATC) capacity must be at most 1000' })
      .optional(),
    coolantTypes: coolantTypesArraySchema.optional(),
    controllerBrand: z.enum(MACHINE_CONTROLLER_BRANDS).nullable().optional(),
    controllerModel: optionalNullableText(80),
    hourlyRate: requiredNonNegativeDecimalRateSchema.optional(),
    serialNumber: optionalNullableText(100),
    purchaseDate: isoDateOnlySchema,
    installDate: isoDateOnlySchema,
    warrantyStart: isoDateOnlySchema,
    warrantyEnd: isoDateOnlySchema,
    purchaseCost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    notes: optionalNullableText(2000),
    customAttributes: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine(validateMachineDateOrdering);

const STATUS_REQUIRING_REASON = new Set<string>([
  MACHINE_OPERATIONAL_STATUS.BREAKDOWN,
  MACHINE_OPERATIONAL_STATUS.MAINTENANCE,
]);

export const updateMachineStatusBodySchema = z
  .object({
    operationalStatus: z.enum(MACHINE_OPERATIONAL_STATUSES),
    reason: optionalNullableText(500),
    notes: optionalNullableText(1000),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (STATUS_REQUIRING_REASON.has(data.operationalStatus) && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `Reason is required when changing machine operational status to ${data.operationalStatus}`,
      });
    }
  });

export const restoreMachineBodySchema = z
  .object({
    reason: optionalNullableText(500),
    notes: optionalNullableText(1000),
  })
  .strict()
  .optional();

export const listMachinesQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(100).optional(),
    machineSubtype: z.enum(MACHINE_SUBTYPES).optional(),
    operationalStatus: z.enum([...MACHINE_OPERATIONAL_STATUSES, 'ALL']).optional(),
    axesConfiguration: z.enum(MACHINE_AXES_CONFIGURATIONS).optional(),
    manufacturer: z.string().trim().min(1).max(120).optional(),
    shopFloorBay: z.string().trim().min(1).max(150).optional(),
    spindleTaper: z.enum(MACHINE_SPINDLE_TAPERS).optional(),
    controllerBrand: z.enum(MACHINE_CONTROLLER_BRANDS).optional(),
    includeArchived: z
      .enum(['true', 'false'])
      .transform((val) => val === 'true')
      .optional(),
    sortBy: z.enum(MACHINE_SORT_FIELDS).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export const listStatusHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export const createMaintenanceBodySchema = z
  .object({
    maintenanceType: z.enum(MAINTENANCE_TYPES),
    title: z
      .string()
      .trim()
      .min(1, { message: 'Maintenance title is required' })
      .max(200, { message: 'Title must be at most 200 characters' }),
    description: optionalNullableText(2000),
    reportedAt: isoDateTimeSchema,
    startedAt: isoDateTimeSchema,
    completedAt: isoDateTimeSchema,
    downtimeMinutes: z.number().int().min(0).max(1000000).nullable().optional(),
    cost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    nextMaintenanceDate: isoDateOnlySchema,
    status: z.enum(MAINTENANCE_STATUSES).default('OPEN'),
    resolutionNotes: optionalNullableText(2000),
    notes: optionalNullableText(2000),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.startedAt &&
      data.completedAt &&
      new Date(data.completedAt).getTime() < new Date(data.startedAt).getTime()
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['completedAt'],
        message: 'Completion timestamp cannot precede start timestamp',
      });
    }
    if (data.status === 'COMPLETED' && !data.resolutionNotes) {
      ctx.addIssue({
        code: 'custom',
        path: ['resolutionNotes'],
        message: 'Resolution notes are required when creating a completed maintenance record',
      });
    }
  });

export const updateMaintenanceBodySchema = z
  .object({
    maintenanceType: z.enum(MAINTENANCE_TYPES).optional(),
    title: z
      .string()
      .trim()
      .min(1, { message: 'Title cannot be empty' })
      .max(200, { message: 'Title must be at most 200 characters' })
      .optional(),
    description: optionalNullableText(2000),
    startedAt: isoDateTimeSchema,
    completedAt: isoDateTimeSchema,
    downtimeMinutes: z.number().int().min(0).max(1000000).nullable().optional(),
    cost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    nextMaintenanceDate: isoDateOnlySchema,
    status: z.enum(MAINTENANCE_STATUSES).optional(),
    resolutionNotes: optionalNullableText(2000),
    notes: optionalNullableText(2000),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.startedAt &&
      data.completedAt &&
      new Date(data.completedAt).getTime() < new Date(data.startedAt).getTime()
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['completedAt'],
        message: 'Completion timestamp cannot precede start timestamp',
      });
    }
  });

export const listMaintenanceQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    maintenanceType: z.enum(MAINTENANCE_TYPES).optional(),
    status: z.enum(MAINTENANCE_STATUSES).optional(),
    fromDate: z.string().trim().refine(isValidIsoDateOnly, { message: 'Invalid fromDate' }).optional(),
    toDate: z.string().trim().refine(isValidIsoDateOnly, { message: 'Invalid toDate' }).optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.fromDate && data.toDate && data.toDate < data.fromDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['toDate'],
        message: 'toDate cannot be earlier than fromDate',
      });
    }
  });

export type CreateMachineInput = z.infer<typeof createMachineBodySchema>;
export type UpdateMachineInput = z.infer<typeof updateMachineBodySchema>;
export type UpdateMachineStatusInput = z.infer<typeof updateMachineStatusBodySchema>;
export type RestoreMachineInput = z.infer<typeof restoreMachineBodySchema>;
export type ListMachinesQuery = z.infer<typeof listMachinesQuerySchema>;
export type ListStatusHistoryQuery = z.infer<typeof listStatusHistoryQuerySchema>;
export type CreateMaintenanceInput = z.infer<typeof createMaintenanceBodySchema>;
export type UpdateMaintenanceInput = z.infer<typeof updateMaintenanceBodySchema>;
export type ListMaintenanceQuery = z.infer<typeof listMaintenanceQuerySchema>;
