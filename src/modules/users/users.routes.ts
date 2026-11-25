import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  createUserHandler,
  deactivateUserHandler,
  deleteUserHandler,
  getUserByIdHandler,
  listUsersHandler,
  transferOwnershipHandler,
  updateUserRoleHandler,
} from './users.controller.js';
import {
  createUserBodySchema,
  transferOwnershipBodySchema,
  updateUserRoleBodySchema,
  userIdParamsSchema,
} from './users.schemas.js';

const usersRouter = Router();

usersRouter.use(authenticate, resolveCompany);

usersRouter.get('/', authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN]), listUsersHandler);

usersRouter.post(
  '/transfer-ownership',
  validateRequest({ body: transferOwnershipBodySchema }),
  transferOwnershipHandler,
);

usersRouter.get(
  '/:id',
  authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN]),
  validateRequest({ params: userIdParamsSchema }),
  getUserByIdHandler,
);

usersRouter.post('/', validateRequest({ body: createUserBodySchema }), createUserHandler);

usersRouter.patch(
  '/:id/deactivate',
  authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN]),
  validateRequest({ params: userIdParamsSchema }),
  deactivateUserHandler,
);

usersRouter.patch(
  '/:id/role',
  authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN]),
  validateRequest({ params: userIdParamsSchema, body: updateUserRoleBodySchema }),
  updateUserRoleHandler,
);

usersRouter.delete(
  '/:id',
  authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN]),
  validateRequest({ params: userIdParamsSchema }),
  deleteUserHandler,
);

export default usersRouter;
