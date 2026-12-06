import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  addWorkOrderPartHandler,
  cancelWorkOrderHandler,
  createWorkOrderHandler,
  getWorkOrderByIdHandler,
  getWorkOrderPartByIdHandler,
  getWorkOrderSummaryHandler,
  listWorkOrderPartsHandler,
  listWorkOrdersHandler,
  releaseWorkOrderHandler,
  removeWorkOrderPartHandler,
  updateWorkOrderHandler,
  updateWorkOrderPartHandler,
} from './work-orders.controller.js';
import {
  cancelWorkOrderBodySchema,
  createWorkOrderBodySchema,
  createWorkOrderPartBodySchema,
  listWorkOrderPartsQuerySchema,
  listWorkOrdersQuerySchema,
  releaseWorkOrderBodySchema,
  updateWorkOrderBodySchema,
  updateWorkOrderPartBodySchema,
  workOrderIdParamsSchema,
  workOrderPartParamsSchema,
} from './work-orders.schemas.js';

const workOrdersRouter = Router();

workOrdersRouter.use(authenticate, resolveCompany);

const WORK_ORDER_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
  USER_ROLES.QC,
  USER_ROLES.DISPATCH_BILLING,
] as const;

const WORK_ORDER_WRITE_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN] as const;

workOrdersRouter.get('/summary', authorize(WORK_ORDER_READ_ROLES), getWorkOrderSummaryHandler);

workOrdersRouter.get(
  '/',
  authorize(WORK_ORDER_READ_ROLES),
  validateRequest({ query: listWorkOrdersQuerySchema }),
  listWorkOrdersHandler,
);

workOrdersRouter.get(
  '/:id',
  authorize(WORK_ORDER_READ_ROLES),
  validateRequest({ params: workOrderIdParamsSchema }),
  getWorkOrderByIdHandler,
);

workOrdersRouter.post(
  '/',
  authorize(WORK_ORDER_WRITE_ROLES),
  validateRequest({ body: createWorkOrderBodySchema }),
  createWorkOrderHandler,
);

workOrdersRouter.patch(
  '/:id',
  authorize(WORK_ORDER_WRITE_ROLES),
  validateRequest({ params: workOrderIdParamsSchema, body: updateWorkOrderBodySchema }),
  updateWorkOrderHandler,
);

workOrdersRouter.post(
  '/:id/release',
  authorize(WORK_ORDER_WRITE_ROLES),
  validateRequest({ params: workOrderIdParamsSchema, body: releaseWorkOrderBodySchema }),
  releaseWorkOrderHandler,
);

workOrdersRouter.post(
  '/:id/cancel',
  authorize(WORK_ORDER_WRITE_ROLES),
  validateRequest({ params: workOrderIdParamsSchema, body: cancelWorkOrderBodySchema }),
  cancelWorkOrderHandler,
);

workOrdersRouter.get(
  '/:id/parts',
  authorize(WORK_ORDER_READ_ROLES),
  validateRequest({ params: workOrderIdParamsSchema, query: listWorkOrderPartsQuerySchema }),
  listWorkOrderPartsHandler,
);

workOrdersRouter.get(
  '/:id/parts/:partId',
  authorize(WORK_ORDER_READ_ROLES),
  validateRequest({ params: workOrderPartParamsSchema }),
  getWorkOrderPartByIdHandler,
);

workOrdersRouter.post(
  '/:id/parts',
  authorize(WORK_ORDER_WRITE_ROLES),
  validateRequest({ params: workOrderIdParamsSchema, body: createWorkOrderPartBodySchema }),
  addWorkOrderPartHandler,
);

workOrdersRouter.patch(
  '/:id/parts/:partId',
  authorize(WORK_ORDER_WRITE_ROLES),
  validateRequest({ params: workOrderPartParamsSchema, body: updateWorkOrderPartBodySchema }),
  updateWorkOrderPartHandler,
);

workOrdersRouter.delete(
  '/:id/parts/:partId',
  authorize(WORK_ORDER_WRITE_ROLES),
  validateRequest({ params: workOrderPartParamsSchema }),
  removeWorkOrderPartHandler,
);

export default workOrdersRouter;
