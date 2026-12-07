import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize, authorizePermissions } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  abandonDraftPlanRevisionHandler,
  addOperationHandler,
  addToolRequirementHandler,
  cancelProductionPlanHandler,
  createPlanRevisionHandler,
  createProductionBatchHandler,
  createProductionPlanHandler,
  findEligibleMachinesHandler,
  getPlanRevisionByIdHandler,
  getPlanningSummaryHandler,
  getProductionPlanByIdHandler,
  listPlanBatchesHandler,
  listPlanRevisionsHandler,
  listPlanningQueueHandler,
  listProductionPlansHandler,
  releasePlanRevisionHandler,
  removeOperationHandler,
  removeToolRequirementHandler,
  reorderOperationsHandler,
  updateOperationHandler,
  updatePlanRevisionHandler,
  updateToolRequirementHandler,
  validatePlanRevisionHandler,
} from './production-plans.controller.js';
import {
  cancelProductionPlanBodySchema,
  createOperationBodySchema,
  createPlanRevisionBodySchema,
  createProductionBatchBodySchema,
  createProductionPlanBodySchema,
  createToolRequirementBodySchema,
  eligibleMachinesBodySchema,
  listPlanningQueueQuerySchema,
  listProductionPlansQuerySchema,
  operationParamsSchema,
  planIdParamsSchema,
  releasePlanRevisionBodySchema,
  reorderOperationsBodySchema,
  revisionParamsSchema,
  toolRequirementParamsSchema,
  updateOperationBodySchema,
  updatePlanRevisionBodySchema,
  updateToolRequirementBodySchema,
} from './production-plans.schemas.js';

const productionPlansRouter = Router();

productionPlansRouter.use(authenticate, resolveCompany);

const PLAN_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
  USER_ROLES.QC,
] as const;

const PLANNER_MACHINE_SEARCH_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
] as const;

const PLAN_WRITE_ROLES = [USER_ROLES.PROGRAMMER_PLANNER] as const;

const BATCH_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
  USER_ROLES.QC,
  USER_ROLES.DISPATCH_BILLING,
] as const;

const BATCH_CREATE_ROLES = [
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
] as const;

// Planning Queue & Summary (must appear before /:planId)
productionPlansRouter.get(
  '/queue',
  authorize(PLAN_READ_ROLES),
  authorizePermissions(['production_plan:read']),
  validateRequest({ query: listPlanningQueueQuerySchema }),
  listPlanningQueueHandler,
);

productionPlansRouter.get(
  '/summary',
  authorize(PLAN_READ_ROLES),
  authorizePermissions(['production_plan:read']),
  getPlanningSummaryHandler,
);

// Production Plan List & Detail
productionPlansRouter.get(
  '/',
  authorize(PLAN_READ_ROLES),
  authorizePermissions(['production_plan:read']),
  validateRequest({ query: listProductionPlansQuerySchema }),
  listProductionPlansHandler,
);

productionPlansRouter.post(
  '/',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ body: createProductionPlanBodySchema }),
  createProductionPlanHandler,
);

productionPlansRouter.get(
  '/:planId',
  authorize(PLAN_READ_ROLES),
  authorizePermissions(['production_plan:read']),
  validateRequest({ params: planIdParamsSchema }),
  getProductionPlanByIdHandler,
);

productionPlansRouter.post(
  '/:planId/cancel',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: planIdParamsSchema, body: cancelProductionPlanBodySchema }),
  cancelProductionPlanHandler,
);

// Revisions
productionPlansRouter.get(
  '/:planId/revisions',
  authorize(PLAN_READ_ROLES),
  authorizePermissions(['production_plan:read']),
  validateRequest({ params: planIdParamsSchema }),
  listPlanRevisionsHandler,
);

productionPlansRouter.post(
  '/:planId/revisions',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: planIdParamsSchema, body: createPlanRevisionBodySchema }),
  createPlanRevisionHandler,
);

productionPlansRouter.get(
  '/:planId/revisions/:revId',
  authorize(PLAN_READ_ROLES),
  authorizePermissions(['production_plan:read']),
  validateRequest({ params: revisionParamsSchema }),
  getPlanRevisionByIdHandler,
);

productionPlansRouter.patch(
  '/:planId/revisions/:revId',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: revisionParamsSchema, body: updatePlanRevisionBodySchema }),
  updatePlanRevisionHandler,
);

productionPlansRouter.delete(
  '/:planId/revisions/:revId',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: revisionParamsSchema, body: cancelProductionPlanBodySchema }),
  abandonDraftPlanRevisionHandler,
);

// Eligible Machines (deterministic non-ranking evaluation)
productionPlansRouter.post(
  '/:planId/revisions/:revId/eligible-machines',
  authorize(PLANNER_MACHINE_SEARCH_ROLES),
  authorizePermissions(['production_plan:read']),
  validateRequest({ params: revisionParamsSchema, body: eligibleMachinesBodySchema }),
  findEligibleMachinesHandler,
);

// Validation & Release
productionPlansRouter.post(
  '/:planId/revisions/:revId/validate',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: revisionParamsSchema }),
  validatePlanRevisionHandler,
);

productionPlansRouter.post(
  '/:planId/revisions/:revId/release',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: revisionParamsSchema, body: releasePlanRevisionBodySchema }),
  releasePlanRevisionHandler,
);

// Operations & Atomic Reorder
productionPlansRouter.post(
  '/:planId/revisions/:revId/operations',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: revisionParamsSchema, body: createOperationBodySchema }),
  addOperationHandler,
);

productionPlansRouter.patch(
  '/:planId/revisions/:revId/operations/reorder',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: revisionParamsSchema, body: reorderOperationsBodySchema }),
  reorderOperationsHandler,
);

productionPlansRouter.patch(
  '/:planId/revisions/:revId/operations/:opId',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: operationParamsSchema, body: updateOperationBodySchema }),
  updateOperationHandler,
);

productionPlansRouter.delete(
  '/:planId/revisions/:revId/operations/:opId',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: operationParamsSchema }),
  removeOperationHandler,
);

// Tool Requirements
productionPlansRouter.post(
  '/:planId/revisions/:revId/operations/:opId/tool-requirements',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: operationParamsSchema, body: createToolRequirementBodySchema }),
  addToolRequirementHandler,
);

productionPlansRouter.patch(
  '/:planId/revisions/:revId/operations/:opId/tool-requirements/:reqId',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({
    params: toolRequirementParamsSchema,
    body: updateToolRequirementBodySchema,
  }),
  updateToolRequirementHandler,
);

productionPlansRouter.delete(
  '/:planId/revisions/:revId/operations/:opId/tool-requirements/:reqId',
  authorize(PLAN_WRITE_ROLES),
  authorizePermissions(['work_order:plan']),
  validateRequest({ params: toolRequirementParamsSchema }),
  removeToolRequirementHandler,
);

// Initial Production Batches
productionPlansRouter.get(
  '/:planId/batches',
  authorize(BATCH_READ_ROLES),
  authorizePermissions(['production_batch:read']),
  validateRequest({ params: planIdParamsSchema }),
  listPlanBatchesHandler,
);

productionPlansRouter.post(
  '/:planId/batches',
  authorize(BATCH_CREATE_ROLES),
  authorizePermissions(['production_batch:create']),
  validateRequest({ params: planIdParamsSchema, body: createProductionBatchBodySchema }),
  createProductionBatchHandler,
);

export default productionPlansRouter;
