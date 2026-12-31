import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign,
} from 'node:crypto';

/**
 * Web Push payload encryption (RFC 8291, `aes128gcm` content coding) and VAPID signing (RFC 8292)
 * on Bun's built-in crypto — no dependency, so a self-hosted server owes nothing to a package.
 * The derivation follows the RFC's worked example exactly (HKDF steps in §3.3/Appendix A); the
 * unit test asserts the RFC's own vector byte for byte.
 */

const RECORD_SIZE = 4096;

function hmacSha256(key: Uint8Array, data: Uint8Array): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

/** HKDF-Expand with a single block — every derivation here needs at most 32 bytes. */
function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Buffer {
  return hmacSha256(prk, Buffer.concat([Buffer.from(info), Buffer.from([0x01])])).subarray(
    0,
    length,
  );
}

function base64urlDecode(value: string): Buffer {
  return Buffer.from(value, 'base64url');
}

export interface WebPushEncryptionInput {
  /** The subscription's `p256dh` (base64url, 65-byte uncompressed point). */
  uaPublicKey: string;
  /** The subscription's `auth` secret (base64url). */
  authSecret: string;
  plaintext: Uint8Array;
  /** Test seam: the ephemeral private key (base64url, 32 bytes). Random when absent. */
  ephemeralPrivateKey?: string;
  /** Test seam: the salt (base64url, 16 bytes). Random when absent. */
  salt?: string;
}

/**
 * Encrypts one wake for one subscription. Returns the `aes128gcm` body:
 * `salt || recordSize || keyLength || serverPublicKey || ciphertext`, ready to POST as-is.
 */
export function encryptWebPushPayload(input: WebPushEncryptionInput): Buffer {
  const uaPublic = base64urlDecode(input.uaPublicKey);
  const authSecret = base64urlDecode(input.authSecret);
  const salt = input.salt ? base64urlDecode(input.salt) : randomBytes(16);

  const ecdh = createECDH('prime256v1');
  if (input.ephemeralPrivateKey) ecdh.setPrivateKey(base64urlDecode(input.ephemeralPrivateKey));
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(null, 'uncompressed');
  const sharedSecret = ecdh.computeSecret(uaPublic);

  // RFC 8291 §3.3: combine the ECDH secret with the auth secret, then derive CEK and nonce.
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info', 'utf8'),
    Buffer.from([0x00]),
    uaPublic,
    asPublic,
  ]);
  const prkKey = hmacSha256(authSecret, sharedSecret);
  const ikm = hkdfExpand(prkKey, keyInfo, 32);
  const prk = hmacSha256(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);

  // RFC 8188 single record: plaintext || 0x02 (final-record delimiter), padded to the record size.
  // A wake is a few dozen bytes; anything near the record size is a caller bug, refused loudly.
  if (input.plaintext.length > RECORD_SIZE - 17) {
    throw new Error('Web Push payload exceeds a single aes128gcm record.');
  }
  // No zero padding to the record size: the RFC example emits plaintext + delimiter only, and a
  // wake gains nothing from a 4 KiB body. The header still advertises the full record size.
  const padded = Buffer.concat([Buffer.from(input.plaintext), Buffer.from([0x02])]);

  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);

  return Buffer.concat([header, aes128gcmEncrypt(cek, nonce, padded)]);
}

function aes128gcmEncrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array): Buffer {
  const cipher = createCipheriv('aes-128-gcm', Buffer.from(key), Buffer.from(nonce));
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

/** The sender's public key in the base64url form subscription and VAPID headers expect. */
export function vapidPublicKeyOf(privateKeyBase64url: string): string {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(base64urlDecode(privateKeyBase64url));
  return ecdh.getPublicKey(null, 'uncompressed').toString('base64url');
}

function base64urlOf(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

/**
 * The `Authorization: vapid t=<jwt>, k=<public key>` header value (RFC 8292): an ES256 JWT over
 * `{ aud: endpoint origin, exp, sub }` signed with the server's VAPID private key (base64url).
 */
export function vapidAuthorization(input: {
  endpoint: string;
  publicKey: string;
  privateKey: string;
  subject: string;
  nowSeconds: number;
}): string {
  const audience = new URL(input.endpoint).origin;
  const header = base64urlOf(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = base64urlOf(
    JSON.stringify({ aud: audience, exp: input.nowSeconds + 12 * 3600, sub: input.subject }),
  );
  const signingInput = `${header}.${payload}`;
  const d = base64urlDecode(input.privateKey);
  const publicBytes = base64urlDecode(input.publicKey);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    d: d.toString('base64url'),
    x: publicBytes.subarray(1, 33).toString('base64url'),
    y: publicBytes.subarray(33, 65).toString('base64url'),
  };
  const key = createPrivateKey({ key: jwk, format: 'jwk' });
  const signature = sign('sha256', Buffer.from(signingInput), {
    key,
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${signingInput}.${signature.toString('base64url')}, k=${input.publicKey}`;
}
