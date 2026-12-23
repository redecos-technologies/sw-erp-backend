import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize, authorizePermissions } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  getShopFloorBatchByIdHandler,
  getShopFloorSummaryHandler,
  listShopFloorBatchesHandler,
  listShopFloorMachinesHandler,
} from './shop-floor.controller.js';
import {
  listShopFloorBatchesQuerySchema,
  listShopFloorMachinesQuerySchema,
  shopFloorBatchParamsSchema,
} from './shop-floor.schemas.js';

const shopFloorRouter = Router();

shopFloorRouter.use(authenticate, resolveCompany);

const SHOP_FLOOR_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.SHOP_FLOOR_IC,
] as const;

shopFloorRouter.get(
  '/summary',
  authorize(SHOP_FLOOR_READ_ROLES),
  authorizePermissions(['shop_floor:execute', 'production_batch:read']),
  getShopFloorSummaryHandler,
);

shopFloorRouter.get(
  '/batches',
  authorize(SHOP_FLOOR_READ_ROLES),
  authorizePermissions(['shop_floor:execute', 'production_batch:read']),
  validateRequest({ query: listShopFloorBatchesQuerySchema }),
  listShopFloorBatchesHandler,
);

shopFloorRouter.get(
  '/batches/:batchId',
  authorize(SHOP_FLOOR_READ_ROLES),
  authorizePermissions(['shop_floor:execute', 'production_batch:read']),
  validateRequest({ params: shopFloorBatchParamsSchema }),
  getShopFloorBatchByIdHandler,
);

shopFloorRouter.get(
  '/machines',
  authorize(SHOP_FLOOR_READ_ROLES),
  authorizePermissions(['shop_floor:execute']),
  validateRequest({ query: listShopFloorMachinesQuerySchema }),
  listShopFloorMachinesHandler,
);

export default shopFloorRouter;
