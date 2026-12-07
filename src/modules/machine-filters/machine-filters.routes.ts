import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize, authorizePermissions } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  createMachineFilterSetHandler,
  deleteMachineFilterSetHandler,
  duplicateMachineFilterSetHandler,
  getMachineFilterSetByIdHandler,
  listMachineFilterSetsHandler,
  updateMachineFilterSetHandler,
} from './machine-filters.controller.js';
import {
  createMachineFilterSetBodySchema,
  duplicateMachineFilterSetBodySchema,
  machineFilterSetIdParamsSchema,
  updateMachineFilterSetBodySchema,
} from './machine-filters.schemas.js';

const machineFilterSetsRouter = Router();

machineFilterSetsRouter.use(authenticate, resolveCompany);

const FILTER_SET_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
] as const;

const FILTER_SET_WRITE_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
] as const;

machineFilterSetsRouter.get(
  '/',
  authorize(FILTER_SET_READ_ROLES),
  authorizePermissions(['machine_filter_set:read']),
  listMachineFilterSetsHandler,
);

machineFilterSetsRouter.post(
  '/',
  authorize(FILTER_SET_WRITE_ROLES),
  authorizePermissions(['machine_filter_set:manage']),
  validateRequest({ body: createMachineFilterSetBodySchema }),
  createMachineFilterSetHandler,
);

machineFilterSetsRouter.get(
  '/:id',
  authorize(FILTER_SET_READ_ROLES),
  authorizePermissions(['machine_filter_set:read']),
  validateRequest({ params: machineFilterSetIdParamsSchema }),
  getMachineFilterSetByIdHandler,
);

machineFilterSetsRouter.patch(
  '/:id',
  authorize(FILTER_SET_WRITE_ROLES),
  authorizePermissions(['machine_filter_set:manage']),
  validateRequest({
    params: machineFilterSetIdParamsSchema,
    body: updateMachineFilterSetBodySchema,
  }),
  updateMachineFilterSetHandler,
);

machineFilterSetsRouter.post(
  '/:id/duplicate',
  authorize(FILTER_SET_WRITE_ROLES),
  authorizePermissions(['machine_filter_set:manage']),
  validateRequest({
    params: machineFilterSetIdParamsSchema,
    body: duplicateMachineFilterSetBodySchema,
  }),
  duplicateMachineFilterSetHandler,
);

machineFilterSetsRouter.delete(
  '/:id',
  authorize(FILTER_SET_WRITE_ROLES),
  authorizePermissions(['machine_filter_set:manage']),
  validateRequest({ params: machineFilterSetIdParamsSchema }),
  deleteMachineFilterSetHandler,
);

export default machineFilterSetsRouter;
