// Linking a device across the Freenet boundary, where there is no pairing room
// to meet in — with a real node, a real container sandbox, and a real
// RTCPeerConnection.
//
// # What this is the proof against
//
// freenet-bridge.js links a device across the boundary through the node: the
// web copy there is served from this machine, finds the node, and joins the
// same contract room the container is in. That is one network, and it is what
// §12 fixed.
//
// It is not the case the reader reported. Theirs was `https://thesocial.website`
// — a page a node refuses outright, measured: the client API answers a loopback
// `Origin` with 101 and every other origin with 403, and `--allowed-host` does
// not change it (docs/FREENET.md §12.5). So that page has no contract door,
// the container has no tracker (its sandbox refuses the socket), and the two
// share *no mechanism at all*. No amount of opening doors can introduce them,
// and §12.8 recorded that as a limit of the app. It was a limit of the room.
//
// A sandboxed frame has real egress — WebRTC data channels and
// server-reflexive candidates both work in there (§2.1). What it cannot do is
// be introduced. So pairing gained a second rendezvous: the person carries a
// link code one way and a reply code back, and from there it is the same
// encrypted conversation under the same frame key (docs/FREENET.md §12.9,
// pairing.js). This scenario is that, run against the real thing, in both
// directions.
//
// # How the boundary is reproduced
//
// The public site cannot be served from here, and its origin is the whole
// reason a node refuses it — so what is reproduced is the *consequence*, which
// is the part the app can act on: a web copy with no node to find. It is served
// from `127.0.0.1` like the bridge's, but with `?node=off`, so it never asks
// and never gets a contract door. Against a live node it would be refused; here
// it declines to knock. Either way it has trackers and nothing else, the
// container has contracts and nothing else, and step 1 checks exactly that
// before anything tries to link.
//
// The two also cannot meet among tabs: BroadcastChannel is per origin, and a
// sandboxed frame without `allow-same-origin` has an opaque one.
//
// Skipped with a line saying why, rather than failing, when the tools or the
// Freenet build are missing.

import assert from 'node:assert/strict';

import { startServer } from '../../scripts/serve.js';
import { COLLECT_ERRORS, ROOT, freenetUnavailable, steps, withFreenetNode } from './freenet-node.js';

const WS_PORT = 7539;
const KEY_NAME = 'the-social-e2e-link';

/** The rows of the connections card: one per tracker, one per node. */
const connectionsIn = (app) =>
  app.evaluate(
    `JSON.stringify([...document.querySelectorAll('.status-list.trackers li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim()))`,
  );

/** Bring a tab up and, unless `name` is null, give it an identity. */
async function open(chrome, url, { name, frames }) {
  const page = await chrome.openPage(url, { frames, before: COLLECT_ERRORS });
  const app = frames ? await page.frame({ timeout: 60_000 }) : page;
  const who = name ?? 'the new device';
  await app.waitFor(`document.querySelector('.fatal, .welcome input[name=name], .composer textarea')`, {
    timeout: 90_000,
    message: `the app, or its failure page, for ${who}`,
  });
  const fatal = await app.evaluate(`document.querySelector('.fatal')?.innerText ?? null`);
  if (fatal) throw new Error(`${who} could not start: ${fatal}`);
  if (name === null) return { page, app, who };
  if (await app.evaluate(`!!document.querySelector('.welcome input[name=name]')`)) {
    await app.fill('.welcome input[name=name]', name);
    await app.fill('.welcome textarea[name=bio]', 'No room in common.');
    await app.click('.welcome button[type=submit]');
    await app.waitFor(`document.querySelector('.composer textarea')`, { timeout: 60_000, message: `the composer for ${name}` });
  }
  return { page, app, who };
}

/**
 * The whole exchange, as the person does it: two codes, carried.
 *
 * Deliberately one function for both directions. Which side is inside the
 * container changes nothing here, and that is the claim — the introduction
 * differs, the linking does not.
 *
 * @param newDevice  the tab on the welcome form
 * @param mainDevice the tab holding the identity
 * @param name       what the new device calls itself
 */
async function linkByCarriedCodes({ newDevice, mainDevice, name }) {
  // ---- the new device shows a link code
  await newDevice.app.waitFor(`document.querySelector('.welcome .link-open')`, { message: 'linking offered' });
  await newDevice.app.click('.welcome .link-open');
  await newDevice.app.waitFor(`document.querySelector('.link-dialog input[name=device-name]')?.value`, {
    message: 'a device name',
  });
  await newDevice.app.fill('.link-dialog input[name=device-name]', name);
  await newDevice.app.click('.link-dialog .link-start');
  await newDevice.app.waitFor(`/^\\w{5}-\\w{5}-\\w{5}-\\w{5}$/.test(document.querySelector('.link-code')?.textContent)`, {
    timeout: 30_000,
    message: 'the short code',
  });

  // Inside a container the long code is offered from the start, because the
  // short one cannot reach a page on the public site. Anywhere else it is a
  // button, because usually the short one is all anybody needs.
  if (!(await newDevice.app.evaluate(`!!document.querySelector('.link-across')`))) {
    await newDevice.app.waitFor(`document.querySelector('.link-across-open')`, { message: 'the offer of another way' });
    await newDevice.app.click('.link-across-open');
  }
  // Gathering candidates for a real offer takes a moment.
  await newDevice.app.waitFor(`document.querySelector('.link-across .code')?.value?.startsWith('p2pl1.')`, {
    timeout: 60_000,
    message: 'a link code',
  });
  const linkCode = await newDevice.app.evaluate(`document.querySelector('.link-across .code').value`);

  // ---- the main device takes it in the one field it has, and answers
  await mainDevice.app.evaluate(`location.hash = '#/me'`);
  await mainDevice.app.waitFor(`document.querySelector('.devices .device-add')`, { message: 'the devices card' });
  await mainDevice.app.click('.devices .device-add');
  await mainDevice.app.waitFor(`document.querySelector('.device-add-dialog input[name=code]')`, { message: 'the add dialog' });
  await mainDevice.app.fill('.device-add-dialog input[name=code]', linkCode);
  // One field for both kinds of code: a long one makes it a paste box, and the
  // button offers a reply instead of a link. Nobody is asked which case it is.
  await mainDevice.app.waitFor(
    `document.querySelector('.device-add-dialog textarea[name=code]')?.value === ${JSON.stringify(linkCode)}`,
    { message: 'the field taking a long code' },
  );
  await mainDevice.app.click('.device-add-dialog .device-add-submit');
  await mainDevice.app.waitFor(`document.querySelector('.device-add-reply .code')?.value?.startsWith('p2pl1a.')`, {
    timeout: 60_000,
    message: 'a reply code',
  });
  const replyCode = await mainDevice.app.evaluate(`document.querySelector('.device-add-reply .code').value`);

  // ---- and the person carries that back
  await newDevice.app.fill('.link-across textarea[name=link-reply]', replyCode);
  await newDevice.app.click('.link-across .link-across-send');

  return { linkCode, replyCode };
}

/** What the main device's Devices card lists, once the linking is done. */
async function devicesListedBy(tab, { timeout = 180_000 } = {}) {
  await tab.app.waitFor(`document.querySelectorAll('.devices .device-list li').length >= 2`, {
    timeout,
    message: `the new device in ${tab.who}'s devices card`,
  });
  return tab.app.evaluate(
    `JSON.stringify([...document.querySelectorAll('.devices .device-list li .device-name')].map((n) => n.textContent.trim()))`,
  );
}

/**
 * @param chrome      the launched browser
 * @param trackerUrl  the suite's mock tracker: the web copies' trackers are
 *                    live, and reach nothing the container can see
 * @param note        called with a line when the scenario is skipped
 */
export async function runFreenetLink({ chrome, trackerUrl, note = console.log }) {
  const { results, step } = steps();
  const why = await freenetUnavailable();
  if (why) {
    note(`skipped linking across the boundary: ${why}`);
    return results;
  }

  const trackerPort = new URL(trackerUrl).port;
  const tabs = [];
  let server = null;
  try {
    server = await startServer({ port: 0, root: ROOT });
    const webBase = `http://127.0.0.1:${server.address().port}/dist`;
    // `node=off`: no node is looked for, so this copy has trackers and nothing
    // else — which is what a page on the public site has, for a different
    // reason (see the header).
    const asPublicSite = (profile) =>
      `${webBase}/?profile=${profile}&lang=en&node=off&trackers=${encodeURIComponent(trackerUrl)}`;

    await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME }, async ({ url }) => {
      const web = await open(chrome, asPublicSite('linkweb'), { name: 'Wendy on the web', frames: false });
      tabs.push(web);
      const inside = await open(chrome, `${url}?profile=linkfn&lang=en`, { name: 'Fred on Freenet', frames: true });
      tabs.push(inside);

      await step('the two copies share no way of meeting — not a tracker, not a contract', async () => {
        for (const tab of [web, inside]) {
          await tab.app.evaluate(`location.hash = '#/network'`);
          await tab.app.waitFor(`document.querySelector('.status-list.trackers li')`, {
            timeout: 60_000,
            message: `the connections card at ${tab.who}`,
          });
        }
        // Nothing is being waited out here: `node=off` means the web copy never
        // looks for a node at all, so its lack of one is settled from the first
        // paint rather than pending (bootstrap.js `nodeHostFrom`).
        const webRows = JSON.parse(await connectionsIn(web.app));
        const insideRows = JSON.parse(await connectionsIn(inside.app));

        assert.ok(
          webRows.some((row) => row.includes(trackerPort)),
          `the web copy should be on the suite's tracker, got ${JSON.stringify(webRows)}`,
        );
        assert.ok(
          !webRows.some((row) => row.includes(String(WS_PORT))),
          `the web copy must have no node: that is the boundary, got ${JSON.stringify(webRows)}`,
        );
        assert.ok(
          insideRows.some((row) => row.includes(String(WS_PORT))),
          `the container copy should be talking to the node, got ${JSON.stringify(insideRows)}`,
        );
        assert.ok(
          !insideRows.some((row) => row.includes(trackerPort)),
          `the container copy must have no tracker: its sandbox refuses the socket, got ${JSON.stringify(insideRows)}`,
        );
      });

      await step('the reported case: a device inside Freenet joins an identity on the web', async () => {
        const phone = await open(chrome, `${url}?profile=linknew&lang=en`, { name: null, frames: true });
        tabs.push(phone);

        const { linkCode, replyCode } = await linkByCarriedCodes({
          newDevice: phone,
          mainDevice: web,
          name: 'The Freenet copy',
        });
        // Each code is its own format, so neither can be pasted where the other
        // belongs, and neither is an invite code (docs/FREENET.md §12.9).
        assert.ok(linkCode.startsWith('p2pl1.') && replyCode.startsWith('p2pl1a.'), 'the two codes are told apart');
        assert.ok(linkCode.length < 4_000, `a link code is a paste, not a file (${linkCode.length} characters)`);

        const listed = JSON.parse(await devicesListedBy(web));
        assert.ok(
          listed.includes('The Freenet copy'),
          `the web identity should now list the Freenet copy, got ${JSON.stringify(listed)}`,
        );

        // And the other half of it: the container copy is that identity now,
        // not a browser that was told it was. It reloads as a linked device,
        // so this is its next document.
        const reloaded = await phone.page.frame({ timeout: 60_000 });
        await reloaded.waitFor(`location.hash.includes('/me') && document.querySelector('.devices')`, {
          timeout: 120_000,
          message: 'the Freenet copy, reloaded as a device',
        });
        await reloaded.waitFor(
          `document.querySelector('.devices').innerText.includes('This browser is one of your devices')`,
          { timeout: 60_000, message: 'the Freenet copy saying whose device it is' },
        );
      });

      await step('and the other direction: the identity inside Freenet, the new device on the web', async () => {
        const browser = await open(chrome, asPublicSite('linknew2'), { name: null, frames: false });
        tabs.push(browser);

        await linkByCarriedCodes({ newDevice: browser, mainDevice: inside, name: 'A browser on the web' });

        const listed = JSON.parse(await devicesListedBy(inside));
        assert.ok(
          listed.includes('A browser on the web'),
          `the Freenet identity should now list the web browser, got ${JSON.stringify(listed)}`,
        );
        await browser.app.waitFor(
          `document.querySelector('.devices')?.innerText.includes('This browser is one of your devices')`,
          { timeout: 120_000, message: 'the web browser, reloaded as a device of the Freenet identity' },
        );
      });

      await step('and then they replicate: a post crosses a connection nobody introduced', async () => {
        // Linking two devices is not the same as the two copies being on one
        // network, and a reader who has just linked will say so: the pairing
        // connection is closed when the pairing ends and is never given to the
        // swarm (network.js `#hold`), so afterwards these two still have no way
        // to find each other and the peer count stays at nought.
        //
        // What carries posts across a boundary with no rendezvous is the same
        // answer as before — a connection the person introduces — and the app
        // has had one all along: an invite code (manual-signaling.js). Unlike a
        // pairing peer, an invite peer *is* handed to the swarm, so from the
        // moment it opens these two replicate like any other pair.
        for (const tab of [web, inside]) await tab.app.evaluate(`location.hash = '#/network'`);

        await web.app.waitFor(`document.querySelector('.invite-card .invite-create')`, { message: 'the invite card' });
        await web.app.click('.invite-card .invite-create');
        await web.app.waitFor(`document.querySelector('.invite-card .code')?.value?.startsWith('p2ps1.')`, {
          timeout: 60_000,
          message: 'an invite code on the web',
        });
        const invite = await web.app.evaluate(`document.querySelector('.invite-card .code').value`);

        await inside.app.waitFor(`document.querySelector('.invite-card .invite-have')`, {
          message: 'the invite card inside the container',
        });
        await inside.app.click('.invite-card .invite-have');
        await inside.app.waitFor(`document.querySelector('.invite-card textarea[name=invite]')`, { message: 'somewhere to paste it' });
        await inside.app.fill('.invite-card textarea[name=invite]', invite);
        await inside.app.click('.invite-card .invite-reply');
        await inside.app.waitFor(`document.querySelector('.invite-card .code')?.value?.startsWith('p2ps1.')`, {
          timeout: 60_000,
          message: 'a reply code inside the container',
        });
        const reply = await inside.app.evaluate(`document.querySelector('.invite-card .code').value`);

        await web.app.fill('.invite-card textarea[name=reply]', reply);
        await web.app.click('.invite-card .invite-connect');
        for (const tab of [web, inside]) {
          await tab.app.waitFor(`document.querySelector('.invite-card .invite-status.ok')`, {
            timeout: 120_000,
            message: `the connection open at ${tab.who}`,
          });
        }

        // A peer, and the card says where it came from: nothing introduced it.
        for (const tab of [web, inside]) {
          const sources = JSON.parse(
            await tab.app.evaluate(
              `JSON.stringify([...document.querySelectorAll('.status-list.peers li .badge')].map((b) => b.textContent))`,
            ),
          );
          assert.ok(sources.includes('invite'), `${tab.who} should hold a hand-made peer, got ${JSON.stringify(sources)}`);
        }

        // The connection is not the claim — replication is.
        await inside.app.evaluate(`location.hash = '#/home'`);
        await inside.app.waitFor(`document.querySelector('.composer textarea')`, { message: 'the composer inside Freenet' });
        await inside.app.fill('.composer textarea', 'Across a boundary with nothing in common.');
        await inside.app.click('.composer button[type=submit]');
        await inside.app.waitFor(`document.querySelector('.post .id')?.title`, { message: 'the post, and its author id' });
        const fred = await inside.app.evaluate(`document.querySelector('.post .id').title`);

        await web.app.evaluate(`location.hash = '#/u/${fred}'`);
        await web.app.waitFor(`document.body.innerText.includes('Across a boundary with nothing in common.')`, {
          timeout: 120_000,
          message: 'the Freenet copy’s post, read by the web copy',
        });
      });

      await step('nothing was thrown on either side of the boundary', async () => {
        // The two tabs that were never reloaded, so a read that fails here is a
        // failure and not a stale session: a device that has just linked
        // reloads itself, and its collector starts again empty anyway.
        for (const tab of [web, inside]) {
          const errors = await tab.app.evaluate('window.__errors ?? []');
          assert.deepEqual(errors, [], `${tab.who} reported ${JSON.stringify(errors)}`);
        }
      });
    });
  } catch (err) {
    results.push({ name: 'linking across the boundary', ok: false, error: err.message });
  } finally {
    for (const tab of tabs) await tab.page?.close?.().catch?.(() => {});
    server?.close();
  }

  return results;
}
