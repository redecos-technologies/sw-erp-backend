import { z } from 'zod';
import { DEVICE_STATUS } from '../../shared/constants/devices.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { loginBodySchema } from '../auth/auth.schemas.js';

export const deviceIdParamsSchema = z.object({
  id: uuidSchema,
});

export const listDevicesQuerySchema = z.object({
  status: z
    .enum([
      DEVICE_STATUS.PENDING,
      DEVICE_STATUS.APPROVED,
      DEVICE_STATUS.REJECTED,
      DEVICE_STATUS.REVOKED,
    ])
    .optional(),
  userId: uuidSchema.optional(),
});

export const enrollmentSessionBodySchema = z.union([
  loginBodySchema,
  z
    .object({
      email: z.string().trim().toLowerCase().email(),
      password: z.string().min(1).max(128),
      deviceName: z.string().trim().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      companySlug: z.string().trim().toLowerCase().min(1).max(64),
      username: z.string().trim().min(1).max(64),
      password: z.string().min(1).max(128),
      deviceName: z.string().trim().min(1).max(100).optional(),
    })
    .strict(),
]);

export const registrationOptionsBodySchema = z
  .object({
    deviceName: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .optional();

const clientExtensionResultsSchema = z.record(z.string(), z.unknown()).default({});

const authenticatorAttachmentSchema = z.enum(['platform', 'cross-platform']).optional();

export const webAuthnRegistrationResponseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  response: z.object({
    clientDataJSON: z.string().min(1),
    attestationObject: z.string().min(1),
    authenticatorData: z.string().optional(),
    transports: z.array(z.string()).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
    publicKey: z.string().optional(),
  }),
  authenticatorAttachment: authenticatorAttachmentSchema,
  clientExtensionResults: clientExtensionResultsSchema,
  type: z.literal('public-key'),
});

export const registrationVerifyBodySchema = z
  .object({
    deviceName: z.string().trim().min(1).max(100).optional(),
    response: webAuthnRegistrationResponseSchema,
  })
  .strict();

export const webAuthnAuthenticationResponseSchema = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  response: z.object({
    clientDataJSON: z.string().min(1),
    authenticatorData: z.string().min(1),
    signature: z.string().min(1),
    userHandle: z.string().optional(),
  }),
  authenticatorAttachment: authenticatorAttachmentSchema,
  clientExtensionResults: clientExtensionResultsSchema,
  type: z.literal('public-key'),
});

export const authenticationVerifyBodySchema = z
  .object({
    response: webAuthnAuthenticationResponseSchema,
  })
  .strict();

export type ListDevicesQuery = z.infer<typeof listDevicesQuerySchema>;
export type EnrollmentSessionInput = z.infer<typeof enrollmentSessionBodySchema>;
export type RegistrationOptionsInput = z.infer<typeof registrationOptionsBodySchema>;
export type RegistrationVerifyInput = z.infer<typeof registrationVerifyBodySchema>;
export type AuthenticationVerifyInput = z.infer<typeof authenticationVerifyBodySchema>;
