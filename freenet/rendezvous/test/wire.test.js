// The browser and the contract must agree on two things exactly: the bytes a
// signature covers, and the CBOR a state is written as. Neither agreement is
// visible at runtime — a mismatch shows up as a signature that simply does not
// verify, from inside WASM, with no message. So both are checked here against
// fixtures the Rust side generated (`cargo run --example gen_states`).
//
//   node --test test/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The app's codec, not the proof's copy of it: this is the test that keeps the
// browser and the contract agreeing on the wire, so it has to be aimed at what
// the app actually signs with (src/net/freenet-envelope.js).
import { decodeState, encodeState, opened, signedBytes } from '../../../src/net/freenet-envelope.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (name) => new Uint8Array(readFileSync(path.join(fixtures, name)));
const ROOM = read('params.bin');

test('a state written by the Rust contract decodes here', () => {
  const envelopes = decodeState(read('s1.cbor'));
  assert.equal(envelopes.length, 2);
  for (const e of envelopes) {
    assert.equal(e.from.length, 32, 'sender key is 32 bytes');
    assert.equal(e.sig.length, 64, 'signature is 64 bytes');
    assert.ok(Number.isInteger(e.seq), 'seq is a number');
    assert.ok(e.to === null || e.to.length === 32, 'recipient is absent or 32 bytes');
  }
});

test('every signature in every fixture verifies against the room', async () => {
  for (const name of ['s1.cbor', 's2.cbor', 's3.cbor', 's4.cbor', 's5_fork.cbor', 's6_all.cbor']) {
    for (const envelope of decodeState(read(name))) {
      assert.ok(await opened(ROOM, envelope), `${name}: an envelope failed to verify`);
    }
  }
});

test('a signature does not verify against a different room', async () => {
  const [envelope] = decodeState(read('s1.cbor'));
  const elsewhere = new Uint8Array(32).fill(9);
  assert.ok(!(await opened(elsewhere, envelope)), 'an envelope was accepted in the wrong room');
});

test('a tampered payload does not verify', async () => {
  const [envelope] = decodeState(read('s1.cbor'));
  const tampered = { ...envelope, payload: new Uint8Array([...envelope.payload, 33]) };
  assert.ok(!(await opened(ROOM, tampered)), 'a tampered envelope was accepted');
});

test('an absent recipient is tagged apart from a recipient of zeroes', () => {
  const base = { room: ROOM, from: new Uint8Array(32), seq: 1, payload: new Uint8Array([1]) };
  const broadcast = signedBytes({ ...base, to: null });
  const toZeroes = signedBytes({ ...base, to: new Uint8Array(32) });
  assert.notDeepEqual(broadcast, toZeroes, 'broadcast and to-zeroes sign the same bytes');
});

test('encode and decode round-trip', () => {
  const envelopes = decodeState(read('s6_all.cbor'));
  const again = decodeState(encodeState(envelopes));
  assert.deepEqual(again, envelopes);
});

test('what this encoder writes is what the contract reads', () => {
  // Not byte-equality with ciborium — the contract always re-encodes what it
  // merges, so only mutual readability matters — but the shape has to match:
  // a map with these text keys, and byte sequences as arrays of integers.
  const envelopes = decodeState(read('s1.cbor'));
  const mine = encodeState(envelopes);
  const theirs = read('s1.cbor');
  assert.deepEqual(decodeState(mine), decodeState(theirs));
});
