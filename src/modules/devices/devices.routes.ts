import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authenticateDeviceFlow } from '../../middlewares/authenticate-device-flow.js';
import { authorize } from '../../middlewares/authorize.js';
import { deviceFlowRateLimiter } from '../../middlewares/rate-limiter.js';
import { resolveCompany } from '../../middlewares/resolve-company.js';
import { validateRequest } from '../../middlewares/validate-request.js';
import { TOKEN_TYPE } from '../../shared/constants/devices.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import {
  approveDeviceHandler,
  createEnrollmentSessionHandler,
  generateAuthenticationOptionsHandler,
  generateRegistrationOptionsHandler,
  getDeviceDetailsHandler,
  listDevicesHandler,
  listPendingDevicesHandler,
  rejectDeviceHandler,
  revokeDeviceHandler,
  verifyAuthenticationHandler,
  verifyRegistrationHandler,
} from './devices.controller.js';
import {
  authenticationVerifyBodySchema,
  deviceIdParamsSchema,
  enrollmentSessionBodySchema,
  listDevicesQuerySchema,
  registrationOptionsBodySchema,
  registrationVerifyBodySchema,
} from './devices.schemas.js';

const devicesRouter = Router();

// Restricted WebAuthn enrollment & authentication ceremony endpoints
devicesRouter.post(
  '/enrollment/session',
  deviceFlowRateLimiter,
  validateRequest({ body: enrollmentSessionBodySchema }),
  createEnrollmentSessionHandler,
);

devicesRouter.post(
  '/register',
  deviceFlowRateLimiter,
  authenticateDeviceFlow([TOKEN_TYPE.DEVICE_ENROLLMENT, TOKEN_TYPE.ERP_ACCESS]),
  validateRequest({ body: registrationOptionsBodySchema }),
  generateRegistrationOptionsHandler,
);

devicesRouter.post(
  '/register/options',
  deviceFlowRateLimiter,
  authenticateDeviceFlow([TOKEN_TYPE.DEVICE_ENROLLMENT, TOKEN_TYPE.ERP_ACCESS]),
  validateRequest({ body: registrationOptionsBodySchema }),
  generateRegistrationOptionsHandler,
);

devicesRouter.post(
  '/register/verify',
  deviceFlowRateLimiter,
  authenticateDeviceFlow([TOKEN_TYPE.DEVICE_ENROLLMENT, TOKEN_TYPE.ERP_ACCESS]),
  validateRequest({ body: registrationVerifyBodySchema }),
  verifyRegistrationHandler,
);

devicesRouter.post(
  '/authenticate/options',
  deviceFlowRateLimiter,
  authenticateDeviceFlow([TOKEN_TYPE.DEVICE_AUTHENTICATION]),
  generateAuthenticationOptionsHandler,
);

devicesRouter.post(
  '/authenticate/verify',
  deviceFlowRateLimiter,
  authenticateDeviceFlow([TOKEN_TYPE.DEVICE_AUTHENTICATION]),
  validateRequest({ body: authenticationVerifyBodySchema }),
  verifyAuthenticationHandler,
);

// Owner-only device management endpoints (role_id = 1)
devicesRouter.use(authenticate, resolveCompany, authorize([USER_ROLES.OWNER]));

devicesRouter.get('/pending', listPendingDevicesHandler);

devicesRouter.get('/', validateRequest({ query: listDevicesQuerySchema }), listDevicesHandler);

devicesRouter.get(
  '/:id',
  validateRequest({ params: deviceIdParamsSchema }),
  getDeviceDetailsHandler,
);

devicesRouter.patch(
  '/:id/approve',
  validateRequest({ params: deviceIdParamsSchema }),
  approveDeviceHandler,
);

devicesRouter.patch(
  '/:id/reject',
  validateRequest({ params: deviceIdParamsSchema }),
  rejectDeviceHandler,
);

devicesRouter.patch(
  '/:id/revoke',
  validateRequest({ params: deviceIdParamsSchema }),
  revokeDeviceHandler,
);

export default devicesRouter;
