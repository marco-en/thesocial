// The end-to-end proof: two browsers, one Freenet node, no tracker.
//
//   node test/proof.mjs
//
// Starts a local-only node (its own port and directories, so an installed
// network node is untouched), publishes the proof page to it as a web
// container, opens the page twice in headless Chrome, and waits for each tab to
// report a message that arrived over a WebRTC data channel from the other.
//
// What makes it a proof rather than a demo: the page runs inside Freenet's
// sandbox, where the only socket the shell will open is one to the node
// (docs/FREENET.md §2), so the session descriptions cannot have travelled any
// way but through the contract. Each tab also records every WebSocket URL it
// asked for, and the run fails if any of them points anywhere else.

import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchChrome, sleep } from '../../../scripts/lib/chrome.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const WS_PORT = 7512;
const KEY_NAME = 'the-social-rendezvous-proof';
const WASM = path.join(root, 'target/wasm32-unknown-unknown/release/the_social_rendezvous.wasm');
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

async function main() {
  if (!existsSync(WASM)) throw new Error(`build the contract first: ${WASM} is missing`);
  if (!existsSync(path.join(SITE, 'index.html'))) throw new Error(`build the page first: ${SITE}/index.html is missing`);

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'rendezvous-proof-'));
  const dirs = { config: path.join(tmp, 'config'), data: path.join(tmp, 'data'), log: path.join(tmp, 'log') };
  for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
  const env = { ...process.env, CONFIG_DIR: dirs.config, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };

  let node;
  let chrome;
  try {
    console.log(`node: starting local-only peer on :${WS_PORT}`);
    node = spawn(
      'freenet',
      ['local', '--ws-api-port', String(WS_PORT), '--config-dir', dirs.config, '--data-dir', dirs.data, '--log-dir', dirs.log],
      { stdio: ['ignore', 'pipe', 'pipe'], env },
    );
    node.stdout.on('data', () => {});
    node.stderr.on('data', () => {});

    // Wait for the API to answer rather than guessing at a duration.
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (Date.now() > deadline) throw new Error('node did not start listening');
      try {
        await fetch(`http://127.0.0.1:${WS_PORT}/`);
        break;
      } catch {
        await sleep(300);
      }
    }
    console.log('node: listening');

    // A throwaway signing key for the container. `init` is idempotent in
    // effect — if the key is already there it is reused.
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

    const topic = `proof-${Date.now()}`;
    // `--stun <url>` gathers server-reflexive candidates too. Two tabs on one
    // machine connect over host candidates either way, so this does not change
    // the result — it records that the sandbox can reach a STUN server at all,
    // which is what the same code would need between two real machines.
    const stun = process.argv.includes('--stun') ? process.argv[process.argv.indexOf('--stun') + 1] : null;
    const url =
      `http://127.0.0.1:${WS_PORT}/v1/contract/web/${siteKey}/?topic=${topic}` +
      (stun ? `&stun=${encodeURIComponent(stun)}` : '');
    if (stun) console.log(`ice: also gathering through ${stun}`);

    chrome = await launchChrome();
    const collect = `
      if (window.top === window) {
        window.__proof = null;
        window.addEventListener('message', (e) => {
          if (e.data && e.data.__proofReport) window.__proof = e.data.__proofReport;
        });
      }
    `;
    console.log('browser: opening two tabs on the same room');
    const a = await chrome.openPage(url, { before: collect });
    // A moment apart, so one peer is already in the room when the other
    // arrives — the asymmetric case, and the one a late joiner actually hits.
    await sleep(1500);
    const b = await chrome.openPage(url, { before: collect });

    const settle = async (page, name) => {
      const raw = await page.waitFor(
        'window.__proof && (window.__proof.ok || window.__proof.error) ? JSON.stringify(window.__proof) : null',
        { timeout: 120_000, message: `${name} to finish` },
      );
      return JSON.parse(raw);
    };

    const [ra, rb] = await Promise.all([settle(a, 'tab A'), settle(b, 'tab B')]);

    const show = (name, r) => {
      console.log(`\n--- ${name} ---`);
      console.log(`  ok            ${r.ok}`);
      console.log(`  role          ${r.role}`);
      console.log(`  me / peer     ${r.me} / ${r.peer}`);
      console.log(`  contract      ${r.contractKey}`);
      console.log(`  ice types     ${(r.iceCandidateTypes ?? []).join(', ') || '(none)'}`);
      console.log(`  sockets       ${(r.sockets ?? []).join('\n                ') || '(none)'}`);
      console.log(`  received      ${r.received ?? '(nothing)'}`);
      if (r.error) console.log(`  error         ${r.error}`);
      if (r.log) console.log(r.log.map((l) => `    · ${l}`).join('\n'));
    };
    show('tab A', ra);
    show('tab B', rb);

    // Every socket either tab opened must point at the node and nowhere else.
    const strayed = [...(ra.sockets ?? []), ...(rb.sockets ?? [])].filter((u) => {
      try {
        return new URL(u, url).host !== `127.0.0.1:${WS_PORT}`;
      } catch {
        return true;
      }
    });

    const failures = [];
    if (!ra.ok) failures.push('tab A did not receive a message over the data channel');
    if (!rb.ok) failures.push('tab B did not receive a message over the data channel');
    if (ra.role === rb.role) failures.push(`both tabs took the same role (${ra.role})`);
    if (ra.contractKey !== rb.contractKey) failures.push('the two tabs derived different contract keys for one room');
    if (strayed.length) failures.push(`a socket was opened off the node: ${strayed.join(', ')}`);

    console.log('');
    if (failures.length) {
      for (const f of failures) console.log(`FAIL  ${f}`);
      process.exitCode = 1;
    } else {
      console.log('PASS  two browsers met through a Freenet contract and talked over WebRTC.');
      console.log(`PASS  the only socket either opened was to the node (${(ra.sockets ?? []).length + (rb.sockets ?? []).length} in total).`);
      console.log(`PASS  both derived the same room contract: ${ra.contractKey}`);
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
