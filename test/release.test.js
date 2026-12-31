// `npm run release`: the order, the refusals, and what each step cost.
//
// The sequence is scripts/lib/release.js, with every effect injected, so all of
// this runs with no git, no node, no browser, no push and no publish — which is
// what makes it a test rather than a release. The one test that runs the real
// program only makes it refuse.
//
// What is being pinned down is small and was all learned the hard way:
//   - nothing is committed or pushed until both suites pass;
//   - a failure names the step that failed;
//   - the Freenet half is never reached by a release that did not push;
//   - each step says how long it took, including the one that stopped it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { PLAN, failingSteps, inspect, release, took } from '../scripts/lib/release.js';

const DIRTY = ' M src/net/network.js\n';

function fakeIo({ dirty = DIRTY, unpushed = 1, nodeUp = true, fail = () => false } = {}) {
  const ran = [];
  const said = [];
  let clock = 0;
  return {
    ran,
    said,
    say: (line) => said.push(line),
    now: () => (clock += 5_000),
    git: async (...args) => {
      const line = args.join(' ');
      if (line === 'status --porcelain') return dirty;
      if (line === 'rev-list --count @{upstream}..HEAD') return `${unpushed}\n`;
      return '';
    },
    runLive: async (cmd, args) => {
      const line = `${cmd} ${args.join(' ')}`;
      ran.push(line);
      // `fail` may answer a list of step names, which is what a runner prints
      // as `✘ <name>` and what the stop is made to quote.
      const bad = fail(line);
      const names = Array.isArray(bad) ? bad : [];
      return { ok: !bad, out: names.map((n) => `✘ ${n}`).join('\n') };
    },
    nodeAnswering: async () => nodeUp,
  };
}

const run = (overrides = {}, options = { message: 'a change' }) => {
  const io = fakeIo(overrides);
  return release(io, options).then((result) => ({ ...result, io }));
};

// --- the order ------------------------------------------------------------

test('a release is three steps, in the one order the two deployments allow', async () => {
  const { done, stopped, io } = await run();
  assert.equal(stopped, null);
  assert.deepEqual(done, ['test', 'push', 'freenet']);
  assert.deepEqual(io.ran, [
    'npm test',
    'npm run test:browser',
    'git add -A',
    'git commit -m a change',
    'git push',
    'npm run release:freenet -- --no-test',
  ]);
});

test('it makes no commit of its own after the push: that was a second deploy', async () => {
  const { io } = await run();
  assert.equal(io.ran.filter((line) => line.startsWith('git commit')).length, 1);
  assert.equal(io.ran.filter((line) => line.startsWith('git push')).length, 1);
  assert.ok(!io.ran.some((line) => line.includes('releases.json')));
});

test('and it waits for no deploy: the push is the deploy', async () => {
  const { io } = await run();
  assert.ok(!io.said.some((line) => /wait|edge|actions/i.test(line)), io.said.join('\n'));
});

test('a clean tree with something unpushed is pushed without a commit', async () => {
  const { done, stopped, io } = await run({ dirty: '', unpushed: 2 }, {});
  assert.equal(stopped, null);
  assert.deepEqual(done, ['test', 'push', 'freenet']);
  assert.ok(!io.ran.some((line) => line.startsWith('git add') || line.startsWith('git commit')));
  assert.ok(io.ran.includes('git push'));
});

// --- what stops it --------------------------------------------------------

test('a failing unit suite stops it, and nothing is committed, pushed or published', async () => {
  const { done, stopped, io } = await run({ fail: (line) => line === 'npm test' && ['a peer counts the others'] });
  assert.equal(stopped.step, 'test');
  assert.match(stopped.reason, /a peer counts the others/);
  assert.deepEqual(done, []);
  assert.deepEqual(io.ran, ['npm test']);
});

test('a failing browser suite stops it too, and the browser suite runs after the unit one', async () => {
  const { stopped, io } = await run({ fail: (line) => line === 'npm run test:browser' && ['the reply button'] });
  assert.equal(stopped.step, 'test');
  assert.match(stopped.reason, /the reply button/);
  assert.deepEqual(io.ran, ['npm test', 'npm run test:browser']);
});

test('one failure is a failure: there is no retry to argue with', async () => {
  const { io } = await run({ fail: (line) => line === 'npm run test:browser' && ['something'] });
  assert.equal(io.ran.filter((line) => line === 'npm run test:browser').length, 1);
});

test('a failure that names no step still stops it, and says so', async () => {
  const { stopped } = await run({ fail: (line) => line === 'npm run test:browser' });
  assert.equal(stopped.step, 'test');
  assert.match(stopped.reason, /without naming a step/);
});

test('a failed push never reaches Freenet', async () => {
  const { done, stopped, io } = await run({ fail: (line) => line === 'git push' });
  assert.equal(stopped.step, 'push');
  assert.deepEqual(done, ['test']);
  assert.ok(!io.ran.some((line) => line.includes('release:freenet')));
});

test('a failed publish says which half is live, because that is the state to get out of', async () => {
  const { done, stopped } = await run({ fail: (line) => line.includes('release:freenet') });
  assert.equal(stopped.step, 'freenet');
  assert.deepEqual(done, ['test', 'push']);
  assert.match(stopped.remedy, /web half is live/);
  assert.match(stopped.remedy, /release:freenet/);
});

// --- what it refuses before it starts --------------------------------------

test('nothing to release is a refusal, not a release', async () => {
  const { stopped, io } = await run({ dirty: '', unpushed: 0 }, {});
  assert.match(stopped.reason, /Nothing to release/);
  assert.deepEqual(io.ran, []);
});

test('a dirty tree with no message is refused before a single test runs', async () => {
  const { stopped, io } = await run({}, {});
  assert.match(stopped.reason, /no message/);
  assert.match(stopped.remedy, /-m/);
  assert.deepEqual(io.ran, []);
});

test('a node that is not answering is refused before the push, not after it', async () => {
  const { stopped, io } = await run({ nodeUp: false });
  assert.match(stopped.reason, /not answering/);
  assert.deepEqual(io.ran, [], 'the point is that this costs nothing: no tests, no push');
});

// --- the clock -------------------------------------------------------------

test('every step it ran reports how long it took, in order', async () => {
  const { done, timings, io } = await run();
  assert.deepEqual(
    timings.map(({ step }) => step),
    done,
  );
  assert.ok(timings.every(({ ms }) => ms > 0));
  assert.ok(
    io.said.some((line) => /^ *push took \d+s$/.test(line)),
    io.said.join('\n'),
  );
});

test('the step it stopped at is timed too: that is the one being asked about', async () => {
  const { timings, stopped } = await run({ fail: (line) => line === 'git push' });
  assert.equal(stopped.step, 'push');
  assert.deepEqual(
    timings.map(({ step }) => step),
    ['test', 'push'],
  );
});

test('a refusal has nothing to time', async () => {
  const { timings } = await run({ nodeUp: false });
  assert.deepEqual(timings, []);
});

test('durations are written the way a person reads them', () => {
  assert.equal(took(700), '1s');
  assert.equal(took(23_400), '23s');
  assert.equal(took(143_000), '2m 23s');
  assert.equal(took(600_000), '10m 00s');
});

// --- the pieces ------------------------------------------------------------

test('the plan is the three steps, and the program prints it from here', () => {
  assert.deepEqual(
    PLAN.map(([id]) => id),
    ['test', 'push', 'freenet'],
  );
});

test('what the checkout is, is read from git and nothing else', async () => {
  const state = await inspect(fakeIo({ dirty: ' M a\n M b\n', unpushed: 3 }));
  assert.equal(state.changes, 2);
  assert.equal(state.unpushed, 3);
  assert.equal(state.nodeUp, true);
  // The path starts at the third column of porcelain output. Trimming the line
  // first takes the status column with it and the path loses its first letter,
  // which is how the refusal below went missing.
  assert.deepEqual(state.paths, ['a', 'b']);
});

test('a tree whose only change is the record the last publish wrote says exactly that', async () => {
  const { stopped, io } = await run({ dirty: ' M freenet/releases.json\n', unpushed: 0 }, {});
  assert.match(stopped.reason, /Nothing to release/);
  assert.match(stopped.reason, /freenet\/releases\.json/);
  assert.match(stopped.remedy, /next commit/);
  assert.deepEqual(io.ran, []);
});

test('but a real change beside the record is a release like any other', async () => {
  const { stopped, done } = await run({ dirty: ' M src/ui/App.jsx\n M freenet/releases.json\n', unpushed: 0 });
  assert.equal(stopped, null);
  assert.deepEqual(done, ['test', 'push', 'freenet']);
});

test('the failing steps are read from what *both* runners print', () => {
  // node's runner, which marks with U+2716 and prints a float with no space
  // before ms — and repeats the lot under a heading. A release that read only
  // the browser runner's mark reported "failed without naming a step" about a
  // failure whose name was four lines above it.
  const unit = [
    '✔ a video that completes is kept (3.2ms)',
    '✖ a video nobody can complete says how far it got, and goes on trying (21.463875ms)',
    '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
    '✖ failing tests:',
    '✖ a video nobody can complete says how far it got, and goes on trying (21.463875ms)',
  ].join('\n');
  assert.deepEqual(failingSteps(unit), ['a video nobody can complete says how far it got, and goes on trying']);
});

test('the failing steps are read from what the runner prints', () => {
  const out = [
    '✔ a post reaches the other browser (335 ms)',
    '✘ alice\u2019s next post continues her log at bob, at once',
    '    timed out waiting for alice connected to bob directly (last: false)',
    '',
    '113 passed, 1 failed',
  ].join('\n');
  assert.deepEqual(failingSteps(out), ['alice\u2019s next post continues her log at bob, at once']);
  assert.deepEqual(failingSteps('27 passed, 0 failed'), []);
  assert.deepEqual(failingSteps(null), []);
});

// --- the log ---------------------------------------------------------------

test('the real program writes its log, with a clock in it, whichever way the run ends', async () => {
  // The one test that runs scripts/release.js itself. `--port 1` makes it
  // refuse — nothing is listening there — so it touches no git and no node,
  // and what is checked is that the refusal was still written down: a release
  // stops hours after the output explaining why has scrolled away.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'release-log-'));
  try {
    const code = await new Promise((resolve) => {
      const child = spawn('node', ['scripts/release.js', '--port', '1', '--log', dir], {
        cwd: path.join(import.meta.dirname, '..'),
        stdio: 'ignore',
      });
      child.once('error', () => resolve(-1));
      child.once('exit', resolve);
    });
    assert.equal(code, 1, 'with nothing on that port it refuses, and says so with an exit code');
    const written = await readdir(dir);
    assert.ok(written.includes('last.log'), 'last.log is the fixed name to open');
    assert.ok(
      written.some((name) => /^release-.*\.log$/.test(name)),
      'and a timestamped copy, so a re-run does not erase the evidence',
    );
    const text = await readFile(path.join(dir, 'last.log'), 'utf8');
    assert.ok(text.trim().length > 0, 'an empty log is the thing this exists to prevent');
    assert.match(text, /^\[\d\d:\d\d:\d\d \+\d\d:\d\d] /m, 'every line carries the time of day and the time since the start');
    assert.match(text, /total \d/, 'and the run says what it cost in all');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
