import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../app.js';
import { sessionConfig } from '../../config/session.js';
import { webAuthnConfig } from '../../config/webauthn.js';
import { clearDeviceSessionCache } from '../../infrastructure/auth/device-session-cache.js';
import {
  hashRefreshToken,
  verifyErpAccessToken,
} from '../../infrastructure/auth/token.service.js';
import { disconnectDatabase, systemPrisma } from '../../infrastructure/prisma/prisma-client.js';
import { executeTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { SESSION_STATUS } from '../../shared/constants/devices.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { VirtualPlatformAuthenticator } from '../helpers/webauthn-virtual-authenticator.js';

interface ParsedCookie {
  value: string;
  raw: string;
}

interface AuthSessionFixture {
  accessToken: string;
  sessionId: string;
  deviceId: string;
  refreshToken: string;
  csrfToken: string;
  rawRefreshCookie: string;
  rawCsrfCookie: string;
  user: { id: string; fullName: string; roleId: number };
}

function parseSetCookies(headers: Record<string, unknown>): Map<string, ParsedCookie> {
  const result = new Map<string, ParsedCookie>();
  const rawSetCookie = headers['set-cookie'];
  const entries = Array.isArray(rawSetCookie)
    ? rawSetCookie
    : typeof rawSetCookie === 'string'
      ? [rawSetCookie]
      : [];

  for (const raw of entries) {
    if (typeof raw !== 'string') {
      continue;
    }
    const [pair] = raw.split(';');
    if (!pair) {
      continue;
    }
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = pair.slice(0, eqIndex).trim();
    const rawValue = pair.slice(eqIndex + 1).trim();
    result.set(name, {
      value: decodeURIComponent(rawValue),
      raw,
    });
  }

  return result;
}

function buildCookieHeader(refreshToken?: string, csrfToken?: string): string {
  const parts: string[] = [];
  if (refreshToken !== undefined) {
    parts.push(`${sessionConfig.refreshCookieName}=${encodeURIComponent(refreshToken)}`);
  }
  if (csrfToken !== undefined) {
    parts.push(`${sessionConfig.csrfCookieName}=${encodeURIComponent(csrfToken)}`);
  }
  return parts.join('; ');
}

function extractSessionFixture(res: request.Response): AuthSessionFixture {
  const cookies = parseSetCookies(res.headers as Record<string, unknown>);
  const refresh = cookies.get(sessionConfig.refreshCookieName);
  const csrf = cookies.get(sessionConfig.csrfCookieName);

  if (!refresh || !csrf) {
    throw new Error('Expected refresh and CSRF cookies on authenticated response');
  }

  return {
    accessToken: res.body.data.accessToken as string,
    sessionId: res.body.data.sessionId as string,
    deviceId: (res.body.data.deviceId ?? res.body.data.device?.id) as string,
    refreshToken: refresh.value,
    csrfToken: csrf.value,
    rawRefreshCookie: refresh.raw,
    rawCsrfCookie: csrf.raw,
    user: res.body.data.user as { id: string; fullName: string; roleId: number },
  };
}

describe('Stage 1C Session Management & Rotating Refresh Tokens — Live Security Suite', () => {
  let migratorPool: pg.Pool | undefined;
  const createdCompanyIds: string[] = [];

  async function onboardCompanyWithOwnerSession(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const companySlug = `sess-${label}-${suffix}`.toLowerCase();
    const ownerEmail = `sess-${label}-${suffix}@example.com`;
    const ownerPassword = 'OwnerSessionPass1!';

    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        companyName: `Session Shop ${label} ${suffix}`,
        companySlug,
        fullName: `Owner ${label}`,
        email: ownerEmail,
        password: ownerPassword,
      });
    expect(regRes.status).toBe(201);

    const companyId = regRes.body.data.company.id as string;
    const ownerId = regRes.body.data.user.id as string;
    createdCompanyIds.push(companyId);

    const ownerAuth = new VirtualPlatformAuthenticator();
    const verifyRes = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${regRes.body.data.enrollmentToken as string}`)
      .send({
        deviceName: `${label} Primary Laptop`,
        response: ownerAuth.createRegistrationResponse(
          regRes.body.data.registrationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(verifyRes.status).toBe(201);

    return {
      companyId,
      companySlug,
      ownerId,
      ownerEmail,
      ownerPassword,
      ownerAuth,
      verifyRes,
      session: extractSessionFixture(verifyRes),
    };
  }

  async function loginWithApprovedDevice(
    credentials:
      | { email: string; password: string }
      | { companySlug: string; username: string; password: string },
    authenticator: VirtualPlatformAuthenticator,
  ): Promise<{ loginRes: request.Response; verifyRes: request.Response; session: AuthSessionFixture }> {
    const loginRes = await request(app).post('/api/v1/auth/login').send(credentials);
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.status).toBe('WEBAUTHN_REQUIRED');

    const verifyRes = await request(app)
      .post('/api/v1/devices/authenticate/verify')
      .set('Authorization', `Bearer ${loginRes.body.data.authChallengeToken as string}`)
      .send({
        response: authenticator.createAuthenticationResponse(
          loginRes.body.data.authenticationOptions,
          webAuthnConfig.origin,
        ),
      });
    expect(verifyRes.status).toBe(200);

    return {
      loginRes,
      verifyRes,
      session: extractSessionFixture(verifyRes),
    };
  }

  beforeAll(async () => {
    const check = await systemPrisma.$queryRaw<
      Array<{ sessions_tbl: string | null; refresh_tbl: string | null }>
    >`
      SELECT
        to_regclass('public.user_sessions')::text  AS sessions_tbl,
        to_regclass('public.refresh_tokens')::text AS refresh_tbl
    `;
    if (!check[0]?.sessions_tbl || !check[0]?.refresh_tbl) {
      throw new Error(
        'user_sessions or refresh_tokens table missing. Run prisma migrate deploy first.',
      );
    }

    const migrationUrl = process.env['MIGRATION_DATABASE_URL'];
    if (migrationUrl) {
      migratorPool = new pg.Pool({ connectionString: migrationUrl });
    }
  });

  beforeEach(() => {
    clearDeviceSessionCache();
  });

  afterAll(async () => {
    try {
      if (migratorPool && createdCompanyIds.length > 0) {
        for (const cid of createdCompanyIds) {
          await migratorPool.query('BEGIN');
          await migratorPool.query("SELECT set_config('app.current_company_id', $1, true)", [cid]);
          await migratorPool.query('DELETE FROM public.refresh_tokens WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query('DELETE FROM public.user_sessions WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query(
            'DELETE FROM public.webauthn_challenges WHERE company_id = $1::uuid',
            [cid],
          );
          await migratorPool.query('DELETE FROM public.user_devices WHERE company_id = $1::uuid', [
            cid,
          ]);
          await migratorPool.query('DELETE FROM public.users WHERE company_id = $1::uuid', [cid]);
          await migratorPool.query('DELETE FROM public.companies WHERE id = $1::uuid', [cid]);
          await migratorPool.query('COMMIT');
        }
      }
    } finally {
      if (migratorPool) {
        await migratorPool.end();
      }
      await disconnectDatabase();
    }
  });

  it('1. issues short-lived (15m) JWT, HttpOnly/SameSite refresh cookie, omits raw token from JSON, and hashes DB token', async () => {
    const setup = await onboardCompanyWithOwnerSession('cookies');

    expect(setup.verifyRes.body.data.rawRefreshToken).toBeUndefined();
    expect(setup.verifyRes.body.data.refreshToken).toBeUndefined();
    expect(setup.verifyRes.body.data.expiresIn).toBe(900);

    const claims = verifyErpAccessToken(setup.session.accessToken);
    expect(claims.sessionId).toBe(setup.session.sessionId);
    const decoded = jwt.decode(setup.session.accessToken) as { exp?: number; iat?: number } | null;
    expect(decoded?.exp).toBeTypeOf('number');
    expect(decoded?.iat).toBeTypeOf('number');
    expect((decoded?.exp ?? 0) - (decoded?.iat ?? 0)).toBe(900);

    expect(setup.session.rawRefreshCookie).toContain('HttpOnly');
    expect(setup.session.rawRefreshCookie).toContain('Path=/api/v1/auth');
    expect(setup.session.rawRefreshCookie).toContain('SameSite=');
    expect(setup.session.rawCsrfCookie).not.toContain('HttpOnly');

    const storedTokens = await executeTenantTransaction(setup.companyId, (tx) =>
      tx.refreshToken.findMany({
        where: { sessionId: setup.session.sessionId },
        select: { tokenHash: true, usedAt: true, revokedAt: true },
      }),
    );

    expect(storedTokens).toHaveLength(1);
    const storedHash = storedTokens[0]?.tokenHash ?? '';
    expect(storedHash).toHaveLength(64);
    expect(storedHash).toBe(hashRefreshToken(setup.session.refreshToken));
    expect(storedHash).not.toBe(setup.session.refreshToken);
    expect(storedTokens[0]?.usedAt).toBeNull();
    expect(storedTokens[0]?.revokedAt).toBeNull();
  });

  it('2. rotates refresh token atomically and links replacedByTokenId in PostgreSQL', async () => {
    const setup = await onboardCompanyWithOwnerSession('rotate');
    const token1 = setup.session.refreshToken;

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', buildCookieHeader(token1, setup.session.csrfToken))
      .set('X-CSRF-Token', setup.session.csrfToken);

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.rawRefreshToken).toBeUndefined();
    expect(refreshRes.body.data.expiresIn).toBe(900);
    expect(refreshRes.body.data.sessionId).toBe(setup.session.sessionId);

    const rotated = extractSessionFixture(refreshRes);
    expect(rotated.refreshToken).not.toBe(token1);
    expect(rotated.accessToken).not.toBe(setup.session.accessToken);

    const dbTokens = await executeTenantTransaction(setup.companyId, (tx) =>
      tx.refreshToken.findMany({
        where: { sessionId: setup.session.sessionId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          tokenHash: true,
          usedAt: true,
          replacedById: true,
          revokedAt: true,
        },
      }),
    );

    expect(dbTokens).toHaveLength(2);
    expect(dbTokens[0]?.tokenHash).toBe(hashRefreshToken(token1));
    expect(dbTokens[0]?.usedAt).not.toBeNull();
    expect(dbTokens[0]?.replacedById).toBe(dbTokens[1]?.id);
    expect(dbTokens[1]?.tokenHash).toBe(hashRefreshToken(rotated.refreshToken));
    expect(dbTokens[1]?.usedAt).toBeNull();
    expect(dbTokens[1]?.revokedAt).toBeNull();

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${rotated.accessToken}`);
    expect(meRes.status).toBe(200);
  });

  it('3. detects refresh-token reuse, revokes entire session family, and blocks both old/new tokens and JWT', async () => {
    const setup = await onboardCompanyWithOwnerSession('reuse');
    const token1 = setup.session.refreshToken;
    const csrf1 = setup.session.csrfToken;

    const r1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', buildCookieHeader(token1, csrf1))
      .set('X-CSRF-Token', csrf1);
    expect(r1.status).toBe(200);
    const session2 = extractSessionFixture(r1);

    // Replay compromised T1!
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', buildCookieHeader(token1, csrf1))
      .set('X-CSRF-Token', csrf1);
    expect(replayRes.status).toBe(401);
    const clearedCookies = parseSetCookies(replayRes.headers as Record<string, unknown>);
    expect(clearedCookies.get(sessionConfig.refreshCookieName)?.value).toBe('');

    // Session & all its tokens MUST be REVOKED in PostgreSQL
    const dbSession = await executeTenantTransaction(setup.companyId, (tx) =>
      tx.userSession.findFirst({
        where: { id: setup.session.sessionId },
        select: { status: true, revokedReason: true },
      }),
    );
    expect(dbSession?.status).toBe(SESSION_STATUS.REVOKED);
    expect(dbSession?.revokedReason).toBe('TOKEN_REUSE_DETECTED');

    // Legitimate T2 MUST also now fail
    const r2 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', buildCookieHeader(session2.refreshToken, session2.csrfToken))
      .set('X-CSRF-Token', session2.csrfToken);
    expect(r2.status).toBe(401);

    // Active access JWT MUST immediately fail (cache was invalidated)
    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${session2.accessToken}`);
    expect(meRes.status).toBe(401);
  });

  it('4. handles concurrent refresh race safely without minting two active token chains', async () => {
    const setup = await onboardCompanyWithOwnerSession('race');
    const token1 = setup.session.refreshToken;
    const csrf1 = setup.session.csrfToken;

    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', buildCookieHeader(token1, csrf1))
        .set('X-CSRF-Token', csrf1),
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', buildCookieHeader(token1, csrf1))
        .set('X-CSRF-Token', csrf1),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    // Because second concurrent caller hit reuse on already-used token1, session is locked down cleanly
    const dbSession = await executeTenantTransaction(setup.companyId, (tx) =>
      tx.userSession.findFirst({
        where: { id: setup.session.sessionId },
        select: { status: true, revokedReason: true },
      }),
    );
    expect(dbSession?.status).toBe(SESSION_STATUS.REVOKED);
    expect(dbSession?.revokedReason).toBe('TOKEN_REUSE_DETECTED');
  });

  it('5. enforces double-submit CSRF and Origin/Referer validation on /auth/refresh and cookie logout', async () => {
    const setup = await onboardCompanyWithOwnerSession('csrf');
    const cookieHeader = buildCookieHeader(setup.session.refreshToken, setup.session.csrfToken);

    const missingHeader = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieHeader);
    expect(missingHeader.status).toBe(403);

    const mismatchedHeader = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', 'wrong-csrf-token');
    expect(mismatchedHeader.status).toBe(403);

    const badOrigin = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://attacker.example.com')
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', setup.session.csrfToken);
    expect(badOrigin.status).toBe(403);

    const badReferer = await request(app)
      .post('/api/v1/auth/logout')
      .set('Referer', 'https://attacker.example.com/steal')
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', setup.session.csrfToken);
    expect(badReferer.status).toBe(403);

    // Valid token must still work after blocked CSRF attempts
    const validRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', webAuthnConfig.origin)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', setup.session.csrfToken);
    expect(validRefresh.status).toBe(200);
  });

  it('6. lists active sessions, revokes specific sessions, supports logout and logout-all across devices', async () => {
    const setup = await onboardCompanyWithOwnerSession('multi');

    // Login on Device B (Owner secondary device enrolled and approved)
    const loginRes1 = await loginWithApprovedDevice(
      { email: setup.ownerEmail, password: setup.ownerPassword },
      setup.ownerAuth,
    );

    const deviceBAuth = new VirtualPlatformAuthenticator();
    const login2Challenge = await request(app).post('/api/v1/auth/login').send({
      email: setup.ownerEmail,
      password: setup.ownerPassword,
    });
    expect(login2Challenge.status).toBe(200);

    const enrollBRes = await request(app)
      .post('/api/v1/devices/enrollment/session')
      .send({ email: setup.ownerEmail, password: setup.ownerPassword });
    expect(enrollBRes.status).toBe(200);

    const optsBRes = await request(app)
      .post('/api/v1/devices/register/options')
      .set('Authorization', `Bearer ${enrollBRes.body.data.enrollmentToken as string}`)
      .send({ deviceName: 'Owner Tablet B' });
    expect(optsBRes.status).toBe(200);

    const regBRes = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${enrollBRes.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Owner Tablet B',
        response: deviceBAuth.createRegistrationResponse(
          optsBRes.body.data.options,
          webAuthnConfig.origin,
        ),
      });
    expect(regBRes.status).toBe(201);
    const deviceBId = regBRes.body.data.device.id as string;

    const approveBRes = await request(app)
      .patch(`/api/v1/devices/${deviceBId}/approve`)
      .set('Authorization', `Bearer ${setup.session.accessToken}`);
    expect(approveBRes.status).toBe(200);

    const sessionBLogin = await loginWithApprovedDevice(
      { email: setup.ownerEmail, password: setup.ownerPassword },
      deviceBAuth,
    );

    // Create an Admin user with its own session to ensure cross-user isolation
    const adminUsernameOrEmail = `admin-${randomUUID().slice(0, 6)}@example.com`;
    const adminPassword = 'AdminStrongPassword1!';
    const createAdminRes = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${setup.session.accessToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email: adminUsernameOrEmail,
        fullName: 'Shop Admin',
        password: adminPassword,
      });
    expect(createAdminRes.status).toBe(201);

    const adminEnroll = await request(app)
      .post('/api/v1/devices/enrollment/session')
      .send({ email: adminUsernameOrEmail, password: adminPassword });
    const adminOpts = await request(app)
      .post('/api/v1/devices/register/options')
      .set('Authorization', `Bearer ${adminEnroll.body.data.enrollmentToken as string}`)
      .send({ deviceName: 'Admin Workstation' });
    const adminAuth = new VirtualPlatformAuthenticator();
    const adminReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${adminEnroll.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Workstation',
        response: adminAuth.createRegistrationResponse(
          adminOpts.body.data.options,
          webAuthnConfig.origin,
        ),
      });
    expect(adminReg.status).toBe(201);
    const adminDeviceId = adminReg.body.data.device.id as string;

    await request(app)
      .patch(`/api/v1/devices/${adminDeviceId}/approve`)
      .set('Authorization', `Bearer ${setup.session.accessToken}`);
    const adminSession = await loginWithApprovedDevice(
      { email: adminUsernameOrEmail, password: adminPassword },
      adminAuth,
    );

    // Owner lists sessions on Session A: sees onboarding session, login1, and sessionB
    const listRes = await request(app)
      .get('/api/v1/sessions')
      .set('Authorization', `Bearer ${setup.session.accessToken}`);
    expect(listRes.status).toBe(200);
    const sessions = listRes.body.data as Array<{ id: string; isCurrent: boolean; deviceName: string }>;
    expect(sessions.some((s) => s.id === setup.session.sessionId && s.isCurrent)).toBe(true);
    expect(sessions.some((s) => s.id === sessionBLogin.session.sessionId && !s.isCurrent)).toBe(
      true,
    );

    // Owner cannot delete Admin's session
    const crossUserDel = await request(app)
      .delete(`/api/v1/sessions/${adminSession.session.sessionId}`)
      .set('Authorization', `Bearer ${setup.session.accessToken}`);
    expect(crossUserDel.status).toBe(404);

    // Owner revokes Device B session from Session A
    const delBRes = await request(app)
      .delete(`/api/v1/sessions/${sessionBLogin.session.sessionId}`)
      .set('Authorization', `Bearer ${setup.session.accessToken}`);
    expect(delBRes.status).toBe(200);

    // Device B access token & refresh token immediately fail
    const bMeAfterRevoke = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${sessionBLogin.session.accessToken}`);
    expect(bMeAfterRevoke.status).toBe(401);

    const bRefreshAfterRevoke = await request(app)
      .post('/api/v1/auth/refresh')
      .set(
        'Cookie',
        buildCookieHeader(sessionBLogin.session.refreshToken, sessionBLogin.session.csrfToken),
      )
      .set('X-CSRF-Token', sessionBLogin.session.csrfToken);
    expect(bRefreshAfterRevoke.status).toBe(401);

    // Cookie-based logout revokes ONLY loginRes1 session while keeping onboarding session active
    const logout1 = await request(app)
      .post('/api/v1/auth/logout')
      .set(
        'Cookie',
        buildCookieHeader(loginRes1.session.refreshToken, loginRes1.session.csrfToken),
      )
      .set('X-CSRF-Token', loginRes1.session.csrfToken);
    expect(logout1.status).toBe(200);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${loginRes1.session.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${setup.session.accessToken}`)
      ).status,
    ).toBe(200);

    // Logout-all revokes remaining Owner sessions without touching Admin's session
    const logoutAll = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${setup.session.accessToken}`);
    expect(logoutAll.status).toBe(200);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${setup.session.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${adminSession.session.accessToken}`)
      ).status,
    ).toBe(200);
  });

  it('7. invalidates sessions automatically on device revocation, role change, deactivation, password change, and ownership transfer', async () => {
    const setup = await onboardCompanyWithOwnerSession('cascade');

    // Create Admin first so Admin can create an Employee (roleId = 5 QC)
    const empUsername = `qc_${randomUUID().slice(0, 6)}`;
    const empPassword = 'EmployeeStrongPass1!';

    const adminEmail = `adm_${randomUUID().slice(0, 6)}@example.com`;
    const adminPassword = 'AdminPassword1!';
    const adminCreate = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${setup.session.accessToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email: adminEmail,
        fullName: 'Cascade Admin',
        password: adminPassword,
      });
    expect(adminCreate.status).toBe(201);

    // Enroll + approve Admin device
    const adminAuth = new VirtualPlatformAuthenticator();
    const adminEnroll = await request(app)
      .post('/api/v1/devices/enrollment/session')
      .send({ email: adminEmail, password: adminPassword });
    const adminOpts = await request(app)
      .post('/api/v1/devices/register/options')
      .set('Authorization', `Bearer ${adminEnroll.body.data.enrollmentToken as string}`)
      .send({ deviceName: 'Admin Laptop' });
    const adminReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${adminEnroll.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin Laptop',
        response: adminAuth.createRegistrationResponse(
          adminOpts.body.data.options,
          webAuthnConfig.origin,
        ),
      });
    await request(app)
      .patch(`/api/v1/devices/${adminReg.body.data.device.id as string}/approve`)
      .set('Authorization', `Bearer ${setup.session.accessToken}`);
    const adminSession = await loginWithApprovedDevice(
      { email: adminEmail, password: adminPassword },
      adminAuth,
    );

    // Admin creates QC employee
    const empCreate = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminSession.session.accessToken}`)
      .send({
        roleId: USER_ROLES.QC,
        username: empUsername,
        fullName: 'QC Operator',
        password: empPassword,
      });
    expect(empCreate.status).toBe(201);
    const empId = empCreate.body.data.id as string;

    // Employee enrolls & Owner approves device
    const empAuth = new VirtualPlatformAuthenticator();
    const empEnroll = await request(app).post('/api/v1/devices/enrollment/session').send({
      companySlug: setup.companySlug,
      username: empUsername,
      password: empPassword,
    });
    const empOpts = await request(app)
      .post('/api/v1/devices/register/options')
      .set('Authorization', `Bearer ${empEnroll.body.data.enrollmentToken as string}`)
      .send({ deviceName: 'QC Tablet' });
    const empReg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${empEnroll.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'QC Tablet',
        response: empAuth.createRegistrationResponse(
          empOpts.body.data.options,
          webAuthnConfig.origin,
        ),
      });
    const empDeviceId = empReg.body.data.device.id as string;
    await request(app)
      .patch(`/api/v1/devices/${empDeviceId}/approve`)
      .set('Authorization', `Bearer ${setup.session.accessToken}`);

    // A) Password change revokes employee session
    const empLogin1 = await loginWithApprovedDevice(
      { companySlug: setup.companySlug, username: empUsername, password: empPassword },
      empAuth,
    );
    const newEmpPassword = 'EmployeeNewPass2!';
    const wrongPassChange = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${empLogin1.session.accessToken}`)
      .send({ currentPassword: 'WrongPassword1!', newPassword: newEmpPassword });
    expect(wrongPassChange.status).toBe(401);

    const passChangeRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${empLogin1.session.accessToken}`)
      .send({ currentPassword: empPassword, newPassword: newEmpPassword });
    expect(passChangeRes.status).toBe(200);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${empLogin1.session.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .set(
            'Cookie',
            buildCookieHeader(empLogin1.session.refreshToken, empLogin1.session.csrfToken),
          )
          .set('X-CSRF-Token', empLogin1.session.csrfToken)
      ).status,
    ).toBe(401);

    // Password-only login never grants ERP session & requires new password
    const oldLoginFail = await request(app).post('/api/v1/auth/login').send({
      companySlug: setup.companySlug,
      username: empUsername,
      password: empPassword,
    });
    expect(oldLoginFail.status).toBe(401);

    // B) Role change revokes new employee session
    const empLogin2 = await loginWithApprovedDevice(
      { companySlug: setup.companySlug, username: empUsername, password: newEmpPassword },
      empAuth,
    );
    const roleChangeRes = await request(app)
      .patch(`/api/v1/users/${empId}/role`)
      .set('Authorization', `Bearer ${setup.session.accessToken}`)
      .send({ roleId: USER_ROLES.PROGRAMMER_PLANNER });
    expect(roleChangeRes.status).toBe(200);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${empLogin2.session.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .set(
            'Cookie',
            buildCookieHeader(empLogin2.session.refreshToken, empLogin2.session.csrfToken),
          )
          .set('X-CSRF-Token', empLogin2.session.csrfToken)
      ).status,
    ).toBe(401);

    // C) Ownership transfer revokes BOTH previous Owner AND new Owner sessions
    const empLogin3 = await loginWithApprovedDevice(
      { companySlug: setup.companySlug, username: empUsername, password: newEmpPassword },
      empAuth,
    );
    const transferredOwnerEmail = `new-owner-${randomUUID().slice(0, 6)}@example.com`;
    const transferRes = await request(app)
      .post('/api/v1/users/transfer-ownership')
      .set('Authorization', `Bearer ${setup.session.accessToken}`)
      .send({ newOwnerId: empId, newOwnerEmail: transferredOwnerEmail });
    expect(transferRes.status).toBe(200);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${setup.session.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .set('Cookie', buildCookieHeader(setup.session.refreshToken, setup.session.csrfToken))
          .set('X-CSRF-Token', setup.session.csrfToken)
      ).status,
    ).toBe(401);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${empLogin3.session.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .set(
            'Cookie',
            buildCookieHeader(empLogin3.session.refreshToken, empLogin3.session.csrfToken),
          )
          .set('X-CSRF-Token', empLogin3.session.csrfToken)
      ).status,
    ).toBe(401);

    // New Owner logs back in and tests D) User deactivation + E) Device revocation on Admin
    const newOwnerLogin = await loginWithApprovedDevice(
      { email: transferredOwnerEmail, password: newEmpPassword },
      empAuth,
    );
    const deactivateAdmin = await request(app)
      .patch(`/api/v1/users/${adminCreate.body.data.id as string}/deactivate`)
      .set('Authorization', `Bearer ${newOwnerLogin.session.accessToken}`);
    expect(deactivateAdmin.status).toBe(200);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${adminSession.session.accessToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .set(
            'Cookie',
            buildCookieHeader(adminSession.session.refreshToken, adminSession.session.csrfToken),
          )
          .set('X-CSRF-Token', adminSession.session.csrfToken)
      ).status,
    ).toBe(401);

    // Create second Admin and revoke their device -> immediately invalidates session
    const admin2Email = `adm2_${randomUUID().slice(0, 6)}@example.com`;
    const admin2Pass = 'Admin2StrongPass1!';
    await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${newOwnerLogin.session.accessToken}`)
      .send({
        roleId: USER_ROLES.ADMIN,
        email: admin2Email,
        fullName: 'Admin Two',
        password: admin2Pass,
      });
    const admin2Auth = new VirtualPlatformAuthenticator();
    const a2Enroll = await request(app)
      .post('/api/v1/devices/enrollment/session')
      .send({ email: admin2Email, password: admin2Pass });
    const a2Opts = await request(app)
      .post('/api/v1/devices/register/options')
      .set('Authorization', `Bearer ${a2Enroll.body.data.enrollmentToken as string}`)
      .send({ deviceName: 'Admin2 Laptop' });
    const a2Reg = await request(app)
      .post('/api/v1/devices/register/verify')
      .set('Authorization', `Bearer ${a2Enroll.body.data.enrollmentToken as string}`)
      .send({
        deviceName: 'Admin2 Laptop',
        response: admin2Auth.createRegistrationResponse(
          a2Opts.body.data.options,
          webAuthnConfig.origin,
        ),
      });
    const a2DeviceId = a2Reg.body.data.device.id as string;
    await request(app)
      .patch(`/api/v1/devices/${a2DeviceId}/approve`)
      .set('Authorization', `Bearer ${newOwnerLogin.session.accessToken}`);
    const a2Session = await loginWithApprovedDevice(
      { email: admin2Email, password: admin2Pass },
      admin2Auth,
    );

    const revokeDev = await request(app)
      .patch(`/api/v1/devices/${a2DeviceId}/revoke`)
      .set('Authorization', `Bearer ${newOwnerLogin.session.accessToken}`);
    expect(revokeDev.status).toBe(200);

    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${a2Session.session.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/refresh')
          .set(
            'Cookie',
            buildCookieHeader(a2Session.session.refreshToken, a2Session.session.csrfToken),
          )
          .set('X-CSRF-Token', a2Session.session.csrfToken)
      ).status,
    ).toBe(401);
  });

  it('8. enforces PostgreSQL FORCE RLS tenant isolation on user_sessions and refresh_tokens', async () => {
    const companyA = await onboardCompanyWithOwnerSession('rls-a');
    const companyB = await onboardCompanyWithOwnerSession('rls-b');

    // Password login never issues ERP JWT or refresh cookie
    const pwOnly = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: companyA.ownerEmail, password: companyA.ownerPassword });
    expect(pwOnly.status).toBe(200);
    expect(pwOnly.body.data.accessToken).toBeUndefined();
    expect(parseSetCookies(pwOnly.headers as Record<string, unknown>).size).toBe(0);

    // Company B cannot view or delete Company A's session
    const crossList = await request(app)
      .get('/api/v1/sessions')
      .set('Authorization', `Bearer ${companyB.session.accessToken}`);
    expect(crossList.status).toBe(200);
    expect(
      (crossList.body.data as Array<{ id: string }>).some(
        (s) => s.id === companyA.session.sessionId,
      ),
    ).toBe(false);

    const crossDelete = await request(app)
      .delete(`/api/v1/sessions/${companyA.session.sessionId}`)
      .set('Authorization', `Bearer ${companyB.session.accessToken}`);
    expect(crossDelete.status).toBe(404);

    // Tampered company prefix on refresh token is rejected under RLS
    const secretPart = companyA.session.refreshToken.split('.')[1] ?? '';
    const forgedToken = `${companyB.companyId}.${secretPart}`;
    const forgedRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', buildCookieHeader(forgedToken, companyA.session.csrfToken))
      .set('X-CSRF-Token', companyA.session.csrfToken);
    expect(forgedRefresh.status).toBe(401);

    // Direct query via runtime role without app.current_company_id returns 0 rows under FORCE RLS
    const directSessions = await systemPrisma.userSession.findMany({
      where: { companyId: companyA.companyId },
    });
    const directTokens = await systemPrisma.refreshToken.findMany({
      where: { companyId: companyA.companyId },
    });
    expect(directSessions).toHaveLength(0);
    expect(directTokens).toHaveLength(0);
  });
});
