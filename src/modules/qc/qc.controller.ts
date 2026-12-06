import type { Request, Response } from 'express';
import type {
  ClaimAcceptedPiecesInput,
  CreateQcSubmissionInput,
  InspectPieceInput,
  InvoiceEligibilityQuery,
  ListQcSubmissionsQuery,
} from './qc.schemas.js';
import {
  claimAcceptedPiecesForInvoice,
  createQcSubmission,
  getInvoiceEligibility,
  getQcSubmissionDetail,
  getQcSummary,
  inspectQcPiece,
  listQcSubmissions,
} from './qc.service.js';

export async function createQcSubmissionHandler(req: Request, res: Response): Promise<void> {
  const detail = await createQcSubmission(req.body as CreateQcSubmissionInput);
  res.status(201).json({
    success: true,
    message: 'Work Order Part submitted for individual-piece QC inspection',
    data: detail,
  });
}

export async function listQcSubmissionsHandler(req: Request, res: Response): Promise<void> {
  const result = await listQcSubmissions(req.query as unknown as ListQcSubmissionsQuery);
  res.status(200).json({
    success: true,
    message: 'QC submissions retrieved',
    data: result,
  });
}

export async function getQcSummaryHandler(_req: Request, res: Response): Promise<void> {
  const summary = await getQcSummary();
  res.status(200).json({
    success: true,
    message: 'QC summary retrieved',
    data: summary,
  });
}

export async function getQcSubmissionDetailHandler(req: Request, res: Response): Promise<void> {
  const detail = await getQcSubmissionDetail(req.params['id'] as string);
  res.status(200).json({
    success: true,
    message: 'QC submission details retrieved',
    data: detail,
  });
}

export async function inspectQcPieceHandler(req: Request, res: Response): Promise<void> {
  const updated = await inspectQcPiece(
    req.params['pieceId'] as string,
    req.body as InspectPieceInput,
  );
  res.status(200).json({
    success: true,
    message: 'Individual piece QC inspection recorded',
    data: updated,
  });
}

export async function getInvoiceEligibilityHandler(req: Request, res: Response): Promise<void> {
  const eligibility = await getInvoiceEligibility(req.query as unknown as InvoiceEligibilityQuery);
  res.status(200).json({
    success: true,
    message: 'Invoice-eligible QC pieces retrieved',
    data: eligibility,
  });
}

export async function claimAcceptedPiecesHandler(req: Request, res: Response): Promise<void> {
  const result = await claimAcceptedPiecesForInvoice(req.body as ClaimAcceptedPiecesInput);
  res.status(200).json({
    success: true,
    message: 'Accepted QC pieces marked as invoiced',
    data: result,
  });
}
