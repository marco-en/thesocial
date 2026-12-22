// Message format: one signed, append-only log per author (see docs/DESIGN.md §4).
//
//   { author, seq, prev, ts, type, body, sig }
//
// sig = Ed25519 over canonicalize({ author, seq, prev, ts, type, body })
// id  = base64url(SHA-256(canonicalize(full signed message)))

import { canonicalize, utf8, isB64url } from './encoding.js';
import { sign, verify, hashB64url, PUBLIC_KEY_LENGTH, SIGNATURE_LENGTH, HASH_LENGTH, MAX_RECIPIENTS } from './crypto.js';

export const MAX_MESSAGE_BYTES = 16 * 1024;
export const MAX_SEQ = 2 ** 31 - 1;

export const LIMITS = Object.freeze({
  nameLength: 64,
  bioLength: 500,
  postLength: 4000,
  sealedCiphertextLength: 12000, // base64url chars
  // Images (docs/DESIGN.md §4.1): the bytes travel as blobs; a post holds references.
  images: 4,
  imageBytes: 350 * 1024, // display version
  zoomBytes: 1024 * 1024, // zoom version
  imageSide: 8192, // px, either side
  thumbLength: 1000, // base64url chars
  altLength: 420,
  // Video (docs/DESIGN.md §4.5): the post names a manifest blob, the manifest
  // names the segments. `ms` and `total` are in the signed post so a reader can
  // refuse a video, and say what it would have cost, without fetching a byte.
  videoMs: 60_000,
  videoBytes: 25 * 1024 * 1024, // init segment and every media segment together
  manifestBytes: 1024 * 1024, // the blob ceiling of §7.2, as zoomBytes is
  // Naming someone in a post (docs/NOTIFICATIONS.md §3.1): a span of the text
  // and the author id it names, about 70 bytes each. A post naming more than
  // eight people is not a post — the reasoning that gave `images: 4`.
  mentions: 8,
  // Key entries in one `chat` body: one per recipient device, plus one per
  // other device of the sender's own (docs/MESSAGING.md §5, §17).
  chatKeys: 32,
});

export const IMAGE_TYPES = Object.freeze(['image/webp', 'image/jpeg']);

// What a manifest's segments may be muxed as (DESIGN.md §4.5). `video/mp4`
// means fragmented MP4: an initialisation segment and fragments that a player
// can concatenate, not an ordinary progressive file.
export const VIDEO_TYPES = Object.freeze(['video/mp4', 'video/webm']);

const MESSAGE_FIELDS = ['author', 'body', 'prev', 'seq', 'sig', 'ts', 'type'];

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * obj is a plain object whose keys are all of `required` plus any of
 * `optional`. Exported for the video manifest (`src/core/videos.js`), which is
 * not a signed message but is read with the same discipline.
 */
export function hasExactKeys(obj, required, optional = []) {
  if (!isPlainObject(obj)) return false;
  return required.every((k) => hasOwn(obj, k)) && Object.keys(obj).every((k) => required.includes(k) || optional.includes(k));
}

const isText = (v, max) => typeof v === 'string' && v.length <= max && v.trim().length > 0;

export const isAuthorId = (v) => isB64url(v, PUBLIC_KEY_LENGTH);
export const isMessageId = (v) => isB64url(v, HASH_LENGTH);

// A reference to another message (DESIGN.md §4.3): its id, plus the log it
// lives in. A message id resolves to nothing on its own — rooms and gossip are
// keyed by author — so the author is what makes the other end findable.
const isRef = (r) => hasExactKeys(r, ['id', 'author']) && isMessageId(r.id) && isAuthorId(r.author);

// What a reply points at: the message it answers and the first post of the
// thread (the same ref for a direct reply to a top-level post). Neither can be
// checked against anything: this device may never hold either message.
const isReplyRefs = (r) => hasExactKeys(r, ['parent', 'root']) && isRef(r.parent) && isRef(r.root);

// AES-GCM nonce: 12 bytes -> 16 chars. Wrapped content key: 32 + 16 tag bytes -> 64 chars.
const isSealedBox = (b) =>
  hasExactKeys(b, ['iv', 'ct', 'keys']) &&
  isB64url(b.iv, 16) &&
  isB64url(b.ct) &&
  b.ct.length >= 22 &&
  b.ct.length <= LIMITS.sealedCiphertextLength &&
  Array.isArray(b.keys) &&
  b.keys.length >= 1 &&
  b.keys.length <= MAX_RECIPIENTS &&
  b.keys.every((k) => hasExactKeys(k, ['epk', 'iv', 'wk']) && isB64url(k.epk, PUBLIC_KEY_LENGTH) && isB64url(k.iv, 16) && isB64url(k.wk, 64));

// A ratcheted frame (docs/MESSAGING.md §5), stage B's envelope: key entries,
// one per recipient device (or one for the whole group, from the sender's
// chain for the epoch), and the payload encrypted once under a content key
// each entry wraps.
//
//   t  lookup tag, 8 bytes, from the chain step: what a receiver matches
//      against its precomputed index instead of trial-decrypting
//   h  the header { dh?, pn, n, e?, g? }, 54-86 bytes, under the header key
//   w  the wrapped content key, 32 + 16 tag bytes
//   c  the padded payload under that content key
//
// Nothing in here is trusted beyond its shape: to everyone but a member of
// the conversation it is opaque bytes.
const CHAT_TAG_LENGTH = 11; // 8 bytes
const CHAT_HEADER_MIN = 72; // 54 bytes
const CHAT_HEADER_MAX = 115; // 86 bytes
const CHAT_WRAPPED_LENGTH = 64; // 32 + 16 tag bytes

const isChatEntry = (e) =>
  hasExactKeys(e, ['t', 'h', 'w']) &&
  isB64url(e.t, CHAT_TAG_LENGTH) &&
  isB64url(e.h) &&
  e.h.length >= CHAT_HEADER_MIN &&
  e.h.length <= CHAT_HEADER_MAX &&
  isB64url(e.w, CHAT_WRAPPED_LENGTH);

const isChatBody = (b) =>
  hasExactKeys(b, ['k', 'c']) &&
  Array.isArray(b.k) &&
  b.k.length >= 1 &&
  b.k.length <= LIMITS.chatKeys &&
  b.k.every(isChatEntry) &&
  // Two entries with one tag would make dispatch ambiguous for the receiver
  // they collide for, and cost nothing to refuse here.
  new Set(b.k.map((e) => e.t)).size === b.k.length &&
  isB64url(b.c) &&
  b.c.length >= 22 &&
  b.c.length <= LIMITS.sealedCiphertextLength;

// A device's messaging keys (docs/MESSAGING.md §4.2): `ik`, its long-term
// X25519 key; `spk`, the prekey it currently offers; `exp`, when that prekey
// should stop being used; and `spkSig`, the device's own signature over the
// three. Latest message wins, like every other piece of state.
//
// `exp` is not checked against the clock: a message is valid for good, and
// whether a prekey is too old to start a session with is a decision at the
// time of use, not a property of the log.
const isPrekeysBody = (b) =>
  hasExactKeys(b, ['ik', 'spk', 'spkSig', 'exp']) &&
  isAuthorId(b.ik) && // an X25519 public key has the same encoding as an author id
  isAuthorId(b.spk) &&
  // A prekey equal to the long-term key would make two of X3DH's three
  // agreements the same value, which is the prekey's whole purpose gone.
  b.spk !== b.ik &&
  isB64url(b.spkSig, SIGNATURE_LENGTH) &&
  Number.isSafeInteger(b.exp) &&
  b.exp > 0;

const isSide = (v) => Number.isInteger(v) && v >= 1 && v <= LIMITS.imageSide;
const VARIANT_FIELDS = ['hash', 'type', 'width', 'height', 'bytes'];

/** Fields of one stored version of an image: the blob's hash and what it must contain. */
const hasVariantFields = (v, maxBytes) =>
  isB64url(v.hash, HASH_LENGTH) &&
  IMAGE_TYPES.includes(v.type) &&
  isSide(v.width) &&
  isSide(v.height) &&
  Number.isInteger(v.bytes) &&
  v.bytes >= 1 &&
  v.bytes <= maxBytes;

/** A stored version on its own: exactly the variant fields, under `maxBytes`. */
const isVariant = (v, maxBytes) => hasExactKeys(v, VARIANT_FIELDS) && hasVariantFields(v, maxBytes);

const isZoomVariant = (v) => isVariant(v, LIMITS.zoomBytes);

/** An image in a post: the display version, a placeholder, an optional zoom version and alt text. */
const isImage = (img) =>
  hasExactKeys(img, [...VARIANT_FIELDS, 'thumb'], ['zoom', 'alt']) &&
  hasVariantFields(img, LIMITS.imageBytes) &&
  isB64url(img.thumb) &&
  img.thumb.length >= 16 &&
  img.thumb.length <= LIMITS.thumbLength &&
  (img.zoom === undefined || (isZoomVariant(img.zoom) && img.zoom.hash !== img.hash)) &&
  (img.alt === undefined || isText(img.alt, LIMITS.altLength));

const isImageList = (list) =>
  Array.isArray(list) &&
  list.length >= 1 &&
  list.length <= LIMITS.images &&
  list.every(isImage) &&
  new Set(list.map((img) => img.hash)).size === list.length;

const isCount = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;

/**
 * The video of a post (DESIGN.md §4.5): `hash`/`bytes` name the manifest blob
 * that lists the segments, `poster` is an ordinary display-size image variant,
 * and `thumb` is the inline placeholder of §4.1 so a card has something to show
 * before any byte arrives.
 *
 * `ms` and `total` describe bytes this message does not carry, so nothing here
 * can check them against anything. They are the reader's only protection
 * against being asked to spend a data allowance on something nobody declared,
 * which is why they are signed and why they are bounded.
 */
const isVideo = (v) =>
  hasExactKeys(v, ['hash', 'bytes', 'type', 'width', 'height', 'ms', 'total', 'poster', 'thumb'], ['alt']) &&
  isB64url(v.hash, HASH_LENGTH) &&
  isCount(v.bytes, LIMITS.manifestBytes) &&
  VIDEO_TYPES.includes(v.type) &&
  isSide(v.width) &&
  isSide(v.height) &&
  isCount(v.ms, LIMITS.videoMs) &&
  isCount(v.total, LIMITS.videoBytes) &&
  isVariant(v.poster, LIMITS.imageBytes) &&
  // One hash, one size: the manifest and the poster are different blobs and
  // are fetched at different declared sizes, so they cannot be the same one.
  v.poster.hash !== v.hash &&
  isB64url(v.thumb) &&
  v.thumb.length >= 16 &&
  v.thumb.length <= LIMITS.thumbLength &&
  (v.alt === undefined || isText(v.alt, LIMITS.altLength));

/**
 * Who a post names (docs/NOTIFICATIONS.md §3.1): spans of its own text, each
 * carrying the author id it names. Not parsed out of the text — display names
 * are neither unique nor stable and contain spaces, so `@Marco Ennilo` resolves
 * to no key by any amount of parsing. `at` and `len` are UTF-16 code units, the
 * units `String.prototype.slice` counts in, and they index text inside the same
 * signed message, so they mean the same thing in every client forever.
 *
 * FROZEN RULE. This is the release that only accepts (§2): a later composer
 * writing a mention this refuses would end the author's log for every client
 * still running this build, and that fork does not heal. So it checks only what
 * a message can prove about itself — the span is inside the text and starts at
 * an `@`, the ids are ids and distinct, the spans do not overlap — and nothing
 * about taste. Whether a span looks like a name, sits at a word boundary or
 * holds a newline is the renderer's judgement (§3.3), which is free to change in
 * any release because rendering is not acceptance. Nor is it checked that the
 * named person exists: an id is a key, there is no registry, and a mention of
 * someone whose log has not arrived is the normal case.
 */
export const isMentionList = (list, text) =>
  Array.isArray(list) &&
  list.length >= 1 &&
  list.length <= LIMITS.mentions &&
  typeof text === 'string' &&
  list.every(
    (m, i) =>
      hasExactKeys(m, ['at', 'len', 'id']) &&
      isAuthorId(m.id) &&
      Number.isInteger(m.at) &&
      Number.isInteger(m.len) &&
      m.at >= 0 &&
      m.len >= 2 && // an `@` and at least one character
      m.at + m.len <= text.length &&
      text[m.at] === '@' &&
      // Strictly ascending and non-overlapping: two spans over the same
      // characters have no rendering, and the order is what makes the list
      // readable without sorting it.
      (i === 0 || m.at >= list[i - 1].at + list[i - 1].len),
  ) &&
  new Set(list.map((m) => m.id)).size === list.length;

// text, images and video are each optional, but a post has at least one of them.
// sensitive is only ever `true` (absent otherwise), so a post has one signed form.
// `reply` makes the post a reply and `quote` a quote rewisp (DESIGN.md §4.3);
// both may be present. A post with a quote and nothing of its own is therefore
// impossible: that is what a `rewisp` is for.
//
// A post carries at most one video and never both a video and images (§4.5):
// four videos in a card is a layout problem, a bandwidth problem and an
// autoplay pattern this project exists not to have.
const isPostBody = (b) =>
  hasExactKeys(b, [], ['text', 'images', 'video', 'sensitive', 'reply', 'quote', 'mentions']) &&
  (b.text !== undefined || b.images !== undefined || b.video !== undefined) &&
  (b.text === undefined || isText(b.text, LIMITS.postLength)) &&
  // A mention is a span of the text, so there is nothing to name without one.
  (b.mentions === undefined || (b.text !== undefined && isMentionList(b.mentions, b.text))) &&
  (b.images === undefined || isImageList(b.images)) &&
  (b.video === undefined || (isVideo(b.video) && b.images === undefined)) &&
  (b.sensitive === undefined || (b.sensitive === true && (b.images !== undefined || b.video !== undefined))) &&
  (b.reply === undefined || isReplyRefs(b.reply)) &&
  (b.quote === undefined || isRef(b.quote));

// A device log linked to this (root) log, or one it no longer counts beyond
// `upTo` (DESIGN.md §3.2). Linking carries `proof`, the device key's signature
// over deviceClaim(root): a log can't claim a device that didn't agree.
const isDeviceBody = (b) =>
  isAuthorId(b?.key) &&
  isText(b.name, LIMITS.nameLength) &&
  (b.active === true
    ? hasExactKeys(b, ['key', 'name', 'active', 'proof']) && isB64url(b.proof, SIGNATURE_LENGTH)
    : b.active === false && hasExactKeys(b, ['key', 'name', 'active', 'upTo']) && Number.isInteger(b.upTo) && b.upTo >= 0 && b.upTo <= MAX_SEQ);

const BODY_VALIDATORS = {
  profile: (b) =>
    hasExactKeys(b, ['name', 'enc'], ['bio']) &&
    isText(b.name, LIMITS.nameLength) &&
    (b.bio === undefined || (typeof b.bio === 'string' && b.bio.length <= LIMITS.bioLength)) &&
    isAuthorId(b.enc), // an X25519 public key has the same encoding as an author id
  post: isPostBody,
  follow: (b) => hasExactKeys(b, ['target', 'following']) && isAuthorId(b.target) && typeof b.following === 'boolean',
  like: (b) => hasExactKeys(b, ['target', 'value']) && isMessageId(b.target) && typeof b.value === 'boolean',
  // Passing a post on unchanged (DESIGN.md §4.3). Unlike a like, which is only
  // ever shown on a post the client already holds, a rewisp has to be able to
  // fetch its target, so it carries a ref and not a bare message id.
  //
  // FROZEN NAME. The interface calls this "repost" and the product is no
  // longer called Wisp (docs/RENAME.md §4.1), but the type name on the wire
  // stays `rewisp` permanently. Validation rejects an unknown type, and
  // because it also checks `seq` and `prev`, the first message of a renamed
  // type makes *every later message of that log* look like a gap to any client
  // that has not updated. The fork is silent and does not heal. There is no
  // deadline by which every copy of a forkable static page has updated, so the
  // two-release rule cannot close this window. Do not rename it.
  rewisp: (b) => hasExactKeys(b, ['target', 'value']) && isRef(b.target) && typeof b.value === 'boolean',
  // Refusing to carry or show someone (DESIGN.md §7.3). A bare author id, not
  // a ref: a block is about a log, and a log is what rooms and gossip are
  // already keyed by, so there is nothing to find. A log that blocks itself is
  // ignored where blocks are read, not refused here — refusing a validly
  // signed message would stall the rest of that log for good (§4).
  block: (b) => hasExactKeys(b, ['target', 'value']) && isAuthorId(b.target) && typeof b.value === 'boolean',
  dm: isSealedBox,
  // Stage B, accepted before anything writes it (docs/MESSAGING.md §18).
  chat: isChatBody,
  prekeys: isPrekeysBody,
  device: isDeviceBody,
};

export const MESSAGE_TYPES = Object.freeze(Object.keys(BODY_VALIDATORS));

export function isValidBody(type, body) {
  return hasOwn(BODY_VALIDATORS, type) && BODY_VALIDATORS[type](body);
}

/** Structural checks only (no signature). Returns a reason string, or null if OK. */
function structuralError(msg) {
  if (!hasExactKeys(msg, MESSAGE_FIELDS)) return 'unexpected or missing fields';
  if (!isAuthorId(msg.author)) return 'bad author';
  if (!Number.isInteger(msg.seq) || msg.seq < 1 || msg.seq > MAX_SEQ) return 'bad seq';
  if (msg.seq === 1 ? msg.prev !== null : !isMessageId(msg.prev)) return 'bad prev';
  if (!Number.isSafeInteger(msg.ts) || msg.ts < 0) return 'bad ts';
  if (!isB64url(msg.sig, SIGNATURE_LENGTH)) return 'bad sig encoding';
  if (!isValidBody(msg.type, msg.body)) return `bad ${String(msg.type).slice(0, 20)} body`;
  if (msg.type === 'device' && msg.body.key === msg.author) return 'a log is not its own device';
  return null;
}

/**
 * What a device key signs to agree to be a device of `root`: the `proof` of a
 * device message.
 *
 * FROZEN STRING. `wisp/device` is inside the bytes that get signed, so it is
 * part of the format and not branding (docs/RENAME.md §4.2). Renaming it would
 * invalidate every device claim that exists — the signatures are over the old
 * bytes and cannot be re-made without every original key re-signing — and
 * multi-device identities would break across the whole network at once.
 */
export const deviceClaim = (root) => utf8(canonicalize({ t: 'wisp/device', root }));

/** The proof a device gives to be linked to `root` (DESIGN.md §3.2). */
export const signDeviceClaim = (devicePrivateKey, root) => sign(devicePrivateKey, deviceClaim(root));

/** True if `proof` is `key`'s signature agreeing to be a device of `root`. */
export const isDeviceProof = (key, proof, root) => verify(key, proof, deviceClaim(root));

/**
 * What a device signs over the prekey bundle it publishes (docs/MESSAGING.md
 * §4.2). Inside a signed log the signature is redundant; it is there so that a
 * bundle quoted out of a log — in a contact code, say — still verifies on its
 * own.
 *
 * FROZEN STRING, for the same reason as `wisp/device` above: `wisp/prekey` is
 * signed, so renaming it would invalidate every published bundle and break
 * private messaging setup network-wide (docs/RENAME.md §4.2).
 */
export const prekeyClaim = ({ ik, spk, exp }) => utf8(canonicalize({ t: 'wisp/prekey', ik, spk, exp }));

/** Sign a prekey bundle with the key of the device whose log will carry it. */
export const signPrekeyClaim = (devicePrivateKey, bundle) => sign(devicePrivateKey, prekeyClaim(bundle));

/** True if a `prekeys` body carries `device`'s own signature over its bundle. */
export const isPrekeySignature = (device, body) => verify(device, body.spkSig, prekeyClaim(body));

const unsignedPart = ({ author, seq, prev, ts, type, body }) => ({ author, seq, prev, ts, type, body });

export const messageId = (msg) => hashB64url(utf8(canonicalize(msg)));

/**
 * Create and sign the next message of `identity`'s log: the one this device
 * writes, identity.author (DESIGN.md §3.2).
 * `latest` is { seq, id } of the author's last message, or null for the first.
 */
export async function createMessage(identity, latest, type, body, { ts = Date.now() } = {}) {
  if (!isValidBody(type, body)) throw new TypeError(`invalid ${type} body`);
  const unsigned = {
    author: identity.author,
    seq: latest ? latest.seq + 1 : 1,
    prev: latest ? latest.id : null,
    ts,
    type,
    body,
  };
  const msg = { ...unsigned, sig: await sign(identity.signingKey, utf8(canonicalize(unsigned))) };
  const encoded = utf8(canonicalize(msg));
  if (encoded.length > MAX_MESSAGE_BYTES) throw new RangeError('message too large');
  return { id: await hashB64url(encoded), msg };
}

/**
 * Fully validate a message received from anyone: structure, size, signature.
 * Does not check its place in the log; the store does that.
 * Returns { ok: true, id } or { ok: false, reason }.
 */
export async function verifyMessage(msg) {
  const error = structuralError(msg);
  if (error) return { ok: false, reason: error };
  let encoded;
  try {
    encoded = utf8(canonicalize(msg));
  } catch {
    return { ok: false, reason: 'not canonicalizable' };
  }
  if (encoded.length > MAX_MESSAGE_BYTES) return { ok: false, reason: 'too large' };
  if (!(await verify(msg.author, msg.sig, utf8(canonicalize(unsignedPart(msg)))))) {
    return { ok: false, reason: 'bad signature' };
  }
  if (msg.type === 'device' && msg.body.active && !(await isDeviceProof(msg.body.key, msg.body.proof, msg.author))) {
    return { ok: false, reason: 'bad device proof' };
  }
  if (msg.type === 'prekeys' && !(await isPrekeySignature(msg.author, msg.body))) {
    return { ok: false, reason: 'bad prekey signature' };
  }
  return { ok: true, id: await hashB64url(encoded) };
}
