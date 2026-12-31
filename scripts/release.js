#!/usr/bin/env node
// Release the app: test, commit, push, publish to Freenet, record it.
//
//   npm run release -- -m "what changed"     the whole thing
//   npm run release -- --check               what it would do; changes nothing
//   npm run release -- --web-only            the push, without the Freenet half
//   npm run release -- --freenet-only        the Freenet half of a commit already pushed
//
//   -m, --message TEXT   what to call the commit (required if the tree is dirty)
//   --no-browser-tests   skip `npm run test:browser` (the slow half of the suite)
//   --no-retry           one failed browser step is a failure, not a flake
//   --no-wait-edge       do not wait for Cloudflare to serve the build
//   --no-fetch           do not ask the remote what it has
//   --port N             the node's API port (default 7509)
//   --key NAME           the Freenet website key (default the-social)
//   --branch NAME        the branch the site is deployed from (default main)
//   --remote NAME        where to push (default origin)
//   --site URL           the deployed site (default https://thesocial.website)
//   --log DIR            where to write the log (default .release/)
//   --root DIR           the checkout to release (default this repository): its
//                        git, its npm scripts, its dist, its release record
//   --no-freenet-build   publish dist-freenet as it stands (a rollback, or a
//                        release whose build has already been made)
//
// # The log
//
// Every line this prints, and every line of every command it runs, is written
// to `.release/last.log` as well as to the terminal — and to a timestamped copy
// beside it, so one run does not erase the last. A release is a long,
// unattended thing whose interesting output has usually scrolled away by the
// time it stops, and "80 passed, 1 failed" without the failure is not a report.
// The path is printed at the end, whichever way the run ends.
//
// This is docs/DEPLOY.md as a program. Everything about *why* it is in this
// order, and what stops it, is in scripts/lib/release.js, which is where the
// sequence lives so that it can be tested without a node, a browser, a push or
// a publish (test/release.test.js). This file is only the wiring: argv in,
// real commands out, an exit code at the end.
//
// It is not in CI and cannot be. The Freenet half needs a running node and the
// signing key, and the key is exactly the thing that must not live in a CI
// secret (docs/FREENET.md §8.1).

import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_PORT, RECORDS, keyCopiesIn, lastRecord, readRecords } from './lib/freenet-release.js';
import { DEFAULTS, release, took } from './lib/release.js';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/**
 * The checkout being released. `--root` moves it, which is what
 * test/e2e/release.js runs this program against: a release that pushed this
 * repository and published to the real address every time it was tested would
 * not be tested. Everything below — git, the npm scripts, dist/, the record —
 * happens here; only the programs themselves are read from HERE.
 */
const REPO = path.resolve(valueOf(process.argv, '--root', HERE));
/** `fdev` is installed beside the toolchain, which a login shell has on PATH and this may not. */
const ENV = { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };

/**
  * The log: the terminal and two files at once.
  *
  * `last.log` is the fixed name — the one to open, and the one to hand to
  * somebody else — and the timestamped copy beside it is so that a re-run does
  * not destroy the evidence of the run before it.
  *
  * Child output is piped rather than inherited so that it can be copied here.
  * The cost is that the commands below no longer see a TTY, so anything that
  * would have drawn progress in place prints plainly instead; the gain is that
  * the step which actually failed is still readable afterwards.
  */
function openLog(dir) {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const last = path.join(dir, 'last.log');
  const kept = path.join(dir, `release-${stamp}.log`);
  const sinks = [createWriteStream(last), createWriteStream(kept)];
  return {
    path: last,
    kept,
    write: (text) => {
      for (const sink of sinks) sink.write(text);
    },
    close: () =>
      Promise.all(
        sinks.map((sink) => new Promise((resolve) => sink.end(resolve))),
      ),
  };
}

const LOG = openLog(path.resolve(REPO, valueOf(process.argv, '--log', '.release')));

const say = (line = '') => {
  console.log(line);
  LOG.write(`${line}\n`);
};

/** Said to the terminal's error stream and to the log, which is the copy that lasts. */
const complain = (line = '') => {
  console.error(line);
  LOG.write(`${line}\n`);
};

/**
 * Run a command, letting its own output through and keeping a copy.
 *
 * Answers `{ ok, out }`. The output is kept as well as streamed because one
 * caller has to read it: which steps a browser run says failed decides whether
 * a retry means anything (scripts/lib/release.js, `failingSteps`).
 */
const runLive = (cmd, args) =>
  new Promise((resolve) => {
    const line = `${cmd} ${args.join(' ')}`;
    LOG.write(`\n$ ${line}\n`);
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ENV, cwd: REPO });
    let out = '';
    child.stdout.on('data', (d) => {
      process.stdout.write(d);
      LOG.write(d);
      out += d;
    });
    child.stderr.on('data', (d) => {
      process.stderr.write(d);
      LOG.write(d);
      out += d;
    });
    child.once('error', (err) => {
      LOG.write(`\n[${line} could not start: ${err.message}]\n`);
      resolve({ ok: false, out });
    });
    child.once('exit', (code) => {
      LOG.write(`\n[${line} exited ${code}]\n`);
      resolve({ ok: code === 0, out });
    });
  });

/** Run a command quietly and return its output, or '' when it fails — which is what git's callers here expect. */
const quiet = (cmd, args) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ENV, cwd: REPO });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.once('error', () => resolve(''));
    child.once('exit', (code) => resolve(code === 0 ? out : ''));
  });

/** One option read straight from argv, for the log, which is opened before the rest are parsed. */
function valueOf(argv, name, fallback) {
  const at = argv.indexOf(name);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
}

function options(argv) {
  const flag = (name) => argv.includes(name);
  const value = (name, fallback) => valueOf(argv, name, fallback);
  const message = value('-m', value('--message', null));
  const port = Number(value('--port', DEFAULT_PORT));
  if (!Number.isInteger(port) || port <= 0) {
    console.error(`--port wants a port number, not ${value('--port', '')}.`);
    process.exit(1);
  }
  return {
    message,
    port,
    key: value('--key', null),
    branch: value('--branch', DEFAULTS.branch),
    remote: value('--remote', DEFAULTS.remote),
    site: value('--site', DEFAULTS.site).replace(/\/$/, ''),
    browserTests: !flag('--no-browser-tests'),
    retry: !flag('--no-retry'),
    waitEdge: !flag('--no-wait-edge'),
    fetch: !flag('--no-fetch'),
    root: REPO,
    ...(valueOf(process.argv, '--edge-tries', null) ? { edgeTries: Number(valueOf(process.argv, '--edge-tries', null)) } : {}),
    ...(valueOf(process.argv, '--edge-every-ms', null) ? { edgeEveryMs: Number(valueOf(process.argv, '--edge-every-ms', null)) } : {}),
    freenetBuild: !flag('--no-freenet-build'),
    webOnly: flag('--web-only'),
    freenetOnly: flag('--freenet-only'),
    check: flag('--check') || flag('--dry-run'),
  };
}

/** Anything answering on the node's port is a node; a connection error is not. */
async function nodeAnswering(port) {
  const control = AbortSignal.timeout(2_000);
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: control, cache: 'no-store' });
    return true;
  } catch {
    return false;
  }
}

/**
 * How far Freenet is behind this checkout, said in words, or null when it is
 * not.
 *
 * A release writes its own record and commits it, so the commit Freenet is
 * serving is never HEAD afterwards — it is always one behind, for ever, by
 * construction. Commits that touch nothing but the ledger therefore do not
 * count as something to release: without this, every release leaves the
 * checkout looking as though it had another release due, and `--check` says so
 * to a person who has just finished one.
 */
async function freenetBehind() {
  const last = lastRecord(await readRecords(REPO).catch(() => []));
  if (!last?.commit) return 'nothing has been released there yet.';
  const head = (await quiet('git', ['rev-parse', '--short', 'HEAD'])).trim();
  if (last.commit === head) return null;
  const changed = (await quiet('git', ['diff', '--name-only', `${last.commit}..HEAD`]))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (changed.length && changed.every((file) => file === RECORDS)) return null;
  const count = (await quiet('git', ['rev-list', '--count', `${last.commit}..HEAD`])).trim();
  return `serving ${last.commit}${count ? `, ${count} commit(s) behind this one` : ''}.`;
}

/** A merge or rebase half-done, which is not a version of anything. */
async function inProgress() {
  for (const [ref, what] of [
    ['MERGE_HEAD', 'merge'],
    ['REBASE_HEAD', 'rebase'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ]) {
    if ((await quiet('git', ['rev-parse', '--verify', '--quiet', ref])).trim()) return what;
  }
  return null;
}

const io = {
  say,
  runLive,
  // Absolute: the other program is read from this repository even when the
  // checkout being released is somewhere else (--root).
  freenetRelease: path.join(HERE, 'scripts', 'freenet-release.js'),
  git: (...args) => quiet('git', args),
  onPath: (cmd) => quiet('sh', ['-c', `command -v ${cmd}`]).then((out) => Boolean(out.trim())),
  nodeAnswering,
  keyCopies: async () => {
    const files = (await quiet('git', ['ls-files', '--cached', '--others', '--exclude-standard'])).split('\n').filter(Boolean);
    return keyCopiesIn(REPO, files);
  },
  freenetBehind,
  inProgress,
  fetchText: async (url) => {
    try {
      const response = await fetch(url, { cache: 'no-store' });
      return response.ok ? await response.text() : null;
    } catch {
      return null;
    }
  },
  /**
   * GitHub's public API, for whether the deploy workflow of this commit
   * succeeded. No token: the repository is public, and the one thing a
   * release must never carry is a credential it does not need.
   */
  fetchJson: async (url) => {
    try {
      const response = await fetch(url, { cache: 'no-store', headers: { accept: 'application/vnd.github+json' } });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  },
  readFile: (relative) => readFile(path.join(REPO, relative), 'utf8').catch(() => null),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

const o = options(process.argv.slice(2));
const { done, timings, stopped, state, checked } = await release(io, o);

/** Close the files before the process goes, or the last writes are lost. */
async function leave(code) {
  say('');
  say(`log  ${LOG.path}`);
  await LOG.close();
  process.exit(code);
}

if (stopped) {
  complain(`\n${stopped.step === 'preflight' ? '' : `Stopped at ${stopped.step}. `}${stopped.reason}`);
  if (stopped.remedy) complain(`\n${stopped.remedy}`);
  if (done.length) complain(`\nDone before stopping: ${done.join(', ')}.`);
  if (timings?.length) complain(`\nTime spent: ${timings.map(({ step, ms }) => `${step} ${took(ms)}`).join(', ')}.`);
  await leave(1);
}
if (checked) await leave(0);

const record = lastRecord(await readRecords(REPO).catch(() => []));
say('');
say(`Released ${(await quiet('git', ['rev-parse', '--short', 'HEAD'])).trim()}`);
say(`  web      ${o.site}/`);
if (record?.address && !o.webOnly) say(`  freenet  http://127.0.0.1:${o.port}/v1/contract/web/${record.address}/`);
say(`  steps    ${(timings ?? []).map(({ step, ms }) => `${step} ${took(ms)}`).join(' → ')}`);
say(`  time     ${took((timings ?? []).reduce((sum, { ms }) => sum + ms, 0))} in all`);
await leave(0);
