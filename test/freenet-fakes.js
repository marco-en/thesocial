// The fakes the Freenet suites share: a node that behaves like the real one in
// the ways the app depends on, and a peer that goes through the motions of a
// handshake without a browser.
//
// Shared because two suites need them — src/net/freenet-signaling.js on its own
// (freenet-signaling.test.js) and src/net/network.js driving it alongside the
// trackers (network.test.js). What a real node does with these requests is
// proven elsewhere, against a real node: freenet/rendezvous/ runs two browsers
// through one, and the contract's merge is checked by `fdev verify-merge`.

import assert from 'node:assert/strict';

import { EPOCH_MS } from '../src/net/freenet-room.js';
import { decodeState, encodeState } from '../src/net/freenet-envelope.js';

export class FakeNode {
  states = new Map(); // instance hex -> envelopes
  clients = new Set();
  puts = [];
  updates = [];
  held = null; // instance ids whose notification is being withheld
  // A real notification carries the merged state, whose order is the
  // contract's canonical one — by sender, so arbitrary as far as a reader is
  // concerned. A test that cares which envelope is read first says so here.
  order = (envelopes) => envelopes;

  /** Withhold notifications, so that several things can happen "at once". */
  hold() {
    this.held = new Set();
  }

  release() {
    const ids = this.held ?? new Set();
    this.held = null;
    for (const id of ids) this.notify(id);
  }

  client(handler) {
    const node = this;
    const client = {
      subscribed: new Set(),
      handler,
      async get(req) {
        const id = hexOf(req.key);
        if (!node.states.has(id)) {
          // As the real node does: a host error goes to `onErr` as well as
          // rejecting the call. A reader that treats that as a dead socket
          // kills its own connection on the answer it went looking for, since
          // asking for a room that may not exist is how a room is joined. That
          // happened, and nothing here noticed until the flow was driven
          // against a real node — hence this line.
          handler.onErr({ cause: `client error: missing contract: ${id}` });
          throw new Error(`client error: missing contract: ${id}`);
        }
        return { state: Array.from(encodeState(node.states.get(id))) };
      },
      async put(req) {
        const id = hexOf(req.container.contract.key);
        if (node.states.has(id)) throw new Error('put of a contract the node already holds');
        node.puts.push(id);
        node.states.set(id, []);
        return {};
      },
      async subscribe(req) {
        client.subscribed.add(hexOf(req.key));
      },
      async update(req) {
        const id = hexOf(req.key);
        const incoming = decodeState(Uint8Array.from(req.data.updateData.delta));
        node.updates.push({ id, count: incoming.length, from: incoming[0] && hex(incoming[0].from) });
        node.states.set(id, [...(node.states.get(id) ?? []), ...incoming]);
        node.notify(id);
        return {};
      },
      disconnect(request) {
        // The SDK encodes a flatbuffer here, so anything without `pack` throws
        // — asynchronously, which no try/catch around the call can see. In a
        // browser that is a stray unhandled rejection; under `node --test` it
        // ends the run.
        assert.equal(typeof request?.pack, 'function', 'disconnect needs a real DisconnectRequest');
        node.clients.delete(client);
      },
    };
    node.clients.add(client);
    return client;
  }

  /** As the node does: every subscriber is told, including the one that wrote. */
  notify(id) {
    if (this.held) {
      this.held.add(id);
      return;
    }
    const state = Array.from(encodeState(this.order(this.states.get(id) ?? [])));
    for (const client of this.clients) {
      if (!client.subscribed.has(id)) continue;
      client.handler.onContractUpdateNotification({
        key: { bytes: () => fromHex(id) },
        update: { updateData: { state } },
      });
    }
  }
}

export const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const hexOf = (key) => Array.from(key.instance.data, (b) => b.toString(16).padStart(2, '0')).join('');
export const fromHex = (s) => Uint8Array.from(s.match(/../g).map((p) => parseInt(p, 16)));

/** A peer that goes through the motions of a handshake and records them. */
export function fakePeer({ initiator }) {
  const handlers = new Map();
  return {
    initiator,
    isOpen: false,
    closed: false,
    answered: null,
    offered: null,
    accepted: null,
    on(event, fn) {
      handlers.set(event, fn);
    },
    async createOffer() {
      this.offered = { type: 'offer', sdp: `offer from ${initiator}` };
      return this.offered;
    },
    async acceptOffer(offer) {
      this.accepted = offer;
      return { type: 'answer', sdp: 'an answer' };
    },
    async acceptAnswer(answer) {
      this.answered = answer;
      return true;
    },
    close() {
      this.closed = true;
      handlers.get('close')?.();
    },
  };
}

export const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]); // a header; nothing runs it here

/**
 * A moment safely inside one epoch, used by default.
 *
 * Not `Date.now()`: for the first five minutes of every half hour a peer is in
 * two rooms, so a suite on the real clock passes or fails depending on the
 * minute it is run in. This was found the way it sounds.
 */
export const MIDWAY = 1_000 * EPOCH_MS + EPOCH_MS / 2;

/**
 * Let everything that can happen happen, and then look. A number of turns
 * rather than a wait, because it stands before assertions that something did
 * *not* happen, and a sleep in front of every one of those would be minutes
 * across these files.
 */
export const settle = async (times = 40) => {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/**
 * Wait until `predicate()` holds — bounded by the clock, which is not a
 * detail.
 *
 * This spun a fixed two hundred turns of the event loop, and two hundred empty
 * turns are about three milliseconds. Every hello these tests wait for is
 * signed with WebCrypto, which Node runs on a thread pool rather than on this
 * one, so what the loop was really allowing was three milliseconds for a
 * signature. On this machine that was never close; on a CI runner it was, and
 * the test failed saying the app had not published, which was not true.
 * Reproduced on demand by making `crypto.subtle.sign` take 30 ms — after which
 * this version passes and the old one fails.
 *
 * The deadline is generous because nothing waits for it unless the test is
 * already failing.
 */
export const until = async (predicate, what, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return;
    if (Date.now() > deadline) assert.fail(`timed out waiting: ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
};

