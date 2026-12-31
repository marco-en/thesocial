// What `npm run release` does, and what stops it (scripts/lib/release.js).
//
// A release command is run a handful of times a year, by hand, and the half of
// it that reaches Freenet cannot be withdrawn from an address that cannot be
// replaced (docs/FREENET.md §7.1). So the order it does things in, and every
// refusal, is checked here — with no node, no browser, no push and no publish
// anywhere near it: `release()` takes everything that touches the machine as
// `io`, and these tests hand it fakes and read back what it tried to run.
//
// The thing most of these assert is not that a step happened but that one did
// *not*: a run stopped by a failing test must have committed nothing, pushed
// nothing and published nothing, and the only way to be sure of that is to
// look at the list of commands.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { buildIdOf, failingSteps, firstRefusal, githubRepo, plan, release } from '../scripts/lib/release.js';

/**
 * An `io` that records instead of acting.
 *
 * `fail(cmdline, nth)` decides which commands fail, and `nth` is what makes the
 * browser suite's one retry testable: the same command line, failing the first
 * time and not the second.
 */
function fakeIo({
  branch = 'main',
  dirty = '',
  ahead = 1,
  behind = 0,
  nodeUp = true,
  onPath = true,
  keys = [],
  freenetBehind = 'serving 315ca55, 1 commit(s) behind this one.',
  recordChanged = true,
  buildId = 'beef01',
  liveBuilds = ['dead00'],
  fail = () => false,
  inProgress = null,
  // null: GitHub cannot be asked at all (the fallback path). Otherwise the
  // runs its API would answer with.
  runs = [{ head_sha: 'abc1234head', status: 'completed', conclusion: 'success', name: 'Deploy to Cloudflare' }],
} = {}) {
  const ran = [];
  const said = [];
  const counts = new Map();
  let fetched = 0;
  const git = async (...args) => {
    const line = args.join(' ');
    if (line === 'rev-parse --abbrev-ref HEAD') return `${branch}\n`;
    if (line === 'status --porcelain') return dirty;
    if (line === 'rev-parse --abbrev-ref --symbolic-full-name @{upstream}') return `origin/${branch}\n`;
    if (line === `fetch origin ${branch}`) return '';
    if (line === `rev-list --left-right --count HEAD...origin/${branch}`) return `${ahead}\t${behind}\n`;
    if (line === 'remote get-url origin') return 'git@github.com:marco-en/thesocial.git\n';
    if (line === 'status --porcelain freenet/releases.json') return recordChanged ? ' M freenet/releases.json\n' : '';
    if (line === 'rev-parse --short HEAD') return 'abc1234\n';
    if (line === 'rev-parse HEAD') return 'abc1234head\n';
    ran.push(`git ${line}`);
    return '';
  };
  let clock = 0;
  return {
    ran,
    said,
    say: (line) => said.push(line),
    git,
    runLive: async (cmd, args) => {
      const line = `${cmd} ${args.join(' ')}`;
      const nth = (counts.get(line) ?? 0) + 1;
      counts.set(line, nth);
      ran.push(line);
      const bad = fail(line, nth);
      // `fail` may answer a list of step names, which is what a browser run
      // prints as `✘ <name>` and what the retry is judged on.
      const names = Array.isArray(bad) ? bad : [];
      return { ok: !bad, out: names.map((n) => `✘ ${n}`).join('\n') };
    },
    onPath: async () => onPath,
    nodeAnswering: async () => nodeUp,
    keyCopies: async () => keys,
    freenetBehind: async () => freenetBehind,
    inProgress: async () => inProgress,
    fetchJson: runs === null ? undefined : async () => ({ workflow_runs: runs }),
    fetchText: async () => {
      const id = liveBuilds[Math.min(fetched, liveBuilds.length - 1)];
      fetched += 1;
      return id === null ? null : `const BUILD = "${id}";\n`;
    },
    readFile: async () => `const BUILD = "${buildId}";\n`,
    sleep: async () => {},
    now: () => (clock += 5_000),
  };
}

const DIRTY = ' M src/net/network.js\n';
const ok = { message: 'a change', edgeTries: 3, liveBuilds: ['dead00', 'beef01'] };
const run = (overrides = {}, options = {}) => {
  const io = fakeIo({ dirty: DIRTY, liveBuilds: ok.liveBuilds, ...overrides });
  return release(io, { message: ok.message, edgeTries: ok.edgeTries, ...options }).then((result) => ({ ...result, io }));
};

// --- what each step cost ---------------------------------------------------

test('every step it ran reports how long it took, in order', async () => {
  const { done, timings, io } = await run();
  assert.deepEqual(
    timings.map(({ step }) => step),
    done,
  );
  assert.ok(
    timings.every(({ ms }) => ms > 0),
    `a step with no time in it: ${JSON.stringify(timings)}`,
  );
  // And in the log, under the step it belongs to rather than in a table at the
  // end: a log is read from the step that looks wrong, not from the bottom.
  const header = io.said.findIndex((line) => line.includes('── test:browser'));
  assert.match(io.said[header + 1], /^ *took \d+s$/);
});

test('the step it stopped at is timed too: that is the one being asked about', async () => {
  const { done, timings, stopped } = await run({ fail: (line) => line === 'npm run build' });
  assert.equal(stopped.step, 'build');
  assert.deepEqual(done, ['test', 'test:browser']);
  assert.deepEqual(
    timings.map(({ step }) => step),
    ['test', 'test:browser', 'build'],
  );
});

test('a release that refuses before any step has nothing to time', async () => {
  const { timings } = await run({ nodeUp: false });
  assert.deepEqual(timings, []);
});

// --- the order ------------------------------------------------------------

test('a whole release runs in the one order the two deployments allow', async () => {
  const { done, stopped, io } = await run();
  assert.equal(stopped, null);
  assert.deepEqual(done, ['test', 'test:browser', 'build', 'commit', 'push', 'edge', 'freenet', 'record']);
  // The commands themselves, which is where the order actually matters: tests
  // before the commit, the push before Freenet is touched at all.
  assert.deepEqual(io.ran, [
    'npm test',
    'npm run test:browser',
    'npm run build',
    'git add -A',
    'git commit -m a change',
    'git push origin main',
    'node scripts/freenet-release.js --no-test',
    'git add freenet/releases.json',
    'git commit -m freenet: release abc1234',
    'git push origin main',
  ]);
});

test('the plan says the same thing before anything has run', () => {
  const steps = plan({ test: true, browserTests: true, waitEdge: true, dirty: true, message: 'x', remote: 'origin', branch: 'main', site: 'https://s' });
  assert.deepEqual(
    steps.map(([id]) => id),
    ['test', 'test:browser', 'build', 'commit', 'push', 'edge', 'freenet', 'record'],
  );
});

// --- stopping -------------------------------------------------------------

test('a failing unit test stops the release before anything is committed', async () => {
  const { done, stopped, io } = await run({ fail: (line) => line === 'npm test' });
  assert.equal(stopped.step, 'test');
  assert.deepEqual(done, []);
  assert.deepEqual(io.ran, ['npm test'], 'nothing after the tests should have been attempted');
  assert.match(stopped.remedy, /Nothing was committed, pushed or published/);
});

test('a failing unit test is never retried, however flaky it looks', async () => {
  // The release this script was written for was stopped by a flaky unit test,
  // and a retry would have published and left the race in the suite.
  const { io } = await run({ fail: (line) => line === 'npm test' });
  assert.equal(io.ran.filter((line) => line === 'npm test').length, 1);
});

test('the browser suite gets exactly one more chance, and a flake does not stop the release', async () => {
  const { done, stopped, io } = await run({ fail: (line, nth) => line === 'npm run test:browser' && nth === 1 });
  assert.equal(stopped, null);
  assert.equal(io.ran.filter((line) => line === 'npm run test:browser').length, 2);
  assert.deepEqual(done, ['test', 'test:browser', 'build', 'commit', 'push', 'edge', 'freenet', 'record']);
});

test('a browser suite that fails twice is a break, and stops the release', async () => {
  const { done, stopped, io } = await run({ fail: (line) => line === 'npm run test:browser' });
  assert.equal(stopped.step, 'test:browser');
  assert.deepEqual(done, ['test']);
  assert.ok(!io.ran.some((line) => line.startsWith('git commit')), 'nothing should have been committed');
});

test('--no-retry makes one failed browser run a failure', async () => {
  const { stopped, io } = await run({ fail: (line, nth) => line === 'npm run test:browser' && nth === 1 }, { retry: false });
  assert.equal(stopped.step, 'test:browser');
  assert.equal(io.ran.filter((line) => line === 'npm run test:browser').length, 1);
});

test('a failing build stops it, after the tests and before the commit', async () => {
  const { done, stopped, io } = await run({ fail: (line) => line === 'npm run build' });
  assert.equal(stopped.step, 'build');
  assert.deepEqual(done, ['test', 'test:browser']);
  assert.ok(!io.ran.some((line) => line.startsWith('git ')), 'git should not have been touched');
});

test('a failed push leaves Freenet alone', async () => {
  const { stopped, io } = await run({ fail: (line) => line.startsWith('git push') });
  assert.equal(stopped.step, 'push');
  assert.ok(!io.ran.some((line) => line.includes('freenet-release')), 'the Freenet half must not run on a failed push');
});

// --- the edge, which is how this notices CI went red ------------------------

test('a failed deploy workflow stops the release before Freenet', async () => {
  const { done, stopped, io } = await run({
    runs: [{ head_sha: 'abc1234head', status: 'completed', conclusion: 'failure', name: 'Deploy to Cloudflare' }],
  });
  assert.equal(stopped.step, 'edge');
  assert.deepEqual(done, ['test', 'test:browser', 'build', 'commit', 'push']);
  assert.ok(!io.ran.some((line) => line.includes('freenet-release')), 'publishing a version the web does not have is the thing to avoid');
  assert.match(stopped.remedy, /--freenet-only/, 'it should say how to resume');
});

test('a successful workflow is enough, even when the edge keeps the same build id', async () => {
  // The id the runner builds is not the id built here — measured, the same
  // commit gave 179f9ac3209f locally and d208fab36d2f from CI — and a change
  // that ships no new bytes keeps the id anyway. Neither is a failed deploy.
  const { done, stopped, io } = await run({ buildId: 'cafe11', liveBuilds: ['dead00'], edgeTries: 2 });
  assert.equal(stopped, null);
  assert.ok(done.includes('freenet'), 'the release must go on once the workflow has succeeded');
  assert.match(io.said.join('\n'), /conclusion|success|still serves/);
});

test('with no GitHub to ask, it falls back to the edge and stops if nothing changes', async () => {
  const { done, stopped, io } = await run({ runs: null, liveBuilds: ['dead00'], edgeTries: 2 });
  assert.equal(stopped.step, 'edge');
  assert.deepEqual(done, ['test', 'test:browser', 'build', 'commit', 'push']);
  assert.ok(!io.ran.some((line) => line.includes('freenet-release')));
  assert.match(io.said.join('\n'), /watching the edge/);
});

test('with no GitHub to ask, a changed build is accepted', async () => {
  const { stopped, done } = await run({ runs: null, liveBuilds: ['dead00', 'beef01'], edgeTries: 3 });
  assert.equal(stopped, null);
  assert.ok(done.includes('freenet'));
});

test('a GitHub remote is recognised in either URL shape', () => {
  assert.equal(githubRepo('git@github.com:marco-en/thesocial.git'), 'marco-en/thesocial');
  assert.equal(githubRepo('https://github.com/marco-en/thesocial'), 'marco-en/thesocial');
  assert.equal(githubRepo('https://gitlab.com/x/y.git'), null);
  assert.equal(githubRepo(null), null);
});

test('a build with no id in it stops rather than skipping the wait silently', async () => {
  const io = fakeIo({ dirty: DIRTY });
  io.readFile = async () => 'nothing like a build id here';
  const { stopped } = await release(io, { message: 'a change' });
  assert.equal(stopped.step, 'build');
  assert.match(stopped.remedy, /--no-wait-edge/);
});

// --- refusals, all of them before the tests ---------------------------------

test('a dirty tree with nothing to call the commit is refused before a single command runs', async () => {
  const { done, stopped, io } = await run({}, { message: null });
  assert.equal(stopped.step, 'preflight');
  assert.match(stopped.remedy, /-m "what changed"/);
  assert.deepEqual(done, []);
  assert.deepEqual(io.ran, [], 'not even the tests should have been started');
});

test('a checkout behind its remote is refused, because releasing it would deploy a tree missing commits', async () => {
  const { stopped } = await run({ ahead: 0, behind: 2 });
  assert.equal(stopped.step, 'preflight');
  assert.match(stopped.reason, /2 commit\(s\) this checkout does not/);
  assert.match(stopped.remedy, /Pull first/);
});

test('another branch is refused by name', async () => {
  const { stopped } = await run({ branch: 'a-spike' });
  assert.match(stopped.reason, /On branch a-spike/);
  assert.match(stopped.remedy, /--branch a-spike/);
});

test('a half-finished merge is not a version of anything', async () => {
  const { stopped } = await run({ inProgress: 'merge' });
  assert.match(stopped.reason, /merge is in progress/);
});

test('a node that is not running is found out before the tests, not after the push', async () => {
  const { stopped, io } = await run({ nodeUp: false });
  assert.equal(stopped.step, 'preflight');
  assert.match(stopped.reason, /Nothing is answering on port 7509/);
  assert.match(stopped.remedy, /--web-only/);
  assert.deepEqual(io.ran, [], 'the whole point of asking now is that nothing has happened yet');
});

test('a missing freenet toolchain is refused the same way', async () => {
  const { stopped } = await run({ onPath: false });
  assert.match(stopped.reason, /not on PATH/);
  assert.match(stopped.remedy, /--web-only/);
});

test('a signing key where git can see it stops everything', async () => {
  const { stopped, io } = await run({ keys: ['freenet/keys/the-social.toml'] });
  assert.equal(stopped.step, 'preflight');
  assert.match(stopped.reason, /freenet\/keys\/the-social\.toml/);
  assert.match(stopped.remedy, /no revoking/);
  assert.deepEqual(io.ran, []);
});

test('nothing to release is said rather than done', async () => {
  const { stopped } = await run({ dirty: '', ahead: 0, behind: 0, freenetBehind: null }, { message: null });
  assert.equal(stopped.step, 'preflight');
  assert.match(stopped.reason, /Nothing to release/);
});

test('the two halves cannot be asked for at once', () => {
  const refusal = firstRefusal({ branch: 'main' }, { webOnly: true, freenetOnly: true, branch: 'main' });
  assert.match(refusal.reason, /opposite halves/);
});

// --- the halves -------------------------------------------------------------

test('--web-only pushes and stops, without asking anything of a node', async () => {
  const { done, stopped, io } = await run({ nodeUp: false, onPath: false }, { webOnly: true });
  assert.equal(stopped, null);
  assert.deepEqual(done, ['test', 'test:browser', 'build', 'commit', 'push', 'edge']);
  assert.ok(!io.ran.some((line) => line.includes('freenet-release')));
});

test('--freenet-only publishes a commit already pushed, and runs no tests of its own', async () => {
  const { done, stopped, io } = await run({ dirty: '', ahead: 0, behind: 0 }, { freenetOnly: true, message: null });
  assert.equal(stopped, null);
  assert.deepEqual(done, ['freenet', 'record']);
  assert.deepEqual(io.ran, [
    'node scripts/freenet-release.js --no-test',
    'git add freenet/releases.json',
    'git commit -m freenet: release abc1234',
    'git push origin main',
  ]);
});

test('--freenet-only refuses a dirty tree, since it publishes what the remote has', async () => {
  const { stopped } = await run({}, { freenetOnly: true });
  assert.equal(stopped.step, 'preflight');
  assert.match(stopped.reason, /--freenet-only publishes the commit the remote has/);
});

test('a release with no new record to commit does not make an empty commit', async () => {
  const { done, stopped, io } = await run({ recordChanged: false });
  assert.equal(stopped, null);
  assert.ok(done.includes('record'));
  assert.ok(!io.ran.includes('git add freenet/releases.json'));
});

test('the port and key reach the Freenet half', async () => {
  const { io } = await run({}, { port: 7599, key: 'a-test-key' });
  assert.ok(io.ran.includes('node scripts/freenet-release.js --no-test --port 7599 --key a-test-key'));
});

// --- --check ----------------------------------------------------------------

test('--check prints the plan and changes nothing', async () => {
  const { done, stopped, io, checked } = await run({}, { check: true });
  assert.equal(stopped, null);
  assert.equal(checked, true);
  assert.deepEqual(done, []);
  assert.deepEqual(io.ran, []);
  const printed = io.said.join('\n');
  assert.match(printed, /npm run test:browser/);
  assert.match(printed, /1 commit\(s\) ahead of origin\/main/);
});

test('--check answers "can I release?" before there is a commit message', async () => {
  // The two refusals that are about what to type, rather than about whether a
  // release is safe, do not stop a check: being told to pass -m is the answer,
  // not an error.
  const { stopped, io } = await run({}, { check: true, message: null });
  assert.equal(stopped, null);
  assert.match(io.said.join('\n'), /needs -m/);
});

test('--check still reports what would make a release unsafe', async () => {
  const { stopped } = await run({ nodeUp: false }, { check: true, message: null });
  assert.equal(stopped.step, 'preflight');
  assert.match(stopped.reason, /Nothing is answering/);
});

test('a browser run that fails at a different step each time is a flake, not a break', async () => {
  // Measured on a real release: 90/91 then 113/114, two unrelated steps. The
  // old rule called that "not the usual flake" and stopped the release.
  const { done, stopped, io } = await run({
    fail: (line, nth) =>
      line === 'npm run test:browser' &&
      (nth === 1 ? ["alice's next post from the new device continues her log at bob, at once"] : ['the held-back build is taken by the next load']),
  });
  assert.equal(stopped, null, 'nothing was reproducible, so the release should go on');
  assert.deepEqual(done, ['test', 'test:browser', 'build', 'commit', 'push', 'edge', 'freenet', 'record']);
  assert.match(io.said.join('\n'), /different step/);
  assert.match(io.said.join('\n'), /No step failed in both runs/);
});

test('the same step failing twice stops the release, and is named', async () => {
  const { done, stopped, io } = await run({
    fail: (line) => line === 'npm run test:browser' && ['the reply button on a feed card opens the composer'],
  });
  assert.equal(stopped.step, 'test:browser');
  assert.match(stopped.reason, /same step failed both times/);
  assert.match(stopped.reason, /the reply button on a feed card opens the composer/);
  assert.deepEqual(done, ['test']);
  assert.ok(!io.ran.some((line) => line.startsWith('git commit')));
});

test('a browser run that fails twice without naming a step is not treated as a flake', async () => {
  // A crash, a missing Chrome, a port already taken: the suite did not lose a
  // step, so there is nothing to compare and nothing to excuse.
  const { stopped } = await run({ fail: (line) => line === 'npm run test:browser' });
  assert.equal(stopped.step, 'test:browser');
  assert.match(stopped.reason, /without naming a step/);
});

test('overlapping failures stop it even when each run lost other steps too', async () => {
  const { stopped } = await run({
    fail: (line, nth) => line === 'npm run test:browser' && (nth === 1 ? ['one flake', 'the real one'] : ['the real one', 'another flake']),
  });
  assert.equal(stopped.step, 'test:browser');
  assert.match(stopped.reason, /the real one/);
  assert.ok(!/one flake/.test(stopped.reason), 'only what failed both times is the defect');
});

// --- the log --------------------------------------------------------------

test('the real program writes its log whichever way the run ends', async () => {
  // The one thing here that exercises scripts/release.js itself rather than
  // the sequence: `--check` touches nothing, so this can run the real command
  // against this very checkout. What it is for is that a release stops hours
  // after the output that explains why has scrolled away — so the log existing
  // is the part worth a test, not what is in it.
  const dir = await mkdtemp(path.join(os.tmpdir(), 'release-log-'));
  try {
    const code = await new Promise((resolve) => {
      const child = spawn('node', ['scripts/release.js', '--check', '--no-fetch', '--log', dir], {
        cwd: path.join(import.meta.dirname, '..'),
        stdio: 'ignore',
      });
      child.once('error', () => resolve(-1));
      child.once('exit', resolve);
    });
    assert.ok(code === 0 || code === 1, `--check should finish, not crash (exited ${code})`);
    const written = await readdir(dir);
    assert.ok(written.includes('last.log'), 'last.log is the fixed name to open');
    assert.ok(
      written.some((name) => /^release-.*\.log$/.test(name)),
      'and a timestamped copy, so a re-run does not erase the evidence',
    );
    const text = await readFile(path.join(dir, 'last.log'), 'utf8');
    assert.ok(text.trim().length > 0, 'an empty log is the thing this exists to prevent');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --- the build id -------------------------------------------------------------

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

test('the build id is read the way the workflow reads it', () => {
  assert.equal(buildIdOf('const BUILD = "0f1e2d";\nself.addEventListener…'), '0f1e2d');
  assert.equal(buildIdOf('const BUILD = "";'), null);
  assert.equal(buildIdOf(null), null);
  assert.equal(buildIdOf('const OTHER = "0f1e2d";'), null);
});
