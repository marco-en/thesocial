// Image transfer between peers (DESIGN.md §7.2). Images are pulled, never
// pushed with gossip: a peer asks for one blob at a time on a connection's
// blobs channel, from connections whose hello said they serve images.
//
// Frames on the blobs channel:
//   { t: 'bget', hash }    JSON: send me this blob
//   { t: 'bnone', hash }   JSON: I don't have it (or I'm too busy)
//   chunk                  binary: hash (32 bytes) | offset (u32 BE) | total (u32 BE) | data
//
// Chunks come in order (the channel is ordered), at most CHUNK_BYTES of data
// each. The receiver checks every chunk against the size the signed post
// declared and the SHA-256 at the end (BlobStore.put); a peer that sends
// anything else is not asked for that blob again for a while.
//
// Events: 'change' (hash) when a wanted blob's status changes.

import { Emitter } from '../core/emitter.js';
import { b64url, fromB64url, isB64url, concatBytes } from '../core/encoding.js';
import { HASH_LENGTH } from '../core/crypto.js';

export const CHUNK_BYTES = 16 * 1024;
export const MAX_BLOB_BYTES = 1024 * 1024;
export const PRIORITY = Object.freeze({ visible: 0, prefetch: 1 });

const HASH_BYTES = 32;
const HEADER_BYTES = HASH_BYTES + 8;
const MAX_JSON_CHARS = 512;
const MAX_SERVE_BACKLOG = 4 * 1024 * 1024; // refuse new requests while this much is still queued for a peer
const DEFAULT_ATTEMPT_TIMEOUT_MS = 15_000; // without progress
const DEFAULT_REFUSAL_TTL_MS = 60_000; // a peer that refused a blob is asked again after this

/**
 * Blob status, for display:
 *   ready     stored here
 *   fetching  a peer is sending it
 *   queued    wanted; a connected peer may have it, waiting for a free slot
 *   waiting   wanted, but no connected peer has it right now
 *   idle      not wanted (yet)
 */
export class BlobExchange extends Emitter {
  #swarm;
  #blobs;
  #maxPerPeer;
  #maxTotal;
  #attemptTimeout;
  #refusalTtl;
  #jobs = new Map(); // hash -> { hash, bytes, author, priority, seq, refused: Map(conn -> time), attempt, waiting }
  #attempts = new Map(); // conn -> Map(hash -> attempt)
  #inflight = 0;
  #seq = 0;
  #retryTimer = null;
  #pumpQueued = false;
  #unsubscribe = [];

  /**
   * @param {object}    options
   * @param {Swarm}     options.swarm           connections; must be created with { blobs: true }
   * @param {BlobStore} options.blobs
   * @param {number}    [options.maxPerPeer]    blobs requested from one peer at once
   * @param {number}    [options.maxTotal]      blobs requested at once
   * @param {number}    [options.attemptTimeout] ms without a chunk before trying another peer
   * @param {number}    [options.refusalTtl]    ms before asking a peer that refused a blob again
   */
  constructor({
    swarm,
    blobs,
    maxPerPeer = 2,
    maxTotal = 6,
    attemptTimeout = DEFAULT_ATTEMPT_TIMEOUT_MS,
    refusalTtl = DEFAULT_REFUSAL_TTL_MS,
  }) {
    super();
    this.#swarm = swarm;
    this.#blobs = blobs;
    this.#maxPerPeer = maxPerPeer;
    this.#maxTotal = maxTotal;
    this.#attemptTimeout = attemptTimeout;
    this.#refusalTtl = refusalTtl;
  }

  start() {
    this.#unsubscribe.push(
      this.#swarm.on('conn', (conn) => this.#attach(conn)),
      this.#swarm.on('peers', () => this.#schedule()),
      this.#blobs.on('blob', (hash) => this.#obtained(hash)),
    );
    return this;
  }

  stop() {
    for (const off of this.#unsubscribe) off();
    this.#unsubscribe = [];
    clearTimeout(this.#retryTimer);
    for (const attempts of this.#attempts.values()) for (const attempt of attempts.values()) clearTimeout(attempt.timer);
  }

  status(hash) {
    if (this.#blobs.has(hash)) return 'ready';
    const job = this.#jobs.get(hash);
    if (!job) return 'idle';
    if (job.attempt) return 'fetching';
    return job.waiting ? 'waiting' : 'queued';
  }

  /**
   * Fetch a blob. `bytes` is its size as a signed message declared it;
   * `author` (whose post it is) picks the best peers to ask. A higher
   * priority (lower number) raises a blob already wanted.
   */
  want(hash, { bytes, author = null, priority = PRIORITY.visible }) {
    if (!isB64url(hash, HASH_LENGTH) || !Number.isInteger(bytes) || bytes < 1 || bytes > MAX_BLOB_BYTES) return;
    if (this.#blobs.has(hash)) return;
    const job = this.#jobs.get(hash);
    if (job) {
      if (priority < job.priority) {
        job.priority = priority;
        this.#schedule();
      }
      return;
    }
    this.#jobs.set(hash, { hash, bytes, author, priority, seq: this.#seq++, refused: new Map(), attempt: null, waiting: false });
    this.emit('change', hash);
    this.#schedule();
  }

  /** Ask again peers that refused `hash` (e.g. the person pressed Retry). */
  retry(hash) {
    const job = this.#jobs.get(hash);
    if (!job) return;
    job.refused.clear();
    this.#schedule();
  }

  /**
   * Stop wanting these blobs: their post is gone (a purged log, DESIGN.md
   * §7.3). A transfer already under way is left to finish, since its bytes are
   * checked against a size that was declared before the purge and the next
   * prune drops them anyway.
   */
  forget(hashes) {
    for (const hash of hashes) {
      const job = this.#jobs.get(hash);
      if (!job || job.attempt) continue;
      this.#jobs.delete(hash);
      this.emit('change', hash);
    }
  }

  /** Forget wanted blobs at `priority` that no peer is sending yet (e.g. prefetching was switched off). */
  drop(priority) {
    for (const job of [...this.#jobs.values()]) {
      if (job.priority === priority && !job.attempt) {
        this.#jobs.delete(job.hash);
        this.emit('change', job.hash);
      }
    }
  }

  /** Wanted blobs not stored yet, for display: { queued, fetching }. */
  pending() {
    let fetching = 0;
    for (const job of this.#jobs.values()) if (job.attempt) fetching++;
    return { queued: this.#jobs.size - fetching, fetching };
  }

  // ------------------------------------------------------------ requesting

  /** Run #pump once, after the current task: never re-entered from inside itself. */
  #schedule() {
    if (this.#pumpQueued) return;
    this.#pumpQueued = true;
    queueMicrotask(() => {
      this.#pumpQueued = false;
      this.#pump();
    });
  }

  #pump() {
    clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    const now = Date.now();
    const changed = [];
    let refusalsPending = false;
    const jobs = [...this.#jobs.values()].filter((job) => !job.attempt).sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    for (const job of jobs) {
      if (job.attempt || this.#jobs.get(job.hash) !== job) continue;
      for (const [conn, at] of job.refused) if (now - at >= this.#refusalTtl) job.refused.delete(conn);
      const candidates = this.#swarm.blobPeers(job.author).filter((conn) => !job.refused.has(conn));
      const waiting = candidates.length === 0;
      if (job.refused.size) refusalsPending = true;
      if (job.waiting !== waiting) {
        job.waiting = waiting;
        changed.push(job.hash);
      }
      if (waiting || this.#inflight >= this.#maxTotal) continue;
      const conn = candidates.find((c) => (this.#attempts.get(c)?.size ?? 0) < this.#maxPerPeer);
      if (conn) this.#request(job, conn);
    }
    for (const hash of changed) this.emit('change', hash);
    if (refusalsPending) {
      this.#retryTimer = setTimeout(() => this.#schedule(), this.#refusalTtl);
      this.#retryTimer.unref?.();
    }
  }

  #request(job, conn) {
    const attempt = { job, conn, parts: [], got: 0, timer: null, done: false };
    let attempts = this.#attempts.get(conn);
    if (!attempts) this.#attempts.set(conn, (attempts = new Map()));
    attempts.set(job.hash, attempt);
    job.attempt = attempt;
    job.waiting = false;
    this.#inflight++;
    this.#arm(attempt);
    this.emit('change', job.hash);
    if (!this.#sendJson(conn, { t: 'bget', hash: job.hash })) this.#end(attempt, 'failed');
  }

  #arm(attempt) {
    clearTimeout(attempt.timer);
    attempt.timer = setTimeout(() => this.#end(attempt, 'timeout'), this.#attemptTimeout);
  }

  /** Close an attempt. Any outcome but 'done' puts the peer on the job's refused list. */
  #end(attempt, outcome) {
    if (attempt.done) return;
    attempt.done = true;
    clearTimeout(attempt.timer);
    const { job, conn } = attempt;
    const attempts = this.#attempts.get(conn);
    attempts?.delete(job.hash);
    if (attempts?.size === 0) this.#attempts.delete(conn);
    this.#inflight--;
    if (job.attempt === attempt) job.attempt = null;
    if (outcome === 'done') this.#jobs.delete(job.hash);
    else if (this.#jobs.get(job.hash) === job) job.refused.set(conn, Date.now());
    this.emit('change', job.hash);
    this.#schedule();
  }

  async #onChunk(conn, data) {
    if (data.length < HEADER_BYTES) return;
    const hash = b64url(data.subarray(0, HASH_BYTES));
    const attempt = this.#attempts.get(conn)?.get(hash);
    if (!attempt || attempt.done) return;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const offset = view.getUint32(HASH_BYTES);
    const total = view.getUint32(HASH_BYTES + 4);
    const payload = data.subarray(HEADER_BYTES);
    const { job } = attempt;
    if (total !== job.bytes || offset !== attempt.got || payload.length === 0 || attempt.got + payload.length > total) {
      return this.#end(attempt, 'bad');
    }
    attempt.parts.push(payload);
    attempt.got += payload.length;
    if (attempt.got < total) return this.#arm(attempt);

    clearTimeout(attempt.timer);
    attempt.complete = true;
    let stored = false;
    try {
      stored = await this.#blobs.put(hash, concatBytes(...attempt.parts));
    } catch (err) {
      console.warn('storing a blob failed', err);
    }
    attempt.parts = [];
    this.#end(attempt, stored ? 'done' : 'bad');
  }

  /** The blob arrived some other way (or through another attempt). */
  #obtained(hash) {
    const job = this.#jobs.get(hash);
    if (!job) return;
    if (job.attempt && !job.attempt.complete) this.#end(job.attempt, 'done');
    else if (!job.attempt) this.#jobs.delete(hash);
    this.emit('change', hash);
  }

  // ------------------------------------------------------------ serving

  async #serve(conn, hash) {
    if (!isB64url(hash, HASH_LENGTH)) return;
    let bytes = null;
    if (this.#blobs.has(hash) && (conn.blobBacklog ?? 0) < MAX_SERVE_BACKLOG) {
      bytes = await this.#blobs.get(hash, { touch: false });
    }
    if (!bytes || bytes.length > MAX_BLOB_BYTES) {
      this.#sendJson(conn, { t: 'bnone', hash });
      return;
    }
    const id = fromB64url(hash);
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      const part = bytes.subarray(offset, offset + CHUNK_BYTES);
      const frame = new Uint8Array(HEADER_BYTES + part.length);
      const view = new DataView(frame.buffer);
      frame.set(id, 0);
      view.setUint32(HASH_BYTES, offset);
      view.setUint32(HASH_BYTES + 4, bytes.length);
      frame.set(part, HEADER_BYTES);
      if (!this.#sendBinary(conn, frame)) return;
    }
  }

  // ------------------------------------------------------------ connections

  #attach(conn) {
    if (typeof conn.sendBlob !== 'function') return;
    conn.on('blob-message', (data) => this.#onMessage(conn, data));
    conn.on('close', () => {
      const attempts = this.#attempts.get(conn);
      if (attempts) for (const attempt of [...attempts.values()]) this.#end(attempt, 'closed');
    });
  }

  #onMessage(conn, data) {
    if (typeof data === 'string') {
      if (data.length > MAX_JSON_CHARS) return;
      let frame;
      try {
        frame = JSON.parse(data);
      } catch {
        return;
      }
      if (frame === null || typeof frame !== 'object' || typeof frame.hash !== 'string') return;
      if (frame.t === 'bget') {
        this.#serve(conn, frame.hash).catch((err) => console.warn('serving a blob failed', err));
      } else if (frame.t === 'bnone') {
        const attempt = this.#attempts.get(conn)?.get(frame.hash);
        if (attempt) this.#end(attempt, 'refused');
      }
      return;
    }
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;
    if (bytes) this.#onChunk(conn, bytes).catch((err) => console.warn('receiving a blob failed', err));
  }

  #sendJson(conn, frame) {
    return this.#sendBinary(conn, JSON.stringify(frame));
  }

  #sendBinary(conn, data) {
    try {
      return conn.sendBlob(data) !== false;
    } catch {
      return false;
    }
  }
}
