import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { verifyCsrfForCookieAuth } from '../../middlewares/csrf.js';
import { deviceFlowRateLimiter } from '../../middlewares/rate-limiter.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import {
  changePasswordHandler,
  getMeHandler,
  loginHandler,
  logoutAllHandler,
  logoutHandler,
  refreshHandler,
  registerCompanyHandler,
} from './auth.controller.js';
import {
  changePasswordBodySchema,
  loginBodySchema,
  registerCompanyBodySchema,
} from './auth.schemas.js';

const authRouter = Router();

authRouter.post(
  '/register',
  deviceFlowRateLimiter,
  validateRequest({ body: registerCompanyBodySchema }),
  registerCompanyHandler,
);

authRouter.post(
  '/login',
  deviceFlowRateLimiter,
  validateRequest({ body: loginBodySchema }),
  loginHandler,
);

authRouter.post('/refresh', deviceFlowRateLimiter, verifyCsrfForCookieAuth, refreshHandler);

authRouter.post('/logout', logoutHandler);

authRouter.post('/logout-all', authenticate, resolveCompany, logoutAllHandler);

authRouter.post(
  '/change-password',
  authenticate,
  resolveCompany,
  validateRequest({ body: changePasswordBodySchema }),
  changePasswordHandler,
);

authRouter.get('/me', authenticate, resolveCompany, getMeHandler);

export default authRouter;
