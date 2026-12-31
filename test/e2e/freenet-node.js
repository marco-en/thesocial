// A throwaway Freenet node with the app published to it, for the scenarios that
// need one (freenet-storage.js, freenet-rendezvous.js).
//
// Its own port, its own config, data and log directories in a temporary folder,
// all removed afterwards: an installed network node is never touched and
// nothing is published to the public network.
//
// Everything here is shared between the Freenet scenarios rather than copied
// into each, because what it sets up — a node, a signing key, a published site,
// the container URL the app runs at — is the part that has nothing to do with
// what any one of them is trying to prove.

import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sleep } from '../../scripts/lib/chrome.js';

export const ROOT = path.resolve(import.meta.dirname, '../..');

/**
 * Installed in every frame before its own scripts, so that an error thrown
 * inside the sandbox is still readable from outside it: the tab's own error
 * collector sees nothing that happens in a target it is not attached to.
 */
export const COLLECT_ERRORS = `
  window.__errors = [];
  window.addEventListener('error', (e) => window.__errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason && e.reason.message ? e.reason.message : e.reason)));
`;

export const run = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.once('error', reject);
    p.once('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}:\n${out}`))));
  });

export const onPath = (cmd) =>
  run('sh', ['-c', `command -v ${cmd}`])
    .then(() => true)
    .catch(() => false);

/**
 * Why a Freenet scenario cannot run here, or null if it can: the tools, and the
 * build that carries the two contracts. Not every checkout has the Rust
 * toolchain, and a scenario that cannot run should say so rather than fail.
 */
export async function freenetUnavailable(dist = path.join(ROOT, 'dist-freenet')) {
  if (!(await onPath('freenet')) || !(await onPath('fdev'))) return '`freenet` and `fdev` are not on PATH';
  // The Freenet build, not the web one: inside a container the app must not
  // carry its own Content-Security-Policy, or it refuses the node's injected
  // WebSocket shim and can never reach the node at all (vite.config.js
  // FOR_FREENET).
  for (const file of ['store.wasm', 'rendezvous.wasm']) {
    if (!existsSync(path.join(dist, file))) return `dist-freenet/${file} is missing (npm run build:freenet)`;
  }
  return null;
}

/**
 * Start a node, publish `dist` to it as a website, and hand the container URL
 * to `body`. Everything is torn down afterwards, whatever `body` does.
 *
 * @param {object}   options
 * @param {number}   options.port      the node's WebSocket API port
 * @param {string}   options.keyName   the throwaway website signing key
 * @param {string}   [options.dist]    what to publish
 * @param {Function} body              ({ url, port }) => Promise
 */
export async function withFreenetNode({ port, keyName, dist = path.join(ROOT, 'dist-freenet') }, body) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'the-social-freenet-'));
  const dirs = { config: path.join(tmp, 'config'), data: path.join(tmp, 'data'), log: path.join(tmp, 'log') };
  for (const d of Object.values(dirs)) await mkdir(d, { recursive: true });
  const env = { ...process.env, CONFIG_DIR: dirs.config, PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH}` };

  let node;
  try {
    node = spawn(
      'freenet',
      ['local', '--ws-api-port', String(port), '--config-dir', dirs.config, '--data-dir', dirs.data, '--log-dir', dirs.log],
      { stdio: ['ignore', 'pipe', 'pipe'], env },
    );
    node.stdout.on('data', () => {});
    node.stderr.on('data', () => {});

    const deadline = Date.now() + 60_000;
    for (;;) {
      if (Date.now() > deadline) throw new Error('the node did not start listening');
      try {
        await fetch(`http://127.0.0.1:${port}/`);
        break;
      } catch {
        await sleep(300);
      }
    }

    try {
      await run('fdev', ['website', 'init', keyName], { env });
    } catch (e) {
      if (!/exists/i.test(String(e))) throw e;
    }
    const published = await run('fdev', ['-p', String(port), 'website', 'publish', dist, '--key', keyName], { env }).catch(
      async (e) => {
        if (/already|version/i.test(String(e))) {
          return run('fdev', ['-p', String(port), 'website', 'update', dist, '--key', keyName], { env });
        }
        throw e;
      },
    );
    const siteKey = published.match(/contract\/web\/([1-9A-HJ-NP-Za-km-z]+)/)?.[1];
    if (!siteKey) throw new Error(`could not read the site key from:\n${published}`);

    return await body({ port, url: `http://127.0.0.1:${port}/v1/contract/web/${siteKey}/` });
  } finally {
    node?.kill('SIGTERM');
    await sleep(500);
    node?.kill('SIGKILL');
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

/** The step recorder every scenario here reports with. */
export function steps() {
  const results = [];
  return {
    results,
    step: async (name, fn) => {
      const started = Date.now();
      try {
        await fn();
        results.push({ name, ok: true, ms: Date.now() - started });
      } catch (err) {
        results.push({ name, ok: false, error: err.message });
      }
    },
  };
}
