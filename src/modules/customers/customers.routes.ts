import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  archiveCustomerHandler,
  createCustomerHandler,
  getCustomerByIdHandler,
  listCustomersHandler,
  updateCustomerHandler,
} from './customers.controller.js';
import {
  createCustomerBodySchema,
  customerIdParamsSchema,
  listCustomersQuerySchema,
  updateCustomerBodySchema,
} from './customers.schemas.js';

const customersRouter = Router();

customersRouter.use(authenticate, resolveCompany);

const CUSTOMER_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.DISPATCH_BILLING,
] as const;

const CUSTOMER_WRITE_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN] as const;

customersRouter.get(
  '/',
  authorize(CUSTOMER_READ_ROLES),
  validateRequest({ query: listCustomersQuerySchema }),
  listCustomersHandler,
);

customersRouter.get(
  '/:id',
  authorize(CUSTOMER_READ_ROLES),
  validateRequest({ params: customerIdParamsSchema }),
  getCustomerByIdHandler,
);

customersRouter.post(
  '/',
  authorize(CUSTOMER_WRITE_ROLES),
  validateRequest({ body: createCustomerBodySchema }),
  createCustomerHandler,
);

customersRouter.patch(
  '/:id',
  authorize(CUSTOMER_WRITE_ROLES),
  validateRequest({ params: customerIdParamsSchema, body: updateCustomerBodySchema }),
  updateCustomerHandler,
);

customersRouter.delete(
  '/:id',
  authorize(CUSTOMER_WRITE_ROLES),
  validateRequest({ params: customerIdParamsSchema }),
  archiveCustomerHandler,
);

export default customersRouter;
