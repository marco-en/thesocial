// Finding the other browser through a Freenet contract instead of a tracker.
//
// One room is one contract instance: the room id is the contract's parameters,
// so two peers who agree on a topic derive the same contract key without being
// told it — the same property an info-hash gives a tracker swarm, and the
// reason this can replace one.

import bs58 from 'bs58';
import {
  ContractContainer,
  ContractKey,
  ContractType,
  FreenetWsApi,
  GetRequest,
  PutRequest,
  SubscribeRequest,
  UpdateData,
  UpdateDataType,
  DeltaUpdate,
  UpdateRequest,
  WasmContractV1,
} from '@freenetorg/freenet-stdlib';
import { ContractCodeT } from '@freenetorg/freenet-stdlib/common';
import { RelatedContractsT } from '@freenetorg/freenet-stdlib/client-request';

import { decodeState, encodeState, opened, seal } from './envelope.js';
import { roomId as appRoomId, roomKey as appRoomKey } from '../../../../src/net/freenet-room.js';

/**
 * The epoch this proof runs in.
 *
 * The app puts the current half-hour in the room id, so that a room expires by
 * being a different room (src/net/freenet-room.js). A proof must not: two tabs
 * started either side of a boundary would derive different rooms and the run
 * would fail for the clock rather than for the code. So the epoch is fixed
 * here, and what is being proven is everything else.
 */
const PROOF_EPOCH = 0;

/** The room id a topic maps to: 32 bytes, and the contract's parameters. */
export const roomId = (topic) => appRoomId(topic, PROOF_EPOCH);

/**
 * The contract key for a room, derived exactly as the node derives it. The
 * derivation itself is the app's (src/net/freenet-room.js), so that what this
 * proof addresses is what the app addresses; the base58 form is added here
 * because only the proof's report prints it.
 */
export function roomKey(wasm, room) {
  const key = appRoomKey(wasm, room);
  return { ...key, encoded: bs58.encode(key.instance) };
}

export class Rendezvous {
  #api = null;
  #key = null;
  #room;
  #wasm;
  #identity;
  #seen = new Set();
  #listeners = [];
  #pending = [];
  #ready;

  #log;

  constructor({ wasm, topic, identity, log = () => {} }) {
    this.#wasm = wasm;
    this.#room = roomId(topic);
    this.#identity = identity;
    this.#log = log;
  }

  get room() {
    return this.#room;
  }

  get contractKey() {
    return roomKey(this.#wasm, this.#room).encoded;
  }

  /**
   * Called with every envelope this peer has not already been given.
   *
   * Envelopes that arrive before anyone is listening are held, not dropped:
   * `open()` reads the room's existing state, so a peer joining a room that
   * somebody is already waiting in is given that offer during `open()` — and a
   * caller that registers afterwards would otherwise never see the one
   * envelope it most needed. That asymmetry only shows up for the *second*
   * peer to arrive, which is the half of the handshake a demo with one tab
   * never exercises.
   */
  onEnvelope(fn) {
    this.#listeners.push(fn);
    const held = this.#pending;
    this.#pending = [];
    for (const envelope of held) fn(envelope);
  }

  async #deliver(envelopes) {
    for (const envelope of envelopes) {
      // De-duplicate on the signature: the node re-sends state a peer may
      // already hold, and a notification arrives for our own writes too.
      const id = bs58.encode(envelope.sig);
      if (this.#seen.has(id)) continue;
      // Verify here as well as in the contract (see envelope.js).
      if (!(await opened(this.#room, envelope))) continue;
      this.#seen.add(id);
      if (this.#listeners.length === 0) {
        this.#pending.push(envelope);
        continue;
      }
      for (const fn of this.#listeners) fn(envelope);
    }
  }

  /**
   * Connect to the node, make sure the room exists, subscribe, then read what
   * is already there.
   *
   * Two things about this order were learned by measuring the node rather than
   * by reading about it (`test/api-behaviour.md` records both):
   *
   * 1. `put` of a contract the node already holds is answered with an *update*
   *    response, which the SDK's `put()` never waits for, so it rejects 30
   *    seconds later. A `get` costs a millisecond and says which case we are
   *    in, so joining is tried before creating.
   *
   * 2. The `subscribe` flag on `get` and `put` does not deliver update
   *    notifications. Only an explicit `subscribe()` does, and asking both
   *    ways leaves the peer with no notifications at all — which is a room
   *    that looks joined and is deaf. So every request here passes
   *    `subscribe: false` and the subscription is taken exactly once.
   *
   * Subscribing *before* the first read is what closes the race: an envelope
   * published after the subscription arrives as a notification, one published
   * before it is in the state the read returns, and there is no instant in
   * between for an offer to fall through.
   */
  async open() {
    const { instance, codeHash } = roomKey(this.#wasm, this.#room);
    this.#key = new ContractKey(instance, codeHash);

    const url = new URL(`ws://${location.host}/v1/contract/command`);
    this.#ready = new Promise((resolve, reject) => {
      // An empty auth token: inside the web-container shell the node injects
      // the real one into the socket URL, and the app is not allowed to choose
      // its own.
      this.#api = new FreenetWsApi(url, {
        onOpen: () => resolve(),
        onClose: (code, reason) => reject(new Error(`socket closed ${code} ${reason}`)),
        onErr: () => {}, // the SDK rejects the pending request; handled at the call
        onContractPut: () => {},
        onContractGet: () => {},
        onContractUpdate: () => {},
        onContractUpdateNotification: (res) => {
          const u = res.update;
          const bytes = u?.updateData?.delta ?? u?.updateData?.state ?? null;
          if (bytes) this.#deliver(decodeState(Uint8Array.from(bytes)));
        },
        onContractNotFound: () => {},
        onDelegateResponse: () => {},
      }, '');
    });
    await this.#ready;
    this.#log('ws open');

    await this.#ensureRoom();
    await this.#api.subscribe(new SubscribeRequest(this.#key, []));
    this.#log('subscribed');
    await this.#read();
    this.#log('read the room');
  }

  /** The room's current state, handed to the listeners. */
  async #read() {
    const got = await this.#api.get(new GetRequest(this.#key, false, false, false));
    await this.#deliver(decodeState(Uint8Array.from(got.state ?? [])));
  }

  /** Join the room if it exists, create it if it does not. */
  async #ensureRoom() {
    try {
      await this.#api.get(new GetRequest(this.#key, false, false, false));
      this.#log('the room exists');
      return;
    } catch (err) {
      if (!/missing contract/i.test(String(err?.message ?? err))) throw err;
      this.#log('the room does not exist yet');
    }

    const code = new ContractCodeT(Array.from(this.#wasm));
    const contract = new WasmContractV1(code, Array.from(this.#room), this.#key);
    const container = new ContractContainer(ContractType.WasmContractV1, contract);
    try {
      // `relatedContracts` is a required field of the Put flatbuffer, so an
      // empty list rather than null: null packs as a missing field and the SDK
      // refuses to encode the request at all.
      await this.#api.put(
        new PutRequest(container, Array.from(encodeState([])), new RelatedContractsT([]), false, false),
      );
      this.#log('created the room');
    } catch (err) {
      // Two peers can both miss and both create. The loser's `put` is the
      // answered-as-an-update case above, so treat a failure as "somebody else
      // got there first" and carry on — the next call will find the room.
      this.#log(`create failed (${err?.message ?? err}); assuming another peer created it`);
    }
  }

  /** Put one signed envelope in the room. */
  async send({ to = null, seq, payload }) {
    const envelope = await seal({ room: this.#room, identity: this.#identity, to, seq, payload });
    this.#seen.add(bs58.encode(envelope.sig)); // never hand us back our own
    const delta = new UpdateData(UpdateDataType.DeltaUpdate, new DeltaUpdate(Array.from(encodeState([envelope]))));
    await this.#api.update(new UpdateRequest(this.#key, delta));
    return envelope;
  }

  close() {
    try {
      this.#api?.disconnect?.({});
    } catch {}
  }
}
