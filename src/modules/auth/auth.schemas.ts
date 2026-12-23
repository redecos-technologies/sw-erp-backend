import { z } from 'zod';
import { ianaTimeZoneSchema } from '../../shared/utils/datetime.js';

export const registerCompanyBodySchema = z.object({
  companyName: z.string().trim().min(2).max(150),
  companySlug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
      message: 'Company slug must contain lowercase letters, numbers, and hyphens only',
    }),
  industry: z.string().trim().min(1).max(100).optional(),
  address: z.string().trim().min(1).max(300).optional(),
  phone: z.string().trim().min(5).max(30).optional(),
  companyEmail: z.string().trim().toLowerCase().email().optional(),
  timezone: ianaTimeZoneSchema.optional(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(128),
});

export const emailLoginBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(1).max(128),
  })
  .strict();

export const usernameLoginBodySchema = z
  .object({
    companySlug: z.string().trim().toLowerCase().min(1).max(64),
    username: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(128),
  })
  .strict();

export const loginBodySchema = z.union([emailLoginBodySchema, usernameLoginBodySchema]);

export const changePasswordBodySchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(8).max(128),
  })
  .strict();

export type RegisterCompanyInput = z.infer<typeof registerCompanyBodySchema>;
export type EmailLoginInput = z.infer<typeof emailLoginBodySchema>;
export type UsernameLoginInput = z.infer<typeof usernameLoginBodySchema>;
export type LoginInput = z.infer<typeof loginBodySchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordBodySchema>;
