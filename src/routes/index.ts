import { Router } from 'express';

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

export default router;
