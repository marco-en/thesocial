// The decisions a Freenet release makes (scripts/lib/freenet-release.js).
//
// A release is run a few times a year, by hand, from a machine that holds a
// signing key no one can replace (docs/FREENET.md §7.1). The commands around
// it — `fdev`, a node, a build — cannot be run here, and test/e2e/freenet-release.js
// runs them for real. What is left is what the program decides, and every one
// of those decisions exists because getting it wrong is not recoverable:
// publishing the web build to a container that can never reach its node,
// publishing a rebuilt rendezvous contract and moving every room away from the
// people in it, reporting a release the node is not yet serving, or shipping a
// copy of the signing key in the repository.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import {
  addressOf,
  buildProblems,
  commitUrl,
  containerUrl,
  countsFrom,
  hashOf,
  httpBaseFrom,
  keyCopiesIn,
  lastRecord,
  pushedState,
  readRecords,
  remoteState,
  roomsWouldMove,
  versionOf,
  waitUntilServed,
  writeRecords,
} from '../scripts/lib/freenet-release.js';

/** A throwaway directory, removed whatever the test does. */
async function inTemp(body) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'release-test-'));
  try {
    return await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** A directory that passes for a Freenet build, so a test can break one thing in it. */
async function freenetBuild(dir, { html = '<!doctype html><title>The Social</title>' } = {}) {
  await writeFile(path.join(dir, 'index.html'), html);
  await writeFile(path.join(dir, 'store.wasm'), 'wasm');
  await writeFile(path.join(dir, 'rendezvous.wasm'), 'wasm');
}

test('the address of a key is read from what fdev lists', () => {
  const listing = ['dbg-store  HbkwKUy7sRSUdrXoZXU6chhNA44mYGFAUCypXactPrze', 'the-social  AsvLXSe6AvSRCd3xr72NMDxNLmTA7tYxAv583ScaoDMr', ''].join(
    '\n',
  );
  assert.equal(addressOf(listing, 'the-social'), 'AsvLXSe6AvSRCd3xr72NMDxNLmTA7tYxAv583ScaoDMr');
  assert.equal(addressOf(listing, 'dbg-store'), 'HbkwKUy7sRSUdrXoZXU6chhNA44mYGFAUCypXactPrze');
  // A name that is a prefix of another is not that other one: `--key social`
  // must not publish to the-social's address.
  assert.equal(addressOf(listing, 'social'), null);
  assert.equal(addressOf('No website keys found.', 'the-social'), null);
  assert.equal(addressOf('', 'the-social'), null);
  // A key file fdev cannot read is listed as well, and has no address: the
  // second word is not one. Found by pointing --verify-key at a file that was
  // not a key, which then reported that it signs for `(invalid`.
  assert.equal(addressOf('backup  (invalid key file)', 'backup'), null);
});

test('the version is read from what the publish reports', () => {
  assert.equal(versionOf('Publishing website as contract Asv… (version 1798698964)\nWebsite published successfully!'), 1798698964);
  assert.equal(versionOf('Website updated successfully!'), null);
});

test('a node URL says where the node serves its files', () => {
  assert.equal(httpBaseFrom('ws://127.0.0.1:7509/v1/contract/command?encodingProtocol=native'), 'http://127.0.0.1:7509');
  // A node reached over the public internet puts a secret in the path, and the
  // files it serves are under the same prefix.
  assert.equal(httpBaseFrom('wss://node.example:443/sEcReT/v1/contract/command?encodingProtocol=native'), 'https://node.example/sEcReT');
  assert.equal(httpBaseFrom('ws://host:1234/a/b/v1/contract/command'), 'http://host:1234/a/b');
  // Anything else throws rather than being guessed at: publishing to the wrong
  // node is harmless, but checking the wrong one would report a release that
  // never happened.
  assert.throws(() => httpBaseFrom('http://127.0.0.1:7509/v1/contract/command'), /not a WebSocket URL/);
  assert.throws(() => httpBaseFrom('ws://127.0.0.1:7509/'), /v1\/contract\/command/);
  assert.throws(() => httpBaseFrom('not a url'));
  assert.equal(containerUrl('http://127.0.0.1:7509', 'Asv'), 'http://127.0.0.1:7509/v1/contract/web/Asv/');
});

test('what is released is what the remote has, and anything else is named', () => {
  assert.equal(pushedState({ ahead: 0, behind: 0 }), 'same');
  // A commit only this machine has: the record would name something nobody can
  // look up, and the web deploy — which is a push — would be another version.
  assert.equal(pushedState({ ahead: 2, behind: 0 }), 'unpushed');
  // And this way round, publishing would put an older build on Freenet than the
  // one that went to the web.
  assert.equal(pushedState({ ahead: 0, behind: 3 }), 'behind');
  assert.equal(pushedState({ ahead: 1, behind: 1 }), 'diverged');
});

test('how far apart they are is read from git, or not read at all', () => {
  assert.deepEqual(countsFrom('2\t0\n'), { ahead: 2, behind: 0 });
  assert.deepEqual(countsFrom('0 0'), { ahead: 0, behind: 0 });
  // git said nothing it understands — no upstream, no repository, no git. That
  // is not "they agree": it is no answer, and the caller treats it as one.
  assert.equal(countsFrom(''), null);
  assert.equal(countsFrom('fatal: no upstream configured'), null);
});

test('a release records a commit that can be read, where the host is known', () => {
  const commit = '6343fa3';
  assert.equal(commitUrl('https://github.com/marco-en/thesocial.git', commit), `https://github.com/marco-en/thesocial/commit/${commit}`);
  assert.equal(commitUrl('git@github.com:marco-en/thesocial.git', commit), `https://github.com/marco-en/thesocial/commit/${commit}`);
  assert.equal(commitUrl('https://github.com/marco-en/thesocial', commit), `https://github.com/marco-en/thesocial/commit/${commit}`);
  // A host whose web layout is not known gets no link: an invented URL in a
  // release record is worse than none.
  assert.equal(commitUrl('git@gitlab.com:someone/repo.git', commit), null);
  assert.equal(commitUrl('/srv/git/repo.git', commit), null);
  assert.equal(commitUrl('https://github.com/marco-en/thesocial.git', ''), null);
});

/**
 * git, in a directory and in no configuration but this test's.
 *
 * The person's own `~/.gitconfig` is cut out deliberately: `init.defaultBranch`
 * is in it, and this file created a bare repository whose HEAD then said
 * `master` on a machine where it said `main`, so a push in the fixture failed
 * and the test read the result as a disagreement about branches. It passed
 * here and failed in CI. A test that makes repositories must make the same
 * ones everywhere.
 */
const run = promisify(execFile);
const gitRun = (dir, ...args) =>
  run('git', args, {
    cwd: dir,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'release test',
      GIT_AUTHOR_EMAIL: 'release@test',
      GIT_COMMITTER_NAME: 'release test',
      GIT_COMMITTER_EMAIL: 'release@test',
    },
  });

/**
 * Setting a repository up: anything git refuses here is the fixture being
 * wrong, and says so. It was not always this way, and the cost was a failure
 * that pointed at the code under test instead of at this file.
 */
const gitSetup = (dir) => async (...args) => (await gitRun(dir, ...args)).stdout;

/**
 * And git as the release gives it to `remoteState`: '' for anything it cannot
 * answer, so the real thing is driven against real repositories rather than
 * against a description of one.
 */
const gitIn = (dir) => async (...args) => {
  try {
    return (await gitRun(dir, ...args)).stdout;
  } catch {
    return '';
  }
};

/** A checkout of a bare "remote" on `main`, both thrown away afterwards. */
async function withClone(body) {
  await inTemp(async (dir) => {
    const origin = path.join(dir, 'origin.git');
    const work = path.join(dir, 'work');
    const setup = gitSetup(dir);
    await setup('init', '--quiet', '--bare', origin);
    // Not --initial-branch, which git learned in 2.28: this says the same
    // thing to every version, and without it the branch the clones check out
    // is whatever the machine's default is called.
    await setup('--git-dir', origin, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    await setup('clone', '--quiet', origin, work);
    const inWork = gitSetup(work);
    const commit = async (name) => {
      await writeFile(path.join(work, `${name}.txt`), name);
      await inWork('add', '-A');
      await inWork('commit', '--quiet', '-m', name);
    };
    await commit('one');
    await inWork('push', '--quiet', '-u', 'origin', 'HEAD:main');
    await inWork('branch', '--quiet', '--set-upstream-to', 'origin/main');
    return body({ dir, origin, work, git: gitIn(work), commit });
  });
}

test('a checkout that is the pushed commit is the one thing a release accepts', async () => {
  await withClone(async ({ git }) => {
    const where = await remoteState(git);
    assert.equal(where.state, 'same');
    assert.equal(where.upstream, 'origin/main');
    assert.equal(where.remote, 'origin');
    assert.equal(where.ahead, 0);
    assert.equal(where.behind, 0);
  });
});

test('a commit that was never pushed is seen as one', async () => {
  await withClone(async ({ git, commit }) => {
    await commit('two');
    const where = await remoteState(git);
    assert.equal(where.state, 'unpushed');
    assert.equal(where.ahead, 1);
  });
});

test('a remote that has moved on is seen as that, and not as agreement', async () => {
  await withClone(async ({ dir, origin, work, git, commit }) => {
    // Another clone pushes, the way a second machine or a merged pull request
    // does: this checkout is now behind what a Freenet release would publish.
    const elsewhere = path.join(dir, 'elsewhere');
    await gitSetup(dir)('clone', '--quiet', origin, elsewhere);
    const other = gitSetup(elsewhere);
    await writeFile(path.join(elsewhere, 'three.txt'), 'three');
    await other('add', '-A');
    await other('commit', '--quiet', '-m', 'three');
    await other('push', '--quiet', 'origin', 'HEAD:main');

    assert.equal((await remoteState(git, { fetch: false })).state, 'same', 'without a fetch it cannot know');
    const where = await remoteState(git);
    assert.equal(where.state, 'behind');
    assert.equal(where.behind, 1);

    await commit('four');
    assert.equal((await remoteState(git)).state, 'diverged');
  });
});

test('a checkout with no remote is no answer, not agreement', async () => {
  await inTemp(async (dir) => {
    const git = gitIn(dir);
    await git('init', '--quiet');
    assert.equal(await remoteState(git), null, 'a repository whose branch tracks nothing');
  });
  await inTemp(async (dir) => {
    assert.equal(await remoteState(gitIn(dir)), null, 'a directory that is not a repository at all');
  });
});

test('a Freenet build is recognised, and a web build is not', async () => {
  await inTemp(async (dir) => {
    await freenetBuild(dir);
    assert.deepEqual(await buildProblems(dir), []);
  });
});

test('a directory that is not a built site at all is one problem, not four', async () => {
  await inTemp(async (dir) => {
    const problems = await buildProblems(dir);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /no index\.html/);
  });
});

test('the web build is refused: its own CSP would refuse the node', async () => {
  await inTemp(async (dir) => {
    // What `npm run build` writes and `npm run build:freenet` deliberately does
    // not: inside a container it refuses the node's injected shim, and the app
    // then waits for ever on a store it cannot reach (docs/FREENET.md §10).
    await freenetBuild(dir, { html: `<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'self'"><title>x</title>` });
    await writeFile(path.join(dir, 'sw.js'), '// a service worker');
    const problems = await buildProblems(dir);
    assert.equal(problems.length, 2);
    assert.match(problems.join('\n'), /Content-Security-Policy/);
    assert.match(problems.join('\n'), /sw\.js/);
  });
});

test('a build without the two contracts is refused', async () => {
  await inTemp(async (dir) => {
    await writeFile(path.join(dir, 'index.html'), '<!doctype html>');
    const problems = await buildProblems(dir);
    assert.equal(problems.length, 2);
    assert.match(problems.join('\n'), /store\.wasm is missing/);
    assert.match(problems.join('\n'), /rendezvous\.wasm is missing/);
  });
});

test('a signing key anywhere git can see is found', async () => {
  await inTemp(async (dir) => {
    await mkdir(path.join(dir, 'freenet'), { recursive: true });
    await writeFile(path.join(dir, 'freenet', 'the-social.toml'), '[keys]\nsigning_key = "AAAA"\nverifying_key = "BBBB"\n');
    await writeFile(path.join(dir, 'notes.md'), 'the signing key is in the password manager\n');
    await writeFile(path.join(dir, 'package.json'), '{}\n');
    const files = ['freenet/the-social.toml', 'notes.md', 'package.json', 'gone.txt'];
    assert.deepEqual(await keyCopiesIn(dir, files), ['freenet/the-social.toml']);
  });
});

test('a key hiding under another name and extension is still found', async () => {
  await inTemp(async (dir) => {
    await writeFile(path.join(dir, 'backup.txt'), '  signing_key = "AAAA"\n');
    assert.deepEqual(await keyCopiesIn(dir, ['backup.txt']), ['backup.txt']);
    // Anything too big to be a key file is not read: a release must not stall
    // on a repository that happens to hold a large asset.
    await writeFile(path.join(dir, 'big.txt'), `signing_key = "AAAA"\n${'x'.repeat(200)}`);
    assert.deepEqual(await keyCopiesIn(dir, ['big.txt'], 100), []);
  });
});

test('a rebuilt rendezvous contract would move every room', async () => {
  const records = [
    { version: 1, rendezvous: 'aaaaaaaaaaaa' },
    { version: 2, rendezvous: 'aaaaaaaaaaaa' },
  ];
  assert.equal(roomsWouldMove(records, 'aaaaaaaaaaaa'), false);
  assert.equal(roomsWouldMove(records, 'bbbbbbbbbbbb'), true);
  // A first release has nothing to move anybody away from.
  assert.equal(roomsWouldMove([], 'bbbbbbbbbbbb'), false);
  // Neither has one whose predecessors predate the record keeping it.
  assert.equal(roomsWouldMove([{ version: 1 }], 'bbbbbbbbbbbb'), false);
  // The comparison is with the last release that recorded one, not the last
  // entry: an older release's hash is not what is live.
  assert.equal(roomsWouldMove([{ version: 1, rendezvous: 'aaaaaaaaaaaa' }, { version: 2 }], 'aaaaaaaaaaaa'), false);
});

test('the record of what is published survives a round trip', async () => {
  await inTemp(async (dir) => {
    await mkdir(path.join(dir, 'freenet'), { recursive: true });
    assert.deepEqual(await readRecords(dir), [], 'no record yet is not an error');
    assert.equal(lastRecord([]), null);

    const entry = { at: '2026-12-31T00:00:00.000Z', version: 1798698964, address: 'Asv', commit: '64dd511', rendezvous: 'aaaaaaaaaaaa' };
    await writeRecords(dir, [entry]);
    assert.deepEqual(await readRecords(dir), [entry]);
    assert.deepEqual(lastRecord(await readRecords(dir)), entry);
  });
});

test('a release record that is not a list of releases is an error, not an empty one', async () => {
  await inTemp(async (dir) => {
    await mkdir(path.join(dir, 'freenet'), { recursive: true });
    await writeFile(path.join(dir, 'freenet', 'releases.json'), '{"version":1}');
    await assert.rejects(() => readRecords(dir), /not a list of releases/);
  });
});

test('the release waits for the files, not for the contract', async () => {
  // The publish returns while the node is still serving the previous archive —
  // about 26 seconds of it, measured (docs/FREENET.md §7.2). A release that
  // stopped at the publish would report something that is not yet true.
  const asked = [];
  const result = await waitUntilServed({
    want: 'the new build',
    fetchServed: async () => {
      const answer = asked.length < 3 ? 'the old build' : 'the new build';
      asked.push(answer);
      return answer;
    },
    sleep: async () => {},
    everyMs: 0,
    onAttempt: () => {},
  });
  assert.equal(result.served, true);
  assert.equal(result.attempt, 4);
  assert.deepEqual(asked, ['the old build', 'the old build', 'the old build', 'the new build']);
});

test('a node that never serves the build gives up instead of hanging', async () => {
  let asks = 0;
  const attempts = [];
  const result = await waitUntilServed({
    want: 'the new build',
    // null is a node that is not answering, which is not the same as one
    // answering with the wrong build — and neither of them is a match.
    fetchServed: async () => (++asks % 2 ? null : 'the old build'),
    sleep: async () => {},
    everyMs: 0,
    tries: 5,
    onAttempt: (a) => attempts.push(a.attempt),
  });
  assert.equal(result.served, false);
  assert.equal(asks, 5);
  assert.deepEqual(attempts, [1, 2, 3, 4, 5]);
});

test('a build is named by the bytes it is, so two builds are two names', () => {
  assert.equal(hashOf('a'), hashOf('a'));
  assert.notEqual(hashOf('a'), hashOf('b'));
  assert.equal(hashOf('a').length, 12);
  assert.equal(hashOf('a', 64).length, 64);
});
