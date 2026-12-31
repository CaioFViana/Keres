import { describe, expect, it, vi } from 'vitest';
import { UnifiedPushSender, WebPushSender } from '@/services/notifications/PushSender';
import {
  encryptWebPushPayload,
  vapidAuthorization,
  vapidPublicKeyOf,
} from '@/services/notifications/WebPushEncryption';
import type { StoredPushSubscription } from '@/services/notifications/PushSubscriptionService';

/**
 * The RFC 8291 §5/Appendix A worked example, byte for byte: fixed ephemeral sender key and salt
 * must produce the RFC's header and ciphertext for its plaintext.
 */
const RFC = {
  plaintextB64: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPublic:
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  header:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

describe('encryptWebPushPayload', () => {
  it('matches the RFC 8291 example byte for byte', () => {
    const body = encryptWebPushPayload({
      uaPublicKey: RFC.uaPublic,
      authSecret: RFC.auth,
      plaintext: Buffer.from(RFC.plaintextB64, 'base64url'),
      ephemeralPrivateKey: RFC.asPrivate,
      salt: RFC.salt,
    });
    const expected = Buffer.concat([
      Buffer.from(RFC.header, 'base64url'),
      Buffer.from(RFC.ciphertext, 'base64url'),
    ]);
    expect(body).toEqual(expected);
  });

  it('refuses a payload larger than one record', () => {
    expect(() =>
      encryptWebPushPayload({
        uaPublicKey: RFC.uaPublic,
        authSecret: RFC.auth,
        plaintext: Buffer.alloc(4096),
      }),
    ).toThrow(/single aes128gcm record/);
  });

  it('derives the public key matching a private scalar', () => {
    expect(vapidPublicKeyOf(RFC.asPrivate)).toBe(RFC.asPublic);
  });
});

describe('vapidAuthorization', () => {
  it('signs a JWT addressed to the endpoint origin with the contact subject', () => {
    const authorization = vapidAuthorization({
      endpoint: 'https://push.example/subscriptions/abc?x=1',
      publicKey: RFC.asPublic,
      privateKey: RFC.asPrivate,
      subject: 'mailto:admin@example.com',
      nowSeconds: 1_700_000_000,
    });
    expect(authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    const jwt = authorization.slice('vapid t='.length).split(',')[0];
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    expect(payload.aud).toBe('https://push.example');
    expect(payload.sub).toBe('mailto:admin@example.com');
    expect(payload.exp).toBe(1_700_000_000 + 12 * 3600);
    expect(authorization).toContain(RFC.asPublic);
  });
});

const webSubscription: StoredPushSubscription = {
  endpoint: 'https://push.example/subscriptions/abc',
  kind: 'web-vapid',
  p256dh: RFC.uaPublic,
  auth: RFC.auth,
};

describe('WebPushSender', () => {
  it('posts the encrypted wake with VAPID and aes128gcm headers', async () => {
    const fetchFn = vi.fn<(url: string, init: RequestInit) => Promise<{ status: number }>>(
      async () => ({ status: 201 }),
    );
    const sender = new WebPushSender(
      { publicKey: RFC.asPublic, privateKey: RFC.asPrivate, subject: 'mailto:a@example.com' },
      fetchFn,
      () => 1_700_000_000,
    );

    await expect(sender.send(webSubscription, { v: 1, serverId: 'srv-1' })).resolves.toBe('sent');
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(webSubscription.endpoint);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toContain('vapid t=');
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(headers['Content-Type']).toBe('application/json');
    expect(init.body).toBeInstanceOf(Uint8Array);
    // The payload is encrypted: the wake JSON must not appear in plain text.
    expect(Buffer.from(init.body as Uint8Array).toString('utf8')).not.toContain('srv-1');
  });

  it('reports gone on 410 and failed on other statuses and missing keys', async () => {
    const gone = new WebPushSender(
      { publicKey: RFC.asPublic, privateKey: RFC.asPrivate, subject: 'mailto:a@example.com' },
      vi.fn(async () => ({ status: 410 })),
    );
    await expect(gone.send(webSubscription, { v: 1, serverId: 's' })).resolves.toBe('gone');

    const broken = new WebPushSender(
      { publicKey: RFC.asPublic, privateKey: RFC.asPrivate, subject: 'mailto:a@example.com' },
      vi.fn(async () => ({ status: 500 })),
    );
    await expect(broken.send(webSubscription, { v: 1, serverId: 's' })).resolves.toBe('failed');
    await expect(
      broken.send({ ...webSubscription, p256dh: null }, { v: 1, serverId: 's' }),
    ).resolves.toBe('failed');
  });
});

describe('UnifiedPushSender', () => {
  it('posts the content-free wake JSON to the distributor endpoint', async () => {
    const fetchFn = vi.fn<(url: string, init: RequestInit) => Promise<{ status: number }>>(
      async () => ({ status: 200 }),
    );
    const sender = new UnifiedPushSender(fetchFn);
    const outcome = await sender.send(
      { endpoint: 'https://ntfy.example/up123', kind: 'unifiedpush', p256dh: null, auth: null },
      { v: 1, serverId: 'srv-1' },
    );
    expect(outcome).toBe('sent');
    expect(JSON.parse(fetchFn.mock.calls[0][1].body as string)).toEqual({
      v: 1,
      serverId: 'srv-1',
    });
  });
});
