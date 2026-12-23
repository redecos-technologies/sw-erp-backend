import { logger } from '../../config/logger.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { getDateKeyInTimeZone } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/index.js';
import {
  buildPieceListFromRow,
  buildSubmissionSummaryFromRow,
  findQcSubmissionDetailRowInTx,
  listQcSubmissionsInTx,
  type RawQcSubmissionRow,
} from './qc.repository.js';
import type {
  ClaimAcceptedPiecesInput,
  CreateQcSubmissionInput,
  InspectPieceInput,
  InvoiceEligibilityQuery,
  ListQcSubmissionsQuery,
} from './qc.schemas.js';
import type {
  QcInvoiceEligiblePartDto,
  QcSubmissionDetailDto,
  QcSubmissionListItemDto,
  QcSummaryDto,
} from './qc.types.js';

const QC_READ_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.QC,
];
const QC_SUBMIT_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.QC,
];
const QC_INSPECT_ROLES: readonly UserRoleId[] = [USER_ROLES.QC];
const QC_ELIGIBILITY_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.DISPATCH_BILLING,
];
const QC_CLAIM_ROLES: readonly UserRoleId[] = [USER_ROLES.DISPATCH_BILLING];
const CUSTOMER_VISIBLE_QC_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.DISPATCH_BILLING,
];

export function canViewCustomerOnQc(roleId: UserRoleId): boolean {
  return CUSTOMER_VISIBLE_QC_ROLES.includes(roleId);
}

function redactQcCustomerFields<
  T extends { customerId: string | null; customerCode: string | null; customerName: string | null },
>(dto: T): T {
  return {
    ...dto,
    customerId: null,
    customerCode: null,
    customerName: null,
  };
}

function assertRoles(roleId: UserRoleId, allowed: readonly UserRoleId[], message: string): void {
  if (!allowed.includes(roleId)) {
    throw new ForbiddenError(message);
  }
}

function toSubmissionDetailDto(row: RawQcSubmissionRow): QcSubmissionDetailDto {
  const summary = buildSubmissionSummaryFromRow(row);
  const { pieces, history } = buildPieceListFromRow(row);
  return {
    ...summary,
    pieces,
    history,
  };
}

function formatPieceCode(partNumber: string, seq: number): string {
  return `${partNumber}-${String(seq).padStart(3, '0')}`;
}

export async function createQcSubmission(
  input: CreateQcSubmissionInput,
): Promise<QcSubmissionDetailDto> {
  const actor = getRequiredTenantContext();
  assertRoles(
    actor.roleId,
    QC_SUBMIT_ROLES,
    'Only Owner, Admin, or QC can submit a Work Order Part for QC inspection.',
  );

  try {
    const submissionId = await withTenantTransaction(async (tx) => {
      const partRows = await tx.$queryRaw<
        Array<{
          id: string;
          work_order_id: string;
          part_number: string;
          required_quantity: unknown;
          archived_at: Date | null;
        }>
      >`
        SELECT id, work_order_id, part_number, required_quantity, archived_at
        FROM public.work_order_parts
        WHERE id = ${input.workOrderPartId}::uuid
          AND company_id = ${actor.companyId}::uuid
        FOR UPDATE
      `;

      const part = partRows[0];
      if (!part || part.archived_at !== null) {
        throw new NotFoundError('Work Order Part not found.');
      }
      if (part.work_order_id !== input.workOrderId) {
        throw new BadRequestError('Work Order Part does not belong to the specified Work Order.');
      }

      const workOrder = await tx.workOrder.findFirst({
        where: { id: input.workOrderId, companyId: actor.companyId },
        select: { id: true, status: true, workOrderNumber: true },
      });
      if (!workOrder) {
        throw new NotFoundError('Work Order not found.');
      }
      if (workOrder.status !== 'RELEASED') {
        throw new ConflictError(
          `Work Order ${workOrder.workOrderNumber} must be RELEASED before submitting parts for QC (current status: ${workOrder.status}).`,
        );
      }

      const requiredQty = Number(part.required_quantity);
      if (!Number.isInteger(requiredQty) || requiredQty <= 0) {
        throw new BadRequestError(
          'Individual-piece QC tracking requires an integer requiredQuantity on the Work Order Part.',
        );
      }

      const existingAgg = await tx.qcSubmission.aggregate({
        where: {
          companyId: actor.companyId,
          workOrderPartId: input.workOrderPartId,
        },
        _sum: { submittedQuantity: true },
      });
      const alreadySubmitted = existingAgg._sum.submittedQuantity ?? 0;
      if (alreadySubmitted + input.submittedQuantity > requiredQty) {
        throw new ConflictError(
          `Submitted quantity (${input.submittedQuantity}) plus already submitted (${alreadySubmitted}) exceeds Work Order Part required quantity (${requiredQty}).`,
        );
      }

      const maxSeqRows = await tx.$queryRaw<Array<{ max_seq: number }>>`
        SELECT COALESCE(MAX(piece_sequence), 0)::int AS max_seq
        FROM public.qc_pieces
        WHERE company_id = ${actor.companyId}::uuid
          AND work_order_part_id = ${input.workOrderPartId}::uuid
      `;
      const startSeq = (maxSeqRows[0]?.max_seq ?? 0) + 1;

      const companyTimeZone = await getCompanyTimeZoneInTx(tx, actor.companyId);
      const effectiveSubmissionDate =
        input.submissionDate ?? getDateKeyInTimeZone(companyTimeZone);
      const submissionDate = new Date(`${effectiveSubmissionDate}T00:00:00.000Z`);

      const submission = await tx.qcSubmission.create({
        data: {
          companyId: actor.companyId,
          workOrderId: input.workOrderId,
          workOrderPartId: input.workOrderPartId,
          submittedQuantity: input.submittedQuantity,
          submissionDate,
          notes: input.notes ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
        select: { id: true },
      });

      const piecesData = Array.from({ length: input.submittedQuantity }, (_, idx) => {
        const pieceSequence = startSeq + idx;
        return {
          companyId: actor.companyId,
          qcSubmissionId: submission.id,
          workOrderId: input.workOrderId,
          workOrderPartId: input.workOrderPartId,
          pieceSequence,
          pieceCode: formatPieceCode(part.part_number, pieceSequence),
          currentStatus: 'PENDING',
          inspectionCount: 0,
          isInvoiced: false,
        };
      });

      await tx.qcPiece.createMany({ data: piecesData });
      return submission.id;
    });

    const detail = await getQcSubmissionDetail(submissionId);
    logger.info(
      {
        companyId: actor.companyId,
        qcSubmissionId: submissionId,
        submittedQuantity: input.submittedQuantity,
        actorUserId: actor.userId,
      },
      'Individual-piece QC submission created',
    );
    return detail;
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError('QC piece sequence conflict occurred; please retry.');
    }
    throw error;
  }
}

export async function listQcSubmissions(query: ListQcSubmissionsQuery): Promise<{
  items: QcSubmissionListItemDto[];
  pagination: { page: number; limit: number; totalItems: number; totalPages: number };
}> {
  const actor = getRequiredTenantContext();
  assertRoles(
    actor.roleId,
    QC_READ_ROLES,
    'Only Owner, Admin, and QC can view QC submissions.',
  );

  const rows = await withTenantTransaction((tx) =>
    listQcSubmissionsInTx(tx, actor.companyId, query.workOrderId),
  );

  const includeCustomerData = canViewCustomerOnQc(actor.roleId);
  const search = query.search?.trim().toLowerCase() ?? '';
  const allItems = rows.map(buildSubmissionSummaryFromRow).filter((item) => {
    if (query.status !== 'ALL' && item.qcStatus !== query.status) {
      return false;
    }
    if (search) {
      const hay = [
        item.workOrderNumber,
        item.partNumber,
        item.partDescription,
        ...(includeCustomerData && item.customerName ? [item.customerName] : []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const totalItems = allItems.length;
  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit);
  const start = (query.page - 1) * query.limit;
  const paged = allItems.slice(start, start + query.limit);

  return {
    items: includeCustomerData ? paged : paged.map(redactQcCustomerFields),
    pagination: {
      page: query.page,
      limit: query.limit,
      totalItems,
      totalPages,
    },
  };
}

export async function getQcSummary(): Promise<QcSummaryDto> {
  const actor = getRequiredTenantContext();
  assertRoles(
    actor.roleId,
    QC_READ_ROLES,
    'Only Owner, Admin, and QC can view QC summary metrics.',
  );

  const rows = await withTenantTransaction((tx) => listQcSubmissionsInTx(tx, actor.companyId));
  const items = rows.map(buildSubmissionSummaryFromRow);

  return {
    pendingQcCount: items.filter((s) => s.qcStatus === 'PENDING_QC').length,
    fullyAcceptedCount: items.filter((s) => s.qcStatus === 'ACCEPTED').length,
    partiallyAcceptedCount: items.filter((s) => s.qcStatus === 'PARTIALLY_ACCEPTED').length,
    reworkPendingCount: items.filter((s) => s.qcStatus === 'REWORK_PENDING').length,
    rejectedCount: items.filter((s) => s.qcStatus === 'REJECTED').length,
    totalSubmittedPieces: items.reduce((sum, s) => sum + s.submittedQuantity, 0),
    totalPendingPieces: items.reduce((sum, s) => sum + s.pendingQuantity, 0),
    totalAcceptedPieces: items.reduce((sum, s) => sum + s.acceptedQuantity, 0),
    totalReworkPieces: items.reduce((sum, s) => sum + s.reworkQuantity, 0),
    totalRejectedPieces: items.reduce((sum, s) => sum + s.rejectedQuantity, 0),
  };
}

export async function getQcSubmissionDetail(submissionId: string): Promise<QcSubmissionDetailDto> {
  const actor = getRequiredTenantContext();
  assertRoles(
    actor.roleId,
    QC_READ_ROLES,
    'Only Owner, Admin, and QC can view QC submission details.',
  );

  const includeCustomerData = canViewCustomerOnQc(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const row = await findQcSubmissionDetailRowInTx(tx, actor.companyId, submissionId);
    if (!row) {
      throw new NotFoundError('QC submission not found.');
    }
    const detail = toSubmissionDetailDto(row);
    return includeCustomerData ? detail : redactQcCustomerFields(detail);
  });
}

export async function inspectQcPiece(
  pieceId: string,
  input: InspectPieceInput,
): Promise<QcSubmissionDetailDto> {
  const actor = getRequiredTenantContext();
  assertRoles(
    actor.roleId,
    QC_INSPECT_ROLES,
    'Only the Quality Control role can record individual piece inspection outcomes.',
  );

  const submissionId = await withTenantTransaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<
      Array<{
        id: string;
        qc_submission_id: string;
        work_order_id: string;
        work_order_part_id: string;
        piece_code: string;
        current_status: string;
        inspection_count: number;
      }>
    >`
      SELECT id, qc_submission_id, work_order_id, work_order_part_id, piece_code, current_status, inspection_count
      FROM public.qc_pieces
      WHERE id = ${pieceId}::uuid
        AND company_id = ${actor.companyId}::uuid
      FOR UPDATE
    `;

    const piece = lockedRows[0];
    if (!piece) {
      throw new NotFoundError('QC piece not found.');
    }

    if (piece.current_status !== 'PENDING' && piece.current_status !== 'REWORK') {
      throw new ConflictError(
        `Piece ${piece.piece_code} is already ${piece.current_status} and cannot be inspected again.`,
      );
    }

    const userRow = await tx.user.findFirst({
      where: { id: actor.userId, companyId: actor.companyId },
      select: { fullName: true },
    });
    const inspectedByName = userRow?.fullName ?? 'QC Inspector';
    const nextCycle = piece.inspection_count + 1;
    const now = new Date();

    await tx.qcPieceInspection.create({
      data: {
        companyId: actor.companyId,
        qcSubmissionId: piece.qc_submission_id,
        qcPieceId: piece.id,
        workOrderId: piece.work_order_id,
        workOrderPartId: piece.work_order_part_id,
        cycleNumber: nextCycle,
        previousStatus: piece.current_status,
        outcome: input.outcome,
        remarks: input.remarks ?? null,
        inspectedById: actor.userId,
        inspectedByName,
        inspectedAt: now,
      },
    });

    await tx.qcPiece.updateMany({
      where: {
        id: piece.id,
        companyId: actor.companyId,
      },
      data: {
        currentStatus: input.outcome,
        inspectionCount: nextCycle,
        lastInspectedById: actor.userId,
        lastInspectedAt: now,
        lastRemarks: input.remarks ?? null,
      },
    });

    await tx.qcSubmission.updateMany({
      where: {
        id: piece.qc_submission_id,
        companyId: actor.companyId,
      },
      data: {
        updatedById: actor.userId,
      },
    });

    return piece.qc_submission_id;
  });

  logger.info(
    {
      companyId: actor.companyId,
      qcPieceId: pieceId,
      outcome: input.outcome,
      actorUserId: actor.userId,
    },
    'Individual QC piece inspection recorded',
  );

  return getQcSubmissionDetail(submissionId);
}

export async function getInvoiceEligibility(
  query: InvoiceEligibilityQuery,
): Promise<QcInvoiceEligiblePartDto[]> {
  const actor = getRequiredTenantContext();
  assertRoles(
    actor.roleId,
    QC_ELIGIBILITY_ROLES,
    'Only Owner, Admin, or Dispatch / Billing can inspect invoice eligibility.',
  );

  const rows = await withTenantTransaction((tx) =>
    listQcSubmissionsInTx(tx, actor.companyId, query.workOrderId),
  );

  return rows.map((row) => {
    const summary = buildSubmissionSummaryFromRow(row);
    const eligiblePieces = row.pieces
      .filter((p) => p.currentStatus === 'ACCEPTED' && !p.isInvoiced)
      .map((p) => ({
        pieceId: p.id,
        pieceCode: p.pieceCode,
        pieceSequence: p.pieceSequence,
      }));

    return {
      qcSubmissionId: summary.id,
      workOrderId: summary.workOrderId,
      workOrderNumber: summary.workOrderNumber,
      customerId: summary.customerId,
      customerCode: summary.customerCode,
      customerName: summary.customerName,
      workOrderPartId: summary.workOrderPartId,
      partNumber: summary.partNumber,
      partDescription: summary.partDescription,
      unitOfMeasure: summary.unitOfMeasure,
      qcStatus: summary.qcStatus,
      totalOrderQuantity: summary.totalOrderQuantity,
      submittedQuantity: summary.submittedQuantity,
      acceptedQuantity: summary.acceptedQuantity,
      rejectedQuantity: summary.rejectedQuantity,
      reworkQuantity: summary.reworkQuantity,
      pendingQuantity: summary.pendingQuantity,
      alreadyInvoicedQuantity: summary.invoicedQuantity,
      remainingEligibleQuantity: eligiblePieces.length,
      eligiblePieces,
    };
  });
}

export async function claimAcceptedPiecesForInvoice(input: ClaimAcceptedPiecesInput): Promise<{
  invoiceReference: string;
  claimedCount: number;
  claimedPieceIds: string[];
}> {
  const actor = getRequiredTenantContext();
  assertRoles(
    actor.roleId,
    QC_CLAIM_ROLES,
    'Only Dispatch / Billing can claim accepted QC pieces for invoicing.',
  );

  return withTenantTransaction(async (tx) => {
    const now = new Date();
    const claimedIds: string[] = [];

    for (const item of input.items) {
      const partPieces = await tx.$queryRaw<
        Array<{
          id: string;
          piece_code: string;
          piece_sequence: number;
          current_status: string;
          is_invoiced: boolean;
        }>
      >`
        SELECT id, piece_code, piece_sequence, current_status, is_invoiced
        FROM public.qc_pieces
        WHERE company_id = ${actor.companyId}::uuid
          AND work_order_id = ${input.workOrderId}::uuid
          AND work_order_part_id = ${item.workOrderPartId}::uuid
        ORDER BY piece_sequence ASC
        FOR UPDATE
      `;

      if (partPieces.length === 0) {
        throw new NotFoundError(
          `No QC pieces found for Work Order Part ${item.workOrderPartId}.`,
        );
      }

      let selected: typeof partPieces = [];
      if (item.pieceIds && item.pieceIds.length > 0) {
        const pieceMap = new Map(partPieces.map((p) => [p.id, p]));
        for (const pid of item.pieceIds) {
          const piece = pieceMap.get(pid);
          if (!piece) {
            throw new NotFoundError(`Piece ${pid} does not belong to this Work Order Part.`);
          }
          if (piece.current_status !== 'ACCEPTED') {
            throw new ConflictError(
              `Piece ${piece.piece_code} cannot be invoiced because its QC status is ${piece.current_status}.`,
            );
          }
          if (piece.is_invoiced) {
            throw new ConflictError(
              `Piece ${piece.piece_code} has already been invoiced and cannot be billed twice.`,
            );
          }
          selected.push(piece);
        }
      } else if (item.quantity !== undefined) {
        const eligible = partPieces.filter(
          (p) => p.current_status === 'ACCEPTED' && !p.is_invoiced,
        );
        if (eligible.length < item.quantity) {
          throw new ConflictError(
            `Requested invoice quantity (${item.quantity}) exceeds available individually accepted un-invoiced pieces (${eligible.length}).`,
          );
        }
        selected = eligible.slice(0, item.quantity);
      }

      const ids = selected.map((s) => s.id);
      await tx.qcPiece.updateMany({
        where: {
          companyId: actor.companyId,
          id: { in: ids },
          currentStatus: 'ACCEPTED',
          isInvoiced: false,
        },
        data: {
          isInvoiced: true,
          invoicedAt: now,
          invoiceReference: input.invoiceReference,
        },
      });
      claimedIds.push(...ids);
    }

    return {
      invoiceReference: input.invoiceReference,
      claimedCount: claimedIds.length,
      claimedPieceIds: claimedIds,
    };
  });
}
