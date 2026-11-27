# Single Window ERP — Stage 1B WebAuthn Device Access Control & API Guide

> **Scope**: Architecture, security guarantees, WebAuthn workflows, endpoint specifications, Postman testing notes, and production operational requirements for `src/modules/devices/` and updated `src/modules/auth/` routes.
> **Base URL (local development)**: `http://localhost:5000/api/v1` (controlled by `PORT`, default `5000`).

---

## 1. Security Architecture & Core Guarantees

### 1.1 Zero ERP Access Without Verified & Approved Device
- **`POST /api/v1/auth/register`** and **`POST /api/v1/auth/login`** verify user/company state and passwords using Argon2id, but **never issue a normal ERP access token (`erp_access`)** directly.
- Instead, authentication returns short-lived restricted flow tokens (`tokenType` claim verified in [token.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/infrastructure/auth/token.service.ts)):
  - `device_enrollment` (`10m` TTL): Accepted only on `/api/v1/devices/register`, `/api/v1/devices/register/options`, and `/api/v1/devices/register/verify`.
  - `device_authentication` (`5m` TTL): Accepted only on `/api/v1/devices/authenticate/options` and `/api/v1/devices/authenticate/verify`.
  - `erp_access` (`15m` TTL, contains `deviceId`): Required by [authenticate.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/authenticate.ts) on all ERP endpoints; restricted tokens (`device_enrollment`, `device_authentication`) are rejected with `401 Unauthorized`.

### 1.2 Initial Owner Onboarding Auto-Trust & Concurrency Protection
- During initial company onboarding, **only the first device registered by the initial Owner (`roleId = 1`)** when the company has `0` rows in `public.user_devices` is automatically stored with `status = 'APPROVED'` and `trustedViaOnboarding = true`, and receives an `erp_access` JWT immediately.
- Client-supplied flags are ignored. Auto-trust eligibility is determined strictly inside `executeTenantTransaction` in [devices.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/devices/devices.service.ts) with three stacked defenses:
  1. `SELECT ... FROM public.companies WHERE id = $1 AND is_active = true FOR UPDATE` serializes concurrent onboarding registrations per company.
  2. Company device count check (`COUNT(*) == 0`) inside the locked transaction.
  3. Partial unique PostgreSQL index `idx_user_devices_one_onboarding_trusted_per_company` on `public.user_devices(company_id) WHERE trusted_via_onboarding = true` ([migration SQL](file:///c:/single-window-erp/sw-erp-backend/prisma/migrations/20261125233500_stage_1b_device_access_control/migration.sql)).
- **Recoverable Onboarding**: If initial WebAuthn registration fails or expires before any device is saved, the Owner can call `POST /api/v1/auth/login` with email + password; while company device count remains `0`, login returns `DEVICE_REGISTRATION_REQUIRED` with a fresh `enrollmentToken` and registration options.

### 1.3 Owner-Only Approval for All Subsequent Devices
- Every device registered after the initial onboarding device — including a **2nd+ Owner device**, any **Admin (`roleId = 2`)** device, and any **Employee (`roleId` `3`–`6`)** device — is created with `status = 'PENDING'` and `trustedViaOnboarding = false`, without issuing any `accessToken`.
- Only the **current active Owner (`roleId = 1`)** in the same company can view, approve, reject, or revoke devices (`/api/v1/devices/*`). Admins and employees receive `403 Forbidden`.
- When ownership is transferred (`POST /api/v1/users/transfer-ownership`), only the newly promoted active Owner passes `assertActiveOwnerInLockedCompany`.

### 1.4 Immediate Session Revocation & Caching Trade-Off
- Every normal ERP request runs `authenticate` ([authenticate.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/authenticate.ts)), which calls `validateApprovedDeviceSession(companyId, userId, deviceId, expectedRoleId)` ([device-session-cache.ts](file:///c:/single-window-erp/sw-erp-backend/src/infrastructure/auth/device-session-cache.ts)).
- It checks a **15-second TTL in-memory cache** backed by a tenant-isolated PostgreSQL check requiring `user_devices.status = 'APPROVED'`, `user.is_active = true`, `company.is_active = true`, and `user.role_id = claims.roleId`.
- Mutating operations — `rejectDevice`, `revokeDevice`, `deactivateUser`, `deleteUser`, `updateUserRole`, and `transferOwnership` — immediately invalidate matching cache entries on the current process so active JWTs (including stale Owner JWTs after ownership transfer) are rejected on the very next request (`401`/`403`).
- **Multi-instance Limitation**: Because `device-session-cache.ts` uses process-local memory, multi-instance horizontal deployments will exhibit up to a **15-second propagation window** across instances unless backed by shared Redis invalidation pub/sub or reduced TTL.

### 1.5 Database Multi-Tenant Isolation & Rate Limiting
- `public.user_devices` enforces `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` with `tenant_isolation_policy` for `sw_erp_app` using `app.current_company_id`.
- `public.webauthn_challenges` is accessed strictly inside tenant transactions scoped to `(company_id, user_id)` and consumed atomically via `UPDATE ... WHERE consumed_at IS NULL AND expires_at > NOW() RETURNING ...` ([devices.repository.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/devices/devices.repository.ts)) in a committed transaction prior to cryptographic verification, permanently burning single-use challenges even on failed verification attempts.
- Dedicated brute-force/flood protection (`deviceFlowRateLimiter`: **30 requests / 15 minutes per IP** when `NODE_ENV !== 'test'`) guards `/auth/register`, `/auth/login`, and `/devices/*` ceremony routes.

---

## 2. Device Enrollment & Authentication Workflows

### Workflow A — First Owner Onboarding (Auto-Trusted)
1. Client calls `POST /api/v1/auth/register` -> receives `status: "DEVICE_ENROLLMENT_REQUIRED"`, `enrollmentToken`, and `registrationOptions`.
2. Browser calls `navigator.credentials.create({ publicKey: registrationOptions })`.
3. Client calls `POST /api/v1/devices/register/verify` with `Authorization: Bearer <enrollmentToken>` and the WebAuthn attestation payload.
4. Server verifies WebAuthn attestation, locks company row, auto-approves device #1 (`status: "APPROVED"`, `trustedViaOnboarding: true`), and returns `{ status: "APPROVED", trustedViaOnboarding: true, device, accessToken, user }`.

### Workflow B — New Device Enrollment (Admin, Employee, or 2nd+ Owner Device)
1. User obtains `enrollmentToken` either via:
   - `POST /api/v1/auth/login` (when user has 0 registered devices -> `DEVICE_REGISTRATION_REQUIRED`), OR
   - `POST /api/v1/devices/enrollment/session` (for an existing user enrolling an additional device without needing an already-approved device).
2. Browser runs `navigator.credentials.create({ publicKey: registrationOptions })` (or requests fresh options via `POST /api/v1/devices/register/options`).
3. Client posts response to `POST /api/v1/devices/register/verify` -> server saves device with `status: "PENDING"` and returns `{ status: "PENDING", trustedViaOnboarding: false, device }` (no `accessToken`).
4. Current active Owner calls `GET /api/v1/devices/pending` and `PATCH /api/v1/devices/:id/approve`.
5. User can now complete **Workflow C** to obtain an `erp_access` JWT.

### Workflow C — Returning Approved Device Login
1. User calls `POST /api/v1/auth/login` with email+password (Owner/Admin) or companySlug+username+password (Employees).
2. Server verifies credentials and sees >= 1 `APPROVED` device -> returns `status: "WEBAUTHN_REQUIRED"`, `authChallengeToken`, and `authenticationOptions` (populated with `allowCredentials` containing only `APPROVED` credential IDs).
   - If the user only has `PENDING`, `REJECTED`, or `REVOKED` devices, `/auth/login` rejects immediately with `403 Forbidden` and error details `code: DEVICE_PENDING_APPROVAL | DEVICE_REJECTED | DEVICE_REVOKED`.
3. Browser runs `navigator.credentials.get({ publicKey: authenticationOptions })`.
4. Client calls `POST /api/v1/devices/authenticate/verify` with `Authorization: Bearer <authChallengeToken>`.
5. Server consumes challenge atomically, verifies ECDSA/WebAuthn signature & credential status, updates `counter` and `lastUsedAt`, and returns `{ accessToken, deviceId, user }`.

---

## 3. Updated Stage 1A Auth Endpoints (Stage 1B Behavior)

### 3.1 `POST /api/v1/auth/register`
- **Success (`201 Created`)**:
  ```json
  {
    "success": true,
    "message": "Company registered. Complete initial WebAuthn device enrollment to continue.",
    "data": {
      "status": "DEVICE_ENROLLMENT_REQUIRED",
      "onboardingRequired": true,
      "enrollmentToken": "<jwt_device_enrollment_token>",
      "registrationOptions": { "challenge": "...", "rp": { "name": "Single Window ERP", "id": "localhost" } },
      "expiresAt": "2026-11-25T18:38:00.000Z",
      "company": { "id": "<uuid>", "name": "Precision CNC Works", "slug": "precision-cnc" },
      "user": { "id": "<uuid>", "fullName": "Aswin Kumar", "email": "owner@company.com", "roleId": 1 }
    }
  }
  ```

### 3.2 `POST /api/v1/auth/login`
- **Success when user has 0 devices (`200 OK`)**:
  - Message: `"Device enrollment required before accessing ERP"`
  - `data`: `{ status: "DEVICE_REGISTRATION_REQUIRED", enrollmentToken, registrationOptions, expiresAt, user }`
- **Success when user has >= 1 `APPROVED` device (`200 OK`)**:
  - Message: `"WebAuthn verification required to complete login"`
  - `data`: `{ status: "WEBAUTHN_REQUIRED", authChallengeToken, authenticationOptions, expiresAt, user }`
- **Blocked device errors (`403 Forbidden`)**:
  - `DEVICE_PENDING_APPROVAL`, `DEVICE_REVOKED`, `DEVICE_REJECTED`.

### 3.3 `GET /api/v1/auth/me`
- Requires `erp_access` JWT with an active, `APPROVED` device.
- Returns `req.user`, now including `deviceId`:
  ```json
  {
    "success": true,
    "data": {
      "id": "<user_uuid>",
      "email": "owner@company.com",
      "companyId": "<company_uuid>",
      "roleId": 1,
      "deviceId": "<device_uuid>",
      "permissions": ["company:read", "company:update", "user:read", "user:create_admin", "user:manage", "user:transfer_ownership", "device:manage"]
    }
  }
  ```

---

## 4. Device Access Control Endpoints (`/api/v1/devices`)

### 4.1 Enrollment Session (Additional Device Enrollment)
- **`POST {{baseUrl}}/devices/enrollment/session`**
- **Auth**: None (verifies user password directly). Rate-limited (`deviceFlowRateLimiter`).
- **Request Body** (Owner/Admin or Employee format, optional `deviceName` 1–100 chars):
  ```json
  {
    "email": "owner@precisioncnc.com",
    "password": "OwnerPassword1!",
    "deviceName": "Owner Home Workstation"
  }
  ```
  *(Or for Employees: `{ "companySlug": "precision-cnc", "username": "ravi.cam", "password": "EmpPassword1!", "deviceName": "CAM Terminal 2" }`)*
- **Response (`200 OK`)**: `{ status: "DEVICE_ENROLLMENT_REQUIRED", enrollmentToken, registrationOptions, expiresAt, user }`.

### 4.2 Generate Registration Options
- **`POST {{baseUrl}}/devices/register`** (alias **`POST {{baseUrl}}/devices/register/options`**)
- **Auth**: `Bearer <enrollmentToken>` (`device_enrollment`) or `Bearer <accessToken>` (`erp_access`).
- **Request Body** (optional): `{ "deviceName": "Shop Floor Tablet 1" }`
- **Response (`200 OK`)**: `{ options: <PublicKeyCredentialCreationOptionsJSON>, challengeType: "ONBOARDING_REGISTRATION" | "DEVICE_REGISTRATION", expiresAt }`.

### 4.3 Verify Device Registration
- **`POST {{baseUrl}}/devices/register/verify`**
- **Auth**: `Bearer <enrollmentToken>` or `Bearer <accessToken>`.
- **Request Body (`registrationVerifyBodySchema`, `.strict()`)**:
  ```json
  {
    "deviceName": "Owner Office Laptop",
    "response": {
      "id": "<base64url_credential_id>",
      "rawId": "<base64url_credential_id>",
      "type": "public-key",
      "authenticatorAttachment": "platform",
      "clientExtensionResults": {},
      "response": {
        "clientDataJSON": "<base64url>",
        "attestationObject": "<base64url>",
        "transports": ["internal"]
      }
    }
  }
  ```
- **Response (`201 Created`)**:
  - First Owner onboarding device: `{ status: "APPROVED", trustedViaOnboarding: true, device, accessToken, user }`
  - Any subsequent device: `{ status: "PENDING", trustedViaOnboarding: false, device }`
- **Possible Errors**: `401` (invalid/expired/reused challenge or invalid WebAuthn attestation), `409` (duplicate credential or concurrent first-Owner onboarding race), `422` (invalid schema).

### 4.4 Generate Authentication Options
- **`POST {{baseUrl}}/devices/authenticate/options`**
- **Auth**: `Bearer <authChallengeToken>` (`device_authentication`).
- **Response (`200 OK`)**: `{ options: <PublicKeyCredentialRequestOptionsJSON>, expiresAt }`.
- **Errors**: `403` (`DEVICE_PENDING_APPROVAL`, `DEVICE_REJECTED`, `DEVICE_REVOKED`, `DEVICE_REGISTRATION_REQUIRED`).

### 4.5 Verify Device Authentication
- **`POST {{baseUrl}}/devices/authenticate/verify`**
- **Auth**: `Bearer <authChallengeToken>` (`device_authentication`).
- **Request Body (`authenticationVerifyBodySchema`, `.strict()`)**:
  ```json
  {
    "response": {
      "id": "<base64url_credential_id>",
      "rawId": "<base64url_credential_id>",
      "type": "public-key",
      "authenticatorAttachment": "platform",
      "clientExtensionResults": {},
      "response": {
        "clientDataJSON": "<base64url>",
        "authenticatorData": "<base64url>",
        "signature": "<base64url>"
      }
    }
  }
  ```
- **Response (`200 OK`)**: `{ accessToken, expiresIn, sessionId, deviceId, user: { id, fullName, roleId } }`, plus `Set-Cookie` headers for `sw_erp_refresh_token` (`HttpOnly`, `SameSite`, `Path=/api/v1/auth`) and `sw_erp_csrf_token` (`SameSite`, `Path=/`).
- **Errors**: `401` (invalid/expired/reused challenge, tampered signature, unregistered credential), `403` (`DEVICE_PENDING_APPROVAL`, `DEVICE_REJECTED`, `DEVICE_REVOKED`, deactivated user, suspended company).

### 4.6 Owner-Only Device Management (`roleId = 1` Required)
All endpoints below require `Authorization: Bearer <ownerAccessToken>` from an `APPROVED` Owner device (`403 Forbidden` for Admin/Employee):

| Method & Path | Purpose | Query / Params | Success |
|---|---|---|---|
| `GET {{baseUrl}}/devices` | List all company devices | Optional `?status=PENDING\|APPROVED\|REJECTED\|REVOKED&userId=<uuid>` | `200 OK` |
| `GET {{baseUrl}}/devices/pending` | List devices awaiting approval | None | `200 OK` |
| `GET {{baseUrl}}/devices/:id` | View single company device | `:id` (UUID) | `200 OK` / `404` if other company |
| `PATCH {{baseUrl}}/devices/:id/approve` | Approve a `PENDING` device | `:id` (UUID) | `200 OK` (`409` if already approved) |
| `PATCH {{baseUrl}}/devices/:id/reject` | Reject a `PENDING` device | `:id` (UUID) | `200 OK` (`409` if already rejected) |
| `PATCH {{baseUrl}}/devices/:id/revoke` | Revoke an `APPROVED` or `PENDING` device, revoke all device `user_sessions` + `refresh_tokens`, and invalidate JWT cache | `:id` (UUID) | `200 OK` (`409` if already revoked) |

### 4.7 Stage 1C Session Management & Rotating Refresh Tokens
Issued only after WebAuthn verification succeeds (initial Owner onboarding or `/devices/authenticate/verify`):

- **Cookies & CSRF**:
  - `sw_erp_refresh_token` (`HttpOnly`, `SameSite`, `Secure` in production/HTTPS, `Path=/api/v1/auth`) carries an opaque `<companyId>.<secret>` token whose 64-char SHA-256 hash (`token_hash`) is stored in `refresh_tokens`. Raw refresh tokens are never returned in JSON bodies.
  - `sw_erp_csrf_token` (`HttpOnly: false`, `Path=/`) must be echoed in the `X-CSRF-Token` request header alongside allowed `Origin`/`Referer` headers on cookie-authenticated `POST` endpoints.
- **Session Lifecycle Endpoints**:
  - `POST /api/v1/auth/refresh`: Atomic `FOR UPDATE` refresh-token rotation; detects replay of used/revoked tokens (`TOKEN_REUSE_DETECTED`) and immediately revokes the entire session family.
  - `POST /api/v1/auth/logout`: Revokes the current session (via Bearer `erp_access` or CSRF-protected refresh cookie) and clears session cookies.
  - `POST /api/v1/auth/logout-all`: Requires `erp_access` JWT; revokes all active sessions for the current user across all devices.
  - `POST /api/v1/auth/change-password`: Requires `erp_access` JWT + `{ currentPassword, newPassword }`; updates Argon2id hash and revokes all active user sessions.
  - `GET /api/v1/sessions`: Lists the current user's active sessions (`isCurrent` flag and device metadata).
  - `DELETE /api/v1/sessions/:id`: Revokes a specific active session belonging to the current user (`404` for other users or tenants).
- **Automatic Invalidation**: Device revocation/rejection, user deactivation/deletion, role updates, password changes, and ownership transfers immediately revoke affected PostgreSQL `user_sessions` + `refresh_tokens` and purge the in-memory session cache.

---

## 5. Security Considerations & Production Deployment Requirements

1. **HTTPS & Origin Binding**:
   - WebAuthn in browsers strictly requires secure contexts (`https://...`, with `http://localhost` permitted by browsers for local development only).
   - [webauthn.ts](file:///c:/single-window-erp/sw-erp-backend/src/config/webauthn.ts) explicitly refuses startup when `NODE_ENV === 'production'` unless `WEBAUTHN_ORIGIN` starts with `https://`.
   - Set `WEBAUTHN_RP_ID` to your canonical domain (e.g., `erp.yourcompany.com`) and `WEBAUTHN_ORIGIN` to the exact frontend origin (`https://erp.yourcompany.com`).
2. **Platform Authenticators & Synced Passkeys**:
   - Registration requests `authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }`, binding credentials to OS/device biometrics (Windows Hello, Touch ID, Face ID, Android screen lock) where supported.
   - *Limitation*: If a user's browser/OS syncs platform passkeys via cloud keychains (e.g., iCloud Keychain or Google Password Manager), a synced passkey retains the same `credentialId` and public key across synced devices; `user_devices` tracks each registered WebAuthn credential, not hardware TPM serials beyond standard WebAuthn signals (`credentialBackedUp`).
3. **Postman Testing Limitation**:
   - Plain Postman HTTP requests can exercise validation, restricted token enforcement, enrollment/login initiation, and Owner management endpoints (`GET/PATCH /api/v1/devices/*`).
   - Testing `POST /devices/register/verify` and `POST /devices/authenticate/verify` requires real CBOR attestation and ECDSA signatures signed by a WebAuthn authenticator matching the server-generated challenge and `WEBAUTHN_ORIGIN`. See the automated Vitest virtual authenticator in [webauthn-virtual-authenticator.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/helpers/webauthn-virtual-authenticator.ts) and [device-access-control.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/security/device-access-control.test.ts) for an executable reference.
