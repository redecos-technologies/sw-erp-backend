import { Router } from 'express';
import authRouter from '../modules/auth/auth.routes.js';
import companiesRouter from '../modules/companies/companies.routes.js';
import devicesRouter from '../modules/devices/devices.routes.js';
import sessionsRouter from '../modules/sessions/sessions.routes.js';
import usersRouter from '../modules/users/users.routes.js';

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
router.use('/devices', devicesRouter);
router.use('/sessions', sessionsRouter);
router.use('/users', usersRouter);

export default router;
