import type { Prisma } from '../../generated/prisma/client.js';
import type { WorkOrderUnitOfMeasure } from '../work-orders/work-orders.types.js';
import type {
  QcInspectionOutcome,
  QcPieceDto,
  QcPieceInspectionDto,
  QcPieceStatus,
  QcStatus,
  QcSubmissionListItemDto,
} from './qc.types.js';

export function deriveQcStatusFromPieceCounts(counts: {
  submitted: number;
  accepted: number;
  rejected: number;
  rework: number;
  pending: number;
  inspected: number;
}): QcStatus {
  if (counts.inspected === 0) {
    return 'PENDING_QC';
  }
  if (
    counts.pending === 0 &&
    counts.rework === 0 &&
    counts.rejected === 0 &&
    counts.accepted === counts.submitted
  ) {
    return 'ACCEPTED';
  }
  if (
    counts.pending === 0 &&
    counts.rework === 0 &&
    counts.accepted === 0 &&
    counts.rejected > 0
  ) {
    return 'REJECTED';
  }
  if (counts.accepted === 0 && counts.rework > 0) {
    return 'REWORK_PENDING';
  }
  if (counts.accepted === 0 && counts.rework === 0 && counts.pending > 0) {
    return 'PENDING_QC';
  }
  return 'PARTIALLY_ACCEPTED';
}

export const qcSubmissionWithRelationsSelect = {
  id: true,
  companyId: true,
  workOrderId: true,
  workOrderPartId: true,
  submittedQuantity: true,
  submissionDate: true,
  notes: true,
  updatedAt: true,
  workOrder: {
    select: {
      workOrderNumber: true,
      customerId: true,
      customer: {
        select: {
          customerCode: true,
          customerName: true,
        },
      },
    },
  },
  workOrderPart: {
    select: {
      partNumber: true,
      partName: true,
      material: true,
      requiredQuantity: true,
      unitOfMeasure: true,
    },
  },
  pieces: {
    orderBy: [{ pieceSequence: 'asc' }],
    select: {
      id: true,
      companyId: true,
      qcSubmissionId: true,
      workOrderId: true,
      workOrderPartId: true,
      pieceSequence: true,
      pieceCode: true,
      currentStatus: true,
      inspectionCount: true,
      isInvoiced: true,
      invoicedAt: true,
      invoiceReference: true,
      lastInspectedById: true,
      lastInspectedAt: true,
      lastRemarks: true,
      lastInspectedBy: {
        select: {
          fullName: true,
        },
      },
    },
  },
  inspections: {
    orderBy: [{ inspectedAt: 'desc' }, { cycleNumber: 'desc' }],
    select: {
      id: true,
      qcSubmissionId: true,
      qcPieceId: true,
      workOrderId: true,
      workOrderPartId: true,
      cycleNumber: true,
      previousStatus: true,
      outcome: true,
      remarks: true,
      inspectedById: true,
      inspectedByName: true,
      inspectedAt: true,
      piece: {
        select: {
          pieceCode: true,
        },
      },
    },
  },
} satisfies Prisma.QcSubmissionSelect;

export type RawQcSubmissionRow = Prisma.QcSubmissionGetPayload<{
  select: typeof qcSubmissionWithRelationsSelect;
}>;

export function serializeInspectionRow(
  row: RawQcSubmissionRow['inspections'][number],
): QcPieceInspectionDto {
  return {
    id: row.id,
    qcSubmissionId: row.qcSubmissionId,
    qcPieceId: row.qcPieceId,
    pieceCode: row.piece.pieceCode,
    workOrderId: row.workOrderId,
    workOrderPartId: row.workOrderPartId,
    cycleNumber: row.cycleNumber,
    previousStatus: row.previousStatus as 'PENDING' | 'REWORK',
    outcome: row.outcome as QcInspectionOutcome,
    remarks: row.remarks,
    inspectedById: row.inspectedById,
    inspectedByName: row.inspectedByName,
    inspectedAt: row.inspectedAt,
  };
}

export function buildSubmissionSummaryFromRow(row: RawQcSubmissionRow): QcSubmissionListItemDto {
  let pending = 0;
  let accepted = 0;
  let rejected = 0;
  let rework = 0;
  let invoiced = 0;

  for (const piece of row.pieces) {
    if (piece.currentStatus === 'PENDING') pending += 1;
    else if (piece.currentStatus === 'ACCEPTED') {
      accepted += 1;
      if (piece.isInvoiced) invoiced += 1;
    } else if (piece.currentStatus === 'REJECTED') rejected += 1;
    else if (piece.currentStatus === 'REWORK') rework += 1;
  }

  const submitted = row.pieces.length;
  const inspected = row.pieces.filter((p) => p.inspectionCount > 0).length;
  const qcStatus = deriveQcStatusFromPieceCounts({
    submitted,
    accepted,
    rejected,
    rework,
    pending,
    inspected,
  });

  const partDescription =
    row.workOrderPart.partName && row.workOrderPart.partName.trim().length > 0
      ? row.workOrderPart.partName
      : row.workOrderPart.material;

  return {
    id: row.id,
    companyId: row.companyId,
    workOrderId: row.workOrderId,
    workOrderNumber: row.workOrder.workOrderNumber,
    customerId: row.workOrder.customerId,
    customerCode: row.workOrder.customer.customerCode,
    customerName: row.workOrder.customer.customerName,
    workOrderPartId: row.workOrderPartId,
    partNumber: row.workOrderPart.partNumber,
    partDescription,
    unitOfMeasure: row.workOrderPart.unitOfMeasure as WorkOrderUnitOfMeasure,
    totalOrderQuantity: Number(row.workOrderPart.requiredQuantity),
    submittedQuantity: submitted,
    inspectedQuantity: inspected,
    pendingQuantity: pending,
    acceptedQuantity: accepted,
    rejectedQuantity: rejected,
    reworkQuantity: rework,
    eligibleForInvoiceQuantity: accepted - invoiced,
    invoicedQuantity: invoiced,
    qcStatus,
    submissionDate: row.submissionDate.toISOString().slice(0, 10),
    notes: row.notes,
    updatedAt: row.updatedAt,
  };
}

export function buildPieceListFromRow(row: RawQcSubmissionRow): {
  pieces: QcPieceDto[];
  history: QcPieceInspectionDto[];
} {
  const history = row.inspections.map(serializeInspectionRow);
  const byPiece = new Map<string, QcPieceInspectionDto[]>();
  for (const entry of history) {
    const list = byPiece.get(entry.qcPieceId) ?? [];
    list.push(entry);
    byPiece.set(entry.qcPieceId, list);
  }

  const pieces: QcPieceDto[] = row.pieces.map((p) => {
    const pieceHistory = byPiece.get(p.id) ?? [];
    return {
      id: p.id,
      companyId: p.companyId,
      qcSubmissionId: p.qcSubmissionId,
      workOrderId: p.workOrderId,
      workOrderPartId: p.workOrderPartId,
      pieceSequence: p.pieceSequence,
      pieceCode: p.pieceCode,
      currentStatus: p.currentStatus as QcPieceStatus,
      inspectionCount: p.inspectionCount,
      isInvoiced: p.isInvoiced,
      invoicedAt: p.invoicedAt,
      invoiceReference: p.invoiceReference,
      lastInspectedById: p.lastInspectedById,
      lastInspectedByName: p.lastInspectedBy?.fullName ?? pieceHistory[0]?.inspectedByName ?? null,
      lastInspectedAt: p.lastInspectedAt,
      lastRemarks: p.lastRemarks,
      previousInspection: pieceHistory[0] ?? null,
      history: pieceHistory,
    };
  });

  return { pieces, history };
}

export async function listQcSubmissionsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  workOrderId?: string,
): Promise<RawQcSubmissionRow[]> {
  return tx.qcSubmission.findMany({
    where: {
      companyId,
      ...(workOrderId ? { workOrderId } : {}),
    },
    orderBy: [{ submissionDate: 'desc' }, { createdAt: 'desc' }],
    select: qcSubmissionWithRelationsSelect,
  });
}

export async function findQcSubmissionDetailRowInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  submissionId: string,
): Promise<RawQcSubmissionRow | null> {
  return tx.qcSubmission.findFirst({
    where: { id: submissionId, companyId },
    select: qcSubmissionWithRelationsSelect,
  });
}
