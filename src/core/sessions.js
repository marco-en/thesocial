// Stage B's sessions: this device's messaging keys, the prekey bundle it
// publishes, the ratchet state it keeps with every other device it talks to,
// and the two operations a conversation needs — seal a payload into a `chat`
// body, and open one (docs/MESSAGING.md §4, §5, §12).
//
// ---------------------------------------------------------- a session is per pair of devices
//
// §4.3 writes the session's additional data as
//
//   AD = rootA ‖ deviceA ‖ IK_A ‖ rootB ‖ d ‖ IK_d ‖ convoId
//
// and §12 counts a 1:1 between two three-device people as nine sessions. As
// built, a session is exactly that — one per *pair of devices* — and nothing
// more: `convoId` is the id of the conversation between the two **people**
// (§6.1), which for a 1:1 is a function of the two root ids already in the AD.
//
// That is what makes dispatch possible at all. A frame arrives as a message in
// some log; the only things known before anything is decrypted are its author
// and, through the device links, the person that log belongs to. Those two
// determine the AD, so a frame can be tried against the one session it could
// belong to. Had a session been scoped to a conversation id that is not
// derivable from the pair — which is what stage C's groups need — a frame from
// our own other device would have to be tried against every conversation we
// might be in, since which one it belongs to is inside the ciphertext.
//
// ---------------------------------------------------------- what a frame costs a stranger
//
// Every client replicates logs full of `chat` frames it can never read, so
// opening one has to be cheap for the common case of "not ours":
//
//   - the author narrows it to at most two sessions (one per role, see
//     ratchet.js `prefer`), so there is no search over sessions;
//   - within a session, the lookup tag says which message it is, so there is no
//     trial decryption (§5);
//   - a device we hold no session with costs one X25519 agreement, cached per
//     (their IK, our prekey), and `INITIAL_SCAN` AES-GCM attempts.
//
// ---------------------------------------------------------- keys this device holds
//
// In `meta` under `chatKeys`: the long-term messaging key `ik`, and a ring of
// recent signed prekeys, newest first. The ring is why a sender may use a
// bundle that has since been rotated and still be understood. None of it is in
// the identity backup: a restored device publishes new keys, and every session
// re-handshakes, which §9 requires and §13 reports as a session reset.

import { b64url, fromB64url, isB64url, randomBytes } from './encoding.js';
import { PUBLIC_KEY_LENGTH, agree, gcmDecrypt, gcmEncrypt, generateX25519 } from './crypto.js';
import { Emitter } from './emitter.js';
import { LIMITS, signPrekeyClaim } from './feed.js';
import { CONTENT_NONCE, openContent, sealContent } from './chat.js';
import { authoredCount, linkDevices } from './devices.js';
import {
  STATE_VERSION,
  convoIdOf,
  freshWindow,
  initialHeaderKey,
  initiate,
  prefer,
  receiveEntry,
  receiveInitial,
  send,
  sessionAD,
} from './ratchet.js';

const KEYS_KEY = 'chatKeys';

/** Prekey rotation (§17), and how long a rotated one is still accepted from a sender. */
export const PREKEY_ROTATE_MS = 30 * 24 * 60 * 60 * 1000;
export const PREKEY_LIFETIME_MS = 2 * PREKEY_ROTATE_MS;
/** Prekeys kept with their private halves, so a sender using an older bundle still gets through. */
export const PREKEY_RING = 3;

/** The latest `prekeys` bundle in a device's log, or null. Latest message wins (§4.2). */
export function bundleOf(store, device) {
  let bundle = null;
  for (const { msg } of store.entries(device)) if (msg.type === 'prekeys') bundle = msg.body;
  return bundle;
}

/**
 * The devices of `person` we can start a session with: their log, their ik and
 * the prekey they currently offer. A bundle whose `exp` has passed is left out
 * — that decision belongs to the time of use, which is why `exp` is not checked
 * when the message is stored (§4.2).
 */
export function bundlesOf(store, person, { now = Date.now() } = {}) {
  const links = linkDevices(store);
  const logs = [person, ...links.devicesOf(person).filter((d) => d.active).map((d) => d.key)];
  const out = [];
  for (const device of logs) {
    const bundle = bundleOf(store, device);
    if (bundle && bundle.exp > now) out.push({ device, ik: bundle.ik, spk: bundle.spk, exp: bundle.exp });
  }
  return out;
}

export class Sessions extends Emitter {
  #backend;
  #store;
  #identity;
  #keys = null; // { ik: { d, x }, spks: [{ d, x, since, exp }] } newest first
  #sessions = new Map(); // session id -> state
  #byRemote = new Map(); // remote log -> session ids
  #windows = new Map(); // session id -> the tag window of its receiving chain
  #initialKeys = new Map(); // `${theirIk}/${ourSpk}` -> the header key of a first contact
  #dirty = new Set();
  #owed = null; // unsubscribe, while a bundle waits for the person's first message

  constructor({ backend, store, identity }) {
    super();
    this.#backend = backend;
    this.#store = store;
    this.#identity = identity;
  }

  /** Load the keys and sessions, then publish a bundle if this device owes one (below). */
  async open({ now = Date.now() } = {}) {
    this.#keys = normalizeKeys(await this.#backend.getMeta(KEYS_KEY));
    if (!this.#keys) {
      this.#keys = { ik: await generateX25519(), spks: [await newPrekey(now)] };
      await this.#backend.setMeta(KEYS_KEY, this.#keys);
    }
    // A record from a newer build of the ratchet is left where it is rather
    // than read: a session misread is a session that encrypts under the wrong
    // key. Leaving it alone costs a handshake, which is recoverable.
    for (const state of await this.#backend.loadChatSessions()) if (state?.v === STATE_VERSION && state.id) this.#index(state);
    // A browser that has only looked writes nothing (DESIGN.md §3). Opening
    // the site creates an identity, and a bundle published there and then is a
    // log — which open replication (§7) hands to everyone, where it reads as a
    // nameless person. So every page load, a crawler's included, used to reach
    // the whole network as somebody. Holding the bundle back costs nothing:
    // starting a session with such a log needs either its profile key or its
    // bundle, and until the person writes their profile there is no first
    // message for either to carry. `authoredCount` is over this person's own
    // logs, and while it is zero there is nothing to walk.
    if (authoredCount(this.#store, this.#identity.id) > 0) await this.rotate({ now });
    else this.#owed = this.#store.on('message', () => this.#publishOwedBundle());
    return this;
  }

  /** Stop waiting for the person's first message (bootstrap's `halt`). */
  stop() {
    this.#owed?.();
    this.#owed = null;
  }

  /**
   * The person has written something, perhaps: publish the bundle held back at
   * open, once. Unsubscribing first is what keeps the bundle — a message in
   * the log like any other — from asking again. A failure leaves the log with
   * no bundle until the next start, which now finds something authored and
   * publishes one there.
   */
  #publishOwedBundle() {
    if (!this.#owed || authoredCount(this.#store, this.#identity.id) === 0) return;
    this.stop();
    this.rotate().catch((err) => console.error('publishing the prekey bundle failed', err));
  }

  /** This device's own bundle: what a sender needs to start a session with us. */
  get bundle() {
    const spk = this.#keys.spks[0];
    return { ik: this.#keys.ik.x, spk: spk.x, exp: spk.exp };
  }

  /**
   * Publish a `prekeys` message if this device has none in its log, if the one
   * it published is not the key it still holds, or if the prekey is due for
   * rotation. One message, in this device's own log, latest wins.
   */
  async rotate({ now = Date.now() } = {}) {
    const published = bundleOf(this.#store, this.#identity.author);
    const current = this.#keys.spks[0];
    const due = now - current.since >= PREKEY_ROTATE_MS;
    if (published && published.ik === this.#keys.ik.x && published.spk === current.x && !due) return null;
    if (due || published?.ik !== this.#keys.ik.x) {
      this.#keys = { ...this.#keys, spks: [await newPrekey(now), ...this.#keys.spks].slice(0, PREKEY_RING) };
      await this.#backend.setMeta(KEYS_KEY, this.#keys);
    }
    const bundle = this.bundle;
    const body = { ...bundle, spkSig: await signPrekeyClaim(this.#identity.signingKey, bundle) };
    return this.#store.publish(this.#identity, 'prekeys', body);
  }

  // ------------------------------------------------------------ addressing

  /**
   * The devices one message to `partner` is addressed to: theirs, plus our own
   * other devices, so what we write on a laptop is readable on a phone (§12).
   * Our own log is never a target — a frame to ourselves would be a session
   * with ourselves.
   */
  targetsOf(partner, { now = Date.now() } = {}) {
    const mine = bundlesOf(this.#store, this.#identity.id, { now });
    const theirs = partner === this.#identity.id ? [] : bundlesOf(this.#store, partner, { now });
    const seen = new Set([this.#identity.author]);
    const targets = [];
    for (const target of [...theirs, ...mine]) {
      if (seen.has(target.device)) continue;
      seen.add(target.device);
      targets.push(target);
    }
    return targets.slice(0, LIMITS.chatKeys);
  }

  /** Whether a ratcheted message to `partner` would reach anyone at all. */
  canReach(partner, options) {
    return this.targetsOf(partner, options).some((target) => target.device !== this.#identity.author);
  }

  /**
   * The devices a frame for several people is addressed to: every device of
   * each of them that has published a usable bundle, plus our own other
   * devices, each one once and never our own log. This is what a group's
   * control frames are addressed to (§4.5), and the order is the order given,
   * so a cap that bites drops our own copies last.
   */
  targetsFor(people, { now = Date.now() } = {}) {
    const seen = new Set([this.#identity.author]);
    const targets = [];
    for (const person of [...people, this.#identity.id]) {
      for (const target of bundlesOf(this.#store, person, { now })) {
        if (seen.has(target.device)) continue;
        seen.add(target.device);
        targets.push(target);
      }
    }
    return targets;
  }

  // ------------------------------------------------------------ writing

  /**
   * The body of a `chat` message carrying `plaintext` (already padded) to
   * `partner`: the payload encrypted once under a random content key, and that
   * key wrapped for every device the message is addressed to (§5).
   *
   * @returns {Promise<{ k, c } | null>} null when no device can be addressed.
   */
  async seal(partner, plaintext, { now = Date.now() } = {}) {
    const targets = this.targetsOf(partner, { now });
    if (!targets.some((target) => target.device !== this.#identity.author)) return null;
    const body = await this.#sealChunk(targets, plaintext, now);
    if (!body) return null;
    await this.persist();
    return body;
  }

  /**
   * As `seal`, for a frame that has to reach several people: a group's control
   * frames, which carry an epoch and a sender chain key to every member device
   * (§4.5). One body per `LIMITS.chatKeys` devices, so a small group costs one
   * message in our log and a large one a handful.
   *
   * @returns {Promise<Array<{ k, c }>>} empty when nothing could be addressed.
   */
  async sealMany(people, plaintext, { now = Date.now() } = {}) {
    const targets = this.targetsFor(people, { now });
    const bodies = [];
    for (let at = 0; at < targets.length; at += LIMITS.chatKeys) {
      const body = await this.#sealChunk(targets.slice(at, at + LIMITS.chatKeys), plaintext, now);
      if (body) bodies.push(body);
    }
    if (bodies.length) await this.persist();
    return bodies;
  }

  /** One `chat` body: the payload once under a content key, that key per device. */
  async #sealChunk(targets, plaintext, now) {
    const contentKey = randomBytes(32);
    const c = b64url(await sealContent(contentKey, plaintext));
    const k = [];
    for (const target of targets) {
      const state = await this.#sendingState(target, { now });
      if (!state) continue;
      const sent = await send(state, { now });
      this.#remember(sent.state);
      const ad = fromB64url(state.ad);
      k.push({ t: sent.tag, h: sent.h, w: b64url(await gcmEncrypt(fromB64url(sent.mk), fromB64url(sent.nonce), contentKey, ad)) });
    }
    return k.length ? { k, c } : null;
  }

  // ------------------------------------------------------------ reading

  /**
   * Try to open a `chat` body written by `author`, whose person is `person`.
   *
   * @returns {Promise<{ status: 'opened', plaintext: Uint8Array } | { status: 'notOurs' | 'noKeys' }>}
   *   noKeys: the author published no bundle we could answer, so this frame may
   *   become readable later and is worth holding on to (see chats.js).
   */
  async openFrame(entry, { author, person, now = Date.now() } = {}) {
    const body = entry.msg.body;
    const states = this.#statesWith(author);

    for (const deep of [false, true]) {
      for (const state of states) {
        for (const item of body.k) {
          const read = await receiveEntry(state, item, { window: this.#window(state), deep, now });
          if (read) return this.#finish(read, item, body);
        }
      }
      // The deep pass widens both bounds, and is only worth its cost once
      // nothing in the frame matched a key we had already derived.
      if (states.length === 0) break;
    }

    // Nothing we hold matched, so this may be the start of a session — and
    // that is true even when we already hold one with this device: two sides
    // can write first at the same moment (ratchet.js `prefer`), and a restore
    // or a reinstall on their side starts over (§13).
    return this.#openInitial(entry, { author, person, now });
  }

  /** A first contact: a device we hold no session with (§11). */
  async #openInitial(entry, { author, person, now }) {
    const theirs = bundleOf(this.#store, author);
    if (!theirs) return { status: 'noKeys' };
    const convo = await convoIdOf(person, this.#identity.id);
    const ad = sessionAD({
      rootA: person,
      deviceA: author,
      ikA: theirs.ik,
      rootB: this.#identity.id,
      deviceB: this.#identity.author,
      ikB: this.#keys.ik.x,
      convo,
    });
    // Handshakes from this device we have already answered. Answering one
    // twice would re-derive a spent message key (ratchet.js receiveInitial).
    const knownEphemerals = this.#statesWith(author)
      .map((state) => state.peerEk)
      .filter(Boolean);
    for (const spk of this.#keys.spks) {
      const headerKey = await this.#initialHeaderKey(theirs.ik, spk);
      for (const item of entry.msg.body.k) {
        const read = await receiveInitial({
          convo,
          remote: author,
          ad,
          ourIk: this.#keys.ik,
          ourSpk: spk,
          theirIk: theirs.ik,
          headerKey,
          entry: item,
          knownEphemerals,
          now,
        });
        if (!read) continue;
        // A handshake from a device we already had a session with, under a
        // long-term key that is not the one it used then: a restore or a
        // reinstall on their side, which the conversation says plainly (§13).
        if (this.#statesWith(author).some((state) => state.ik !== theirs.ik)) this.emit('reset', author);
        return this.#finish(read, item, entry.msg.body);
      }
    }
    return { status: 'notOurs' };
  }

  /** Commit the session the frame advanced, then unwrap the content key and the payload. */
  async #finish(read, item, body) {
    const ad = fromB64url(read.state.ad);
    let plaintext;
    try {
      const contentKey = await gcmDecrypt(fromB64url(read.mk), fromB64url(read.nonce), fromB64url(item.w), ad);
      plaintext = await openContent(contentKey, fromB64url(body.c));
    } catch {
      // The entry was ours — its tag and header matched — but what it wraps is
      // not what it claims. The message key is spent either way: that is what
      // single use means, and re-deriving it to try again is exactly what
      // forward secrecy forbids.
      this.#remember(read.state);
      await this.persist();
      return { status: 'notOurs' };
    }
    this.#remember(read.state);
    await this.persist();
    return { status: 'opened', plaintext };
  }

  // ------------------------------------------------------------ internals

  /**
   * The session to send to one device on, starting one if we hold none that
   * still fits.
   *
   * A session only counts while it was built against the long-term key that
   * device still publishes. When that key changes — a restore, a reinstall —
   * every session with it is dead on both sides at once: theirs was not in the
   * backup (§9), and ours would encrypt under keys they no longer hold. So the
   * change is what starts a new handshake, and what the interface reports as a
   * session reset (§13).
   */
  async #sendingState(target, { now }) {
    if (target.device === this.#identity.author) return null;
    const held = this.#statesWith(target.device);
    const existing = prefer(
      held.filter((state) => state.ik === target.ik),
      this.#identity.author,
    );
    if (existing) return existing;
    if (!isB64url(target.ik, PUBLIC_KEY_LENGTH) || !isB64url(target.spk, PUBLIC_KEY_LENGTH)) return null;
    const links = linkDevices(this.#store);
    const person = links.rootOf(target.device);
    const convo = await convoIdOf(this.#identity.id, person);
    const ad = sessionAD({
      rootA: this.#identity.id,
      deviceA: this.#identity.author,
      ikA: this.#keys.ik.x,
      rootB: person,
      deviceB: target.device,
      ikB: target.ik,
      convo,
    });
    if (held.length) this.emit('reset', target.device);
    return initiate({ convo, remote: target.device, ad, ourIk: this.#keys.ik, theirIk: target.ik, theirSpk: target.spk, now });
  }

  /** Every session we hold with one device: at most one per role (ratchet.js `prefer`). */
  #statesWith(remote) {
    return [...(this.#byRemote.get(remote) ?? [])].map((id) => this.#sessions.get(id)).filter(Boolean);
  }

  #window(state) {
    let window = this.#windows.get(state.id);
    if (!window || window.from !== state.nr) {
      window = freshWindow(state);
      this.#windows.set(state.id, window);
    }
    return window;
  }

  async #initialHeaderKey(theirIk, spk) {
    const key = `${theirIk}/${spk.x}`;
    let headerKey = this.#initialKeys.get(key);
    if (!headerKey) {
      headerKey = await initialHeaderKey(await agree(spk, theirIk));
      if (this.#initialKeys.size > 512) this.#initialKeys.clear();
      this.#initialKeys.set(key, headerKey);
    }
    return headerKey;
  }

  #index(state) {
    this.#sessions.set(state.id, state);
    let ids = this.#byRemote.get(state.remote);
    if (!ids) this.#byRemote.set(state.remote, (ids = new Set()));
    ids.add(state.id);
  }

  #remember(state) {
    this.#index(state);
    this.#windows.delete(state.id); // the chain moved: the window is stale
    this.#dirty.add(state.id);
  }

  /**
   * Drop every session with one device log, so the next message addressed to
   * it starts a handshake instead of continuing a chain. What removing a
   * device of our own needs (§12): those sessions are ours, and keeping them
   * would mean going on encrypting to a device that is no longer part of this
   * identity. Nothing is sent — the removal is already a message in the root
   * log, and the other side learns of it from there.
   *
   * @returns {Promise<number>} sessions dropped.
   */
  async forget(remote) {
    const ids = [...(this.#byRemote.get(remote) ?? [])];
    if (!ids.length) return 0;
    this.#byRemote.delete(remote);
    for (const id of ids) {
      this.#sessions.delete(id);
      this.#windows.delete(id);
      this.#dirty.delete(id);
    }
    await this.#backend.deleteChatSessions(ids);
    return ids.length;
  }

  /** Write every session that changed. Called after each frame, sent or read. */
  async persist() {
    const records = [...this.#dirty].map((id) => this.#sessions.get(id)).filter(Boolean);
    this.#dirty.clear();
    if (records.length) await this.#backend.putChatSessions(records);
  }

  /** How many pairs of devices this device holds ratchet state for. */
  get count() {
    return this.#sessions.size;
  }
}

const newPrekey = async (now) => ({ ...(await generateX25519()), since: now, exp: now + PREKEY_LIFETIME_MS });

const isHalf = (half) => isB64url(half?.d, PUBLIC_KEY_LENGTH) && isB64url(half?.x, PUBLIC_KEY_LENGTH);

/** Keys read back from storage, or null if there is nothing usable there. */
function normalizeKeys(stored) {
  if (!isHalf(stored?.ik) || !Array.isArray(stored.spks)) return null;
  const spks = stored.spks.filter((spk) => isHalf(spk) && Number.isSafeInteger(spk.since) && Number.isSafeInteger(spk.exp));
  return spks.length ? { ik: { d: stored.ik.d, x: stored.ik.x }, spks: spks.slice(0, PREKEY_RING) } : null;
}

