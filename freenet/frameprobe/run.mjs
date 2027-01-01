#!/usr/bin/env node
// The whole probe in one command, against a node that did not exist a minute
// ago and will not exist a minute after:
//
//   node freenet/frameprobe/run.mjs
//
// Publishes inner/ to a throwaway node, reads the headers the node serves the
// container URL with, then opens outer.html in headless Chrome and reports
// what crossed. The headers are read here rather than in the browser because
// the one question that decides everything — may another origin frame this
// page at all — is answered by a header and not by anything the frame can say
// once it has failed to load.
//
// Nothing installed is touched: its own port, its own config, data and log
// directories, all removed afterwards (test/e2e/freenet-node.js).

import path from 'node:path';

import { launchChrome } from '../../scripts/lib/chrome.js';
import { startServer } from '../../scripts/serve.js';
import { ROOT, freenetUnavailable, withFreenetNode } from '../../test/e2e/freenet-node.js';

const HERE = path.join(ROOT, 'freenet/frameprobe');
const WS_PORT = Number(process.argv[process.argv.indexOf('--port') + 1] || 7541);

// The app's Freenet build is not needed — this publishes inner/, not the app —
// so only the toolchain matters.
const why = await freenetUnavailable();
if (why && !/dist-freenet/.test(why)) {
  console.log(`cannot run: ${why}`);
  process.exit(1);
}

await withFreenetNode({ port: WS_PORT, keyName: 'the-social-frameprobe', dist: path.join(HERE, 'inner') }, async ({ url }) => {
  console.log(`container URL  ${url}\n`);

  // ------------------------------------------------- Q1, which needs no browser
  const res = await fetch(url);
  const xfo = res.headers.get('x-frame-options');
  const csp = res.headers.get('content-security-policy') ?? '';
  const ancestors = /frame-ancestors([^;]*)/i.exec(csp)?.[1]?.trim() ?? null;
  console.log('--- headers on the container URL ---');
  console.log(`  status            ${res.status}`);
  console.log(`  x-frame-options   ${xfo ?? '(absent)'}`);
  console.log(`  frame-ancestors   ${ancestors ?? '(absent)'}`);
  console.log(`  content-security-policy\n    ${csp.replace(/;\s*/g, ';\n    ')}`);

  const framable = !/\bDENY\b|\bSAMEORIGIN\b/i.test(xfo ?? '') && ancestors !== "'none'";
  console.log(`\n  may another origin frame this page?  ${framable ? 'possibly' : 'NO'}`);
  if (!framable) {
    console.log('\nQ1 fails, so Q2 to Q4 cannot be asked: the frame never loads, and a');
    console.log('page that never loads sends and receives nothing. The browser run below');
    console.log('will say the same thing more slowly.\n');
  }

  // ---------------------------------------------------------- Q2 to Q4, in a tab
  const server = await startServer({ port: 0, root: HERE });
  const chrome = await launchChrome();
  try {
    const page = await chrome.openPage(
      `http://127.0.0.1:${server.address().port}/outer.html?site=${encodeURIComponent(url)}`,
    );
    const raw = await page.waitFor('window.__probeResult && window.__probeResult.done && JSON.stringify(window.__probeResult)', {
      timeout: 60_000,
      message: 'the probe to finish',
    });
    const result = JSON.parse(raw);
    console.log('--- what crossed ---');
    for (const [key, label] of [
      ['outward', 'a message out of the node’s page'],
      ['inward', 'a message into it'],
      ['inwardByIndex', 'a message in, addressed by frame index'],
    ]) {
      console.log(`  ${String(result[key]).padEnd(6)} ${label}`);
    }
    if (result.originSeenByInner) console.log(`  origin the inner page saw: ${result.originSeenByInner}`);
    if (result.originSeenByOuter) console.log(`  origin the outer page saw: ${result.originSeenByOuter}`);

    const go = framable && result.outward && (result.inward || result.inwardByIndex);
    console.log(`\n${go ? 'GO — a channel exists.' : 'NO-GO — there is no channel.'}`);
    process.exitCode = go ? 0 : 1;
  } finally {
    await chrome.close();
    server.close();
  }
});
