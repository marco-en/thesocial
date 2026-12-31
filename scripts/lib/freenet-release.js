// What a Freenet release is made of, apart from the commands that run it:
// scripts/freenet-release.js is the program, this is the parts of it that can
// be judged without a node, a key or a network — and therefore the parts that
// are tested (test/freenet-release.test.js).
//
// The split is not tidiness. A release command is run a handful of times a
// year, under pressure, and the one thing it must never do is publish the
// wrong bytes to an address that cannot be replaced (docs/FREENET.md §7.1). So
// every decision it makes — is this a Freenet build, would this move every
// room, is the node serving what we just published, is there a copy of the
// signing key in the repository — is a function here with a test, rather than a
// few lines inside a procedure nobody runs twice.

import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The website key this app is published under, and the node's default port. */
export const DEFAULT_KEY = 'the-social';
export const DEFAULT_PORT = 7509;

/**
 * Where the releases are recorded, relative to the repository root.
 *
 * Committed, and that is the point: §7.5 asks that "which version is on
 * Freenet" be answerable without guessing, and the publish happens from one
 * person's machine rather than from CI, so the only place an answer can live
 * where anybody else can read it is the history. It also carries the hash of
 * the rendezvous contract each release went out with, which is what
 * `roomsWouldMove` below compares against.
 */
export const RECORDS = 'freenet/releases.json';

/** The sha256 of some bytes, shortened to the length a human compares by eye. */
export const hashOf = (bytes, length = 12) => createHash('sha256').update(bytes).digest('hex').slice(0, length);

/**
 * The address `fdev website list` gives for a key name, or null.
 *
 * The listing is `<name>  <address>` a line, and the address is what the site
 * is reachable at for ever: derived from the contract's code and the key's
 * public half, so it is known before anything is published and does not change
 * when something is.
 *
 * A key file it cannot read is listed too, as `<name>  (invalid key file)`, so
 * what is returned has to look like an address rather than merely be the second
 * word — a check that earned itself while `--verify-key` was being tested on a
 * file that was not a key.
 */
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;

export function addressOf(listing, name) {
  for (const line of String(listing).split('\n')) {
    const [found, address] = line.trim().split(/\s+/);
    if (found === name && ADDRESS.test(address ?? '')) return address;
  }
  return null;
}

/** The version `fdev website publish|update` reports, as a number, or null. */
export function versionOf(output) {
  const found = String(output).match(/\(version (\d+)\)/);
  return found ? Number(found[1]) : null;
}

/** Where the node serves a container, and where its files are under that. */
export const containerUrl = (httpBase, address) => `${httpBase}/v1/contract/web/${address}/`;

/**
 * The HTTP root of the node a `--node-url` points at.
 *
 * `fdev --node-url ws://host:port/<secret>/v1/contract/command?…` is how a
 * publish reaches a node that is not this machine's (§7.5), and the files it
 * then serves are under the same prefix with an http scheme. Anything that is
 * not a node URL throws here rather than being guessed at: publishing to the
 * wrong node is harmless, but *checking* the wrong one would report a release
 * that never happened.
 */
export function httpBaseFrom(nodeUrl) {
  const url = new URL(nodeUrl);
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error(`not a WebSocket URL: ${nodeUrl}`);
  const marker = '/v1/contract/command';
  const end = url.pathname.indexOf(marker);
  if (end < 0) throw new Error(`a node URL has ${marker} in its path: ${nodeUrl}`);
  return `${url.protocol === 'wss:' ? 'https' : 'http'}://${url.host}${url.pathname.slice(0, end)}`;
}

/**
 * How this checkout stands against the branch it tracks on GitHub.
 *
 * A Freenet release is not a push, so nothing makes the two agree by itself —
 * and the web deploy *is* a push (DEPLOY.md), which means a release that
 * published the working tree could put a version on Freenet that is on no
 * other machine and in no history. The record would then name a commit nobody
 * can look up. So what is released is the commit the remote has, and anything
 * else is refused by name rather than averaged over.
 */
export function pushedState({ ahead, behind }) {
  if (ahead === 0 && behind === 0) return 'same';
  if (behind === 0) return 'unpushed';
  if (ahead === 0) return 'behind';
  return 'diverged';
}

/**
 * Where this checkout stands against its remote branch, or null when there is
 * nothing to compare with — no git, or a branch that tracks nothing. Null is
 * not "they agree": a checkout without a remote can still be released, it just
 * cannot claim the release is on GitHub.
 *
 * `git` runs git in the checkout and returns its output, or '' when git cannot
 * answer — which is how this is tested against real repositories
 * (test/freenet-release.test.js) without a release command anywhere near it.
 */
export async function remoteState(git, { fetch = true } = {}) {
  const branch = (await git('rev-parse', '--abbrev-ref', 'HEAD')).trim();
  const upstream = (await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}')).trim();
  if (!branch || !upstream || !upstream.includes('/')) return null;
  const remote = upstream.slice(0, upstream.indexOf('/'));
  if (fetch) await git('fetch', remote, branch);
  const counts = countsFrom(await git('rev-list', '--left-right', '--count', `HEAD...${upstream}`));
  if (!counts) return null;
  return {
    branch,
    upstream,
    remote,
    url: (await git('remote', 'get-url', remote)).trim(),
    ...counts,
    state: pushedState(counts),
  };
}

/** `git rev-list --left-right --count HEAD...@{upstream}`, which is `<ahead>\t<behind>`. */
export function countsFrom(output) {
  const found = String(output)
    .trim()
    .match(/^(\d+)\s+(\d+)$/);
  if (!found) return null;
  return { ahead: Number(found[1]), behind: Number(found[2]) };
}

/**
 * Where a commit can be read, given the remote it was pushed to: the release
 * record carries it so that "which version is on Freenet" is a link rather than
 * a hash somebody has to go and resolve.
 *
 * Both URL shapes git uses, and null for a host whose web layout is not known
 * — an invented URL would be worse than none.
 */
export function commitUrl(remote, commit) {
  const found = String(remote)
    .trim()
    .match(/^(?:https:\/\/|git@)([^/:]+)[/:](.+?)(?:\.git)?$/);
  if (!found || !commit) return null;
  const [, host, repo] = found;
  if (host !== 'github.com') return null;
  return `https://github.com/${repo}/commit/${commit}`;
}

/**
 * Why `dir` is not a Freenet build of this app. An empty list means it is one.
 *
 * Two of these would be published happily by `fdev` and then fail in a way
 * nobody could read from the outside:
 *
 * - the web build's `<meta http-equiv="Content-Security-Policy">` is fatal
 *   inside a container, because the node injects inline scripts into that frame
 *   and two policies are enforced as their intersection — the app's own
 *   `script-src 'self'` refuses the shim that carries its only route to the
 *   node, and the page then waits for ever (vite.config.js FOR_FREENET,
 *   docs/FREENET.md §10);
 * - without the two contracts the app has no store and no rendezvous, and
 *   `npm run build` does not produce them: a `dist/` published here is a
 *   plausible-looking site that cannot start.
 *
 * So this is the check that `--dist` names the directory it was meant to name.
 */
export async function buildProblems(dir) {
  const problems = [];
  const exists = async (name) =>
    stat(path.join(dir, name))
      .then((s) => s.isFile())
      .catch(() => false);

  if (!(await exists('index.html'))) return [`${dir} has no index.html: it is not a built site at all`];
  for (const wasm of ['store.wasm', 'rendezvous.wasm']) {
    if (!(await exists(wasm))) problems.push(`${wasm} is missing — this looks like a web build (npm run build:freenet makes both)`);
  }
  if (await exists('sw.js')) problems.push('sw.js is here, and a container cannot register a service worker: this looks like dist/, not dist-freenet/');
  const html = await readFile(path.join(dir, 'index.html'), 'utf8');
  if (/http-equiv=["']?Content-Security-Policy/i.test(html)) {
    problems.push("index.html carries its own Content-Security-Policy, which refuses the node's injected scripts: build with FREENET=1");
  }
  return problems;
}

/**
 * The files among `files` that hold a website signing key.
 *
 * The key is the only thing that can ever update the site and there is no
 * revoking it (§7.1, §8), so a copy inside the repository is the one mistake
 * with no recovery: a push publishes it, and the address cannot be moved away
 * from whoever took it. The release refuses to run while one is here.
 *
 * `files` is what git would show — tracked, plus untracked and not ignored —
 * rather than the whole tree, because a file git cannot see cannot be pushed,
 * and the contracts' build directories alone are a hundred thousand files.
 */
export async function keyCopiesIn(root, files, limitBytes = 64 * 1024) {
  const found = [];
  for (const relative of files) {
    const full = path.join(root, relative);
    const size = await stat(full)
      .then((s) => (s.isFile() ? s.size : -1))
      .catch(() => -1);
    if (size < 0 || size > limitBytes) continue;
    const text = await readFile(full, 'utf8').catch(() => '');
    if (/^\s*signing_key\s*=/m.test(text)) found.push(relative);
  }
  return found;
}

/**
 * Whether publishing this `rendezvous.wasm` would move every room away from
 * the people already in them.
 *
 * A room's address is `blake3(blake3(rendezvous.wasm) ‖ room_id)`, so the
 * contract's exact bytes *are* the rendezvous (§7.1, §11): a rebuild with a
 * different toolchain is a different network, whose members meet only each
 * other, and nothing about the app would look wrong. Rust builds are not
 * reproducible across toolchain versions, so this is not a hypothetical — it is
 * what happens by accident, on the first release from a machine with a newer
 * compiler.
 *
 * Which is why the hash is in the record: it is the only way to notice.
 */
export function roomsWouldMove(records, rendezvous) {
  const last = [...records].reverse().find((record) => record.rendezvous);
  return Boolean(last && last.rendezvous !== rendezvous);
}

/** The releases recorded so far, oldest first; an empty list when there are none. */
export async function readRecords(root) {
  const text = await readFile(path.join(root, RECORDS), 'utf8').catch(() => '');
  if (!text.trim()) return [];
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error(`${RECORDS} is not a list of releases`);
  return parsed;
}

/** Write them back, newest last, in a shape a diff can be read. */
export async function writeRecords(root, records) {
  const file = path.join(root, RECORDS);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(records, null, 2)}\n`);
}

/** The newest release recorded, or null. */
export const lastRecord = (records) => (records.length ? records[records.length - 1] : null);

/**
 * Ask the node for the document it is serving until that is the one just
 * published, or until it has been asked `tries` times.
 *
 * This is the step the deploy is not finished without. The contract's state
 * and the files the node serves are **not in step**: the state is new as `fdev`
 * returns and every subscriber is notified at once, while the node went on
 * serving the previous archive for 26 seconds (§7.2). A release command that
 * returned on the publish would be reporting something that is not yet true,
 * and the page's own update watch was wrong in exactly this way until it was
 * measured (§7.3).
 *
 * `index.html` names every hashed asset of a build, so "the document the node
 * serves is this one" is the whole of "this build is being served".
 *
 * @param {object}   o
 * @param {string}   o.want         the index.html that was published
 * @param {Function} o.fetchServed  () => the index.html the node serves, or null
 * @param {Function} o.sleep        (ms) => Promise
 */
export async function waitUntilServed({ want, fetchServed, sleep, everyMs = 3_000, tries = 100, onAttempt = () => {} }) {
  const started = Date.now();
  for (let attempt = 1; attempt <= tries; attempt++) {
    const got = await fetchServed();
    const same = typeof got === 'string' && got === want;
    onAttempt({ attempt, ms: Date.now() - started, same });
    if (same) return { served: true, attempt, ms: Date.now() - started };
    if (attempt < tries) await sleep(everyMs);
  }
  return { served: false, attempt: tries, ms: Date.now() - started };
}
