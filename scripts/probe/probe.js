// The probe page (docs/NOTIFICATIONS.md §5.2, unit 5.1). Run by hand; see
// scripts/push-probe.js for what it is for and why it cannot be a test.
//
// It deliberately imports the app's own src/core/push.js rather than a copy:
// the point of step 3 is that *this* code produces a body and a header that a
// real push service accepts, which a reimplementation here would not show.

import { generateVapidKeys, pushRequest } from '../../src/core/push.js';
import { fromB64url, utf8 } from '../../src/core/encoding.js';

const list = document.querySelector('#steps');
const steps = [];

function step(name) {
  const li = document.createElement('li');
  li.innerHTML = '<span class="mark">…</span>';
  li.append(name);
  list.append(li);
  const record = { name, ok: null, detail: '' };
  steps.push(record);
  return {
    pass(detail = '') {
      record.ok = true;
      record.detail = detail;
      li.className = 'ok';
      li.querySelector('.mark').textContent = '✓';
      if (detail) li.insertAdjacentHTML('beforeend', `<span class="detail">${detail}</span>`);
    },
    fail(detail = '') {
      record.ok = false;
      record.detail = detail;
      li.className = 'no';
      li.querySelector('.mark').textContent = '✗';
      if (detail) li.insertAdjacentHTML('beforeend', `<span class="detail">${detail}</span>`);
    },
  };
}

/** Which browser this is, as a line to paste into the design. */
function browserName() {
  const ua = navigator.userAgent;
  const version = (re) => (ua.match(re) ?? [])[1] ?? '?';
  if (/Firefox\//.test(ua)) return `Firefox ${version(/Firefox\/(\d+)/)}`;
  if (/Edg\//.test(ua)) return `Edge ${version(/Edg\/(\d+)/)}`;
  if (/Chrome\//.test(ua)) return `Chrome ${version(/Chrome\/(\d+)/)}`;
  if (/Safari\//.test(ua)) return `Safari ${version(/Version\/(\d+)/)}`;
  return ua.slice(0, 60);
}

async function run() {
  list.replaceChildren();
  steps.length = 0;
  let origin = null;

  // 1. The Push API at all, and the permission. On iOS this is where an
  //    uninstalled page stops (§5.8), which is a result and not an error.
  const api = step('the Push API is here, and notifications are allowed');
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    api.fail('no PushManager — on iOS, add this page to the Home Screen first');
    return send(origin);
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return api.fail(`permission: ${permission}`) ?? send(origin);
  const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
  await navigator.serviceWorker.ready;
  api.pass(`permission: ${permission}`);

  // 2. A real subscription, made with a VAPID key generated here — one per
  //    person and per device, exactly as §5.3 describes.
  const subscribing = step('a subscription, with our own VAPID key');
  const vapid = await generateVapidKeys();
  let subscription;
  try {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: fromB64url(vapid.pub),
    });
  } catch (err) {
    subscribing.fail(`${err.name}: ${err.message}`);
    return send(origin);
  }
  const json = subscription.toJSON();
  origin = new URL(json.endpoint).origin;
  subscribing.pass(origin);

  const sub = { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };

  // 3. The claim itself. A POST that the push service is certain to refuse,
  //    because what is being asked is whether the *browser* lets us see the
  //    refusal: a status code means CORS allowed the request, and a TypeError
  //    means it did not. A 400 or a 401 here is the good answer.
  const cors = step('cross-origin POST is answered (the whole of §5.2)');
  try {
    const response = await fetch(sub.endpoint, { method: 'POST', headers: { TTL: '60' } });
    const exposed = ['location', 'ttl'].filter((name) => response.headers.get(name) !== null);
    cors.pass(`HTTP ${response.status}${exposed.length ? `, exposed headers: ${exposed.join(', ')}` : ', no headers exposed'}`);
  } catch (err) {
    cors.fail(`${err.name}: ${err.message} — this vendor refuses cross-origin senders`);
    await subscription.unsubscribe();
    return send(origin);
  }

  // 4. A real push, encrypted and signed by the app's own code.
  const sending = step('an RFC 8291 push, signed with RFC 8292 VAPID, is accepted');
  const payload = utf8(JSON.stringify({ v: 1, k: 'any', ts: Date.now() }));
  let request;
  try {
    request = await pushRequest({ sub, vapid, plaintext: payload, topic: 'probe' });
  } catch (err) {
    sending.fail(`could not build the request: ${err.message}`);
    await subscription.unsubscribe();
    return send(origin);
  }
  let status;
  try {
    const response = await fetch(request.url, { method: 'POST', headers: request.headers, body: request.body });
    status = response.status;
    if (response.ok) sending.pass(`HTTP ${status}, ${request.body.length} bytes`);
    else sending.fail(`HTTP ${status} — ${await response.text().catch(() => '')}`.slice(0, 200));
  } catch (err) {
    sending.fail(`${err.name}: ${err.message}`);
  }

  // 5. And did it arrive, with the payload intact? The worker says so.
  const arriving = step('the worker woke, and the payload decrypted');
  if (status && status < 300) {
    const heard = await new Promise((resolve) => {
      const onMessage = (event) => {
        if (event.data?.probe) resolve(event.data);
      };
      navigator.serviceWorker.addEventListener('message', onMessage);
      setTimeout(() => resolve(null), 20_000);
    });
    if (heard?.text) arriving.pass(`payload: ${heard.text}`);
    else if (heard) arriving.fail('the push arrived with no readable payload');
    else arriving.fail('no push in 20 s');
  } else {
    arriving.fail('not asked: nothing was accepted');
  }

  await subscription.unsubscribe();
  await send(origin);
}

/** Hand the results to the node script, which prints them. */
async function send(origin) {
  const result = { browser: browserName(), origin, steps };
  await fetch('/result', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(result) }).catch(() => {});
}

document.querySelector('#run').addEventListener('click', () => {
  run().catch((err) => step('unexpected').fail(`${err.name}: ${err.message}`));
});
