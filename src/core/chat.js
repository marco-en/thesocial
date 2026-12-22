// What a direct message carries (docs/MESSAGING.md, stage A; DESIGN.md §8).
//
// A DM is an ordinary message in the sender's own log, of type `dm`, whose
// body is a sealed box with hidden recipients: a random content key encrypts
// the payload, and that key is wrapped for each recipient — the reader and the
// sender, so sent messages are readable on the sender's own devices. The
// envelope names nobody, so an observer sees that a DM exists and who sent it,
// never who receives it (DESIGN.md §11).
//
// The payload, inside the box:
//
//   { v: 1, from, to, text?, images?, mentions? }
//
// `from` and `to` are people (root ids, §3.2), not logs: a DM sent from a
// linked device has the device key as the message's `author`, and `from` is
// the identity that device belongs to. A reader requires the two to agree,
// which is what stops anyone re-posting someone else's ciphertext as their
// own. There is no timestamp here: the message's signed `ts` is the one, and
// like every other message it is capped with the time of arrival.
//
// The plaintext is padded to a size bucket before it is sealed, so the length
// of a sealed box says almost nothing about the length of what was written.
//
// Attachments are prepared exactly like a post's images (DESIGN.md §4.2) and
// then encrypted under a random content key each. What is stored and what
// travels between peers is the ciphertext, and a blob's hash — its address —
// is the hash of that ciphertext. So a peer can relay a DM attachment, and
// keeping one costs it nothing it could ever read; the key is in the payload.

import { canonicalize, fromUtf8, isB64url, utf8 } from './encoding.js';
import {
  CONTENT_KEY_LENGTH,
  ENCRYPTED_OVERHEAD,
  HASH_LENGTH,
  decryptBytes,
  encryptBytes,
  gcmDecrypt,
  gcmEncrypt,
  hashB64url,
  open,
  randomContentKey,
  seal,
} from './crypto.js';
import { IMAGE_TYPES, LIMITS, isAuthorId, isMentionList } from './feed.js';
import { MAX_MEMBER_DEVICES, isEpoch } from './epochs.js';

/** The width a chain counter has in a frame's header (ratchet.js). */
const MAX_CHAIN_COUNTER = 2 ** 24 - 1;

export const PAYLOAD_VERSION = 1;

/**
 * A failure with something to say to the person. Carries a `code` the
 * interface translates (DESIGN.md §10); the English message is the fallback.
 *
 * It lives here rather than with the conversation service because two services
 * raise it now — conversations and groups — and neither should have to import
 * the other to say "no".
 */
export class ChatError extends Error {
  constructor(message, code, params = {}) {
    super(message);
    this.name = 'ChatError';
    this.code = code;
    this.params = params;
  }
}

// Stage B's payload, inside a ratcheted frame rather than a sealed box
// (docs/MESSAGING.md §5):
//
//   { v: 2, from, to, ts, text?, images?, mentions? }
//
// The same fields as above, plus `ts`. Stage B's frame is still a message in
// the sender's log, so it has a signed `ts` of its own; the one in the payload
// is there because stage C's frames live in a strand whose author is a key, and
// a conversation that will have to sort those frames should not start deriving
// its order from a field that is about to move. Both are claims, so the sort
// time is the earliest of them and of when this device saw the frame.
export const FRAME_VERSION = 2;

// Stage C's payloads (docs/MESSAGING.md §5), in the same ratcheted frame.
// There are two of them, and which one a frame holds depends on the chain that
// opened it rather than on anything in the frame:
//
//   a group message, under the sender's chain for the epoch (§4.5):
//     { v: 3, from, g, ts, clk?, text?, images?, mentions? }
//
//   a control frame, over a pairwise session (§4.4):
//     { v: 3, from, ts, kind, g, … }
//
// `g` is the group, and it takes `to`'s place: a group message is addressed to
// a conversation, not to a person. A control frame names no recipient either —
// what it is addressed to is the set of key entries beside it, and what makes
// it ours is that one of them opened. `from` is checked against the person
// whose log the frame sits in, exactly as in stage A and B, and that is what
// stops a member putting words in another member's mouth (§4.5).
//
// `clk` is the vector clock of §6.3: a sparse map from a member device's
// **index** in the epoch to the last frame number read from it. Indices, not
// 43-character ids, which is what keeps a 128-device clock near 400 bytes.
export const GROUP_VERSION = 3;

/** What a control frame does. Everything else about a group is an epoch (§6.2). */
export const CONTROL_KINDS = Object.freeze(['keys', 'epoch']);

// A sealed box's ciphertext may be LIMITS.sealedCiphertextLength base64url
// characters (feed.js), which is 3/4 as many bytes, and AES-GCM adds its tag:
// what is left is the room a padded payload has.
export const MAX_PAYLOAD_BYTES = Math.floor((LIMITS.sealedCiphertextLength * 3) / 4) - 16;

// Padding buckets. A line of chat is indistinguishable from any other line
// that fits the same bucket; the largest is simply "as much as fits".
export const PAD_BUCKETS = Object.freeze([256, 1024, 4096, MAX_PAYLOAD_BYTES]);

export const CHAT_LIMITS = Object.freeze({
  textLength: LIMITS.postLength,
  images: LIMITS.images,
  altLength: LIMITS.altLength,
  thumbLength: LIMITS.thumbLength,
  // The ciphertext of an image version is its nonce, its bytes and its tag.
  imageBytes: LIMITS.imageBytes + ENCRYPTED_OVERHEAD,
  zoomBytes: LIMITS.zoomBytes + ENCRYPTED_OVERHEAD,
  imageSide: LIMITS.imageSide,
});

// ---------------------------------------------------------------- padding
//
// Canonical JSON never contains a 0x00 byte (JSON escapes control characters),
// so a single zero marks where the text ends and the padding begins.

/** `bytes` plus a separator and zeros, up to the smallest bucket that fits. */
export function pad(bytes) {
  const needed = bytes.length + 1;
  const bucket = PAD_BUCKETS.find((size) => size >= needed);
  if (bucket === undefined) throw new RangeError('message too long');
  const out = new Uint8Array(bucket);
  out.set(bytes);
  return out;
}

/** The bytes a padded plaintext carries: everything before the first zero. */
export function unpad(bytes) {
  const end = bytes.indexOf(0);
  return end === -1 ? bytes : bytes.subarray(0, end);
}

// ---------------------------------------------------------------- validation

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function hasExactKeys(obj, required, optional = []) {
  if (!isPlainObject(obj)) return false;
  return required.every((k) => hasOwn(obj, k)) && Object.keys(obj).every((k) => required.includes(k) || optional.includes(k));
}

const isText = (v, max) => typeof v === 'string' && v.length <= max && v.trim().length > 0;
const isSide = (v) => Number.isInteger(v) && v >= 1 && v <= CHAT_LIMITS.imageSide;

const VERSION_FIELDS = ['hash', 'key', 'type', 'width', 'height', 'bytes'];

/** One encrypted version of an attachment: where the ciphertext lives and how to read it. */
const isVersion = (v, maxBytes) =>
  isB64url(v?.hash, HASH_LENGTH) &&
  isB64url(v.key, CONTENT_KEY_LENGTH) &&
  IMAGE_TYPES.includes(v.type) &&
  isSide(v.width) &&
  isSide(v.height) &&
  Number.isInteger(v.bytes) &&
  v.bytes > ENCRYPTED_OVERHEAD &&
  v.bytes <= maxBytes;

const isImage = (img) =>
  hasExactKeys(img, [...VERSION_FIELDS, 'thumb'], ['zoom', 'alt']) &&
  isVersion(img, CHAT_LIMITS.imageBytes) &&
  isB64url(img.thumb) &&
  img.thumb.length >= 16 &&
  img.thumb.length <= CHAT_LIMITS.thumbLength &&
  (img.zoom === undefined ||
    (hasExactKeys(img.zoom, VERSION_FIELDS) && isVersion(img.zoom, CHAT_LIMITS.zoomBytes) && img.zoom.hash !== img.hash)) &&
  (img.alt === undefined || isText(img.alt, CHAT_LIMITS.altLength));

const isImageList = (list) =>
  Array.isArray(list) &&
  list.length >= 1 &&
  list.length <= CHAT_LIMITS.images &&
  list.every(isImage) &&
  new Set(list.map((img) => img.hash)).size === list.length;

/**
 * The people a message names, as spans of its own text (docs/NOTIFICATIONS.md
 * §3.5): the same list a post carries and the same frozen rule, since there is
 * one `@` completion writing both and one renderer reading them (§3.1).
 *
 * A payload is cheaper to extend than a post body, and this is the only reason
 * it needs no release of its own: a reader that does not know the field refuses
 * the payload and drops the message, which costs one message — where an
 * unknown field in a *post* would fork that author's log for good (§2).
 */
const hasValidMentions = (payload) =>
  payload.mentions === undefined || (payload.text !== undefined && isMentionList(payload.mentions, payload.text));

/**
 * A decrypted payload, which is as untrusted as anything else a stranger can
 * send: anyone holding our published X25519 key can seal a box to it, so every
 * field is checked before any of it is shown or any blob is asked for.
 */
export function isPayload(payload) {
  return (
    hasExactKeys(payload, ['v', 'from', 'to'], ['text', 'images', 'mentions']) &&
    payload.v === PAYLOAD_VERSION &&
    isAuthorId(payload.from) &&
    isAuthorId(payload.to) &&
    (payload.text !== undefined || payload.images !== undefined) &&
    (payload.text === undefined || isText(payload.text, CHAT_LIMITS.textLength)) &&
    (payload.images === undefined || isImageList(payload.images)) &&
    hasValidMentions(payload)
  );
}

/**
 * A decrypted stage B payload. Checked exactly as strictly as a sealed one: a
 * frame that opens is a frame from someone holding a session with this device,
 * which is not the same as a frame worth believing.
 */
export function isFramePayload(payload) {
  return (
    hasExactKeys(payload, ['v', 'from', 'to', 'ts'], ['text', 'images', 'mentions']) &&
    payload.v === FRAME_VERSION &&
    isAuthorId(payload.from) &&
    isAuthorId(payload.to) &&
    Number.isSafeInteger(payload.ts) &&
    payload.ts >= 0 &&
    (payload.text !== undefined || payload.images !== undefined) &&
    (payload.text === undefined || isText(payload.text, CHAT_LIMITS.textLength)) &&
    (payload.images === undefined || isImageList(payload.images)) &&
    hasValidMentions(payload)
  );
}

/**
 * A vector clock as it travels (§6.3): `{ "<index>": n }`, at most one entry
 * per member device the epoch knows of, every index inside the epoch and every
 * number inside what a header can carry.
 */
export function isClock(clk) {
  if (!isPlainObject(clk)) return false;
  const entries = Object.entries(clk);
  if (entries.length > MAX_MEMBER_DEVICES) return false;
  return entries.every(
    ([at, n]) =>
      /^(0|[1-9][0-9]{0,2})$/.test(at) &&
      Number(at) < MAX_MEMBER_DEVICES &&
      Number.isInteger(n) &&
      n >= 0 &&
      n <= MAX_CHAIN_COUNTER,
  );
}

/**
 * A decrypted group message. As untrusted as every other payload: a frame that
 * opens is a frame from a member of the group, which is not the same as a
 * frame worth believing.
 */
export function isGroupPayload(payload) {
  return (
    hasExactKeys(payload, ['v', 'from', 'g', 'ts'], ['clk', 'text', 'images', 'mentions']) &&
    payload.v === GROUP_VERSION &&
    isAuthorId(payload.from) &&
    isAuthorId(payload.g) && // a group id is a SHA-256, so the same encoding
    Number.isSafeInteger(payload.ts) &&
    payload.ts >= 0 &&
    (payload.clk === undefined || isClock(payload.clk)) &&
    (payload.text !== undefined || payload.images !== undefined) &&
    (payload.text === undefined || isText(payload.text, CHAT_LIMITS.textLength)) &&
    (payload.images === undefined || isImageList(payload.images)) &&
    hasValidMentions(payload)
  );
}

/**
 * A decrypted control frame: the one kind of payload that is not something a
 * person wrote. `keys` carries a whole epoch and the sender's chain key for
 * it; `epoch` asks for a chain key that never arrived.
 */
export function isControlPayload(payload) {
  if (!isPlainObject(payload) || payload.v !== GROUP_VERSION || !CONTROL_KINDS.includes(payload.kind)) return false;
  if (!isAuthorId(payload.from) || !isAuthorId(payload.g)) return false;
  if (!Number.isSafeInteger(payload.ts) || payload.ts < 0) return false;
  if (payload.kind === 'keys') {
    return (
      hasExactKeys(payload, ['v', 'from', 'ts', 'kind', 'g', 'epoch'], ['ck']) &&
      isEpoch(payload.epoch) &&
      // Absent when the sender has no chain in the epoch it is describing,
      // which is what a member announcing its own departure looks like.
      (payload.ck === undefined || isB64url(payload.ck, CONTENT_KEY_LENGTH))
    );
  }
  return (
    hasExactKeys(payload, ['v', 'from', 'ts', 'kind', 'g', 'e']) &&
    Number.isInteger(payload.e) &&
    payload.e >= 1 &&
    payload.e <= 0xffffffff
  );
}

// ---------------------------------------------------------------- sealing

/** The payload of a group message, with the empty parts left out. */
export function groupPayloadOf({ from, g, text = '', images = [], mentions = [], clk = null, ts = Date.now() }) {
  const payload = { v: GROUP_VERSION, from, g, ts };
  const trimmed = text.trim();
  if (trimmed) payload.text = trimmed;
  if (trimmed && mentions.length) payload.mentions = mentions;
  if (images.length) payload.images = images;
  if (clk && Object.keys(clk).length) payload.clk = clk;
  if (!isGroupPayload(payload)) throw new TypeError('invalid group message');
  return payload;
}

/** The payload of a control frame: `{ kind: 'keys', epoch, ck? }` or `{ kind: 'epoch', e }`. */
export function controlPayloadOf({ from, g, kind, ts = Date.now(), ...rest }) {
  const payload = { v: GROUP_VERSION, from, ts, kind, g, ...rest };
  for (const field of Object.keys(payload)) if (payload[field] === undefined || payload[field] === null) delete payload[field];
  if (!isControlPayload(payload)) throw new TypeError('invalid control frame');
  return payload;
}

/**
 * The payload for a message from `from` to `to`, with the empty parts left out.
 *
 * `mentions` are spans of the text **as this function writes it**, which is the
 * trimmed one: whoever resolves them has to resolve them against the same
 * characters (src/ui/lib/mentions.js), and `isPayload` refuses the payload if
 * they do not line up — the frozen rule holding a writer to what every reader
 * checks, exactly as it does for a post (docs/NOTIFICATIONS.md §3.1).
 */
export function payloadOf({ from, to, text = '', images = [], mentions = [] }) {
  const payload = { v: PAYLOAD_VERSION, from, to };
  const trimmed = text.trim();
  if (trimmed) payload.text = trimmed;
  if (trimmed && mentions.length) payload.mentions = mentions;
  if (images.length) payload.images = images;
  if (!isPayload(payload)) throw new TypeError('invalid message');
  return payload;
}

/** As payloadOf, for a ratcheted frame: the same fields, plus the sender's time. */
export function framePayloadOf({ from, to, text = '', images = [], mentions = [], ts = Date.now() }) {
  const payload = { v: FRAME_VERSION, from, to, ts };
  const trimmed = text.trim();
  if (trimmed) payload.text = trimmed;
  if (trimmed && mentions.length) payload.mentions = mentions;
  if (images.length) payload.images = images;
  if (!isFramePayload(payload)) throw new TypeError('invalid message');
  return payload;
}

/** The padded plaintext of a payload, and so the size the box will hold. */
export const plaintextOf = (payload) => pad(utf8(canonicalize(payload)));

// ---------------------------------------------------------------- the content key
//
// Every ratcheted frame encrypts its payload once under a random content key
// and wraps that key per key entry (§5). `c` carries no additional data and an
// all-zero nonce, which is safe precisely because the content key is random
// and used once — and necessary, because a receiver unwraps it before it knows
// which conversation the frame belongs to. Everything that binds a frame to a
// session, a group, an epoch and a sender is bound in `w` and `h`.

export const CONTENT_NONCE = new Uint8Array(12);
const NO_AD = new Uint8Array(0);

export const sealContent = (contentKey, plaintext) => gcmEncrypt(contentKey, CONTENT_NONCE, plaintext, NO_AD);
export const openContent = (contentKey, ciphertext) => gcmDecrypt(contentKey, CONTENT_NONCE, ciphertext, NO_AD);

/**
 * The body of a `dm` message: `payload`, sealed to the reader and to
 * ourselves. `recipientEnc` and `ownEnc` are X25519 public keys, as published
 * in a profile's `enc`. Throws RangeError if the payload is too long to seal.
 */
export function sealPayload({ recipientEnc, ownEnc, payload }) {
  // A DM to yourself is sealed once: `seal` refuses a repeated recipient.
  const recipients = recipientEnc === ownEnc ? [ownEnc] : [recipientEnc, ownEnc];
  return seal(recipients, plaintextOf(payload));
}

/**
 * Open a `dm` body with our own X25519 key and return whatever it holds, or
 * null if the box is not addressed to us or does not decode.
 *
 * Whatever it holds, because not every payload is a message any more: a wake
 * key (docs/NOTIFICATIONS.md §5.3) travels in the same envelope and is not
 * something anybody wrote. Nothing is validated here — the caller knows which
 * kinds it is willing to act on, and checks for them one at a time, exactly as
 * the ratcheted path does with a control frame.
 */
export async function openSealedBox(identity, body) {
  let bytes;
  try {
    bytes = await open(identity.encryptionKey, identity.encryptionPublicKey, body);
  } catch {
    return null; // malformed entries in the box
  }
  if (!bytes) return null;
  try {
    return JSON.parse(fromUtf8(unpad(bytes)));
  } catch {
    return null;
  }
}

/**
 * Open a `dm` body as a message. Returns the payload, or null if the box is
 * not addressed to us, if it does not decode, or if what it holds is not a
 * valid payload.
 */
export async function openPayload(identity, body) {
  const payload = await openSealedBox(identity, body);
  return payload && isPayload(payload) ? payload : null;
}

/**
 * The message an opened `dm` entry turns into, or null if its claims don't
 * hold up.
 *
 * `personOf` maps a log to the person who writes it (devices.js `rootOf`).
 * `from` must be that person: a DM is only from the identity whose log it sits
 * in, so nobody can pass someone else's ciphertext off as their own. An
 * incoming message must also be addressed to us.
 *
 * The one case worth telling apart from a forgery: a DM written on a linked
 * device can arrive before the `device` message that links it, and until then
 * `from` names a person the log is not yet known to belong to. The caller
 * decides whether to wait (see chats.js); here it is simply null.
 */
export function messageFrom({ entry, payload, personOf, me }) {
  if (payload.from !== personOf(entry.msg.author)) return null;
  const outgoing = payload.from === me;
  if (!outgoing && payload.to !== me) return null;
  const ratchet = payload.v === FRAME_VERSION;
  return {
    id: entry.id,
    author: entry.msg.author,
    partner: outgoing ? payload.to : payload.from,
    outgoing,
    // Two claims where a frame carries one of its own, and the smaller wins:
    // neither the log's signed time nor the payload's can be trusted to be
    // the earlier, and a conversation sorts by the earliest claim either way.
    ts: ratchet ? Math.min(payload.ts, entry.msg.ts) : entry.msg.ts,
    receivedAt: entry.receivedAt ?? entry.msg.ts,
    text: payload.text ?? null,
    mentions: payload.mentions ?? null,
    images: payload.images ?? [],
    // Which envelope carried it, so the interface can say what it protects
    // (docs/MESSAGING.md §14): 'sealed' has no forward secrecy, 'ratchet' has.
    kind: ratchet ? 'ratchet' : 'sealed',
  };
}

/**
 * The message a group frame turns into, or null if its claims don't hold up.
 *
 * The same rule as everywhere else decides it: `from` must be the person whose
 * log the frame sits in. That is what makes sender keys safe to share (§4.5) —
 * a member holding another member's chain key can encrypt under it, but the
 * frame would still sit in its own log, where `from` names the forger. The
 * caller has already checked that the chain which opened it belongs to this
 * log, which is the other half of the same check.
 *
 * `e`, `n` and `clk` come from the chain and the payload rather than from the
 * envelope: where the frame sits in the group's causal order (§6.3).
 */
export function groupMessageFrom({ entry, payload, personOf, me, e, n, clk = {} }) {
  const from = personOf(entry.msg.author);
  if (payload.from !== from) return null;
  return {
    id: entry.id,
    author: entry.msg.author,
    group: payload.g,
    partner: from,
    outgoing: from === me,
    // Two claims, the smaller winning, as for a 1:1 frame: a group sorts by
    // the earliest claim there is (§6.3).
    ts: Math.min(payload.ts, entry.msg.ts),
    receivedAt: entry.receivedAt ?? entry.msg.ts,
    text: payload.text ?? null,
    mentions: payload.mentions ?? null,
    images: payload.images ?? [],
    kind: 'ratchet',
    e,
    n,
    clk,
  };
}

/** Open a `dm` entry and check it in one step: the message, or null. */
export async function readMessage({ identity, entry, personOf }) {
  if (entry.msg.type !== 'dm') return null;
  const payload = await openPayload(identity, entry.msg.body);
  return payload && messageFrom({ entry, payload, personOf, me: identity.id });
}

// ---------------------------------------------------------------- attachments

/** Every encrypted version of an attachment: the display one, and the zoom one where there is one. */
export const versionsOf = (image) => [image, ...(image.zoom ? [image.zoom] : [])];

/** Every blob a message's attachments refer to: { hash, key, bytes, type }. */
export const blobsOf = (message) => message.images.flatMap(versionsOf);

/**
 * Encrypt a prepared image (src/ui/lib/images.js) for a DM: the blobs to
 * store, and the entry that goes in the payload. Each version gets a key of
 * its own, so the same picture sent twice produces different blobs.
 */
export async function encryptImage(prepared, alt = '') {
  const version = async ({ bytes, type, width, height }) => {
    const key = randomContentKey();
    const ciphertext = await encryptBytes(key, bytes);
    return { key, ciphertext, entry: { hash: await hashB64url(ciphertext), key, type, width, height, bytes: ciphertext.length } };
  };
  const display = await version(prepared.display);
  const zoom = prepared.zoom ? await version(prepared.zoom) : null;
  const entry = { ...display.entry, thumb: prepared.thumb };
  if (zoom) entry.zoom = zoom.entry;
  if (alt.trim()) entry.alt = alt.trim();
  return {
    entry,
    blobs: [display, ...(zoom ? [zoom] : [])].map((v) => ({ hash: v.entry.hash, bytes: v.ciphertext })),
  };
}

/**
 * The plaintext of an attachment version held as a blob. Throws if the key is
 * wrong or a byte changed — which cannot happen through a peer, since the
 * store checks a blob against its hash, but can if the payload lied.
 */
export const decryptImage = (version, ciphertext) => decryptBytes(version.key, ciphertext);
