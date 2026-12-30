// The key-value store a Freenet build keeps its data in.
//
// Inside Freenet's web container the app has no IndexedDB — the frame is
// sandboxed without `allow-same-origin`, so its origin is opaque and every
// storage API refuses it (docs/FREENET.md §2). A *delegate* runs in the node
// rather than the frame, and its secret store is persistent, survives a node
// restart, and is reachable from the page. This is the client side of
// `freenet/store`, the delegate that holds it.
//
// Three measured facts shape everything here (docs/FREENET.md §9):
//
// 1. A read costs about 0.3 ms and a write about 14 ms, nearly independent of
//    size below a quarter megabyte. So the cost of persisting is the *number*
//    of secrets written, which is why freenet-backend.js batches and why this
//    file offers `setMany`.
// 2. A delegate call is time-boxed: about 500 writes fit, and 1,000 are killed
//    with "execution timeout", which also kills the socket. So a batch is
//    capped here rather than at the caller.
// 3. The secret store is scoped to the delegate key, not to the app, so the
//    delegate refuses any caller but the app named in its parameters. Those
//    parameters are this app's own contract instance id, which also makes the
//    delegate key app-specific.
//
// The JS SDK can receive delegate responses but has no method for sending a
// delegate request, so the request is packed here and handed to the socket the
// SDK already owns. If a later SDK grows one, this file is what changes.

import { blake3 } from '@noble/hashes/blake3.js';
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

/**
 * The largest value the store will accept.
 *
 * Measured (docs/FREENET.md §9): 16 MiB was stored and read back with its
 * digest intact; 32 MiB was refused by `set_secret` itself. The app's own blob
 * ceiling is a megabyte (feed.js `LIMITS.manifestBytes`), so nothing it stores
 * comes near this — the check exists to fail clearly if that ever changes.
 *
 * Here rather than in the tiny freenet-container.js, which would be the obvious
 * home: that module is in the entry graph, and a constant shared across the two
 * sides drags it into this chunk. The note at the top of it says what that
 * costs.
 */
export const MAX_VALUE_BYTES = 16 * 1024 * 1024;

/**
 * The most writes to put in one delegate call.
 *
 * Measured: 500 writes in one call took 7.1 s and completed; 1,000 were killed
 * with "execution timeout", and that arrives as a connection-level error which
 * takes the socket down with it. 128 keeps a batch near two seconds, well
 * inside the budget, at the cost of a few more round trips at 0.3 ms each.
 */
export const MAX_BATCH = 128;

const OP = { GET: 1, SET: 2, DEL: 3, HAS: 4, LIST: 5, WHOAMI: 6, LEN: 7, SET_MANY: 8, DEL_MANY: 9 };
const STATUS = { OK: 0, NOT_FOUND: 1, ERROR: 2, FORBIDDEN: 3 };

/** Hex, for the diagnostics below. Base58 is what Freenet prints, but encoding it would cost a dependency to no end here. */
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The delegate's key, derived exactly as the node derives it:
 * `blake3(blake3(code) || parameters)`. Identical in shape to a contract key —
 * `freenet/rendezvous/test/key.test.js` pins that derivation against
 * `fdev get-contract-id`, and if Freenet ever changes it, that test says so
 * rather than the app silently addressing a store nothing wrote.
 */
export function delegateKey(wasm, params) {
  const codeHash = blake3(wasm);
  const key = blake3(new Uint8Array([...codeHash, ...params]));
  return { key, codeHash, hex: hex(key) };
}


/** Raised when the delegate refuses the caller. Worth its own type: it means a misbuild, never a transient fault. */
export class ForbiddenError extends Error {
  constructor() {
    super('the store delegate refused this app');
    this.name = 'ForbiddenError';
  }
}

export class FreenetKv {
  #api = null;
  #wasm;
  #params;
  #key;
  #pending = new Map();
  #nextId = 1;
  #connecting = null;
  #closed = false;
  #host;

  /**
   * @param {object} options
   * @param {Uint8Array} options.wasm    the delegate, as shipped with the app
   * @param {Uint8Array} options.appId   this app's 32-byte contract instance id
   * @param {string} [options.host]      the node's authority; defaults to the page's
   */
  constructor({ wasm, appId, host = location.host }) {
    if (!(appId instanceof Uint8Array) || appId.length !== 32) {
      throw new Error('the store needs this app\'s 32-byte contract id');
    }
    this.#wasm = wasm;
    this.#params = appId;
    this.#key = delegateKey(wasm, appId);
    this.#host = host;
  }

  /** The delegate's key as hex. Diagnostic only; `fdev` prints base58. */
  get keyHex() {
    return this.#key.hex;
  }

  /**
   * Connect and register.
   *
   * Registering a delegate the node already holds keeps the secrets it already
   * has — it is how every reload starts, so it has to be, and the kvprobe
   * measurement confirms the values survive both a re-registration and a node
   * restart.
   */
  async open() {
    this.#closed = false;
    await this.#connect();
  }

  #connect() {
    // One attempt at a time: several callers hitting a dead socket must not
    // open several sockets.
    return (this.#connecting ??= (async () => {
      try {
        const url = new URL(`ws://${this.#host}/v1/contract/command`);
        await new Promise((resolve, reject) => {
          // An empty auth token: inside the container the node injects the real
          // one into the socket URL, and the app may not choose its own.
          this.#api = new FreenetWsApi(
            url,
            {
              onOpen: () => resolve(),
              onClose: (code, reason) => {
                const err = new Error(`the node closed the connection (${code} ${reason ?? ''})`.trim());
                reject(err);
                this.#dropConnection(err);
              },
              onErr: (e) => this.#dropConnection(new Error(`the node reported an error: ${e?.cause ?? e}`)),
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
        this.#register();
      } finally {
        this.#connecting = null;
      }
    })());
  }

  #register() {
    const code = new DelegateCodeT(Array.from(this.#wasm), Array.from(this.#key.codeHash));
    const keyT = new DelegateKeyT(Array.from(this.#key.key), Array.from(this.#key.codeHash));
    const delegate = new WasmDelegateV1T(Array.from(this.#params), code, keyT);
    const container = new DelegateContainerT(DelegateType.WasmDelegateV1, delegate);
    // `cipher` and `nonce` are required fields of the flatbuffer and are
    // discarded by the node: since freenet-core#4140 it derives the store's
    // encryption key itself with HKDF over its own key material, and rejects
    // client-supplied key material deliberately. Zeroes are the documented
    // "any value".
    this.#send(
      new DelegateRequestT(
        DelegateRequestType.RegisterDelegate,
        new RegisterDelegateT(container, new Array(32).fill(0), new Array(24).fill(0)),
      ),
    );
  }

  #send(delegateRequest) {
    // `sendRequest` is `private` in TypeScript only, which erases to an
    // ordinary method; see the note at the top of this file.
    this.#api.sendRequest(new ClientRequestT(ClientRequestType.DelegateRequest, delegateRequest));
  }

  /** The socket has gone. Fail what was in flight — it may or may not have landed — and let the next call reconnect. */
  #dropConnection(err) {
    this.#api = null;
    for (const { reject } of this.#pending.values()) reject(err);
    this.#pending.clear();
  }

  #onResponse(res) {
    for (const value of res?.values ?? []) {
      if (value.inboundType !== InboundDelegateMsgType.common_ApplicationMessage) continue;
      const payload = Uint8Array.from(value.inbound?.payload ?? []);
      if (payload.length < 5) continue;
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const waiter = this.#pending.get(view.getUint32(0, true));
      if (!waiter) continue; // not ours, or already given up on
      this.#pending.delete(view.getUint32(0, true));
      waiter.resolve({ status: payload[4], body: payload.subarray(5) });
    }
  }

  /**
   * One request, one answer. Reconnects once if the socket has died, because a
   * dropped connection is a thing to recover from rather than to report.
   */
  async call(op, key, value = new Uint8Array(), { timeoutMs = 60_000, retry = true } = {}) {
    if (this.#closed) throw new Error('the store is closed');
    if (!this.#api) await this.#connect();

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
        reject(new Error(`the store did not answer request ${id} (op ${op}) in ${timeoutMs}ms`));
      }, timeoutMs);
      this.#pending.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
    });

    const app = new ApplicationMessageT(Array.from(payload), [], false);
    const inbound = new InboundDelegateMsgT(InboundDelegateMsgType.common_ApplicationMessage, app);
    const messages = new ApplicationMessagesT(
      new DelegateKeyT(Array.from(this.#key.key), Array.from(this.#key.codeHash)),
      Array.from(this.#params),
      [inbound],
    );

    let result;
    try {
      this.#send(new DelegateRequestT(DelegateRequestType.ApplicationMessages, messages));
      result = await answer;
    } catch (err) {
      // One retry, and only for a read: a write may have landed before the
      // socket died, and re-sending it is only safe because every write here is
      // an overwrite of a whole value rather than an increment. Deletes are
      // idempotent too. What is *not* retried is a batch, whose partial
      // application the caller has to reconcile.
      if (!retry || this.#closed || op === OP.SET_MANY || op === OP.DEL_MANY) throw err;
      return this.call(op, key, value, { timeoutMs, retry: false });
    }

    if (result.status === STATUS.FORBIDDEN) throw new ForbiddenError();
    return result;
  }

  async get(key) {
    const r = await this.call(OP.GET, key);
    if (r.status === STATUS.NOT_FOUND) return null;
    if (r.status !== STATUS.OK) throw new Error(`the store could not read ${key}`);
    // A copy: the response buffer is a view into a larger array that the
    // caller must not hold a window onto.
    return r.body.slice();
  }

  async set(key, value) {
    if (value.length > MAX_VALUE_BYTES) {
      throw new Error(`${value.length} bytes is past the store's ${MAX_VALUE_BYTES}-byte ceiling`);
    }
    const r = await this.call(OP.SET, key, value);
    if (r.status !== STATUS.OK) throw new Error(`the store refused to write ${key} (${value.length} bytes)`);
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

  /** The keys under a prefix, as strings. */
  async list(prefix = '') {
    const r = await this.call(OP.LIST, prefix);
    if (r.status !== STATUS.OK) throw new Error(`the store could not list ${prefix}`);
    const view = new DataView(r.body.buffer, r.body.byteOffset, r.body.byteLength);
    const count = view.getUint32(0, true);
    const decoder = new TextDecoder();
    const keys = [];
    let at = 4;
    for (let i = 0; i < count; i++) {
      const len = view.getUint16(at, true);
      at += 2;
      keys.push(decoder.decode(r.body.subarray(at, at + len)));
      at += len;
    }
    return keys;
  }

  /**
   * Write several values. Returns once they are all stored.
   *
   * Split into calls of at most `MAX_BATCH`, because one call that runs too
   * long is killed by the node and takes the connection with it. The pieces are
   * sent one after another rather than together: they are already cheap in
   * round trips, and a failure half way through should stop rather than race
   * the rest.
   */
  async setMany(entries) {
    const pairs = [...entries];
    for (let i = 0; i < pairs.length; i += MAX_BATCH) {
      const slice = pairs.slice(i, i + MAX_BATCH);
      let total = 0;
      for (const [key, value] of slice) {
        if (value.length > MAX_VALUE_BYTES) {
          throw new Error(`${value.length} bytes is past the store's ${MAX_VALUE_BYTES}-byte ceiling`);
        }
        total += 6 + new TextEncoder().encode(key).length + value.length;
      }
      const body = new Uint8Array(total);
      const view = new DataView(body.buffer);
      let at = 0;
      for (const [key, value] of slice) {
        const keyBytes = new TextEncoder().encode(key);
        view.setUint16(at, keyBytes.length, true);
        at += 2;
        body.set(keyBytes, at);
        at += keyBytes.length;
        view.setUint32(at, value.length, true);
        at += 4;
        body.set(value, at);
        at += value.length;
      }
      // Generous: 128 writes at ~14 ms is under two seconds, but a loaded node
      // is slower and a timeout here costs the connection.
      const r = await this.call(OP.SET_MANY, '', body, { timeoutMs: 120_000 });
      if (r.status !== STATUS.OK) {
        const written = r.body.length >= 4 ? new DataView(r.body.buffer, r.body.byteOffset).getUint32(0, true) : 0;
        throw new Error(`the store refused a batch after writing ${written} of ${slice.length}`);
      }
    }
  }

  /** Delete several keys. Split the same way, for the same reason. */
  async delMany(keys) {
    const all = [...keys];
    for (let i = 0; i < all.length; i += MAX_BATCH) {
      const slice = all.slice(i, i + MAX_BATCH);
      const encoded = slice.map((k) => new TextEncoder().encode(k));
      const body = new Uint8Array(encoded.reduce((n, k) => n + 2 + k.length, 0));
      const view = new DataView(body.buffer);
      let at = 0;
      for (const k of encoded) {
        view.setUint16(at, k.length, true);
        at += 2;
        body.set(k, at);
        at += k.length;
      }
      const r = await this.call(OP.DEL_MANY, '', body, { timeoutMs: 120_000 });
      if (r.status !== STATUS.OK) throw new Error('the store refused a delete batch');
    }
  }

  /** What the node tells the delegate about who is calling. Diagnostic. */
  async whoami() {
    const r = await this.call(OP.WHOAMI, '');
    return {
      kind: ['none', 'web app', 'delegate', 'unknown'][r.body[0]] ?? 'unknown',
      id: r.body.length > 1 ? hex(r.body.subarray(1)) : null,
    };
  }

  close() {
    this.#closed = true;
    this.#dropConnection(new Error('the store is closed'));
  }
}
