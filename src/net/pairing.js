// Linking a new device to an identity (DESIGN.md §3.2).
//
// The new device shows a one-time code; the person types it on the main
// device (the one holding the root key). Both look for each other in a
// pairing room derived from the code, over the trackers and among tabs, and
// everything they say is encrypted with a key derived from the code. A tracker
// or anyone else in the room can't read or change a frame, and can't pass for
// either side.
//
// # Two ways to meet, one handshake
//
// A room only introduces two devices that can reach the same room. Trackers
// and rendezvous contracts are both doors into one (docs/FREENET.md §12), but
// a page on the public site has only the first and a page inside a Freenet
// container has only the second, and no node will give a public origin the
// second (§12.5). Those two can never meet in a room, however many doors the
// app opens — so for them the room is skipped and the person carries the
// introduction:
//
//   new  → main  a *link code*: the pairing code and an SDP offer
//   main → new   a *reply code*: the SDP answer
//
// Two pastes instead of one typed code, and then a WebRTC connection straight
// between the two devices — which the Freenet sandbox permits, measured:
// data channels and server-reflexive candidates both work there (§2.1). What
// the sandbox withholds is a socket to anything but the node, and this path
// asks for none. Nothing else changes: the same frame key derived from the
// same code, the same steps below, the same signed device claim. `meet()`
// finds a connection in a room; `meetOverConnection()` is handed one; both
// then run the identical conversation.
//
// Frames on the connection: { t: 'pair', iv, ct }, ct being AES-256-GCM of
// JSON { step, from, n, ...fields }. `from` ('main' | 'new') stops a frame from
// being reflected back to its sender, `n` (0, 1, … per direction) stops one
// from being replayed or reordered.
//
//   main → new   offer  { root, name }          whose device the new one becomes
//   new  → main  join   { key, name, proof }    its device key, and its signed agreement
//   main → new   keys   { encryption: { d, x } }  after publishing the device message
//   main → new   logs   { msgs }                the person's logs, in batches
//   main → new   done   { count }
//   new  → main  saved                          the new device stored all of it
//
// After `saved` both close the connection. The new device reloads as a device
// of the identity and from then on replicates like any peer.

import { b64url, fromB64url, utf8, fromUtf8, pipeBytes, randomBytes } from '../core/encoding.js';
import {
  decryptWithKey,
  encryptWithKey,
  exportEncryptionKeyPair,
  exportPublicKey,
  generateSigningKeyPair,
  hashB64url,
  importEncryptionKeyPair,
  secretKey,
} from '../core/crypto.js';
import { LIMITS, isAuthorId, isDeviceProof, signDeviceClaim } from '../core/feed.js';
import { linkDevices } from '../core/devices.js';
import { saveIdentity } from '../core/identity.js';
import { PAIRING_TOPIC_PREFIX } from './network.js';
import { isSessionDescription } from './peer.js';

// Crockford's base32: no I, L, O or U, so a code read aloud or retyped survives.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 20; // 100 bits
export const PAIRING_TIMEOUT_MS = 10 * 60_000;
const STEP_TIMEOUT_MS = 60_000;
const MAX_FRAME_CHARS = 512 * 1024;
const MAX_BATCH_CHARS = 64 * 1024;
const MAX_MESSAGES = 1_000_000;

/**
 * A pairing problem worth telling the person about. `code` says which problem,
 * so the interface can translate it (src/ui/i18n/errors.js); the message is the
 * English wording, which is what shows for a code a language has no entry for.
 */
export class PairingError extends Error {
  constructor(message, code = null, params = {}) {
    super(message);
    this.code = code;
    this.params = params;
  }
}

/** A new random code: CODE_LENGTH characters of CODE_ALPHABET. */
export function newPairingCode() {
  return [...randomBytes(CODE_LENGTH)].map((b) => CODE_ALPHABET[b & 31]).join('');
}

/** A code as typed (any case, spaces and dashes, O for 0, I or L for 1) in canonical form, or null. */
export function normalizePairingCode(input) {
  if (typeof input !== 'string') return null;
  const code = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : null;
}

/** For display: groups of five, e.g. "7K2QD-…". */
export const formatPairingCode = (code) => code.match(/.{1,5}/g).join('-');

/**
 * The room and the frame key a code stands for.
 *
 * FROZEN STRINGS. `wisp/pair/room/…` is hashed into the tracker topic and
 * `wisp/pair/v1` is the HKDF info for the frame key, so both are part of the
 * format rather than branding (docs/RENAME.md §4.3). Change either and a
 * renamed device and an older one derive a different room, or a different key,
 * and pairing fails by never connecting — which the interface can only report
 * as "keep both devices on this page" while nothing is wrong with either.
 */
export async function pairingSecrets(code) {
  const topic = PAIRING_TOPIC_PREFIX + (await hashB64url(utf8(`wisp/pair/room/${code}`))).slice(0, 22);
  const key = await secretKey(utf8(code), utf8('wisp/pair/v1'), utf8('frames'));
  return { topic, key };
}

// ------------------------------------------------------- codes carried by hand
//
// FROZEN STRINGS, for the same reason as the two above (docs/RENAME.md §4.3):
// a device on an older build has to recognise a code a newer one shows.
//
// A link code carries the pairing code as well as the offer, so the person
// pastes one thing rather than pasting an offer *and* typing a code. That
// makes it as secret as the typed code is, and no more: whoever holds either
// one can answer as the main device. It is not a code to send through a chat
// — which is exactly what an invite code (manual-signaling.js) is for, and why
// these are a separate format with their own prefix rather than that one.

export const LINK_CODE_PREFIX = 'p2pl1.';
export const LINK_REPLY_PREFIX = 'p2pl1a.';
const MAX_LINK_CHARS = 32 * 1024;
const MAX_LINK_BYTES = 64 * 1024;

/** Whether `text` looks like a link code — enough to route it, not to trust it. */
export const isLinkCode = (text) => typeof text === 'string' && text.replace(/\s+/g, '').startsWith(LINK_CODE_PREFIX);

/** Whether `text` looks like a reply code. */
export const isLinkReply = (text) => typeof text === 'string' && text.replace(/\s+/g, '').startsWith(LINK_REPLY_PREFIX);

const packLink = async (prefix, payload) =>
  prefix + b64url(await pipeBytes(utf8(JSON.stringify(payload)), new CompressionStream('deflate-raw')));

async function unpackLink(text, prefix, what) {
  const compact = typeof text === 'string' ? text.replace(/\s+/g, '') : '';
  if (!compact.startsWith(prefix) || compact.length > MAX_LINK_CHARS) {
    throw new PairingError(`That is not ${what}.`, 'pairing.notALinkCode');
  }
  try {
    const bytes = fromB64url(compact.slice(prefix.length));
    return JSON.parse(fromUtf8(await pipeBytes(bytes, new DecompressionStream('deflate-raw'), MAX_LINK_BYTES)));
  } catch {
    throw new PairingError('That code is damaged — copy the whole of it.', 'pairing.damagedLinkCode');
  }
}

/** The new device's code: the pairing code and the offer, in one string to paste. */
export async function encodeLinkCode(code, description) {
  if (!normalizePairingCode(code)) throw new TypeError('invalid pairing code');
  if (!isSessionDescription(description, 'offer')) throw new TypeError('invalid offer');
  return packLink(LINK_CODE_PREFIX, { c: code, s: description.sdp });
}

/** A link code as { code, description }, or a PairingError the person can read. */
export async function decodeLinkCode(text) {
  const payload = await unpackLink(text, LINK_CODE_PREFIX, 'a link code');
  const code = normalizePairingCode(payload?.c);
  const description = { type: 'offer', sdp: payload?.s };
  if (!code || !isSessionDescription(description, 'offer')) {
    throw new PairingError('That code is damaged — copy the whole of it.', 'pairing.damagedLinkCode');
  }
  return { code, description };
}

/** The main device's answer, for the person to carry back. */
export async function encodeLinkReply(description) {
  if (!isSessionDescription(description, 'answer')) throw new TypeError('invalid answer');
  return packLink(LINK_REPLY_PREFIX, { s: description.sdp });
}

/** A reply code as a session description, or a PairingError the person can read. */
export async function decodeLinkReply(text) {
  const payload = await unpackLink(text, LINK_REPLY_PREFIX, 'a reply code');
  const description = { type: 'answer', sdp: payload?.s };
  if (!isSessionDescription(description, 'answer')) {
    throw new PairingError('That code is damaged — copy the whole of it.', 'pairing.damagedLinkCode');
  }
  return description;
}

/** One side of the encrypted conversation on one connection. */
class PairChannel {
  #conn;
  #key;
  #role;
  #sent = 0;
  #received = 0;
  #queue = Promise.resolve();
  #inbox = [];
  #waiter = null;
  #failure = null;
  #off = [];

  constructor(conn, key, role) {
    this.#conn = conn;
    this.#key = key;
    this.#role = role;
    this.#off.push(
      conn.on('message', (data) => {
        this.#queue = this.#queue.then(() => this.#onData(data));
      }),
      conn.on('close', () => this.#fail(new PairingError('The connection to the other device closed.', 'pairing.closed'))),
    );
  }

  async send(step, fields = {}) {
    const plain = utf8(JSON.stringify({ ...fields, step, from: this.#role, n: this.#sent++ }));
    this.#conn.send(JSON.stringify({ t: 'pair', ...(await encryptWithKey(this.#key, plain)) }));
  }

  /** The next frame, which must be one of `steps`. */
  next(steps, timeout = STEP_TIMEOUT_MS) {
    if (this.#failure) return Promise.reject(this.#failure);
    const frame = this.#inbox.shift();
    if (frame) return Promise.resolve(this.#expect(frame, steps));
    const waiting = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#fail(new PairingError('The other device stopped answering.', 'pairing.stoppedAnswering')), timeout);
      this.#waiter = {
        resolve: (f) => {
          clearTimeout(timer);
          try {
            resolve(this.#expect(f, steps));
          } catch (err) {
            reject(err);
          }
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };
    });
    // close() settles a step nobody is waiting for any more, so the rejection
    // must already count as handled or it would take the process down.
    waiting.catch(() => {});
    return waiting;
  }

  close() {
    for (const off of this.#off) off();
    this.#off = [];
    // Closing is itself a failure, recorded before anything else: the steps
    // are a sequence, and `pair` may be between two of them when this runs —
    // on a cancelled pairing, or on the route that lost a race with the other
    // one. Without this, the next `next()` would arm a fresh minute-long
    // timer on a connection that is already gone, and hold the page (and a
    // test run) open waiting for it.
    this.#failure ??= new PairingError('The connection to the other device closed.', 'pairing.closed');
    this.#conn.close();
    const waiter = this.#waiter;
    this.#waiter = null;
    // A step we have stopped waiting for must not keep its minute-long timer
    // armed: the waiter clears that timer on its way out. Without this, a
    // channel closed mid-step fails a minute later, on a pairing that is over.
    waiter?.reject(this.#failure);
  }

  /** Resolves when the other side closes the connection, or after `timeout` ms. */
  closedByOther(timeout) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeout);
      this.#off.push(
        this.#conn.on('close', () => {
          clearTimeout(timer);
          resolve();
        }),
      );
    });
  }

  #expect(frame, steps) {
    if (![steps].flat().includes(frame.step)) {
      throw new PairingError('The other device sent something unexpected.', 'pairing.unexpected');
    }
    return frame;
  }

  async #onData(data) {
    if (this.#failure) return;
    let frame;
    try {
      if (typeof data !== 'string' || data.length > MAX_FRAME_CHARS) throw new Error('bad frame');
      const outer = JSON.parse(data);
      if (outer?.t !== 'pair') throw new Error('not a pairing frame');
      frame = JSON.parse(fromUtf8(await decryptWithKey(this.#key, outer)));
    } catch {
      // Not encrypted with this code: someone else in the room, or junk.
      return this.#fail(new PairingError('The other device doesn’t have this code.', 'pairing.wrongCode'));
    }
    if (frame === null || typeof frame !== 'object' || frame.from === this.#role || frame.n !== this.#received++) {
      return this.#fail(new PairingError('The other device sent something unexpected.', 'pairing.unexpected'));
    }
    if (this.#waiter) {
      const waiter = this.#waiter;
      this.#waiter = null;
      waiter.resolve(frame);
    } else this.#inbox.push(frame);
  }

  #fail(err) {
    if (this.#failure) return;
    this.#failure = err;
    const waiter = this.#waiter;
    this.#waiter = null;
    waiter?.reject(err);
    this.close();
  }
}

const cleanName = (name, fallback) => (typeof name === 'string' && name.trim() ? name.trim().slice(0, LIMITS.nameLength) : fallback);

/**
 * The main device's side, on one connection: link the device at the other
 * end and send it what it needs. Returns { key, name } of the new device.
 */
export async function pairAsMain(channel, { identity, store, name }) {
  if (!identity.isRoot) throw new PairingError('Devices are added on your main device.', 'pairing.mainDeviceOnly');
  await channel.send('offer', { root: identity.id, name: name ?? null });

  const join = await channel.next('join');
  const key = join.key;
  if (!isAuthorId(key) || key === identity.id || !(await isDeviceProof(key, join.proof, identity.id))) {
    throw new PairingError('The other device sent an invalid key.', 'pairing.invalidKey');
  }
  const deviceName = cleanName(join.name, 'Device');
  const known = linkDevices(store).device(key);
  if (known && known.root !== identity.id) {
    throw new PairingError('That device belongs to another identity.', 'pairing.otherIdentity');
  }
  if (known && !known.active) {
    throw new PairingError(
      'That device was removed from your identity. Link it again with a new code from its welcome page.',
      'pairing.wasRemoved',
    );
  }
  if (!known) await store.publish(identity, 'device', { key, name: deviceName, active: true, proof: join.proof });

  await channel.send('keys', { encryption: await exportEncryptionKeyPair(identity.keyPairs.encryption) });
  const msgs = linkDevices(store)
    .logsOf(identity.id)
    .flatMap((author) => store.entries(author).map((entry) => entry.msg));
  let batch = [];
  let size = 0;
  for (const msg of msgs) {
    const length = JSON.stringify(msg).length;
    if (batch.length && size + length > MAX_BATCH_CHARS) {
      await channel.send('logs', { msgs: batch });
      batch = [];
      size = 0;
    }
    batch.push(msg);
    size += length;
  }
  if (batch.length) await channel.send('logs', { msgs: batch });
  await channel.send('done', { count: msgs.length });
  await channel.next('saved');
  return { key, name: deviceName };
}

/**
 * The new device's side, on one connection. `save({ root, keyPairs, msgs })`
 * stores what arrived; when it resolves, the main device is told.
 * Returns { root, name } of the identity joined.
 */
export async function pairAsNew(channel, { signing, name, save }) {
  const offer = await channel.next('offer');
  const key = await exportPublicKey(signing.publicKey);
  if (!isAuthorId(offer.root) || offer.root === key) {
    throw new PairingError('The other device sent an invalid identity.', 'pairing.invalidIdentity');
  }
  await channel.send('join', { key, name, proof: await signDeviceClaim(signing.privateKey, offer.root) });

  let encryption;
  try {
    encryption = await importEncryptionKeyPair((await channel.next('keys')).encryption);
  } catch (err) {
    throw err instanceof PairingError ? err : new PairingError('The other device sent an invalid key.', 'pairing.invalidKey');
  }
  const msgs = [];
  for (;;) {
    const frame = await channel.next(['logs', 'done']);
    if (frame.step === 'done') {
      if (frame.count !== msgs.length) {
        throw new PairingError('Not everything arrived from the other device.', 'pairing.incomplete');
      }
      break;
    }
    if (!Array.isArray(frame.msgs) || msgs.length + frame.msgs.length > MAX_MESSAGES) {
      throw new PairingError('The other device sent something unexpected.', 'pairing.unexpected');
    }
    msgs.push(...frame.msgs);
  }
  await save({ root: offer.root, keyPairs: { signing, encryption, root: offer.root }, msgs });
  await channel.send('saved');
  // Closing now could drop `saved` on its way out: the main device closes once it has it.
  await channel.closedByOther(3_000);
  return { root: offer.root, name: typeof offer.name === 'string' ? offer.name : null };
}

/**
 * Store what a new device received, then make it a device of the identity
 * from the next start. Refuses if the logs don't link this device, or if the
 * encryption key isn't the one the identity's profile publishes.
 */
export async function saveLinkedDevice({ backend, store }, { root, keyPairs, msgs }) {
  const results = await store.ingestMany(msgs);
  if (results.some((r) => r.status !== 'added' && r.status !== 'duplicate')) {
    throw new PairingError('Some of what the other device sent was invalid.', 'pairing.invalidMessages');
  }
  const key = await exportPublicKey(keyPairs.signing.publicKey);
  const link = linkDevices(store).device(key);
  if (link?.root !== root || !link.active) {
    throw new PairingError('The other device didn’t link this one.', 'pairing.notLinked');
  }
  const profile = store.entries(root).findLast((entry) => entry.msg.type === 'profile');
  if (profile && profile.msg.body.enc !== (await exportPublicKey(keyPairs.encryption.publicKey))) {
    throw new PairingError('The other device sent a key that doesn’t match its profile.', 'pairing.keyMismatch');
  }
  await saveIdentity(backend, keyPairs);
}

/**
 * Wait in the pairing room of `code` for the other device, and run `pair`
 * (channel) => result on each connection that opens there until one succeeds.
 * A connection from someone without the code just fails. Rejects with a
 * PairingError on `timeout`, or when `signal` aborts.
 */
export async function meet({ network, code, role, pair, signal, timeout = PAIRING_TIMEOUT_MS }) {
  const { topic, key } = await pairingSecrets(code);
  if (signal?.aborted) throw new PairingError('Cancelled.', 'pairing.cancelled');
  return new Promise((resolve, reject) => {
    const channels = new Set();
    let lastError = null;
    let finished = false;
    const finish = (err, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      off();
      signal?.removeEventListener('abort', onAbort);
      network.leavePairing(topic);
      for (const channel of channels) channel.close();
      if (err) reject(err);
      else resolve(value);
    };
    const onAbort = () => finish(new PairingError('Cancelled.', 'pairing.cancelled'));
    const timer = setTimeout(
      () =>
        finish(
          lastError ??
            new PairingError('No device answered. Check the code, and that both devices are online.', 'pairing.noAnswer'),
        ),
      timeout,
    );
    signal?.addEventListener('abort', onAbort);
    const off = network.on('pairing', async (peer, t) => {
      if (t !== topic) return; // another pairing's
      if (finished) return peer.close();
      const channel = new PairChannel(peer, key, role);
      channels.add(channel);
      try {
        const value = await pair(channel);
        channels.delete(channel);
        channel.close();
        finish(null, value);
      } catch (err) {
        channels.delete(channel);
        channel.close();
        // Once a device has paired, finish() closes the other attempts: their
        // channels fail because we hung up, which is not a failure to report.
        if (finished) return;
        lastError =
          err instanceof PairingError
            ? err
            : new PairingError(`Linking failed: ${err?.message ?? err}`, 'pairing.failed', {
                reason: String(err?.message ?? err),
              });
        console.warn('pairing attempt failed', err);
      }
    });
    if (!network.joinPairing(topic)) {
      finish(
        new PairingError('Turn on Internet or Tabs connections (Network section) to link a device.', 'pairing.discoveryOff'),
      );
    }
  });
}

/** Resolves when `peer` opens; rejects if it closes, aborts or never opens. */
function whenOpen(peer, { signal, timeout }) {
  // Both answered before the fast path, not after: a peer that is already open
  // must not smuggle an abort past this (that left a pairing step waiting on a
  // connection nobody wanted, with a minute-long timer holding the page open).
  if (signal?.aborted) return Promise.reject(new PairingError('Cancelled.', 'pairing.cancelled'));
  if (peer.isOpen) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const off = [];
    const settle = (err) => {
      for (const stop of off) stop();
      off.length = 0;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(
      () => settle(new PairingError('The other device never connected.', 'pairing.neverConnected')),
      timeout,
    );
    const onAbort = () => settle(new PairingError('Cancelled.', 'pairing.cancelled'));
    off.push(
      peer.on('open', () => settle(null)),
      peer.on('close', () => settle(new PairingError('The connection to the other device closed.', 'pairing.closed'))),
    );
    signal?.addEventListener('abort', onAbort);
    if (signal?.aborted) onAbort();
  });
}

/**
 * The same conversation as `meet`, on a connection the person introduced by
 * hand rather than one a room produced (see the header). `peer` may still be
 * connecting: the handshake starts when it opens.
 *
 * The caller owns `peer` until this resolves and not after — the channel closes
 * it on the way out, whether the pairing worked or not.
 */
export async function meetOverConnection({ peer, code, role, pair, signal, timeout = PAIRING_TIMEOUT_MS }) {
  let channel = null;
  let aborted = signal?.aborted ?? false;
  // Registered before the first await and read after every one of them. An
  // abort is a single event: a listener added later than it would never hear
  // it, and a `signal.aborted` read earlier than it cannot know about it.
  const onAbort = () => {
    aborted = true;
    channel?.close();
  };
  signal?.addEventListener('abort', onAbort);
  const cancelled = () => new PairingError('Cancelled.', 'pairing.cancelled');
  try {
    if (aborted) throw cancelled();
    const { key } = await pairingSecrets(code);
    if (aborted) throw cancelled();
    await whenOpen(peer, { signal, timeout });
    if (aborted) throw cancelled();
    channel = new PairChannel(peer, key, role);
    return await pair(channel);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    // The channel closes the connection with it; without one there is nothing
    // else holding the connection open, so it closes here.
    if (channel) channel.close();
    else peer.close();
  }
}

/**
 * Devices of the identity of one browser profile, as the interface uses them.
 *
 * `sessions` and `groups` are the messaging state a removal has to touch
 * (docs/MESSAGING.md §12): a device removed from an identity keeps whatever
 * keys it already holds, so what removal can do is make sure nothing *new*
 * reaches it. Without them `remove` is what it was before groups existed — the
 * `device` message and nothing else.
 */
export function createDeviceService({ backend, store, identity, network, sessions = null, groups = null }) {
  return {
    /**
     * New device: create this device's key and the ways to be found.
     *
     *   code      the short code to type on the main device
     *   linkCode  a promise of the long code to paste there instead, which
     *             needs no room and so crosses between the public site and a
     *             Freenet container (see the header)
     *   reply     (text) => apply the main device's answer to that long code
     *   done      resolves with { root, name } once linked, by either route;
     *             reload the page then
     *
     * Both routes run at once and share one pairing code, so they are one
     * pairing with two ways in rather than two pairings: whichever the main
     * device answers is the one that links this browser, and the other is
     * dropped. A failure on the pasted route is reported as soon as it
     * happens; a failure to find anyone in the room is reported only when the
     * room gives up, because until then the person may still be pasting.
     */
    link(name) {
      const code = newPairingCode();
      const controller = new AbortController();
      const signing = generateSigningKeyPair();
      const pair = (channel, keys) =>
        pairAsNew(channel, {
          signing: keys,
          name: cleanName(name, 'Device'),
          save: (data) => saveLinkedDevice({ backend, store }, data),
        });

      let settle = null;
      const done = new Promise((resolve, reject) => {
        settle = (err, value) => {
          settle = () => {};
          controller.abort(); // whichever route lost stops here
          if (err) reject(err);
          else resolve(value);
        };
      });

      // The room, through every door this copy has.
      signing
        .then((keys) => meet({ network, code, role: 'new', signal: controller.signal, pair: (ch) => pair(ch, keys) }))
        .then(
          (value) => settle(null, value),
          (err) => settle(err),
        );

      // The connection carried by hand. Its own failures are the caller's to
      // show (`reply` rejects), so they do not settle `done` before the room
      // has had its ten minutes — except a failure after the two devices were
      // actually talking, which is the answer to what the person just did.
      const connection = network.createLinkConnection();
      const linkCode = connection.then(({ description }) => encodeLinkCode(code, description));
      // The interface may never ask for it — the short code is enough wherever
      // the two devices share a room — and a browser with no peer connections
      // to give must not turn that into an unhandled rejection. Whoever does
      // ask still gets the failure: this marks it handled, it does not hide it.
      linkCode.catch(() => {});
      let replied = false;
      Promise.all([signing, connection])
        .then(([keys, { peer }]) =>
          meetOverConnection({ peer, code, role: 'new', signal: controller.signal, pair: (ch) => pair(ch, keys) }),
        )
        .then(
          (value) => settle(null, value),
          (err) => replied && settle(err),
        );

      return {
        code,
        linkCode,
        async reply(text) {
          const answer = await decodeLinkReply(text);
          const { peer } = await connection;
          replied = true;
          if (!(await peer.acceptAnswer(answer))) {
            throw new PairingError('That reply code was already used.', 'pairing.replyUsed');
          }
        },
        done,
        cancel: () => controller.abort(),
      };
    },

    /**
     * Main device: answer the link code a new device is showing. Returns
     * { code, done } — `code` is the reply to carry back, and `done` resolves
     * with { key, name } once that device has everything.
     */
    async addByLinkCode(text, { signal } = {}) {
      if (!identity.isRoot) {
        throw new PairingError('Devices are added on your main device.', 'pairing.mainDeviceOnly');
      }
      const { code, description } = await decodeLinkCode(text);
      const { peer, description: answer } = await network.acceptLinkConnection(description);
      const name = store.entries(identity.id).findLast((entry) => entry.msg.type === 'profile')?.msg.body.name ?? null;
      const done = meetOverConnection({
        peer,
        code,
        role: 'main',
        signal,
        pair: (channel) => pairAsMain(channel, { identity, store, name }),
      });
      return { code: await encodeLinkReply(answer), done };
    },

    /** Main device: link the device showing `code`. Resolves with { key, name }. */
    add(code, { signal } = {}) {
      if (!identity.isRoot) {
        return Promise.reject(new PairingError('Devices are added on your main device.', 'pairing.mainDeviceOnly'));
      }
      const normalized = normalizePairingCode(code);
      if (!normalized) {
        return Promise.reject(
          new PairingError(`A code has ${CODE_LENGTH} letters and digits.`, 'pairing.badCodeLength', { length: CODE_LENGTH }),
        );
      }
      const name = store.entries(identity.id).findLast((entry) => entry.msg.type === 'profile')?.msg.body.name ?? null;
      return meet({ network, code: normalized, role: 'main', signal, pair: (channel) => pairAsMain(channel, { identity, store, name }) });
    },

    /**
     * Main device: stop counting a device's messages after the last one this
     * browser holds, and take it out of everything that would still carry a
     * message to it (docs/MESSAGING.md §12).
     *
     * Three steps, in this order, because each depends on the one before:
     *
     *   1. the `device` message, which is what makes the device removed — and
     *      what makes `bundlesOf` stop offering its prekeys, so steps 2 and 3
     *      address the devices that are left rather than all of them;
     *   2. every group epoch rolls, with new sender chains for the members
     *      that remain. The removed device holds the current epoch's chains
     *      and nothing can take those back, so what a roll does is stop it
     *      reading what follows — post-compromise security applied to a device
     *      that is no longer part of us;
     *   3. the pairwise sessions with it are dropped, so a later message to
     *      that identity's own devices starts a handshake instead of
     *      continuing a chain the removed device could follow.
     *
     * A device removed while offline cannot be made to forget anything, and
     * the window is until the removal reaches the others (§12). This closes
     * what is closeable and the interface says which part that was.
     *
     * @returns {Promise<null | { name, groups, sessions }>} null if there was
     *   nothing to remove.
     */
    async remove(key) {
      const device = linkDevices(store).device(key);
      if (!identity.isRoot || device?.root !== identity.id || !device.active) return null;
      await store.publish(identity, 'device', { key, name: device.name, active: false, upTo: store.latest(key)?.seq ?? 0 });
      const rolled = (await groups?.rekeyAll()) ?? 0;
      const dropped = (await sessions?.forget(key)) ?? 0;
      return { name: device.name, groups: rolled, sessions: dropped };
    },
  };
}
