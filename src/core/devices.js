// Which logs belong to which person (DESIGN.md §3.2).
//
// A person is a root key; its log (the root log) lists the person's other
// devices with `device` messages. Each device writes its own log, so no log
// ever has two writers. This module reads those messages and answers:
//   rootOf(author)   the person a log belongs to (itself, unless a linked device)
//   counts(entry)    whether a message counts for that person
//   logsOf(person)   the person's logs: root first, then devices
//   devicesOf(person)
//
// Rules:
//   - A device message counts only in a root log: one not linked as a device
//     itself. (Two logs claiming each other are both left alone.)
//   - A key linked by two root logs belongs to neither.
//   - A device counts while its latest device message says active. Once
//     removed (`active: false, upTo`), its messages up to `upTo` still count
//     and later ones don't. A key never linked with a proof counts for nobody.
//   - Proofs are checked when a message is stored (feed.js verifyMessage), so
//     every device message here with active: true has a valid one.

import { MAX_SEQ } from './feed.js';

const cache = new WeakMap(); // store -> { version, links }

/**
 * The device links in `store`. Memoized per store content, which `version`
 * identifies: a purged log (DESIGN.md §7.3) makes a store shrink, so its size
 * no longer says what it holds.
 */
export function linkDevices(store) {
  const cached = cache.get(store);
  if (cached && cached.version === store.version) return cached.links;
  const links = computeLinks(store);
  cache.set(store, { version: store.version, links });
  return links;
}

function computeLinks(store) {
  // key -> Map(root -> { key, name, active, upTo, linked, since, ts }): each root log's latest word on that key
  const claims = new Map();
  for (const root of store.authors()) {
    for (const { msg } of store.entries(root)) {
      if (msg.type !== 'device') continue;
      const { key, name, active } = msg.body;
      let byRoot = claims.get(key);
      if (!byRoot) claims.set(key, (byRoot = new Map()));
      const before = byRoot.get(root);
      byRoot.set(root, {
        key,
        name,
        active,
        upTo: active ? null : msg.body.upTo,
        linked: active || Boolean(before?.linked), // agreed to by the device at some point
        since: before?.since ?? (active ? msg.ts : null),
        ts: msg.ts,
      });
    }
  }

  // Keys that some log links. Their own device messages don't count.
  const linkedKeys = new Set();
  for (const [key, byRoot] of claims) {
    for (const [root, claim] of byRoot) if (claim.linked && root !== key) linkedKeys.add(key);
  }

  const devices = new Map(); // device key -> { root, ...claim }
  const byPerson = new Map(); // root -> [device]
  for (const [key, byRoot] of claims) {
    const valid = [...byRoot].filter(([root, claim]) => claim.linked && !linkedKeys.has(root));
    if (valid.length !== 1) continue;
    const [root, claim] = valid[0];
    const device = { root, ...claim };
    devices.set(key, device);
    if (!byPerson.has(root)) byPerson.set(root, []);
    byPerson.get(root).push(device);
  }
  for (const list of byPerson.values()) list.sort((a, b) => (a.since ?? 0) - (b.since ?? 0) || (a.key < b.key ? -1 : 1));

  const limit = (device) => (device.active ? MAX_SEQ : device.upTo);
  return Object.freeze({
    /** The person `author`'s log belongs to: its root, or `author` itself. */
    rootOf: (author) => devices.get(author)?.root ?? author,
    /** True if `author` is a device log of some person (even a removed one). */
    isDevice: (author) => devices.has(author),
    /** The link of a device key: { root, key, name, active, upTo, since }, or undefined. */
    device: (key) => devices.get(key),
    /** Whether the message counts for its person: always in a root log; in a device log while linked. */
    counts: ({ msg }) => {
      const device = devices.get(msg.author);
      return !device || msg.seq <= limit(device);
    },
    /** The person's devices, removed ones included, oldest first: [{ key, name, active, upTo, since }]. */
    devicesOf: (root) => byPerson.get(root) ?? [],
    /** Every log of the person: the root log, then each device's. */
    logsOf: (root) => [root, ...(byPerson.get(root) ?? []).map((d) => d.key)],
  });
}

/** Messages a person has written on all their devices: the sum of their logs' lengths. */
export function messageCount(store, person) {
  return linkDevices(store)
    .logsOf(person)
    .reduce((n, author) => n + (store.latest(author)?.seq ?? 0), 0);
}

// Messages a device writes by itself, with nobody asking: a `prekeys` bundle is
// published the first time a browser starts and rotated on a schedule
// (docs/MESSAGING.md §4.2). They are part of the log and part of a backup, but
// they are not something the person did.
const AUTOMATIC_TYPES = new Set(['prekeys']);

/** True for a message type a device writes by itself: see above. */
export const isAutomatic = (type) => AUTOMATIC_TYPES.has(type);

/**
 * Messages a person would recognise as theirs. Use this to ask "is anything
 * here?", and to ask whether anything has changed since a backup — a browser
 * that has only published its own messaging keys has nothing to show, nothing
 * to lose, and nothing new to back up.
 */
export function authoredCount(store, person) {
  return linkDevices(store)
    .logsOf(person)
    .reduce((n, author) => n + store.entries(author).filter(({ msg }) => !isAutomatic(msg.type)).length, 0);
}
