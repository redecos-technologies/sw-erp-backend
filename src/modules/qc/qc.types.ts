import type { WorkOrderUnitOfMeasure } from '../work-orders/work-orders.types.js';

export const QC_PIECE_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'REWORK'] as const;
export type QcPieceStatus = (typeof QC_PIECE_STATUSES)[number];

export const QC_INSPECTION_OUTCOMES = ['ACCEPTED', 'REJECTED', 'REWORK'] as const;
export type QcInspectionOutcome = (typeof QC_INSPECTION_OUTCOMES)[number];

export const QC_SUBMISSION_STATUSES = [
  'PENDING_QC',
  'PARTIALLY_ACCEPTED',
  'ACCEPTED',
  'REWORK_PENDING',
  'REJECTED',
] as const;
export type QcStatus = (typeof QC_SUBMISSION_STATUSES)[number];

export interface QcPieceInspectionDto {
  id: string;
  qcSubmissionId: string;
  qcPieceId: string;
  pieceCode: string;
  workOrderId: string;
  workOrderPartId: string;
  cycleNumber: number;
  previousStatus: 'PENDING' | 'REWORK';
  outcome: QcInspectionOutcome;
  remarks: string | null;
  inspectedById: string | null;
  inspectedByName: string;
  inspectedAt: Date;
}

export interface QcPieceDto {
  id: string;
  companyId: string;
  qcSubmissionId: string;
  workOrderId: string;
  workOrderPartId: string;
  pieceSequence: number;
  pieceCode: string;
  currentStatus: QcPieceStatus;
  inspectionCount: number;
  isInvoiced: boolean;
  invoicedAt: Date | null;
  invoiceReference: string | null;
  lastInspectedById: string | null;
  lastInspectedByName: string | null;
  lastInspectedAt: Date | null;
  lastRemarks: string | null;
  previousInspection: QcPieceInspectionDto | null;
  history: QcPieceInspectionDto[];
}

export interface QcSubmissionListItemDto {
  id: string;
  companyId: string;
  workOrderId: string;
  workOrderNumber: string;
  customerId: string | null;
  customerCode: string | null;
  customerName: string | null;
  workOrderPartId: string;
  partNumber: string;
  partDescription: string;
  unitOfMeasure: WorkOrderUnitOfMeasure;
  totalOrderQuantity: number;
  submittedQuantity: number;
  inspectedQuantity: number;
  pendingQuantity: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
  reworkQuantity: number;
  eligibleForInvoiceQuantity: number;
  invoicedQuantity: number;
  qcStatus: QcStatus;
  submissionDate: string;
  notes: string | null;
  updatedAt: Date;
}

export interface QcSubmissionDetailDto extends QcSubmissionListItemDto {
  pieces: QcPieceDto[];
  history: QcPieceInspectionDto[];
}

export interface QcSummaryDto {
  pendingQcCount: number;
  fullyAcceptedCount: number;
  partiallyAcceptedCount: number;
  reworkPendingCount: number;
  rejectedCount: number;
  totalSubmittedPieces: number;
  totalPendingPieces: number;
  totalAcceptedPieces: number;
  totalReworkPieces: number;
  totalRejectedPieces: number;
}

export interface QcInvoiceEligiblePartDto {
  qcSubmissionId: string;
  workOrderId: string;
  workOrderNumber: string;
  customerId: string | null;
  customerCode: string | null;
  customerName: string | null;
  workOrderPartId: string;
  partNumber: string;
  partDescription: string;
  unitOfMeasure: WorkOrderUnitOfMeasure;
  qcStatus: QcStatus;
  totalOrderQuantity: number;
  submittedQuantity: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
  reworkQuantity: number;
  pendingQuantity: number;
  alreadyInvoicedQuantity: number;
  remainingEligibleQuantity: number;
  eligiblePieces: Array<{
    pieceId: string;
    pieceCode: string;
    pieceSequence: number;
  }>;
}
