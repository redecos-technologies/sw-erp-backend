import { z } from 'zod';
import { ianaTimeZoneSchema } from '../../shared/utils/datetime.js';

export const updateCompanyBodySchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    industry: z.string().trim().min(1).max(100).nullable().optional(),
    address: z.string().trim().min(1).max(300).nullable().optional(),
    phone: z.string().trim().min(5).max(30).nullable().optional(),
    email: z.string().trim().toLowerCase().email().nullable().optional(),
    timezone: ianaTimeZoneSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one company field must be provided for update',
  });

export type UpdateCompanyInput = z.infer<typeof updateCompanyBodySchema>;
