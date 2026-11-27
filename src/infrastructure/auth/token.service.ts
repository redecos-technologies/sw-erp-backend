import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
  sessionId: uuidSchema,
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
  sessionId: uuidSchema.optional(),
  roleId: z.number().int().refine(isUserRoleId, {
    message: 'Invalid system role identifier in token',
  }),
  email: z.string().email().nullable().optional(),
});

export interface VerifiedErpAccessClaims {
  sub: string;
  companyId: string;
  deviceId: string;
  sessionId: string;
  roleId: UserRoleId;
  email: string | null;
  permissions: string[];
}

export interface VerifiedDeviceFlowClaims {
  tokenType: TokenType;
  sub: string;
  companyId: string;
  deviceId: string | null;
  sessionId: string | null;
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
  sessionId: string;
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
      jwtid: randomUUID(),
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

/**
 * Generates an opaque CSPRNG refresh token prefixed with the company UUID so
 * PostgreSQL FORCE RLS tenant transactions can scope token lookup strictly
 * before validating the 384-bit secret via SHA-256 hash comparison.
 */
export function generateOpaqueRefreshToken(companyId: string): {
  rawToken: string;
  tokenHash: string;
} {
  const validCompanyId = uuidSchema.parse(companyId);
  const secret = randomBytes(48).toString('base64url');
  const rawToken = `${validCompanyId}.${secret}`;
  return {
    rawToken,
    tokenHash: hashRefreshToken(rawToken),
  };
}

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function parseRefreshTokenCompanyId(rawToken: string): string {
  const parts = rawToken.split('.');
  if (parts.length !== 2) {
    throw new UnauthorizedError('Invalid or malformed refresh token');
  }

  const [companyPart, secretPart] = parts;
  const parsedCompany = uuidSchema.safeParse(companyPart);
  if (!parsedCompany.success || !secretPart || secretPart.length < 32) {
    throw new UnauthorizedError('Invalid or malformed refresh token');
  }

  return parsedCompany.data;
}

export function generateCsrfToken(): string {
  return randomBytes(32).toString('base64url');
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
    sessionId: parsed.data.sessionId,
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
    sessionId: parsed.data.sessionId ?? null,
    roleId: assertUserRoleId(parsed.data.roleId),
    email: parsed.data.email ?? null,
  };
}
