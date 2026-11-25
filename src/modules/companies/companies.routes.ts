import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { getCurrentCompanyHandler, updateCurrentCompanyHandler } from './companies.controller.js';
import { updateCompanyBodySchema } from './companies.schemas.js';

const companiesRouter = Router();

companiesRouter.use(authenticate, resolveCompany);

companiesRouter.get('/me', getCurrentCompanyHandler);

companiesRouter.patch(
  '/me',
  authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN]),
  validateRequest({ body: updateCompanyBodySchema }),
  updateCurrentCompanyHandler,
);

export default companiesRouter;
