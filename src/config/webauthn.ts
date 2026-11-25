import { env } from './env.js';

export const webAuthnConfig = {
  rpName: env.WEBAUTHN_RP_NAME,
  rpID: env.WEBAUTHN_RP_ID,
  origin: env.WEBAUTHN_ORIGIN,
  challengeTtlMs: 5 * 60 * 1000, // 5 minutes
  enrollmentTokenTtl: '10m',
  authenticationTokenTtl: '5m',
} as const;

if (env.NODE_ENV === 'production' && !env.WEBAUTHN_ORIGIN.startsWith('https://')) {
  throw new Error('WEBAUTHN_ORIGIN must use HTTPS in production');
}
