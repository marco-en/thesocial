// A room's contract key is derived in the browser from the contract code and
// the room id, with no help from anything. If Freenet ever changes how a key is
// derived, this is what says so — rather than peers quietly addressing rooms
// nobody else is in.
//
// The expected value in `fixtures/contract-id.txt` came from
// `fdev get-contract-id`, which is the node's own answer.
//
// The two imports reach into `web/node_modules` on purpose: the browser app is
// what needs these packages, and a second install beside it would be a second
// version to keep in step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { blake3 } from '../web/node_modules/@noble/hashes/blake3.js';
import bs58 from '../web/node_modules/bs58/src/esm/index.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

test('the key derived here is the key fdev names', () => {
  const wasm = new Uint8Array(readFileSync(path.join(fixtures, 'contract.wasm')));
  const params = new Uint8Array(readFileSync(path.join(fixtures, 'params.bin')));
  const expected = readFileSync(path.join(fixtures, 'contract-id.txt'), 'utf8').trim();

  // instance = blake3(blake3(code) || parameters)
  const codeHash = blake3(wasm);
  const instance = blake3(new Uint8Array([...codeHash, ...params]));

  assert.equal(bs58.encode(instance), expected);
});

test('a different room gives a different contract', () => {
  const wasm = new Uint8Array(readFileSync(path.join(fixtures, 'contract.wasm')));
  const codeHash = blake3(wasm);
  const a = blake3(new Uint8Array([...codeHash, ...new Uint8Array(32).fill(1)]));
  const b = blake3(new Uint8Array([...codeHash, ...new Uint8Array(32).fill(2)]));
  assert.notDeepEqual(a, b);
});
