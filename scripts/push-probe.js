// The gate for stage 5 (docs/NOTIFICATIONS.md §5.2, unit 5.1).
//
//   node scripts/push-probe.js [port]       (default 8099)
//
// Then open the printed address in Chrome, in Firefox and in Safari, press the
// button, and copy what this prints into §5.2 of the design.
//
// ---------------------------------------------------------------------------
//
// The whole of stage 5 rests on one claim, and the claim is **not in any RFC**:
// that a push service will answer an ordinary cross-origin POST from a web
// page. RFC 8030 defines the request an "application server" makes and says
// nothing whatever about CORS; the belief that a browser may make it comes
// from how Google, Mozilla and Apple actually run their endpoints. That is a
// fine thing to depend on and a terrible thing to assume, because if it is
// false then no peer's browser can ever wake anybody's phone and the rest of
// §5 is wasted work — so it is checked first, by hand, against the three real
// push services, before a line of the sender is written.
//
// This cannot be a `npm test` test and it cannot be an e2e test. A real
// subscription needs a real browser signed in to a real push service: headless
// Chrome has no FCM connection, and no harness can give it one. So the probe
// is a page, a person, and three browsers.
//
// What it asks, in order, and why each is worth asking separately:
//
//   1. **Does subscribing work at all?** On iOS this is the one that fails
//      unless the page has been added to the Home Screen (§5.8).
//   2. **Does the endpoint answer a cross-origin POST?** Sent deliberately
//      *wrong* — no VAPID, no body — so that an answer of 400 or 401 is a
//      success: what is being tested is whether the browser let us read a
//      status code at all. A `TypeError` here is the claim above being false.
//   3. **Does a properly encrypted, properly signed push go through?** This is
//      src/core/push.js against a real push service rather than against the
//      RFC's example, so it is also the only check that our RFC 8291 and RFC
//      8292 implementations are right about something that matters.
//   4. **Does it arrive?** The probe's own service worker reports the push
//      back to the page, which is the only way to see that the payload
//      decrypted at the other end.
//
// The results are posted back here and printed. Nothing is stored and nothing
// leaves this machine except the push itself, which carries the fixed string
// "probe" and goes to the browser that asked for it.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8099);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

/**
 * Only the probe page and the modules it imports. A probe that served the
 * whole repository would be a web server for the working tree, which is not
 * a thing to start casually even on a loopback address.
 */
const ALLOWED = [/^\/scripts\/probe\/[\w.-]+$/, /^\/src\/core\/[\w.-]+$/];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/result') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.writeHead(204, { 'access-control-allow-origin': '*' }).end();
    report(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    return;
  }

  const file = url.pathname === '/' ? '/scripts/probe/index.html' : url.pathname;
  if (!ALLOWED.some((pattern) => pattern.test(file))) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  try {
    const body = await readFile(path.join(ROOT, file));
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      // The probe's worker has to control the page it was registered from.
      'service-worker-allowed': '/',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
});

const PASS = '\u001b[32m✓\u001b[0m';
const FAIL = '\u001b[31m✗\u001b[0m';
const SKIP = '\u001b[33m–\u001b[0m';

function report(result) {
  const mark = (step) => (step.ok === true ? PASS : step.ok === false ? FAIL : SKIP);
  console.log(`\n── ${result.browser} ──`);
  if (result.origin) console.log(`   push service: ${result.origin}`);
  for (const step of result.steps) {
    console.log(`   ${mark(step)} ${step.name}${step.detail ? ` — ${step.detail}` : ''}`);
  }
  const corsStep = result.steps.find((step) => step.name.startsWith('cross-origin'));
  if (corsStep?.ok === false) {
    console.log('\n   This vendor refuses a cross-origin POST. Push to users of this');
    console.log('   browser does not work, and the rest of the design is unaffected:');
    console.log('   the wake key simply has no taker (§5.2).');
  }
  if (result.origin) {
    console.log(`\n   For the live site's CSP, this origin must be in connect-src:\n   ${result.origin}`);
  }
  console.log('');
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`
Web Push probe (docs/NOTIFICATIONS.md §5.2, unit 5.1)

  Open  http://127.0.0.1:${PORT}/  in each of Chrome, Firefox and Safari and
  press the button. Results are printed here.

  http://127.0.0.1 is a secure context, so the Push API is available; on iOS
  the page must be added to the Home Screen first (§5.8), which needs the
  address reachable from the phone — serve it on the LAN and use https, or
  test iOS against a deployed copy.

  Ctrl-C to stop.
`);
});
