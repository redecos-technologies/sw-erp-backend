import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize, authorizePermissions } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  createMachineAttributeHandler,
  getMachineAttributeByIdHandler,
  listMachineAttributesHandler,
  reorderMachineAttributesHandler,
  updateMachineAttributeHandler,
  updateMachineAttributeStatusHandler,
} from './machine-attributes.controller.js';
import {
  createMachineAttributeBodySchema,
  listMachineAttributesQuerySchema,
  machineAttributeIdParamsSchema,
  reorderMachineAttributesBodySchema,
  updateMachineAttributeBodySchema,
  updateMachineAttributeStatusBodySchema,
} from './machine-attributes.schemas.js';

const machineAttributesRouter = Router();

machineAttributesRouter.use(authenticate, resolveCompany);

const MACHINE_ATTR_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
] as const;

const MACHINE_ATTR_WRITE_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN] as const;

machineAttributesRouter.get(
  '/',
  authorize(MACHINE_ATTR_READ_ROLES),
  authorizePermissions(['machine_attribute:read']),
  validateRequest({ query: listMachineAttributesQuerySchema }),
  listMachineAttributesHandler,
);

machineAttributesRouter.post(
  '/',
  authorize(MACHINE_ATTR_WRITE_ROLES),
  authorizePermissions(['machine_attribute:manage']),
  validateRequest({ body: createMachineAttributeBodySchema }),
  createMachineAttributeHandler,
);

machineAttributesRouter.patch(
  '/reorder',
  authorize(MACHINE_ATTR_WRITE_ROLES),
  authorizePermissions(['machine_attribute:manage']),
  validateRequest({ body: reorderMachineAttributesBodySchema }),
  reorderMachineAttributesHandler,
);

machineAttributesRouter.get(
  '/:id',
  authorize(MACHINE_ATTR_READ_ROLES),
  authorizePermissions(['machine_attribute:read']),
  validateRequest({ params: machineAttributeIdParamsSchema }),
  getMachineAttributeByIdHandler,
);

machineAttributesRouter.patch(
  '/:id',
  authorize(MACHINE_ATTR_WRITE_ROLES),
  authorizePermissions(['machine_attribute:manage']),
  validateRequest({
    params: machineAttributeIdParamsSchema,
    body: updateMachineAttributeBodySchema,
  }),
  updateMachineAttributeHandler,
);

machineAttributesRouter.patch(
  '/:id/status',
  authorize(MACHINE_ATTR_WRITE_ROLES),
  authorizePermissions(['machine_attribute:manage']),
  validateRequest({
    params: machineAttributeIdParamsSchema,
    body: updateMachineAttributeStatusBodySchema,
  }),
  updateMachineAttributeStatusHandler,
);

export default machineAttributesRouter;
