import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { TOKEN_TYPE, type TokenType } from '../../shared/constants/devices.js';
import { assertUserRoleId, isUserRoleId, type UserRoleId } from '../../shared/constants/roles.js';
import { UnauthorizedError } from '../../shared/errors/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';

const ACCESS_TOKEN_TTL = '15m' as const;

const erpAccessClaimsSchema = z.object({
  tokenType: z.literal(TOKEN_TYPE.ERP_ACCESS),
  sub: uuidSchema,
  companyId: uuidSchema,
  deviceId: uuidSchema,
  roleId: z.number().int().refine(isUserRoleId, {
    message: 'Invalid system role identifier in token',
  }),
  email: z.string().email().nullable().optional(),
  permissions: z.array(z.string()).default([]),
});

const restrictedTokenClaimsSchema = z.object({
  tokenType: z.enum([
    TOKEN_TYPE.DEVICE_ENROLLMENT,
    TOKEN_TYPE.DEVICE_AUTHENTICATION,
    TOKEN_TYPE.ERP_ACCESS,
  ]),
  sub: uuidSchema,
  companyId: uuidSchema,
  deviceId: uuidSchema.optional(),
  roleId: z.number().int().refine(isUserRoleId, {
    message: 'Invalid system role identifier in token',
  }),
  email: z.string().email().nullable().optional(),
});

export interface VerifiedErpAccessClaims {
  sub: string;
  companyId: string;
  deviceId: string;
  roleId: UserRoleId;
  email: string | null;
  permissions: string[];
}

export interface VerifiedDeviceFlowClaims {
  tokenType: TokenType;
  sub: string;
  companyId: string;
  deviceId: string | null;
  roleId: UserRoleId;
  email: string | null;
}

export function signErpAccessToken(payload: {
  sub: string;
  companyId: string;
  email: string | null;
  roleId: UserRoleId;
  permissions: string[];
  deviceId: string;
}): string {
  return jwt.sign(
    {
      ...payload,
      tokenType: TOKEN_TYPE.ERP_ACCESS,
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: ACCESS_TOKEN_TTL,
    },
  );
}

export function signEnrollmentToken(payload: {
  sub: string;
  companyId: string;
  email: string | null;
  roleId: UserRoleId;
}): string {
  return jwt.sign(
    {
      ...payload,
      tokenType: TOKEN_TYPE.DEVICE_ENROLLMENT,
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: webAuthnConfig.enrollmentTokenTtl,
    },
  );
}

export function signDeviceAuthToken(payload: {
  sub: string;
  companyId: string;
  email: string | null;
  roleId: UserRoleId;
}): string {
  return jwt.sign(
    {
      ...payload,
      tokenType: TOKEN_TYPE.DEVICE_AUTHENTICATION,
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: webAuthnConfig.authenticationTokenTtl,
    },
  );
}

function decodeJwt(token: string): string | jwt.JwtPayload {
  try {
    return jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw new UnauthorizedError('Invalid or expired access token');
  }
}

export function verifyErpAccessToken(token: string): VerifiedErpAccessClaims {
  const decoded = decodeJwt(token);
  const parsed = erpAccessClaimsSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new UnauthorizedError(
      'Malformed authentication token or restricted enrollment token used on ERP route',
    );
  }

  return {
    sub: parsed.data.sub,
    companyId: parsed.data.companyId,
    deviceId: parsed.data.deviceId,
    roleId: assertUserRoleId(parsed.data.roleId),
    email: parsed.data.email ?? null,
    permissions: parsed.data.permissions,
  };
}

export function verifyDeviceFlowToken(
  token: string,
  allowedTypes: readonly TokenType[],
): VerifiedDeviceFlowClaims {
  const decoded = decodeJwt(token);
  const parsed = restrictedTokenClaimsSchema.safeParse(decoded);
  if (!parsed.success || !allowedTypes.includes(parsed.data.tokenType)) {
    throw new UnauthorizedError('Invalid or unauthorized device session token');
  }

  return {
    tokenType: parsed.data.tokenType,
    sub: parsed.data.sub,
    companyId: parsed.data.companyId,
    deviceId: parsed.data.deviceId ?? null,
    roleId: assertUserRoleId(parsed.data.roleId),
    email: parsed.data.email ?? null,
  };
}
