export const API_PREFIX = '/api/v1' as const;

export const HTTP_STATUS = {
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  NO_CONTENT: 204,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNPROCESSABLE_ENTITY: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
} as const;

export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
} as const;

export {
  USER_ROLES,
  USER_ROLE_LABELS,
  assertUserRoleId,
  isUserRoleId,
  type UserRoleId,
} from './roles.js';

export {
  DEVICE_STATUS,
  SESSION_STATUS,
  TOKEN_TYPE,
  WEBAUTHN_CHALLENGE_TYPE,
  isDeviceStatus,
  isSessionStatus,
  type DeviceStatus,
  type SessionStatus,
  type TokenType,
  type WebAuthnChallengeType,
} from './devices.js';
