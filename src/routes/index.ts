import { Router } from 'express';
import authRouter from '../modules/auth/auth.routes.js';
import companiesRouter from '../modules/companies/companies.routes.js';
import customersRouter from '../modules/customers/customers.routes.js';
import devicesRouter from '../modules/devices/devices.routes.js';
import gstRouter from '../modules/gst/gst.routes.js';
import machineAttributesRouter from '../modules/machine-attributes/machine-attributes.routes.js';
import machineFilterSetsRouter from '../modules/machine-filters/machine-filters.routes.js';
import machinesRouter from '../modules/machines/machines.routes.js';
import productionPlansRouter from '../modules/production-plans/production-plans.routes.js';
import qcRouter from '../modules/qc/qc.routes.js';
import sessionsRouter from '../modules/sessions/sessions.routes.js';
import shiftsRouter from '../modules/shifts/shifts.routes.js';
import shopFloorRouter from '../modules/shop-floor/shop-floor.routes.js';
import toolsRouter from '../modules/tools/tools.routes.js';
import usersRouter from '../modules/users/users.routes.js';
import workOrdersRouter from '../modules/work-orders/work-orders.routes.js';

const router = Router();

/**
 * Health Check Endpoint
 * GET /api/v1/health
 */
router.get('/health', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'Single Window ERP API is running',
  });
});

router.use('/auth', authRouter);
router.use('/companies', companiesRouter);
router.use('/customers', customersRouter);
router.use('/devices', devicesRouter);
router.use('/gst', gstRouter);
router.use('/machine-attributes', machineAttributesRouter);
router.use('/machine-filter-sets', machineFilterSetsRouter);
router.use('/machines', machinesRouter);
router.use('/production-plans', productionPlansRouter);
router.use('/qc', qcRouter);
router.use('/sessions', sessionsRouter);
router.use('/shifts', shiftsRouter);
router.use('/shop-floor', shopFloorRouter);
router.use('/tools', toolsRouter);
router.use('/users', usersRouter);
router.use('/work-orders', workOrdersRouter);

export default router;
