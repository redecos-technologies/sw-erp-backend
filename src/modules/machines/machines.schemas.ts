import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import {
  MACHINE_CATEGORIES,
  MACHINE_SORT_FIELDS,
  MACHINE_STATUS,
  MACHINE_STATUSES,
  MACHINE_TYPES,
  MAINTENANCE_STATUSES,
  MAINTENANCE_TYPES,
} from './machines.types.js';

const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;
const DECIMAL_MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalTrimmedString = (max: number) =>
  z.string().trim().min(1).max(max).nullable().optional();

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
  .string()
  .trim()
  .refine(isValidIsoDateOnly, {
    message: 'Date must be a valid YYYY-MM-DD calendar date',
  })
  .nullable()
  .optional();

const isoDateTimeSchema = z
  .string()
  .trim()
  .datetime({ offset: true, message: 'Must be a valid ISO-8601 timestamp with timezone' })
  .nullable()
  .optional();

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

export const machineSpecificationsSchema = z
  .object({
    schemaVersion: z.number().int().min(1).max(10).optional(),
    axes: z.number().int().min(1).max(12).nullable().optional(),
    xTravelMm: z.number().positive().max(50000).nullable().optional(),
    yTravelMm: z.number().positive().max(50000).nullable().optional(),
    zTravelMm: z.number().positive().max(50000).nullable().optional(),
    spindleMaxRpm: z.number().int().positive().max(200000).nullable().optional(),
    tableSizeMm: optionalTrimmedString(80),
    maxWorkpieceWeightKg: z.number().positive().max(500000).nullable().optional(),
    controllerBrand: optionalTrimmedString(80),
    controllerModel: optionalTrimmedString(80),
    toolMagazineCapacity: z.number().int().min(1).max(1000).nullable().optional(),
    chuckSizeMm: z.number().positive().max(10000).nullable().optional(),
    swingDiameterMm: z.number().positive().max(10000).nullable().optional(),
    maxTurningLengthMm: z.number().positive().max(50000).nullable().optional(),
    wireDiameterMm: z.number().positive().max(10).nullable().optional(),
    powerRatingKw: z.number().positive().max(10000).nullable().optional(),
    coolantType: optionalTrimmedString(60),
    notes: optionalTrimmedString(500),
  })
  .strict();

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
    installationDate?: string | null | undefined;
    commissioningDate?: string | null | undefined;
    warrantyStartDate?: string | null | undefined;
    warrantyEndDate?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (
    data.installationDate &&
    data.commissioningDate &&
    data.commissioningDate < data.installationDate
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['commissioningDate'],
      message: 'Commissioning date cannot precede installation date',
    });
  }
  if (
    data.warrantyStartDate &&
    data.warrantyEndDate &&
    data.warrantyEndDate < data.warrantyStartDate
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['warrantyEndDate'],
      message: 'Warranty end date cannot precede warranty start date',
    });
  }
}

export const createMachineBodySchema = z
  .object({
    machineName: z
      .string()
      .trim()
      .min(1, { message: 'Machine name is required' })
      .max(150, { message: 'Machine name must be at most 150 characters' }),
    machineType: z.enum(MACHINE_TYPES),
    machineCategory: z.enum(MACHINE_CATEGORIES).nullable().optional(),
    manufacturer: optionalTrimmedString(120),
    model: optionalTrimmedString(120),
    serialNumber: optionalTrimmedString(100),
    description: optionalTrimmedString(1000),
    specifications: machineSpecificationsSchema.nullable().optional(),
    locationName: optionalTrimmedString(150),
    purchaseDate: isoDateOnlySchema,
    installationDate: isoDateOnlySchema,
    commissioningDate: isoDateOnlySchema,
    warrantyStartDate: isoDateOnlySchema,
    warrantyEndDate: isoDateOnlySchema,
    purchaseReference: optionalTrimmedString(120),
    purchaseCost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    notes: optionalTrimmedString(2000),
  })
  .strict()
  .superRefine(validateMachineDateOrdering);

export const updateMachineBodySchema = z
  .object({
    machineName: z
      .string()
      .trim()
      .min(1, { message: 'Machine name cannot be empty' })
      .max(150, { message: 'Machine name must be at most 150 characters' })
      .optional(),
    machineType: z.enum(MACHINE_TYPES).optional(),
    machineCategory: z.enum(MACHINE_CATEGORIES).nullable().optional(),
    manufacturer: optionalTrimmedString(120),
    model: optionalTrimmedString(120),
    serialNumber: optionalTrimmedString(100),
    description: optionalTrimmedString(1000),
    specifications: machineSpecificationsSchema.nullable().optional(),
    locationName: optionalTrimmedString(150),
    purchaseDate: isoDateOnlySchema,
    installationDate: isoDateOnlySchema,
    commissioningDate: isoDateOnlySchema,
    warrantyStartDate: isoDateOnlySchema,
    warrantyEndDate: isoDateOnlySchema,
    purchaseReference: optionalTrimmedString(120),
    purchaseCost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    notes: optionalTrimmedString(2000),
  })
  .strict()
  .superRefine(validateMachineDateOrdering);

const STATUS_REQUIRING_REASON = new Set<string>([
  MACHINE_STATUS.BREAKDOWN,
  MACHINE_STATUS.UNDER_MAINTENANCE,
  MACHINE_STATUS.DECOMMISSIONED,
]);

export const updateMachineStatusBodySchema = z
  .object({
    status: z.enum(MACHINE_STATUSES),
    reason: optionalTrimmedString(500),
    notes: optionalTrimmedString(1000),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (STATUS_REQUIRING_REASON.has(data.status) && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `Reason is required when changing machine status to ${data.status}`,
      });
    }
  });

export const restoreMachineBodySchema = z
  .object({
    reason: optionalTrimmedString(500),
    notes: optionalTrimmedString(1000),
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
    machineType: z.enum(MACHINE_TYPES).optional(),
    machineCategory: z.enum(MACHINE_CATEGORIES).optional(),
    manufacturer: z.string().trim().min(1).max(120).optional(),
    locationName: z.string().trim().min(1).max(150).optional(),
    status: z.enum([...MACHINE_STATUSES, 'ALL']).optional(),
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
    description: optionalTrimmedString(2000),
    reportedAt: isoDateTimeSchema,
    startedAt: isoDateTimeSchema,
    completedAt: isoDateTimeSchema,
    downtimeMinutes: z.number().int().min(0).max(1000000).nullable().optional(),
    cost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    nextMaintenanceDate: isoDateOnlySchema,
    status: z.enum(MAINTENANCE_STATUSES).default('OPEN'),
    resolutionNotes: optionalTrimmedString(2000),
    notes: optionalTrimmedString(2000),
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
    description: optionalTrimmedString(2000),
    startedAt: isoDateTimeSchema,
    completedAt: isoDateTimeSchema,
    downtimeMinutes: z.number().int().min(0).max(1000000).nullable().optional(),
    cost: decimalMoneySchema,
    currencyCode: currencyCodeSchema,
    nextMaintenanceDate: isoDateOnlySchema,
    status: z.enum(MAINTENANCE_STATUSES).optional(),
    resolutionNotes: optionalTrimmedString(2000),
    notes: optionalTrimmedString(2000),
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
    fromDate: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, { message: 'fromDate must be a valid YYYY-MM-DD date' })
      .optional(),
    toDate: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, { message: 'toDate must be a valid YYYY-MM-DD date' })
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

export type MachineSpecificationsInput = z.infer<typeof machineSpecificationsSchema>;
export type CreateMachineInput = z.infer<typeof createMachineBodySchema>;
export type UpdateMachineInput = z.infer<typeof updateMachineBodySchema>;
export type UpdateMachineStatusInput = z.infer<typeof updateMachineStatusBodySchema>;
export type RestoreMachineInput = z.infer<typeof restoreMachineBodySchema>;
export type ListMachinesQuery = z.infer<typeof listMachinesQuerySchema>;
export type ListStatusHistoryQuery = z.infer<typeof listStatusHistoryQuerySchema>;
export type CreateMaintenanceInput = z.infer<typeof createMaintenanceBodySchema>;
export type UpdateMaintenanceInput = z.infer<typeof updateMaintenanceBodySchema>;
export type ListMaintenanceQuery = z.infer<typeof listMaintenanceQuerySchema>;
