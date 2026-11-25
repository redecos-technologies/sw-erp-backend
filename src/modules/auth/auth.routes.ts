import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { deviceFlowRateLimiter } from '../../middlewares/rate-limiter.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { getMeHandler, loginHandler, registerCompanyHandler } from './auth.controller.js';
import { loginBodySchema, registerCompanyBodySchema } from './auth.schemas.js';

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

authRouter.get('/me', authenticate, resolveCompany, getMeHandler);

export default authRouter;
