import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  claimAcceptedPiecesHandler,
  createQcSubmissionHandler,
  getInvoiceEligibilityHandler,
  getQcSubmissionDetailHandler,
  getQcSummaryHandler,
  inspectQcPieceHandler,
  listQcSubmissionsHandler,
} from './qc.controller.js';
import {
  claimAcceptedPiecesBodySchema,
  createQcSubmissionBodySchema,
  inspectPieceBodySchema,
  invoiceEligibilityQuerySchema,
  listQcSubmissionsQuerySchema,
  pieceIdParamsSchema,
  submissionIdParamsSchema,
} from './qc.schemas.js';

const qcRouter = Router();

qcRouter.use(authenticate, resolveCompany);

const QC_READ_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.QC] as const;
const QC_SUBMIT_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.QC] as const;
const QC_INSPECT_ROLES = [USER_ROLES.QC] as const;
const QC_ELIGIBILITY_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.DISPATCH_BILLING,
] as const;
const QC_CLAIM_ROLES = [USER_ROLES.DISPATCH_BILLING] as const;

qcRouter.get('/summary', authorize(QC_READ_ROLES), getQcSummaryHandler);

qcRouter.get(
  '/submissions',
  authorize(QC_READ_ROLES),
  validateRequest({ query: listQcSubmissionsQuerySchema }),
  listQcSubmissionsHandler,
);

qcRouter.post(
  '/submissions',
  authorize(QC_SUBMIT_ROLES),
  validateRequest({ body: createQcSubmissionBodySchema }),
  createQcSubmissionHandler,
);

qcRouter.get(
  '/submissions/:id',
  authorize(QC_READ_ROLES),
  validateRequest({ params: submissionIdParamsSchema }),
  getQcSubmissionDetailHandler,
);

qcRouter.post(
  '/pieces/:pieceId/inspect',
  authorize(QC_INSPECT_ROLES),
  validateRequest({ params: pieceIdParamsSchema, body: inspectPieceBodySchema }),
  inspectQcPieceHandler,
);

qcRouter.get(
  '/invoice-eligibility',
  authorize(QC_ELIGIBILITY_ROLES),
  validateRequest({ query: invoiceEligibilityQuerySchema }),
  getInvoiceEligibilityHandler,
);

qcRouter.post(
  '/invoice-eligibility/claim',
  authorize(QC_CLAIM_ROLES),
  validateRequest({ body: claimAcceptedPiecesBodySchema }),
  claimAcceptedPiecesHandler,
);

export default qcRouter;
