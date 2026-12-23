import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { MACHINE_OPERATIONAL_STATUSES, MACHINE_SUBTYPES } from '../machines/machines.types.js';
import { PRODUCTION_BATCH_STATUSES } from '../production-plans/production-plans.types.js';
import { isValidIsoDateOnly } from '../work-orders/work-orders.schemas.js';
import { WORK_ORDER_PRIORITIES } from '../work-orders/work-orders.types.js';
import { SHOP_FLOOR_BATCH_SORT_FIELDS } from './shop-floor.types.js';

export const shopFloorBatchParamsSchema = z.object({
  batchId: uuidSchema,
});

export const listShopFloorBatchesQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(100).optional(),
    status: z.enum(['ALL', ...PRODUCTION_BATCH_STATUSES]).default('ALL'),
    priority: z.enum(['ALL', ...WORK_ORDER_PRIORITIES]).default('ALL'),
    dueFrom: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, { message: 'dueFrom must be YYYY-MM-DD' })
      .optional(),
    dueTo: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, { message: 'dueTo must be YYYY-MM-DD' })
      .optional(),
    overdueOnly: z
      .enum(['true', 'false'])
      .transform((val) => val === 'true')
      .optional(),
    sortBy: z.enum(SHOP_FLOOR_BATCH_SORT_FIELDS).default('dueDate'),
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

export const listShopFloorMachinesQuerySchema = z
  .object({
    search: z.string().trim().min(1).max(100).optional(),
    status: z.enum(['ALL', ...MACHINE_OPERATIONAL_STATUSES]).default('ALL'),
    subtype: z.enum(['ALL', ...MACHINE_SUBTYPES]).default('ALL'),
  })
  .strict();

export type ListShopFloorBatchesQuery = z.infer<typeof listShopFloorBatchesQuerySchema>;
export type ListShopFloorMachinesQuery = z.infer<typeof listShopFloorMachinesQuerySchema>;
