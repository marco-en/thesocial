// End-to-end scenario: two people use the real app in two tabs of one headless
// Chrome. Tabs find each other over BroadcastChannel and the mock tracker
// (never real trackers). Run by scripts/test-browser.js on the built app.
//
// Selectors use the class names the UI components set for this purpose
// (.composer, .post, .like, .status-list…), not Material UI's own classes.

import assert from 'node:assert/strict';
import path from 'node:path';
import { createIdentity } from '../../src/core/identity.js';
import { hashB64url } from '../../src/core/crypto.js';
import { utf8 } from '../../src/core/encoding.js';
import { Store } from '../../src/core/store.js';
import { MemoryBackend } from '../../src/core/memory-backend.js';
import { encodeSeed } from '../../src/core/seed.js';
import { LANGUAGES } from '../../src/ui/i18n/languages.js';
import { messages as ar } from '../../src/ui/i18n/messages/ar.js';

const js = (value) => JSON.stringify(value);

/** DOM helpers evaluated inside a page. */
function ui(page) {
  return {
    page,
    fill: (selector, value) => page.fill(selector, value),
    click: (selector) =>
      page.evaluate(`(() => {
        const el = document.querySelector(${js(selector)});
        if (!el) throw new Error('missing ' + ${js(selector)});
        el.click();
      })()`),
    /**
     * Go to a page, and wait until that page is the one on screen.
     *
     * Setting `location.hash` returns before React has committed the new
     * route, so for a frame or two the previous page is still rendered under
     * the new address — and a `waitFor` that follows can be satisfied by it.
     * Measured: a reply dialog opened on the thread page this step had just
     * left, and was destroyed 17 ms later when the route committed, which read
     * as "the composer does not show the post being answered" once or twice in
     * every three runs.
     *
     * The shell marks the route it has rendered (AppShell.jsx). Comparing it
     * with the *current* hash rather than the requested one is deliberate:
     * some routes redirect (a device id to its person, an unknown path to
     * home), so what is waited for is "the render has caught up with the
     * address", whatever the address turned out to be.
     */
    go: async (hash) => {
      await page.evaluate(`location.hash = ${js(hash)}`);
      // The path only: a link can carry a post with it in `?s=` (DESIGN.md
      // §4.4), and that query is part of the hash but not of the route.
      await page.waitFor(`document.querySelector('.content')?.dataset.route === (location.hash.replace(/^#/, '').split('?')[0] || '/')`, {
        message: `the ${hash} page to be the one on screen`,
      });
    },
    text: (selector) => page.evaluate(`document.querySelector(${js(selector)})?.textContent ?? null`),
    /**
     * Whether a bubble with this text is anywhere in the open conversation.
     * `side` is 'mine' or 'theirs'. A conversation holding several messages
     * makes `querySelector('.dm.mine .dm-text')` the *first* of them, which is
     * the wrong question once there is more than one.
     */
    saidExpr: (side, text) =>
      `[...document.querySelectorAll('.dm.${side} .dm-text')].some((el) => el.textContent === ${js(text)})`,
    /** The post card whose text equals `text`, as a selector-friendly check. */
    postExpr: (text, inner = '') =>
      `[...document.querySelectorAll('.post')].find((p) => p.querySelector('.post-text')?.textContent === ${js(text)})${inner}`,
  };
}

/**
 * How many messages of `author` this browser profile holds in IndexedDB. Read
 * from storage rather than from the interface, so that a log purged by a block
 * (DESIGN.md §7.3) can be told apart from one merely hidden by a mute.
 */
function heldFor(u, profile, author) {
  return u.page.evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(${js(`p2p-social/${profile}`)});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise((resolve, reject) => {
      const request = db.transaction('messages', 'readonly').objectStore('messages').index('author').getAll(${js(author)});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return rows.length;
  })()`);
}

async function createProfile(u, name, bio) {
  await u.page.waitFor(`document.querySelector('.welcome input[name=name]')`, { message: `${name}: welcome form` });
  await u.fill('.welcome input[name=name]', name);
  await u.fill('.welcome textarea[name=bio]', bio);
  await u.click('.welcome button[type=submit]');
  await u.page.waitFor(`document.querySelector('.composer textarea')`, { message: `${name}: composer after onboarding` });
}

async function post(u, text) {
  await u.page.waitFor(`document.querySelector('.composer textarea')`, { message: 'composer' }); // just after a route change it may not be there yet
  await u.fill('.composer textarea', text);
  await u.click('.composer button[type=submit]');
  await u.page.waitFor(u.postExpr(text), { message: `own post "${text}"` });
}

/** `base`: URL of the built app, without a trailing slash. */
export async function runAppScenario({ chrome, base, trackerUrl, screenshotDir = null }) {
  const results = [];
  const step = async (name, fn) => {
    const started = Date.now();
    // Named on stderr as it starts, so a run that wedges says where. Results
    // themselves are printed together at the end, by the runner.
    if (process.env.WISP_TRACE) process.stderr.write(`  … ${name}\n`);
    try {
      await fn();
      results.push({ name, ok: true, ms: Date.now() - started });
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
      throw err; // later steps depend on earlier ones
    }
  };
  const shot = async (page, name) => screenshotDir && page.screenshot(path.join(screenshotDir, `${name}.png`));
  // lang=en: the steps below look for English wording, so the interface must
  // not follow the language of whichever machine runs the tests.
  //
  // node=off: and discovery must not follow whether the machine happens to be
  // running a Freenet node. The web build looks for one and uses it when it
  // finds one (src/net/freenet-node.js, docs/FREENET.md §12), which is right in
  // the app and wrong in a test — these steps are about the tracker the suite
  // started itself, and a developer's own node would put real peers in them.
  const appUrl = (profile) =>
    `${base}/?profile=${profile}&lang=en&node=off&trackers=${encodeURIComponent(trackerUrl)}`;

  let alice, alice2, alicePhone, bob, carol, daveUi, aliceId, bobId, groupId;
  try {
    await step('alice creates a profile and posts', async () => {
      alice = ui(await chrome.openPage(appUrl('alice')));
      if (screenshotDir) await alice.page.setColorScheme('light'); // headless defaults to dark
      await shot(alice.page, '01-welcome');
      await createProfile(alice, 'Alice', 'Distributed systems enthusiast.');
      await post(alice, 'Hello from Alice! 👋');
      aliceId = await alice.page.evaluate(`document.querySelector('.post .id').title`);
    });

    await step('bob joins and the tabs connect', async () => {
      // Bob's browser has no push service (docs/NOTIFICATIONS.md §5.2): the
      // capability is taken away before the app's own script runs, which is
      // the only moment it can be made to look absent. This is how most of
      // the world's browsers look to this app — Firefox on Linux, an iPhone
      // that has not been installed, a private window — and the whole of unit
      // 5.6's gate is that it costs one disabled row and nothing else.
      bob = ui(await chrome.openPage(appUrl('bob'), { before: 'delete window.PushManager;' }));
      if (screenshotDir) await bob.page.setColorScheme('light');
      await createProfile(bob, 'Bob', 'Here for the gossip.');
      await bob.page.waitFor(`document.querySelector('.net-pill').textContent.includes('1 peer')`, { message: 'bob: 1 peer' });
      await alice.page.waitFor(`document.querySelector('.net-pill').textContent.includes('1 peer')`, { message: 'alice: 1 peer' });
    });

    await step("bob sees alice's post under Everyone, with her name", async () => {
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋'), { message: "alice's post at bob" });
      const author = await bob.page.evaluate(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.author').textContent`));
      if (author !== 'Alice') throw new Error(`author shown as ${author}`);
    });

    await step('a like reaches the author', async () => {
      await bob.page.evaluate(bob.postExpr('Hello from Alice! 👋', `.querySelector('.like').click()`));
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.like[aria-pressed=true] .like-count')?.textContent === '1'`), {
        message: 'like shown at bob',
      });
      await alice.page.waitFor(alice.postExpr('Hello from Alice! 👋', `?.querySelector('.like-count')?.textContent === '1'`), {
        message: 'like count at alice',
      });
    });

    await step("following puts alice's posts in bob's home feed", async () => {
      await bob.go('#/home');
      await bob.page.waitFor(`document.querySelector('.empty')`, { message: 'empty home before following' });
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.follow')`));
      await bob.page.evaluate(bob.postExpr('Hello from Alice! 👋', `.querySelector('.follow').click()`));
      await bob.go('#/home');
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋'), { message: "alice's post in bob's home" });
    });

    // Notifications (docs/NOTIFICATIONS.md §4). Bob follows Alice and Alice
    // does not follow Bob, which is exactly the asymmetry the two sections are
    // about: her like reaches his bell, his does not reach hers.
    await step('a like from someone you follow raises the bell, and opening the screen clears it', async () => {
      await bob.go('#/home');
      await post(bob, 'Anyone there?');
      await bob.page.waitFor(`document.querySelector('.bell')?.dataset.count === '0'`, { message: "bob's bell starts empty" });

      await alice.go('#/everyone');
      await alice.page.waitFor(alice.postExpr('Anyone there?', `?.querySelector('.like')`), { message: "bob's post at alice" });
      await alice.page.evaluate(alice.postExpr('Anyone there?', `.querySelector('.like').click()`));

      // While the app is open it is also one line at the foot of the screen.
      await bob.page.waitFor(`document.querySelector('.toast')?.textContent === 'Alice liked your post'`, { message: 'the toast at bob' });
      await bob.page.waitFor(`document.querySelector('.bell')?.dataset.count === '1'`, { message: "alice's like on bob's bell" });

      await bob.go('#/notifications');
      await bob.page.waitFor(`document.querySelector('.notice.like .notice-line')?.textContent === 'Alice liked your post'`, {
        message: 'the row at bob',
      });
      // The row carries the post it is about, and the post opens its thread.
      const row = `document.querySelector('.notice.like')`;
      await bob.page.waitFor(`${row}.querySelector('.post-text')?.textContent === 'Anyone there?'`, { message: 'the post in the row' });
      await bob.page.waitFor(`document.querySelector('.bell')?.dataset.count === '0'`, { message: 'opening the screen clears the bell' });
      await bob.page.evaluate(`${row}.querySelector('.time').click()`);
      await bob.page.waitFor(`location.hash.startsWith('#/p/') && document.querySelector('.post.current .post-text')?.textContent === 'Anyone there?'`, {
        message: 'the row opens the post',
      });
      await bob.go('#/home');
    });

    await step('a stranger’s like is under Everyone, and counts only if this device asks', async () => {
      // Bob liked Alice's first post and she does not follow him.
      await alice.go('#/home');
      await alice.page.waitFor(`document.querySelector('.bell')?.dataset.count === '0'`, { message: "a stranger never lights alice's bell" });

      await alice.go('#/network');
      const everyoneToo = '.notices-settings input[name="noticesEveryone"]';
      await alice.page.waitFor(`document.querySelector('${everyoneToo}') && !document.querySelector('${everyoneToo}').checked`, {
        message: 'counting everyone is off by default',
      });
      await alice.page.evaluate(`document.querySelector('${everyoneToo}').click()`);
      // Two: bob liked her post, and bob followed her.
      await alice.page.waitFor(`document.querySelector('.bell')?.dataset.count === '2'`, { message: 'asked for, and counted' });
      await alice.page.evaluate(`document.querySelector('${everyoneToo}').click()`);
      await alice.page.waitFor(`document.querySelector('.bell')?.dataset.count === '0'`, { message: 'and off again' });

      await alice.go('#/notifications');
      await alice.page.waitFor(`document.querySelector('.empty')`, { message: 'nothing from the people alice follows' });
      await alice.click('.section-chip.everyone');
      await alice.page.waitFor(`document.querySelector('.notice.like .notice-line')?.textContent === 'Bob liked your post'`, {
        message: "bob's like under Everyone",
      });
      await alice.page.waitFor(`document.querySelector('.notice.follow .notice-line')?.textContent === 'Bob followed you'`, {
        message: 'a new follower is a notice too, and has no post attached',
      });
      await alice.page.waitFor(`!document.querySelector('.notice.follow .post')`, { message: 'nothing of hers is attached to a follow' });
      await alice.go('#/home');
    });

    await step('a browser with no push service says so, and nothing else changes', async () => {
      await bob.go('#/network');
      const card = '.notices-settings';
      await bob.page.waitFor(`document.querySelector('${card} input[name="pushWake"]')`, { message: 'the push row' });

      // The explanation of §5.9 is there, and it is *above* the switch: an app
      // with no backend has earned the right to say what turning this on costs
      // before it asks, not after.
      const explain = await bob.text(`${card} .push-explain`);
      if (!explain?.includes('Google, Apple or Mozilla')) throw new Error(`the explanation reads: ${explain}`);
      const order = await bob.page.evaluate(
        `(() => {
          const card = document.querySelector('${card}');
          const note = card.querySelector('.push-explain');
          const row = card.querySelector('input[name="pushWake"]').closest('label');
          return note.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING ? 'before' : 'after';
        })()`,
      );
      if (order !== 'before') throw new Error(`the explanation comes ${order} the switch`);

      // Off, and not available to turn on — with a line saying which of the
      // three reasons it is, because that is the one thing the person can act
      // on. Not an error, not a toast, not a dialog.
      const state = await bob.page.evaluate(
        `(() => {
          const wake = document.querySelector('${card} input[name="pushWake"]');
          const detail = document.querySelector('${card} input[name="pushDetail"]');
          return { on: wake.checked, blocked: wake.disabled, detail: detail.disabled, why: document.querySelector('${card} .push-unavailable')?.textContent ?? null };
        })()`,
      );
      assert.deepEqual(
        { on: state.on, blocked: state.blocked, detail: state.detail },
        { on: false, blocked: true, detail: true },
        'the push rows should be off and unavailable',
      );
      if (!state.why?.includes('no push service')) throw new Error(`the reason reads: ${state.why}`);

      // And the two rows that need no push service at all are untouched: the
      // feature that is missing is the one that is missing (§5.2).
      await bob.page.waitFor(`!document.querySelector('${card} input[name="noticesInApp"]').disabled`, {
        message: 'in-app notifications still work',
      });
      await bob.go('#/home');
    });

    await step('no stray "null" or "undefined" text in any section', async () => {
      for (const hash of ['#/home', '#/everyone', '#/people', '#/notifications', '#/network', '#/me']) {
        await bob.go(hash);
        await new Promise((r) => setTimeout(r, 150));
        const stray = await bob.page.evaluate(
          `[...document.querySelector('.content').childNodes].flatMap((n) => [...n.childNodes]).some((n) => n.nodeType === 3 && /^(null|undefined)$/.test(n.textContent.trim()))`,
        );
        if (stray) throw new Error(`stray text node in ${hash}`);
      }
    });

    await step('alice sees bob in People, with his bio', async () => {
      await alice.go('#/people');
      await alice.page.waitFor(
        `[...document.querySelectorAll('.person-row')].some((r) => r.querySelector('.author').textContent === 'Bob' && r.querySelector('.bio')?.textContent === 'Here for the gossip.')`,
        { message: 'bob in alice people list' },
      );
      await alice.go(`#/u/${aliceId}`); // own id routes to the profile section
      await alice.page.waitFor(`location.hash === '#/u/${aliceId}' && document.querySelector('.profile-form')`, { message: 'own id -> profile' });
    });

    await step('markup in posts is shown as text, never executed', async () => {
      const payload = '<img src=x onerror="window.__pwned=1"><b>bold?</b>';
      await bob.go('#/home');
      await post(bob, payload);
      await alice.go('#/everyone');
      await alice.page.waitFor(alice.postExpr(payload), { message: 'payload post at alice' });
      const unsafe = await alice.page.evaluate(`!!document.querySelector('.post-text img, .post-text b') || window.__pwned === 1`);
      if (unsafe) throw new Error('post markup was interpreted');
    });

    await step('the network section lists the peer and its source', async () => {
      await alice.go('#/network');
      await alice.page.waitFor(
        `[...document.querySelectorAll('.status-list li')].some((li) => li.querySelector('.author')?.textContent === 'Bob' && ['this browser', 'internet'].includes(li.querySelector('.badge')?.textContent))`,
        { message: 'bob in peers list' },
      );
      await alice.page.waitFor(`document.querySelector('.status-list.trackers .dot.open')`, { message: 'mock tracker connected' });
    });

    await step("bob is in alice's author room because he follows her, and in his own", async () => {
      await bob.go('#/me');
      await bob.page.waitFor(`document.querySelector('.full-id')`, { message: "bob's id" });
      const bobId = await bob.text('.full-id');
      await bob.go('#/network');
      const room = (id) => `document.querySelector('.rooms li[data-author="${id}"] .badge')?.textContent`;
      await bob.page.waitFor(`${room(aliceId)} === 'following'`, { message: "alice's room at bob" });
      await bob.page.waitFor(`${room(bobId)} === 'your room'`, { message: "bob's own room" });
      // Alice is connected to bob, who wants her log: her own room counts him.
      await alice.page.waitFor(
        `document.querySelector('.rooms li[data-author="${aliceId}"] .room-count')?.textContent.startsWith('1 connected')`,
        { message: "bob counted in alice's own room" },
      );
    });

    await step("opening an unknown person's profile looks for them in their room", async () => {
      const { id } = await createIdentity(); // nobody has anything from this person
      await bob.go(`#/u/${id}`);
      await bob.page.waitFor(`document.querySelector('.person .searching')?.textContent.startsWith('Looking for their posts')`, {
        message: 'searching notice',
      });
      await bob.go('#/network');
      await bob.page.waitFor(`document.querySelector('.rooms li[data-author="${id}"] .badge')?.textContent === 'viewed recently'`, {
        message: 'on-demand room kept after leaving the profile',
      });
    });

    // Carol (test/e2e/image-peer.html) posts images; the app has no image composer yet.
    const imgsLoaded = (post, n) =>
      bob.postExpr(post, `?.querySelectorAll('.post-image img[src^="blob:"]')`) +
      ` && [...${bob.postExpr(post, `.querySelectorAll('.post-image img[src^="blob:"]')`)}].filter((i) => i.complete && i.naturalWidth > 0).length === ${n}`;

    await step('a post with 3 images shows as a grid, fetched from the author', async () => {
      carol = await chrome.openPage(`${new URL(base).origin}/test/e2e/image-peer.html`);
      await carol.waitFor('window.__carol?.ready', { message: 'carol online' });
      await carol.waitFor('window.__carol.peers() >= 1', { message: 'carol connected', timeout: 30_000 });
      await bob.page.bringToFront(); // images load only near the screen, and a background tab has none
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Three pictures from Carol', `?.querySelector('.post-images[data-count="3"]')`), { message: 'grid at bob' });
      await bob.page.waitFor(imgsLoaded('Three pictures from Carol', 3), { message: 'all 3 images loaded', timeout: 20_000 });
      const layout = await bob.page.evaluate(`(() => {
        const grid = ${bob.postExpr('Three pictures from Carol', `.querySelector('.post-images')`)};
        const tiles = [...grid.querySelectorAll('.post-image')].map((t) => t.getBoundingClientRect());
        const box = grid.getBoundingClientRect();
        return { ratio: box.width / box.height, tall: tiles[0].height / tiles[1].height, alt: grid.querySelectorAll('.post-image img[alt="A blue test card labelled One"]').length };
      })()`);
      if (Math.abs(layout.ratio - 16 / 9) > 0.05) throw new Error(`grid ratio ${layout.ratio}`);
      if (layout.tall < 1.9) throw new Error(`first of 3 tiles should span both rows (x${layout.tall})`);
      if (layout.alt !== 1) throw new Error('alt text missing on the image');
    });

    await step('the viewer opens, zooms, and fetches the zoom version', async () => {
      await bob.page.evaluate(bob.postExpr('Three pictures from Carol', `.querySelector('.post-image button').click()`));
      await bob.page.waitFor(`document.querySelector('.yarl__counter')?.textContent.replace(/\\s/g, '') === '1/3'`, { message: 'viewer open on image 1 of 3' });
      await bob.page.waitFor(`history.state?.wispViewer === true`, { message: 'history entry for the back button' });
      await shot(bob.page, '10-viewer');
      for (let i = 0; i < 2; i++) {
        await bob.page.evaluate(`document.querySelector('button[aria-label="Zoom in"]').click()`);
        await new Promise((r) => setTimeout(r, 400));
      }
      await bob.page.waitFor(`[...document.querySelectorAll('.yarl__slide img')].some((i) => i.complete && i.naturalWidth === 2560)`, {
        message: 'zoom version (2560 px) shown',
        timeout: 20_000,
      });
      await bob.page.evaluate(`history.back()`); // the phone's back button
      await bob.page.waitFor(`!document.querySelector('.yarl__root') && !history.state?.wispViewer`, { message: 'viewer closed by back' });
      if ((await bob.page.evaluate('location.hash')) !== '#/everyone') throw new Error('back moved away from the feed');
    });

    await step('a sensitive post loads nothing until Show', async () => {
      await bob.page.waitFor(bob.postExpr('Sensitive test', `?.querySelector('.sensitive-cover')`), { message: 'sensitive cover' });
      await new Promise((r) => setTimeout(r, 500));
      if (await bob.page.evaluate(bob.postExpr('Sensitive test', `.querySelector('img[src^="blob:"]')`))) throw new Error('sensitive image loaded before Show');
      await shot(bob.page, '09-images');
      await bob.page.evaluate(bob.postExpr('Sensitive test', `.querySelector('.sensitive-cover button').click()`));
      await bob.page.waitFor(imgsLoaded('Sensitive test', 1), { message: 'sensitive image after Show', timeout: 20_000 });
      await bob.page.evaluate(bob.postExpr('Three pictures from Carol', `.scrollIntoView({ block: 'center' })`));
      await new Promise((r) => setTimeout(r, 300));
      await shot(bob.page, '11-grid');
    });

    // Release 1 of video (DESIGN.md §4.5): the card costs one image until
    // somebody presses play, and then the clip is fetched in segments, joined,
    // and handed to <video>. Carol recorded a real WebM for this, because a
    // fixture cannot say whether a browser plays what was put back together.
    await step('a video card shows its poster and plays once asked', async () => {
      await bob.page.bringToFront();
      await bob.go('#/everyone');
      const card = (selector = '') => bob.postExpr('A clip from Carol', `?.querySelector('.post-video${selector}')`);
      await bob.page.waitFor(card(), { message: 'the video card at bob' });
      await bob.page.evaluate(bob.postExpr('A clip from Carol', `.scrollIntoView({ block: 'center' })`));

      // The poster is an image: it arrives on the image path, with no video
      // blob asked for at all.
      await bob.page.waitFor(bob.postExpr('A clip from Carol', `?.querySelector('.post-video img[src^="blob:"]')`), {
        message: 'the poster, fetched as an image',
        timeout: 20_000,
      });
      await bob.page.waitFor(card('[data-phase="idle"]'), { message: 'idle: nothing of the clip wanted yet' });
      const signed = await bob.text('.post-video');
      assert.ok(/\d+ KB|\d+(\.\d+)? MB/.test(signed), `the size, from the signed total: ${signed}`);
      assert.ok(signed.includes('ALT'), 'and that it has a description');
      await shot(bob.page, '11b-video-idle');

      // Press play: the manifest, then every blob it names, then the file.
      await bob.page.evaluate(bob.postExpr('A clip from Carol', `.querySelector('.video-play').click()`));
      await bob.page.waitFor(card('[data-phase="ready"]'), { message: 'the whole clip fetched and joined', timeout: 40_000 });
      await bob.page.waitFor(bob.postExpr('A clip from Carol', `?.querySelector('.video-player[src^="blob:"]')`), { message: 'an object URL in a <video>' });

      // It is a video the browser can actually decode — which is the one thing
      // a fixture could never say, and the assumption §4.5's shortcut rests on.
      const decoded = await bob.page.waitFor(
        `(() => {
          const v = ${bob.postExpr('A clip from Carol', `.querySelector('.video-player')`)};
          if (v && v.error) throw new Error('the player refused it: ' + v.error.message);
          return v && v.readyState >= 1 && v.videoWidth > 0 ? JSON.stringify({ w: v.videoWidth, h: v.videoHeight }) : null;
        })()`,
        { message: 'the joined file decoding', timeout: 30_000 },
      );
      const { w, h } = JSON.parse(decoded);
      if (w !== 320 || h !== 240) throw new Error(`the player got ${w}x${h}, not the recorded size`);

      // And it runs. The card asks it to start, which in the app is allowed by
      // the press that got here; a click from the debugger is not a gesture
      // Chrome counts, so the test starts it itself rather than asserting its
      // way around the autoplay policy.
      await bob.page.evaluate(`${bob.postExpr('A clip from Carol', `.querySelector('.video-player')`)}.play()`);
      await bob.page.waitFor(`${bob.postExpr('A clip from Carol', `.querySelector('.video-player')`)}.currentTime > 0`, {
        message: 'the clip running',
        timeout: 15_000,
      });
      await shot(bob.page, '11c-video-playing');

      // Every blob of it was asked of Carol, and nothing else was.
      const asked = await carol.evaluate('JSON.stringify({ requested: window.__carol.requested, clip: window.__carol.clip })');
      const { requested, clip } = JSON.parse(asked);
      assert.ok(requested[clip.manifest] >= 1, 'the manifest was asked for');
      for (const hash of clip.segments) assert.ok(requested[hash] >= 1, `segment ${hash.slice(0, 8)} was asked for`);
    });

    await step('the network section has the image and video download settings', async () => {
      await bob.go('#/network');
      await bob.page.waitFor(`document.querySelector('.images-settings input[value="unmetered"]')?.checked`, { message: 'default: not on mobile data' });
      await bob.page.waitFor(`/^Stored here: (?!0\\.0 )[\\d.]+ MB/.test(document.querySelector('.image-usage')?.textContent)`, { message: 'storage shown' });
      await bob.page.evaluate(`document.querySelector('.images-settings input[value="never"]').click()`);
      await bob.page.waitFor(`document.querySelector('.images-settings input[value="never"]').checked`, { message: 'setting changed' });
      await bob.page.evaluate(`document.querySelector('.images-settings input[value="unmetered"]').click()`);

      // Video is asked separately, and starts stricter (DESIGN.md §7.4).
      await bob.page.waitFor(`document.querySelector('.videos-settings input[value="opening"]')?.checked`, { message: 'default: the first few seconds' });
      await bob.page.evaluate(`document.querySelector('.videos-settings input[value="always"]').click()`);
      await bob.page.waitFor(`document.querySelector('.videos-settings input[value="always"]').checked`, { message: 'video setting changed' });
      await bob.page.evaluate(`document.querySelector('.videos-settings input[value="opening"]').click()`);
      await bob.go('#/home');
    });

    await step('"only through the relay" can be switched on only once there is a relay', async () => {
      await bob.go('#/network');
      const field = '.relay-settings textarea[name="turnUrls"]';
      const relayOnly = '.relay-settings input[name="turnRelayOnly"]';

      await bob.page.waitFor(`document.querySelector('${relayOnly}')?.disabled`, { message: 'no relay: relay-only unavailable' });
      await bob.page.fill(field, 'nonsense:relay.example.com');
      await bob.page.waitFor(`document.querySelector('${relayOnly}').disabled && document.querySelector('.relay-save').disabled`, {
        message: 'an address that makes no sense is refused, and cannot be saved',
      });
      // An address alone is not a usable relay: a browser throws from the
      // RTCPeerConnection constructor when a turn: entry has no credentials,
      // which would break every connection, so it must not be savable.
      await bob.page.fill(field, 'turns:relay.example.com:443');
      await bob.page.waitFor(
        `document.querySelector('${relayOnly}').disabled && document.querySelector('.relay-save').disabled
         && /user name and a password/.test(document.querySelector('.relay-issues')?.textContent ?? '')`,
        { message: 'an address with no credentials is refused, and says why' },
      );
      await bob.page.fill('.relay-settings input[name="turnUsername"]', 'someone');
      await bob.page.fill('.relay-settings input[name="turnCredential"]', 'secret');
      await bob.page.waitFor(
        `!document.querySelector('${relayOnly}').disabled && !document.querySelector('.relay-save').disabled
         && !document.querySelector('.relay-issues')`,
        { message: 'address plus credentials makes relay-only available' },
      );

      // Test against a relay that cannot exist (.invalid never resolves): a
      // real RTCPeerConnection, gathering relay-only, has to come back and say
      // it failed rather than leave the button spinning.
      await bob.page.fill(field, 'turns:relay.invalid:443');
      await bob.page.evaluate(`document.querySelector('.relay-test').click()`);
      await bob.page.waitFor(`document.querySelector('.relay-result')?.dataset.ok === 'false'`, {
        message: 'a relay that does not exist is reported as broken',
        timeout: 30_000,
      });
      // The message has to carry the relay's own reason (a STUN error code the
      // browser passed on), not the "without saying why" fallback: diagnosing
      // a relay nobody else can see is the whole point of the button.
      const reason = await bob.page.evaluate(`document.querySelector('.relay-result').textContent`);
      assert.match(reason, /could not be reached at all/, 'the failure says why');
      assert.match(reason, /relay\.invalid/, 'and which relay it was');
      await bob.page.waitFor(`document.querySelector('.relay-test').textContent.includes('Test relay')`, { message: 'done testing' });
      await shot(bob.page, '12-relay');

      // Leave it off and empty again: the rest of the run connects directly.
      await bob.page.fill(field, '');
      await bob.page.fill('.relay-settings input[name="turnUsername"]', '');
      await bob.page.fill('.relay-settings input[name="turnCredential"]', '');
      await bob.page.waitFor(`document.querySelector('${relayOnly}').disabled && !document.querySelector('.relay-issues')`, {
        message: 'cleared',
      });
      await bob.go('#/home');
    });

    // In-page File objects drawn on a canvas, handed to the composer the way
    // the file picker and the clipboard do.
    const makeFiles = (specs) => `(async () => {
      const files = [];
      for (const [w, h, hue] of ${JSON.stringify(specs)}) {
        const c = new OffscreenCanvas(w, h);
        const x = c.getContext('2d');
        x.fillStyle = 'hsl(' + hue + ' 70% 50%)';
        x.fillRect(0, 0, w, h);
        x.fillStyle = '#fff';
        x.font = 'bold ' + Math.round(h / 5) + 'px sans-serif';
        x.fillText('Alice ' + hue, w / 10, h / 2);
        const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
        files.push(new File([blob], 'photo-' + hue + '.jpg', { type: 'image/jpeg' }));
      }
      const dt = new DataTransfer();
      for (const f of files) dt.items.add(f);
      return dt;
    })()`;
    const pick = (u, specs) =>
      u.page.evaluate(`(async () => {
        const dt = await ${makeFiles(specs)};
        const input = document.querySelector('.composer .image-input');
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
    const paste = (u, specs) =>
      u.page.evaluate(`(async () => {
        const dt = await ${makeFiles(specs)};
        document.querySelector('.composer textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        return true;
      })()`);
    const draftsReady = (u, n) =>
      u.page.waitFor(`document.querySelectorAll('.composer .draft-image[data-status="ready"]').length === ${n}`, { message: `${n} images prepared`, timeout: 30_000 });
    const draftSrcs = (u) => u.page.evaluate(`[...document.querySelectorAll('.composer .draft-image img')].map((i) => i.src)`);
    /** Bring a post into view: its images only load once it comes near the screen. */
    const scrollTo = async (u, text) => {
      await u.page.waitFor(u.postExpr(text), { message: `the post "${text}"`, timeout: 20_000 });
      await u.page.evaluate(u.postExpr(text, `.scrollIntoView({ block: 'center' })`));
    };
    const postLoaded = (u, text, n) =>
      u.postExpr(text, `?.querySelectorAll('.post-image img[src^="blob:"]')`) +
      ` && [...${u.postExpr(text, `.querySelectorAll('.post-image img[src^="blob:"]')`)}].filter((i) => i.complete && i.naturalWidth > 0).length === ${n}`;

    await step('alice attaches photos (picker and paste), describes one, reorders, and posts', async () => {
      await alice.page.bringToFront();
      await alice.go('#/home');
      await alice.page.waitFor(`document.querySelector('.composer .image-input')`, { message: 'composer' });
      await pick(alice, [
        [3000, 2000, 30],
        [1200, 1600, 160],
      ]);
      await paste(alice, [[800, 800, 280]]);
      await draftsReady(alice, 3);
      await alice.page.waitFor(`/this one adds \\d/.test(document.querySelector('.composer .image-total')?.textContent)`, { message: 'running total' });

      await alice.click('.composer .draft-image .alt-button');
      await alice.page.waitFor(`document.querySelector('.alt-dialog textarea[name=alt]')`, { message: 'alt dialog' });
      await alice.fill('.alt-dialog textarea[name=alt]', 'An orange card that says Alice');
      await alice.click('.alt-dialog button[type=submit]');
      await alice.page.waitFor(`document.querySelector('.composer .draft-image .alt-button')?.textContent === 'ALT ✓'`, { message: 'alt saved' });

      const before = await draftSrcs(alice);
      await alice.click('.composer .draft-image button[aria-label="Move image 3 earlier"]');
      const after = await draftSrcs(alice);
      if (after[1] !== before[2] || after[2] !== before[1]) throw new Error('reorder did not swap images 2 and 3');
      await shot(alice.page, '12-composer');

      await alice.fill('.composer textarea', 'Photos from Alice');
      await alice.click('.composer button[type=submit]');
      await alice.page.waitFor(alice.postExpr('Photos from Alice', `?.querySelector('.post-images[data-count="3"]')`), { message: "alice's photo post" });
      await alice.page.waitFor(`!document.querySelector('.composer .draft-images')`, { message: 'draft cleared' });
      await alice.page.waitFor(postLoaded(alice, 'Photos from Alice', 3), { message: 'own images shown' });
    });

    await step("bob, who follows alice, sees her photos with the description and order she chose", async () => {
      await bob.page.bringToFront();
      await bob.go('#/home');
      await bob.page.waitFor(postLoaded(bob, 'Photos from Alice', 3), { message: "alice's photos at bob", timeout: 20_000 });
      const tiles = await bob.page.evaluate(
        `[...${bob.postExpr('Photos from Alice', `.querySelectorAll('.post-image img[src^="blob:"]')`)}].map((i) => [i.alt, i.naturalWidth, i.naturalHeight])`,
      );
      if (tiles[0][0] !== 'An orange card that says Alice' || tiles[0][1] !== 1280) throw new Error(`first image: ${JSON.stringify(tiles[0])}`);
      if (tiles[1][1] !== 800 || tiles[2][2] !== 1280) throw new Error(`order or sizes: ${JSON.stringify(tiles)}`);
    });

    await step('a post marked sensitive in the composer arrives covered', async () => {
      await alice.page.bringToFront();
      await alice.go('#/home');
      await pick(alice, [[1000, 700, 340]]);
      await draftsReady(alice, 1);
      await alice.click('.composer .sensitive-toggle');
      await alice.page.waitFor(`document.querySelector('.composer .sensitive-toggle').getAttribute('aria-pressed') === 'true'`, { message: 'toggle on' });
      await alice.fill('.composer textarea', 'Careful');
      await alice.click('.composer button[type=submit]');
      await bob.page.bringToFront();
      await bob.page.waitFor(bob.postExpr('Careful', `?.querySelector('.sensitive-cover')`), { message: 'covered at bob', timeout: 20_000 });
    });

    await step('more than 4 images are refused, and removed ones leave the draft', async () => {
      await alice.page.bringToFront();
      await pick(alice, [
        [300, 300, 10],
        [300, 300, 50],
        [300, 300, 90],
        [300, 300, 130],
        [300, 300, 170],
      ]);
      await alice.page.waitFor(`document.querySelector('.toast')?.textContent.includes('Up to 4 images')`, { message: 'refusal notice' });
      await draftsReady(alice, 4);
      for (let i = 0; i < 4; i++) await alice.click('.composer .draft-image .remove');
      await alice.page.waitFor(`!document.querySelector('.composer .draft-images')`, { message: 'draft empty' });
    });

    // Release 2 of video (DESIGN.md §4.6): posting one.
    //
    // Everything above proved that a video *somebody else* wrote could be read
    // (§4.5, Carol's clip). This is the half that needed an encoder: a file
    // re-encoded here, cut at the muxer's own fragment boundaries, described by
    // a manifest written over their hashes, and accepted by the same validator
    // a stranger's video goes through. A composer bug is not a slow video — a
    // reader's refusal is final (§4.5) — so the test worth having is the loop.
    //
    // The source is recorded in the page from a canvas, which needs no
    // permission, because **headless Chrome has no camera to grant**: every
    // `getUserMedia` here stalls rather than refusing, whatever
    // `--use-fake-device-for-media-stream` promises. So the recorder's own path
    // (§4.6 tier 1) is checked as far as it goes without one, and what the two
    // paths share — everything from the pieces onwards — is checked through the
    // import.
    const sourceClip = `(async () => {
      const c = document.createElement('canvas');
      c.width = 640; c.height = 480;
      const x = c.getContext('2d');
      const mime = ['video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(c.captureStream(15), { mimeType: mime, videoBitsPerSecond: 600000 });
      const parts = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      const stopped = new Promise((r) => (rec.onstop = r));
      rec.start(400);
      for (let i = 0; i < 60; i++) {
        x.fillStyle = 'hsl(' + (i * 6) + ' 70% 45%)';
        x.fillRect(0, 0, 640, 480);
        x.fillStyle = '#fff';
        x.font = 'bold 96px sans-serif';
        x.fillText(String(i), 40 + (i * 7) % 400, 280);
        await new Promise((r) => setTimeout(r, 1000 / 15));
      }
      rec.stop();
      await stopped;
      return new File(parts, 'from-alice.webm', { type: 'video/webm' });
    })()`;

    await step('the recorder is offered, and opens, where there is a camera to open', async () => {
      await alice.page.bringToFront();
      await alice.go('#/home');
      await alice.page.waitFor(`document.querySelector('.composer .record')`, { message: 'the record button' });
      await alice.click('.composer .record');
      await alice.page.waitFor(`document.querySelector('.video-recorder .recorder-preview')`, { message: 'the recorder' });
      // And no further: see above. The camera never answers here, so the dialog
      // is left waiting for it, which is what it should do while somebody is
      // still deciding whether to allow one.
      await alice.click('.video-recorder .recorder-close');
      await alice.page.waitFor(`!document.querySelector('.video-recorder')`, { message: 'the recorder closes' });
    });

    await step('alice adds a video file, which is re-encoded here, described, and posted', async () => {
      await alice.page.bringToFront();
      await alice.go('#/home');
      await alice.page.waitFor(`document.querySelector('.composer .image-input')`, { message: 'composer' });
      // The refusal a couple of steps up ("Up to 4 images per post") is still
      // on screen for a few seconds, and the outcome check below reads
      // whatever toast it finds. Let that one go first, so that any toast from
      // here on is about this clip and nothing else is blamed on it.
      await alice.page.waitFor(`!document.querySelector('.toast')`, { message: 'the earlier notice to clear' });
      await alice.page.evaluate(
        `(async () => {
          const file = await ${sourceClip};
          const dt = new DataTransfer();
          dt.items.add(file);
          const input = document.querySelector('.composer .image-input');
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`,
      );
      // The encoder is a chunk of its own, fetched now rather than at install
      // (vite.config.js, src/sw.js), so this is also the first time it is asked
      // for at all.
      await alice.page.waitFor(`document.querySelector('.composer .draft-video')`, { message: 'the clip in the draft', timeout: 30_000 });
      // Ready, or whatever the app said instead: a failure here clears the
      // draft and toasts a reason, and the reason is the whole of what a
      // person — or whoever is reading this run — needs.
      const outcome = await alice.page.waitFor(
        `document.querySelector('.composer .draft-video[data-status="ready"]') ? 'ready' : (document.querySelector('.toast')?.textContent || null)`,
        { message: 'encoded, cut up and described', timeout: 120_000 },
      );
      if (outcome !== 'ready') throw new Error(`the composer refused the clip: ${outcome}`);

      const draft = await alice.page.evaluate(`document.querySelector('.composer .draft-video .video-size')?.textContent ?? ''`);
      assert.ok(/\d+ KB|\d+(\.\d+)? MB/.test(draft), `what it will cost, before anything is published: ${draft}`);
      assert.ok(/0:0[1-9]/.test(draft), `and how long it is: ${draft}`);
      await alice.page.waitFor(`/this one adds \\d/.test(document.querySelector('.composer .image-total')?.textContent)`, {
        message: 'the running total counts the clip',
      });

      await alice.click('.composer .draft-video .alt-button');
      await alice.page.waitFor(`document.querySelector('.alt-dialog textarea[name=alt]')`, { message: 'alt dialog' });
      await alice.fill('.alt-dialog textarea[name=alt]', 'A counter on a changing background');
      await alice.click('.alt-dialog button[type=submit]');
      await alice.page.waitFor(`document.querySelector('.composer .draft-video .alt-button')?.textContent === 'ALT ✓'`, { message: 'alt saved' });
      await shot(alice.page, '12b-clip-ready');

      await alice.fill('.composer textarea', 'A clip from Alice');
      await alice.click('.composer button[type=submit]');
      await alice.page.waitFor(alice.postExpr('A clip from Alice', `?.querySelector('.post-video')`), { message: "alice's own clip", timeout: 30_000 });
      await alice.page.waitFor(`!document.querySelector('.composer .draft-video')`, { message: 'draft cleared' });
    });

    await step('bob, who follows alice, plays the clip she posted', async () => {
      await bob.page.bringToFront();
      await bob.go('#/home');
      const card = (selector = '') => bob.postExpr('A clip from Alice', `?.querySelector('.post-video${selector}')`);
      await bob.page.waitFor(card(), { message: "alice's clip at bob", timeout: 30_000 });
      await bob.page.evaluate(bob.postExpr('A clip from Alice', `.scrollIntoView({ block: 'center' })`));

      // The poster is an ordinary image and arrives as one; of the clip itself
      // not a segment is asked for until somebody presses play (§4.5).
      await bob.page.waitFor(card(' img[src^="blob:"]'), { message: 'the poster, fetched as an image', timeout: 30_000 });
      const signed = await bob.text('.post-video');
      assert.ok(signed.includes('ALT'), `the description alice wrote: ${signed}`);

      await bob.page.evaluate(bob.postExpr('A clip from Alice', `.querySelector('.video-play').click()`));
      await bob.page.waitFor(card('[data-phase="ready"]'), { message: 'the whole clip fetched and joined', timeout: 60_000 });
      const decoded = await bob.page.waitFor(
        `(() => {
          const v = ${bob.postExpr('A clip from Alice', `.querySelector('.video-player')`)};
          if (v && v.error) throw new Error('the player refused it: ' + v.error.message);
          return v && v.readyState >= 1 && v.videoWidth > 0 ? JSON.stringify({ w: v.videoWidth, h: v.videoHeight }) : null;
        })()`,
        { message: 'the clip alice encoded, decoding at bob', timeout: 30_000 },
      );
      const { w, h } = JSON.parse(decoded);
      // The card reserved a box for exactly what decodes: the poster step
      // measures the frames and the post declares what it measured (§4.6).
      const declared = await bob.page.evaluate(bob.postExpr('A clip from Alice', `.querySelector('.post-video').dataset.size`));
      if (declared !== `${w}x${h}`) throw new Error(`the post declared ${declared}, the player decoded ${w}x${h}`);

      await bob.page.evaluate(`${bob.postExpr('A clip from Alice', `.querySelector('.video-player')`)}.play()`);
      await bob.page.waitFor(`${bob.postExpr('A clip from Alice', `.querySelector('.video-player')`)}.currentTime > 0`, {
        message: 'the clip running',
        timeout: 15_000,
      });
      await shot(bob.page, '12c-clip-at-bob');
    });

    // Threads (DESIGN.md §4.3). These steps check what arrives from elsewhere,
    // so Carol writes from her scripted page; the ones further down write from
    // the real buttons instead.
    let alicePostId;

    await step("a reply reaches the post it answers, and the thread page shows both", async () => {
      await alice.page.bringToFront();
      await alice.go('#/everyone');
      alicePostId = await alice.page.evaluate(alice.postExpr('Hello from Alice! 👋', '?.dataset.id'));
      await carol.evaluate(`window.__carol.reply(${js(alicePostId)}, ${js(aliceId)}, 'Replying from Carol')`);
      await alice.page.waitFor(alice.postExpr('Hello from Alice! 👋', `?.querySelector('.reply-count')?.textContent === '1'`), {
        message: 'reply counted on the post',
        timeout: 20_000,
      });

      await alice.page.evaluate(alice.postExpr('Hello from Alice! 👋', `.querySelector('.time').click()`)); // the time is the link to the thread
      await alice.page.waitFor(`location.hash.startsWith('#/p/')`, { message: 'thread page open' });
      await alice.page.waitFor(alice.postExpr('Replying from Carol', `?.querySelector('.reply-line')?.textContent === 'Replying to Alice'`), {
        message: 'the reply, saying who it answers',
      });
      const current = await alice.page.evaluate(`document.querySelector('.post.current')?.dataset.id`);
      if (current !== alicePostId) throw new Error('the thread page should show the answered post, highlighted');
    });

    await step('a repost by someone you follow brings the post into your feed, saying who passed it on', async () => {
      const carolId = await carol.evaluate('window.__carol.id');
      await bob.page.bringToFront();
      await bob.go(`#/u/${carolId}`);
      await bob.page.waitFor(`document.querySelector('.person .follow')`, { message: "carol's page at bob" });
      await bob.click('.person .follow');
      await bob.page.waitFor(`document.querySelector('.person .follow.on')`, { message: 'bob follows carol' });

      await carol.evaluate(`window.__carol.rewisp(${js(alicePostId)}, ${js(aliceId)})`);
      await bob.go('#/home');
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.rewisp-line')?.textContent === 'Carol reposted'`), {
        message: "the repost line on alice's post",
        timeout: 20_000,
      });
      const cards = await bob.page.evaluate(
        `[...document.querySelectorAll('.post')].filter((p) => p.querySelector('.post-text')?.textContent === 'Hello from Alice! 👋').length`,
      );
      if (cards !== 1) throw new Error(`a post already in the feed should gain the line, not a second card (${cards} cards)`);
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.rewisp-count')?.textContent === '1'`), {
        message: 'the repost counted on the post',
      });

      // A repost of a post nobody here has: the feed says so instead of hiding it.
      const { id: nobody } = await createIdentity();
      await carol.evaluate(`window.__carol.rewisp(${js('M'.repeat(43))}, ${js(nobody)})`);
      await bob.page.waitFor(
        `[...document.querySelectorAll('.post.missing')].some((p) => p.querySelector('.rewisp-line')?.textContent === 'Carol reposted' && p.querySelector('.missing-post'))`,
        { message: 'a placeholder for the post that has not arrived', timeout: 20_000 },
      );
      await bob.page.waitFor(`document.querySelector('.post.missing .post-text') === null`, { message: 'nothing invented for it' });
    });

    await step('a quote repost carries the post it quotes', async () => {
      await carol.evaluate(`window.__carol.quote(${js(alicePostId)}, ${js(aliceId)}, 'Worth reading:')`);
      await bob.page.waitFor(bob.postExpr('Worth reading:', `?.querySelector('.quote .post-text')?.textContent === 'Hello from Alice! 👋'`), {
        message: 'the quoted post inside the card',
        timeout: 20_000,
      });
      const author = await bob.page.evaluate(bob.postExpr('Worth reading:', `?.querySelector('.quote .author')?.textContent`));
      if (author !== 'Alice') throw new Error(`the quote should name its author, not ${author}`);
    });

    await step("replies are on a person's page, in the second tab", async () => {
      const carolId = await carol.evaluate('window.__carol.id');
      await bob.go(`#/u/${carolId}`);
      await bob.page.waitFor(`document.querySelector('.person-tabs .tab-replies')`, { message: 'the tabs' });
      await bob.page.waitFor(bob.postExpr('Worth reading:'), { message: 'her quote is a post of her own' });
      if (await bob.page.evaluate(`${bob.postExpr('Replying from Carol')} ? true : false`)) {
        throw new Error('a reply should not be among the posts');
      }
      await bob.click('.person-tabs .tab-replies');
      await bob.page.waitFor(bob.postExpr('Replying from Carol'), { message: 'the reply under Replies' });
    });

    // The buttons that write them (DESIGN.md §4.3): the reply box under a
    // thread, the reply dialog on a feed card, and the repost menu.
    await step('the box under a thread writes a reply, and it reaches the others', async () => {
      await alice.page.bringToFront();
      await alice.go(`#/p/${aliceId}/${alicePostId}`);
      await alice.page.waitFor(`document.querySelector('.composer textarea')`, { message: 'the reply box under the post' });
      await alice.fill('.composer textarea', 'Answering my own post');
      await alice.click('.composer button[type=submit]');
      await alice.page.waitFor(alice.postExpr('Answering my own post', `?.querySelector('.reply-line')?.textContent === 'Replying to Alice'`), {
        message: 'the reply, under the post it answers',
      });
      await alice.page.waitFor(`document.querySelector('.post.current .reply-count')?.textContent === '2'`, { message: "carol's reply and alice's" });
      await alice.page.waitFor(`document.querySelector('.composer textarea').value === ''`, { message: 'the box is empty again' });

      await bob.page.bringToFront();
      await bob.go(`#/p/${aliceId}/${alicePostId}`);
      await bob.page.waitFor(bob.postExpr('Answering my own post'), { message: "alice's reply at bob", timeout: 20_000 });
    });

    await step('the reply button on a feed card opens the composer', async () => {
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.reply')`), { message: 'the reply button' });
      await bob.page.evaluate(bob.postExpr('Hello from Alice! 👋', `.querySelector('.reply').click()`));
      await bob.page.waitFor(`document.querySelector('.composer-dialog .composer textarea')`, { message: 'the reply dialog' });
      // What you are answering is in the dialog, so you can read it while you write.
      await bob.page.waitFor(`document.querySelector('.composer-dialog .parent .post-text')?.textContent === 'Hello from Alice! 👋'`, {
        message: 'the post being answered',
      });
      await bob.fill('.composer-dialog .composer textarea', 'Replying from Bob');
      if (screenshotDir) await new Promise((r) => setTimeout(r, 400)); // let the dialog settle
      await shot(bob.page, '06c-reply');
      await bob.click('.composer-dialog .composer button[type=submit]');
      await bob.page.waitFor(`!document.querySelector('.composer-dialog')`, { message: 'the dialog closes once it is published' });
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.reply-count')?.textContent === '3'`), {
        message: 'his reply counted on the post',
      });
      // Published text is gone for good: the dialog and the box under the
      // thread share one draft, so what was sent must not come back there.
      await bob.go(`#/p/${aliceId}/${alicePostId}`);
      await bob.page.waitFor(`document.querySelector('.composer textarea')?.value === ''`, { message: 'the thread box is empty' });
      await alice.page.bringToFront();
      await alice.go(`#/p/${aliceId}/${alicePostId}`);
      await alice.page.waitFor(alice.postExpr('Replying from Bob'), { message: "bob's reply at alice", timeout: 20_000 });
    });

    await step('the repost button passes a post on, and the menu takes it back', async () => {
      await bob.page.bringToFront();
      await bob.go('#/home');
      await post(bob, 'Something worth passing on');

      await alice.page.bringToFront();
      await alice.go('#/everyone');
      await alice.page.waitFor(alice.postExpr('Something worth passing on'), { message: "bob's post at alice", timeout: 20_000 });
      await alice.page.evaluate(alice.postExpr('Something worth passing on', `.querySelector('.rewisp').click()`));
      await alice.page.waitFor(`document.querySelector('.rewisp-menu .do-rewisp')?.textContent === 'Repost'`, { message: 'the repost menu' });
      if (screenshotDir) await new Promise((r) => setTimeout(r, 400)); // let the menu settle
      await shot(alice.page, '06d-rewisp');
      await alice.click('.rewisp-menu .do-rewisp');
      await alice.page.waitFor(
        alice.postExpr('Something worth passing on', `?.querySelector('.rewisp[aria-pressed=true] .rewisp-count')?.textContent === '1'`),
        { message: 'the post is marked as passed on' },
      );
      await bob.page.bringToFront();
      await bob.page.waitFor(bob.postExpr('Something worth passing on', `?.querySelector('.rewisp-count')?.textContent === '1'`), {
        message: 'the repost at bob',
        timeout: 20_000,
      });

      // Undoing it is a second repost saying false: the count goes back down.
      await alice.page.bringToFront();
      await alice.page.evaluate(alice.postExpr('Something worth passing on', `.querySelector('.rewisp').click()`));
      await alice.page.waitFor(`document.querySelector('.rewisp-menu .do-rewisp')?.textContent === 'Undo repost'`, { message: 'the menu offers undoing' });
      await alice.click('.rewisp-menu .do-rewisp');
      await alice.page.waitFor(alice.postExpr('Something worth passing on', `?.querySelector('.rewisp[aria-pressed=false] .rewisp-count')?.textContent === '0'`), {
        message: 'passed on no longer',
      });
      await bob.page.bringToFront();
      await bob.page.waitFor(bob.postExpr('Something worth passing on', `?.querySelector('.rewisp-count')?.textContent === '0'`), {
        message: 'the undo at bob',
        timeout: 20_000,
      });
    });

    await step('Quote in the repost menu writes a post carrying the other one', async () => {
      await alice.page.bringToFront();
      await alice.page.evaluate(alice.postExpr('Something worth passing on', `.querySelector('.rewisp').click()`));
      await alice.page.waitFor(`document.querySelector('.rewisp-menu .do-quote')`, { message: 'Quote in the menu' });
      await alice.click('.rewisp-menu .do-quote');
      await alice.page.waitFor(`document.querySelector('.composer-dialog .composer textarea')`, { message: 'the quote dialog' });
      await alice.page.waitFor(`document.querySelector('.composer-dialog .quote .post-text')?.textContent === 'Something worth passing on'`, {
        message: 'the post it will carry',
      });
      await alice.fill('.composer-dialog .composer textarea', 'Bob is right:');
      await alice.click('.composer-dialog .composer button[type=submit]');
      await alice.page.waitFor(`!document.querySelector('.composer-dialog')`, { message: 'the dialog closes once it is published' });
      await alice.page.waitFor(alice.postExpr('Bob is right:', `?.querySelector('.quote .post-text')?.textContent === 'Something worth passing on'`), {
        message: 'her own post, carrying his',
      });
      await bob.page.bringToFront();
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Bob is right:', `?.querySelector('.quote .post-text')?.textContent === 'Something worth passing on'`), {
        message: 'the quote at bob',
        timeout: 20_000,
      });
    });

    // One tab at a time writes a profile (DESIGN.md §9), but which tab that is
    // follows the person: a second tab on the same profile takes it over
    // rather than refusing to start, and the tab left behind takes it back
    // when it is returned to. Alice ends this step running again, because
    // everything after it is hers.
    await step('a second tab on the same profile takes it over, and the first takes it back', async () => {
      const dup = ui(await chrome.openPage(appUrl('alice')));
      await dup.page.waitFor(`document.querySelector('.net-pill')`, { message: 'the second tab runs the profile' });
      assert.equal(await dup.text('.fatal h1'), null, 'the second tab is not refused');
      await alice.page.waitFor(`document.querySelector('.standby')`, { message: 'the first tab stands down' });

      await alice.page.bringToFront();
      await alice.page.waitFor(`!document.querySelector('.standby')`, { message: 'alice takes the profile back on focus' });
      await dup.page.waitFor(`document.querySelector('.standby')`, { message: 'the second tab stands down in its turn' });
      await dup.page.close();

      // Her turn starts over on what is in the database now, connections
      // included: the steps after this one need her peers back.
      await alice.page.waitFor(`/[1-9]\\d* peer/.test(document.querySelector('.net-pill')?.textContent ?? '')`, {
        message: 'alice: peers again',
        timeout: 20_000,
      });
    });

    // The other way a turn ends: the browser says it is about to freeze the
    // tab. A frozen tab answers nothing, so it must not still hold the
    // profile — it gives it up on the way down, and asks for it back when it
    // wakes. On its own profiles, so the rest of the scenario is untouched;
    // bob's page is only there to look at the origin's locks from outside.
    await step('a tab freezing gives the profile up, and asks for it back when it wakes', async () => {
      const lockName = 'p2p-social/profile/sleeper';
      const sleeperLock = (held) =>
        `navigator.locks.query().then((q) => ${held ? '' : '!'}q.held.some((l) => l.name === ${js(lockName)}))`;

      const sleeper = await chrome.openPage(appUrl('sleeper'));
      await sleeper.waitFor(`document.querySelector('.welcome input[name=name]')`, { message: 'the sleeper runs' });
      await bob.page.waitFor(sleeperLock(true), { message: 'its profile is held' });

      await sleeper.lifecycle('frozen');
      await bob.page.waitFor(sleeperLock(false), { message: 'a freezing tab lets the profile go' });

      // So the tab taking over starts at once, rather than having to take the
      // lock from a tab that cannot answer.
      const taker = await chrome.openPage(appUrl('sleeper'));
      await taker.waitFor(`document.querySelector('.welcome input[name=name]')`, { message: 'the next tab has it' });

      await sleeper.lifecycle('active');
      await sleeper.bringToFront();
      await sleeper.waitFor(`!document.querySelector('.standby')`, { message: 'the woken tab asks for it back' });
      await taker.waitFor(`document.querySelector('.standby')`, { message: 'and the other stands down' });

      await taker.close();
      await sleeper.close();
      await alice.page.bringToFront(); // leave the scenario's own tab in front
    });

    // The language menu, on its own page so the rest of the scenario keeps
    // reading English. Only a real browser can show that choosing Arabic also
    // mirrors the interface: that needs the second Emotion cache, which
    // rewrites the physical CSS properties Material UI emits.
    await step('the language menu switches the interface, remembers it, and mirrors Arabic', async () => {
      const page = await chrome.openPage(`${base}/?profile=langcheck&lang=en&node=off&trackers=${encodeURIComponent(trackerUrl)}`);
      try {
        const u = ui(page);
        await page.waitFor(`document.querySelector('.welcome input[name=name]')`, { message: 'welcome form in English' });
        assert.equal(await page.evaluate(`document.documentElement.lang`), 'en');
        assert.equal(await page.evaluate(`document.documentElement.dir`), 'ltr');
        assert.equal(await page.evaluate(`getComputedStyle(document.body).direction`), 'ltr');

        await u.click('.language-open');
        await page.waitFor(`document.querySelectorAll('.language-item').length === ${LANGUAGES.length}`, {
          message: 'every language in the menu',
        });
        // Each is offered under its own name, which is what a reader who can't
        // read the current language recognizes.
        for (const { code, name } of LANGUAGES) {
          assert.equal(await u.text(`.language-item[data-lang=${code}]`), name, `${code} under its own name`);
        }

        await u.click('.language-item[data-lang=ar]');
        await page.waitFor(`document.documentElement.dir === 'rtl'`, { message: 'the document turns right to left' });
        assert.equal(await page.evaluate(`document.documentElement.lang`), 'ar');
        assert.equal(await page.evaluate(`getComputedStyle(document.body).direction`), 'rtl');
        // The Arabic catalogue is fetched on demand, so the text only changes
        // once that chunk has loaded.
        await page.waitFor(
          `document.querySelector('.welcome')?.textContent?.includes(${js(ar['profile.welcomeTitle'])})`,
          { message: 'the welcome form in Arabic' },
        );
        // Mirroring is the RTL style cache's work; without it the switches,
        // tabs and menus keep their left-hand offsets.
        assert.ok(
          await page.evaluate(`[...document.querySelectorAll('style[data-emotion]')].some((s) => s.dataset.emotion.startsWith('wisp-rtl'))`),
          'no right-to-left style cache',
        );

        // The choice is remembered for the next visit, with no ?lang= to help.
        assert.equal(await page.evaluate(`localStorage.getItem('wisp/lang')`), 'ar');
        await page.evaluate(`location.href = ${js(`${base}/?profile=langcheck&node=off&trackers=${encodeURIComponent(trackerUrl)}`)}`);
        await page.waitFor(`document.documentElement.dir === 'rtl' && document.querySelector('.welcome')`, {
          message: 'still Arabic after a reload',
        });

        // And back, which has to undo the mirroring as well as the words.
        await u.click('.language-open');
        await page.waitFor(`document.querySelector('.language-item[data-lang=en]')`, { message: 'the menu in Arabic' });
        await u.click('.language-item[data-lang=en]');
        await page.waitFor(`document.documentElement.dir === 'ltr'`, { message: 'the document turns back' });
        assert.equal(await page.evaluate(`getComputedStyle(document.body).direction`), 'ltr');
        assert.equal(await page.evaluate(`localStorage.getItem('wisp/lang')`), 'en');
        await page.waitFor(`document.querySelector('.welcome input[name=name]')`, { message: 'welcome form in English again' });
      } finally {
        await page.close();
      }
    });

    // The Safari note (docs/INSTALL.md §8), on a page of its own because it
    // needs a user agent the rest of the scenario must not have: the rule reads
    // navigator.userAgent, so one is defined over it before the app loads.
    // Headless Chrome is on no such timer, which is why nothing else here ever
    // shows this note.
    await step('a WebKit tab with something to lose is told its data expires, and can wave it away', async () => {
      const iphone =
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';
      const page = await chrome.openPage(`${base}/?profile=safaricheck&lang=en&node=off&trackers=${encodeURIComponent(trackerUrl)}`, {
        before: `Object.defineProperty(navigator, 'userAgent', { get: () => ${js(iphone)} });`,
      });
      try {
        const u = ui(page);
        // Nothing is said before there is anything to lose, so the profile is
        // what puts this browser in the warning's way.
        await createProfile(u, 'Sam', 'On a phone');
        await u.go('#/me');
        await page.waitFor(`document.querySelector('.storage-risk[data-level=exposed]')`, {
          message: 'the storage note on a WebKit tab',
        });
        const said = await u.text('.storage-risk');
        assert.ok(said.includes('seven days'), `the note should say what the deadline is: ${said}`);
        assert.ok(said.includes('Home Screen'), `an iPhone should be told where the exemption is: ${said}`);
        // The order that works, and the reason it is that order (§8.1).
        assert.ok(said.includes('empty database'), `the install advice should warn the copy starts empty: ${said}`);

        // The button in the note is the backup dialog, so the fix is one tap
        // from the warning rather than somewhere further down the card.
        await u.click('.storage-risk-backup');
        await page.waitFor(`document.querySelector('.backup-dialog')`, { message: 'the backup dialog from the note' });
        await u.click('.backup-cancel');
        await page.waitFor(`!document.querySelector('.backup-dialog')`, { message: 'the dialog closes again' });

        await u.click('.storage-risk-dismiss');
        await page.waitFor(`!document.querySelector('.storage-risk')`, { message: 'the note goes when dismissed' });
        assert.equal(await page.evaluate(`localStorage.getItem('wisp/storage-risk-dismissed')`), 'exposed');

        // And stays gone, because being told twice is being nagged.
        await page.evaluate('location.reload()');
        await page.waitFor(`document.querySelector('.backup')`, { message: 'the backup card after a reload' });
        assert.equal(await page.evaluate(`document.querySelector('.storage-risk') === null`), true);
      } finally {
        await page.close();
      }
    });

    await step('posts and profile survive a reload', async () => {
      await alice.page.evaluate('location.reload()');
      await alice.page.waitFor(`document.querySelector('.me-name')?.textContent === 'Alice'`, { message: 'name after reload' });
      await alice.go('#/everyone');
      await alice.page.waitFor(alice.postExpr('Hello from Alice! 👋'), { message: 'post after reload' });
    });

    if (screenshotDir) {
      await step('screenshots', async () => {
        for (const [hash, name] of [['#/everyone', '02-everyone'], ['#/people', '03-people'], ['#/network', '04-network'], ['#/me', '05-profile']]) {
          await alice.go(hash);
          await new Promise((r) => setTimeout(r, 300));
          await shot(alice.page, name);
        }
        await bob.go(`#/u/${aliceId}`);
        await new Promise((r) => setTimeout(r, 300));
        await shot(bob.page, '06-person');
        await bob.go(`#/p/${aliceId}/${alicePostId}`);
        await new Promise((r) => setTimeout(r, 300));
        await shot(bob.page, '06b-thread');
        await alice.page.setColorScheme('dark');
        await alice.go('#/everyone');
        await new Promise((r) => setTimeout(r, 300));
        await shot(alice.page, '07-dark');
        await alice.page.setColorScheme('light');
        await alice.page.setViewport(390, 844, true);
        await new Promise((r) => setTimeout(r, 300));
        await shot(alice.page, '08-mobile');
      });
    }

    // Moving to a new device: alice backs up, her old device dies, and she
    // restores in a fresh profile slot (another browser, as far as the app can tell).
    const PASSWORD = 'a long backup passphrase';
    // A connection between two of the tabs, found among tabs or through the
    // mock tracker: either way direct, not relayed by another peer. Both kinds
    // can exist for a moment; the swarm keeps one of them.
    const connectedDirectly = (name) =>
      `[...document.querySelectorAll('.status-list li .author')].some((el) => el.textContent === ${js(name)} && ['this browser', 'internet'].includes(el.closest('li').querySelector('.badge')?.textContent))`;
    let backupBase64;

    await step('alice downloads a password-protected backup', async () => {
      await alice.page.bringToFront();
      await alice.go('#/me');
      await alice.page.waitFor(`document.querySelector('.backup-status')?.textContent.startsWith('No backup yet')`, { message: 'no backup yet' });
      // Catch the file handed to the browser (images use object URLs too, hence the type).
      await alice.page.evaluate(`(() => {
        window.__downloads = [];
        const create = URL.createObjectURL;
        URL.createObjectURL = (blob) => {
          if (blob.type === 'application/octet-stream') window.__downloads.push(blob);
          return create.call(URL, blob);
        };
      })()`);
      await alice.click('.backup .backup-open');
      await alice.page.waitFor(`document.querySelector('.backup-dialog input[name=password]')`, { message: 'backup dialog' });
      await alice.fill('.backup-dialog input[name=password]', 'short');
      await alice.fill('.backup-dialog input[name=confirm]', 'short');
      await alice.click('.backup-dialog .backup-submit');
      await alice.page.waitFor(`document.querySelector('.backup-error')?.textContent.includes('at least')`, { message: 'short password refused' });
      await alice.fill('.backup-dialog input[name=password]', PASSWORD);
      await alice.fill('.backup-dialog input[name=confirm]', PASSWORD);
      await alice.click('.backup-dialog .backup-submit');
      await alice.page.waitFor('window.__downloads.length === 1', { message: 'backup file downloaded', timeout: 30_000 });
      await alice.page.waitFor(`document.querySelector('.backup-status')?.textContent.includes('up to date')`, { message: 'backup up to date' });
      backupBase64 = await alice.page.evaluate(`(async () => {
        const bytes = new Uint8Array(await window.__downloads[0].arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(bin);
      })()`);
      // The old device dies without a goodbye: bob keeps its connection open
      // until WebRTC gives up on it (~15 s), well after the restore below.
      await alice.page.crash();
    });

    await step('the backup restores alice, with her posts and images, on the new device', async () => {
      alice2 = ui(await chrome.openPage(appUrl('alice2')));
      if (screenshotDir) await alice2.page.setColorScheme('light');
      await alice2.page.waitFor(`document.querySelector('.welcome .restore-open')`, { message: 'restore offered on the welcome form' });
      await alice2.click('.welcome .restore-open');
      await alice2.page.waitFor(`document.querySelector('.restore-dialog .restore-file')`, { message: 'restore dialog' });
      await alice2.page.evaluate(`(() => {
        const bin = atob(${js(backupBase64)});
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], 'alice.wisp'));
        const input = document.querySelector('.restore-dialog .restore-file');
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await alice2.page.waitFor(`document.querySelector('.restore-file-name')?.textContent === 'alice.wisp'`, { message: 'file chosen' });
      await alice2.fill('.restore-dialog input[name=password]', 'not the password');
      await alice2.click('.restore-dialog .restore-submit');
      await alice2.page.waitFor(`document.querySelector('.restore-error')?.textContent.startsWith('Wrong password')`, { message: 'wrong password refused' });
      await alice2.fill('.restore-dialog input[name=password]', PASSWORD);
      await alice2.click('.restore-dialog .restore-submit');
      await alice2.page.waitFor(`document.querySelector('.restore-summary')?.textContent.includes('Alice')`, { message: 'backup summary', timeout: 30_000 });
      if (await alice2.page.evaluate(`!!document.querySelector('.restore-replaces')`)) throw new Error('a fresh browser has nothing to replace');
      if (screenshotDir) await new Promise((r) => setTimeout(r, 400)); // let the button settle
      await shot(alice2.page, '13-restore');
      await alice2.click('.restore-dialog .restore-confirm');

      // The page reloads with the restored identity.
      // One wait for both: the notice hides after 4 s.
      await alice2.page.waitFor(
        `document.querySelector('.me-name')?.textContent === 'Alice' && location.hash === '#/me' && document.querySelector('.toast')?.textContent.includes('restored')`,
        { message: 'restored as alice, with a notice' },
      );
      if ((await alice2.text('.full-id')) !== aliceId) throw new Error('restored a different id');
      await alice2.page.waitFor(`document.querySelector('.backup-status')?.textContent.includes('up to date')`, { message: 'the restored backup counts' });
      await alice2.page.bringToFront();
      await scrollTo(alice2, 'Photos from Alice'); // images load when a post comes near the screen
      await alice2.page.waitFor(postLoaded(alice2, 'Photos from Alice', 3), { message: 'own images after restore', timeout: 20_000 });
    });

    await step("alice's next post from the new device continues her log at bob, at once", async () => {
      // Bob still holds the dead device's connection; the new page load replaces
      // it, so the two connect directly (not only through Carol).
      await alice2.go('#/network');
      // "At once" means nobody had to do anything, not that it beats a
      // stopwatch. Measured on an idle machine: 2579 ms and 3158 ms on two
      // consecutive runs — so the 3 s this used to allow sat in the middle of
      // the real spread and made the step a coin flip, which is most of this
      // suite's reputation for losing a random step per run. The deadline is
      // generous now because nothing waits for it unless the step is already
      // failing: what it still catches is a reconnection that never happens.
      await alice2.page.waitFor(connectedDirectly('Bob'), { message: 'alice connected to bob directly', timeout: 15_000 });
      await alice2.go('#/home');
      await alice2.page.waitFor(`document.querySelector('.composer textarea')`, { message: 'composer' });
      await post(alice2, 'Now posting from my new device');
      await bob.page.bringToFront();
      await bob.go('#/home');
      await bob.page.waitFor(bob.postExpr('Now posting from my new device'), { message: 'post from the restored identity at bob', timeout: 5_000 });
    });

    // A second device: alice's phone links to her (restored) main device.
    await step("alice links her phone: it shows a code, her main device enters it", async () => {
      alicePhone = ui(await chrome.openPage(appUrl('alicephone')));
      if (screenshotDir) await alicePhone.page.setColorScheme('light');
      await alicePhone.page.waitFor(`document.querySelector('.welcome .link-open')`, { message: 'link offered on the welcome form' });
      await alicePhone.click('.welcome .link-open');
      await alicePhone.page.waitFor(`document.querySelector('.link-dialog input[name=device-name]')?.value`, { message: 'device name prefilled' });
      await alicePhone.fill('.link-dialog input[name=device-name]', 'Test phone');
      await alicePhone.click('.link-dialog .link-start');
      await alicePhone.page.waitFor(`/^\\w{5}-\\w{5}-\\w{5}-\\w{5}$/.test(document.querySelector('.link-code')?.textContent)`, { message: 'pairing code shown' });
      if (screenshotDir) await new Promise((r) => setTimeout(r, 400)); // let the dialog finish fading in
      await shot(alicePhone.page, '14-link');
      const code = await alicePhone.text('.link-code');

      await alice2.page.bringToFront();
      await alice2.go('#/me');
      await alice2.page.waitFor(`document.querySelector('.devices .device-add')`, { message: 'add a device' });
      await alice2.click('.devices .device-add');
      await alice2.page.waitFor(`document.querySelector('.device-add-dialog input[name=code]')`, { message: 'add dialog' });
      await alice2.fill('.device-add-dialog input[name=code]', code.toLowerCase());
      await alice2.click('.device-add-dialog .device-add-submit');
      await alice2.page.waitFor(`document.querySelector('.toast')?.textContent.includes('Test phone is now one of your devices')`, {
        message: 'linked at the main device',
        timeout: 30_000,
      });
      await alice2.page.waitFor(`[...document.querySelectorAll('.devices .device-name')].some((el) => el.textContent === 'Test phone')`, { message: 'phone listed' });

      // The phone reloads as Alice.
      await alicePhone.page.waitFor(
        `document.querySelector('.me-name')?.textContent === 'Alice' && location.hash === '#/me' && document.querySelector('.toast')?.textContent.includes('now one of your devices')`,
        { message: 'the phone is alice, with a notice', timeout: 15_000 },
      );
      if ((await alicePhone.text('.full-id')) !== aliceId) throw new Error('the phone shows a different id');
      await alicePhone.page.waitFor(`document.querySelector('.profile-form.linked .profile-name')?.textContent === 'Alice'`, { message: 'read-only profile' });
      await alicePhone.page.waitFor(`[...document.querySelectorAll('.devices .device')].some((li) => li.textContent.includes('Test phone') && li.textContent.includes('This device'))`, {
        message: 'phone knows it is the phone',
      });
      if (await alicePhone.page.evaluate(`!!document.querySelector('.backup .backup-open')`)) throw new Error('a linked device offers backups');
      await shot(alicePhone.page, '15-devices');
    });

    await step('a post from the phone shows as alice at bob', async () => {
      await alicePhone.go('#/home');
      await alicePhone.page.waitFor(`document.querySelector('.composer textarea')`, { message: 'composer on the phone' });
      await post(alicePhone, 'Posted from my phone');
      await bob.page.bringToFront();
      await bob.go('#/home'); // bob follows alice: the phone's post is in his home feed
      await bob.page.waitFor(bob.postExpr('Posted from my phone'), { message: "the phone's post at bob", timeout: 20_000 });
      const by = await bob.page.evaluate(bob.postExpr('Posted from my phone', `.querySelector('.author').textContent`));
      if (by !== 'Alice') throw new Error(`shown as by ${by}`);
      await alice2.page.waitFor(alice2.postExpr('Posted from my phone'), { message: "the phone's post on the main device", timeout: 20_000 });
    });

    await step('alice removes the phone, and it knows', async () => {
      await alice2.page.bringToFront();
      await alice2.go('#/me');
      await alice2.click('.devices .device-remove');
      await alice2.page.waitFor(`document.querySelector('.device-remove-dialog .device-remove-confirm')`, { message: 'remove dialog' });
      await alice2.click('.device-remove-dialog .device-remove-confirm');
      await alice2.page.waitFor(`document.querySelector('.toast')?.textContent.includes('Test phone was removed')`, { message: 'removed' });
      await alice2.page.waitFor(`![...document.querySelectorAll('.devices .device-name')].some((el) => el.textContent === 'Test phone')`, { message: 'phone no longer listed' });
      await alicePhone.go('#/me');
      await alicePhone.page.waitFor(`document.querySelector('.device-removed')`, { message: 'the phone sees it was removed', timeout: 20_000 });
      await alicePhone.page.close();
    });

    // Direct messages (docs/MESSAGING.md, stages A and B). Alice is on her
    // restored device by now, and Bob follows her, so her message to him is an
    // ordinary conversation; the request path is Carol's, further down.
    //
    // Everyone here runs release 2, so everyone has published a prekey bundle
    // and these are ratcheted frames, not sealed boxes. What proves it is at
    // the end of this step: what a third party ends up holding is a `chat`
    // body. The screen says nothing about envelopes either way — the notices
    // that used to are gone.
    await step('alice writes bob a private message, and only bob can read it', async () => {
      await bob.page.bringToFront();
      await bob.go('#/me');
      await bob.page.waitFor(`document.querySelector('.full-id')`, { message: "bob's own id" });
      bobId = await bob.text('.full-id');

      // In from Bob's page, which is where a conversation starts.
      await alice2.page.bringToFront();
      await alice2.go(`#/u/${bobId}`);
      await alice2.page.waitFor(`document.querySelector('.person .message')`, { message: 'the Message button' });
      await alice2.click('.person .message');
      await alice2.page.waitFor(`location.hash === '#/messages/' + ${js(bobId)}`, { message: 'the conversation page' });
      await alice2.page.waitFor(`document.querySelector('.dm-composer textarea')`, { message: 'the message box' });

      await alice2.fill('.dm-composer textarea', 'Shall we meet at six?');
      await alice2.click('.dm-composer .send');
      await alice2.page.waitFor(`document.querySelector('.dm.mine .dm-text')?.textContent === ${js('Shall we meet at six?')}`, {
        message: "alice's own message in the thread",
      });
      await shot(alice2.page, '16-dm');

      // Nothing of it went into her public feed.
      await alice2.go('#/home');
      await alice2.page.waitFor(`document.querySelector('.composer textarea')`, { message: 'home' });
      const inFeed = await alice2.page.evaluate(
        `[...document.querySelectorAll('.post-text')].some((el) => el.textContent.includes('meet at six'))`,
      );
      assert.equal(inFeed, false, 'a DM is in no feed');
    });

    await step('a third party replicates the message and can read nothing of it', async () => {
      // Carol holds every log she meets (open replication, DESIGN.md §7), so
      // she has the message itself. What she can tell from it is the point.
      await carol.waitFor(`window.__carol.dms().length >= 1`, { message: 'carol has the DM', timeout: 15_000 });
      const dms = await carol.evaluate('JSON.stringify(window.__carol.dms())');
      assert.ok(!dms.includes('meet at six'), 'the text is not in what she holds');
      assert.ok(!dms.includes(bobId), 'and nor is the recipient');
      // A key entry and the payload. Nothing else: no recipient, no sizes, no
      // key she could ever try, and a different lookup tag on every frame.
      const envelope = JSON.parse(JSON.parse(dms).find((msg) => JSON.parse(msg).type === 'chat'));
      assert.deepEqual(Object.keys(envelope.body).sort(), ['c', 'k']);
      assert.equal(envelope.body.k.length, 1, "one device of bob's, and none other of alice's");
      assert.deepEqual(Object.keys(envelope.body.k[0]).sort(), ['h', 't', 'w']);
    });

    await step('it reaches bob, who reads it and answers', async () => {
      await bob.page.bringToFront();
      await bob.go('#/home');
      // The badge is in whichever navigation this window shows.
      await bob.page.waitFor(`document.querySelector('.unread')`, { message: 'the unread badge at bob', timeout: 15_000 });
      await bob.go(`#/messages/${aliceId}`);
      await bob.page.waitFor(`document.querySelector('.dm.theirs .dm-text')?.textContent === ${js('Shall we meet at six?')}`, {
        message: "alice's message, decrypted at bob",
      });
      // He follows her, so this was never a request.
      assert.equal(await bob.page.evaluate(`!!document.querySelector('.request-banner')`), false);
      // Reading it clears the badge.
      await bob.page.waitFor(`!document.querySelector('.unread')`, { message: 'the badge cleared at bob' });

      await bob.fill('.dm-composer textarea', 'Six works. Usual place.');
      await bob.click('.dm-composer .send');
      await bob.page.waitFor(`document.querySelector('.dm.mine .dm-text')?.textContent === ${js('Six works. Usual place.')}`, {
        message: "bob's answer",
      });

      await alice2.page.bringToFront();
      await alice2.go('#/messages');
      await alice2.page.waitFor(`document.querySelector('.conversations .conversation[data-partner="' + ${js(bobId)} + '"] .preview')`, {
        message: 'the conversation in the list',
        timeout: 15_000,
      });
      await alice2.click(`.conversations .conversation[data-partner="${bobId}"]`);
      await alice2.page.waitFor(`document.querySelector('.dm.theirs .dm-text')?.textContent === ${js('Six works. Usual place.')}`, {
        message: "bob's answer at alice",
      });
    });

    await step('a message from someone you do not follow waits as a request', async () => {
      // Carol writes to Alice with the core alone, no interface involved.
      const carolId = await carol.evaluate('window.__carol.id');
      await carol.evaluate(`window.__carol.dm(${js(aliceId)}, 'We have not met, but I liked your post.')`);

      await alice2.page.bringToFront();
      await alice2.go('#/messages');
      await alice2.page.waitFor(`document.querySelector('.requests .conversation[data-partner="' + ${js(carolId)} + '"]')`, {
        message: 'the request at alice',
        timeout: 15_000,
      });
      // A request does not count as unread: it makes no badge.
      assert.equal(await alice2.page.evaluate(`!!document.querySelector('.unread')`), false);

      await alice2.click(`.requests .conversation[data-partner="${carolId}"]`);
      await alice2.page.waitFor(`document.querySelector('.request-banner .accept')`, { message: 'the request banner' });
      await alice2.page.waitFor(
        `document.querySelector('.dm.theirs .dm-text')?.textContent === ${js('We have not met, but I liked your post.')}`,
        { message: "carol's message, decrypted" },
      );
      await alice2.click('.request-banner .accept');
      await alice2.page.waitFor(`!document.querySelector('.request-banner')`, { message: 'accepted' });
      await alice2.go('#/messages');
      await alice2.page.waitFor(`!document.querySelector('.requests')`, { message: 'no requests left' });
    });

    // Group chat (docs/MESSAGING.md §4.5, §6.2, §6.3), through the interface.
    // Three members: Alice and Bob in the app, Carol running the same core code
    // without it. What this proves is the part only the real app can show — a
    // group made, distributed, read, renamed and re-keyed from the screen, with
    // nothing public naming it anywhere.
    await step('alice makes a group, and everyone in it can talk', async () => {
      const carolId = await carol.evaluate('window.__carol.id');
      await alice2.page.bringToFront();
      await alice2.go('#/messages');
      await alice2.page.waitFor(`document.querySelector('.new-group')`, { message: 'the New group button' });
      await alice2.click('.new-group');
      await alice2.page.waitFor(`document.querySelector('.new-group-dialog input[name=group-name]')`, { message: 'the new group dialog' });
      await alice2.fill('.new-group-dialog input[name=group-name]', 'Saturday');
      // Bob and Carol have both published prekey bundles, so both are offered:
      // a group frame is ratcheted or it does not exist.
      await alice2.page.waitFor(
        `document.querySelectorAll('.new-group-dialog .candidate[data-id="' + ${js(bobId)} + '"], .new-group-dialog .candidate[data-id="' + ${js(carolId)} + '"]').length === 2`,
        { message: 'bob and carol both offered' },
      );
      await alice2.click(`.new-group-dialog .candidate[data-id="${bobId}"]`);
      await alice2.click(`.new-group-dialog .candidate[data-id="${carolId}"]`);
      await alice2.click('.new-group-dialog .new-group-create');
      await alice2.page.waitFor(`document.querySelector('.group-page .group-name')?.textContent === 'Saturday'`, {
        message: 'the group conversation page',
      });
      groupId = (await alice2.page.evaluate(`document.querySelector('.group-page')?.dataset.group`)) ?? null;
      assert.ok(groupId, 'the group has an id');
      // The members card sits under the name, folded: it opens from its own
      // heading and stays open for the rest of the scenario.
      assert.equal(await alice2.page.evaluate(`document.querySelector('.group-members')?.dataset.open`), 'no', 'members folded away');
      await alice2.click('.group-members .group-members-toggle');
      await alice2.page.waitFor(`document.querySelector('.group-members')?.dataset.open === 'yes'`, { message: 'the members card opens' });
      // Three members, and Alice is its first admin (§6.2).
      await alice2.page.waitFor(`document.querySelectorAll('.group-members .group-member').length === 3`, { message: 'three members listed' });
      assert.ok(
        await alice2.page.evaluate(
          `document.querySelector('.group-member[data-id="' + ${js(aliceId)} + '"] .admin-chip') !== null`,
        ),
        'the creator is the first admin',
      );

      await alice2.fill('.dm-composer textarea', 'Six at the usual place?');
      await alice2.click('.dm-composer .send');
      await alice2.page.waitFor(`document.querySelector('.dm.mine .dm-text')?.textContent === ${js('Six at the usual place?')}`, {
        message: "alice's own group message",
      });
      await shot(alice2.page, '17-group');

      // The invitation is the epoch itself, over the pairwise sessions: Carol
      // is in the group without any public message having named it.
      await carol.waitFor(`window.__carol.groups().length === 1`, { message: 'carol was invited', timeout: 20_000 });
      const carolGroups = JSON.parse(await carol.evaluate('JSON.stringify(window.__carol.groups())'));
      assert.equal(carolGroups[0].name, 'Saturday');
      assert.equal(carolGroups[0].members.length, 3);
      await carol.waitFor(`window.__carol.said(${js(groupId)}).join() === ${js('Six at the usual place?')}`, {
        message: 'carol reads the group',
        timeout: 20_000,
      });
    });

    await step('bob reads the group in his own list and answers it', async () => {
      await bob.page.bringToFront();
      await bob.go('#/messages');
      await bob.page.waitFor(`document.querySelector('.conversation.group[data-group="' + ${js(groupId)} + '"]')`, {
        message: 'the group in bob’s list',
        timeout: 20_000,
      });
      // A group he was invited to by someone he follows is open, not a request.
      assert.equal(await bob.page.evaluate(`!!document.querySelector('.requests')`), false, 'not a request');
      await bob.click(`.conversation.group[data-group="${groupId}"]`);
      await bob.page.waitFor(`document.querySelector('.dm.theirs .dm-text')?.textContent === ${js('Six at the usual place?')}`, {
        message: "alice's message, decrypted at bob",
      });
      // A bubble in a group says who wrote it: a line on its own would not.
      await bob.page.waitFor(`document.querySelector('.dm.theirs .dm-author')?.textContent === 'Alice'`, { message: 'the sender is named' });

      await bob.fill('.dm-composer textarea', 'Works for me.');
      await bob.click('.dm-composer .send');
      await bob.page.waitFor(`document.querySelector('.dm.mine .dm-text')?.textContent === ${js('Works for me.')}`, {
        message: "bob's answer in the group",
      });

      // Back at Alice: his answer, and her own message now read by somebody —
      // which comes out of the clock his frame carried, with no receipt sent.
      await alice2.page.bringToFront();
      await alice2.page.waitFor(`document.querySelector('.dm.theirs .dm-text')?.textContent === ${js('Works for me.')}`, {
        message: "bob's answer at alice",
        timeout: 20_000,
      });
      await alice2.page.waitFor(`document.querySelector('.dm.mine .dm-delivered') !== null`, { message: 'delivery out of the clocks' });
    });

    // Mentions in a conversation (docs/NOTIFICATIONS.md §3.5): the same
    // completion in the message box, the span carried in a payload rather than
    // in a body, and the name read from the profile at the far end. Naming
    // somebody in a group is the case the field exists for, so that is where
    // this is tested — with a third member reading it on the core alone.
    //
    // Typed in Alice's tab, as the post composer's completion is: a key press
    // from the debugger reaches one of the open tabs and not whichever one has
    // most recently been brought to the front, so the tab that types is the
    // one that can. What the other tabs do here is read.
    await step('naming somebody in a group writes a span, and reads as their name', async () => {
      await alice2.page.bringToFront();
      const popup = `document.querySelector('.dm-composer .mention-complete')`;
      const focus = () => alice2.page.evaluate(`document.querySelector('.dm-composer textarea').focus()`);

      // An empty query offers the people in this conversation first, which in a
      // group is the group: Bob and Carol, and never Alice herself.
      await focus();
      await alice2.fill('.dm-composer textarea', 'and @');
      await alice2.page.waitFor(`${popup}?.querySelectorAll('.candidate').length >= 2`, { message: 'the people in the group' });
      await alice2.page.waitFor(`document.querySelector('.dm-composer .candidate[data-id="' + ${js(bobId)} + '"]')`, {
        message: 'bob among them',
      });
      assert.equal(
        await alice2.page.evaluate(`!!document.querySelector('.dm-composer .candidate[data-id="' + ${js(aliceId)} + '"]')`),
        false,
        'and never yourself',
      );
      await shot(alice2.page, '17b-mention-in-group');

      // Enter belongs to the completion while the popup is open…
      await alice2.fill('.dm-composer textarea', 'and @Bo');
      await alice2.page.waitFor(`${popup} && document.querySelector('.dm-composer .candidate[data-id="' + ${js(bobId)} + '"]')`, {
        message: 'narrowed to bob',
      });
      await focus();
      await alice2.page.press('Enter');
      await alice2.page.waitFor(`document.querySelector('.dm-composer textarea').value === 'and @Bob '`, {
        message: 'his name written into the box, and no newline in it',
      });
      await alice2.page.waitFor(`!${popup}`, { message: 'the popup is done' });
      // …and is the send it always was as soon as that popup has closed.
      await focus();
      await alice2.page.press('Enter');
      // Her own bubble reads what he will read: his name from his profile, not
      // the characters she typed.
      await alice2.page.waitFor(alice2.saidExpr('mine', `and Bob ${bobId.slice(0, 8)}`), { message: "alice's message, naming bob" });
      await alice2.page.waitFor(`[...document.querySelectorAll('.dm.mine .mention')].some((el) => el.dataset.id === ${js(bobId)})`, {
        message: 'the span in it',
      });
      assert.equal(await alice2.page.evaluate(`document.querySelector('.dm-composer textarea').value`), '', 'and the draft is spent');

      // At Bob's: the span resolves to his own profile and links to his page,
      // exactly as a mention in a post does.
      await bob.page.bringToFront();
      await bob.page.waitFor(bob.saidExpr('theirs', `and Bob ${bobId.slice(0, 8)}`), {
        message: 'the message at bob',
        timeout: 20_000,
      });
      await bob.page.waitFor(
        `[...document.querySelectorAll('.dm.theirs .mention')].some(
           (el) => el.dataset.id === ${js(bobId)} && el.querySelector('.author')?.getAttribute('href') === ${js(`#/u/${bobId}`)}
             && el.querySelector('.author')?.textContent === 'Bob')`,
        { message: 'a link to the person named, labelled from his own profile' },
      );
      await shot(bob.page, '17c-mention-in-group-read');

      // And at the third member, who has no interface at all: the payload
      // carries the span itself, which is the thing stage 4 adds to the wire.
      await carol.waitFor(
        `window.__carol.named(${js(groupId)}).some((spans) => spans?.some((span) => span.id === ${js(bobId)}))`,
        { message: 'the span at the third member', timeout: 20_000 },
      );
    });

    await step('a stranger replicating the group cannot tell it from a 1:1', async () => {
      // Bob holds Carol's log and every frame in it, and nothing in a group
      // frame says which group, or that it is a group at all (§15): one key
      // entry and a payload, exactly as a 1:1 frame has.
      const frames = JSON.parse(await carol.evaluate('JSON.stringify(window.__carol.dms())'));
      const bodies = frames.map((msg) => JSON.parse(msg)).filter((msg) => msg.type === 'chat');
      assert.ok(bodies.length > 0);
      for (const msg of bodies) {
        assert.deepEqual(Object.keys(msg.body).sort(), ['c', 'k'], 'nothing but k and c');
        assert.ok(!JSON.stringify(msg.body).includes(groupId), 'no frame names the group');
      }
      assert.ok(!JSON.stringify(frames).includes('usual place'), 'and no plaintext anywhere in them');
    });

    await step('renaming re-keys the group, and removing a member locks them out', async () => {
      await alice2.page.bringToFront();
      await alice2.click('.group-menu');
      await alice2.page.waitFor(`document.querySelector('.rename')`, { message: 'the rename item' });
      await alice2.click('.rename');
      await alice2.page.waitFor(`document.querySelector('.rename-group-dialog input[name=group-name]')`, { message: 'the rename dialog' });
      await alice2.fill('.rename-group-dialog input[name=group-name]', 'Saturday evening');
      await alice2.click('.rename-group-dialog .rename-group-submit');
      await alice2.page.waitFor(`document.querySelector('.group-page .group-name')?.textContent === 'Saturday evening'`, {
        message: 'the new name',
      });
      // A rename is a membership-neutral change that still has to reach
      // everyone, and an epoch is the only thing that does.
      await carol.waitFor(`window.__carol.groups()[0]?.name === 'Saturday evening'`, { message: 'carol gets the new name', timeout: 20_000 });

      // Only an admin may remove, and Alice is one.
      const carolId = await carol.evaluate('window.__carol.id');
      await alice2.click(`.group-member[data-id="${carolId}"] .member-menu`);
      await alice2.page.waitFor(`document.querySelector('.remove-member')`, { message: 'the remove item' });
      await alice2.click('.remove-member');
      await alice2.page.waitFor(`document.querySelectorAll('.group-members .group-member').length === 2`, { message: 'two members left' });

      // Carol is told, with no chain key in the frame: the group goes from her
      // list, and what she already read she keeps (§6.2, §20).
      await carol.waitFor(`window.__carol.groups().length === 0`, { message: 'the group leaves carol’s list', timeout: 20_000 });
      await alice2.fill('.dm-composer textarea', 'Just the two of us now.');
      await alice2.click('.dm-composer .send');
      // A conversation holds several bubbles by now, so these ask whether the
      // line is anywhere in it rather than whether it is the first one.
      await alice2.page.waitFor(alice2.saidExpr('mine', 'Just the two of us now.'), { message: 'the frame after the removal' });
      await bob.page.bringToFront();
      await bob.page.waitFor(bob.saidExpr('theirs', 'Just the two of us now.'), {
        message: 'bob still reads the group',
        timeout: 20_000,
      });
      const carolSaid = JSON.parse(await carol.evaluate(`JSON.stringify(window.__carol.said(${js(groupId)}))`));
      assert.ok(carolSaid.includes('Six at the usual place?'), 'what she read, she keeps');
      assert.ok(!carolSaid.includes('Just the two of us now.'), 'and nothing from the epoch she has no chain in');
    });

    await step('a conversation can be removed from this device', async () => {
      const carolId = await carol.evaluate('window.__carol.id');
      await alice2.go(`#/messages/${carolId}`);
      await alice2.page.waitFor(`document.querySelector('.conversation-menu')`, { message: 'the conversation menu' });
      await alice2.click('.conversation-menu');
      await alice2.page.waitFor(`document.querySelector('.forget')`, { message: 'the remove item' });
      await alice2.click('.forget');
      await alice2.page.waitFor(`document.querySelector('.forget-dialog .forget-confirm')`, { message: 'the confirmation' });
      await alice2.click('.forget-dialog .forget-confirm');
      await alice2.page.waitFor(`location.hash === ${js('#/messages')}`, { message: 'back to the list' });
      // Gone from this device; Bob's conversation is untouched.
      await alice2.page.waitFor(
        `!document.querySelector('.conversation[data-partner="' + ${js(carolId)} + '"]') && !!document.querySelector('.conversation[data-partner="' + ${js(bobId)} + '"]')`,
        { message: "carol's conversation removed, bob's kept" },
      );
      // The frames themselves are still in the logs, as an append-only log
      // must leave them — and the ones Alice read are noise to everyone now,
      // her included, because their keys were spent (docs/MESSAGING.md §10).
      assert.ok((await carol.evaluate('window.__carol.dms().length')) >= 2, 'the messages themselves are still there');
    });

    await step('the share menu offers a plain link and one with the post in it', async () => {
      await bob.page.bringToFront();
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Hello from Alice! 👋', `?.querySelector('.share')`), { message: 'the share button' });
      await bob.page.evaluate(bob.postExpr('Hello from Alice! 👋', `.querySelector('.share').click()`));
      await bob.page.waitFor(`document.querySelector('.share-menu .do-copy-link')?.textContent === 'Copy link'`, { message: 'the share menu' });
      // A text post fits a link, so the seeded item is offered beside it.
      await bob.page.waitFor(`document.querySelector('.share-menu .do-copy-seeded')?.textContent.includes('Copy link with the post in it')`, {
        message: 'the seeded item',
      });
      await shot(bob.page, '09a-share-menu');
      await bob.click('.share-menu .do-copy-link');
      await bob.page.waitFor(`!document.querySelector('.share-menu .do-copy-link')`, { message: 'the menu closes' });
    });

    await step('a seeded link opens a post nobody on the network has', async () => {
      // Written here, in Node, and never given to any peer: the only way this
      // post can appear in a browser is the link itself (DESIGN.md §4.4).
      const stranger = await createIdentity();
      const strangerStore = new Store(new MemoryBackend());
      await strangerStore.open();
      const profile = await strangerStore.publish(stranger, 'profile', { name: 'Zoe', enc: stranger.encryptionPublicKey });
      const image = {
        // A hash of bytes no peer holds: the display version can never arrive,
        // which is the point — the blurred thumbnail below is inline in the post.
        hash: await hashB64url(utf8('a picture only this link knows about')),
        type: 'image/webp',
        width: 1200,
        height: 900,
        bytes: 123456,
        // A real 1x1 WebP, base64url as the format requires (DESIGN.md §4.1).
        thumb: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ__73v_-BiOh_AAA',
        alt: 'A picture nobody can fetch',
      };
      const carried = await strangerStore.publish(stranger, 'post', { text: 'Carried by the link itself', images: [image] });
      const decoy = await strangerStore.publish(stranger, 'post', { text: 'Not the post the link names' });

      const seed = await encodeSeed(carried, profile);
      assert.ok(seed, 'the post fits a link');
      const decoySeed = await encodeSeed(decoy, profile);
      const link = (code) => `#/p/${carried.msg.author}/${carried.id}${code ? `?s=${code}` : ''}`;

      // A fresh browser profile: no identity, nothing stored, nobody who has this post.
      const dave = ui(await chrome.openPage(appUrl('dave')));
      if (screenshotDir) await dave.page.setColorScheme('light');
      daveUi = dave;

      // 1. Without the seed there is nothing to show, and the page says so.
      await dave.go(link(null));
      await dave.page.waitFor(`document.querySelector('.post.missing .missing-post')`, { message: 'the placeholder, with no seed' });
      assert.equal(await dave.text('.post .post-text'), null, 'no post text without a seed');

      // 2. A properly signed post that is not the one the path names is refused:
      //    the id in the path is what binds a seed to its address.
      await dave.go(link(decoySeed));
      await dave.page.waitFor(`document.querySelector('.post.missing .missing-post')`, { message: 'a seed under the wrong id is dropped' });
      assert.equal(await dave.text('.post .post-text'), null, 'the decoy is not shown');

      // 3. A damaged seed is refused in the same silence.
      await dave.go(link(`${seed.slice(0, 40)}${seed[40] === 'A' ? 'B' : 'A'}${seed.slice(41)}`));
      await dave.page.waitFor(`document.querySelector('.post.missing .missing-post')`, { message: 'a damaged seed is dropped' });

      // 4. The real seed: the post appears, marked as having come from the link.
      await dave.go(link(seed));
      await dave.page.waitFor(`document.querySelector('.post.seeded .post-text')?.textContent === 'Carried by the link itself'`, {
        message: 'the seeded post',
      });
      await dave.page.waitFor(`document.querySelector('.seeded-note')`, { message: 'the note saying it came with the link' });
      // The profile travelled with it, so the card shows a name, not a short id.
      assert.equal(await dave.text('.post.seeded .author'), 'Zoe');
      // The thumbnail is inline in the post, so the image renders with no blob transfer.
      await dave.page.waitFor(`document.querySelector('.post.seeded .post-images .post-image img')?.src.startsWith('data:image/webp')`, {
        message: 'the blurred placeholder from the inline thumb',
      });
      await shot(dave.page, '09b-seeded-link');

      // It is shown, and that is all: nothing of it reached the store, so the
      // person's own feed and profile are untouched by a stranger's link.
      await dave.go('#/home');
      await dave.page.waitFor(`document.querySelector('.welcome')`, { message: 'still no identity of their own' });
      assert.equal(await dave.text('.post .post-text'), null, 'the seeded post is in no feed');
      await dave.go('#/everyone');
      await new Promise((r) => setTimeout(r, 200));
      const inEveryone = await dave.page.evaluate(
        `[...document.querySelectorAll('.post-text')].some((el) => el.textContent === 'Carried by the link itself')`,
      );
      assert.equal(inEveryone, false, 'and in no listing');
    });

    // Mentions (docs/NOTIFICATIONS.md §3), release 1: a `mentions` field is
    // accepted, indexed and rendered, and nothing writes one yet. Carried by a
    // link for the same reason video was — it is the one way to put a post with
    // a field no composer writes into a real browser.
    await step('a mention is shown as the named person, not as what the post calls them', async () => {
      const stranger = await createIdentity();
      const strangerStore = new Store(new MemoryBackend());
      await strangerStore.open();
      const profile = await strangerStore.publish(stranger, 'profile', { name: 'Xan', enc: stranger.encryptionPublicKey });
      // The text says "@Someone Else" and the span names Alice's log. Anyone
      // can sign that, which is exactly why the label is read from the profile
      // the id publishes and never from the author's own text (§3.3).
      const text = 'ask @Someone Else about it';
      const naming = await strangerStore.publish(stranger, 'post', {
        text,
        mentions: [{ at: text.indexOf('@'), len: '@Someone Else'.length, id: aliceId }],
      });
      const seed = await encodeSeed(naming, profile);
      assert.ok(seed, 'the post fits a link');

      // Bob's browser: it holds Alice's profile, so there is a name to read.
      await bob.page.bringToFront();
      await bob.go(`#/p/${naming.msg.author}/${naming.id}?s=${seed}`);
      await bob.page.waitFor(`document.querySelector('.post.seeded .post-text .mention')`, { message: 'the mention in the post' });
      assert.equal(await bob.text('.post.seeded .mention .author'), 'Alice', 'the profile’s name, not the post’s text');
      assert.equal(await bob.text('.post.seeded .mention .id'), aliceId.slice(0, 8), 'and the short id beside it');
      // The characters the author signed are still all there around it.
      assert.equal(await bob.text('.post.seeded .post-text'), 'ask Alice ' + aliceId.slice(0, 8) + ' about it');
      // It is a link to the person, and nothing is fetched to make it one.
      await bob.page.waitFor(
        `document.querySelector('.post.seeded .mention .author').getAttribute('href') === ${js(`#/u/${aliceId}`)}`,
        { message: 'a link to the person named' },
      );
      await bob.page.evaluate(`document.querySelector('.post.seeded .mention .author').click()`);
      await bob.page.waitFor(
        `location.hash === ${js(`#/u/${aliceId}`)} && document.querySelector('.card.person .person-title')?.textContent.startsWith('Alice')`,
        { message: 'the mention opens her page' },
      );
      await bob.go('#/home');
    });

    // Mentions release 2 (§3.4): the `@` completion, and a post that carries
    // the field release 1 learned to accept. Alice names Bob, who follows her,
    // so this is also the fifth notice kind arriving the way the other four
    // do — over the network, from a composer, rather than from a link.
    await step('typing @ offers people, and the post names the one picked', async () => {
      // His bell has had other things on it since he last looked: what this
      // step is about is that the mention adds to them.
      const bellBefore = Number(await bob.page.evaluate(`document.querySelector('.bell')?.dataset.count ?? 0`));
      await alice2.page.bringToFront();
      await alice2.go('#/home');
      await alice2.page.waitFor(`document.querySelector('.composer textarea')`, { message: 'composer' });
      const popup = `document.querySelector('.composer .mention-complete')`;
      const focus = () => alice2.page.evaluate(`document.querySelector('.composer textarea').focus()`);

      // An empty query is legal and lists the likeliest people; Escape puts it
      // away and leaves the text alone.
      await alice2.fill('.composer textarea', 'ask @');
      await alice2.page.waitFor(`${popup}?.querySelectorAll('.candidate').length > 1`, { message: 'the people this device knows of' });
      await shot(alice2.page, '09d-mention-complete');
      await focus();
      await alice2.page.press('Escape');
      await alice2.page.waitFor(`!${popup}`, { message: 'escape dismisses it' });
      assert.equal(await alice2.page.evaluate(`document.querySelector('.composer textarea').value`), 'ask @', 'and writes nothing');

      // Typing narrows it to one person, and the keyboard takes them: Enter is
      // the completion's, not the textarea's, while the popup is open.
      await alice2.fill('.composer textarea', 'ask @Bo');
      await alice2.page.waitFor(`${popup} && document.querySelector('.composer .candidate[data-id="' + ${js(bobId)} + '"]')`, {
        message: 'bob offered',
      });
      await focus();
      await alice2.page.press('ArrowDown');
      await alice2.page.press('Enter');
      await alice2.page.waitFor(`document.querySelector('.composer textarea').value === 'ask @Bob '`, {
        message: 'the name written into the box, and no newline in it',
      });
      await alice2.page.waitFor(`!${popup}`, { message: 'the popup is done' });
      await alice2.click('.composer button[type=submit]');
      await alice2.page.waitFor(alice2.postExpr(`ask Bob ${bobId.slice(0, 8)}`), { message: 'her own post, with his name read from his profile' });

      // What was published is the span, not the text: his id, found by his
      // name in the final text at submit.
      const named = await alice2.page.evaluate(
        alice2.postExpr(`ask Bob ${bobId.slice(0, 8)}`, `.querySelector('.mention').dataset.id`),
      );
      assert.equal(named, bobId, 'the span names bob');

      // At Bob's: the link resolves to Alice's view of him — his own profile —
      // and the mention is a notice from someone he follows, so it lights the
      // bell like the other four.
      await bob.page.bringToFront();
      await bob.go('#/home');
      await bob.page.waitFor(bob.postExpr(`ask Bob ${bobId.slice(0, 8)}`), { message: 'the post at bob', timeout: 10_000 });
      await bob.page.waitFor(
        bob.postExpr(`ask Bob ${bobId.slice(0, 8)}`, `.querySelector('.mention .author').getAttribute('href') === ${js(`#/u/${bobId}`)}`),
        { message: 'a link to the person named' },
      );
      await bob.page.waitFor(`Number(document.querySelector('.bell')?.dataset.count) > ${bellBefore}`, {
        message: "the mention on bob's bell",
      });
      await bob.go('#/notifications');
      await bob.page.waitFor(`document.querySelector('.notice.mention .notice-line')?.textContent === 'Alice mentioned you'`, {
        message: 'the row at bob',
      });
      await bob.page.waitFor(`document.querySelector('.notice.mention .post-text')`, { message: 'the post that named him is in the row' });
      await shot(bob.page, '09e-mention-notice');
      await bob.go('#/home');
    });

    // Video (DESIGN.md §4.5), the first of its two releases: a `video` body is
    // accepted and shown, and nothing plays it yet. Carried by a link again,
    // because that is the one way to put a video in a browser before anything
    // can write one — and it proves the card needs no byte of the video to
    // render, which is the whole reason the field is accepted a release early.
    await step('a post with a video shows its placeholder, its length and its size', async () => {
      const stranger = await createIdentity();
      const strangerStore = new Store(new MemoryBackend());
      await strangerStore.open();
      const profile = await strangerStore.publish(stranger, 'profile', { name: 'Yves', enc: stranger.encryptionPublicKey });
      const clip = {
        // Hashes of bytes no peer holds: neither the manifest nor the poster
        // can ever arrive, so everything on screen comes from the signed post.
        hash: await hashB64url(utf8('a manifest only this link knows about')),
        bytes: 4096,
        type: 'video/mp4',
        width: 1280,
        height: 720,
        ms: 47_000,
        total: 12 * 1024 * 1024,
        poster: {
          hash: await hashB64url(utf8('a poster only this link knows about')),
          type: 'image/webp',
          width: 1280,
          height: 720,
          bytes: 120_000,
        },
        thumb: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ__73v_-BiOh_AAA',
        alt: 'A clip nobody can fetch',
      };
      const carried = await strangerStore.publish(stranger, 'post', { text: 'A clip, carried by the link', video: clip });
      const seed = await encodeSeed(carried, profile);
      assert.ok(seed, 'a post with a video fits a link');

      await daveUi.go(`#/p/${carried.msg.author}/${carried.id}?s=${seed}`);
      await daveUi.page.waitFor(`document.querySelector('.post.seeded .post-video')`, { message: 'the video card' });
      // The blurred placeholder is inline in the post, so there is something to
      // look at with no transfer at all.
      await daveUi.page.waitFor(`document.querySelector('.post.seeded .post-video img')?.src.startsWith('data:image/webp')`, {
        message: 'the blurred placeholder from the inline thumb',
      });
      // What it would cost, from the signed numbers, before a byte is spent.
      const card = await daveUi.text('.post.seeded .post-video');
      assert.ok(card.includes('12 MB'), `the size, from the signed total: ${card}`);
      assert.ok(card.includes('0:47'), `the length, from the signed ms: ${card}`);
      assert.ok(card.includes('ALT'), 'and that it has a description');
      // A post that came in a link is outside the logs (§4.4), so there is
      // nobody to ask for the clip and nothing to press: the card shows what
      // the signature carried and no more, which is also how its images
      // behave. The seeded note beside it says why.
      await daveUi.page.waitFor(`document.querySelector('.post.seeded .post-video[data-phase="unreachable"]')`, { message: 'the card knows it cannot fetch' });
      assert.equal(await daveUi.page.evaluate(`!!document.querySelector('.post-video .video-play')`), false, 'no play button that could do nothing');
      assert.equal(await daveUi.page.evaluate(`!!document.querySelector('.post-video video, .post-video audio')`), false, 'and nothing playing');
      await shot(daveUi.page, '09c-video-card');
    });

    // Blocking and muting (DESIGN.md §7.3). Carol is the one blocked, not
    // Alice: the last step needs Alice's profile at Bob, and a block deletes it.
    await step('muting hides someone from your feeds and nothing else', async () => {
      await bob.page.bringToFront();
      await carol.evaluate(`window.__carol.say('Carol, before the mute')`);
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Carol, before the mute'), { message: "carol's post at bob" });

      await bob.page.evaluate(bob.postExpr('Carol, before the mute', `.querySelector('.post-menu-button').click()`));
      await bob.page.waitFor(`document.querySelector('.post-menu .do-mute')?.textContent.includes('Mute')`, { message: 'the post menu' });
      await shot(bob.page, '10a-post-menu');
      await bob.click('.post-menu .do-mute');
      await bob.page.waitFor(`!${bob.postExpr('Carol, before the mute')}`, { message: "carol's post to leave Everyone" });

      // Nothing was published, and nothing was deleted: her log is still in
      // storage, so unmuting brings the post straight back with no network
      // involved.
      const carolAuthor = await carol.evaluate('window.__carol.author');
      assert.ok((await heldFor(bob, 'bob', carolAuthor)) > 0, 'a mute keeps replicating her');
      await bob.go('#/people');
      await bob.page.waitFor(`document.querySelector('.muted-list .blocks-row')`, { message: 'carol in the muted list' });
      await shot(bob.page, '10b-blocks-card');
      await bob.click('.muted-list .blocks-undo');
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Carol, before the mute'), { message: 'the post back at once, from this device' });
    });

    await step('blocking deletes their posts from this device and refuses the next', async () => {
      await bob.page.evaluate(bob.postExpr('Carol, before the mute', `.querySelector('.post-menu-button').click()`));
      await bob.page.waitFor(`document.querySelector('.post-menu .do-block')`, { message: 'the block item' });
      await bob.click('.post-menu .do-block');
      // The dialog says the two things the button cannot: that the message is
      // public, and that it cannot be withdrawn.
      await bob.page.waitFor(`document.querySelector('.block-dialog .confirm-block')`, { message: 'the block dialog' });
      const warning = await bob.text('.block-dialog');
      assert.ok(warning.includes('public message in your log'), 'the dialog says a block is public');
      assert.ok(warning.includes('cannot be withdrawn'), 'and that it cannot be taken back');
      await shot(bob.page, '10c-block-dialog');
      await bob.click('.block-dialog .confirm-block');

      await bob.page.waitFor(`!${bob.postExpr('Carol, before the mute')}`, { message: "carol's posts to be deleted" });
      // Deleted, not merely filtered out of the view: IndexedDB holds nothing
      // of her log any more. Muting left it alone, which is the whole
      // difference between the two (§7.3).
      const carolAuthor = await carol.evaluate('window.__carol.author');
      assert.equal(await heldFor(bob, 'bob', carolAuthor), 0, 'her messages are gone from storage');

      await carol.evaluate(`window.__carol.say('Carol, after the block')`);
      await new Promise((r) => setTimeout(r, 1_000)); // long enough for gossip to have delivered it
      const arrived = await bob.page.evaluate(
        `[...document.querySelectorAll('.post-text')].some((el) => el.textContent === 'Carol, after the block')`,
      );
      assert.equal(arrived, false, 'a blocked log is refused on arrival, not stored and hidden');
    });

    await step('unblocking asks for the log again, and it arrives from the start', async () => {
      await bob.go('#/people');
      await bob.page.waitFor(`document.querySelector('.blocked-list .blocks-row')`, { message: 'carol in the blocked list' });
      await bob.click('.blocked-list .blocks-undo');
      await bob.go('#/everyone');
      await bob.page.waitFor(bob.postExpr('Carol, after the block'), {
        message: "carol's whole log back from seq 1",
        timeout: 20_000,
      });
      await bob.page.waitFor(bob.postExpr('Carol, before the mute'), { message: 'including what came before the block' });
    });

    await step('a post is collapsed when people you follow have blocked its author', async () => {
      // Bob stops following Carol first: someone you follow is never demoted
      // for you, whatever anyone else says about them (§7.3).
      const carolId = await carol.evaluate('window.__carol.id');
      await bob.go(`#/u/${carolId}`);
      await bob.page.waitFor(`document.querySelector('.person .follow.on')`, { message: 'bob still follows carol' });
      await bob.click('.person .follow.on');
      await bob.page.waitFor(`!document.querySelector('.person .follow.on')`, { message: 'bob unfollows carol' });

      // Alice, whom Bob follows, blocks Carol from Carol's own page. It is
      // alice2 that does it, not alice: from the restore onwards that is the
      // device holding Alice's root key, and two tabs writing one log would
      // fork it (§3.2). The block is an ordinary message in her log, so it
      // reaches Bob the way everything else does.
      await alice2.page.bringToFront();
      await alice2.go(`#/u/${carolId}`);
      await alice2.page.waitFor(`document.querySelector('.person-menu-button')`, { message: "the menu on carol's page" });
      await alice2.click('.person-menu-button');
      await alice2.page.waitFor(`document.querySelector('.person-menu .do-block')`, { message: 'the block item at alice' });
      await alice2.click('.person-menu .do-block');
      await alice2.page.waitFor(`document.querySelector('.block-dialog .confirm-block')`, { message: 'the dialog at alice' });
      await alice2.click('.block-dialog .confirm-block');
      await alice2.page.waitFor(`document.querySelector('.person-menu-button')?.textContent === 'Blocked'`, {
        message: "carol's page saying so at alice",
      });

      // One blocker is one: Bob says so, and his own feed follows.
      await bob.page.bringToFront();
      await bob.go('#/people');
      await bob.page.waitFor(`document.querySelector('.blocks-settings input[name=blockThreshold][value="1"]')`, { message: 'the threshold choice' });
      await bob.click('.blocks-settings input[name=blockThreshold][value="1"]');
      await bob.go('#/everyone');
      await bob.page.waitFor(`document.querySelector('.post.demoted .demoted-count')?.textContent.includes('1 person you follow')`, {
        message: "carol's post collapsed at bob",
        timeout: 20_000,
      });
      await shot(bob.page, '10d-demoted-post');
      // Every post of hers is folded, so the card to open is named by its id
      // rather than taken as "the first one".
      const folded = await bob.page.evaluate(`document.querySelector('.post.demoted').dataset.id`);
      assert.ok(folded, 'the collapsed card names the post it stands for');
      // It is a count, not a refusal: one press opens it.
      await bob.click(`.post.demoted[data-id="${folded}"] .demoted-show`);
      await bob.page.waitFor(`document.querySelector('.post[data-id="${folded}"] .post-text')`, {
        message: 'the post opens on request',
      });
      assert.equal(
        await bob.page.evaluate(`!!document.querySelector('.post.demoted[data-id="${folded}"]')`),
        false,
        'and stays open',
      );
    });

    await step('closing a tab disconnects its peers at once', async () => {
      const aliceAtBob = connectedDirectly('Alice');
      await bob.go('#/network');
      await bob.page.waitFor(aliceAtBob, { message: 'alice connected to bob' });
      await alice2.page.close();
      await bob.page.waitFor(`!(${aliceAtBob})`, { message: 'bob sees alice leave', timeout: 3_000 });
    });
  } catch {
    // the failing step is already recorded
  }
  const errors = [alice, alice2, alicePhone, bob, daveUi].flatMap((u) => u?.page.errors ?? []).concat(carol?.errors ?? []);
  if (errors.length) results.push({ name: 'no page errors', ok: false, error: errors.join('\n') });
  return results;
}
