// Finding peers through Freenet contracts instead of WebTorrent trackers.
//
// Discovery interface (DESIGN.md §5), the same one LocalSignaling and
// TrackerSignaling present: join(topic), leave(topic), stop(), occupancy(topic),
// status(), and the 'peer' (peer, topic) event for every connection it starts.
// Network treats all three the same way, which is why a Freenet build needs no
// change to the swarm, the gossip, or anything above them.
//
// One contract instance is one room, addressed by the topic and the half-hour
// it belongs to (freenet-room.js). Peers put signed envelopes in it:
//
//   hello   to the room      "I am here"
//   offer   to one peer      a session description
//   answer  to one peer      the reply
//
// The contract never reads a payload — it checks the signature and keeps one
// envelope per (sender, recipient) pair. It is a letterbox.
//
// # Why this exists
//
// Inside Freenet's web sandbox a tracker is not merely undesirable but
// unreachable: the shell refuses every outbound socket except one to the local
// node (docs/FREENET.md §2). WebRTC and STUN both work there, so only the
// introduction was missing.
//
// It is not only for the sandbox. DESIGN.md §1 calls tracker signaling "the one
// unavoidable compromise" — public infrastructure this project does not run,
// which sees IPs and which topics each one is interested in. For anyone running
// a node it is now avoidable, on the open web as much as inside the sandbox.
//
// # What it does not do
//
// Nothing here hides who is in a room: a rendezvous is public by nature, as a
// tracker swarm is, and joining `author:X` still says this peer is interested
// in X. What changes is who learns it — the network rather than four named
// servers — not whether it is learnable.
//
// Before touching this, read freenet/rendezvous/test/api-behaviour.md. Four
// behaviours of the node's client API do not match the shape of the API, and
// the order of operations in #openRoom looks arbitrary without them.

import { Emitter } from '../core/emitter.js';
import {
  ContractContainer,
  ContractKey,
  ContractType,
  DeltaUpdate,
  DisconnectRequest,
  FreenetWsApi,
  GetRequest,
  PutRequest,
  SubscribeRequest,
  UpdateData,
  UpdateDataType,
  UpdateRequest,
  WasmContractV1,
} from '@freenetorg/freenet-stdlib';
import { ContractCodeT } from '@freenetorg/freenet-stdlib/common';
import { RelatedContractsT } from '@freenetorg/freenet-stdlib/client-request';

import { MAX_PAYLOAD, decodeState, encodeState, opened, seal } from './freenet-envelope.js';
import { epochsAt, nextEpochChange, roomId, roomKey } from './freenet-room.js';

const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 60_000;
// Writing to a room is a network operation, and a room's own caps already stop
// one peer from filling it (freenet/rendezvous/src/lib.rs). This is the other
// half: a bound on what this app can ask of its node, so that a loop somewhere
// above costs a dropped publish rather than a hammered node. A handshake needs
// two writes, a hello one, so a dozen per room is several connections' worth.
const PUBLISH_BUDGET = 12;
const PUBLISH_REFILL_MS = 10_000;

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * An identity to sign envelopes with: an Ed25519 key pair, generated per
 * session and kept nowhere.
 *
 * Deliberately not the profile's key. A room already says which author it is
 * about, so signing with the account key would add nothing to discovery and
 * would tie every room this device joins to one long-lived public key — the
 * thing a tracker peer id is random to avoid.
 */
export async function sessionIdentity() {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  return {
    privateKey: pair.privateKey,
    publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
  };
}

export class FreenetSignaling extends Emitter {
  #createPeer;
  #canConnect;
  #demand;
  #makeRoom;
  #separate;
  #namespace;
  #wasm;
  #identity;
  #host;
  #openSocket;
  #api = null;
  #connecting = null;
  #state = 'closed';
  #error = null;
  #retries = 0;
  #reconnectTimer = null;
  #epochTimer = null;
  #stopped = false;
  // topic -> { topic, tokens, refilledAt }
  #topics = new Map();
  // peerKey -> Peer: one connection per remote, across topics, unless `separate`
  #peers = new Map();
  // `${topic}\n${epoch}` -> room
  #rooms = new Map();
  // instance id as hex -> room, for routing a notification to its room
  #byInstance = new Map();

  /**
   * @param {object}     options
   * @param {Uint8Array} options.wasm         the rendezvous contract, as shipped with the app
   * @param {object}     options.identity     sessionIdentity()
   * @param {Function}   options.createPeer   ({ initiator }) => Peer
   * @param {Function}   [options.canConnect] () => boolean: room for one more connection
   * @param {Function}   [options.demand]     (topic) => peers this room wants now (0 = enough)
   * @param {Function}   [options.makeRoom]   (topic) => void: a room wants peers but canConnect() is false
   * @param {Function}   [options.separate]   (topic) => true: keep this room's connections apart
   * @param {string}     [options.namespace]  separates networks (DESIGN.md §14)
   * @param {string}     [options.host]       the node's authority; defaults to the page's
   * @param {Function}   [options.openSocket] ({ url, handler }) => a node client, for tests
   * @param {Function}   [options.now]        the clock, for tests
   */
  constructor({
    wasm,
    identity,
    createPeer,
    canConnect = () => true,
    demand = () => 1,
    makeRoom = () => {},
    separate = () => false,
    namespace = 'p2p-social/v1',
    host = globalThis.location?.host,
    // An empty auth token: inside the container the node injects the real one
    // into the socket URL, and the app may not choose its own.
    openSocket = ({ url, handler }) => new FreenetWsApi(url, handler, ''),
    now = () => Date.now(),
  }) {
    super();
    this.#wasm = wasm;
    this.#identity = identity;
    this.#createPeer = createPeer;
    this.#canConnect = canConnect;
    this.#demand = demand;
    this.#makeRoom = makeRoom;
    this.#separate = separate;
    this.#namespace = namespace;
    this.#host = host;
    this.#openSocket = openSocket;
    this.now = now;
    this.id = hex(identity.publicKey);
  }

  /** Topics currently joined. */
  topics() {
    return [...this.#topics.keys()];
  }

  /**
   * Other peers in a room: how many distinct senders have said hello in it,
   * ourselves excluded. Unlike a tracker's count this is the room's own state
   * rather than a server's opinion of it — and null before the first read, so
   * that "nobody is here" and "nothing is known yet" stay distinguishable.
   */
  occupancy(topic) {
    const rooms = this.#roomsOf(topic).filter((room) => room.read);
    if (rooms.length === 0) return null;
    const senders = new Set();
    for (const room of rooms) for (const sender of room.senders) senders.add(sender);
    senders.delete(this.id);
    return senders.size;
  }

  /** [{ url, state: 'connecting' | 'open' | 'closed', error }], shaped as the tracker's is. */
  status() {
    return [{ url: `ws://${this.#host ?? 'localhost'}/v1/contract/command`, state: this.#state, error: this.#error }];
  }

  /**
   * Join a topic: be in its room for the current epoch, and in the one just
   * ended while the overlap lasts (freenet-room.js).
   */
  join(topic) {
    if (this.#stopped || this.#topics.has(topic)) return;
    this.#topics.set(topic, { topic, tokens: PUBLISH_BUDGET, refilledAt: this.now() });
    this.#followEpochs();
  }

  /** Stop looking in a topic. Established connections stay open. */
  leave(topic) {
    const joined = this.#topics.get(topic);
    if (!joined) return;
    this.#topics.delete(topic);
    for (const room of this.#roomsOf(topic)) this.#closeRoom(room);
    // Half-made connections from a room nobody is in any more are abandoned;
    // open ones are working by definition and stay.
    for (const [key, peer] of [...this.#peers]) {
      if (peer.topic === topic && !peer.isOpen) {
        this.#peers.delete(key);
        peer.close();
      }
    }
    this.emit('status');
  }

  stop() {
    this.#stopped = true;
    for (const topic of [...this.#topics.keys()]) this.leave(topic);
    clearTimeout(this.#reconnectTimer);
    clearTimeout(this.#epochTimer);
    this.#epochTimer = null;
    // A real request, and its rejection caught: `disconnect` encodes a
    // flatbuffer, so an empty object throws — asynchronously, which no
    // try/catch around the call can see. In a browser that is a stray
    // unhandled rejection; in Node it ends the process.
    this.#api?.disconnect?.(new DisconnectRequest('leaving'))?.catch?.(() => {});
    this.#api = null;
    this.#state = 'closed';
    this.emit('status');
  }

  // ------------------------------------------------------------ epochs

  /**
   * Bring the set of rooms in line with the clock: open the rooms every joined
   * topic should be in now, close the ones whose epoch has passed, and wake up
   * when that answer next changes.
   *
   * Leaving the previous epoch's room is how a room expires. Nothing is
   * deleted; the room simply stops being anybody's business, and a contract no
   * node is subscribed to is a contract the network lets go.
   */
  #followEpochs() {
    if (this.#stopped) return;
    const epochs = epochsAt(this.now());
    const wanted = new Set();
    for (const topic of this.#topics.keys()) {
      for (const epoch of epochs) {
        wanted.add(`${topic}\n${epoch}`);
        this.#openRoom(topic, epoch);
      }
    }
    for (const [id, room] of [...this.#rooms]) if (!wanted.has(id)) this.#closeRoom(room);

    clearTimeout(this.#epochTimer);
    const wake = Math.max(1_000, nextEpochChange(this.now()) - this.now() + 50);
    this.#epochTimer = setTimeout(() => this.#followEpochs(), wake);
  }

  #roomsOf(topic) {
    return [...this.#rooms.values()].filter((room) => room.topic === topic);
  }

  // ------------------------------------------------------------ the socket

  #connect() {
    // One attempt at a time: several rooms opening at once must not open
    // several sockets.
    return (this.#connecting ??= (async () => {
      try {
        this.#state = 'connecting';
        this.#error = null;
        this.emit('status');
        const url = new URL(`ws://${this.#host}/v1/contract/command`);
        await new Promise((resolve, reject) => {
          this.#api = this.#openSocket({
            url,
            handler: {
              onOpen: () => resolve(),
              onClose: (code, reason) => {
                const err = new Error(`the node closed the connection (${code} ${reason ?? ''})`.trim());
                reject(err);
                this.#dropped(err);
              },
              // A host error is per *request*, not per socket, and the SDK
              // rejects the call that is waiting on it. Tearing the connection
              // down here instead would make the deliberate
              // "get, and create only if it is missing" probe below kill its
              // own socket on the answer it went looking for — which is what
              // it did, silently, until a probe outside the browser showed it.
              onErr: (e) => {
                this.#error = String(e?.cause ?? e).slice(0, 200);
              },
              onContractPut: () => {},
              onContractGet: () => {},
              onContractUpdate: () => {},
              onContractUpdateNotification: (res) => this.#onNotification(res),
              onContractNotFound: () => {},
              onDelegateResponse: () => {},
            },
          });
        });
        this.#state = 'open';
        this.#retries = 0;
        this.emit('status');
      } finally {
        this.#connecting = null;
      }
    })());
  }

  /**
   * The socket has gone. Every room's subscription went with it, so they are
   * marked unopened and reopened on the next attempt — a subscription is the
   * only thing between this app and a room that looks joined and is deaf.
   */
  #dropped(error) {
    if (this.#api === null && this.#state === 'closed') return;
    this.#api = null;
    this.#state = 'closed';
    this.#error = String(error?.message ?? error).slice(0, 200);
    for (const room of this.#rooms.values()) {
      room.opening = null;
      room.subscribed = false;
      room.announced = false;
    }
    this.emit('status');
    if (this.#stopped) return;
    clearTimeout(this.#reconnectTimer);
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.#retries++) * (0.75 + Math.random() / 2);
    this.#reconnectTimer = setTimeout(() => !this.#stopped && this.#followEpochs(), delay);
  }

  // ------------------------------------------------------------ rooms

  #openRoom(topic, epoch) {
    const id = `${topic}\n${epoch}`;
    let room = this.#rooms.get(id);
    if (!room) {
      const params = roomId(`${this.#namespace}/${topic}`, epoch);
      const { instance, codeHash } = roomKey(this.#wasm, params);
      room = {
        id,
        topic,
        epoch,
        params,
        key: new ContractKey(instance, codeHash),
        instanceHex: hex(instance),
        seen: new Set(), // envelope signatures already handled
        senders: new Set(), // who has said hello here
        seq: new Map(), // recipient -> our next sequence number for that pair
        subscribed: false,
        announced: false,
        read: false,
        opening: null,
        closed: false,
      };
      this.#rooms.set(id, room);
      this.#byInstance.set(room.instanceHex, room);
    }
    if (room.opening || room.closed) return room.opening;
    room.opening = this.#enterRoom(room).catch((err) => {
      // A room that cannot be entered is not a failure to report upwards: the
      // other discovery mechanisms are still running, and the next epoch tick
      // tries again.
      room.opening = null;
      this.#error = String(err?.message ?? err).slice(0, 200);
      this.emit('status');
    });
    return room.opening;
  }

  /**
   * Connect, make sure the room exists, subscribe, read what is already there,
   * then say hello.
   *
   * Two things about this order were learned by measuring the node rather than
   * by reading about it (freenet/rendezvous/test/api-behaviour.md records both):
   *
   * 1. `put` of a contract the node already holds is answered with an *update*
   *    response, which the SDK's `put()` never waits for, so it rejects thirty
   *    seconds later. A `get` costs a millisecond and says which case we are
   *    in, so joining is tried before creating.
   *
   * 2. The `subscribe` flag on `get` and `put` does not deliver notifications.
   *    Only an explicit `subscribe()` does, and asking both ways leaves the
   *    peer with none at all — a room that looks joined and is deaf. So every
   *    request here passes `subscribe: false` and the subscription is taken
   *    exactly once.
   *
   * Subscribing *before* the first read is what closes the race: an envelope
   * published after the subscription arrives as a notification, one published
   * before it is in the state the read returns, and there is no instant in
   * between for an offer to fall through.
   */
  async #enterRoom(room) {
    if (!this.#api) await this.#connect();
    await this.#ensureExists(room);
    if (room.closed) return;
    if (!room.subscribed) {
      await this.#node().subscribe(new SubscribeRequest(room.key, []));
      room.subscribed = true;
    }
    const got = await this.#node().get(new GetRequest(room.key, false, false, false));
    room.read = true;
    await this.#deliver(room, this.#decode(got.state ?? []));
    await this.#sayHello(room);
    this.emit('status');
  }

  /**
   * The open connection, or a readable failure. Every call goes through this:
   * the socket can go between any two awaits, and reading `subscribe` off null
   * is a worse way to find out.
   */
  #node() {
    if (!this.#api) throw new Error('no connection to the node');
    return this.#api;
  }

  /** Join the room if it exists, create it if it does not. */
  async #ensureExists(room) {
    if (room.closed || this.#rooms.get(room.id) !== room) return;
    try {
      await this.#node().get(new GetRequest(room.key, false, false, false));
      return;
    } catch (err) {
      if (!/missing contract/i.test(String(err?.message ?? err))) throw err;
    }
    const code = new ContractCodeT(Array.from(this.#wasm));
    const contract = new WasmContractV1(code, Array.from(room.params), room.key);
    const container = new ContractContainer(ContractType.WasmContractV1, contract);
    try {
      // `relatedContracts` is a required field of the Put flatbuffer, so an
      // empty list rather than null: null packs as a missing field and the SDK
      // refuses to encode the request at all.
      await this.#node().put(
        new PutRequest(container, Array.from(encodeState([])), new RelatedContractsT([]), false, false),
      );
    } catch {
      // Two peers can both miss and both create, and the loser's `put` is the
      // answered-as-an-update case above. Treat a failure as "somebody else got
      // there first" and carry on; the subscribe and get that follow will say
      // whether that was true.
    }
  }

  #closeRoom(room) {
    room.closed = true;
    this.#rooms.delete(room.id);
    if (this.#byInstance.get(room.instanceHex) === room) this.#byInstance.delete(room.instanceHex);
    // Nothing unsubscribes: the node drops a client's subscriptions with the
    // socket, and a room we have stopped reading costs us nothing until then.
  }

  /**
   * Announce ourselves. Once per room is enough: the contract holds one
   * envelope per sender, so a peer arriving later reads this hello out of the
   * room's state rather than needing it repeated. Staleness is bounded by the
   * epoch instead — nobody carries an entry from the room before last.
   */
  async #sayHello(room) {
    if (room.announced) return;
    room.announced = true;
    await this.#publish(room, null, { t: 'hello' });
  }

  // ------------------------------------------------------------ publishing

  /** Spend one of this topic's publish tokens, refilling by elapsed time first. */
  #afford(topic) {
    const joined = this.#topics.get(topic);
    if (!joined) return false;
    const now = this.now();
    const refill = Math.floor((now - joined.refilledAt) / PUBLISH_REFILL_MS);
    if (refill > 0) {
      joined.tokens = Math.min(PUBLISH_BUDGET, joined.tokens + refill);
      joined.refilledAt = now;
    }
    if (joined.tokens <= 0) return false;
    joined.tokens -= 1;
    return true;
  }

  /** Put one signed envelope in a room. `to` is null for the whole room. */
  async #publish(room, to, body) {
    if (room.closed || !this.#api || !this.#afford(room.topic)) return false;
    const payload = encoder.encode(JSON.stringify(body));
    // The contract refuses an oversized payload in silence, which from here
    // would look like an offer nobody ever answered.
    if (payload.length > MAX_PAYLOAD) return false;
    const pair = to ? hex(to) : '';
    const seq = (room.seq.get(pair) ?? 0) + 1;
    room.seq.set(pair, seq);
    const envelope = await seal({
      room: room.params,
      identity: this.#identity,
      to,
      seq,
      payload,
    });
    // Never hand us back our own: the node notifies every subscriber of an
    // update, including the one that made it.
    room.seen.add(hex(envelope.sig));
    const delta = new UpdateData(UpdateDataType.DeltaUpdate, new DeltaUpdate(Array.from(encodeState([envelope]))));
    try {
      await this.#node().update(new UpdateRequest(room.key, delta));
      return true;
    } catch (err) {
      // An update that does not land is one offer not made, not a dead socket:
      // `onClose` is what says the connection has gone.
      this.#error = String(err?.message ?? err).slice(0, 200);
      this.emit('status');
      return false;
    }
  }

  // ------------------------------------------------------------ incoming

  #onNotification(res) {
    const room = this.#byInstance.get(hex(res?.key?.bytes?.() ?? new Uint8Array()));
    if (!room) return; // a room we have left, or another part of the app's
    const update = res.update;
    const bytes = update?.updateData?.delta ?? update?.updateData?.state ?? null;
    if (bytes) this.#deliver(room, this.#decode(bytes));
  }

  /** A room's bytes, as envelopes. Malformed CBOR is not an exception here. */
  #decode(bytes) {
    try {
      return decodeState(Uint8Array.from(bytes));
    } catch {
      return [];
    }
  }

  async #deliver(room, envelopes) {
    for (const envelope of envelopes) {
      if (room.closed) return;
      // The node re-sends state a peer may already hold, and a notification
      // carries the whole merged state rather than the one envelope that
      // changed, so a reader has to be idempotent about what it is handed.
      const seen = hex(envelope.sig);
      if (room.seen.has(seen)) continue;
      // Verify here as well as in the contract: the contract has checked, but
      // a peer that trusts its node to have checked is a peer that trusts its
      // node, and the whole point of signing is not to have to.
      if (!(await opened(room.params, envelope))) continue;
      room.seen.add(seen);
      const from = hex(envelope.from);
      if (from === this.id) continue;
      let body;
      try {
        body = JSON.parse(decoder.decode(envelope.payload));
      } catch {
        continue; // not ours to read
      }
      if (body === null || typeof body !== 'object') continue;
      const mine = envelope.to && hex(envelope.to) === this.id;
      if (body.t === 'hello' && !envelope.to) {
        room.senders.add(from);
        this.emit('status');
        this.#dial(room, from, envelope.from);
      } else if (body.t === 'offer' && mine) {
        this.#onOffer(room, from, envelope.from, body.d);
      } else if (body.t === 'answer' && mine) {
        this.#onAnswer(room, from, body.d);
      }
    }
  }

  /**
   * Somebody is in the room. Offer them a connection, if this room still wants
   * peers and there is space for one.
   *
   * Either side may dial, as with a tracker: the room says who is there and
   * each peer decides for itself whether it needs anyone. Both dialing at once
   * is the case #onOffer resolves.
   */
  async #dial(room, from, fromKey) {
    if (!this.#topics.has(room.topic) || this.#peers.has(this.#peerKey(room.topic, from))) return;
    if (this.#demand(room.topic) <= 0) return;
    if (!this.#canConnect()) {
      this.#makeRoom(room.topic);
      if (!this.#canConnect()) return;
    }
    const peer = this.#createPeer({ initiator: true });
    this.#track(room.topic, from, peer);
    this.emit('peer', peer, room.topic);
    try {
      const offer = await peer.createOffer();
      if (!(await this.#publish(room, fromKey, { t: 'offer', d: offer }))) peer.close();
    } catch {
      peer.close();
    }
  }

  async #onOffer(room, from, fromKey, offer) {
    if (!this.#topics.has(room.topic)) return;
    room.senders.add(from);
    const key = this.#peerKey(room.topic, from);
    const existing = this.#peers.get(key);
    if (existing) {
      // Glare: we offered them while they offered us. Both sides keep the
      // connection the smaller public key initiated, which both sides can work
      // out without agreeing on anything else.
      if (!existing.initiator || existing.isOpen) return;
      if (this.id < from) return; // ours stands; their answer is coming
      existing.close();
    } else if (!this.#canConnect()) {
      return;
    }
    const peer = this.#createPeer({ initiator: false });
    this.#track(room.topic, from, peer);
    this.emit('peer', peer, room.topic);
    try {
      const answer = await peer.acceptOffer(offer);
      if (!(await this.#publish(room, fromKey, { t: 'answer', d: answer }))) peer.close();
    } catch {
      peer.close();
    }
  }

  async #onAnswer(room, from, answer) {
    const peer = this.#peers.get(this.#peerKey(room.topic, from));
    if (!peer?.initiator) return;
    try {
      await peer.acceptAnswer(answer);
    } catch {
      peer.close();
    }
  }

  /** Who a connection is to, for deduplication: as TrackerSignaling does it. */
  #peerKey(topic, remote) {
    return this.#separate(topic) ? `${topic}\n${remote}` : remote;
  }

  #track(topic, remote, peer) {
    const key = this.#peerKey(topic, remote);
    peer.topic = topic; // Network sets this too; needed here before it does
    this.#peers.set(key, peer);
    peer.on('close', () => this.#peers.get(key) === peer && this.#peers.delete(key));
  }
}
