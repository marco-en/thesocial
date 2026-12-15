// In-memory storage backend, for tests and ephemeral sessions.
// Same interface as IdbBackend.

export class MemoryBackend {
  #messages = new Map();
  #meta = new Map();
  #blobs = new Map(); // hash -> Uint8Array
  #blobMeta = new Map(); // hash -> { hash, bytes, lastUsed }
  #chatMessages = new Map(); // message id -> the opened DM (src/core/chats.js)
  #chatSessions = new Map(); // session id -> ratchet state (src/core/sessions.js)
  #strands = new Map(); // message id -> a strand log's entry (docs/MESSAGING.md §3.2)
  #groups = new Map(); // group id -> the group's membership and epochs (src/core/groups.js)
  #groupChains = new Map(); // chain id -> one sender chain's state (§4.5)

  async open() {}

  async loadMessages() {
    return [...this.#messages.values()].map((entry) => structuredClone(entry));
  }

  async putMessage(entry) {
    // Copy, as IndexedDB would, so later mutation of the caller's object can't leak in.
    this.#messages.set(entry.id, structuredClone(entry));
  }

  async deleteAuthor(author) {
    for (const [id, entry] of this.#messages) if (entry.msg.author === author) this.#messages.delete(id);
  }

  async getMeta(key) {
    return this.#meta.get(key);
  }

  async setMeta(key, value) {
    this.#meta.set(key, value);
  }

  async loadBlobMeta() {
    return [...this.#blobMeta.values()].map((meta) => ({ ...meta }));
  }

  async getBlob(hash) {
    const bytes = this.#blobs.get(hash);
    return bytes ? bytes.slice() : undefined;
  }

  async putBlob(meta, bytes) {
    this.#blobs.set(meta.hash, bytes.slice());
    this.#blobMeta.set(meta.hash, { ...meta });
  }

  async putBlobMeta(meta) {
    if (this.#blobs.has(meta.hash)) this.#blobMeta.set(meta.hash, { ...meta });
  }

  async loadChatMessages() {
    return [...this.#chatMessages.values()].map((record) => structuredClone(record));
  }

  async putChatMessages(records) {
    for (const record of records) this.#chatMessages.set(record.id, structuredClone(record));
  }

  async deleteChatMessages(ids) {
    for (const id of ids) this.#chatMessages.delete(id);
  }

  async loadChatSessions() {
    return [...this.#chatSessions.values()].map((record) => structuredClone(record));
  }

  async putChatSessions(records) {
    for (const record of records) this.#chatSessions.set(record.id, structuredClone(record));
  }

  async deleteChatSessions(ids) {
    for (const id of ids) this.#chatSessions.delete(id);
  }

  async loadGroups() {
    return [...this.#groups.values()].map((record) => structuredClone(record));
  }

  async putGroups(records) {
    for (const record of records) this.#groups.set(record.id, structuredClone(record));
  }

  async deleteGroups(ids) {
    for (const id of ids) this.#groups.delete(id);
  }

  async loadGroupChains() {
    return [...this.#groupChains.values()].map((record) => structuredClone(record));
  }

  async putGroupChains(records) {
    for (const record of records) this.#groupChains.set(record.id, structuredClone(record));
  }

  async deleteGroupChains(ids) {
    for (const id of ids) this.#groupChains.delete(id);
  }

  async loadStrands() {
    return [...this.#strands.values()].map((entry) => structuredClone(entry));
  }

  async loadStrand(author) {
    return (await this.loadStrands()).filter((entry) => entry.msg.author === author).sort((a, b) => a.msg.seq - b.msg.seq);
  }

  async putStrandMessage(entry) {
    this.#strands.set(entry.id, structuredClone(entry));
  }

  async deleteStrand(author) {
    for (const [id, entry] of this.#strands) if (entry.msg.author === author) this.#strands.delete(id);
  }

  async deleteBlobs(hashes) {
    for (const hash of hashes) {
      this.#blobs.delete(hash);
      this.#blobMeta.delete(hash);
    }
  }

  close() {}
}
