// Two copies of The Social, running inside Freenet, finding each other through
// a contract.
//
// What this proves that nothing else does. freenet/rendezvous/ proves that two
// browsers *can* meet in a Freenet contract, with a page written for that
// purpose; test/freenet-signaling.test.js proves the app's side of it is right,
// against a node that is a stub. This is the app itself — its swarm, its rooms,
// its connection limit, its real WebRTC transport — meeting itself inside the
// sandbox, with the node as the only thing in between.
//
// It is also the only place that shows there is no tracker in the way. Inside a
// container the shell refuses every outbound socket but the node's
// (docs/FREENET.md §2), so a connection here cannot have been introduced by
// anything else: no tracker is reachable, and two frames with opaque origins
// cannot even reach each other over BroadcastChannel. Two tabs connecting means
// the contract introduced them.
//
// It ends with the thing that was expected not to work: linking a second
// device. A delegate's secrets do not sync between devices
// (freenet-core#3050), from which docs/FREENET.md concluded that device
// linking was absent in a Freenet build — but linking does not move secrets,
// it makes a new device key and copies the logs over a connection the two
// devices make themselves, and inside a container that connection comes from
// a contract like any other. So the last steps here link one.
//
// Both tabs are one browser and one node, so this says nothing about contract
// state moving between nodes on the real network — the thing docs/FREENET.md
// §7.6 still lists as unmeasured.
//
// Skipped with a line saying why, rather than failing, when the tools or the
// Freenet build are missing.

import assert from 'node:assert/strict';

import { COLLECT_ERRORS, freenetUnavailable, steps, withFreenetNode } from './freenet-node.js';

const WS_PORT = 7529;
const KEY_NAME = 'the-social-e2e-rendezvous';

/**
 * Bring one tab up inside the container and give it an identity — or, with
 * `name: null`, leave it on the welcome form, which is where a new device is
 * offered the choice of linking to an existing one.
 */
async function join(chrome, url, { profile, name }) {
  const page = await chrome.openPage(`${url}?profile=${profile}&lang=en`, { frames: true, before: COLLECT_ERRORS });
  const app = await page.frame({ timeout: 60_000 });
  await app.waitFor(`document.querySelector('.fatal, .welcome input[name=name], .composer textarea')`, {
    timeout: 90_000,
    message: `the app, or its failure page, for ${name}`,
  });
  const fatal = await app.evaluate(`document.querySelector('.fatal')?.innerText ?? null`);
  if (fatal) throw new Error(`${name} could not start inside the container: ${fatal}`);
  if (name !== null && (await app.evaluate(`!!document.querySelector('.welcome input[name=name]')`))) {
    await app.fill('.welcome input[name=name]', name);
    await app.fill('.welcome textarea[name=bio]', 'Met through a contract.');
    await app.click('.welcome button[type=submit]');
    await app.waitFor(`document.querySelector('.composer textarea')`, { timeout: 60_000, message: `the composer for ${name}` });
  }
  if (name === null) return { page, app, name: `${profile} (not yet anybody)` };
  // The network page is where the app says what it is connected to and how.
  await app.evaluate(`location.hash = '#/network'`);
  await app.waitFor(`document.querySelector('.status-list.peers, main')`, { message: `the network page for ${name}` });
  return { page, app, name };
}

/** The peers one tab lists, with the badge saying where each came from. */
const peersIn = (tab) =>
  tab.app.evaluate(
    `JSON.stringify([...document.querySelectorAll('.status-list.peers li')].map((li) => ({
      badge: li.querySelector('.badge')?.textContent ?? null,
      handshaking: !li.querySelector('.author'),
    })))`,
  );

/**
 * @param chrome  the launched browser
 * @param note    called with a line when the scenario is skipped
 */
export async function runFreenetRendezvous({ chrome, note = console.log }) {
  const { results, step } = steps();
  const why = await freenetUnavailable();
  if (why) {
    note(`skipped the Freenet rendezvous: ${why}`);
    return results;
  }

  const tabs = [];
  try {
    await withFreenetNode({ port: WS_PORT, keyName: KEY_NAME }, async ({ url }) => {
      // Two profiles in one container: two identities, two swarms, one node —
      // and one delegate store, which they share by prefix (freenet-backend.js).
      tabs.push(await join(chrome, url, { profile: 'a', name: 'Ada' }));
      tabs.push(await join(chrome, url, { profile: 'b', name: 'Bruno' }));
      const [a, b] = tabs;

      await step('two copies of the app inside Freenet find each other with no tracker in reach', async () => {
        // A room is entered, a hello is published, the other peer reads it and
        // dials: several round trips through a contract, so this is generous.
        for (const tab of [a, b]) {
          await tab.app.waitFor(`document.querySelectorAll('.status-list.peers li').length >= 1`, {
            timeout: 120_000,
            message: `a peer at ${tab.name}`,
          });
        }
      });

      await step('the connection is reported as having come from Freenet', async () => {
        for (const tab of [a, b]) {
          const peers = JSON.parse(await peersIn(tab));
          assert.ok(
            // The label, not the raw source word: a peer found this way is
            // named in the reader's language like every other
            // (docs/FREENET.md §6 Phase 3, step 10).
            peers.some((peer) => peer.badge === 'Freenet'),
            `${tab.name} should have a peer introduced by a contract, got ${JSON.stringify(peers)}`,
          );
        }
      });

      await step('the handshake completes: each side identifies the other', async () => {
        for (const tab of [a, b]) {
          await tab.app.waitFor(
            `[...document.querySelectorAll('.status-list.peers li')].some((li) => li.querySelector('.author'))`,
            { timeout: 60_000, message: `an identified peer at ${tab.name}` },
          );
        }
      });

      await step('the app says where it is running, and what is missing there', async () => {
        // Step 10 of Phase 3: the page is on #/network already.
        const card = await a.app.evaluate(`document.querySelector('.card.in-freenet')?.innerText ?? null`);
        assert.ok(card, 'a copy of the app inside a container should say so');
        for (const line of ['Running on Freenet', 'lock-screen notifications', 'camera']) {
          assert.ok(card.includes(line), `the card should mention ${line}, got: ${card}`);
        }
        // And the switch that starts discovery describes what it starts.
        const discovery = await a.app.evaluate(`document.querySelector('.card .toggle')?.innerText ?? null`);
        assert.ok(/Freenet/.test(discovery ?? ''), `the discovery switch should name Freenet, got: ${discovery}`);
        // Nothing offers what cannot work here: no push switches, no camera.
        assert.equal(await a.app.evaluate(`!!document.querySelector('input[name=pushWake]')`), false, 'push is offered');
        assert.equal(await a.app.evaluate(`!!document.querySelector('.push-in-freenet')`), true, 'push is not explained');
        await a.app.evaluate(`location.hash = '#/home'`);
        await a.app.waitFor(`document.querySelector('.composer textarea')`, { message: 'the composer' });
        assert.equal(await a.app.evaluate(`!!document.querySelector('.composer .record')`), false, 'the camera is offered');
      });

      await step('a second device links to one of them, through a contract', async () => {
        // Expected to be impossible (freenet-core#3050) and measured to work:
        // the new device shows a code, the main device takes it, and the two
        // find each other in a pairing room that is a contract.
        const phone = await join(chrome, url, { profile: 'c', name: null });
        tabs.push(phone);
        await phone.app.waitFor(`document.querySelector('.welcome .link-open')`, { message: 'linking offered' });
        await phone.app.click('.welcome .link-open');
        await phone.app.waitFor(`document.querySelector('.link-dialog input[name=device-name]')?.value`, { message: 'a device name' });
        await phone.app.fill('.link-dialog input[name=device-name]', 'Ada’s phone');
        await phone.app.click('.link-dialog .link-start');
        await phone.app.waitFor(`/^\\w{5}-\\w{5}-\\w{5}-\\w{5}$/.test(document.querySelector('.link-code')?.textContent)`, {
          timeout: 30_000,
          message: 'a pairing code',
        });
        const code = await phone.app.evaluate(`document.querySelector('.link-code').textContent`);

        await a.app.evaluate(`location.hash = '#/me'`);
        await a.app.waitFor(`document.querySelector('.devices .device-add')`, { message: 'the devices card' });
        await a.app.click('.devices .device-add');
        await a.app.waitFor(`document.querySelector('.device-add-dialog input[name=code]')`, { message: 'the add dialog' });
        await a.app.fill('.device-add-dialog input[name=code]', code.toLowerCase());
        await a.app.click('.device-add-dialog .device-add-submit');
        await a.app.waitFor(`document.querySelector('.toast')?.textContent.includes('is now one of your devices')`, {
          timeout: 120_000,
          message: 'the phone linked at the main device',
        });
      });

      await step('nothing was thrown on the way', async () => {
        for (const tab of [a, b]) {
          const errors = await tab.app.evaluate('window.__errors ?? []');
          assert.deepEqual(errors, [], `${tab.name} reported ${JSON.stringify(errors)}`);
        }
      });
    });
  } catch (err) {
    results.push({ name: 'the Freenet rendezvous scenario', ok: false, error: err.message });
  } finally {
    for (const tab of tabs) await tab.page?.close?.().catch?.(() => {});
  }

  return results;
}
