import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { lookupGstinHandler } from './gst.controller.js';
import { gstLookupParamsSchema } from './gst.schemas.js';

const gstRouter = Router();

gstRouter.use(authenticate, resolveCompany);

const GST_LOOKUP_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN] as const;

gstRouter.get(
  '/lookup/:gstin',
  authorize(GST_LOOKUP_ROLES),
  validateRequest({ params: gstLookupParamsSchema }),
  lookupGstinHandler,
);

export default gstRouter;
