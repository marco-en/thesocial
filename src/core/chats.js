// Conversations: the service that turns `dm` and `chat` messages into readable
// history, and writes new ones (docs/MESSAGING.md, stages A and B).
//
// Two envelopes, one conversation. Which one a message is written in is not a
// setting: it is what the other side can read.
//
//   - **`chat`, the ratcheted frame** (stage B), whenever the person has a
//     device with a prekey bundle this device can start a session with. Forward
//     secret and post-compromise secure (§4); the message key is spent on
//     first use, so the plaintext kept here is the only copy there will ever be.
//   - **`dm`, the sealed box** (stage A), when they have none. That is what a
//     client running release 1 looks like — it accepts `chat` and can read
//     nothing of it (§18) — and it is also §4.2's "first contact when the
//     sender holds no prekey bundle for the recipient yet". It has no forward
//     secrecy, and the interface says so (§14).
//
// A conversation that began in stage A keeps its sealed history and continues
// in ratcheted frames: the break §18 describes is in the envelope, not in what
// the person sees. A `Chats` built with no `sessions` is a release-1 client: it
// writes sealed boxes and ignores every frame.
//
// A DM is a message in the sender's own log (chat.js), so this is the one part
// of the app that cannot read what it holds until it tries. Every `dm` that
// reaches this device is opened once, with our X25519 key; the ones that open
// are ours, the rest belong to conversations between other people and are
// never tried again. A `chat` frame is cheaper: its author names the session it
// could belong to, and a lookup tag names the message (sessions.js).
//
//   - **Opening once.** A trial decryption costs a key agreement per entry in
//     the box, so repeating it for every DM in the store on every startup
//     would cost more as the network grows. The plaintext of what opened is
//     kept (`chatMessages`), and how far each log has been scanned is kept
//     with it (`chatScan`), so a restart opens nothing it has opened before
//     and retries nothing that was never ours.
//   - **The plaintext is a second copy of private content**, in the clear in
//     IndexedDB. It adds no exposure in stage A: the ciphertext is right
//     beside it and our key opens it. Stage B, where a message key is
//     discarded after use, is where this copy becomes the only one.
//   - **A DM from a device log** (§3.2) is attributed to the person that
//     device belongs to. One can arrive before the `device` message that links
//     it, which would make `from` disagree with the log's person; those are
//     held aside with their payload and re-checked as links arrive, rather
//     than dropped for good.
//
// A conversation is keyed by the other person (their root id) — or, in stage
// C, by a **group id**, which has the same shape because it is a SHA-256 too
// (groups.js). So one list holds both, one read mark means the same thing in
// both, and `#accepted` and `#declined` needed no second home: a group
// invitation from someone you do not follow is a message request like any
// other (§11). What differs is where a frame's keys come from — a pairwise
// session for a 1:1, the sender's chain for the epoch in a group (§4.5) — and
// that a group's messages are ordered by the clocks they carry rather than by
// time alone (§6.3, causal.js).
//
// A conversation's state is local and published nowhere: whether it was
// accepted, what has been read.
//
// Events: 'change' whenever the history, a read mark or a conversation's state
// changed.

import { Emitter } from './emitter.js';
import { linkDevices } from './devices.js';
import { followsOf } from './views.js';
import {
  ChatError,
  MAX_PAYLOAD_BYTES,
  blobsOf,
  framePayloadOf,
  groupMessageFrom,
  groupPayloadOf,
  isControlPayload,
  isFramePayload,
  isGroupPayload,
  isPayload,
  messageFrom,
  openSealedBox,
  payloadOf,
  plaintextOf,
  sealPayload,
  unpad,
} from './chat.js';
import { clockFor, clockFromWire, clockToWire, groupSummary } from './causal.js';
import { deviceIndex } from './epochs.js';
import { fromUtf8 } from './encoding.js';
import { isAuthorId, isMentionList } from './feed.js';
import { isWakeKey } from './wake.js';

const SCAN_KEY = 'chatScan';
const STATE_KEY = 'chatState';
// Payloads held aside for a device link that may never come (see #tryOpen).
const MAX_DEFERRED = 64;
// Frames held aside for the message that would make them readable: the sender
// device's prekey bundle, or the `device` message saying whose device it is.
// Bounded, because anyone can write a frame nobody can open (see #holdFrame).
const MAX_HELD_FRAMES = 64;
// A burst of incoming messages costs one pass over the logs, not one each.
const PASS_DELAY_MS = 50;

export { ChatError };

/** Sort time: the sender's claim, never later than when this device saw it (DESIGN.md §4). */
const timeOf = (message) => Math.min(message.ts, message.receivedAt);

const oldestFirst = (a, b) => timeOf(a) - timeOf(b) || (a.id < b.id ? -1 : 1);

/** Where a conversation sorts in the list: its last message, or when it began. */
const startOf = (conversation) => (conversation.last ? timeOf(conversation.last) : (conversation.startedAt ?? 0));

/**
 * The X25519 key someone published in their profile, or null. Profiles count
 * only in the root log (§3.2), so that is the only log read here.
 */
export function encKeyOf(store, person) {
  let enc = null;
  for (const { msg } of store.entries(person)) if (msg.type === 'profile') enc = msg.body.enc;
  return enc;
}

export class Chats extends Emitter {
  #backend;
  #store;
  #blobs;
  #identity;
  #sessions;
  #groups;
  #messages = new Map(); // message id -> record
  #deferred = new Map(); // message id -> { entry, payload }: opened, but its log's person isn't known yet
  #held = new Map(); // message id -> entry: a frame waiting for the keys that would open it
  #keyNews = false; // a pass saw a `prekeys` or `device` message: the held frames are worth retrying
  #scanned = new Map(); // log -> the seq up to which it has been tried
  #read = new Map(); // partner -> sort time of the newest message read
  #resets = new Map(); // partner -> when a session with them last re-handshaked (§13)
  #accepted = new Set();
  #declined = new Set();
  #queue = Promise.resolve();
  #pending = false; // a pass is already scheduled
  #dirty = new Set(); // message ids not yet written
  #scanning = true;
  #snapshot = null;
  #refs = null; // attachment hash -> { bytes, author, keep }, rebuilt on demand
  #unsubscribe = null;

  /**
   * @param {object}    options
   * @param {object}    options.backend   storage (IdbBackend or MemoryBackend)
   * @param {Store}     options.store
   * @param {BlobStore} options.blobs     attachments, as ciphertext
   * @param {object}    options.identity
   * @param {Sessions=} options.sessions  stage B's ratchet; without it this is
   *   a release-1 client: sealed boxes only, every frame ignored.
   * @param {Groups=}   options.groups    stage C's groups; without it a group
   *   frame is a frame like any other that nothing here can open.
   */
  constructor({ backend, store, blobs, identity, sessions = null, groups = null }) {
    super();
    this.#backend = backend;
    this.#store = store;
    this.#blobs = blobs;
    this.#identity = identity;
    this.#sessions = sessions;
    this.#groups = groups;
  }

  /** The ratchet, or null on a client that has none. */
  get sessions() {
    return this.#sessions;
  }

  /** The group service, or null on a client that has none. */
  get groups() {
    return this.#groups;
  }

  /** Load what was opened before, open what has arrived since, then follow the store. */
  async open() {
    for (const record of await this.#backend.loadChatMessages()) this.#messages.set(record.id, record);
    const scan = (await this.#backend.getMeta(SCAN_KEY)) ?? {};
    for (const [log, seq] of Object.entries(scan)) if (isAuthorId(log) && Number.isInteger(seq)) this.#scanned.set(log, seq);
    const state = (await this.#backend.getMeta(STATE_KEY)) ?? {};
    for (const [partner, at] of Object.entries(state.read ?? {})) if (isAuthorId(partner)) this.#read.set(partner, Number(at) || 0);
    for (const [partner, at] of Object.entries(state.resets ?? {})) if (isAuthorId(partner)) this.#resets.set(partner, Number(at) || 0);
    for (const partner of state.accepted ?? []) if (isAuthorId(partner)) this.#accepted.add(partner);
    for (const partner of state.declined ?? []) if (isAuthorId(partner)) this.#declined.add(partner);
    // A handshake that does not continue the old chain is reported, not hidden:
    // it is what a restore or a reinstall looks like from this side (§13).
    this.#sessions?.on('reset', (remote) => this.#noteReset(remote));
    // A group's membership is part of what the conversation list shows, so a
    // change to it is a change here.
    this.#groups?.on('change', () => this.#invalidate());

    // Through the queue, not directly: a message can arrive while the first
    // pass runs, and two passes at once would open the same entry twice.
    this.#unsubscribe = this.#store.on('message', () => this.#schedule());
    await this.#schedule();
    this.#scanning = false;
    this.#invalidate();
    return this;
  }

  stop() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  /** True until the first pass over the store has finished. */
  get scanning() {
    return this.#scanning;
  }

  /**
   * Resolve when nothing is left to read: every pass scheduled by a message
   * that has arrived has run, including the ones those passes caused by
   * publishing something themselves — a group's keys go out during a pass
   * (groups.js), and that is a message in our own log like any other.
   *
   * A pass is scheduled on a timer, so "has this arrived yet" cannot be asked
   * of the snapshot alone: a store that has just ingested a frame and a store
   * that will never open it look exactly the same. This is the question
   * instead, and it is the one a caller that wants to back up or shut down
   * after a burst of replication also wants to ask.
   */
  async idle() {
    for (let i = 0; i < 100; i++) {
      await this.#queue;
      if (!this.#pending) return;
    }
  }

  // ------------------------------------------------------------ reads

  /**
   * Everything the interface needs, rebuilt when something changed:
   *   { conversations, unreadTotal, requests, scanning }
   * conversations: [{ partner, messages, last, unread, state }], newest first.
   */
  snapshot() {
    if (this.#snapshot) return this.#snapshot;
    const byKey = new Map();
    for (const message of this.#messages.values()) {
      const key = message.group ?? message.partner;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(message);
    }
    // A group with nothing said in it yet is still a conversation: it exists
    // because somebody made it or invited us into it.
    for (const group of this.#groups?.list() ?? []) if (!byKey.has(group.id)) byKey.set(group.id, []);

    const follows = followsOf(this.#store, this.#identity.id);
    const conversations = [];
    for (const [key, messages] of byKey) {
      // `view` and not `get`: a group we have left keeps its history (§6.2),
      // and that history is still a group's. Read through `get` it would come
      // out as a conversation with a person whose id is the group's.
      const group = this.#groups?.view(key) ?? null;
      conversations.push(group ? this.#groupConversation(group, messages, follows) : this.#directConversation(key, messages, follows));
    }
    conversations.sort((a, b) => startOf(b) - startOf(a));
    const open = conversations.filter((c) => c.state === 'open');
    this.#snapshot = Object.freeze({
      scanning: this.#scanning,
      conversations,
      open,
      requests: conversations.filter((c) => c.state === 'request'),
      unreadTotal: open.reduce((n, c) => n + c.unread, 0),
    });
    return this.#snapshot;
  }

  /** A conversation with one person: ordered by time, in one of two envelopes. */
  #directConversation(partner, messages, follows) {
    messages.sort(oldestFirst);
    const readAt = this.#read.get(partner) ?? 0;
    return {
      key: partner,
      partner,
      group: null,
      messages,
      last: messages[messages.length - 1] ?? null,
      unread: messages.filter((m) => !m.outgoing && timeOf(m) > readAt).length,
      state: this.#stateOf(partner, messages, follows),
      // What the next message will be written in, and whether any of the
      // history is in the envelope that has no forward secrecy (§14).
      encryption: this.#envelopeFor(partner),
      legacy: messages.some((message) => message.kind !== 'ratchet'),
      resetAt: this.#resets.get(partner) ?? null,
      gaps: 0,
    };
  }

  /**
   * A group conversation (§6.3). Three things come out of the clocks the
   * frames carry and nothing else: the order they are shown in, how many other
   * member devices have read each one, and whether a frame some member has
   * seen has not reached us.
   */
  #groupConversation(group, messages, follows) {
    const { ordered, gaps, acked } = groupSummary(messages);
    const readAt = this.#read.get(group.id) ?? 0;
    return {
      key: group.id,
      partner: null,
      group,
      messages: ordered.map((message) => ({ ...message, delivered: acked.get(message.id) ?? 0 })),
      last: ordered[ordered.length - 1] ?? null,
      unread: ordered.filter((m) => !m.outgoing && timeOf(m) > readAt).length,
      state: this.#groupStateOf(group, follows),
      // A group is ratcheted or it does not exist: there is no sealed envelope
      // for a group, and stage A never had one (§21).
      encryption: 'ratchet',
      legacy: false,
      resetAt: null,
      gaps,
      startedAt: group.joinedAt,
    };
  }

  /** One conversation, or an empty one for a person or group never written in. */
  conversation(key) {
    const held = this.snapshot().conversations.find((c) => c.key === key);
    if (held) return held;
    // A group nothing was ever said in, that we have since left: it is not in
    // the snapshot, because neither a message nor `list()` puts it there.
    const group = this.#groups?.view(key);
    if (group) return this.#groupConversation(group, [], followsOf(this.#store, this.#identity.id));
    return {
      key,
      partner: key,
      group: null,
      messages: [],
      last: null,
      unread: 0,
      state: 'open',
      encryption: this.#envelopeFor(key),
      legacy: false,
      resetAt: this.#resets.get(key) ?? null,
      gaps: 0,
    };
  }

  /**
   * The people whose logs a conversation depends on: the logs to keep asking
   * peers for. A group's are every member's, because a group frame is a
   * message in its sender's own log like any other (groups.js).
   */
  partners() {
    const people = new Set();
    for (const conversation of this.snapshot().conversations) {
      if (conversation.state === 'declined' || !conversation.partner) continue;
      people.add(conversation.partner);
    }
    for (const root of this.#groups?.memberLogs() ?? []) people.add(root);
    return people;
  }

  /** Every group this device is in, as the interface sees them. */
  groupList() {
    return this.#groups?.list() ?? [];
  }

  /**
   * What an attachment blob is, for the image layer (DESIGN.md §7.2, which
   * otherwise only knows the blobs a signed post names): its ciphertext
   * length, a log that holds it, and that it is never evicted.
   */
  blobRef(hash) {
    if (!this.#refs) {
      this.#refs = new Map();
      for (const message of this.#messages.values()) {
        for (const version of blobsOf(message)) {
          // The first message to carry a blob is the log to ask peers for.
          if (!this.#refs.has(version.hash)) this.#refs.set(version.hash, { bytes: version.bytes, author: message.author, keep: true });
        }
      }
    }
    return this.#refs.get(hash) ?? null;
  }

  /**
   * Whether someone can be written to at all: a ratcheted frame needs a prekey
   * bundle from one of their devices, a sealed box the key from their profile.
   * Either is enough, and which one is used is #envelopeFor's answer.
   */
  canWriteTo(target) {
    const group = this.#groups?.view(target);
    if (group) return group.isMember;
    return this.#envelopeFor(target) === 'ratchet' || Boolean(encKeyOf(this.#store, target));
  }

  /**
   * Whether somebody could be in a group with us. A group frame is ratcheted
   * or it does not exist — there is no sealed envelope for one (§6.2) — so
   * this asks for a usable prekey bundle and nothing less, which is also what
   * `Groups` refuses a member for (`chat.noDevice`). The interface asks it
   * before offering a name rather than after a refusal.
   */
  canJoinGroup(person) {
    if (!this.#groups || person === this.#identity.id) return false;
    return Boolean(this.#sessions?.canReach(person));
  }

  /** 'ratchet' if the next message to `partner` can be a frame, else 'sealed'. */
  #envelopeFor(partner) {
    return this.#sessions?.canReach(partner) ? 'ratchet' : 'sealed';
  }

  // ------------------------------------------------------------ writes

  /**
   * Seal a message to `partner` and append it to our log. `images` are the
   * results of chat.js `encryptImage`, each { entry, blobs }; `mentions` are
   * the people it names, as spans of the trimmed text
   * (docs/NOTIFICATIONS.md §3.5, src/ui/lib/mentions.js).
   * Throws ChatError for anything the person should be told about.
   */
  async send(partner, { text = '', images = [], mentions = [] } = {}) {
    if (this.#groups?.has(partner)) return this.#sendToGroup(partner, { text, images, mentions });
    if (!isAuthorId(partner)) throw new ChatError('not a person', 'chat.badPartner');
    const ratchet = this.#envelopeFor(partner) === 'ratchet';
    const recipientEnc = ratchet ? null : encKeyOf(this.#store, partner);
    if (!ratchet && !recipientEnc) throw new ChatError('no published encryption key', 'chat.noKey');
    const fields = { from: this.#identity.id, to: partner, text, images: images.map((image) => image.entry), mentions };
    let payload;
    try {
      payload = ratchet ? framePayloadOf(fields) : payloadOf(fields);
    } catch {
      throw new ChatError('nothing to send', 'chat.empty');
    }
    if (plaintextSize(payload) > MAX_PAYLOAD_BYTES) throw new ChatError('message too long', 'chat.tooLong');

    // Blobs before the message, so a peer that sees it can fetch them at once.
    for (const blob of images.flatMap((image) => image.blobs)) {
      if (!(await this.#blobs.put(blob.hash, blob.bytes))) throw new ChatError('an attachment did not match its hash', 'chat.badAttachment');
    }
    let type = 'dm';
    let body;
    if (ratchet) {
      body = await this.#sessions.seal(partner, plaintextOf(payload));
      // Their last device was removed, or its bundle expired, between the
      // decision above and here. Nothing has been published, so say so.
      if (!body) throw new ChatError('no device to encrypt to', 'chat.noDevice');
      type = 'chat';
    } else {
      body = await sealPayload({ recipientEnc, ownEnc: this.#identity.encryptionPublicKey, payload });
    }
    const entry = await this.#store.publish(this.#identity, type, body);
    if (ratchet) {
      // A frame is addressed to the other devices in the conversation and
      // never to the one that wrote it: there is no session with oneself, and
      // a message key is spent when it is used. So the sender's own copy is
      // kept here and now — this is the only moment it exists in the clear.
      const message = messageFrom({ entry, payload, personOf: () => this.#identity.id, me: this.#identity.id });
      this.#messages.set(entry.id, message);
      this.#dirty.add(entry.id);
    }
    // Publishing emitted 'message', which scheduled a pass; wait for it, so
    // the caller sees the conversation it just wrote to.
    await this.#schedule();
    this.accept(partner);
    return entry;
  }

  /**
   * Hand somebody a wake key (docs/NOTIFICATIONS.md §5.3): the same envelope a
   * message uses, carrying a payload that is not a message.
   *
   * It is a write to our own log like any other, so it costs one message and
   * the recipient's client drops it quietly if it predates this build — which
   * is the whole reason a payload needs no two-release wait where a post body
   * would (§2). Nothing is kept here and nothing is accepted: handing out a
   * key does not start a conversation.
   */
  async sendWake(partner, payload) {
    if (!isAuthorId(partner)) throw new ChatError('not a person', 'chat.badPartner');
    if (!isWakeKey(payload)) throw new ChatError('not a wake key', 'chat.empty');
    const ratchet = this.#envelopeFor(partner) === 'ratchet';
    const plaintext = plaintextOf(payload);
    if (ratchet) {
      const body = await this.#sessions.seal(partner, plaintext);
      if (!body) throw new ChatError('no device to encrypt to', 'chat.noDevice');
      return this.#store.publish(this.#identity, 'chat', body);
    }
    const recipientEnc = encKeyOf(this.#store, partner);
    if (!recipientEnc) throw new ChatError('no published encryption key', 'chat.noKey');
    const body = await sealPayload({ recipientEnc, ownEnc: this.#identity.encryptionPublicKey, payload });
    return this.#store.publish(this.#identity, 'dm', body);
  }

  /**
   * Seal a message to a group under our sender chain for the current epoch and
   * append it to our log (§4.5). One key entry, whatever the group's size: the
   * payload is encrypted once, and every member finds the same entry with the
   * same tag.
   */
  async #sendToGroup(id, { text, images, mentions = [] }) {
    const group = this.#groups.get(id);
    if (!group.isMember) throw new ChatError('not in this group', 'chat.notMember');
    const held = [...this.#messages.values()].filter((message) => message.group === id);
    const clk = clockFor(held, { e: group.epoch });
    const index = this.#groups.indexOf(id);
    let payload;
    try {
      payload = groupPayloadOf({
        from: this.#identity.id,
        g: id,
        text,
        images: images.map((image) => image.entry),
        mentions,
        clk: clockToWire(clk, index),
      });
    } catch {
      throw new ChatError('nothing to send', 'chat.empty');
    }
    if (plaintextSize(payload) > MAX_PAYLOAD_BYTES) throw new ChatError('message too long', 'chat.tooLong');

    for (const blob of images.flatMap((image) => image.blobs)) {
      if (!(await this.#blobs.put(blob.hash, blob.bytes))) throw new ChatError('an attachment did not match its hash', 'chat.badAttachment');
    }
    const sealed = await this.#groups.seal(id, plaintextOf(payload));
    const entry = await this.#store.publish(this.#identity, 'chat', sealed.body);
    // As for a 1:1 frame, the sender is not among its own recipients, so this
    // is the only moment its plaintext exists in the clear (§9).
    const message = groupMessageFrom({
      entry,
      payload,
      personOf: () => this.#identity.id,
      me: this.#identity.id,
      e: sealed.e,
      n: sealed.n,
      clk,
    });
    this.#messages.set(entry.id, message);
    this.#dirty.add(entry.id);
    await this.#schedule();
    this.accept(id);
    return entry;
  }

  /** Mark everything in a conversation as read. */
  markRead(partner) {
    const { messages } = this.conversation(partner);
    if (!messages.length) return;
    const newest = timeOf(messages[messages.length - 1]);
    if ((this.#read.get(partner) ?? 0) >= newest) return;
    this.#read.set(partner, newest);
    this.#saveState();
    this.#invalidate();
  }

  /** Take a conversation out of the requests list. Sending to someone does this too. */
  accept(partner) {
    if (this.#accepted.has(partner) && !this.#declined.has(partner)) return;
    this.#accepted.add(partner);
    this.#declined.delete(partner);
    this.#saveState();
    this.#invalidate();
  }

  /** Hide a conversation. Nothing is sent: the other side learns nothing. */
  decline(partner) {
    if (this.#declined.has(partner)) return;
    this.#declined.add(partner);
    this.#accepted.delete(partner);
    this.#saveState();
    this.#invalidate();
  }

  /**
   * Remove a conversation's messages from this device. The sealed messages
   * stay in the logs they belong to, ours included — an append-only log cannot
   * forget (DESIGN.md §11) — but they are not opened again here, because the
   * scan has passed them.
   */
  async forget(key) {
    // A group is left before it is forgotten, so the other members re-key
    // without us rather than going on writing to somebody who is gone (§6.2).
    if (this.#groups?.has(key)) await this.#groups.forget(key);
    const ids = [...this.#messages.values()].filter((m) => (m.group ?? m.partner) === key).map((m) => m.id);
    this.#read.delete(key);
    this.#resets.delete(key);
    if (ids.length) {
      for (const id of ids) this.#messages.delete(id);
      await this.#backend.deleteChatMessages(ids);
    }
    await this.#saveState();
    this.#invalidate();
  }

  /**
   * The history a backup carries (§9): the plaintext of every message this
   * device has opened, and the local state around it.
   *
   * From stage B on this is the only copy there is — a spent message key cannot
   * read its frame again, by us or by anyone — so the backup is the only thing
   * between a conversation and a lost browser profile. What it must *not* carry
   * is live ratchet state: restoring a snapshot of a ratchet would mean sending
   * under keys the live device has already spent, so sessions are left out and
   * re-handshake, which §13 reports as a session reset.
   */
  exportHistory() {
    return {
      messages: [...this.#messages.values()],
      // Membership, never a chain: a restored device is sent the current
      // epoch's keys again, exactly as a restored 1:1 session re-handshakes.
      groups: this.#groups?.exportGroups() ?? [],
      state: {
        read: Object.fromEntries(this.#read),
        resets: Object.fromEntries(this.#resets),
        accepted: [...this.#accepted],
        declined: [...this.#declined],
      },
    };
  }

  /** Every attachment the history names, by the hash of its ciphertext: what a backup stores. */
  attachmentHashes() {
    const hashes = new Set();
    for (const message of this.#messages.values()) for (const version of blobsOf(message)) hashes.add(version.hash);
    return [...hashes];
  }

  /**
   * Merge a backup's history into this device's: a message this device already
   * holds is left alone, read marks keep the later of the two, and the accepted
   * and declined lists are unioned with declining winning, as the safer half.
   *
   * @returns {Promise<number>} messages added.
   */
  async importHistory(history) {
    const records = (history?.messages ?? []).filter(isChatRecord);
    const added = [];
    for (const record of records) {
      if (this.#messages.has(record.id)) continue;
      this.#messages.set(record.id, record);
      added.push(record);
    }
    if (added.length) await this.#backend.putChatMessages(added);
    if (this.#groups) await this.#groups.importGroups(history?.groups);
    const state = history?.state ?? {};
    for (const [partner, at] of Object.entries(state.read ?? {})) {
      if (isAuthorId(partner)) this.#read.set(partner, Math.max(this.#read.get(partner) ?? 0, Number(at) || 0));
    }
    for (const [partner, at] of Object.entries(state.resets ?? {})) {
      if (isAuthorId(partner)) this.#resets.set(partner, Math.max(this.#resets.get(partner) ?? 0, Number(at) || 0));
    }
    for (const partner of state.accepted ?? []) if (isAuthorId(partner) && !this.#declined.has(partner)) this.#accepted.add(partner);
    for (const partner of state.declined ?? []) {
      if (!isAuthorId(partner)) continue;
      this.#declined.add(partner);
      this.#accepted.delete(partner);
    }
    await this.#saveState();
    this.#invalidate();
    return added.length;
  }

  // ------------------------------------------------------------ internals

  #stateOf(partner, messages, follows) {
    if (this.#declined.has(partner)) return 'declined';
    if (partner === this.#identity.id) return 'open';
    if (this.#accepted.has(partner) || follows.has(partner)) return 'open';
    // A conversation we started is one we accepted, whatever the lists say.
    return messages.some((m) => m.outgoing) ? 'open' : 'request';
  }

  /**
   * Whether a group is a conversation or a request. Being added to a group is
   * the one way a stranger can put something in front of you without writing
   * to you, so it goes through the same gate as a first message (§11): a group
   * we made, or one we were invited to by someone we follow, is open; anything
   * else waits. Declining one is local and silent, as everywhere else.
   */
  #groupStateOf(group, follows) {
    if (this.#declined.has(group.id)) return 'declined';
    if (this.#accepted.has(group.id)) return 'open';
    // A group we have left is history, and history is never a request: there
    // is nothing left to accept or decline about it.
    if (group.left) return 'open';
    if (!group.invitedBy) return 'open'; // we created it
    return follows.has(group.invitedBy) ? 'open' : 'request';
  }

  /**
   * Queue a pass. A peer's catch-up brings hundreds of messages in a burst,
   * and a pass looks at every log, so the passes are coalesced: one per burst
   * rather than one per message.
   */
  #schedule() {
    if (this.#pending) return this.#queue;
    this.#pending = true;
    this.#queue = this.#queue
      .then(() => new Promise((resolve) => setTimeout(resolve, PASS_DELAY_MS)))
      .then(() => {
        this.#pending = false;
        return this.#run();
      })
      .catch((err) => {
        this.#pending = false;
        console.warn('reading messages failed', err);
      });
    return this.#queue;
  }

  /** Open every `dm` and `chat` not tried yet, then write what came of it. */
  async #run() {
    const links = linkDevices(this.#store);
    const personOf = links.rootOf;
    let changed = false;
    for (const log of this.#store.authors()) {
      const from = this.#scanned.get(log) ?? 0;
      const latest = this.#store.latest(log);
      if (!latest || latest.seq <= from) continue;
      for (const entry of this.#store.entries(log, from)) {
        if (entry.msg.type === 'dm') {
          if (await this.#tryOpen(entry, personOf)) changed = true;
        } else if (entry.msg.type === 'chat' && this.#sessions) {
          if (await this.#tryFrame(entry, personOf)) changed = true;
        } else if (entry.msg.type === 'prekeys' || entry.msg.type === 'device') {
          // What a held frame is waiting for (see #holdFrame).
          this.#keyNews = true;
        }
      }
      this.#scanned.set(log, latest.seq);
      changed = true; // the marker moved, even if nothing opened
    }

    // A bundle or a device link has arrived, so a frame we could not place may
    // be placeable now. Device links are read again: the store can have grown
    // while this pass ran.
    if (this.#keyNews && this.#held.size) {
      this.#keyNews = false;
      const again = [...this.#held.values()];
      this.#held.clear();
      const fresh = linkDevices(this.#store).rootOf;
      for (const entry of again) if (await this.#tryFrame(entry, fresh)) changed = true;
    }

    // A device link may have arrived since: re-check what was held aside. The
    // payload is already open, so this costs nothing but the check.
    for (const [id, held] of this.#deferred) {
      const message = held.group
        ? groupMessageFrom({
            entry: held.entry,
            payload: held.payload,
            personOf,
            me: this.#identity.id,
            e: held.group.e,
            n: held.group.n,
            clk: clockFromWire(held.payload.clk, this.#groups.indexAt(held.group.g, held.group.e)),
          })
        : messageFrom({ entry: held.entry, payload: held.payload, personOf, me: this.#identity.id });
      if (!message) continue;
      this.#deferred.delete(id);
      this.#messages.set(id, message);
      this.#dirty.add(id);
      changed = true;
    }
    if (changed) await this.#persist();

    // A group where the clocks name frames we do not hold (§6.3) may be one
    // whose keys never reached us: a member distributes its chain once per
    // epoch and cannot tell that the frame carrying it was never opened. So
    // this is where we ask, and the group service asks each member only once
    // per epoch — nothing else in the system repairs that.
    for (const row of this.snapshot().conversations) {
      if (row.group && row.gaps > 0) await this.#groups.catchUp(row.group.id);
    }
  }

  /** True if this entry changed anything. */
  async #tryOpen(entry, personOf) {
    if (this.#messages.has(entry.id) || this.#deferred.has(entry.id)) return false;
    const payload = await openSealedBox(this.#identity, entry.msg.body);
    if (!payload) return false; // someone else's conversation, or malformed
    if (isWakeKey(payload)) return this.#takeWakeKey(entry, payload, personOf);
    if (!isPayload(payload)) return false;
    const message = messageFrom({ entry, payload, personOf, me: this.#identity.id });
    if (message) {
      this.#messages.set(entry.id, message);
      this.#dirty.add(entry.id);
      return true;
    }
    // Sealed to our key, but `from` is not the person this log is known to
    // belong to. A `device` message linking it may still arrive, so the
    // payload is held rather than dropped — bounded, because a sender could
    // otherwise fill this with claims that will never become true.
    if (this.#deferred.size < MAX_DEFERRED) this.#deferred.set(entry.id, { entry, payload });
    return false;
  }

  /**
   * Try to open one `chat` frame. True if it changed anything.
   *
   * A frame we wrote ourselves is skipped: its plaintext was kept when it was
   * written, because a sender is not among its own recipients (see send()).
   */
  async #tryFrame(entry, personOf) {
    if (this.#messages.has(entry.id) || this.#deferred.has(entry.id)) return false;
    const author = entry.msg.author;
    if (author === this.#identity.author) return false;
    const person = personOf(author);

    // A group frame first: it is tried only against the sender chains of the
    // device that wrote this log, which is both the cheapest thing to do and
    // the check that makes sender keys safe to share (groups.js).
    if (this.#groups) {
      let read = null;
      try {
        read = await this.#groups.openFrame(entry, { author, person });
      } catch (err) {
        console.warn('opening a group frame failed', err);
      }
      if (read?.status === 'opened') return this.#takeGroupFrame(entry, read, personOf);
    }

    let result;
    try {
      result = await this.#sessions.openFrame(entry, { author, person });
    } catch (err) {
      console.warn('opening a frame failed', err);
      return false;
    }
    if (result.status !== 'opened') {
      this.#holdFrame(entry);
      return false;
    }
    let payload;
    try {
      payload = JSON.parse(fromUtf8(unpad(result.plaintext)));
    } catch {
      return false; // it opened and holds something that is not a payload
    }
    // A control frame is not something a person wrote: it carries an epoch and
    // a sender chain key, or asks for one (§4.5). It goes to the group service
    // and leaves no message behind.
    if (isControlPayload(payload)) {
      try {
        const kept = Boolean(await this.#groups?.onControl(payload, { author, person }));
        // A sender chain for an epoch arrived, which is exactly the news a
        // group frame that would not open was waiting for: a chain asked for
        // and answered (groups.js `catchUp`) is no use unless the frames it
        // opens are tried again (see #holdFrame).
        if (kept) this.#keyNews = true;
        return kept;
      } catch (err) {
        console.warn('a group control frame failed', err);
        return false;
      }
    }
    // A wake key is the other payload nobody wrote (§5.3): it carries a
    // subscription rather than words, and like a control frame it leaves no
    // message behind and never shows up in a conversation.
    if (isWakeKey(payload)) return this.#takeWakeKey(entry, payload, personOf);
    if (!isFramePayload(payload)) return false;
    const message = messageFrom({ entry, payload, personOf, me: this.#identity.id });
    if (message) {
      this.#messages.set(entry.id, message);
      this.#dirty.add(entry.id);
      return true;
    }
    // It opened, but `from` is not the person this log is known to belong to.
    // The message key is spent — single use is the point — so what is held
    // aside is the payload, as for a sealed message.
    if (this.#deferred.size < MAX_DEFERRED) this.#deferred.set(entry.id, { entry, payload });
    return false;
  }

  /**
   * A frame that opened on a sender chain: a group message. The chain says
   * which group, which epoch and which number, and the payload has to agree
   * about the group — a member could otherwise label a frame for one group
   * with the id of another it is in.
   */
  #takeGroupFrame(entry, read, personOf) {
    let payload;
    try {
      payload = JSON.parse(fromUtf8(unpad(read.plaintext)));
    } catch {
      return false;
    }
    if (!isGroupPayload(payload) || payload.g !== read.g) return false;
    const clk = clockFromWire(payload.clk, this.#groups.indexAt(read.g, read.e));
    const message = groupMessageFrom({ entry, payload, personOf, me: this.#identity.id, e: read.e, n: read.n, clk });
    if (message) {
      this.#messages.set(entry.id, message);
      this.#dirty.add(entry.id);
      return true;
    }
    // It opened, but `from` is not the person this log is known to belong to.
    // As for a 1:1 frame, the message key is spent, so what is held aside is
    // the payload (see #tryFrame).
    if (this.#deferred.size < MAX_DEFERRED) this.#deferred.set(entry.id, { entry, payload, group: read });
    return false;
  }

  /**
   * A wake key, from either envelope (docs/NOTIFICATIONS.md §5.3): a key that
   * makes this device's phone buzz, sent by somebody whose conversation we are
   * in. It is reported and not stored here — conversations are not where that
   * belongs (push-outbox.js listens) — and it leaves no bubble, no
   * conversation and no unread count, because nobody wrote it.
   *
   * One thing it is *not* checked against: whether this person may send one.
   * They may: a key only travels to somebody we follow or whose conversation
   * we accepted, and what arrives is a key of *theirs*, which is permission to
   * wake *them*. Holding one obliges this device to nothing.
   *
   * False, because nothing about the conversation changed.
   */
  #takeWakeKey(entry, payload, personOf) {
    this.emit('wake-key', personOf(entry.msg.author), payload);
    return false;
  }

  /**
   * Keep a frame that did not open, in case a later message explains it: the
   * sender device's prekey bundle, without which no session can be answered,
   * or the `device` message that says whose device wrote it, without which the
   * session's additional data cannot be built (sessions.js).
   *
   * Only a frame whose author has published a bundle is worth keeping, and only
   * `MAX_HELD_FRAMES` of them, oldest dropped first: anyone can write a frame
   * nobody can open. Held frames live in memory, like the deferred payloads
   * above, so a restart gives up on them — the scan has passed them by then.
   */
  #holdFrame(entry) {
    if (this.#held.has(entry.id)) return;
    if (!this.#store.entries(entry.msg.author).some(({ msg }) => msg.type === 'prekeys')) return;
    if (this.#held.size >= MAX_HELD_FRAMES) this.#held.delete(this.#held.keys().next().value);
    this.#held.set(entry.id, entry);
  }

  /** A session with one of someone's devices re-handshaked: show it, with the date (§13). */
  #noteReset(remote) {
    const person = linkDevices(this.#store).rootOf(remote);
    this.#resets.set(person, Date.now());
    this.#saveState();
    this.#invalidate();
  }

  async #persist() {
    const records = [...this.#dirty].map((id) => this.#messages.get(id)).filter(Boolean);
    this.#dirty.clear();
    if (records.length) await this.#backend.putChatMessages(records);
    await this.#backend.setMeta(SCAN_KEY, Object.fromEntries(this.#scanned));
    this.#invalidate();
  }

  #saveState() {
    return this.#backend
      .setMeta(STATE_KEY, {
        read: Object.fromEntries(this.#read),
        resets: Object.fromEntries(this.#resets),
        accepted: [...this.#accepted],
        declined: [...this.#declined],
      })
      .catch((err) => console.warn('saving conversation state failed', err));
  }

  #invalidate() {
    this.#snapshot = null;
    this.#refs = null;
    this.emit('change');
  }
}

/**
 * A message record as this service writes one. Checked when it comes back from
 * a backup, which is a file the person chose and a password they typed, but not
 * therefore a file this code wrote.
 */
function isChatRecord(record) {
  return (
    record !== null &&
    typeof record === 'object' &&
    isAuthorId(record.partner) &&
    isAuthorId(record.author) &&
    typeof record.id === 'string' &&
    typeof record.outgoing === 'boolean' &&
    Number.isSafeInteger(record.ts) &&
    Number.isSafeInteger(record.receivedAt) &&
    (record.text === null || typeof record.text === 'string') &&
    // Absent in a record written before conversations could name anybody
    // (docs/NOTIFICATIONS.md §3.5), which is every record in an older backup.
    (record.mentions === null ||
      record.mentions === undefined ||
      (typeof record.text === 'string' && isMentionList(record.mentions, record.text))) &&
    Array.isArray(record.images) &&
    (record.kind === 'sealed' || record.kind === 'ratchet') &&
    // A group message carries where it sat in the group's causal order (§6.3).
    // A 1:1 message carries none of it, and must not pretend to.
    (record.group === undefined
      ? true
      : isAuthorId(record.group) &&
        Number.isInteger(record.e) &&
        record.e >= 1 &&
        Number.isInteger(record.n) &&
        record.n >= 0 &&
        record.clk !== null &&
        typeof record.clk === 'object')
  );
}

/** Bytes a payload takes once padded: what decides whether it can be sealed. */
const plaintextSize = (payload) => {
  try {
    return plaintextOf(payload).length;
  } catch {
    return Infinity; // too long for the largest bucket
  }
};
