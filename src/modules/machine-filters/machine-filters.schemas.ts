import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { MACHINE_SORT_FIELDS } from '../machines/machines.types.js';
import {
  MACHINE_FILTER_LOGIC_VALUES,
  MACHINE_FILTER_OPERATORS,
  MACHINE_FILTER_SOURCES,
} from './machine-filters.types.js';

const optionalNullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Must be at most ${max} characters` })
    .transform((val) => (val === '' ? null : val))
    .nullable()
    .optional();

export const machineFilterSetIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const machineFilterConditionSchema = z
  .object({
    source: z.enum(MACHINE_FILTER_SOURCES),
    field: z.string().trim().min(1, { message: 'Filter field is required' }).max(64),
    operator: z.enum(MACHINE_FILTER_OPERATORS),
    value: z.unknown().optional(),
  })
  .strict();

export const machineFilterConfigSchema = z
  .object({
    logic: z.enum(MACHINE_FILTER_LOGIC_VALUES).default('AND'),
    conditions: z
      .array(machineFilterConditionSchema)
      .max(50, { message: 'At most 50 filter conditions are supported per filter set' }),
  })
  .strict();

export const createMachineFilterSetBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, { message: 'Filter set name is required' })
      .max(120, { message: 'Filter set name must be at most 120 characters' }),
    description: optionalNullableText(500),
    filterConfig: machineFilterConfigSchema.refine(
      (cfg) => cfg.conditions.length >= 1,
      { message: 'Add at least one condition to save a filter set' },
    ),
  })
  .strict();

export const updateMachineFilterSetBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, { message: 'Filter set name cannot be empty' })
      .max(120, { message: 'Filter set name must be at most 120 characters' })
      .optional(),
    description: optionalNullableText(500),
    filterConfig: machineFilterConfigSchema
      .refine((cfg) => cfg.conditions.length >= 1, {
        message: 'Filter set must contain at least one condition',
      })
      .optional(),
  })
  .strict();

export const duplicateMachineFilterSetBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, { message: 'Name cannot be empty' })
      .max(120, { message: 'Filter set name must be at most 120 characters' })
      .optional(),
  })
  .strict()
  .optional();

export const filterMachinesBodySchema = z
  .object({
    page: z.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
    search: z
      .string()
      .trim()
      .max(100)
      .transform((v) => (v === '' ? undefined : v))
      .optional(),
    includeArchived: z.boolean().default(false),
    sortBy: z.enum(MACHINE_SORT_FIELDS).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
    filterSetId: uuidSchema.optional(),
    filter: machineFilterConfigSchema.optional(),
  })
  .strict();

export type CreateMachineFilterSetInput = z.infer<typeof createMachineFilterSetBodySchema>;
export type UpdateMachineFilterSetInput = z.infer<typeof updateMachineFilterSetBodySchema>;
export type DuplicateMachineFilterSetInput = z.infer<typeof duplicateMachineFilterSetBodySchema>;
export type FilterMachinesInput = z.infer<typeof filterMachinesBodySchema>;
