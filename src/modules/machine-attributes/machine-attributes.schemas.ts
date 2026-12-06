import { z } from 'zod';
import { uuidSchema } from '../../shared/schemas/index.js';
import {
  MACHINE_ATTRIBUTE_DATA_TYPES,
  RESERVED_MACHINE_ATTRIBUTE_KEYS,
} from './machine-attributes.types.js';

export const MACHINE_ATTRIBUTE_KEY_REGEX = /^[a-z][a-z0-9_]{1,63}$/;

const optionalNullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Must be at most ${max} characters` })
    .transform((val) => (val === '' ? null : val))
    .nullable()
    .optional();

export const machineAttributeIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const machineAttributeKeySchema = z
  .string()
  .trim()
  .transform((val) => val.toLowerCase())
  .refine((val) => MACHINE_ATTRIBUTE_KEY_REGEX.test(val), {
    message:
      'Key must be 2–64 lowercase letters, digits, or underscores starting with a letter (e.g. rotary_table_diameter)',
  })
  .refine((val) => !RESERVED_MACHINE_ATTRIBUTE_KEYS.has(val.replace(/_/g, '')) && !RESERVED_MACHINE_ATTRIBUTE_KEYS.has(val), {
    message: 'Key conflicts with a reserved or standardized Machine Master field name',
  });

export const machineAttributeOptionSchema = z
  .object({
    value: z
      .string()
      .trim()
      .min(1, { message: 'Option value is required' })
      .max(80, { message: 'Option value must be at most 80 characters' }),
    label: z
      .string()
      .trim()
      .min(1, { message: 'Option label is required' })
      .max(120, { message: 'Option label must be at most 120 characters' }),
    isActive: z.boolean().default(true),
  })
  .strict();

export const machineAttributeValidationRulesSchema = z
  .object({
    min: z.number().finite().nullable().optional(),
    max: z.number().finite().nullable().optional(),
    decimalPrecision: z.number().int().min(0).max(6).nullable().optional(),
    maxLength: z.number().int().min(1).max(2000).nullable().optional(),
  })
  .strict()
  .superRefine((rules, ctx) => {
    if (
      rules.min !== undefined &&
      rules.min !== null &&
      rules.max !== undefined &&
      rules.max !== null &&
      rules.min > rules.max
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['max'],
        message: 'Maximum value must be greater than or equal to minimum value',
      });
    }
  });

export const createMachineAttributeBodySchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1, { message: 'Field label is required' })
      .max(120, { message: 'Field label must be at most 120 characters' }),
    key: machineAttributeKeySchema,
    description: optionalNullableText(500),
    dataType: z.enum(MACHINE_ATTRIBUTE_DATA_TYPES),
    unit: optionalNullableText(30),
    isRequired: z.boolean().default(false),
    defaultValue: z.unknown().nullable().optional(),
    options: z.array(machineAttributeOptionSchema).max(200).nullable().optional(),
    validationRules: machineAttributeValidationRulesSchema.nullable().optional(),
    isSearchable: z.boolean().default(false),
    isFilterable: z.boolean().default(false),
    isVisible: z.boolean().default(true),
    isActive: z.boolean().default(true),
    displayOrder: z.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const updateMachineAttributeBodySchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1, { message: 'Field label cannot be empty' })
      .max(120, { message: 'Field label must be at most 120 characters' })
      .optional(),
    key: machineAttributeKeySchema.optional(),
    description: optionalNullableText(500),
    dataType: z.enum(MACHINE_ATTRIBUTE_DATA_TYPES).optional(),
    unit: optionalNullableText(30),
    isRequired: z.boolean().optional(),
    defaultValue: z.unknown().nullable().optional(),
    options: z.array(machineAttributeOptionSchema).max(200).nullable().optional(),
    validationRules: machineAttributeValidationRulesSchema.nullable().optional(),
    isSearchable: z.boolean().optional(),
    isFilterable: z.boolean().optional(),
    isVisible: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const updateMachineAttributeStatusBodySchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

export const reorderMachineAttributesBodySchema = z
  .object({
    orderedIds: z
      .array(uuidSchema)
      .min(1, { message: 'At least one attribute definition ID is required' })
      .max(200)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'orderedIds must not contain duplicate IDs',
      }),
  })
  .strict();

const optionalBooleanQuery = z
  .enum(['true', 'false'])
  .transform((val) => val === 'true')
  .optional();

export const listMachineAttributesQuerySchema = z
  .object({
    includeInactive: optionalBooleanQuery,
    dataType: z.enum(MACHINE_ATTRIBUTE_DATA_TYPES).optional(),
    isFilterable: optionalBooleanQuery,
    isSearchable: optionalBooleanQuery,
    isVisible: optionalBooleanQuery,
  })
  .strict();

export type CreateMachineAttributeInput = z.infer<typeof createMachineAttributeBodySchema>;
export type UpdateMachineAttributeInput = z.infer<typeof updateMachineAttributeBodySchema>;
export type UpdateMachineAttributeStatusInput = z.infer<
  typeof updateMachineAttributeStatusBodySchema
>;
export type ReorderMachineAttributesInput = z.infer<typeof reorderMachineAttributesBodySchema>;
export type ListMachineAttributesQuery = z.infer<typeof listMachineAttributesQuerySchema>;
