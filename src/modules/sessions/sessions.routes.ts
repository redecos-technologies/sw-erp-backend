import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { listMySessionsHandler, revokeMySessionHandler } from './sessions.controller.js';
import { sessionIdParamsSchema } from './sessions.schemas.js';

const sessionsRouter = Router();

sessionsRouter.use(authenticate, resolveCompany);

sessionsRouter.get('/', listMySessionsHandler);

sessionsRouter.delete(
  '/:id',
  validateRequest({ params: sessionIdParamsSchema }),
  revokeMySessionHandler,
);

export default sessionsRouter;
