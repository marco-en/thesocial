// Web Push, the sending half (docs/NOTIFICATIONS.md §5.2): the bytes that go
// in the body of the POST, and the credentials that go in its headers.
//
// This file is a function over bytes and nothing else. It opens no database,
// holds no state, knows no person, and does not call `fetch` — the service
// above it does all of that (push-outbox.js). Everything here is WebCrypto,
// because everything here is a standard:
//
//   - **RFC 8291**, Web Push encryption: an ECDH agreement on P-256 between an
//     ephemeral key of ours and the key the subscription published, combined
//     with the subscription's `auth` secret, derives the key the payload is
//     encrypted under. The result is the `aes128gcm` content coding of
//     **RFC 8188**: a header carrying the salt, the record size and our public
//     key, then one AES-128-GCM record.
//   - **RFC 8292**, VAPID: an ES256 JWT naming the push service as its
//     audience, sent beside the key that signed it.
//
// Two of those are the reason this is testable at all: both RFCs publish
// worked examples, so `test/push.test.js` checks this against *their* numbers
// rather than against ours (§9, unit 5.2). The salt and the ephemeral keypair
// are therefore parameters with random defaults, not hidden locals — a
// cryptographic function whose output cannot be reproduced cannot be checked
// against a vector.
//
// What is deliberately **not** here: any notion of who may push to whom, when,
// or how often. A key that makes somebody's phone buzz is a dangerous thing to
// hold, and the rules about it are worth reading in one place rather than
// finding spread through a crypto module (push-outbox.js, §5.4).

import { b64url, concatBytes, fromB64url, randomBytes, utf8 } from './encoding.js';
import { hkdf } from './crypto.js';

const subtle = globalThis.crypto.subtle;
const P256 = { name: 'ECDH', namedCurve: 'P-256' };
const ES256 = { name: 'ECDSA', namedCurve: 'P-256' };

/** An uncompressed P-256 point: 0x04 and the two coordinates. 65 bytes. */
export const P256_POINT_BYTES = 65;
/** The subscription's `auth` secret, as the Push API hands it over. */
export const AUTH_SECRET_BYTES = 16;

/**
 * The record size in the `aes128gcm` header. The payload is one record and the
 * push services cap a body at 4096 bytes, so this is both the maximum and the
 * only value we ever send.
 */
export const RECORD_SIZE = 4096;

/**
 * Every push is padded to the same plaintext length (§5.9). The push service
 * sees a POST of a fixed size whatever happened, so the one thing the
 * ciphertext could otherwise have leaked — roughly which kind of notice this
 * is, by how much JSON it took — is not there to read.
 *
 * 400 bytes is comfortably more than the largest payload of §5.5 (two 43-
 * character ids, a kind and a timestamp come to about 120) and comfortably
 * less than the 3993 bytes a 4096-byte record leaves after the delimiter, the
 * header and the tag.
 */
export const PUSH_PAD_BYTES = 400;

/** How far ahead a VAPID token is dated. RFC 8292 §2 allows at most 24 hours. */
export const VAPID_LIFETIME_MS = 12 * 60 * 60 * 1000;

/**
 * What `sub` claims. RFC 8292 §2.1 wants a `mailto:` or an `https:` URL that
 * a push service operator could use to get in touch about abuse — which
 * assumes an application server with an operator, and there is none here: the
 * sender is a peer's browser (§5.2). The project's own page is the honest
 * answer, and it is the same for everybody, so it identifies the application
 * and never the person. Nothing about them travels in a header.
 */
export const VAPID_SUBJECT = 'https://github.com/marco-en/p2p_social';

// ---------------------------------------------------------------- RFC 8188 / 8291
//
// The info strings are fixed and have no variable part except in `key_info`,
// where the two public keys are what bind the derived key to this pair of
// subscriptions and nobody else's.

// Each is the `info` of an HKDF-Expand and stops where the RFC's own listing
// of it stops: WebCrypto appends the 0x01 counter byte itself, and a copy of
// it here would derive a key no push service agrees with.
const KEY_INFO_PREFIX = utf8('WebPush: info\0');
const CEK_INFO = utf8('Content-Encoding: aes128gcm\0');
const NONCE_INFO = utf8('Content-Encoding: nonce\0');

/** A fresh P-256 keypair for one push, as the ephemeral "application server" key. */
export const generateP256 = () => subtle.generateKey(P256, true, ['deriveBits']);

const rawOf = async (key) => new Uint8Array(await subtle.exportKey('raw', key));

/**
 * The 32-byte ECDH agreement between our private key and the subscription's
 * public key, which RFC 8291 §3.1 calls `ecdh_secret`.
 */
async function agreeP256(privateKey, publicRaw) {
  const theirs = await subtle.importKey('raw', publicRaw, P256, false, []);
  return new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: theirs }, privateKey, 256));
}

/**
 * The content encryption key and nonce for one push (RFC 8291 §3.3, §3.4).
 *
 * Two HKDFs, and the first is the one that matters: `auth_secret` is its salt
 * and the ECDH agreement its input, so a sender that holds the endpoint but
 * not the `auth` secret derives nothing. That is what makes the subscription —
 * endpoint, key and secret together — the thing that has to stay private, and
 * why §5.3 calls the whole of it a wake key.
 *
 * `uaPublic` and `asPublic` are the two subscriptions' keys in the order
 * `key_info` fixes them, which never changes; `privateKey` and `peerPublic`
 * are whichever half of that pair the caller happens to be holding. A sender
 * holds the application server's private key and gives no `peerPublic`; a
 * receiver holds the user agent's and passes `peerPublic: asPublic`. Both
 * derive the same key, which is the point of a key agreement and worth being
 * able to show in a test.
 *
 * Exported because the RFC publishes every one of these intermediate values,
 * and a test that can only check the final ciphertext learns nothing about
 * *where* it went wrong.
 */
export async function pushKeys({ uaPublic, authSecret, asPublic, privateKey, peerPublic = uaPublic, salt }) {
  const ecdhSecret = await agreeP256(privateKey, peerPublic);
  const keyInfo = concatBytes(KEY_INFO_PREFIX, uaPublic, asPublic);
  // HKDF with `auth_secret` as the salt and `key_info` as the info: RFC 8291's
  // PRK_key and its expansion to IKM, which WebCrypto does in one step.
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);
  return {
    ecdhSecret,
    ikm,
    cek: await hkdf(ikm, salt, CEK_INFO, 16),
    nonce: await hkdf(ikm, salt, NONCE_INFO, 12),
  };
}

/**
 * The `aes128gcm` header of RFC 8188 §2.1: the salt, the record size as a
 * 32-bit big-endian number, the length of the key id, and the key id — which
 * for Web Push is the sender's own public key (RFC 8291 §4).
 */
function header(salt, keyId) {
  const out = new Uint8Array(16 + 4 + 1 + keyId.length);
  out.set(salt, 0);
  new DataView(out.buffer).setUint32(16, RECORD_SIZE, false);
  out[20] = keyId.length;
  out.set(keyId, 21);
  return out;
}

/**
 * The record RFC 8188 encrypts: the plaintext, the delimiter that says this
 * record is the last one (0x02), and zeros out to `padTo`.
 *
 * The padding is inside the encryption, which is the only place it is worth
 * anything: a push service counting bytes sees one length for every push
 * (§5.9). A plaintext longer than `padTo` is not truncated and not refused
 * here — it simply gets no padding, because a padding function is the wrong
 * place to decide that a message is too long. `encryptPush` refuses it.
 */
export function padRecord(plaintext, padTo) {
  const out = new Uint8Array(Math.max(plaintext.length + 1, padTo));
  out.set(plaintext, 0);
  out[plaintext.length] = 0x02;
  return out;
}

/**
 * The body of the POST: an `aes128gcm` message holding `plaintext`, encrypted
 * to a subscription's keys.
 *
 * `salt` and `keyPair` default to fresh random values and are parameters only
 * so that the RFC's example can be reproduced exactly (see the note at the
 * top). Nothing in the app passes them.
 *
 * @param {object} options
 * @param {Uint8Array} options.p256dh     the subscription's public key, 65 bytes
 * @param {Uint8Array} options.auth       the subscription's auth secret, 16 bytes
 * @param {Uint8Array} options.plaintext  what to encrypt
 * @param {number}  [options.padTo]       the padded plaintext length (§5.9)
 * @param {Uint8Array} [options.salt]     16 bytes
 * @param {CryptoKeyPair} [options.keyPair]  the ephemeral P-256 keypair
 * @returns {Promise<Uint8Array>}
 */
export async function encryptPush({ p256dh, auth, plaintext, padTo = PUSH_PAD_BYTES, salt = randomBytes(16), keyPair }) {
  if (p256dh?.length !== P256_POINT_BYTES) throw new Error('malformed subscription key');
  if (auth?.length !== AUTH_SECRET_BYTES) throw new Error('malformed auth secret');
  if (salt.length !== 16) throw new Error('a salt is 16 bytes');
  const pair = keyPair ?? (await generateP256());
  const asPublic = await rawOf(pair.publicKey);
  const record = padRecord(plaintext, padTo);
  // The header, the AES-GCM tag and the record together have to fit one record.
  if (record.length + 16 + 21 + asPublic.length > RECORD_SIZE) throw new RangeError('push payload too long');

  const { cek, nonce } = await pushKeys({ uaPublic: p256dh, authSecret: auth, asPublic, privateKey: pair.privateKey, salt });
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, record));
  return concatBytes(header(salt, asPublic), ciphertext);
}

// ---------------------------------------------------------------- RFC 8292 (VAPID)
//
// The keypair here is the *user's own*, and both halves of it travel in a wake
// key (§5.3). That reads wrong at first and is right: the push service checks
// the JWT against the key the subscription was made with, so everyone who may
// push must be able to sign, and a key everyone holds is not a secret. VAPID
// identifies the application to the push service for abuse handling; what
// protects the person is that the endpoint is private.

const JWT_HEADER = b64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));

/**
 * A fresh VAPID keypair as `{ pub, priv }`, both base64url: `pub` is the
 * uncompressed point the subscription is made with (`applicationServerKey`),
 * `priv` the JWK `d` value that signs for it.
 *
 * One per device and per subscription, never one compiled into the bundle: a
 * key that a push service rate-limits or blocks then takes one person down
 * rather than everybody at once (§11, decision 3), and that person
 * re-subscribes.
 */
export async function generateVapidKeys() {
  const pair = await subtle.generateKey(ES256, true, ['sign', 'verify']);
  const { d } = await subtle.exportKey('jwk', pair.privateKey);
  return { pub: b64url(await rawOf(pair.publicKey)), priv: d };
}

/**
 * Import a VAPID keypair for signing. The private half alone does not say
 * which public key it belongs to, so both are given and WebCrypto is handed
 * the JWK the two make up.
 */
async function importVapid({ pub, priv }) {
  const raw = fromB64url(pub);
  if (raw.length !== P256_POINT_BYTES || raw[0] !== 0x04) throw new Error('malformed VAPID public key');
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64url(raw.subarray(1, 33)),
    y: b64url(raw.subarray(33, 65)),
    d: priv,
  };
  return subtle.importKey('jwk', jwk, ES256, false, ['sign']);
}

/** The audience of a VAPID token: the origin of the endpoint, and nothing else of it. */
export const audienceOf = (endpoint) => new URL(endpoint).origin;

/**
 * The `Authorization` header value for one push: `vapid t=<jwt>, k=<key>`
 * (RFC 8292 §3).
 *
 * @param {object} options
 * @param {string} options.endpoint  the subscription's endpoint; only its origin is used
 * @param {{pub: string, priv: string}} options.vapid
 * @param {number} [options.now]     injected clock
 * @param {string} [options.subject] the `sub` claim
 */
export async function vapidAuthorization({ endpoint, vapid, now = Date.now(), subject = VAPID_SUBJECT }) {
  const claims = {
    aud: audienceOf(endpoint),
    exp: Math.floor((now + VAPID_LIFETIME_MS) / 1000),
    sub: subject,
  };
  const signingInput = `${JWT_HEADER}.${b64url(utf8(JSON.stringify(claims)))}`;
  const key = await importVapid(vapid);
  // ES256 wants the raw r‖s pair, which is what WebCrypto's ECDSA produces —
  // not the DER sequence an OpenSSL-shaped library would hand back.
  const signature = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(signingInput));
  return `vapid t=${signingInput}.${b64url(new Uint8Array(signature))}, k=${vapid.pub}`;
}

/**
 * Check a VAPID token against the key beside it: true if the signature holds.
 *
 * Nothing in the app verifies a token — the push service does that — but a
 * signer with no verifier can only ever be tested against itself, and RFC 8292
 * publishes a token and its key (§2.4). So this exists for the test, which is
 * the point of it: it is checked against the RFC's token first, and only then
 * against ours.
 */
export async function verifyVapid(authorization, signingInput) {
  const match = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(authorization);
  if (!match) return false;
  const [, token, pub] = match;
  const dot = token.lastIndexOf('.');
  try {
    const key = await subtle.importKey('raw', fromB64url(pub), ES256, false, ['verify']);
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      fromB64url(token.slice(dot + 1)),
      utf8(signingInput ?? token.slice(0, dot)),
    );
  } catch {
    // A key that is not a point, a signature of the wrong length: all of it is
    // "no", never a throw. This is asked about values somebody else wrote.
    return false;
  }
}

/**
 * The parts of the JWT in an `Authorization` value, decoded: `{ header,
 * claims, pub }`, or null if it is not one. For the test and for the probe.
 */
export function readVapid(authorization) {
  const match = /^vapid t=([\w-]+)\.([\w-]+)\.[\w-]+, k=([\w-]+)$/.exec(authorization ?? '');
  if (!match) return null;
  try {
    const json = (part) => JSON.parse(new TextDecoder().decode(fromB64url(part)));
    return { header: json(match[1]), claims: json(match[2]), pub: match[3] };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- one request

/**
 * Everything one push needs on the wire: where it goes, what it carries and
 * the headers RFC 8030 and RFC 8292 ask for. A plain object, so the caller can
 * hand it to `fetch` — or a test can read it without one.
 *
 * `Topic` collapses two pushes about the same thing into one notification at
 * the push service (RFC 8030 §5.4, §5.6). `TTL` is how long the service holds
 * it for a phone that is off; `Urgency: normal` is the default and is sent
 * anyway, because a push that wakes a device is worth being explicit about.
 *
 * @param {object} options
 * @param {{endpoint, p256dh, auth}} options.sub
 * @param {{pub, priv}} options.vapid
 * @param {Uint8Array} options.plaintext
 * @param {string} [options.topic]  at most 32 base64url characters (RFC 8030 §5.4)
 * @param {number} [options.ttl]    seconds
 */
export async function pushRequest({ sub, vapid, plaintext, topic = null, ttl = 86400, now = Date.now(), ...rest }) {
  const body = await encryptPush({
    p256dh: fromB64url(sub.p256dh),
    auth: fromB64url(sub.auth),
    plaintext,
    ...rest,
  });
  const headers = {
    Authorization: await vapidAuthorization({ endpoint: sub.endpoint, vapid, now }),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
    Urgency: 'normal',
  };
  if (topic) headers.Topic = topic;
  return { url: sub.endpoint, method: 'POST', headers, body };
}
