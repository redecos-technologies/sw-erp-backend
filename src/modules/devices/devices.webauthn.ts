import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  type VerifiedAuthenticationResponse,
  type VerifiedRegistrationResponse,
} from '@simplewebauthn/server';
import { isoUint8Array } from '@simplewebauthn/server/helpers';
import { webAuthnConfig } from '../../config/webauthn.js';
import { BadRequestError } from '../../shared/errors/index.js';

export function extractChallengeFromClientDataJSON(clientDataJSONBase64Url: string): string {
  try {
    const jsonString = Buffer.from(clientDataJSONBase64Url, 'base64url').toString('utf8');
    const parsed = JSON.parse(jsonString) as { challenge?: unknown };
    if (typeof parsed.challenge !== 'string' || parsed.challenge.length === 0) {
      throw new BadRequestError('WebAuthn clientDataJSON is missing challenge');
    }
    return parsed.challenge;
  } catch (error) {
    if (error instanceof BadRequestError) {
      throw error;
    }
    throw new BadRequestError('Invalid WebAuthn clientDataJSON encoding');
  }
}

export async function buildWebAuthnRegistrationOptions(params: {
  userId: string;
  userName: string;
  userDisplayName: string;
  excludeCredentials: Array<{
    id: string;
    transports?: string[];
  }>;
}): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return generateRegistrationOptions({
    rpName: webAuthnConfig.rpName,
    rpID: webAuthnConfig.rpID,
    userID: isoUint8Array.fromUTF8String(params.userId),
    userName: params.userName,
    userDisplayName: params.userDisplayName,
    timeout: 60000,
    attestationType: 'none',
    excludeCredentials: params.excludeCredentials.map((cred) => ({
      id: cred.id,
      ...(cred.transports && cred.transports.length > 0 ? { transports: cred.transports } : {}),
    })),
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      residentKey: 'preferred',
      userVerification: 'required',
    },
    preferredAuthenticatorType: 'localDevice',
  });
}

export async function verifyWebAuthnRegistration(params: {
  response: RegistrationResponseJSON;
  expectedChallenge: string;
}): Promise<VerifiedRegistrationResponse> {
  return verifyRegistrationResponse({
    response: params.response,
    expectedChallenge: params.expectedChallenge,
    expectedOrigin: webAuthnConfig.origin,
    expectedRPID: webAuthnConfig.rpID,
    requireUserPresence: true,
    requireUserVerification: true,
  });
}

export async function buildWebAuthnAuthenticationOptions(params: {
  allowCredentials: Array<{
    id: string;
    transports?: string[];
  }>;
}): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({
    rpID: webAuthnConfig.rpID,
    timeout: 60000,
    userVerification: 'required',
    allowCredentials: params.allowCredentials.map((cred) => ({
      id: cred.id,
      ...(cred.transports && cred.transports.length > 0 ? { transports: cred.transports } : {}),
    })),
  });
}

export async function verifyWebAuthnAuthentication(params: {
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  credential: {
    id: string;
    publicKey: Uint8Array;
    counter: number;
    transports?: string[];
  };
}): Promise<VerifiedAuthenticationResponse> {
  return verifyAuthenticationResponse({
    response: params.response,
    expectedChallenge: params.expectedChallenge,
    expectedOrigin: webAuthnConfig.origin,
    expectedRPID: webAuthnConfig.rpID,
    requireUserVerification: true,
    credential: {
      id: params.credential.id,
      publicKey: new Uint8Array(params.credential.publicKey),
      counter: params.credential.counter,
      ...(params.credential.transports && params.credential.transports.length > 0
        ? { transports: params.credential.transports }
        : {}),
    },
  });
}
