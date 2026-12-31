// WebCrypto wrappers: Ed25519 signatures, X25519 sealed boxes, password encryption.
// All keys and binary values cross module boundaries as base64url strings.

import { b64url, fromB64url, utf8, concatBytes, randomBytes, isB64url } from './encoding.js';

const subtle = globalThis.crypto.subtle;
const ED25519 = { name: 'Ed25519' };
const X25519 = { name: 'X25519' };

export const PUBLIC_KEY_LENGTH = 43; // 32 bytes as base64url
export const SIGNATURE_LENGTH = 86; // 64 bytes as base64url
export const HASH_LENGTH = 43; // SHA-256 as base64url
export const MAX_RECIPIENTS = 8;

/** True if this runtime supports Ed25519 and X25519 in WebCrypto. */
export async function isSupported() {
  try {
    await subtle.generateKey(ED25519, false, ['sign', 'verify']);
    await subtle.generateKey(X25519, false, ['deriveBits']);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- keys

// Keys are extractable so the identity can be backed up (milestone 4).
export const generateSigningKeyPair = () => subtle.generateKey(ED25519, true, ['sign', 'verify']);
export const generateEncryptionKeyPair = () => subtle.generateKey(X25519, true, ['deriveBits']);

export async function exportPublicKey(key) {
  return b64url(await subtle.exportKey('raw', key));
}

const exportHalves = async (privateKey) => {
  const { d, x } = await subtle.exportKey('jwk', privateKey);
  return { d, x };
};

/**
 * Both keypairs of an identity as { signing: { d, x }, encryption: { d, x } }:
 * the private (d) and public (x) halves as base64url, as in a JWK. For backups.
 */
export async function exportKeyPairs({ signing, encryption }) {
  return { signing: await exportHalves(signing.privateKey), encryption: await exportHalves(encryption.privateKey) };
}

/** The X25519 keypair alone as { d, x }: a new device of the identity gets it when linked (DESIGN.md §3.2). */
export const exportEncryptionKeyPair = (pair) => exportHalves(pair.privateKey);

const jwk = (crv, { d, x }, withPrivate) => ({ kty: 'OKP', crv, x, ...(withPrivate && { d }) });
const checkHalves = (half) => {
  if (!isB64url(half?.d, PUBLIC_KEY_LENGTH) || !isB64url(half?.x, PUBLIC_KEY_LENGTH)) throw new Error('malformed key');
};

async function importSigningPair(half) {
  checkHalves(half);
  const pair = {
    privateKey: await subtle.importKey('jwk', jwk('Ed25519', half, true), ED25519, true, ['sign']),
    publicKey: await subtle.importKey('jwk', jwk('Ed25519', half, false), ED25519, true, ['verify']),
  };
  // WebCrypto does not promise to check that d and x belong together; a
  // mismatch would sign messages nobody can verify, or miss our own DMs.
  const probe = randomBytes(32);
  const sig = await subtle.sign(ED25519, pair.privateKey, probe);
  if (!(await subtle.verify(ED25519, pair.publicKey, sig, probe))) throw new Error('signing keys do not match');
  return pair;
}

/** The inverse of exportEncryptionKeyPair. Throws if malformed or if the halves don't belong together. */
export async function importEncryptionKeyPair(half) {
  checkHalves(half);
  const pair = {
    privateKey: await subtle.importKey('jwk', jwk('X25519', half, true), X25519, true, ['deriveBits']),
    publicKey: await subtle.importKey('jwk', jwk('X25519', half, false), X25519, true, []),
  };
  const other = await subtle.generateKey(X25519, false, ['deriveBits']);
  const ours = await subtle.deriveBits({ name: 'X25519', public: other.publicKey }, pair.privateKey, 256);
  const theirs = await subtle.deriveBits({ name: 'X25519', public: pair.publicKey }, other.privateKey, 256);
  if (b64url(ours) !== b64url(theirs)) throw new Error('encryption keys do not match');
  return pair;
}

/**
 * The inverse of exportKeyPairs: { signing, encryption } CryptoKeyPairs,
 * extractable so they can be backed up again. Throws if a value is malformed
 * or a private key does not belong to its public key.
 */
export async function importKeyPairs({ signing, encryption } = {}) {
  checkHalves(signing);
  checkHalves(encryption);
  return { signing: await importSigningPair(signing), encryption: await importEncryptionKeyPair(encryption) };
}

// ---------------------------------------------------------------- hashing

export async function sha256(bytes) {
  return new Uint8Array(await subtle.digest('SHA-256', bytes));
}

export async function hashB64url(bytes) {
  return b64url(await sha256(bytes));
}

// ---------------------------------------------------------------- signatures

export async function sign(privateKey, bytes) {
  return b64url(await subtle.sign(ED25519, privateKey, bytes));
}

// Importing a public key costs more than verifying, and the same authors
// recur constantly during sync, so imported keys are cached.
const verifyKeyCache = new Map();
const VERIFY_KEY_CACHE_MAX = 2000;

async function importVerifyKey(publicKey) {
  let key = verifyKeyCache.get(publicKey);
  if (!key) {
    key = await subtle.importKey('raw', fromB64url(publicKey), ED25519, false, ['verify']);
    if (verifyKeyCache.size >= VERIFY_KEY_CACHE_MAX) {
      verifyKeyCache.delete(verifyKeyCache.keys().next().value);
    }
    verifyKeyCache.set(publicKey, key);
  }
  return key;
}

/** Never throws: malformed keys or signatures verify as false. */
export async function verify(publicKey, signature, bytes) {
  if (!isB64url(publicKey, PUBLIC_KEY_LENGTH) || !isB64url(signature, SIGNATURE_LENGTH)) return false;
  try {
    return await subtle.verify(ED25519, await importVerifyKey(publicKey), fromB64url(signature), bytes);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- sealed boxes
//
// Multi-recipient encryption with hidden recipients:
//   - a random content key encrypts the payload with AES-256-GCM;
//   - for each recipient, an ephemeral X25519 key agreement + HKDF-SHA256
//     derives a key that wraps the content key (AES-256-GCM);
//   - entries carry no recipient ids and are shuffled; recipients find their
//     entry by trial decryption.
//
// Box: { iv, ct, keys: [{ epk, iv, wk }] }, all base64url.

const SEAL_INFO = utf8('p2p-social/v1/seal');

async function deriveWrappingKey(sharedSecret, ephemeralPublicRaw, recipientPublicRaw) {
  const ikm = await subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: concatBytes(ephemeralPublicRaw, recipientPublicRaw), info: SEAL_INFO },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/**
 * Encrypt `plaintext` (Uint8Array) for X25519 public keys (base64url).
 * Include the sender's own key to let them read what they sent.
 */
export async function seal(recipientPublicKeys, plaintext) {
  const recipients = [...new Set(recipientPublicKeys)];
  if (recipients.length < 1 || recipients.length > MAX_RECIPIENTS) {
    throw new RangeError(`a sealed box needs 1 to ${MAX_RECIPIENTS} recipients`);
  }
  const contentKeyRaw = randomBytes(32);
  const contentKey = await subtle.importKey('raw', contentKeyRaw, 'AES-GCM', false, ['encrypt']);
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, contentKey, plaintext);

  const keys = [];
  for (const recipient of recipients) {
    const recipientRaw = fromB64url(recipient);
    const recipientKey = await subtle.importKey('raw', recipientRaw, X25519, false, []);
    const ephemeral = await subtle.generateKey(X25519, true, ['deriveBits']);
    const ephemeralRaw = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey));
    const shared = await subtle.deriveBits({ name: 'X25519', public: recipientKey }, ephemeral.privateKey, 256);
    const wrappingKey = await deriveWrappingKey(shared, ephemeralRaw, recipientRaw);
    const wrapIv = randomBytes(12);
    const wk = await subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, wrappingKey, contentKeyRaw);
    keys.push({ epk: b64url(ephemeralRaw), iv: b64url(wrapIv), wk: b64url(wk) });
  }
  return { iv: b64url(iv), ct: b64url(ct), keys: shuffle(keys) };
}

/**
 * Try to open a sealed box with our X25519 private key.
 * Returns the plaintext (Uint8Array), or null if it isn't addressed to us.
 */
export async function open(privateKey, publicKey, box) {
  if (!Array.isArray(box?.keys)) return null;
  const ownRaw = fromB64url(publicKey);
  for (const entry of box.keys) {
    let contentKeyRaw;
    try {
      const ephemeralRaw = fromB64url(entry.epk);
      const ephemeralKey = await subtle.importKey('raw', ephemeralRaw, X25519, false, []);
      const shared = await subtle.deriveBits({ name: 'X25519', public: ephemeralKey }, privateKey, 256);
      const wrappingKey = await deriveWrappingKey(shared, ephemeralRaw, ownRaw);
      contentKeyRaw = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(entry.iv) }, wrappingKey, fromB64url(entry.wk));
    } catch {
      continue; // not our entry
    }
    // Our entry unwrapped. A payload that fails now is corrupt: stop trying.
    try {
      const contentKey = await subtle.importKey('raw', contentKeyRaw, 'AES-GCM', false, ['decrypt']);
      return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(box.iv) }, contentKey, fromB64url(box.ct)));
    } catch {
      return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------- ratchet primitives
//
// What a Double Ratchet needs beyond the sealed box above (docs/MESSAGING.md
// §4): raw X25519 agreements, HKDF, HMAC and AES-GCM with additional data, all
// over bytes rather than CryptoKey objects, because ratchet state is stored and
// reloaded rather than held open. Every value crossing the boundary is
// base64url or Uint8Array; nothing here keeps a key alive.

/** A fresh X25519 keypair as { d, x } base64url halves, as in a JWK. */
export async function generateX25519() {
  return exportHalves((await subtle.generateKey(X25519, true, ['deriveBits'])).privateKey);
}

const x25519Private = (half) => {
  checkHalves(half);
  return subtle.importKey('jwk', jwk('X25519', half, true), X25519, false, ['deriveBits']);
};

/** The X25519 agreement between our private half ({ d, x }) and their public key: 32 bytes. */
export async function agree(ourHalf, theirPublicKey) {
  if (!isB64url(theirPublicKey, PUBLIC_KEY_LENGTH)) throw new Error('malformed public key');
  const theirs = await subtle.importKey('raw', fromB64url(theirPublicKey), X25519, false, []);
  return new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: theirs }, await x25519Private(ourHalf), 256));
}

/** HKDF-SHA256 as raw bytes: the only key schedule the ratchet uses. */
export async function hkdf(ikm, salt, info, bytes) {
  const base = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, base, bytes * 8));
}

/**
 * An HMAC-SHA256 key, imported once for several signatures under it. Importing
 * is a call into WebCrypto like any other, so code that signs twice with one
 * key imports it once (see chainStep, which the ratchet runs per message).
 */
export const hmacKeyFor = (keyBytes) => subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

/** HMAC-SHA256 over `bytes` under a key from hmacKeyFor. */
export const hmacWith = async (key, bytes) => new Uint8Array(await subtle.sign('HMAC', key, bytes));


/**
 * AES-256-GCM with additional authenticated data, under a raw 32-byte key.
 * Nonces are derived, never random (docs/MESSAGING.md §4.4), so there is no
 * nonce to carry and no way to reuse one.
 */
export async function gcmEncrypt(keyBytes, nonce, plaintext, additionalData) {
  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  return new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData }, key, plaintext));
}

/** Inverse of gcmEncrypt. Throws if the key, the nonce or the additional data is wrong. */
export async function gcmDecrypt(keyBytes, nonce, ciphertext, additionalData) {
  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData }, key, ciphertext));
}

// ---------------------------------------------------------------- content keys
//
// A random AES-256-GCM key for bytes whose key travels inside something that
// is already encrypted: a DM's attachments (docs/MESSAGING.md §8), where the
// key sits in the sealed payload and the blob itself is ciphertext. The nonce
// is prepended to the ciphertext, so the blob carries everything but the key.

export const CONTENT_KEY_LENGTH = 43; // 32 bytes as base64url
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

/** Bytes encryptBytes adds to a plaintext: the nonce in front and the tag at the end. */
export const ENCRYPTED_OVERHEAD = IV_BYTES + GCM_TAG_BYTES;

export const randomContentKey = () => b64url(randomBytes(32));

function contentKey(key, usages) {
  if (!isB64url(key, CONTENT_KEY_LENGTH)) throw new Error('malformed content key');
  return subtle.importKey('raw', fromB64url(key), 'AES-GCM', false, usages);
}

/** Encrypt bytes under a content key, as one value: nonce ‖ ciphertext. */
export async function encryptBytes(key, plaintext) {
  const iv = randomBytes(IV_BYTES);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, await contentKey(key, ['encrypt']), plaintext);
  return concatBytes(iv, new Uint8Array(ct));
}

/** Inverse of encryptBytes. Throws if the key is wrong or a single byte changed. */
export async function decryptBytes(key, bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length <= ENCRYPTED_OVERHEAD) throw new Error('malformed encrypted data');
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, IV_BYTES) },
    await contentKey(key, ['decrypt']),
    bytes.subarray(IV_BYTES),
  );
  return new Uint8Array(plain);
}

// ---------------------------------------------------------------- shared-secret encryption

/**
 * An AES-256-GCM key derived with HKDF-SHA256 from a secret that is already
 * hard to guess (not a password: there is no work factor).
 */
export async function secretKey(secret, salt, info) {
  const ikm = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Encrypt bytes under an AES-GCM key: { iv, ct } as base64url. */
export async function encryptWithKey(key, plaintext) {
  const iv = randomBytes(12);
  return { iv: b64url(iv), ct: b64url(await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)) };
}

/** Inverse of encryptWithKey. Throws if the key is wrong or the box was tampered with. */
export async function decryptWithKey(key, box) {
  if (!isB64url(box?.iv, 16) || !isB64url(box?.ct)) throw new Error('malformed encrypted data');
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(box.iv) }, key, fromB64url(box.ct)));
}

// ---------------------------------------------------------------- password encryption

export const PBKDF2_ITERATIONS = 600_000;
const PBKDF2_MAX_ITERATIONS = 10_000_000;

async function passwordKey(password, salt, iterations) {
  const base = await subtle.importKey('raw', utf8(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypt bytes under a password, keeping the ciphertext binary (for large
 * payloads such as backups): { params: { kdf, iterations, salt, iv }, ct }.
 */
export async function encryptBytesWithPassword(password, plaintext, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await passwordKey(password, salt, iterations);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  return { params: { kdf: 'PBKDF2-SHA256', iterations, salt: b64url(salt), iv: b64url(iv) }, ct };
}

/** Inverse of encryptBytesWithPassword. Throws if the password is wrong or anything was tampered with. */
export async function decryptBytesWithPassword(password, params, ct) {
  if (
    params?.kdf !== 'PBKDF2-SHA256' ||
    !Number.isSafeInteger(params.iterations) ||
    params.iterations < 1 ||
    params.iterations > PBKDF2_MAX_ITERATIONS ||
    !isB64url(params.salt) ||
    !isB64url(params.iv)
  ) {
    throw new Error('unsupported or malformed encrypted data');
  }
  const key = await passwordKey(password, fromB64url(params.salt), params.iterations);
  try {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(params.iv) }, key, ct));
  } catch {
    throw new Error('wrong password or corrupted data');
  }
}

/** As encryptBytesWithPassword, in one JSON-friendly box: { kdf, iterations, salt, iv, ct }. */
export async function encryptWithPassword(password, plaintext, iterations = PBKDF2_ITERATIONS) {
  const { params, ct } = await encryptBytesWithPassword(password, plaintext, iterations);
  return { ...params, ct: b64url(ct) };
}

/** Throws if the password is wrong or the box was tampered with. */
export async function decryptWithPassword(password, box) {
  if (!isB64url(box?.ct)) throw new Error('unsupported or malformed encrypted data');
  return decryptBytesWithPassword(password, box, fromB64url(box.ct));
}
