import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';
import { QC_INSPECTION_OUTCOMES, QC_SUBMISSION_STATUSES } from './qc.types.js';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDateOnly(value: string): boolean {
  if (!DATE_ONLY_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === (m ?? 1) - 1 &&
    dt.getUTCDate() === d
  );
}

export const submissionIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const pieceIdParamsSchema = z
  .object({
    pieceId: uuidSchema,
  })
  .strict();

export const createQcSubmissionBodySchema = z
  .object({
    workOrderId: uuidSchema,
    workOrderPartId: uuidSchema,
    submittedQuantity: z.number().int().min(1).max(10000),
    submissionDate: z
      .string()
      .trim()
      .refine(isValidIsoDateOnly, { message: 'submissionDate must be a valid YYYY-MM-DD date' })
      .optional(),
    notes: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .strict();

export const listQcSubmissionsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGINATION.MAX_LIMIT)
      .default(PAGINATION.DEFAULT_LIMIT),
    search: z.string().trim().min(1).max(120).optional(),
    status: z.enum(['ALL', ...QC_SUBMISSION_STATUSES]).default('ALL'),
    workOrderId: uuidSchema.optional(),
  })
  .strict();

export const inspectPieceBodySchema = z
  .object({
    outcome: z.enum(QC_INSPECTION_OUTCOMES),
    remarks: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .strict();

export const invoiceEligibilityQuerySchema = z
  .object({
    workOrderId: uuidSchema.optional(),
  })
  .strict();

export const claimAcceptedPiecesBodySchema = z
  .object({
    workOrderId: uuidSchema,
    invoiceReference: z.string().trim().min(1).max(100),
    items: z
      .array(
        z
          .object({
            workOrderPartId: uuidSchema,
            pieceIds: z.array(uuidSchema).min(1).max(1000).optional(),
            quantity: z.number().int().min(1).max(1000).optional(),
          })
          .strict()
          .refine((item) => item.pieceIds !== undefined || item.quantity !== undefined, {
            message: 'Either pieceIds or quantity must be provided per part line',
          }),
      )
      .min(1),
  })
  .strict();

export type CreateQcSubmissionInput = z.infer<typeof createQcSubmissionBodySchema>;
export type ListQcSubmissionsQuery = z.infer<typeof listQcSubmissionsQuerySchema>;
export type InspectPieceInput = z.infer<typeof inspectPieceBodySchema>;
export type InvoiceEligibilityQuery = z.infer<typeof invoiceEligibilityQuerySchema>;
export type ClaimAcceptedPiecesInput = z.infer<typeof claimAcceptedPiecesBodySchema>;
