// The point of core/support.js is the case the test environment does not
// reproduce: a browser that *has* IndexedDB and refuses to let it be used. So
// every refusal here is injected, and the shapes matter — a sandboxed frame
// throws from `open()`, while other browsers report the failure on the request.
// A probe that handles one and not the other passes the browser it cannot run
// in, which is the bug this module exists to fix.

import test from 'node:test';
import assert from 'node:assert/strict';

import { storageProblem } from '../src/core/support.js';

/** A believable IDBOpenDBRequest: handlers are assigned after `open` returns. */
function fakeRequest(settle) {
  const request = { onsuccess: null, onerror: null, onblocked: null, error: null, result: null };
  queueMicrotask(() => settle(request));
  return request;
}

/** A scope whose databases open cleanly. */
function workingScope() {
  const deleted = [];
  return {
    deleted,
    indexedDB: {
      open: () =>
        fakeRequest((request) => {
          request.result = { close() {} };
          request.onsuccess?.();
        }),
      deleteDatabase: (name) => deleted.push(name),
    },
  };
}

test('storage that works is no problem at all', async () => {
  assert.equal(await storageProblem(workingScope()), null);
});

test('the probe database is thrown away again', async () => {
  const scope = workingScope();
  await storageProblem(scope);
  assert.deepEqual(scope.deleted, ['p2p-social/support-probe']);
});

test('a browser with no IndexedDB is reported', async () => {
  const problem = await storageProblem({});
  assert.equal(problem.titleKey, 'boot.noStorage');
  assert.match(problem.detail, /no IndexedDB/i);
});

test('a refusal thrown by open() is caught — the sandboxed-frame shape', async () => {
  // What Chrome does inside a sandbox without allow-same-origin, which is how
  // Freenet serves a web container (docs/FREENET.md §2).
  const scope = {
    indexedDB: {
      open() {
        const err = new Error('access to the Indexed Database API is denied in this context.');
        err.name = 'SecurityError';
        throw err;
      },
    },
  };
  const problem = await storageProblem(scope);
  assert.equal(problem.titleKey, 'boot.noStorage');
  // The browser's own words survive, because they are the only part that says
  // which refusal this is.
  assert.match(problem.detail, /denied in this context/);
});

test('a refusal reported on the request is caught — the asynchronous shape', async () => {
  const scope = {
    indexedDB: {
      open: () =>
        fakeRequest((request) => {
          request.error = Object.assign(new Error('The user denied permission.'), { name: 'SecurityError' });
          request.onerror?.();
        }),
    },
  };
  const problem = await storageProblem(scope);
  assert.equal(problem.titleKey, 'boot.noStorage');
  assert.match(problem.detail, /denied permission/);
});

test('a database that opens blocked is a refusal too', async () => {
  const scope = {
    indexedDB: {
      open: () => fakeRequest((request) => request.onblocked?.()),
    },
  };
  assert.match((await storageProblem(scope)).detail, /blocked/i);
});

test('a browser that answers neither way is not waited on for ever', async () => {
  // An app that hangs at startup is worse than one that says it cannot run.
  const scope = { indexedDB: { open: () => ({ onsuccess: null, onerror: null, onblocked: null }) } };
  const started = Date.now();
  const problem = await storageProblem(scope, { timeoutMs: 50 });
  assert.equal(problem.titleKey, 'boot.noStorage');
  assert.match(problem.detail, /timed out/i);
  assert.ok(Date.now() - started < 2000, 'the probe should give up quickly');
});

test('a refusal with no message still says something', async () => {
  const scope = {
    indexedDB: {
      open() {
        throw {}; // a browser being unhelpful
      },
    },
  };
  assert.equal((await storageProblem(scope)).detail, 'Storage is not available.');
});

test('failing to clean up is not itself a failure', async () => {
  // Deleting the probe is courtesy, not a requirement: the name is fixed, so a
  // leaked database is reused rather than multiplied.
  const scope = {
    indexedDB: {
      open: () =>
        fakeRequest((request) => {
          request.result = {
            close() {
              throw new Error('nope');
            },
          };
          request.onsuccess?.();
        }),
      deleteDatabase() {
        throw new Error('nope');
      },
    },
  };
  assert.equal(await storageProblem(scope), null);
});
