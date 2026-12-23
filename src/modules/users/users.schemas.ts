import { z } from 'zod';
import {
  assertUserRoleId,
  isUserRoleId,
  USER_ROLES,
  type UserRoleId,
} from '../../shared/constants/roles.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { ianaTimeZoneSchema, userTimeFormatSchema } from '../../shared/utils/datetime.js';

const roleIdSchema = z
  .number()
  .int()
  .refine(isUserRoleId, { message: 'Invalid system role ID (must be 1–6)' })
  .transform((val): UserRoleId => assertUserRoleId(val));

export const userIdParamsSchema = z.object({
  id: uuidSchema,
});

export const createUserBodySchema = z
  .object({
    roleId: roleIdSchema,
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().optional(),
    username: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[a-zA-Z0-9._-]+$/, {
        message: 'Username may contain letters, numbers, dots, underscores, and hyphens only',
      })
      .optional(),
    password: z.string().min(8).max(128),
    timezone: ianaTimeZoneSchema.nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const isAdminOrOwner = data.roleId === USER_ROLES.OWNER || data.roleId === USER_ROLES.ADMIN;

    if (data.roleId === USER_ROLES.ADMIN) {
      if (!data.email) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['email'],
          message: 'Email is required when creating an Admin account',
        });
      }
      if (data.username !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['username'],
          message: 'Username must not be provided for Admin accounts',
        });
      }
      return;
    }

    if (!isAdminOrOwner) {
      if (!data.username) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['username'],
          message: 'Username is required when creating an employee account',
        });
      }
      if (data.email !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['email'],
          message: 'Email must not be provided for employee accounts in V1',
        });
      }
    }
  });

export const updateUserRoleBodySchema = z
  .object({
    roleId: roleIdSchema,
    email: z.string().trim().toLowerCase().email().optional(),
    username: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[a-zA-Z0-9._-]+$/, {
        message: 'Username may contain letters, numbers, dots, underscores, and hyphens only',
      })
      .optional(),
  })
  .strict();

export const transferOwnershipBodySchema = z
  .object({
    newOwnerId: uuidSchema,
    newOwnerEmail: z.string().trim().toLowerCase().email(),
  })
  .strict();

export const updateMyPreferencesBodySchema = z
  .object({
    timezone: ianaTimeZoneSchema.nullable().optional(),
    timeFormat: userTimeFormatSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one preference field (timezone or timeFormat) must be provided',
  });

export type CreateUserInput = z.infer<typeof createUserBodySchema>;
export type UpdateUserRoleInput = z.infer<typeof updateUserRoleBodySchema>;
export type TransferOwnershipInput = z.infer<typeof transferOwnershipBodySchema>;
export type UpdateMyPreferencesInput = z.infer<typeof updateMyPreferencesBodySchema>;
