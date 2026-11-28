import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  adjustToolLifeHandler,
  consumeToolLifeHandler,
  createResharpeningHandler,
  createToolHandler,
  getToolByIdHandler,
  listResharpeningHistoryHandler,
  listToolHistoryHandler,
  listToolLifeHistoryHandler,
  listToolsHandler,
  retireToolHandler,
  updateToolConditionHandler,
  updateToolHandler,
  updateToolStatusHandler,
} from './tools.controller.js';
import {
  adjustToolLifeBodySchema,
  consumeToolLifeBodySchema,
  createResharpeningBodySchema,
  createToolBodySchema,
  listToolHistoryQuerySchema,
  listToolsQuerySchema,
  toolIdParamsSchema,
  updateToolBodySchema,
  updateToolConditionBodySchema,
  updateToolStatusBodySchema,
} from './tools.schemas.js';

const TOOL_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
] as const;

const TOOL_WRITE_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN] as const;

const toolsRouter = Router();
toolsRouter.use(authenticate, resolveCompany);

toolsRouter.post(
  '/',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ body: createToolBodySchema }),
  createToolHandler,
);

toolsRouter.get(
  '/',
  authorize(TOOL_READ_ROLES),
  validateRequest({ query: listToolsQuerySchema }),
  listToolsHandler,
);

toolsRouter.get(
  '/:id',
  authorize(TOOL_READ_ROLES),
  validateRequest({ params: toolIdParamsSchema }),
  getToolByIdHandler,
);

toolsRouter.patch(
  '/:id',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ params: toolIdParamsSchema, body: updateToolBodySchema }),
  updateToolHandler,
);

toolsRouter.delete(
  '/:id',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ params: toolIdParamsSchema }),
  retireToolHandler,
);

toolsRouter.patch(
  '/:id/condition',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ params: toolIdParamsSchema, body: updateToolConditionBodySchema }),
  updateToolConditionHandler,
);

toolsRouter.patch(
  '/:id/status',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ params: toolIdParamsSchema, body: updateToolStatusBodySchema }),
  updateToolStatusHandler,
);

toolsRouter.post(
  '/:id/life/consume',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ params: toolIdParamsSchema, body: consumeToolLifeBodySchema }),
  consumeToolLifeHandler,
);

toolsRouter.post(
  '/:id/life/adjustments',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ params: toolIdParamsSchema, body: adjustToolLifeBodySchema }),
  adjustToolLifeHandler,
);

toolsRouter.get(
  '/:id/life/history',
  authorize(TOOL_READ_ROLES),
  validateRequest({ params: toolIdParamsSchema, query: listToolHistoryQuerySchema }),
  listToolLifeHistoryHandler,
);

toolsRouter.post(
  '/:id/resharpening',
  authorize(TOOL_WRITE_ROLES),
  validateRequest({ params: toolIdParamsSchema, body: createResharpeningBodySchema }),
  createResharpeningHandler,
);

toolsRouter.get(
  '/:id/resharpening-history',
  authorize(TOOL_READ_ROLES),
  validateRequest({ params: toolIdParamsSchema, query: listToolHistoryQuerySchema }),
  listResharpeningHistoryHandler,
);

toolsRouter.get(
  '/:id/history',
  authorize(TOOL_READ_ROLES),
  validateRequest({ params: toolIdParamsSchema, query: listToolHistoryQuerySchema }),
  listToolHistoryHandler,
);

export default toolsRouter;
