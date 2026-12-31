// Which contract a topic's room is, and when it stops being that contract.
//
// One contract instance is one room. The room id is the contract's
// **parameters**, so two peers who agree on a topic derive the same contract
// key without being told it — the property an info-hash gives a tracker swarm,
// and the reason a contract can replace one (DESIGN.md §5,
// docs/FREENET.md §5).
//
//   room     = blake3("the-social/rendezvous/v1/" || epoch || "/" || topic)
//   instance = blake3(blake3(contract.wasm) || room)
//
// # The epoch is the expiry
//
// A room has to forget. Left alone it accumulates the session description of
// everyone who ever passed through, and a peer that left an hour ago is worse
// than no peer at all: somebody dials it and waits for a timeout.
//
// The obvious place to forget is inside the contract, and that is the one place
// it cannot go. A merge has to be a function of the envelopes it is given, and
// nothing else — Freenet checks this and deprioritises contracts that fail it.
// Reading the node's clock in the merge breaks that outright: the contract's
// own output stops being legal a few minutes later, so one node refuses what
// another lawfully computed. Dating the envelopes instead keeps the merge pure
// and converges, and hands every peer a room-wipe: one envelope dated far
// enough ahead expires everybody else. Both are checked, as tests rather than
// as claims, in freenet/rendezvous/src/lib.rs.
//
// So the room forgets by **being a different room**. The epoch is in the room
// id, the contract never knows, and every half hour a topic's peers move to a
// contract that starts empty. What the old one holds stops being anybody's
// business; unsubscribed, the nodes holding it let it go.
//
// The cost is that peers must agree roughly on the time. They need only land in
// the same half-hour, and for the minutes around a boundary each peer also
// stays in the epoch it just left, so a clock a few minutes out still meets
// everyone. A clock wrong by half an hour meets nobody — which is a real
// failure mode, and a visible one: the app is alone in a room it can see is
// empty.

import { blake3 } from '@noble/hashes/blake3.js';

/** How long one room lasts. */
export const EPOCH_MS = 30 * 60_000;
/**
 * How long after a boundary a peer stays in the epoch it has left. It is also
 * the clock skew two peers may have and still meet, so it is generous relative
 * to anything NTP leaves behind.
 */
export const OVERLAP_MS = 5 * 60_000;

const encoder = new TextEncoder();

/** Which epoch a moment falls in. */
export const epochAt = (now = Date.now()) => Math.floor(now / EPOCH_MS);

/**
 * The epochs of a topic to be in right now: the current one, and the one just
 * ended while the overlap lasts.
 */
export function epochsAt(now = Date.now()) {
  const current = epochAt(now);
  return now % EPOCH_MS < OVERLAP_MS ? [current, current - 1] : [current];
}

/** When the set `epochsAt` returns next changes. */
export function nextEpochChange(now = Date.now()) {
  const into = now % EPOCH_MS;
  return now + (into < OVERLAP_MS ? OVERLAP_MS - into : EPOCH_MS - into);
}

/** The room id for a topic in an epoch: 32 bytes, and the contract's parameters. */
export const roomId = (topic, epoch) =>
  blake3(encoder.encode(`the-social/rendezvous/v1/${epoch}/${topic}`));

/**
 * The contract key for a room, derived exactly as the node derives it:
 * `instance = blake3(blake3(code) || parameters)`, with the code hash kept as
 * the key's code part. Checked against `fdev get-contract-id` in
 * freenet/rendezvous/test/key.test.js — if Freenet ever changes this, that test
 * says so rather than the app silently addressing a room nobody else is in.
 *
 * A room's address therefore depends on the exact WASM bytes, and a Rust build
 * is not reproducible across toolchain versions: peers must ship byte-identical
 * contract code, which is why the app serves the contract as a build artifact
 * rather than building it per client.
 */
export function roomKey(wasm, room) {
  const codeHash = blake3(wasm);
  const instance = blake3(new Uint8Array([...codeHash, ...room]));
  return { instance, codeHash };
}
