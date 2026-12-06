import { z } from 'zod';
import { GSTIN_REGEX } from '../customers/customers.schemas.js';

export function normalizeGstin(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export function isValidGstin(gstin: string): boolean {
  return GSTIN_REGEX.test(normalizeGstin(gstin));
}

export const gstLookupParamsSchema = z
  .object({
    gstin: z
      .string()
      .transform(normalizeGstin)
      .refine((val) => GSTIN_REGEX.test(val), {
        message: 'Invalid Indian GSTIN format (expected 15-character GSTIN, e.g. 29AABCA1234F1Z5)',
      }),
  })
  .strict();

export type GstLookupParams = z.infer<typeof gstLookupParamsSchema>;
