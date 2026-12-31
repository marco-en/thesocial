// Publish the Freenet build of the app, or say what is published.
//
//   npm run release:freenet                   publish the pushed commit: test,
//                                             build, publish, wait until the node
//                                             serves it, record it
//   npm run release:freenet -- --pull         the same, taking the pushed commit
//                                             from the remote first
//   npm run release:freenet -- --check        what is live now, and what this
//                                             checkout would publish — writes nothing
//   npm run release:freenet -- --verify-key ~/…/the-social.toml
//                                             whether a backup of the signing key
//                                             still signs for this address
//   npm run release:freenet -- --dist dist-freenet-previous --no-build --no-test
//                                             a rollback (docs/FREENET.md §7.4)
//
//   --key NAME     the website key to publish under (default: the-social)
//   --port N       the local node's API port (default: 7509)
//   --node-url URL publish through a node that is not this machine's (§7.5)
//   --dist DIR     what to publish (default: dist-freenet)
//   --root DIR     the checkout to release: its git state, its release record,
//                  its rollback copies (default: this repository)
//   --no-test      do not run `npm test` first
//   --no-build     publish `--dist` as it stands
//   --pull         fast-forward to the pushed commit first, then release that
//   --no-fetch     do not ask the remote what it has
//   --allow-unpushed  release a commit the remote does not have
//   --allow-dirty  release from a working tree with uncommitted changes
//   --move-rooms   release a rebuilt rendezvous contract, moving every room
//
// This is the Freenet half of docs/DEPLOY.md, and it is a program rather than a
// list of commands for one reason: it cannot run in CI. Publishing needs a
// running node and the signing key, and the key is exactly the thing that must
// not live in a CI secret — lose control of it and the address is gone, because
// there is no revoking and no moving (docs/FREENET.md §7.1, §8). So the release
// happens on a machine that holds the key, which means the checks the web
// pipeline gets from a workflow file have to live here instead.
//
// What it refuses to do, each because the mistake has no undo:
//   · publish anything but the commit the remote has — the web deploy is a push
//     (DEPLOY.md), so this is what keeps the two deployments comparable, and
//     what makes the release record a commit anybody can look up
//   · publish from a tree whose commit would not identify the build
//   · publish a directory that is not a Freenet build (a web build's CSP makes
//     a container page that can never reach its node)
//   · publish a rebuilt rendezvous contract, which moves every room
//   · run at all while a copy of a signing key is anywhere git can see it
//   · create a key, ever: `fdev website init` is a thing to do deliberately,
//     once, knowing that what it writes is the only copy there will be

import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_KEY,
  DEFAULT_PORT,
  RECORDS,
  addressOf,
  buildProblems,
  commitUrl,
  containerUrl,
  hashOf,
  httpBaseFrom,
  keyCopiesIn,
  lastRecord,
  readRecords,
  remoteState,
  roomsWouldMove,
  versionOf,
  waitUntilServed,
  writeRecords,
} from './lib/freenet-release.js';

/**
 * The checkout: where the release record and the rollback copies live, and what
 * git is asked about. `--root` moves it, which is what
 * test/e2e/freenet-release.js runs the real program against rather than a
 * rehearsal of it — a release that wrote into the repository while being
 * tested would be a release nobody dared test.
 */
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The build that was published last, and the one before it: the rollback pair (§7.4). */
const PUBLISHED = 'dist-freenet-published';
const PREVIOUS = 'dist-freenet-previous';
/** `fdev` is installed beside the toolchain, which a login shell has on PATH and this may not. */
const ENV = { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (line = '') => console.log(line);

/** Stop, with a reason and what to do about it. Nothing has been published at any point this is called. */
function refuse(reason, remedy) {
  console.error(`\n${reason}`);
  if (remedy) console.error(`\n${remedy}`);
  process.exit(1);
}

/** Run a command and return its output; the caller decides what a failure means. */
const run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ENV, cwd: REPO, ...opts });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}:\n${out}`))));
  });

/** The same, for the steps whose own output is the thing to watch (the tests, the build). */
const runLive = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env: ENV, cwd: REPO });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
  });

const onPath = (cmd) =>
  run('sh', ['-c', `command -v ${cmd}`])
    .then(() => true)
    .catch(() => false);

/** What the node is serving at `url`, or null if it is not answering or has nothing there. */
async function served(url) {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

function options(argv) {
  const flag = (name) => argv.includes(name);
  const value = (name, fallback = null) => {
    const at = argv.indexOf(name);
    return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
  };
  const nodeUrl = value('--node-url');
  if (nodeUrl && (flag('--port') || flag('--address'))) refuse('--node-url cannot be combined with --port: it already names the node.');
  const port = Number(value('--port', String(DEFAULT_PORT)));
  if (!Number.isInteger(port) || port <= 0) refuse(`--port wants a port number, not ${value('--port')}.`);
  return {
    root: path.resolve(value('--root', REPO)),
    key: value('--key', process.env.FREENET_SITE_KEY || DEFAULT_KEY),
    port,
    nodeUrl,
    dist: value('--dist', 'dist-freenet'),
    build: !flag('--no-build'),
    test: !flag('--no-test'),
    allowDirty: flag('--allow-dirty'),
    allowUnpushed: flag('--allow-unpushed'),
    fetch: !flag('--no-fetch'),
    pull: flag('--pull'),
    moveRooms: flag('--move-rooms'),
    check: flag('--check'),
    verifyKey: value('--verify-key'),
  };
}

/** The commit this build would be identified by, and whether the tree is clean. */
async function tree(root) {
  const commit = (await git(root, 'rev-parse', '--short', 'HEAD')).trim();
  const dirty = (await git(root, 'status', '--porcelain')).trim();
  return { commit, dirty: dirty !== '', changed: dirty.split('\n').filter(Boolean).length };
}

/** git, in the checkout being released, with a failure read as "git cannot answer that". */
const git = (root, ...args) => run('git', args, { cwd: root }).catch(() => '');

/** What the remote has, and whether this checkout is it (remoteState, tested there). */
const pushed = (root, { fetch: doFetch }) => remoteState((...args) => git(root, ...args), { fetch: doFetch });

/** Everything git can see, which is everything a push could publish. */
async function visibleFiles(root) {
  const tracked = await run('git', ['ls-files'], { cwd: root }).catch(() => '');
  const untracked = await run('git', ['ls-files', '-o', '--exclude-standard'], { cwd: root }).catch(() => '');
  return [...tracked.split('\n'), ...untracked.split('\n')].map((f) => f.trim()).filter(Boolean);
}

/**
 * Whether a backup of the signing key still signs for the site, without
 * installing it anywhere.
 *
 * Measured, not assumed: the file is copied into a throwaway HOME — which is
 * the only thing that moves where `fdev` keeps keys, since CONFIG_DIR and
 * XDG_CONFIG_HOME do not — and `fdev website list` is asked what address it
 * signs for there. Under a name of this tool's choosing, because the file's
 * name is a local handle and not part of the address.
 *
 * So this answers the question a password manager cannot: not "is there a
 * backup" but "would that backup update this site".
 */
async function verifyKey(file, { key }) {
  const there = await stat(file)
    .then((s) => s.isFile())
    .catch(() => false);
  if (!there) refuse(`There is no file at ${file}.`, 'Give --verify-key the path of a backup of the key, not of the key directory.');

  const home = await mkdtemp(path.join(os.tmpdir(), 'freenet-key-check-'));
  try {
    // Both of the places fdev looks, since which one it is differs by platform
    // and this has to be right on a machine it was not developed on.
    for (const dir of ['Library/Application Support/freenet/website-keys', '.config/freenet/website-keys']) {
      await mkdir(path.join(home, dir), { recursive: true });
      await cp(file, path.join(home, dir, 'backup.toml'));
    }
    const listing = await run('fdev', ['website', 'list'], { env: { ...ENV, HOME: home } }).catch(() => '');
    const restored = addressOf(listing, 'backup');
    const live = addressOf(await run('fdev', ['website', 'list']).catch(() => ''), key);

    say(`backup     ${file}`);
    if (!restored) {
      say('signs for  nothing — fdev does not read this as a signing key');
      return 1;
    }
    say(`signs for  ${restored}`);
    if (!live) {
      say(`\nThere is no key named ${key} on this machine to compare it with. If ${restored}`);
      say('is the address of the site, this backup can update it.');
      return 0;
    }
    say(`in use     ${live}  (${key})`);
    if (restored !== live) {
      say('\nDIFFERENT. This backup is of another key: it cannot update this site.');
      return 1;
    }
    say('\nThe same address: this backup can update the site on a machine that has never seen it.');
    return 0;
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => {});
  }
}

/** What is live, what this checkout would publish, and whether they are the same. */
async function check({ key, httpBase, dist, root, fetch }) {
  const listing = await run('fdev', ['website', 'list']).catch(() => '');
  const address = addressOf(listing, key);
  say(`key        ${key}${address ? '' : '  — not on this machine'}`);
  if (!address) {
    say('\nNothing is published under that name from here. `fdev website list` shows the keys there are.');
    return 1;
  }
  say(`address    ${address}`);
  say(`node       ${httpBase}  ${(await served(`${httpBase}/`)) === null ? 'not answering' : 'reachable'}`);

  const url = containerUrl(httpBase, address);
  const live = await served(`${url}index.html`);
  say(`published  ${live === null ? 'nothing there yet' : `${live.length} bytes of index.html, ${hashOf(live)}`}`);

  const local = await readFile(path.resolve(root, dist, 'index.html'), 'utf8').catch(() => null);
  const { commit, dirty } = await tree(root);
  say(`this tree  ${commit || 'no git'}${dirty ? ' + uncommitted changes' : ''}`);
  say(`${dist.padEnd(10)} ${local === null ? 'not built' : hashOf(local)}`);
  if (local !== null && live !== null) say(`           ${local === live ? '→ the node is serving this build' : '→ the node is serving a different build'}`);

  const last = lastRecord(await readRecords(root).catch(() => []));
  say(`recorded   ${last ? `version ${last.version} from ${last.commit} on ${last.at}` : `nothing in ${RECORDS} yet`}`);
  if (last?.source) say(`source     ${last.source}`);
  if (last?.rendezvous) say(`rooms      rendezvous.wasm ${last.rendezvous}`);

  // The operational question for a deployment that is run again and again: is
  // what is on Freenet what is on GitHub?
  const where = await pushed(root, { fetch });
  if (!where) {
    say('github     no branch tracking a remote here');
  } else {
    say(`github     ${where.upstream}${where.state === 'same' ? ' — this checkout is it' : `, this checkout is ${where.state}`}`);
    if (last?.commit && !last.commit.endsWith('+')) {
      const since = (await git(root, 'rev-list', '--count', `${last.commit}..${where.upstream}`)).trim();
      if (since === '0') say('           → the release is the pushed tip');
      else if (since) say(`           → ${since} commit${since === '1' ? '' : 's'} pushed since the release`);
    }
  }
  say();
  say(url);
  return 0;
}

async function release(o) {
  const { key, port, nodeUrl, httpBase, dist, root } = o;
  const from = path.resolve(root, dist);

  // ── Everything that can refuse, before anything is built or published ──
  for (const cmd of ['freenet', 'fdev']) {
    if (!(await onPath(cmd))) refuse(`\`${cmd}\` is not on PATH.`, 'Install Freenet 1.0.2 or later: https://freenet.org/');
  }

  const keys = await keyCopiesIn(root, await visibleFiles(root));
  if (keys.length) {
    refuse(
      `A website signing key is in the repository: ${keys.join(', ')}`,
      'That key is the only thing that can ever update the site, and a push publishes it.\n' +
        'Move it to a password manager and delete it from here before releasing anything.',
    );
  }

  const address = addressOf(await run('fdev', ['website', 'list']).catch(() => ''), key);
  if (!address) {
    refuse(
      `There is no website key named ${key} on this machine.`,
      `A release does not make one: \`fdev website init ${key}\` does, once and for ever, and what it\n` +
        'writes is the only copy of the only thing that can update the site. Back that file up to a\n' +
        'password manager first, then check the backup with --verify-key (docs/FREENET.md §8.1).',
    );
  }
  const url = containerUrl(httpBase, address);

  if ((await served(`${httpBase}/`)) === null) {
    refuse(
      `No node is answering at ${httpBase}.`,
      nodeUrl ? 'Check the node URL, and that the node allows this machine.' : `Start one: \`freenet network\` (or \`freenet local\` for a dry run on ${port}).`,
    );
  }

  let { commit, dirty, changed } = await tree(root);
  if (dirty && !o.allowDirty) {
    refuse(
      `The working tree has ${changed} uncommitted change${changed === 1 ? '' : 's'}.`,
      'A release is recorded by its commit, and a build from a dirty tree is not identified by one.\n' +
        'Commit first, or pass --allow-dirty and accept that the record says so.',
    );
  }

  // What goes to Freenet is the commit GitHub has. The web deploy is a push
  // (DEPLOY.md), so this is also what keeps the two deployments answerable
  // against each other.
  let where = await pushed(root, o);
  if (where?.state === 'behind' && o.pull) {
    say(`— ${where.upstream} is ${where.behind} commit${where.behind === 1 ? '' : 's'} ahead; fast-forwarding`);
    await runLive('git', ['-C', root, 'merge', '--ff-only', where.upstream]).catch(() =>
      refuse('The fast-forward failed. Nothing was published.', `Sort the branch out by hand, then release.`),
    );
    where = await pushed(root, { fetch: false });
    ({ commit, dirty, changed } = await tree(root));
    say();
  }
  if (where && where.state !== 'same' && !o.allowUnpushed) {
    const reasons = {
      unpushed: [
        `This checkout is ${where.ahead} commit${where.ahead === 1 ? '' : 's'} ahead of ${where.upstream}.`,
        `Push first: the release records the commit it published, and a commit only this machine has is\n` +
          'a record nobody else can look up — and the web deploy would be on a different version.\n' +
          `  git push ${where.remote} ${where.branch}`,
      ],
      behind: [
        `${where.upstream} is ${where.behind} commit${where.behind === 1 ? '' : 's'} ahead of this checkout.`,
        'Publishing now would put an older version on Freenet than the one on GitHub. Take the pushed\n' +
          'version first, or let the release do it:\n' +
          `  git pull --ff-only\n` +
          '  npm run release:freenet -- --pull',
      ],
      diverged: [
        `This checkout and ${where.upstream} have diverged (${where.ahead} here, ${where.behind} there).`,
        'There is no single version to publish. Sort the branch out first.',
      ],
    };
    refuse(...reasons[where.state]);
  }

  const source = where ? commitUrl(where.url, commit) : null;
  say(`key        ${key}`);
  say(`address    ${address}`);
  say(`node       ${httpBase}`);
  say(`commit     ${commit || 'no git'}${dirty ? '+' : ''}${where ? `  (${where.upstream}${where.state === 'same' ? '' : `, ${where.state}`})` : ''}`);
  if (source) say(`source     ${source}`);
  say(`publishing ${dist}`);
  say();

  // ── The build, and what it has to be ──
  if (o.test) {
    say('— tests');
    await runLive('npm', ['test']).catch(() => refuse('The tests fail. Nothing was published.'));
    say();
  }
  if (o.build) {
    say('— build');
    await runLive('npm', ['run', 'build:freenet']).catch(() => refuse('The build failed. Nothing was published.'));
    say();
  }

  const problems = await buildProblems(from);
  if (problems.length) refuse(`${dist} is not a Freenet build of this app:\n  · ${problems.join('\n  · ')}`, 'Nothing was published.');

  const index = await readFile(path.join(from, 'index.html'), 'utf8');
  const wasm = {
    store: hashOf(await readFile(path.join(from, 'store.wasm'))),
    rendezvous: hashOf(await readFile(path.join(from, 'rendezvous.wasm'))),
  };
  const records = await readRecords(root);
  if (roomsWouldMove(records, wasm.rendezvous) && !o.moveRooms) {
    refuse(
      `rendezvous.wasm is not the build that was released last (${lastRecord(records).rendezvous} → ${wasm.rendezvous}).`,
      'A room is addressed by that contract\'s exact bytes, so releasing these moves every room: the people\n' +
        'in one would meet nobody but others on this release (docs/FREENET.md §7.1, §11). Rust builds are not\n' +
        'reproducible across toolchain versions, so this is usually an accident — restore the released\n' +
        `contract into public/rendezvous.wasm and build with --no-build, or pass --move-rooms if it is not.`,
    );
  }

  // ── The publish ──
  say('— publish');
  const node = nodeUrl ? ['--node-url', nodeUrl] : ['-p', String(port)];
  // Which of the two commands it is depends on whether this node already holds
  // the contract, which the files it serves answer — but not reliably: a node
  // with a fresh data directory serves nothing for a site that exists. So the
  // other command is tried when the first refuses, and only then is it a
  // failure. Both are the same publish; `update` only means "with a higher
  // version than the one you have".
  const first = (await served(`${url}index.html`)) === null;
  const publish = (how) => run('fdev', [...node, 'website', how, from, '--key', key]);
  const output = await publish(first ? 'publish' : 'update').catch(async (err) =>
    publish(first ? 'update' : 'publish').catch(() =>
      refuse(`The publish failed.\n${err.message}`, 'The site is untouched: a refused publish changes nothing.'),
    ),
  );
  const version = versionOf(output);
  say(`  ${first ? 'published' : 'updated'} as version ${version ?? '(unreported)'}`);

  // ── And the part a publish does not mean (§7.2) ──
  say('— waiting for the node to serve it');
  const wait = await waitUntilServed({
    want: index,
    fetchServed: () => served(`${url}index.html`),
    sleep,
    onAttempt: ({ attempt, ms, same }) => {
      if (same || attempt % 5 === 0) say(`  ${(ms / 1000).toFixed(0)}s  ${same ? 'serving this build' : 'still the old archive'}`);
    },
  });
  if (!wait.served) {
    refuse(
      `The node accepted version ${version} but is still not serving this build after ${(wait.ms / 1000).toFixed(0)}s.`,
      'The contract state is new, so the publish landed and open pages have been notified — but the files\n' +
        'behind it have not changed yet, which is the lag §7.2 measures at about 26 seconds. Ask --check\n' +
        'again in a minute before publishing anything else: a second publish in this state is a second\n' +
        'version to wait for, not a fix.',
    );
  }
  say(`  served after ${(wait.ms / 1000).toFixed(0)}s`);

  // ── Keep the rollback pair, newest first, from a snapshot taken before
  //    anything moves: with --dist dist-freenet-previous (a rollback) the
  //    source is one of the two directories about to be rotated.
  const hold = await mkdtemp(path.join(os.tmpdir(), 'freenet-release-'));
  try {
    await cp(from, path.join(hold, 'dist'), { recursive: true });
    const had = await stat(path.join(root, PUBLISHED))
      .then(() => true)
      .catch(() => false);
    await rm(path.join(root, PREVIOUS), { recursive: true, force: true });
    if (had) await cp(path.join(root, PUBLISHED), path.join(root, PREVIOUS), { recursive: true });
    await rm(path.join(root, PUBLISHED), { recursive: true, force: true });
    await cp(path.join(hold, 'dist'), path.join(root, PUBLISHED), { recursive: true });
  } finally {
    await rm(hold, { recursive: true, force: true }).catch(() => {});
  }

  records.push({
    at: new Date().toISOString(),
    version,
    address,
    commit: `${commit || 'no git'}${dirty ? '+' : ''}`,
    branch: where?.upstream ?? null,
    source,
    index: hashOf(index),
    store: wasm.store,
    rendezvous: wasm.rendezvous,
    servedAfterMs: wait.ms,
  });
  await writeRecords(root, records);

  say();
  say(`Version ${version} is live at ${url}`);
  say(`Kept for a rollback: ${PUBLISHED}/ (this one), ${PREVIOUS}/ (the one before).`);
  say(`Commit ${RECORDS}: it is what makes "which version is on Freenet" answerable to anybody else.`);
  return 0;
}

async function main() {
  const o = options(process.argv.slice(2));
  const httpBase = o.nodeUrl ? httpBaseFrom(o.nodeUrl) : `http://127.0.0.1:${o.port}`;
  if (o.verifyKey) return verifyKey(o.verifyKey, o);
  if (o.check) return check({ ...o, httpBase });
  return release({ ...o, httpBase });
}

main().then(
  (code) => process.exit(code ?? 0),
  (err) => {
    console.error(err.message || err);
    process.exit(1);
  },
);
