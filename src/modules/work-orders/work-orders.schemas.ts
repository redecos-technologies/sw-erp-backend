import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import {
  INTEGER_UOMS,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_SORT_FIELDS,
  WORK_ORDER_STATUSES,
  WORK_ORDER_UNIT_OF_MEASURES,
  type WorkOrderUnitOfMeasure,
} from './work-orders.types.js';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const QUANTITY_REGEX = /^\d{1,9}(\.\d{1,3})?$/;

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

const isoDateOnlySchema = z.string().trim().refine(isValidIsoDateOnly, {
  message: 'Date must be a valid YYYY-MM-DD calendar date',
});

const quantitySchema = z
  .string()
  .trim()
  .regex(QUANTITY_REGEX, {
    message: 'Required quantity must be a positive decimal with up to 9 integer and 3 fractional digits',
  })
  .refine((val) => Number(val) > 0, {
    message: 'Required quantity must be greater than zero',
  });

export function isValidQuantityForUom(
  quantity: string,
  unitOfMeasure: WorkOrderUnitOfMeasure,
): boolean {
  const num = Number(quantity);
  if (!Number.isFinite(num) || num <= 0) {
    return false;
  }
  if (INTEGER_UOMS.has(unitOfMeasure)) {
    return Number.isInteger(num);
  }
  return true;
}

export const workOrderIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const workOrderPartParamsSchema = z
  .object({
    id: uuidSchema,
    partId: uuidSchema,
  })
  .strict();

export const createWorkOrderPartBodySchema = z
  .object({
    positionNumber: z.number().int().min(1).max(10000).optional(),
    partNumber: z
      .string()
      .trim()
      .min(1, { message: 'Part number is required' })
      .max(120, { message: 'Part number must be at most 120 characters' }),
    partName: optionalTrimmedString(150),
    drawingNumber: optionalTrimmedString(120),
    drawingRevision: optionalTrimmedString(40),
    material: z
      .string()
      .trim()
      .min(1, { message: 'Material is required' })
      .max(120, { message: 'Material must be at most 120 characters' }),
    requiredQuantity: quantitySchema,
    unitOfMeasure: z.enum(WORK_ORDER_UNIT_OF_MEASURES).default('NOS'),
    priority: z.enum(WORK_ORDER_PRIORITIES),
    dueDate: isoDateOnlySchema,
    technicalNotes: optionalTrimmedString(2000),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!isValidQuantityForUom(data.requiredQuantity, data.unitOfMeasure)) {
      ctx.addIssue({
        code: 'custom',
        path: ['requiredQuantity'],
        message: `Unit ${data.unitOfMeasure} requires an integer requiredQuantity`,
      });
    }
  });

export const updateWorkOrderPartBodySchema = z
  .object({
    positionNumber: z.number().int().min(1).max(10000).optional(),
    partNumber: z
      .string()
      .trim()
      .min(1, { message: 'Part number cannot be empty' })
      .max(120, { message: 'Part number must be at most 120 characters' })
      .optional(),
    partName: optionalTrimmedString(150),
    drawingNumber: optionalTrimmedString(120),
    drawingRevision: optionalTrimmedString(40),
    material: z
      .string()
      .trim()
      .min(1, { message: 'Material cannot be empty' })
      .max(120, { message: 'Material must be at most 120 characters' })
      .optional(),
    requiredQuantity: quantitySchema.optional(),
    unitOfMeasure: z.enum(WORK_ORDER_UNIT_OF_MEASURES).optional(),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    dueDate: isoDateOnlySchema.optional(),
    technicalNotes: optionalTrimmedString(2000),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.requiredQuantity !== undefined &&
      data.unitOfMeasure !== undefined &&
      !isValidQuantityForUom(data.requiredQuantity, data.unitOfMeasure)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['requiredQuantity'],
        message: `Unit ${data.unitOfMeasure} requires an integer requiredQuantity`,
      });
    }
  });

export const createWorkOrderBodySchema = z
  .object({
    customerId: uuidSchema,
    title: optionalTrimmedString(180),
    customerPoNumber: optionalTrimmedString(100),
    customerPoDate: isoDateOnlySchema.nullable().optional(),
    orderDate: isoDateOnlySchema.optional(),
    dueDate: isoDateOnlySchema.nullable().optional(),
    notes: optionalTrimmedString(2000),
    parts: z.array(createWorkOrderPartBodySchema).max(200).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.orderDate) {
      if (data.dueDate && data.dueDate < data.orderDate) {
        ctx.addIssue({
          code: 'custom',
          path: ['dueDate'],
          message: 'dueDate cannot precede orderDate',
        });
      }
      if (data.parts && data.parts.length > 0) {
        data.parts.forEach((part, index) => {
          if (part.dueDate < data.orderDate!) {
            ctx.addIssue({
              code: 'custom',
              path: ['parts', index, 'dueDate'],
              message: 'Part dueDate cannot precede orderDate',
            });
          }
        });
      }
    }
    if (data.parts && data.parts.length > 0) {
      const seen = new Set<number>();
      data.parts.forEach((part, index) => {
        if (part.positionNumber !== undefined) {
          if (seen.has(part.positionNumber)) {
            ctx.addIssue({
              code: 'custom',
              path: ['parts', index, 'positionNumber'],
              message: `Duplicate positionNumber ${part.positionNumber} in parts list`,
            });
          }
          seen.add(part.positionNumber);
        }
      });
    }
  });

export const updateWorkOrderBodySchema = z
  .object({
    customerId: uuidSchema.optional(),
    title: optionalTrimmedString(180),
    customerPoNumber: optionalTrimmedString(100),
    customerPoDate: isoDateOnlySchema.nullable().optional(),
    orderDate: isoDateOnlySchema.optional(),
    dueDate: isoDateOnlySchema.nullable().optional(),
    notes: optionalTrimmedString(2000),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.orderDate && data.dueDate && data.dueDate < data.orderDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['dueDate'],
        message: 'dueDate cannot precede orderDate',
      });
    }
  });

export const releaseWorkOrderBodySchema = z
  .object({
    notes: optionalTrimmedString(2000),
  })
  .strict();

export const cancelWorkOrderBodySchema = z
  .object({
    cancellationReason: z
      .string()
      .trim()
      .min(3, { message: 'Cancellation reason must be at least 3 characters' })
      .max(1000, { message: 'Cancellation reason must be at most 1000 characters' }),
  })
  .strict();

export const listWorkOrdersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(100).optional(),
    status: z.enum([...WORK_ORDER_STATUSES, 'ALL']).default('ALL'),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    customerId: uuidSchema.optional(),
    dueFrom: isoDateOnlySchema.optional(),
    dueTo: isoDateOnlySchema.optional(),
    sortBy: z.enum(WORK_ORDER_SORT_FIELDS).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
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

export const listWorkOrderPartsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(100).optional(),
    unitOfMeasure: z.enum(WORK_ORDER_UNIT_OF_MEASURES).optional(),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
  })
  .strict();

export type CreateWorkOrderInput = z.infer<typeof createWorkOrderBodySchema>;
export type UpdateWorkOrderInput = z.infer<typeof updateWorkOrderBodySchema>;
export type ReleaseWorkOrderInput = z.infer<typeof releaseWorkOrderBodySchema>;
export type CancelWorkOrderInput = z.infer<typeof cancelWorkOrderBodySchema>;
export type ListWorkOrdersQuery = z.infer<typeof listWorkOrdersQuerySchema>;
export type CreateWorkOrderPartInput = z.infer<typeof createWorkOrderPartBodySchema>;
export type UpdateWorkOrderPartInput = z.infer<typeof updateWorkOrderPartBodySchema>;
export type ListWorkOrderPartsQuery = z.infer<typeof listWorkOrderPartsQuerySchema>;
