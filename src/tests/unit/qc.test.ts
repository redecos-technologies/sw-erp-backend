import { describe, expect, it } from 'vitest';
import { deriveQcStatusFromPieceCounts } from '../../modules/qc/qc.repository.js';
import {
  claimAcceptedPiecesBodySchema,
  createQcSubmissionBodySchema,
  inspectPieceBodySchema,
} from '../../modules/qc/qc.schemas.js';

describe('Stage 3C Individual-Piece QC — Validation & Status Derivation Unit Tests', () => {
  it('derives submission statuses accurately from individual piece counts', () => {
    expect(
      deriveQcStatusFromPieceCounts({
        submitted: 5,
        accepted: 0,
        rejected: 0,
        rework: 0,
        pending: 5,
        inspected: 0,
      }),
    ).toBe('PENDING_QC');

    expect(
      deriveQcStatusFromPieceCounts({
        submitted: 5,
        accepted: 5,
        rejected: 0,
        rework: 0,
        pending: 0,
        inspected: 5,
      }),
    ).toBe('ACCEPTED');

    expect(
      deriveQcStatusFromPieceCounts({
        submitted: 5,
        accepted: 0,
        rejected: 5,
        rework: 0,
        pending: 0,
        inspected: 5,
      }),
    ).toBe('REJECTED');

    expect(
      deriveQcStatusFromPieceCounts({
        submitted: 5,
        accepted: 0,
        rejected: 2,
        rework: 3,
        pending: 0,
        inspected: 5,
      }),
    ).toBe('REWORK_PENDING');

    expect(
      deriveQcStatusFromPieceCounts({
        submitted: 5,
        accepted: 2,
        rejected: 1,
        rework: 1,
        pending: 1,
        inspected: 4,
      }),
    ).toBe('PARTIALLY_ACCEPTED');

    // Partial rejection with 0 accepted and pending units stays PENDING_QC
    expect(
      deriveQcStatusFromPieceCounts({
        submitted: 5,
        accepted: 0,
        rejected: 1,
        rework: 0,
        pending: 4,
        inspected: 1,
      }),
    ).toBe('PENDING_QC');
  });

  it('validates submission, individual piece inspect, and invoice claim schemas strictly', () => {
    expect(
      inspectPieceBodySchema.safeParse({ outcome: 'ACCEPTED', remarks: 'Passed CMM check' })
        .success,
    ).toBe(true);
    expect(inspectPieceBodySchema.safeParse({ outcome: 'PENDING' }).success).toBe(false);
    expect(
      inspectPieceBodySchema.safeParse({ outcome: 'REWORK', extraField: 'blocked' }).success,
    ).toBe(false);

    expect(
      createQcSubmissionBodySchema.safeParse({
        workOrderId: '11111111-1111-4111-8111-111111111111',
        workOrderPartId: '22222222-2222-4222-8222-222222222222',
        submittedQuantity: 5,
      }).success,
    ).toBe(true);
    expect(
      createQcSubmissionBodySchema.safeParse({
        workOrderId: '11111111-1111-4111-8111-111111111111',
        workOrderPartId: '22222222-2222-4222-8222-222222222222',
        submittedQuantity: 0,
      }).success,
    ).toBe(false);

    expect(
      claimAcceptedPiecesBodySchema.safeParse({
        workOrderId: '11111111-1111-4111-8111-111111111111',
        invoiceReference: 'INV-2026-0099',
        items: [{ workOrderPartId: '22222222-2222-4222-8222-222222222222', quantity: 2 }],
      }).success,
    ).toBe(true);
  });
});
