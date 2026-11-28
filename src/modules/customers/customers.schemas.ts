import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { CUSTOMER_SORT_FIELDS, CUSTOMER_STATUS, CUSTOMER_TYPES } from './customers.types.js';

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
const PHONE_REGEX = /^[+0-9()\s-]+$/;
const STATE_CODE_REGEX = /^[0-9]{2}$/;
const POSTAL_CODE_REGEX = /^[A-Za-z0-9\s-]{3,12}$/;

const optionalTrimmedString = (max: number) =>
  z.string().trim().min(1).max(max).nullable().optional();

const phoneFieldSchema = z
  .string()
  .trim()
  .min(5, { message: 'Phone number must be at least 5 characters' })
  .max(30, { message: 'Phone number must be at most 30 characters' })
  .regex(PHONE_REGEX, {
    message: 'Phone number may contain digits, spaces, parentheses, hyphens, and leading + only',
  })
  .nullable()
  .optional();

const websiteFieldSchema = z
  .string()
  .trim()
  .max(255)
  .url({ message: 'Website must be a valid URL' })
  .refine((val) => val.startsWith('http://') || val.startsWith('https://'), {
    message: 'Website URL must use http:// or https://',
  })
  .nullable()
  .optional();

const gstinFieldSchema = z
  .string()
  .trim()
  .transform((val) => val.toUpperCase())
  .refine((val) => GSTIN_REGEX.test(val), {
    message: 'Invalid Indian GSTIN format (expected 15-character GSTIN)',
  })
  .nullable()
  .optional();

const panFieldSchema = z
  .string()
  .trim()
  .transform((val) => val.toUpperCase())
  .refine((val) => PAN_REGEX.test(val), {
    message: 'Invalid Indian PAN format (expected 10-character PAN, e.g. ABCDE1234F)',
  })
  .nullable()
  .optional();

export const customerAddressInputSchema = z
  .object({
    addressLine1: optionalTrimmedString(200),
    addressLine2: optionalTrimmedString(200),
    city: optionalTrimmedString(100),
    district: optionalTrimmedString(100),
    state: optionalTrimmedString(100),
    stateCode: z
      .string()
      .trim()
      .regex(STATE_CODE_REGEX, { message: 'State code must be a 2-digit GST state code' })
      .nullable()
      .optional(),
    postalCode: z
      .string()
      .trim()
      .regex(POSTAL_CODE_REGEX, { message: 'Postal code must be 3–12 characters' })
      .nullable()
      .optional(),
    country: optionalTrimmedString(100),
  })
  .strict();

export const customerIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const createCustomerBodySchema = z
  .object({
    customerName: z
      .string()
      .trim()
      .min(1, { message: 'Customer name is required' })
      .max(150, { message: 'Customer name must be at most 150 characters' }),
    customerType: z
      .enum([CUSTOMER_TYPES.COMPANY, CUSTOMER_TYPES.INDIVIDUAL])
      .default(CUSTOMER_TYPES.COMPANY),
    displayName: optionalTrimmedString(150),
    contactPerson: optionalTrimmedString(120),
    email: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
    phone: phoneFieldSchema,
    alternatePhone: phoneFieldSchema,
    website: websiteFieldSchema,
    gstin: gstinFieldSchema,
    pan: panFieldSchema,
    billingAddress: customerAddressInputSchema.nullable().optional(),
    shippingAddress: customerAddressInputSchema.nullable().optional(),
    notes: optionalTrimmedString(2000),
  })
  .strict();

export const updateCustomerBodySchema = z
  .object({
    customerName: z
      .string()
      .trim()
      .min(1, { message: 'Customer name cannot be empty' })
      .max(150, { message: 'Customer name must be at most 150 characters' })
      .optional(),
    customerType: z.enum([CUSTOMER_TYPES.COMPANY, CUSTOMER_TYPES.INDIVIDUAL]).optional(),
    displayName: optionalTrimmedString(150),
    contactPerson: optionalTrimmedString(120),
    email: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
    phone: phoneFieldSchema,
    alternatePhone: phoneFieldSchema,
    website: websiteFieldSchema,
    gstin: gstinFieldSchema,
    pan: panFieldSchema,
    billingAddress: customerAddressInputSchema.nullable().optional(),
    shippingAddress: customerAddressInputSchema.nullable().optional(),
    notes: optionalTrimmedString(2000),
    status: z.enum([CUSTOMER_STATUS.ACTIVE, CUSTOMER_STATUS.INACTIVE]).optional(),
  })
  .strict();

export const listCustomersQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(100).optional(),
    status: z
      .enum([CUSTOMER_STATUS.ACTIVE, CUSTOMER_STATUS.INACTIVE, 'ALL'])
      .default(CUSTOMER_STATUS.ACTIVE),
    customerType: z.enum([CUSTOMER_TYPES.COMPANY, CUSTOMER_TYPES.INDIVIDUAL]).optional(),
    city: z.string().trim().min(1).max(100).optional(),
    state: z.string().trim().min(1).max(100).optional(),
    gstin: z
      .string()
      .trim()
      .min(1)
      .max(15)
      .transform((val) => val.toUpperCase())
      .optional(),
    sortBy: z.enum(CUSTOMER_SORT_FIELDS).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export type CustomerAddressInput = z.infer<typeof customerAddressInputSchema>;
export type CreateCustomerInput = z.infer<typeof createCustomerBodySchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerBodySchema>;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
