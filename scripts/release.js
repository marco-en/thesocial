#!/usr/bin/env node
// Release the app: test everything, push (which deploys the web), publish to Freenet.
//
//   npm run release -- -m "what changed"
//
//   -m, --message TEXT   what to call the commit (required if the tree is dirty)
//   --port N             the node's API port to check is answering (default
//                        7509). Publishing uses the port `npm run
//                        release:freenet` is configured with, not this one.
//   --log DIR            where to write the log (default .release/)
//   --root DIR           the checkout to release (default this repository)
//
// Three steps and nothing else; the order and the refusals are
// scripts/lib/release.js. This file is the wiring: argv in, real commands out,
// an exit code at the end.
//
// # The log, and the clock in it
//
// Every line printed here, and every line of every command run, carries the
// time of day and the time since the release started, and goes to
// `.release/last.log` as well as to the terminal — with a timestamped copy
// beside it, so one run does not erase the last. A release is a long,
// unattended thing: by the time it stops, the output that mattered has
// scrolled away, and "124 passed, 1 failed" without the failure is not a
// report. The stamps are there so that "it is too slow" is a question the log
// can answer by itself — per line, per step, and in total.
//
// It is not in CI and cannot be. The Freenet half needs a running node and the
// signing key, and the key is exactly the thing that must not live in a CI
// secret (docs/FREENET.md §8.1).

import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_PORT, lastRecord, readRecords } from './lib/freenet-release.js';
import { PLAN, release, took } from './lib/release.js';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function valueOf(argv, name, fallback = null) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

/**
 * The checkout being released. `--root` moves it, which is what
 * test/e2e/release.js runs this program against: a release that pushed this
 * repository and published to the real address every time it was tested would
 * not be tested.
 */
const REPO = path.resolve(valueOf(process.argv, '--root', HERE));
/** `fdev` is installed beside the toolchain, which a login shell has on PATH and this may not. */
const ENV = { ...process.env, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };
const STARTED = Date.now();

/** `[16:21:25 +02:48]` — the time of day, and how long this release has been running. */
function stamp(at = Date.now()) {
  const clock = new Date(at).toTimeString().slice(0, 8);
  const since = Math.round((at - STARTED) / 1000);
  return `[${clock} +${String(Math.floor(since / 60)).padStart(2, '0')}:${String(since % 60).padStart(2, '0')}]`;
}

function openLog(dir) {
  mkdirSync(dir, { recursive: true });
  const name = new Date().toISOString().replace(/[:.]/g, '-');
  const last = path.join(dir, 'last.log');
  const sinks = [createWriteStream(last), createWriteStream(path.join(dir, `release-${name}.log`))];
  return {
    path: last,
    write: (text) => {
      for (const sink of sinks) sink.write(text);
    },
    close: () => Promise.all(sinks.map((sink) => new Promise((resolve) => sink.end(resolve)))),
  };
}

const LOG = openLog(path.resolve(REPO, valueOf(process.argv, '--log', '.release')));

/** One line, stamped, to the terminal and to the log: the same text in both. */
function emit(line, to = console.log) {
  const text = line === '' ? '' : `${stamp()} ${line}`;
  to(text);
  LOG.write(`${text}\n`);
}

const say = (line = '') => emit(line);
const complain = (line = '') => emit(line, console.error);

/**
 * Run a command, letting its own output through, stamped and copied.
 *
 * Answers `{ ok, out }`. The output is kept as well as streamed because the
 * stop has to read it: which step a test run says failed is what the message
 * at the end is made of.
 *
 * Child output is piped rather than inherited so that every line can be
 * stamped. The cost is that the commands no longer see a TTY, so anything that
 * would have drawn progress in place prints plainly instead; the gain is a log
 * in which every line says when it happened.
 */
const runLive = (cmd, args) =>
  new Promise((resolve) => {
    say('');
    say(`$ ${cmd} ${args.join(' ')}`);
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ENV, cwd: REPO });
    let out = '';
    // A chunk is not a line: what arrives is whatever the pipe had, so the
    // tail is held back until its newline comes rather than stamped mid-word.
    const feed = (to) => {
      let rest = '';
      return (chunk) => {
        out += chunk;
        const lines = (rest + chunk).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) emit(line, to);
      };
    };
    child.stdout.on('data', feed(console.log));
    child.stderr.on('data', feed(console.error));
    child.on('error', (err) => {
      complain(`could not run ${cmd}: ${err.message}`);
      resolve({ ok: false, out });
    });
    child.on('close', (code) => {
      if (code !== 0) complain(`[${cmd} ${args.join(' ')} exited ${code}]`);
      resolve({ ok: code === 0, out });
    });
  });

const quiet = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: ENV, cwd: REPO });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}`))));
  });

const port = Number(valueOf(process.argv, '--port', String(DEFAULT_PORT)));

const io = {
  say,
  now: Date.now,
  runLive,
  git: (...args) => quiet('git', args),
  /**
   * Whether a node answers on the API port at all. Any HTTP answer is one:
   * what this rules out is "nothing is listening", which is the way the
   * Freenet half fails *after* the push if nobody asks first.
   */
  nodeAnswering: async () => {
    try {
      await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3_000) });
      return true;
    } catch {
      return false;
    }
  },
};

const message = valueOf(process.argv, '-m') ?? valueOf(process.argv, '--message');

say(`release of ${REPO}`);
say(`steps: ${PLAN.map(([id]) => id).join(' → ')}`);

const { done, timings, stopped } = await release(io, { message });

/** Close the files before the process goes, or the last writes are lost. */
async function leave(code) {
  if (timings.length) {
    say('');
    say(`time: ${timings.map(({ step, ms }) => `${step} ${took(ms)}`).join(', ')}`);
  }
  say(`total ${took(Date.now() - STARTED)}`);
  say(`log   ${LOG.path}`);
  await LOG.close();
  process.exit(code);
}

if (stopped) {
  complain('');
  complain(`STOPPED at ${stopped.step}. ${stopped.reason}`);
  if (stopped.remedy) complain(stopped.remedy);
  if (done.length) complain(`Done before stopping: ${done.join(', ')}.`);
  await leave(1);
}

const record = lastRecord(await readRecords(REPO).catch(() => []));
say('');
say(`released ${(await quiet('git', ['rev-parse', '--short', 'HEAD']).catch(() => '?')).trim()}`);
say(`  web      https://thesocial.website/`);
if (record?.address) say(`  freenet  http://127.0.0.1:${port}/v1/contract/web/${record.address}/`);
await leave(0);
