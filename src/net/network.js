// Wires discovery mechanisms to the swarm: creates peers, enforces the
// connection limit, and hands every peer that opens to the swarm.
//
// There are three of them, and they are interchangeable here: WebTorrent
// trackers over the internet, other tabs of this browser, and — where a Freenet
// node is reachable — Freenet contracts (freenet-signaling.js), which do the
// tracker's job without a tracker. Each presents join/leave/stop and a 'peer'
// event, and nothing below this module knows which one introduced a peer.
//
// **They run together, not instead of each other** (docs/FREENET.md §12). A
// mechanism is a door into a room, not a network of its own: a peer met through
// a contract and a peer met through a tracker are added to the same swarm, ask
// each other for the same logs, and gossip what they have to everyone they are
// connected to. So a device that can open both doors is a bridge, and one such
// device is enough to make the tracker population and the Freenet population
// one network.
//
// Two doors onto the same peer cost nothing: a remote reached through a tracker
// *and* through a contract announces the same author id in its hello, and the
// swarm already drops the second connection to a remote it is holding, with a
// tie-break both sides compute the same way (swarm.js). Neither mechanism knows
// the other's name for a peer, and neither needs to.
//
// It was not always so. Until this was fixed `enableInternet()` picked *one*
// mechanism — contracts where the app had them, trackers everywhere else — and
// since only a container ever had them, Freenet readers and web readers were
// two separate social networks running the same code: they could not see each
// other's posts, and a device on one could not be linked to an identity on the
// other, because a pairing room is a direct meeting and gossip cannot stand in
// for it. That is the one thing this module must not go back to.
//
// Tracker topics are the global room and per-author rooms (DESIGN.md §6):
// `author:<id>` holds the author and everyone replicating their log. Each room
// dials until it has enough peers serving it (the global room counts every
// connection; an author room counts connections that hold that author's log).
//
// Pairing rooms (`pair:<…>`, DESIGN.md §3.2) are where a new device and the
// main device find each other. Their connections go to the 'pairing' listener
// instead of the swarm.
//
// Events: 'status' when a discovery mechanism is switched on or off, a room is
// joined or left, or tracker state changes; 'pairing' (peer, topic) when a
// connection in a pairing room opens; 'tracker-health' (url, ok) as
// TrackerSignaling reports it.

import { Emitter } from '../core/emitter.js';
import { Peer, DEFAULT_ICE_SERVERS } from './peer.js';
import { LocalSignaling } from './local-signaling.js';
import { TrackerSignaling, DEFAULT_TRACKERS } from './tracker-signaling.js';
import { encodeSignal, decodeSignal } from './manual-signaling.js';

const DEFAULT_MAX_PEERS = 30;
const DEFAULT_GLOBAL_TARGET = 8;
const DEFAULT_ROOM_TARGET = 2;
const GLOBAL_OFFERS = 3;
const ROOM_OFFERS = 2;
export const GLOBAL_TOPIC = 'global';
export const AUTHOR_TOPIC_PREFIX = 'author:';
export const authorTopic = (author) => AUTHOR_TOPIC_PREFIX + author;
const authorOf = (topic) => (topic?.startsWith(AUTHOR_TOPIC_PREFIX) ? topic.slice(AUTHOR_TOPIC_PREFIX.length) : null);
export const PAIRING_TOPIC_PREFIX = 'pair:';
const isPairingTopic = (topic) => typeof topic === 'string' && topic.startsWith(PAIRING_TOPIC_PREFIX);
// People copy invite codes back and forth by hand; give them time.
const MANUAL_CONNECT_TIMEOUT_MS = 15 * 60_000;

export class Network extends Emitter {
  #swarm;
  #maxPeers;
  #iceServers;
  #iceTransportPolicy;
  #namespace;
  #trackers;
  #trackerOptions;
  #globalTarget;
  #roomTarget;
  #joinGlobal;
  #pending = new Set(); // peers created but not open yet
  #rooms = new Set(); // author ids whose rooms we are in
  #pairing = new Set(); // pairing topics being looked in
  #local = null;
  #tracker = null;
  #freenet = null;
  #freenetWasm = null;
  #freenetHost;
  #freenetOptions;
  #useTrackers;
  #makePeer;

  /**
   * @param {object}   options
   * @param {Swarm}    options.swarm
   * @param {number}   [options.maxPeers]        limit on open + connecting peers
   * @param {number}   [options.globalTarget]    the global room stops dialing at this many connections
   * @param {number}   [options.roomTarget]      an author room stops dialing at this many holders
   * @param {boolean}  [options.joinGlobal]      join the global tracker room (tests turn it off)
   * @param {Array}    [options.iceServers]
   * @param {string}   [options.iceTransportPolicy]  'all' | 'relay' (see turn.js)
   * @param {string}   [options.namespace]       separates networks (see DESIGN.md §14)
   * @param {string[]} [options.trackers]        WebTorrent tracker URLs
   * @param {object}   [options.trackerOptions]  passed to TrackerSignaling (tests)
   * @param {Uint8Array} [options.rendezvousWasm]  the rendezvous contract, where Freenet is reachable
   * @param {string}   [options.freenetHost]     the node's authority; defaults to the page's
   * @param {object}   [options.freenetOptions]  passed to FreenetSignaling (tests)
   * @param {boolean}  [options.useTrackers]     false inside a container, where a socket to a
   *                                             tracker is refused by the shell rather than merely
   *                                             unwanted (docs/FREENET.md §2)
   * @param {Function} [options.makePeer]       (options) => Peer. Node has no RTCPeerConnection,
   *                                             so this is what lets this module be tested at all
   *                                             — and it had no test when it was deciding that
   *                                             Freenet and the trackers were alternatives
   *                                             (docs/FREENET.md §12)
   */
  constructor({
    swarm,
    maxPeers = DEFAULT_MAX_PEERS,
    globalTarget = DEFAULT_GLOBAL_TARGET,
    roomTarget = DEFAULT_ROOM_TARGET,
    joinGlobal = true,
    iceServers = DEFAULT_ICE_SERVERS,
    iceTransportPolicy = 'all',
    namespace = 'p2p-social/v1',
    trackers = DEFAULT_TRACKERS,
    trackerOptions = {},
    rendezvousWasm = null,
    freenetHost = globalThis.location?.host,
    freenetOptions = {},
    useTrackers = true,
    makePeer = (options) => new Peer(options),
  }) {
    super();
    this.#swarm = swarm;
    this.#maxPeers = maxPeers;
    this.#globalTarget = globalTarget;
    this.#roomTarget = roomTarget;
    this.#joinGlobal = joinGlobal;
    this.#iceServers = iceServers;
    this.#iceTransportPolicy = iceTransportPolicy;
    this.#namespace = namespace;
    this.#trackers = trackers;
    this.#trackerOptions = trackerOptions;
    this.#freenetWasm = rendezvousWasm;
    this.#freenetHost = freenetHost;
    this.#freenetOptions = freenetOptions;
    this.#useTrackers = useTrackers;
    this.#makePeer = makePeer;
  }

  /**
   * Hand over the rendezvous contract after construction, and say whether
   * discovery through it should start now.
   *
   * The web build does not know at construction time whether there is a node
   * to talk to — it finds out by asking one, which takes a moment and must not
   * hold up the first paint (bootstrap.js). So the contract arrives late, and
   * this is how. Inside a container it is passed to the constructor instead,
   * because there the node is a certainty.
   *
   * @returns {Promise<boolean>} whether Freenet discovery is now running
   */
  async useRendezvous(wasm, { enable = false } = {}) {
    if (!wasm || this.#freenetWasm) return this.freenetEnabled;
    this.#freenetWasm = wasm;
    this.emit('status');
    return enable ? this.enableFreenet() : false;
  }

  /**
   * Change the ICE servers and transport policy, as turnConfig() builds them.
   * Connections made from now on use them; established ones are kept, since
   * an open connection is working by definition.
   */
  setIce({ iceServers, iceTransportPolicy = 'all' }) {
    this.#iceServers = iceServers;
    this.#iceTransportPolicy = iceTransportPolicy;
    this.emit('status');
  }

  /** The ICE configuration new connections are made with. */
  ice() {
    return { iceServers: this.#iceServers, iceTransportPolicy: this.#iceTransportPolicy };
  }

  canConnect = () => this.#swarm.size + this.#pending.size < this.#maxPeers;

  // ------------------------------------------------------------ per-author rooms

  /** Join `author`'s room: find peers who have their log. */
  joinRoom(author) {
    if (this.#rooms.has(author)) return;
    this.#rooms.add(author);
    this.#tracker?.join(authorTopic(author));
    this.#freenet?.join(authorTopic(author));
    this.emit('status');
  }

  /** Leave `author`'s room. Established connections stay open. */
  leaveRoom(author) {
    if (!this.#rooms.delete(author)) return;
    this.#tracker?.leave(authorTopic(author));
    this.#freenet?.leave(authorTopic(author));
    this.emit('status');
  }

  inRoom(author) {
    return this.#rooms.has(author);
  }

  // ------------------------------------------------------------ pairing rooms

  /**
   * Look for the other device of a pairing in `topic` (which starts with
   * PAIRING_TOPIC_PREFIX), over the internet and among tabs. Connections that
   * open there are emitted as 'pairing' (peer, topic), never given to the swarm.
   * Returns false if neither is switched on.
   */
  joinPairing(topic) {
    if (!isPairingTopic(topic)) throw new TypeError('not a pairing topic');
    if (!this.#pairing.has(topic)) {
      this.#pairing.add(topic);
      this.#tracker?.join(topic);
      this.#freenet?.join(topic);
      this.#local?.join(topic);
    }
    return this.internetEnabled || this.localEnabled || this.freenetEnabled;
  }

  leavePairing(topic) {
    if (!this.#pairing.delete(topic)) return;
    this.#tracker?.leave(topic);
    this.#freenet?.leave(topic);
    this.#local?.leave(topic);
  }

  /**
   * [{ author, holders, others }]: connected peers serving the room, and other
   * peers in it as the trackers report (null if unknown or internet is off).
   */
  rooms() {
    return [...this.#rooms].map((author) => {
      // Two mechanisms can each have an opinion about how many others are in a
      // room, and neither sees the other's peers. The larger is the one that
      // knows about more of them.
      const counts = [this.#tracker?.occupancy(authorTopic(author)), this.#freenet?.occupancy(authorTopic(author))]
        .filter((n) => n !== null && n !== undefined);
      return {
        author,
        holders: this.#swarm.holders(author),
        others: counts.length ? Math.max(...counts) : null,
      };
    });
  }

  #demand = (topic) => {
    if (topic === GLOBAL_TOPIC) return this.#swarm.size < this.#globalTarget ? GLOBAL_OFFERS : 0;
    if (isPairingTopic(topic)) return this.#pairing.has(topic) ? 1 : 0;
    const author = authorOf(topic);
    return author && this.#swarm.holders(author) < this.#roomTarget ? ROOM_OFFERS : 0;
  };

  /** A room with nobody serving it may push out the least useful connection. */
  #makeRoom = (topic) => {
    const author = authorOf(topic);
    if (!isPairingTopic(topic) && (!author || this.#swarm.holders(author) > 0)) return;
    this.#swarm.evictOne({
      protectedAuthors: [...this.#rooms],
      keep: (conn) => conn.source !== 'internet', // invites and tabs were set up on purpose
    });
  };

  get localEnabled() {
    return this.#local !== null;
  }

  /** Whether peers are being looked for over the network, by any means. */
  get internetEnabled() {
    return this.#tracker !== null || this.#freenet !== null;
  }

  get trackersEnabled() {
    return this.#tracker !== null;
  }

  get freenetEnabled() {
    return this.#freenet !== null;
  }

  /** Whether a socket to a tracker is possible here at all (no, in a container). */
  get trackersUsable() {
    return this.#useTrackers;
  }

  /** Whether a rendezvous contract is in hand, so Freenet discovery can be switched on. */
  get freenetAvailable() {
    return this.#freenetWasm !== null;
  }

  get trackers() {
    return [...this.#trackers];
  }

  /** Use these trackers from now on (TrackerBook's list as it changes). */
  setTrackers(urls) {
    this.#trackers = [...urls];
    this.#tracker?.setTrackers(this.#trackers);
    this.emit('status');
  }

  /**
   * Everything peers are being looked for through, one row each:
   * [{ url, state, error }] — the trackers, then the node.
   *
   * One list rather than two, because the question the interface is asking is
   * "what is this app connected to", and since both mechanisms can be running
   * the honest answer can name both. A mechanism that is not possible here
   * contributes no rows: inside a container there are no tracker rows, and
   * with no node found there is no node row.
   */
  trackerStatus() {
    const trackers = this.#useTrackers
      ? (this.#tracker?.status() ?? this.#trackers.map((url) => ({ url, state: 'off', error: null })))
      : [];
    return [...trackers, ...this.freenetStatus()];
  }

  // ------------------------------------------------------------ over the network

  /**
   * Find peers over the network, by every means this build can reach.
   *
   * One question — "find peers over the network, or don't" — and as many
   * mechanisms as are available to answer it: the trackers wherever a socket to
   * one is permitted, and a Freenet node wherever one is there to talk to.
   * Both, when both. The mechanism is not a choice the person makes, and it is
   * not an either/or: see the header for what happened when it was.
   */
  async enableInternet() {
    if (this.#useTrackers) this.enableTrackers();
    if (this.#freenetWasm) await this.enableFreenet();
    this.emit('status');
  }

  /** Stop looking over the network, by either means. */
  disableInternet() {
    this.disableTrackers();
    this.disableFreenet();
  }

  // ------------------------------------------------------------ WebTorrent trackers

  /**
   * Find peers through the WebTorrent trackers.
   *
   * Inside a container this is never called: there a tracker is not a worse
   * option but an impossible one, since the shell refuses every outbound socket
   * but the node's (docs/FREENET.md §2).
   */
  enableTrackers() {
    if (this.#tracker) return;
    this.#tracker = new TrackerSignaling({
      ...this.#trackerOptions,
      createPeer: ({ initiator }) => this.#createPeer({ initiator }),
      canConnect: this.canConnect,
      demand: this.#demand,
      makeRoom: this.#makeRoom,
      separate: isPairingTopic,
      namespace: this.#namespace,
      trackers: this.#trackers,
    });
    this.#tracker.on('peer', (peer, topic) => this.#adopt(peer, 'internet', topic));
    this.#tracker.on('status', () => this.emit('status'));
    this.#tracker.on('health', (url, ok) => this.emit('tracker-health', url, ok));
    if (this.#joinGlobal) this.#tracker.join(GLOBAL_TOPIC);
    for (const author of this.#rooms) this.#tracker.join(authorTopic(author));
    for (const topic of this.#pairing) this.#tracker.join(topic);
    this.emit('status');
  }

  disableTrackers() {
    if (!this.#tracker) return;
    this.#tracker.stop();
    this.#tracker = null;
    this.emit('status');
  }

  // ------------------------------------------------------------ Freenet contracts

  /**
   * Find peers through Freenet contracts (docs/FREENET.md §5): the tracker's
   * job, done by a Freenet node — the one serving the app inside a container,
   * or the one running on this machine on the open web.
   *
   * Additive. Switching this on takes nothing away from the trackers, and that
   * is the whole point: a peer in both places is what joins the two
   * populations into one network.
   *
   * Async only because the signing identity is generated here — a fresh key
   * per session, not the profile's (see freenet-signaling.js). Returns false
   * when this build carries no contract to address rooms with.
   */
  async enableFreenet() {
    if (this.#freenet) return true;
    if (!this.#freenetWasm) return false;
    const { FreenetSignaling, sessionIdentity } = await import('./freenet-signaling.js');
    const identity = await sessionIdentity();
    if (this.#freenet) return true; // enabled while we were generating a key
    this.#freenet = new FreenetSignaling({
      wasm: this.#freenetWasm,
      identity,
      createPeer: ({ initiator }) => this.#createPeer({ initiator }),
      canConnect: this.canConnect,
      demand: this.#demand,
      makeRoom: this.#makeRoom,
      separate: isPairingTopic,
      namespace: this.#namespace,
      host: this.#freenetHost,
      ...this.#freenetOptions,
    });
    this.#freenet.on('peer', (peer, topic) => this.#adopt(peer, 'freenet', topic));
    this.#freenet.on('status', () => this.emit('status'));
    if (this.#joinGlobal) this.#freenet.join(GLOBAL_TOPIC);
    for (const author of this.#rooms) this.#freenet.join(authorTopic(author));
    for (const topic of this.#pairing) this.#freenet.join(topic);
    this.emit('status');
    return true;
  }

  disableFreenet() {
    if (!this.#freenet) return;
    this.#freenet.stop();
    this.#freenet = null;
    this.emit('status');
  }

  /** The node connection's state: [{ url, state, error }], as trackerStatus() is shaped. */
  freenetStatus() {
    if (this.#freenet) return this.#freenet.status();
    // A node was found and then discovery was switched off: say so, rather
    // than letting the row vanish as though no node had ever answered.
    if (this.#freenetWasm) return [{ url: `ws://${this.#freenetHost ?? 'localhost'}/v1/contract/command`, state: 'off', error: null }];
    return [];
  }

  // ------------------------------------------------------------ tabs (BroadcastChannel)

  enableLocal() {
    if (this.#local) return;
    this.#local = new LocalSignaling({
      createPeer: ({ initiator }) => this.#createPeer({ initiator }),
      canConnect: this.canConnect,
      namespace: this.#namespace,
    });
    this.#local.on('peer', (peer, topic) => this.#adopt(peer, 'local', topic));
    this.#local.join(GLOBAL_TOPIC);
    for (const topic of this.#pairing) this.#local.join(topic);
    this.emit('status');
  }

  disableLocal() {
    if (!this.#local) return;
    this.#local.stop();
    this.#local = null;
    this.emit('status');
  }

  // ------------------------------------------------------------ invite codes

  /**
   * Start a manual connection. Returns { code, complete(replyCode), cancel() }:
   * send `code` to the other person, then pass their reply code to complete().
   */
  async createInvite() {
    const peer = this.#createPeer({ initiator: true, connectTimeout: MANUAL_CONNECT_TIMEOUT_MS });
    this.#adopt(peer, 'manual', null);
    try {
      const code = await encodeSignal(await peer.createOffer());
      return {
        code,
        peer,
        complete: async (replyCode) => {
          await peer.acceptAnswer(await decodeSignal(replyCode, 'answer'));
        },
        cancel: () => peer.close(),
      };
    } catch (err) {
      peer.close();
      throw err;
    }
  }

  /** Accept someone's invite code. Returns { code } to send back to them. */
  async acceptInvite(inviteCode) {
    const offer = await decodeSignal(inviteCode, 'offer');
    const peer = this.#createPeer({ initiator: false, connectTimeout: MANUAL_CONNECT_TIMEOUT_MS });
    this.#adopt(peer, 'manual', null);
    try {
      return { code: await encodeSignal(await peer.acceptOffer(offer)), peer };
    } catch (err) {
      peer.close();
      throw err;
    }
  }

  // --------------------------------------------------- connections for linking

  /**
   * A connection for device linking, signalled by hand: the person carries the
   * offer to the other device and its answer back (pairing.js).
   *
   * Separate from createInvite because the peer must *not* join the swarm when
   * it opens. It carries one pairing conversation and is closed when that
   * conversation ends, so it is never a route for anyone's posts: a browser
   * that did not finish linking has no business replicating an identity's
   * logs, and the pairing handshake is what decides whether it finished.
   *
   * @returns {Promise<{ peer, description }>} the offer to carry across
   */
  async createLinkConnection() {
    const peer = this.#hold(this.#createPeer({ initiator: true, connectTimeout: MANUAL_CONNECT_TIMEOUT_MS }));
    try {
      return { peer, description: await peer.createOffer() };
    } catch (err) {
      peer.close();
      throw err;
    }
  }

  /**
   * The other side of it: take the offer from a link code and answer it.
   * @returns {Promise<{ peer, description }>} the answer to carry back
   */
  async acceptLinkConnection(offer) {
    const peer = this.#hold(this.#createPeer({ initiator: false, connectTimeout: MANUAL_CONNECT_TIMEOUT_MS }));
    try {
      return { peer, description: await peer.acceptOffer(offer) };
    } catch (err) {
      peer.close();
      throw err;
    }
  }

  // ------------------------------------------------------------ lifecycle

  stop() {
    this.disableInternet();
    this.disableLocal();
    for (const peer of [...this.#pending]) peer.close();
  }

  #createPeer({ initiator, connectTimeout }) {
    return this.#makePeer({
      initiator,
      iceServers: this.#iceServers,
      iceTransportPolicy: this.#iceTransportPolicy,
      connectTimeout,
    });
  }

  /**
   * Keep a peer alive and closeable by stop(), without giving it to the swarm
   * or to a pairing room: `#pending` is what stop() closes, and a peer that
   * opens simply leaves it. Whoever asked for the peer owns it from then on.
   */
  #hold(peer) {
    peer.source = 'manual';
    peer.topic = null;
    this.#pending.add(peer);
    peer.on('open', () => this.#pending.delete(peer));
    peer.on('close', () => this.#pending.delete(peer));
    return peer;
  }

  #adopt(peer, source, topic) {
    peer.source = source;
    peer.topic = topic;
    this.#pending.add(peer);
    peer.on('open', () => {
      this.#pending.delete(peer);
      if (!isPairingTopic(topic)) this.#swarm.add(peer);
      else if (this.#pairing.has(topic)) this.emit('pairing', peer, topic);
      else peer.close(); // that pairing is over
    });
    peer.on('close', () => this.#pending.delete(peer));
  }
}
