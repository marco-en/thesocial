// Links that carry a post (docs/DESIGN.md §4.4).
//
//   #/p/<author>/<id>?s=<base64url(deflate-raw(JSON { m: post, p?: profile }))>
//
// Every message is self-authenticating (§1), so a link can carry the post
// itself and the reader can prove it genuine while holding nothing at all:
// the signature is checked like any received message, and `messageId` must
// equal the id in the path, which binds the payload to the address it travels
// under. An edited seed is dropped rather than shown. There is no unsigned
// form — a link carrying unsigned "preview text" would let anyone put words
// in someone's mouth on a page that looks like The Social.
//
// A seeded message is a message outside its chain, which §4 forbids storing:
// `Store#ingest` answers `gap` and changes nothing. So it goes in a SeedStore
// instead, which is read only where a page would otherwise show a placeholder
// and is invisible to the clock, to `hello.have`, to every count and to every
// feed.
//
// The `p` half is the author's profile, so the card shows a name instead of a
// short id. It is kept only when it was signed by the same log as the post:
// a profile counts in the root log (§3.2), so nothing here can check that a
// device log's post belongs to the identity a seeded profile names, and
// guessing would let a link put someone else's name above a post. A post from
// a linked device therefore travels without one, which is what its log holds.

import { b64url, fromB64url, utf8, fromUtf8, pipeBytes } from './encoding.js';
import { MAX_MESSAGE_BYTES, isAuthorId, isMessageId, verifyMessage } from './feed.js';

/**
 * The most code we are willing to *write* into a link (§4.4). A text post
 * needs about 500 characters whatever it says, since `author`, `prev` and
 * `sig` are incompressible base64; this leaves room for one image with a full
 * thumbnail, and refuses the four-image posts that chat clients truncate.
 */
export const SEED_CHAR_CAP = 4000;

/** The most we are willing to *read*: generous, but bounded. */
const MAX_CODE_CHARS = 16 * 1024;

/** Two messages of 16 KB plus the JSON around them. */
const MAX_DECODED_BYTES = 2 * MAX_MESSAGE_BYTES + 1024;

/** How many link-carried messages a page keeps before the oldest goes. */
export const DEFAULT_SEED_CAPACITY = 32;

/**
 * Encode a post, and optionally its author's profile, as the `s` parameter of
 * a link. Returns null when the code would be longer than `cap`, which is the
 * caller's signal to offer a plain link instead.
 *
 * Both arguments are entries ({ id, msg }) as the store holds them.
 *
 * @param {{ msg: object }}   post
 * @param {{ msg: object }}   [profile]
 * @param {{ cap?: number }}  [options]
 * @returns {Promise<string|null>}
 */
export async function encodeSeed(post, profile = null, { cap = SEED_CHAR_CAP } = {}) {
  if (post?.msg?.type !== 'post') throw new TypeError('only a post can be seeded');
  const payload = { m: post.msg };
  // Same log, or it is dropped: see the note at the top of this file.
  if (profile?.msg?.type === 'profile' && profile.msg.author === post.msg.author) payload.p = profile.msg;
  const code = b64url(await pipeBytes(utf8(JSON.stringify(payload)), new CompressionStream('deflate-raw')));
  return code.length > cap ? null : code;
}

/**
 * Decode the `s` parameter of a link and prove it is the post the address
 * names. `id` is the message id from the path.
 *
 * Returns { post, profile } as entries, or null for anything that does not
 * verify — a damaged code, a bad signature, a payload that expands past the
 * cap, a message that is not a post (so never a `dm`), or an id that does not
 * match the path. A seed is never worth an error message: the page falls back
 * to the placeholder it would have shown anyway.
 *
 * @param {string} code
 * @param {string} id       the message id the link's path names
 * @param {string} [author] the log the link's path names, when it should be checked
 * @returns {Promise<{ post: object, profile: object|null }|null>}
 */
export async function decodeSeed(code, id, author = null) {
  if (typeof code !== 'string' || !isMessageId(id)) return null;
  const compact = code.replace(/\s+/g, '');
  if (!compact.length || compact.length > MAX_CODE_CHARS) return null;

  let payload;
  try {
    const bytes = fromB64url(compact);
    payload = JSON.parse(fromUtf8(await pipeBytes(bytes, new DecompressionStream('deflate-raw'), MAX_DECODED_BYTES)));
  } catch {
    return null; // not base64url, not deflate, expands too far, or not JSON
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;

  const msg = payload.m;
  // A seeded link only ever stands in for a post: the thread page shows posts,
  // and this is what keeps a `dm` from ever travelling in one.
  if (msg?.type !== 'post') return null;
  if (author !== null && (!isAuthorId(author) || msg.author !== author)) return null;
  const verified = await verifyMessage(msg);
  // The id in the path is what binds the payload to its address: an edited
  // seed hashes to something else and is dropped.
  if (!verified.ok || verified.id !== id) return null;

  return { post: seedEntry(id, msg), profile: await decodeProfile(payload.p, msg.author) };
}

/** The profile half, kept only if it verifies and comes from the post's own log. */
async function decodeProfile(msg, postAuthor) {
  if (msg?.type !== 'profile' || msg.author !== postAuthor) return null;
  const verified = await verifyMessage(msg);
  return verified.ok ? seedEntry(verified.id, msg) : null;
}

/**
 * An entry shaped like the store's, so views and components treat it the same.
 * `receivedAt` is now: the post is as old as it says it is, and `sortTime`
 * takes the smaller of the two, so a seed can't claim a place in the future.
 */
const seedEntry = (id, msg) => ({ id, msg, receivedAt: Date.now() });

/**
 * The side store: link-carried messages, least recently used out first.
 *
 * It holds what the log cannot (§4 needs `seq` contiguous), and it is
 * deliberately not the store: nothing here reaches `clock()`, `hello.have`,
 * a reply, rewisp or like count, or any feed. Only the places that would
 * otherwise show a placeholder read it — the thread page and a quote card —
 * and the real entry wins the moment the log arrives.
 *
 * It lives for the page's lifetime. A reload reads the link again, so there is
 * nothing to persist, and nothing of a stranger's ends up in IndexedDB.
 */
export class SeedStore {
  #max;
  #entries = new Map(); // id -> entry; insertion order is least-recently-used first

  constructor({ capacity = DEFAULT_SEED_CAPACITY } = {}) {
    this.#max = Math.max(1, capacity);
  }

  get size() {
    return this.#entries.size;
  }

  /** Keep an entry (and its profile, when the seed carried one). */
  add(...entries) {
    for (const entry of entries) {
      if (!entry) continue;
      this.#entries.delete(entry.id);
      this.#entries.set(entry.id, entry);
      // Map iterates in insertion order, so the first key is the oldest use.
      while (this.#entries.size > this.#max) this.#entries.delete(this.#entries.keys().next().value);
    }
  }

  /**
   * The entry with this id, or null, marking it as used — so call it when a
   * page opens, not while rendering: React renders more often than it has to,
   * and recency should follow what someone looked at.
   */
  get(id) {
    const entry = this.#entries.get(id);
    if (!entry) return null;
    this.#entries.delete(id);
    this.#entries.set(id, entry);
    return entry;
  }

  /** The entry with this id, or null, without counting as a use. For rendering. */
  peek(id) {
    return this.#entries.get(id) ?? null;
  }

  has(id) {
    return this.#entries.has(id);
  }

  /** The profile message a seed carried for this person, or null. */
  profileOf(author) {
    for (const entry of this.#entries.values()) {
      if (entry.msg.type === 'profile' && entry.msg.author === author) return entry;
    }
    return null;
  }
}
