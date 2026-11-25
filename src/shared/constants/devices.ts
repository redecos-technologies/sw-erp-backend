export const DEVICE_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  REVOKED: 'REVOKED',
} as const;

export type DeviceStatus = (typeof DEVICE_STATUS)[keyof typeof DEVICE_STATUS];

const VALID_DEVICE_STATUSES: ReadonlySet<string> = new Set(Object.values(DEVICE_STATUS));

export function isDeviceStatus(value: string): value is DeviceStatus {
  return VALID_DEVICE_STATUSES.has(value);
}

export const WEBAUTHN_CHALLENGE_TYPE = {
  ONBOARDING_REGISTRATION: 'ONBOARDING_REGISTRATION',
  DEVICE_REGISTRATION: 'DEVICE_REGISTRATION',
  AUTHENTICATION: 'AUTHENTICATION',
} as const;

export type WebAuthnChallengeType =
  (typeof WEBAUTHN_CHALLENGE_TYPE)[keyof typeof WEBAUTHN_CHALLENGE_TYPE];

export const TOKEN_TYPE = {
  ERP_ACCESS: 'erp_access',
  DEVICE_ENROLLMENT: 'device_enrollment',
  DEVICE_AUTHENTICATION: 'device_authentication',
} as const;

export type TokenType = (typeof TOKEN_TYPE)[keyof typeof TOKEN_TYPE];
