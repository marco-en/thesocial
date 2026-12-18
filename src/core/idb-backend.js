// IndexedDB storage backend (browser only).
//
// Object stores:
//   messages  { id, msg }   keyPath 'id', index 'author' on msg.author
//   meta      any value     out-of-line keys (identity keys, settings, ...)
//   blobs     Uint8Array    out-of-line key: the blob's hash            (v2)
//   blobMeta  { hash, bytes, lastUsed }  keyPath 'hash', loaded at startup (v2)
//   chatMessages  { id, partner, ... }  keyPath 'id'                     (v3)
//   strands   { id, msg }   keyPath 'id', index 'author' on msg.author   (v4)
//   chatSessions  { id, ... }  keyPath 'id'                              (v5)
//   chats     { id, epochs, ... }  keyPath 'id': one per group            (v6)
//   groupChains   { id, ... }  keyPath 'id': one per sender chain         (v6)
//
// Blob bytes and their metadata live apart so startup reads only the small
// records, never the images.
//
// chatMessages holds the plaintext of the DMs this device has opened
// (docs/MESSAGING.md): a sealed message costs a key agreement to open, so
// opening it once and keeping the result is what stops a startup from
// re-trying every DM ever received.
//
// strands holds the per-conversation logs of docs/MESSAGING.md §3.2, kept
// apart from `messages` so that nothing deriving state from the logs this
// device replicates can ever see one: a strand is not a person and must not
// turn into a profile, a feed item or a name. Nothing writes it yet — it is
// here so that stage C needs no schema upgrade (§18).
//
// chatSessions holds the ratchet state of stage B (src/core/sessions.js): one
// record per pair of devices, rewritten after every frame sent or read. Losing
// one costs a session, which re-handshakes; losing the plaintext beside it in
// chatMessages costs the message itself, which is why that store is written
// first (§9).
//
// chats and groupChains are stage C's groups (src/core/groups.js). They are
// two stores rather than the one §9's table names because they change at
// completely different rates: a group's membership changes when somebody joins
// or leaves, while a sender chain advances on every frame. Keeping the chains
// out means a membership change is not rewritten under every message, and a
// chain step does not rewrite the member list.

const DB_VERSION = 6;

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

export class IdbBackend {
  #db = null;

  constructor(name) {
    this.name = name;
  }

  async open() {
    const request = indexedDB.open(this.name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('messages')) {
        db.createObjectStore('messages', { keyPath: 'id' }).createIndex('author', 'msg.author');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      if (!db.objectStoreNames.contains('blobMeta')) db.createObjectStore('blobMeta', { keyPath: 'hash' });
      if (!db.objectStoreNames.contains('chatMessages')) db.createObjectStore('chatMessages', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('strands')) {
        db.createObjectStore('strands', { keyPath: 'id' }).createIndex('author', 'msg.author');
      }
      if (!db.objectStoreNames.contains('chatSessions')) db.createObjectStore('chatSessions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chats')) db.createObjectStore('chats', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('groupChains')) db.createObjectStore('groupChains', { keyPath: 'id' });
    };
    this.#db = await done(request);
    // Let a newer version of the app (in another tab) upgrade the schema.
    this.#db.onversionchange = () => this.#db.close();
  }

  /**
   * Give the database up. Transactions already under way still finish — the
   * connection closes once they have — but no new one can be started, so this
   * is the last thing a shutdown does (src/bootstrap.js).
   */
  close() {
    this.#db?.close();
    this.#db = null;
  }

  async loadMessages() {
    return done(this.#db.transaction('messages', 'readonly').objectStore('messages').getAll());
  }

  async putMessage(entry) {
    // Strict durability: a message we've published may already have been sent
    // to peers. Losing it in a crash would make us reuse its seq and fork our log.
    const tx = this.#db.transaction('messages', 'readwrite', { durability: 'strict' });
    tx.objectStore('messages').put(entry);
    return committed(tx);
  }

  /**
   * Forget a whole log: every message of it (DESIGN.md §7.3, blocking). The
   * only place a validly signed message is deleted on purpose, which is why it
   * is one transaction: a half-purged log would be a gap the store would try
   * to fill from peers.
   */
  async deleteAuthor(author) {
    const tx = this.#db.transaction('messages', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('messages');
    const ids = await done(store.index('author').getAllKeys(author));
    for (const id of ids) store.delete(id);
    return committed(tx);
  }

  async getMeta(key) {
    return done(this.#db.transaction('meta', 'readonly').objectStore('meta').get(key));
  }

  async setMeta(key, value) {
    const tx = this.#db.transaction('meta', 'readwrite', { durability: 'strict' });
    tx.objectStore('meta').put(value, key);
    return committed(tx);
  }

  async loadBlobMeta() {
    return done(this.#db.transaction('blobMeta', 'readonly').objectStore('blobMeta').getAll());
  }

  async getBlob(hash) {
    const value = await done(this.#db.transaction('blobs', 'readonly').objectStore('blobs').get(hash));
    return value === undefined ? undefined : new Uint8Array(value);
  }

  async putBlob(meta, bytes) {
    // Default durability: a blob lost in a crash is fetched again from peers.
    const tx = this.#db.transaction(['blobs', 'blobMeta'], 'readwrite');
    tx.objectStore('blobs').put(bytes, meta.hash);
    tx.objectStore('blobMeta').put(meta);
    return committed(tx);
  }

  async putBlobMeta(meta) {
    const tx = this.#db.transaction('blobMeta', 'readwrite');
    tx.objectStore('blobMeta').put(meta);
    return committed(tx);
  }

  async loadChatMessages() {
    return done(this.#db.transaction('chatMessages', 'readonly').objectStore('chatMessages').getAll());
  }

  async putChatMessages(records) {
    if (!records.length) return;
    // Strict durability: losing one would not lose the message — the sealed
    // form is in a log — but the scan marker beside it would stop this device
    // ever opening it again.
    const tx = this.#db.transaction('chatMessages', 'readwrite', { durability: 'strict' });
    for (const record of records) tx.objectStore('chatMessages').put(record);
    return committed(tx);
  }

  async deleteChatMessages(ids) {
    if (!ids.length) return;
    const tx = this.#db.transaction('chatMessages', 'readwrite', { durability: 'strict' });
    for (const id of ids) tx.objectStore('chatMessages').delete(id);
    return committed(tx);
  }

  // ------------------------------------------------------ chat sessions (v5)

  async loadChatSessions() {
    return done(this.#db.transaction('chatSessions', 'readonly').objectStore('chatSessions').getAll());
  }

  async putChatSessions(records) {
    if (!records.length) return;
    // Strict durability: a session written back one step behind what we have
    // already sent would make us send under a key the other side has moved
    // past, which costs the conversation a handshake rather than a message.
    const tx = this.#db.transaction('chatSessions', 'readwrite', { durability: 'strict' });
    for (const record of records) tx.objectStore('chatSessions').put(record);
    return committed(tx);
  }

  async deleteChatSessions(ids) {
    if (!ids.length) return;
    const tx = this.#db.transaction('chatSessions', 'readwrite', { durability: 'strict' });
    for (const id of ids) tx.objectStore('chatSessions').delete(id);
    return committed(tx);
  }

  // ------------------------------------------------- groups and chains (v6)

  async loadGroups() {
    return done(this.#db.transaction('chats', 'readonly').objectStore('chats').getAll());
  }

  async putGroups(records) {
    if (!records.length) return;
    // Strict durability: a membership change we have already told the other
    // members about would otherwise come back after a crash, and a removed
    // member would be back in the group as far as this device is concerned.
    const tx = this.#db.transaction('chats', 'readwrite', { durability: 'strict' });
    for (const record of records) tx.objectStore('chats').put(record);
    return committed(tx);
  }

  async deleteGroups(ids) {
    if (!ids.length) return;
    const tx = this.#db.transaction('chats', 'readwrite', { durability: 'strict' });
    for (const id of ids) tx.objectStore('chats').delete(id);
    return committed(tx);
  }

  async loadGroupChains() {
    return done(this.#db.transaction('groupChains', 'readonly').objectStore('groupChains').getAll());
  }

  async putGroupChains(records) {
    if (!records.length) return;
    // Strict durability, as for chatSessions and for the same reason: a chain
    // written back behind what we have already sent on would reuse a message
    // key, which is the one thing a ratchet must never do.
    const tx = this.#db.transaction('groupChains', 'readwrite', { durability: 'strict' });
    for (const record of records) tx.objectStore('groupChains').put(record);
    return committed(tx);
  }

  async deleteGroupChains(ids) {
    if (!ids.length) return;
    const tx = this.#db.transaction('groupChains', 'readwrite', { durability: 'strict' });
    for (const id of ids) tx.objectStore('groupChains').delete(id);
    return committed(tx);
  }

  // ---------------------------------------------------------- strands (v4)
  //
  // Entries are { id, msg, receivedAt }, exactly as in `messages`: a strand is
  // an ordinary log, validated by the same code (docs/MESSAGING.md §3.2).

  async loadStrands() {
    return done(this.#db.transaction('strands', 'readonly').objectStore('strands').getAll());
  }

  /** One strand's entries in seq order, or [] for a strand this device holds nothing of. */
  async loadStrand(author) {
    const rows = await done(this.#db.transaction('strands', 'readonly').objectStore('strands').index('author').getAll(author));
    return rows.sort((a, b) => a.msg.seq - b.msg.seq);
  }

  async putStrandMessage(entry) {
    // Strict durability, as for `messages`: our own strand is a log we write,
    // and losing an entry we have already sent would make us reuse its seq.
    const tx = this.#db.transaction('strands', 'readwrite', { durability: 'strict' });
    tx.objectStore('strands').put(entry);
    return committed(tx);
  }

  /** Forget a whole strand: a conversation left, or history past its retention (§10). */
  async deleteStrand(author) {
    const tx = this.#db.transaction('strands', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('strands');
    const ids = await done(store.index('author').getAllKeys(author));
    for (const id of ids) store.delete(id);
    return committed(tx);
  }

  async deleteBlobs(hashes) {
    if (!hashes.length) return;
    const tx = this.#db.transaction(['blobs', 'blobMeta'], 'readwrite');
    for (const hash of hashes) {
      tx.objectStore('blobs').delete(hash);
      tx.objectStore('blobMeta').delete(hash);
    }
    return committed(tx);
  }

  close() {
    this.#db?.close();
    this.#db = null;
  }
}
