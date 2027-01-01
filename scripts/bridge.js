#!/usr/bin/env node
// Run this machine as a bridge between the two halves of the network.
//
//   npm run bridge                       serve dist/ on 127.0.0.1:8080
//   npm run bridge -- --port 9000        somewhere else
//   npm run bridge -- --node 127.0.0.1:7510   a node on a non-default port
//   npm run bridge -- --build            rebuild dist/ first, even if it is there
//
// # What a bridge is, and why this script is three lines of work
//
// The app has two ways of finding people: WebTorrent trackers, and Freenet
// rendezvous contracts. Which ones a copy can use is decided by where it was
// served from, and nothing else:
//
//   a page on thesocial.website   trackers only. A node refuses the client API
//                                 to any origin that is not loopback — 403,
//                                 measured, and `--allowed-host` does not
//                                 change it (docs/FREENET.md §12.5).
//   a page inside a container     contracts only. The node sandboxes the frame
//                                 with `connect-src` pointing at itself and
//                                 swaps in a WebSocket that refuses every other
//                                 destination (docs/FREENET.md §2).
//   a page served from here       BOTH. It is an ordinary web page, so trackers
//                                 work; its origin is loopback, so the node
//                                 answers it.
//
// That third case is the bridge, and the app already does all of it by itself:
// `canReachNode` says yes on a loopback hostname, `findNode` keeps asking until
// a node appears, and `useRendezvous` switches the second door on when one
// does (src/bootstrap.js, src/net/freenet-node.js). There is no bridge mode, no
// flag and no relaying code, because a bridge is not a kind of peer — it is a
// peer that happens to be standing in both rooms. Proven end to end, post and
// all, in test/e2e/freenet-bridge.js.
//
// So all this script does is serve the ordinary web build from an origin the
// node will talk to, and then tell the truth about what it found. Everything
// interesting happens in the browser tab it points you at.
//
// # Why it never refuses to start
//
// No node answering is not an error here. The tab probes again every minute
// and lights the second door the moment one appears, so starting the node
// afterwards works and needs no reload — this script just says which state it
// is in, and says so again when that changes. Nobody should have to restart
// anything, or read a failure, to end up where they were going.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer } from './serve.js';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(HERE, 'dist');

const valueOf = (name, fallback = null) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(name);

const PORT = Number(valueOf('--port', process.env.PORT ?? '8080'));
const NODE_HOST = valueOf('--node', '127.0.0.1:7509');
const DEFAULT_NODE_HOST = '127.0.0.1:7509';

const say = (line = '') => console.log(line);

/** Run a command, inheriting the terminal, and resolve to its exit code. */
const runVisibly = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: HERE, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', resolve);
  });

/**
 * Whether a node answers on `host` at all. Any HTTP reply counts: what this
 * rules out is "nothing is listening". Whether the node will go on to accept
 * the client API is the browser's question, not this one's — and the browser
 * asks it properly, with an Origin the node can judge.
 */
async function nodeAnswering(host) {
  try {
    await fetch(`http://${host}/`, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------- the build

if (flag('--build') || !existsSync(path.join(DIST, 'index.html'))) {
  say(existsSync(DIST) ? 'rebuilding dist/ …' : 'no dist/ yet — building it …');
  const code = await runVisibly('npm', ['run', 'build']);
  if (code !== 0) {
    say('');
    say('the build failed, so there is nothing to serve. Fix that and run this again.');
    process.exit(code ?? 1);
  }
  say('');
}

// ---------------------------------------------------------------- the server

const server = await startServer({ port: PORT, host: '127.0.0.1', root: DIST });
const actualPort = server.address().port;
// The app looks at 127.0.0.1:7509 unless told otherwise, so only a different
// node needs saying in the URL. A `?node=` on a public page is ignored by
// design, which is why this URL has to be the loopback one (bootstrap.js).
const url =
  `http://127.0.0.1:${actualPort}/` + (NODE_HOST === DEFAULT_NODE_HOST ? '' : `?node=${encodeURIComponent(NODE_HOST)}`);

say('The Social — bridge');
say('');
say(`  open   ${url}`);
say(`  node   ${NODE_HOST}`);
say(`  serving ${path.relative(HERE, DIST)}/`);
say('');
say('This tab is a peer with both doors: trackers, and Freenet contracts through');
say('the node on this machine. While it is open, posts cross between the people');
say('each side can reach. Sign in to the same account as your other devices —');
say('Me → Devices → Add a device — or follow whoever you want carried across.');
say('');
say('Leave it open. Closing the tab closes the bridge; nothing else breaks.');
say('');

// ------------------------------------------------------------- watching 7509

let nodeUp = null;
async function checkNode() {
  const up = await nodeAnswering(NODE_HOST);
  if (up === nodeUp) return;
  nodeUp = up;
  if (up) {
    say(`· a node is answering on ${NODE_HOST} — the tab picks it up within a minute, no reload needed`);
  } else {
    say(`· no node answering on ${NODE_HOST} yet. Start one with \`freenet network\` and this keeps going on`);
    say('  trackers alone until it does; the tab asks again every minute.');
  }
}
await checkNode();
const watch = setInterval(() => void checkNode(), 15_000);

const stop = () => {
  clearInterval(watch);
  server.close();
  say('');
  say('bridge closed.');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
