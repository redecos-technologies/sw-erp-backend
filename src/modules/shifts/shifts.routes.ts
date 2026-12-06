import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  applyWeeklyTemplateHandler,
  assignShiftScheduleHandler,
  createShiftDefinitionHandler,
  getShiftTimelineHandler,
  getWeeklyTemplateHandler,
  listShiftDefinitionsHandler,
  listShiftSchedulesHandler,
  overrideDateScheduleHandler,
  putWeeklyTemplateHandler,
  updateShiftDefinitionHandler,
} from './shifts.controller.js';
import {
  applyWeeklyTemplateBodySchema,
  assignShiftScheduleBodySchema,
  createShiftDefinitionBodySchema,
  getWeeklyTemplateQuerySchema,
  listShiftDefinitionsQuerySchema,
  listShiftSchedulesQuerySchema,
  overrideDateScheduleBodySchema,
  putWeeklyTemplateBodySchema,
  shiftIdParamsSchema,
  shiftTimelineQuerySchema,
  updateShiftDefinitionBodySchema,
} from './shifts.schemas.js';

const shiftsRouter = Router();

shiftsRouter.use(authenticate, resolveCompany);

const SHIFT_READ_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN] as const;
const SHIFT_WRITE_ROLES = [USER_ROLES.ADMIN] as const;

shiftsRouter.get(
  '/definitions',
  authorize(SHIFT_READ_ROLES),
  validateRequest({ query: listShiftDefinitionsQuerySchema }),
  listShiftDefinitionsHandler,
);

shiftsRouter.post(
  '/definitions',
  authorize(SHIFT_WRITE_ROLES),
  validateRequest({ body: createShiftDefinitionBodySchema }),
  createShiftDefinitionHandler,
);

shiftsRouter.patch(
  '/definitions/:id',
  authorize(SHIFT_WRITE_ROLES),
  validateRequest({ params: shiftIdParamsSchema, body: updateShiftDefinitionBodySchema }),
  updateShiftDefinitionHandler,
);

shiftsRouter.get(
  '/templates',
  authorize(SHIFT_READ_ROLES),
  validateRequest({ query: getWeeklyTemplateQuerySchema }),
  getWeeklyTemplateHandler,
);

shiftsRouter.put(
  '/templates',
  authorize(SHIFT_WRITE_ROLES),
  validateRequest({ body: putWeeklyTemplateBodySchema }),
  putWeeklyTemplateHandler,
);

shiftsRouter.post(
  '/templates/apply',
  authorize(SHIFT_WRITE_ROLES),
  validateRequest({ body: applyWeeklyTemplateBodySchema }),
  applyWeeklyTemplateHandler,
);

shiftsRouter.get(
  '/schedules',
  authorize(SHIFT_READ_ROLES),
  validateRequest({ query: listShiftSchedulesQuerySchema }),
  listShiftSchedulesHandler,
);

shiftsRouter.post(
  '/schedules',
  authorize(SHIFT_WRITE_ROLES),
  validateRequest({ body: assignShiftScheduleBodySchema }),
  assignShiftScheduleHandler,
);

shiftsRouter.put(
  '/schedules/override',
  authorize(SHIFT_WRITE_ROLES),
  validateRequest({ body: overrideDateScheduleBodySchema }),
  overrideDateScheduleHandler,
);

shiftsRouter.get(
  '/timeline',
  authorize(SHIFT_READ_ROLES),
  validateRequest({ query: shiftTimelineQuerySchema }),
  getShiftTimelineHandler,
);

export default shiftsRouter;
