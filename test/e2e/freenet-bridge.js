// One network: a copy of the app inside Freenet and a copy on the open web,
// meeting each other through the same node.
//
// # The bug this is the proof against
//
// The app used to pick one discovery mechanism and only one: Freenet contracts
// where the build carried them, WebTorrent trackers everywhere else. Since only
// a container build carried them, it shipped as *two social networks* running
// the same code. A reader on Freenet and a reader on the web never met, never
// replicated a post to each other, and could not link a device across — which
// is how it was found: a code shown by the Freenet copy, typed into the web
// copy, and ten minutes of nothing, because the two devices were waiting in
// rooms of the same name on mechanisms that never touch (docs/FREENET.md §12).
//
// freenet-rendezvous.js proves two *container* tabs meet. Nothing proved the
// boundary was crossable, because until now it was not.
//
// # What is set up here
//
// One node, and two copies of the app that could hardly be less alike:
//
//   the container copy   served by the node, inside the sandbox, no tracker in
//                        reach, data in a delegate
//   the web copy         served over plain HTTP from dist/, outside any
//                        sandbox, trackers live, data in IndexedDB — talking to
//                        the node because it looked for one and found it
//                        (src/net/freenet-node.js)
//
// Two origins, two storage backends, two builds. A peer that shows up in both
// is the bridge, and one bridge is all a network needs.
//
// # Why the web copy is served from 127.0.0.1 and not from a hostname
//
// Measured, not assumed: a node refuses the client API to any origin that is
// not loopback. `Origin: http://127.0.0.1:<port>` and `http://localhost:<port>`
// get 101; `https://thesocial.website` and anything else get 403, and
// `--allowed-host` does not change it (Freenet 1.0.2). So the web copy that can
// bridge is one served from this machine — which is what this scenario serves.
// No auth token is needed: the node accepts operations from a plain page.
//
// Skipped with a line saying why, rather than failing, when the tools or the
// Freenet build are missing.

import assert from 'node:assert/strict';

import { startServer } from '../../scripts/serve.js';
import { COLLECT_ERRORS, ROOT, freenetUnavailable, steps, withFreenetNode } from './freenet-node.js';

const WS_PORT = 7531;
const KEY_NAME = 'the-social-e2e-bridge';

/** The peers a tab lists, with the badge saying which mechanism introduced each. */
const peersIn = (app) =>
  app.evaluate(
    `JSON.stringify([...document.querySelectorAll('.status-list.peers li')].map((li) => ({
      badge: li.querySelector('.badge')?.textContent ?? null,
      identified: !!li.querySelector('.author'),
    })))`,
  );

/** What the first status card says it is connected to, row by row. */
const connectionsIn = (app) =>
  app.evaluate(
    `JSON.stringify({
      title: document.querySelector('.card .section-title, .card h2, .card h3')?.textContent ?? null,
      rows: [...document.querySelectorAll('.status-list.trackers li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim()),
    })`,
  );

/** Bring a tab up and, unless `name` is null, give it an identity. */
async function open(chrome, url, { name, frames }) {
  const page = await chrome.openPage(url, { frames, before: COLLECT_ERRORS });
  const app = frames ? await page.frame({ timeout: 60_000 }) : page;
  await app.waitFor(`document.querySelector('.fatal, .welcome input[name=name], .composer textarea')`, {
    timeout: 90_000,
    message: `the app, or its failure page, for ${name ?? 'the new device'}`,
  });
  const fatal = await app.evaluate(`document.querySelector('.fatal')?.innerText ?? null`);
  if (fatal) throw new Error(`${name ?? 'the new device'} could not start: ${fatal}`);
  if (name === null) return { page, app };
  if (await app.evaluate(`!!document.querySelector('.welcome input[name=name]')`)) {
    await app.fill('.welcome input[name=name]', name);
    await app.fill('.welcome textarea[name=bio]', 'One network.');
    await app.click('.welcome button[type=submit]');
    await app.waitFor(`document.querySelector('.composer textarea')`, { timeout: 60_000, message: `the composer for ${name}` });
  }
  return { page, app };
}

/**
 * @param chrome      the launched browser
 * @param trackerUrl  the suite's mock tracker, so the web copy's trackers are
 *                    live without reaching the public ones
 * @param note        called with a line when the scenario is skipped
 */
export async function runFreenetBridge({ chrome, trackerUrl, note = console.log }) {
  const { results, step } = steps();
  const why = await freenetUnavailable();
  if (why) {
    note(`skipped the Freenet bridge: ${why}`);
    return results;
  }

  const tabs = [];
  let server = null;
  try {
    server = await startServer({ port: 0, root: ROOT });
    const webBase = `http://127.0.0.1:${server.address().port}/dist`;

    await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME }, async ({ url }) => {
      // The web copy is told where to look for a node, because the suite's node
      // is not on the default port. A reader needs no such hint: the default is
      // where a node listens.
      const web = await open(
        chrome,
        `${webBase}/?profile=bridgeweb&lang=en&node=127.0.0.1:${WS_PORT}&trackers=${encodeURIComponent(trackerUrl)}`,
        { name: 'Wendy on the web', frames: false },
      );
      tabs.push(web);
      const inside = await open(chrome, `${url}?profile=bridgefn&lang=en`, { name: 'Fred on Freenet', frames: true });
      tabs.push(inside);

      await step('the web copy finds a node on this machine and uses it as well as the trackers', async () => {
        await web.app.evaluate(`location.hash = '#/network'`);
        await web.app.waitFor(`document.querySelector('.status-list.trackers li')`, { message: 'the connections card' });
        // The probe runs on an interval, so give it a turn to answer.
        await web.app.waitFor(
          `[...document.querySelectorAll('.status-list.trackers li')].some((li) => /7531/.test(li.innerText))`,
          { timeout: 90_000, message: 'the node listed among the connections' },
        );
        const { rows } = JSON.parse(await connectionsIn(web.app));
        assert.ok(
          rows.some((row) => row.includes('127.0.0.1')),
          `the node should be one of the connections, got ${JSON.stringify(rows)}`,
        );
        assert.ok(
          rows.length >= 2,
          `the trackers must still be there: a node is an addition, not a replacement — got ${JSON.stringify(rows)}`,
        );
      });

      await step('the web copy and the Freenet copy find each other across the boundary', async () => {
        for (const [who, tab] of [
          ['the web copy', web],
          ['the Freenet copy', inside],
        ]) {
          await tab.app.evaluate(`location.hash = '#/network'`);
          // The peer this is waiting for is the one a contract introduced, so
          // that is what to wait for — not "a peer", which on the web side can
          // be satisfied by somebody a tracker brought instead, leaving the
          // next step to fail on a badge that was never going to say Freenet.
          await tab.app.waitFor(
            `[...document.querySelectorAll('.status-list.peers li')].some((li) => li.querySelector('.badge')?.textContent === 'Freenet')`,
            { timeout: 120_000, message: `a peer introduced by Freenet at ${who}` },
          );
        }
      });

      await step('each says the other came from Freenet — nothing else could have introduced them', async () => {
        // The container has no tracker in reach, so a connection there can only
        // be a contract's doing; the web copy is on trackers the container
        // cannot see, so the peer it has can only have come the same way.
        for (const [who, tab] of [
          ['the web copy', web],
          ['the Freenet copy', inside],
        ]) {
          const peers = JSON.parse(await peersIn(tab.app));
          assert.ok(
            peers.some((peer) => peer.badge === 'Freenet'),
            `${who} should name Freenet as where its peer came from, got ${JSON.stringify(peers)}`,
          );
        }
      });

      await step('a post crosses the boundary: one network, not two', async () => {
        // The connection is not the claim — replication is. The web copy opens
        // the Freenet copy's page, which joins that author's room on demand
        // (rooms.js, reason "viewing"), and the log arrives over the connection
        // a contract introduced. Nothing is followed: a room is enough, and
        // following would prove the same thing more slowly.
        await inside.app.evaluate(`location.hash = '#/home'`);
        await inside.app.waitFor(`document.querySelector('.composer textarea')`, { message: 'the composer inside Freenet' });
        await inside.app.fill('.composer textarea', 'Posted from inside Freenet.');
        await inside.app.click('.composer button[type=submit]');
        await inside.app.waitFor(`document.querySelector('.post .id')?.title`, { message: 'the post, and its author id' });
        const fred = await inside.app.evaluate(`document.querySelector('.post .id').title`);
        assert.ok(fred, 'the author id of the copy inside Freenet');

        await web.app.evaluate(`location.hash = '#/u/${fred}'`);
        await web.app.waitFor(`document.body.innerText.includes('Posted from inside Freenet.')`, {
          timeout: 120_000,
          message: 'the Freenet copy’s post, read by the web copy',
        });
      });

      await step('a device links across the boundary — the thing that hung for ten minutes', async () => {
        // Exactly the reported bug, in the direction it was reported: a code
        // shown by a copy of the app inside Freenet, typed into a copy outside
        // it. Both devices look in the pairing room through every mechanism
        // they have, so they are now in one room rather than two.
        const phone = await open(chrome, `${url}?profile=bridgelink&lang=en`, { name: null, frames: true });
        tabs.push(phone);
        await phone.app.waitFor(`document.querySelector('.welcome .link-open')`, { message: 'linking offered' });
        await phone.app.click('.welcome .link-open');
        await phone.app.waitFor(`document.querySelector('.link-dialog input[name=device-name]')?.value`, {
          message: 'a device name',
        });
        await phone.app.fill('.link-dialog input[name=device-name]', 'The Freenet copy');
        await phone.app.click('.link-dialog .link-start');
        await phone.app.waitFor(`/^\\w{5}-\\w{5}-\\w{5}-\\w{5}$/.test(document.querySelector('.link-code')?.textContent)`, {
          timeout: 30_000,
          message: 'a pairing code',
        });
        const code = await phone.app.evaluate(`document.querySelector('.link-code').textContent`);

        await web.app.evaluate(`location.hash = '#/me'`);
        await web.app.waitFor(`document.querySelector('.devices .device-add')`, { message: 'the devices card' });
        await web.app.click('.devices .device-add');
        await web.app.waitFor(`document.querySelector('.device-add-dialog input[name=code]')`, { message: 'the add dialog' });
        await web.app.fill('.device-add-dialog input[name=code]', code.toLowerCase());
        await web.app.click('.device-add-dialog .device-add-submit');
        await web.app.waitFor(`document.querySelector('.toast')?.textContent.includes('is now one of your devices')`, {
          timeout: 180_000,
          message: 'the Freenet device linked at the web device',
        });
      });

      await step('nothing was thrown on either side', async () => {
        for (const [who, tab] of [
          ['the web copy', web],
          ['the Freenet copy', inside],
        ]) {
          const errors = await tab.app.evaluate('window.__errors ?? []');
          assert.deepEqual(errors, [], `${who} reported ${JSON.stringify(errors)}`);
        }
      });
    });
  } catch (err) {
    results.push({ name: 'the Freenet bridge scenario', ok: false, error: err.message });
  } finally {
    for (const tab of tabs) await tab.page?.close?.().catch?.(() => {});
    server?.close();
  }

  return results;
}
