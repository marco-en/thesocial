// Measure what a Freenet delegate's secret store can hold, from inside the
// sandbox that would have to use it.
//
//   node test/probe.mjs
//
// Starts a local-only node on its own port and directories (an installed
// network node is untouched), publishes the probe page to it as a web
// container, and opens it. The page registers a delegate and measures the
// store through it. Then the node is **restarted** and the page is opened
// again in `phase=read`, because the single most important property — that the
// store is storage and not a cache — cannot be observed in one run.
//
// This exists to answer docs/FREENET.md §6.1 with a measurement. Nothing here
// asserts a verdict beyond the obvious failures; the numbers are printed so the
// trade-off can be judged rather than assumed.

import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchChrome, sleep } from '../../../scripts/lib/chrome.js';
import { askFromOutside } from './outside.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const WS_PORT = 7523;
const KEY_NAME = 'the-social-kvprobe';
const OTHER_KEY_NAME = 'the-social-kvprobe-other';
const SITE = path.join(root, 'web/dist');

const run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.once('error', reject);
    p.once('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}:\n${out}`))));
  });

async function waitForNode(deadlineMs = 60_000) {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    if (Date.now() > deadline) throw new Error('node did not start listening');
    try {
      await fetch(`http://127.0.0.1:${WS_PORT}/`);
      return;
    } catch {
      await sleep(300);
    }
  }
}

async function main() {
  if (!existsSync(path.join(SITE, 'index.html'))) throw new Error(`build the page first: ${SITE}/index.html is missing`);

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'kvprobe-'));
  const dirs = { config: path.join(tmp, 'config'), data: path.join(tmp, 'data'), log: path.join(tmp, 'log') };
  for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
  const env = { ...process.env, CONFIG_DIR: dirs.config, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };

  const startNode = () => {
    const node = spawn(
      'freenet',
      ['local', '--ws-api-port', String(WS_PORT), '--config-dir', dirs.config, '--data-dir', dirs.data, '--log-dir', dirs.log],
      { stdio: ['ignore', 'pipe', 'pipe'], env },
    );
    node.stdout.on('data', () => {});
    node.stderr.on('data', () => {});
    return node;
  };

  let node;
  let chrome;
  try {
    console.log(`node: starting local-only peer on :${WS_PORT}`);
    node = startNode();
    await waitForNode();
    console.log('node: listening');

    try {
      await run('fdev', ['website', 'init', KEY_NAME], { env });
    } catch (e) {
      if (!/exists/i.test(String(e))) throw e;
    }
    const published = await run('fdev', ['-p', String(WS_PORT), 'website', 'publish', SITE, '--key', KEY_NAME], { env }).catch(
      async (e) => {
        if (/already|version/i.test(String(e))) return run('fdev', ['-p', String(WS_PORT), 'website', 'update', SITE, '--key', KEY_NAME], { env });
        throw e;
      },
    );
    const siteKey = published.match(/contract\/web\/([1-9A-HJ-NP-Za-km-z]+)/)?.[1];
    if (!siteKey) throw new Error(`could not read the site key from:\n${published}`);
    console.log(`site: published at /v1/contract/web/${siteKey}/`);

    chrome = await launchChrome();
    const collect = `
      if (window.top === window) {
        window.__probe = null;
        window.addEventListener('message', (e) => {
          if (e.data && e.data.__probeReport) window.__probe = e.data.__probeReport;
        });
      }
    `;

    // The same bytes, published a second time under a different signing key, so
    // the node serves them as a different web contract with a different id.
    // That is the only way to ask whether a delegate's store is private to the
    // app that filled it: a second app with the same delegate wasm.
    try {
      await run('fdev', ['website', 'init', OTHER_KEY_NAME], { env });
    } catch (e) {
      if (!/exists/i.test(String(e))) throw e;
    }
    const otherPublished = await run('fdev', ['-p', String(WS_PORT), 'website', 'publish', SITE, '--key', OTHER_KEY_NAME], { env }).catch(
      async (e) => {
        if (/already|version/i.test(String(e))) return run('fdev', ['-p', String(WS_PORT), 'website', 'update', SITE, '--key', OTHER_KEY_NAME], { env });
        throw e;
      },
    );
    const otherKey = otherPublished.match(/contract\/web\/([1-9A-HJ-NP-Za-km-z]+)/)?.[1];
    if (!otherKey) throw new Error(`could not read the second site key from:\n${otherPublished}`);
    if (otherKey === siteKey) throw new Error('both publishes produced the same contract: the snoop test would prove nothing');
    console.log(`site: a second copy, as a different app, at /v1/contract/web/${otherKey}/`);

    const runPhase = async (phase, timeout, key = siteKey) => {
      const url = `http://127.0.0.1:${WS_PORT}/v1/contract/web/${key}/?phase=${phase}`;
      const page = await chrome.openPage(url, { before: collect });
      const raw = await page.waitFor('window.__probe && window.__probe.done ? JSON.stringify(window.__probe) : null', {
        timeout,
        message: `the ${phase} phase to finish`,
      });
      await page.close?.().catch?.(() => {});
      return JSON.parse(raw);
    };

    console.log('browser: measuring the store');
    const write = await runPhase('write', 600_000);

    console.log('browser: the same delegate, reached from a different app');
    const snoop = await runPhase('snoop', 180_000, otherKey);

    console.log('outside: the same delegate, from a plain client with no app behind it');
    const outside = await askFromOutside({
      port: WS_PORT,
      wasmPath: path.join(root, 'target/wasm32-unknown-unknown/release/the_social_kvprobe.wasm'),
    });

    console.log('node: restarting, to see whether the store is storage or a cache');
    node.kill('SIGTERM');
    await sleep(2000);
    node.kill('SIGKILL');
    await sleep(1000);
    node = startNode();
    await waitForNode();
    console.log('node: listening again');

    const read = await runPhase('read', 180_000);

    // --- the report -------------------------------------------------------

    console.log(`\n=== what the delegate saw ===`);
    console.log(`  delegate key   ${write.delegateKey}`);
    console.log(`  origin         ${write.origin?.kind} ${write.origin?.id ?? ''}`);
    console.log(`  sockets        ${(write.sockets ?? []).join(', ') || '(none)'}`);

    if (write.error) console.log(`\n  ERROR in the write phase: ${write.error}`);

    if (write.latency) {
      console.log(`\n=== round trip (a 32-byte read) ===`);
      console.log(`  median             ${write.latency.serialMedianMs} ms`);
      console.log(`  95th percentile    ${write.latency.serialP95Ms} ms`);
      console.log(`  100 one at a time  ${write.latency.serialTotalMs} ms`);
      console.log(`  100 all at once    ${write.latency.parallel100TotalMs} ms`);
    }

    console.log(`\n=== value size ===`);
    console.log('  bytes      stored  len        digest(node)  returned   digest(page)  set ms  get ms');
    for (const s of write.sizes ?? []) {
      if (!s.stored) {
        console.log(`  ${String(s.bytes).padEnd(10)} no      ${s.transportCeiling ? '[the socket API, not the store] ' : ''}${s.error ?? ''}`);
        continue;
      }
      console.log(
        `  ${String(s.bytes).padEnd(10)} yes     ${String(s.len).padEnd(10)} ${String(s.digestInNode).padEnd(13)} ` +
          `${String(s.returned).padEnd(10)} ${String(s.digestInPage).padEnd(13)} ${String(s.setMs).padEnd(7)} ${s.getMs}`,
      );
    }

    if (write.keyCount) {
      console.log(`\n=== how many keys, and how many writes fit in one delegate call ===`);
      for (const b of write.keyCount.batches ?? []) {
        console.log(
          b.error
            ? `  batch of ${String(b.asked).padEnd(6)} refused: ${b.error}`
            : `  batch of ${String(b.asked).padEnd(6)} wrote ${String(b.written).padEnd(6)} in ${b.ms} ms`,
        );
      }
      console.log(`  written in total       ${write.keyCount.written}`);
      console.log(`  list under 'many/'     ${write.keyCount.listed ?? write.keyCount.listError}`);
      console.log(`  list with no prefix    ${write.keyCount.cap ?? '—'}`);
    }

    console.log(`\n=== the same delegate, from a different app ===`);
    console.log(`  its origin             ${snoop.origin?.kind} ${snoop.origin?.id ?? ''}`);
    console.log(`  saw the first app's value  ${snoop.snoop?.found}${snoop.snoop?.intact ? ' (intact)' : ''}`);
    console.log(`  keys visible to it     ${snoop.snoop?.keysVisible}`);
    if (snoop.snoopError) console.log(`  read error             ${snoop.snoopError}`);

    console.log(`\n=== the same delegate, from outside any app ===`);
    console.log(`  socket accepted        ${outside.connected}`);
    console.log(`  origin it was given    ${outside.origin ? `${outside.origin.kind} ${outside.origin.id ?? ''}` : '(no answer)'}`);
    if (outside.error) console.log(`  outcome                ${outside.error}`);

    console.log(`\n=== after a node restart ===`);
    if (read.error) console.log(`  ERROR in the read phase: ${read.error}`);
    console.log(`  canary found     ${read.persisted?.found}`);
    console.log(`  bytes            ${read.persisted?.bytes}`);
    console.log(`  bytes intact     ${read.persisted?.intact}`);
    console.log(`  keys under the prefix  ${read.persisted?.keysUnderPrefix}`);

    // --- the few things that are pass or fail -----------------------------

    const failures = [];
    if (write.error) failures.push(`the write phase did not finish: ${write.error}`);
    if (read.error) failures.push(`the read phase did not finish: ${read.error}`);
    if (!write.sizes?.some((s) => s.stored && s.digestInPage)) failures.push('not one value survived a set/get round trip');
    if (read.persisted && !read.persisted.intact) failures.push('the store did not survive a node restart intact');
    const strayed = (write.sockets ?? []).filter((u) => {
      try {
        return new URL(u, `http://127.0.0.1:${WS_PORT}/`).host !== `127.0.0.1:${WS_PORT}`;
      } catch {
        return true;
      }
    });
    if (strayed.length) failures.push(`a socket was opened off the node: ${strayed.join(', ')}`);

    console.log('');
    if (failures.length) {
      for (const f of failures) console.log(`FAIL  ${f}`);
      process.exitCode = 1;
    } else {
      const biggest = [...(write.sizes ?? [])].filter((s) => s.stored && s.digestInPage).pop();
      const ceiling = (write.sizes ?? []).find((s) => !s.stored);
      console.log(`PASS  a web app in the Freenet sandbox read and wrote a delegate's store.`);
      console.log(`PASS  the largest value that round-tripped intact was ${biggest.bytes} bytes.`);
      console.log(`PASS  the store survived a node restart with its bytes intact.`);
      if (ceiling?.transportCeiling) {
        console.log(
          `NOTE  ${ceiling.bytes} bytes was refused by the WebSocket API, not the store: the client ` +
            `chunks at 256 KiB and the node accepts at most 256 chunks, so no single request or ` +
            `response can exceed 64 MiB. That cap is the transport's and applies to contract state too.`,
        );
      }
    }
  } finally {
    await chrome?.close?.().catch?.(() => {});
    node?.kill('SIGTERM');
    await sleep(500);
    node?.kill('SIGKILL');
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(`\nERROR: ${err.message}`);
  process.exitCode = 1;
});
