import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { filterMachinesHandler } from '../machine-filters/machine-filters.controller.js';
import { filterMachinesBodySchema } from '../machine-filters/machine-filters.schemas.js';
import {
  archiveMachineHandler,
  createMachineHandler,
  createMaintenanceHandler,
  getMachineByIdHandler,
  getMaintenanceByIdHandler,
  listMachinesHandler,
  listMachineStatusHistoryHandler,
  listMaintenanceHandler,
  restoreMachineHandler,
  updateMachineHandler,
  updateMachineStatusHandler,
  updateMaintenanceHandler,
} from './machines.controller.js';
import {
  createMachineBodySchema,
  createMaintenanceBodySchema,
  listMachinesQuerySchema,
  listMaintenanceQuerySchema,
  listStatusHistoryQuerySchema,
  machineIdParamsSchema,
  maintenanceRecordParamsSchema,
  restoreMachineBodySchema,
  updateMachineBodySchema,
  updateMachineStatusBodySchema,
  updateMaintenanceBodySchema,
} from './machines.schemas.js';

const machinesRouter = Router();

machinesRouter.use(authenticate, resolveCompany);

const MACHINE_READ_ROLES = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
] as const;

const MACHINE_WRITE_ROLES = [USER_ROLES.OWNER, USER_ROLES.ADMIN] as const;

machinesRouter.get(
  '/',
  authorize(MACHINE_READ_ROLES),
  validateRequest({ query: listMachinesQuerySchema }),
  listMachinesHandler,
);

machinesRouter.post(
  '/filter',
  authorize(MACHINE_READ_ROLES),
  validateRequest({ body: filterMachinesBodySchema }),
  filterMachinesHandler,
);

machinesRouter.get(
  '/:id',
  authorize(MACHINE_READ_ROLES),
  validateRequest({ params: machineIdParamsSchema }),
  getMachineByIdHandler,
);

machinesRouter.post(
  '/',
  authorize(MACHINE_WRITE_ROLES),
  validateRequest({ body: createMachineBodySchema }),
  createMachineHandler,
);

machinesRouter.patch(
  '/:id',
  authorize(MACHINE_WRITE_ROLES),
  validateRequest({ params: machineIdParamsSchema, body: updateMachineBodySchema }),
  updateMachineHandler,
);

machinesRouter.delete(
  '/:id',
  authorize(MACHINE_WRITE_ROLES),
  validateRequest({ params: machineIdParamsSchema }),
  archiveMachineHandler,
);

machinesRouter.patch(
  '/:id/restore',
  authorize(MACHINE_WRITE_ROLES),
  validateRequest({ params: machineIdParamsSchema, body: restoreMachineBodySchema }),
  restoreMachineHandler,
);

machinesRouter.patch(
  '/:id/status',
  authorize(MACHINE_WRITE_ROLES),
  validateRequest({ params: machineIdParamsSchema, body: updateMachineStatusBodySchema }),
  updateMachineStatusHandler,
);

machinesRouter.get(
  '/:id/status-history',
  authorize(MACHINE_READ_ROLES),
  validateRequest({ params: machineIdParamsSchema, query: listStatusHistoryQuerySchema }),
  listMachineStatusHistoryHandler,
);

machinesRouter.post(
  '/:id/maintenance',
  authorize(MACHINE_WRITE_ROLES),
  validateRequest({ params: machineIdParamsSchema, body: createMaintenanceBodySchema }),
  createMaintenanceHandler,
);

machinesRouter.get(
  '/:id/maintenance',
  authorize(MACHINE_READ_ROLES),
  validateRequest({ params: machineIdParamsSchema, query: listMaintenanceQuerySchema }),
  listMaintenanceHandler,
);

machinesRouter.get(
  '/:id/maintenance/:maintenanceId',
  authorize(MACHINE_READ_ROLES),
  validateRequest({ params: maintenanceRecordParamsSchema }),
  getMaintenanceByIdHandler,
);

machinesRouter.patch(
  '/:id/maintenance/:maintenanceId',
  authorize(MACHINE_WRITE_ROLES),
  validateRequest({ params: maintenanceRecordParamsSchema, body: updateMaintenanceBodySchema }),
  updateMaintenanceHandler,
);

export default machinesRouter;
