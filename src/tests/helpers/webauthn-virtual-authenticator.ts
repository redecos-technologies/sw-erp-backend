import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoCBOR } from '@simplewebauthn/server/helpers';

function sha256(data: string | Uint8Array): Buffer {
  return createHash('sha256').update(data).digest();
}

export class VirtualPlatformAuthenticator {
  public readonly credentialIdBytes: Buffer;
  public readonly credentialId: string;
  public readonly privateKey: KeyObject;
  public readonly cosePublicKey: Uint8Array;
  public counter = 0;

  constructor() {
    this.credentialIdBytes = randomBytes(16);
    this.credentialId = this.credentialIdBytes.toString('base64url');

    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;

    const jwk = publicKey.export({ format: 'jwk' }) as { x?: string; y?: string };
    if (!jwk.x || !jwk.y) {
      throw new Error('Failed to export P-256 JWK coordinates');
    }

    const xBytes = Buffer.from(jwk.x, 'base64url');
    const yBytes = Buffer.from(jwk.y, 'base64url');

    // COSE EC2 ES256 key map per RFC 8152 & WebAuthn spec
      type CborValue = Parameters < typeof isoCBOR.encode > [0];
    const coseMap = new Map<number, CborValue>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, new Uint8Array(xBytes)],
      [-3, new Uint8Array(yBytes)],
    ]);
    this.cosePublicKey = isoCBOR.encode(coseMap);
  }

  public createRegistrationResponse(
    options: PublicKeyCredentialCreationOptionsJSON,
    origin: string,
    overrides?: { challenge?: string; initialCounter?: number },
  ): RegistrationResponseJSON {
    const rpId = options.rp.id ?? 'localhost';
    const rpIdHash = sha256(rpId);
    const flags = Buffer.from([0x45]); // UP (0x01) + UV (0x04) + AT (0x40)
    const signCount = Buffer.alloc(4);
    const initCounter = overrides?.initialCounter ?? this.counter;
    signCount.writeUInt32BE(initCounter, 0);

    const aaguid = Buffer.alloc(16, 0);
    const credIdLen = Buffer.alloc(2);
    credIdLen.writeUInt16BE(this.credentialIdBytes.length, 0);

    const authData = Buffer.concat([
      rpIdHash,
      flags,
      signCount,
      aaguid,
      credIdLen,
      this.credentialIdBytes,
      Buffer.from(this.cosePublicKey),
    ]);

    type CborValue = Parameters<typeof isoCBOR.encode>[0];
    const attObj = isoCBOR.encode(
        new Map<string, CborValue>([
          ['fmt', 'none'],
          ['attStmt', new Map<string, CborValue>()],
          ['authData', new Uint8Array(authData)],
        ]),
    );

    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: overrides?.challenge ?? options.challenge,
        origin,
        crossOrigin: false,
      }),
      'utf8',
    ).toString('base64url');

    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON,
        attestationObject: Buffer.from(attObj).toString('base64url'),
        transports: ['internal'],
      },
    };
  }

  public createAuthenticationResponse(
    options: PublicKeyCredentialRequestOptionsJSON,
    origin: string,
    overrides?: {
      challenge?: string;
      counter?: number;
      tamperSignature?: boolean;
      rpId?: string;
    },
  ): AuthenticationResponseJSON {
    const rpId = overrides?.rpId ?? options.rpId ?? 'localhost';
    const nextCounter = overrides?.counter ?? ++this.counter;
    const rpIdHash = sha256(rpId);
    const flags = Buffer.from([0x05]); // UP (0x01) + UV (0x04)
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(nextCounter, 0);

    const authData = Buffer.concat([rpIdHash, flags, signCount]);
    const clientDataBytes = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: overrides?.challenge ?? options.challenge,
        origin,
        crossOrigin: false,
      }),
      'utf8',
    );
    const clientDataHash = sha256(clientDataBytes);
    const signatureBase = Buffer.concat([authData, clientDataHash]);
    const signature = sign('sha256', signatureBase, this.privateKey);

    if (overrides?.tamperSignature && signature.length > 4) {
      signature[4] = (signature[4] ?? 0) ^ 0xff;
    }

    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: clientDataBytes.toString('base64url'),
        authenticatorData: authData.toString('base64url'),
        signature: signature.toString('base64url'),
      },
    };
  }
}
