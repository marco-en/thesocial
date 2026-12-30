// Talking to the delegate from a page inside Freenet's web container.
//
// The JS SDK (`@freenetorg/freenet-stdlib` 0.4.0) can *receive* delegate
// responses — `onDelegateResponse` is part of its handler — but exposes no
// method for *sending* a delegate request: `FreenetWsApi` offers only put,
// update, get, subscribe and disconnect. The request types are all exported
// though, and `sendRequest` is `private` in TypeScript only, which erases to an
// ordinary method at runtime. So this packs the request itself and hands it to
// the socket the SDK already owns, rather than opening a second one.
//
// If a later SDK grows a real method, this file is the only thing that changes.

import { blake3 } from '@noble/hashes/blake3.js';
import bs58 from 'bs58';
import { FreenetWsApi } from '@freenetorg/freenet-stdlib';
import {
  ClientRequestT,
  ClientRequestType,
  DelegateRequestT,
  DelegateRequestType,
  RegisterDelegateT,
  ApplicationMessagesT,
  InboundDelegateMsgT,
  InboundDelegateMsgType,
  DelegateContainerT,
  WasmDelegateV1T,
  DelegateCodeT,
  DelegateKeyT,
  DelegateType,
} from '@freenetorg/freenet-stdlib/client-request';
import { ApplicationMessageT } from '@freenetorg/freenet-stdlib/common';

export const OP = {
  GET: 1,
  SET: 2,
  DEL: 3,
  HAS: 4,
  LIST: 5,
  WHOAMI: 6,
  LEN: 7,
  SUM: 8,
  FILL: 9,
};

export const STATUS = { OK: 0, NOT_FOUND: 1, ERROR: 2 };

/**
 * The delegate's key, derived exactly as the node derives it:
 * `blake3(blake3(code) || parameters)`, with the code hash carried alongside.
 * Identical in shape to a contract key — see `freenet/rendezvous/test/key.test.js`,
 * which pins the contract half of this against `fdev get-contract-id`.
 */
export function delegateKey(wasm, params = new Uint8Array()) {
  const codeHash = blake3(wasm);
  const key = blake3(new Uint8Array([...codeHash, ...params]));
  return { key, codeHash, encoded: bs58.encode(key) };
}

/** FNV-1a, 64-bit, as BigInt. Must agree with `fnv1a` in src/lib.rs. */
export function fnv1a(bytes) {
  const MASK = (1n << 64n) - 1n;
  let h = 0xcbf29ce484222325n;
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & MASK;
  }
  return h;
}

export class KvStore {
  #api = null;
  #key;
  #wasm;
  #params;
  #pending = new Map();
  #nextId = 1;
  #log;
  #registered = false;

  constructor({ wasm, params = new Uint8Array(), log = () => {} }) {
    this.#wasm = wasm;
    this.#params = params;
    this.#key = delegateKey(wasm, params);
    this.#log = log;
  }

  get encodedKey() {
    return this.#key.encoded;
  }

  async open() {
    const url = new URL(`ws://${location.host}/v1/contract/command`);
    await new Promise((resolve, reject) => {
      // An empty auth token: inside the container the node injects the real one
      // into the socket URL and the app is not allowed to choose its own.
      this.#api = new FreenetWsApi(
        url,
        {
          onOpen: () => resolve(),
          onClose: (code, reason) => reject(new Error(`socket closed ${code} ${reason}`)),
          onErr: (e) => this.#failAll(new Error(`node error: ${e?.cause ?? e}`)),
          onContractPut: () => {},
          onContractGet: () => {},
          onContractUpdate: () => {},
          onContractUpdateNotification: () => {},
          onContractNotFound: () => {},
          onDelegateResponse: (res) => this.#onResponse(res),
        },
        '',
      );
    });
    this.#log('ws open');
  }

  /**
   * Register the delegate with the node. Idempotent in effect: registering a
   * delegate the node already holds keeps the secrets it already has, which is
   * the property the whole design would rest on — the store has to survive both
   * a reload and a delegate re-registration, or it is a cache, not storage.
   */
  async register() {
    const code = new DelegateCodeT(Array.from(this.#wasm), Array.from(this.#key.codeHash));
    const keyT = new DelegateKeyT(Array.from(this.#key.key), Array.from(this.#key.codeHash));
    const delegate = new WasmDelegateV1T(Array.from(this.#params), code, keyT);
    const container = new DelegateContainerT(DelegateType.WasmDelegateV1, delegate);
    // `cipher` and `nonce` are required fields of the flatbuffer and are
    // discarded by the node: since freenet-core#4140 it derives the store's key
    // itself with HKDF over its own KEK, and rejects client-supplied key
    // material on purpose. Zeroes are the documented "any value".
    const register = new RegisterDelegateT(container, new Array(32).fill(0), new Array(24).fill(0));
    this.#send(new DelegateRequestT(DelegateRequestType.RegisterDelegate, register));
    this.#registered = true;
    this.#log(`registered delegate ${this.#key.encoded}`);
  }

  #send(delegateRequest) {
    // `sendRequest` is TypeScript-private, which is not a runtime barrier. See
    // the note at the top of this file.
    this.#api.sendRequest(new ClientRequestT(ClientRequestType.DelegateRequest, delegateRequest));
  }

  #failAll(err) {
    for (const { reject } of this.#pending.values()) reject(err);
    this.#pending.clear();
  }

  #onResponse(res) {
    for (const value of res?.values ?? []) {
      if (value.inboundType !== 1) continue; // common_ApplicationMessage
      const payload = Uint8Array.from(value.inbound?.payload ?? []);
      if (payload.length < 5) continue;
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const id = view.getUint32(0, true);
      const waiter = this.#pending.get(id);
      if (!waiter) continue; // not ours, or already timed out
      this.#pending.delete(id);
      waiter.resolve({ status: payload[4], body: payload.subarray(5) });
    }
  }

  /**
   * One request, one answer.
   *
   * The id lives in the payload rather than the transport: `DelegateResponse`
   * names the delegate, not the request, so two requests in flight are
   * otherwise indistinguishable. With the id inside, this client can keep
   * several in flight — which is what the latency measurement needs in order to
   * separate the node's per-call cost from the socket's round trip.
   */
  call(op, key, value = new Uint8Array(), { timeoutMs = 60_000 } = {}) {
    if (!this.#registered) throw new Error('register() first');
    const id = this.#nextId++;
    const keyBytes = typeof key === 'string' ? new TextEncoder().encode(key) : key;
    const payload = new Uint8Array(7 + keyBytes.length + value.length);
    const view = new DataView(payload.buffer);
    payload[0] = op;
    view.setUint32(1, id, true);
    view.setUint16(5, keyBytes.length, true);
    payload.set(keyBytes, 7);
    payload.set(value, 7 + keyBytes.length);

    const answer = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`delegate did not answer request ${id} (op ${op}) in ${timeoutMs}ms`));
      }, timeoutMs);
      this.#pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
    });

    const app = new ApplicationMessageT(Array.from(payload), [], false);
    const inbound = new InboundDelegateMsgT(InboundDelegateMsgType.common_ApplicationMessage, app);
    const messages = new ApplicationMessagesT(
      new DelegateKeyT(Array.from(this.#key.key), Array.from(this.#key.codeHash)),
      Array.from(this.#params),
      [inbound],
    );
    this.#send(new DelegateRequestT(DelegateRequestType.ApplicationMessages, messages));
    return answer;
  }

  // --- the operations, as a store would use them -------------------------

  async set(key, value) {
    const r = await this.call(OP.SET, key, value);
    if (r.status !== STATUS.OK) {
      const size = r.body.length >= 8 ? Number(new DataView(r.body.buffer, r.body.byteOffset).getBigUint64(0, true)) : null;
      throw new Error(`set refused${size === null ? '' : ` (${size} bytes)`}`);
    }
  }

  async get(key) {
    const r = await this.call(OP.GET, key);
    if (r.status === STATUS.NOT_FOUND) return null;
    if (r.status !== STATUS.OK) throw new Error('get failed');
    return r.body;
  }

  async del(key) {
    const r = await this.call(OP.DEL, key);
    return r.status === STATUS.OK;
  }

  async has(key) {
    const r = await this.call(OP.HAS, key);
    return r.status === STATUS.OK && r.body[0] === 1;
  }

  async len(key) {
    const r = await this.call(OP.LEN, key);
    if (r.status === STATUS.NOT_FOUND) return null;
    return new DataView(r.body.buffer, r.body.byteOffset).getUint32(0, true);
  }

  async sum(key) {
    const r = await this.call(OP.SUM, key);
    if (r.status === STATUS.NOT_FOUND) return null;
    return new DataView(r.body.buffer, r.body.byteOffset).getBigUint64(0, true);
  }

  async list(prefix = '') {
    const r = await this.call(OP.LIST, prefix);
    if (r.status !== STATUS.OK) throw new Error('list failed');
    const view = new DataView(r.body.buffer, r.body.byteOffset, r.body.byteLength);
    const count = view.getUint32(0, true);
    const keys = [];
    let at = 4;
    for (let i = 0; i < count; i++) {
      const len = view.getUint16(at, true);
      at += 2;
      keys.push(r.body.subarray(at, at + len));
      at += len;
    }
    return keys;
  }

  async fill(prefix, count, value) {
    const payload = new Uint8Array(4 + value.length);
    new DataView(payload.buffer).setUint32(0, count, true);
    payload.set(value, 4);
    const r = await this.call(OP.FILL, prefix, payload, { timeoutMs: 300_000 });
    if (r.status !== STATUS.OK) throw new Error('fill failed');
    return new DataView(r.body.buffer, r.body.byteOffset).getUint32(0, true);
  }

  async whoami() {
    const r = await this.call(OP.WHOAMI, '');
    const kind = ['none', 'web app', 'delegate', 'unknown'][r.body[0]] ?? 'unknown';
    return { kind, id: r.body.length > 1 ? bs58.encode(r.body.subarray(1)) : null };
  }
}
