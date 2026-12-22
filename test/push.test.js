// Web Push (docs/NOTIFICATIONS.md §5): the bytes on the wire, and the rules
// about who may put them there.
//
// The first half is checked against **the RFCs' own worked examples** rather
// than against our own output, which is the only kind of check worth having
// for a cryptographic function: RFC 8291 §5 and Appendix A publish a complete
// example of a Web Push encryption, every intermediate value included, and
// RFC 8292 §2.4 publishes a VAPID token with the key that signed it. Code that
// agrees with those agrees with every push service in the world; code that
// agrees with itself agrees with nothing.
//
// The second half is the sender, over an injected `fetch` and an injected
// clock: what it sends, what it refuses to send, and — the one that matters
// most, because it is the whole of §5.4 — that it pushes only what this
// device's own person did.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { b64url, fromB64url, utf8, fromUtf8 } from '../src/core/encoding.js';
import {
  PUSH_PAD_BYTES,
  RECORD_SIZE,
  VAPID_LIFETIME_MS,
  audienceOf,
  encryptPush,
  generateVapidKeys,
  padRecord,
  pushKeys,
  pushRequest,
  readVapid,
  vapidAuthorization,
  verifyVapid,
} from '../src/core/push.js';
import {
  MAX_WAKE_KEYS,
  WAKE_FRESH_MS,
  WAKE_RATE,
  WAKE_RATE_WINDOW_MS,
  isWakeKey,
  keepWakeKey,
  liveWakeKeys,
  pushEventsFor,
  pushPayloadOf,
  topicOf,
  wakePayloadOf,
} from '../src/core/wake.js';
import { PushOutbox, MAX_OUTBOX } from '../src/core/push-outbox.js';
import { PUSH_KINDS, notificationFor, readPushPayload } from '../src/sw-notify.js';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { createIdentity } from '../src/core/identity.js';
import { createDevice } from './helpers.js';

const subtle = globalThis.crypto.subtle;

// ---------------------------------------------------------------- RFC 8291

// RFC 8291 §5 and Appendix A, verbatim. The receiver is the "user agent" — the
// phone being woken — and the sender the "application server", which in this
// design is another person's browser.
const VECTOR = {
  plaintext: 'When I grow up, I want to be a watermelon',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  // Appendix A's intermediate values.
  ecdhSecret: 'kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs',
  ikm: 'S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg',
  cek: 'oIhVW04MRdy2XN9CiKLxTg',
  nonce: '4h_95klXJ5E_qnoN',
  header: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  // §5: the whole body, header and ciphertext together.
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
    'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
    'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** The sender's keypair from the vector, so the output is reproducible. */
async function vectorKeyPair() {
  const raw = fromB64url(VECTOR.asPublic);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: b64url(raw.subarray(1, 33)),
    y: b64url(raw.subarray(33, 65)),
    d: VECTOR.asPrivate,
  };
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
  return {
    privateKey: await subtle.importKey('jwk', jwk, algorithm, false, ['deriveBits']),
    publicKey: await subtle.importKey('raw', raw, algorithm, true, []),
  };
}

test('RFC 8291: every intermediate value of the published example', async () => {
  const pair = await vectorKeyPair();
  const keys = await pushKeys({
    uaPublic: fromB64url(VECTOR.uaPublic),
    authSecret: fromB64url(VECTOR.authSecret),
    asPublic: fromB64url(VECTOR.asPublic),
    privateKey: pair.privateKey,
    salt: fromB64url(VECTOR.salt),
  });
  assert.equal(b64url(keys.ecdhSecret), VECTOR.ecdhSecret, 'ECDH agreement');
  assert.equal(b64url(keys.ikm), VECTOR.ikm, 'input keying material');
  assert.equal(b64url(keys.cek), VECTOR.cek, 'content encryption key');
  assert.equal(b64url(keys.nonce), VECTOR.nonce, 'nonce');
});

test('RFC 8291: the example encrypts, byte for byte, to the body in the RFC', async () => {
  const body = await encryptPush({
    p256dh: fromB64url(VECTOR.uaPublic),
    auth: fromB64url(VECTOR.authSecret),
    plaintext: utf8(VECTOR.plaintext),
    // The RFC's example pads to nothing: the record is the text, the
    // delimiter, and no more. Ours pads to a fixed size (§5.9), which is a
    // choice of this design and not part of the content coding.
    padTo: 0,
    salt: fromB64url(VECTOR.salt),
    keyPair: await vectorKeyPair(),
  });
  assert.equal(b64url(body), VECTOR.body);
  // The header is the first 86 octets, as Appendix A says in so many words.
  assert.equal(b64url(body.subarray(0, 86)), VECTOR.header);
});

test('a push decrypts at the receiver, which is the only end-to-end check there is', async () => {
  // The vector's own receiver key, used the way a browser would use it.
  const uaRaw = fromB64url(VECTOR.uaPublic);
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
  const uaPrivate = await subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: b64url(uaRaw.subarray(1, 33)), y: b64url(uaRaw.subarray(33, 65)), d: VECTOR.uaPrivate },
    algorithm,
    false,
    ['deriveBits'],
  );

  const message = utf8('{"v":1,"k":"mention"}');
  const body = await encryptPush({ p256dh: uaRaw, auth: fromB64url(VECTOR.authSecret), plaintext: message });

  // Take the header apart as a user agent does (RFC 8188 §2.1).
  const salt = body.subarray(0, 16);
  const recordSize = new DataView(body.buffer, body.byteOffset).getUint32(16, false);
  const idLength = body[20];
  const asPublic = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);
  assert.equal(recordSize, RECORD_SIZE);
  assert.equal(idLength, 65);

  const shared = new Uint8Array(
    await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', asPublic, algorithm, false, []) }, uaPrivate, 256),
  );
  assert.equal(b64url(shared).length, 43);

  const keys = await pushKeys({
    uaPublic: uaRaw,
    authSecret: fromB64url(VECTOR.authSecret),
    asPublic,
    // The same agreement, from the other end: our private key against theirs.
    privateKey: uaPrivate,
    peerPublic: asPublic,
    salt,
  });
  // pushKeys agreed with the sender's public key, so the ECDH secret matches.
  assert.equal(b64url(keys.ecdhSecret), b64url(shared));

  const cek = await subtle.importKey('raw', keys.cek, 'AES-GCM', false, ['decrypt']);
  const record = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: keys.nonce }, cek, ciphertext));
  // The padding is inside the encryption, so what the push service saw was one
  // fixed length whatever this said (§5.9).
  assert.equal(record.length, PUSH_PAD_BYTES);
  assert.equal(record[message.length], 0x02, 'the last-record delimiter');
  assert.equal(fromUtf8(record.subarray(0, message.length)), '{"v":1,"k":"mention"}');
});

test('every push is the same size on the wire, whatever it says', async () => {
  const sub = { p256dh: fromB64url(VECTOR.uaPublic), auth: fromB64url(VECTOR.authSecret) };
  const sizes = new Set();
  for (const text of ['{"v":1,"k":"any"}', '{"v":1,"k":"mention","a":"' + 'A'.repeat(43) + '","ts":1760000000000}']) {
    sizes.add((await encryptPush({ ...sub, plaintext: utf8(text) })).length);
  }
  assert.equal(sizes.size, 1, 'two payloads of different lengths produced two sizes');
  assert.equal(padRecord(utf8('hi'), 10).length, 10);
  // Longer than the padding target is not truncated — it simply gets none.
  assert.equal(padRecord(utf8('hello'), 3).length, 6);
});

test('a malformed subscription is refused before anything is derived', async () => {
  const plaintext = utf8('x');
  const auth = fromB64url(VECTOR.authSecret);
  const p256dh = fromB64url(VECTOR.uaPublic);
  await assert.rejects(() => encryptPush({ p256dh: p256dh.subarray(0, 64), auth, plaintext }), /subscription key/);
  await assert.rejects(() => encryptPush({ p256dh, auth: auth.subarray(0, 8), plaintext }), /auth secret/);
  await assert.rejects(() => encryptPush({ p256dh, auth, plaintext, salt: new Uint8Array(8) }), /salt/);
  // A payload that cannot fit one record is a RangeError, not a silent truncation.
  await assert.rejects(() => encryptPush({ p256dh, auth, plaintext: new Uint8Array(4096) }), RangeError);
});

// ---------------------------------------------------------------- RFC 8292

// RFC 8292 §2.4, verbatim: a token, and the key that signed it.
const VAPID_VECTOR = {
  authorization:
    'vapid t=eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA' +
    ', k=BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs',
  // Figure 2's JWK, which is the same key in the other encoding.
  x: 'DUfHPKLVFQzVvnCPGyfucbECzPDa7rWbXriLcysAjEc',
  y: 'F6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs',
};

test('RFC 8292: the published token verifies against the key published beside it', async () => {
  assert.ok(await verifyVapid(VAPID_VECTOR.authorization), 'the RFC’s own token did not verify');

  const parts = readVapid(VAPID_VECTOR.authorization);
  assert.deepEqual(parts.header, { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(parts.claims, { aud: 'https://push.example.net', exp: 1453523768, sub: 'mailto:push@example.com' });
  // `k` is the JWK's two coordinates as one uncompressed point (X9.62).
  const raw = fromB64url(parts.pub);
  assert.equal(raw[0], 0x04);
  assert.equal(b64url(raw.subarray(1, 33)), VAPID_VECTOR.x);
  assert.equal(b64url(raw.subarray(33, 65)), VAPID_VECTOR.y);

  // A token that has been tampered with does not verify, which is what makes
  // the test above mean anything.
  // The first six bits of the signature changed, and it no longer verifies —
  // which is what makes the line above mean anything. The *first* character,
  // because the last one of a base64url string carries spare bits that decode
  // away, so flipping it would change nothing and prove nothing.
  const [token, pub] = VAPID_VECTOR.authorization.slice('vapid t='.length).split(', k=');
  const [head, claims, signature] = token.split('.');
  const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
  assert.ok(!(await verifyVapid(`vapid t=${head}.${claims}.${flipped}, k=${pub}`)));
  assert.ok(!(await verifyVapid('vapid t=not.a.token, k=nope')));
  assert.equal(readVapid('Bearer something'), null);
});

test('our own token has the shape the RFC describes, and verifies', async () => {
  const vapid = await generateVapidKeys();
  const now = 1_700_000_000_000;
  const authorization = await vapidAuthorization({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc?x=1', vapid, now });

  assert.ok(await verifyVapid(authorization));
  const { header, claims, pub } = readVapid(authorization);
  assert.deepEqual(header, { typ: 'JWT', alg: 'ES256' });
  // The audience is the origin: the path of an endpoint is the secret part of
  // it and has no business in a header a push service logs.
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(audienceOf('https://web.push.apple.com/one/two?three'), 'https://web.push.apple.com');
  assert.equal(claims.exp, Math.floor((now + VAPID_LIFETIME_MS) / 1000));
  // RFC 8292 §2: at most 24 hours ahead.
  assert.ok(claims.exp - now / 1000 <= 24 * 60 * 60);
  assert.equal(pub, vapid.pub);
  assert.equal(fromB64url(vapid.pub).length, 65);
});

test('a request carries the headers RFC 8030 asks for', async () => {
  const vapid = await generateVapidKeys();
  const sub = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc', p256dh: VECTOR.uaPublic, auth: VECTOR.authSecret };
  const request = await pushRequest({ sub, vapid, plaintext: utf8('{"v":1,"k":"like"}'), topic: 'abcdefghijklmnopqrstuv' });

  assert.equal(request.url, sub.endpoint);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(request.headers.TTL, '86400');
  assert.equal(request.headers.Urgency, 'normal');
  assert.equal(request.headers.Topic, 'abcdefghijklmnopqrstuv');
  assert.ok(request.headers.Authorization.startsWith('vapid t='));
  assert.ok(request.body instanceof Uint8Array);

  // No topic, no header: an absent Topic is not an empty one.
  const plain = await pushRequest({ sub, vapid, plaintext: utf8('{}') });
  assert.ok(!('Topic' in plain.headers));
});

// ---------------------------------------------------------------- the wake key

const fakeSub = (n = 1) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/endpoint-${n}`,
  p256dh: VECTOR.uaPublic,
  auth: VECTOR.authSecret,
});

test('a wake key is checked as strictly as anything else a stranger can send', async () => {
  const vapid = await generateVapidKeys();
  const good = wakePayloadOf({ sub: fakeSub(), vapid, exp: 1_700_000_000_000 });
  assert.ok(isWakeKey(good));

  // Taking it back: a null `sub`, and nothing else changes (§5.3).
  assert.ok(isWakeKey({ ...good, sub: null }));

  for (const bad of [
    { ...good, v: 2 },
    { ...good, kind: 'wake' },
    { ...good, extra: 1 },
    { ...good, sub: { ...fakeSub(), endpoint: 'http://insecure.example/x' } },
    { ...good, sub: { ...fakeSub(), endpoint: 'not a url' } },
    { ...good, sub: { ...fakeSub(), p256dh: 'short' } },
    { ...good, sub: { ...fakeSub(), auth: VECTOR.uaPublic } },
    { ...good, sub: { ...fakeSub(), also: 1 } },
    { ...good, vapid: { pub: vapid.pub } },
    { ...good, vapid: { ...vapid, pub: 'short' } },
    { ...good, exp: -1 },
    { ...good, exp: 'soon' },
  ]) {
    assert.ok(!isWakeKey(bad), `accepted ${JSON.stringify(bad).slice(0, 90)}`);
  }

  // An endpoint long enough to be an attack on the payload budget is refused.
  assert.ok(!isWakeKey({ ...good, sub: { ...fakeSub(), endpoint: `https://x.example/${'a'.repeat(2000)}` } }));
});

test('a person gets at most eight keys, newest first, and a null sub takes one back', async () => {
  const exp = 2_000_000_000_000;
  // One VAPID keypair per device, because that is what a device is here: an
  // endpoint is rotated by the push service, a keypair is generated once.
  const vapids = [];
  for (let i = 0; i < MAX_WAKE_KEYS + 3; i++) vapids.push(await generateVapidKeys());

  let keys = [];
  for (const [i, vapid] of vapids.entries()) keys = keepWakeKey(keys, wakePayloadOf({ sub: fakeSub(i), vapid, exp }), i);
  assert.equal(keys.length, MAX_WAKE_KEYS, 'eight at most, however many devices say hello');
  assert.equal(keys[0].sub.endpoint, fakeSub(vapids.length - 1).endpoint, 'the newest is first');

  // The same device saying it again replaces its entry rather than filling a
  // second slot: a phone that re-subscribes is still one phone.
  const again = keys[2];
  const before = keys.length;
  keys = keepWakeKey(keys, wakePayloadOf({ sub: fakeSub(99), vapid: again.vapid, exp }), 100);
  assert.equal(keys.length, before);
  assert.equal(keys[0].sub.endpoint, fakeSub(99).endpoint);
  assert.equal(keys.filter((k) => k.vapid.pub === again.vapid.pub).length, 1);

  // And an endpoint handed over under a new keypair is not a ninth key either.
  keys = keepWakeKey(keys, wakePayloadOf({ sub: fakeSub(99), vapid: await generateVapidKeys(), exp }), 101);
  assert.equal(keys.filter((k) => k.sub.endpoint === fakeSub(99).endpoint).length, 1);

  // Taking it back (§5.3): a null `sub` names no endpoint, so what it takes
  // back is whatever that device had subscribed with — and only that one.
  const held = keys.length;
  keys = keepWakeKey(keys, { v: 1, kind: 'wake-key', sub: null, vapid: keys[1].vapid, exp }, 102);
  assert.equal(keys.length, held - 1);

  // Expiry is read, not trusted to be in the future.
  const vapid = vapids[0];
  const live = liveWakeKeys(
    [
      { sub: fakeSub(1), vapid, exp: 1000 },
      { sub: fakeSub(2), vapid, exp: 5000 },
    ],
    3000,
  );
  assert.deepEqual(
    live.map((k) => k.sub.endpoint),
    [fakeSub(2).endpoint],
  );
});

// ---------------------------------------------------------------- who gets pushed

async function world() {
  const [alice, bob, carol] = await Promise.all([createIdentity(), createIdentity(), createIdentity()]);
  const store = new Store(new MemoryBackend());
  await store.open();
  return { alice, bob, carol, store, pub: (who, type, body, options) => store.publish(who, type, body, options) };
}

/** What this device would push for an entry, as `pushEventsFor` reads it. */
const eventsOf = (entry, store, who) =>
  pushEventsFor(entry, { author: who.author, me: who.id, authorOf: (id) => store.get(id)?.msg.author ?? null });

test('a like, a repost, a reply, a mention and a follow each name who they concern', async () => {
  const { alice, bob, store, pub } = await world();
  const post = await pub(bob, 'post', { text: 'hello' });

  const like = await pub(alice, 'like', { target: post.id, value: true });
  assert.deepEqual(eventsOf(like, store, alice), [{ k: 'like', to: bob.author, m: post.id }]);

  const repost = await pub(alice, 'rewisp', { target: { id: post.id, author: bob.author }, value: true });
  assert.deepEqual(eventsOf(repost, store, alice), [{ k: 'repost', to: bob.author, m: post.id }]);

  const ref = { id: post.id, author: bob.author };
  const reply = await pub(alice, 'post', { text: 'hi', reply: { parent: ref, root: ref } });
  assert.deepEqual(eventsOf(reply, store, alice), [{ k: 'reply', to: bob.author, m: reply.id }]);

  const follow = await pub(alice, 'follow', { target: bob.id, following: true });
  assert.deepEqual(eventsOf(follow, store, alice), [{ k: 'follow', to: bob.id, m: null }]);

  // Unfollowing, unliking and taking a repost back are not events: nothing
  // happened to anybody (§4.1).
  const unlike = await pub(alice, 'like', { target: post.id, value: false });
  assert.deepEqual(eventsOf(unlike, store, alice), []);
  const unfollow = await pub(alice, 'follow', { target: bob.id, following: false });
  assert.deepEqual(eventsOf(unfollow, store, alice), []);
});

test('a post that names people pushes one event each, and never to yourself', async () => {
  const { alice, bob, carol, store, pub } = await world();
  const text = `@Bob @Carol @Me hello`;
  const mentions = [
    { at: 0, len: 4, id: bob.id },
    { at: 5, len: 6, id: carol.id },
    { at: 12, len: 3, id: alice.id },
  ];
  const entry = await pub(alice, 'post', { text, mentions });
  assert.deepEqual(
    eventsOf(entry, store, alice).map((e) => [e.k, e.to]),
    [
      ['mention', bob.id],
      ['mention', carol.id],
    ],
  );

  // A reply that also names its parent's author is one notice, not two: the
  // reply already says so, and two buzzes for one act is the thing §5.6 is
  // about.
  const post = await pub(bob, 'post', { text: 'x' });
  const ref = { id: post.id, author: bob.author };
  const both = await pub(alice, 'post', { text: '@Bob yes', mentions: [{ at: 0, len: 4, id: bob.id }], reply: { parent: ref, root: ref } });
  assert.deepEqual(eventsOf(both, store, alice).map((e) => e.k), ['reply']);
});

test('a like of my own post, and a post of someone else’s, are not mine to push', async () => {
  const { alice, bob, store, pub } = await world();
  const mine = await pub(alice, 'post', { text: 'mine' });
  const myLike = await pub(alice, 'like', { target: mine.id, value: true });
  assert.deepEqual(eventsOf(myLike, store, alice), [], 'nobody is told you liked yourself');

  // The whole of §5.4 in one line: somebody else's like is not pushed by us,
  // however well we know their recipient.
  const bobLike = await pub(bob, 'like', { target: mine.id, value: true });
  assert.deepEqual(eventsOf(bobLike, store, alice), []);
});

test('a topic is a short, legal RFC 8030 token taken from the event’s own id', async () => {
  const { alice, bob, store, pub } = await world();
  const post = await pub(bob, 'post', { text: 'hello' });
  const like = await pub(alice, 'like', { target: post.id, value: true });
  const topic = topicOf(like.id);
  assert.equal(topic.length, 22);
  assert.match(topic, /^[A-Za-z0-9_-]{1,32}$/, 'RFC 8030 §5.4 allows 32 base64url characters');
  assert.equal(topic, like.id.slice(0, 22));
  assert.equal(topicOf(like.id), topicOf(like.id), 'the same event collapses onto itself');
});

// ---------------------------------------------------------------- the sender

/** A fetch that records what it was asked to do and answers what it is told to. */
function fakeFetch(answer = () => ({ ok: true, status: 201 })) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, ...options });
    const result = answer(calls.length, url);
    if (result instanceof Error) throw result;
    return { ok: result.status < 300, status: result.status };
  };
  fetch.calls = calls;
  return fetch;
}

/** An outbox with a wake key for Bob, a fake clock and a fake fetch. */
async function sender({ answer, enabled = true } = {}) {
  const { alice, bob, store, pub } = await world();
  const vapid = await generateVapidKeys();
  const backend = new MemoryBackend();
  let now = 1_700_000_000_000;
  const fetch = fakeFetch(answer);
  // `auto: false`: every test here sets the clock and then asks what went out,
  // which a queue that drains itself the moment something lands would decide
  // before the test had finished setting up.
  const outbox = await new PushOutbox({
    backend,
    store,
    identity: alice,
    fetch,
    now: () => now,
    enabled: () => enabled,
    auto: false,
  }).open();
  await outbox.keyFrom(bob.id, wakePayloadOf({ sub: fakeSub(), vapid, exp: now + 7 * 24 * 3600 * 1000 }));
  return {
    alice,
    bob,
    store,
    // Published on the fake clock as well: the freshness window measures an
    // event's own time, so a test that set one clock and not the other would
    // be measuring the gap between them.
    pub: (who, type, body, options) => pub(who, type, body, { ts: now, ...options }),
    outbox,
    fetch,
    clock: { set: (at) => (now = at), get: () => now },
    backend,
  };
}

test('a like of somebody’s post pushes to them, once, with the right headers', async () => {
  const { alice, bob, pub, outbox, fetch, clock } = await sender();
  const post = await pub(bob, 'post', { text: 'hello' });
  const like = await pub(alice, 'like', { target: post.id, value: true });
  await outbox.drain();

  assert.equal(fetch.calls.length, 1);
  const call = fetch.calls[0];
  assert.equal(call.url, fakeSub().endpoint);
  assert.equal(call.headers.Topic, topicOf(like.id));
  assert.equal(call.headers.TTL, '86400');
  assert.equal(call.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(readVapid(call.headers.Authorization).claims.aud, 'https://fcm.googleapis.com');
  // Same size as every other push, whatever it says (§5.9).
  assert.ok(call.body.length > PUSH_PAD_BYTES);

  // Draining again sends nothing: what went through is done with.
  await outbox.drain();
  assert.equal(fetch.calls.length, 1);
  clock.set(clock.get() + 1000);
  await outbox.drain();
  assert.equal(fetch.calls.length, 1);
});

test('nothing is sent for somebody else’s act, even holding their recipient’s key', async () => {
  const { bob, store, pub, outbox, fetch } = await sender();
  const carol = await createIdentity();
  const post = await pub(bob, 'post', { text: 'hello' });
  // Carol likes Bob's post and the message reaches this device. We hold Bob's
  // wake key; Carol's like is still not ours to push (§5.4).
  await pub(carol, 'like', { target: post.id, value: true });
  await outbox.drain();
  assert.equal(fetch.calls.length, 0);
  assert.equal(outbox.pending(), 0, 'and nothing was even queued');
});

test('nothing is sent to someone who never gave a key, and nothing at all while the setting is off', async () => {
  const carol = await createIdentity();
  const off = await sender({ enabled: false });
  const post = await off.pub(off.bob, 'post', { text: 'hello' });
  await off.pub(off.alice, 'like', { target: post.id, value: true });
  await off.outbox.drain();
  assert.equal(off.fetch.calls.length, 0, 'the switch is off');

  const on = await sender();
  const stranger = await on.pub(carol, 'post', { text: 'hello' });
  await on.pub(on.alice, 'like', { target: stranger.id, value: true });
  await on.outbox.drain();
  assert.equal(on.fetch.calls.length, 0, 'carol gave no wake key');
});

test('at most ten pushes to one person an hour', async () => {
  const { alice, bob, pub, outbox, fetch, clock } = await sender();
  const posts = [];
  for (let i = 0; i < WAKE_RATE + 4; i++) posts.push(await pub(bob, 'post', { text: `p${i}` }));
  for (const post of posts) {
    await pub(alice, 'like', { target: post.id, value: true });
    await pub(alice, 'like', { target: post.id, value: false });
  }
  await outbox.drain();
  assert.equal(fetch.calls.length, WAKE_RATE);

  // An hour later the window has moved and the limit is a limit again — but
  // the events it refused are by then too old to send, so nothing goes out.
  clock.set(clock.get() + WAKE_RATE_WINDOW_MS + 1);
  await outbox.drain();
  assert.equal(fetch.calls.length, WAKE_RATE, 'a backlog an hour old is not a backlog worth buzzing about');

  const fresh = await pub(bob, 'post', { text: 'now' });
  await pub(alice, 'like', { target: fresh.id, value: true });
  await outbox.drain();
  assert.equal(fetch.calls.length, WAKE_RATE + 1);
});

test('an event older than the freshness window is dropped rather than pushed late', async () => {
  const { alice, bob, pub, outbox, fetch, clock } = await sender();
  const post = await pub(bob, 'post', { text: 'hello' });
  // Published while this device had no network, and read an hour and a bit later.
  await pub(alice, 'like', { target: post.id, value: true });
  clock.set(clock.get() + WAKE_FRESH_MS + 1000);
  await outbox.drain();
  assert.equal(fetch.calls.length, 0);
  assert.equal(outbox.pending(), 0, 'and it is gone, not kept forever');
});

test('a push that fails is retried, and a 410 drops the key on the spot', async () => {
  // First attempt: the network is not there. Second: it is.
  let fail = true;
  const retrying = await sender({ answer: () => (fail ? new TypeError('Failed to fetch') : { status: 201 }) });
  const post = await retrying.pub(retrying.bob, 'post', { text: 'hello' });
  await retrying.pub(retrying.alice, 'like', { target: post.id, value: true });
  await retrying.outbox.drain();
  assert.equal(retrying.fetch.calls.length, 1);
  assert.equal(retrying.outbox.pending(), 1, 'kept, because it never reached the push service');
  fail = false;
  await retrying.outbox.drain();
  assert.equal(retrying.fetch.calls.length, 2);
  assert.equal(retrying.outbox.pending(), 0);

  // 410 Gone: the subscription is dead, so the key goes and nothing is retried.
  const gone = await sender({ answer: () => ({ status: 410 }) });
  const theirs = await gone.pub(gone.bob, 'post', { text: 'hello' });
  await gone.pub(gone.alice, 'like', { target: theirs.id, value: true });
  await gone.outbox.drain();
  assert.equal(gone.fetch.calls.length, 1);
  assert.equal(gone.outbox.keysFor(gone.bob.id).length, 0, 'the dead key was dropped');
  assert.equal(gone.outbox.pending(), 0);

  const another = await gone.pub(gone.bob, 'post', { text: 'again' });
  await gone.pub(gone.alice, 'like', { target: another.id, value: true });
  await gone.outbox.drain();
  assert.equal(gone.fetch.calls.length, 1, 'and nothing tries it again');
});

test('the outbox is bounded: a long outage drops the oldest rather than growing', async () => {
  const offline = await sender({ answer: () => new TypeError('Failed to fetch') });
  const posts = [];
  for (let i = 0; i < MAX_OUTBOX + 5; i++) posts.push(await offline.pub(offline.bob, 'post', { text: `p${i}` }));
  for (const post of posts) {
    await offline.pub(offline.alice, 'like', { target: post.id, value: true });
    await offline.pub(offline.alice, 'like', { target: post.id, value: false });
  }
  assert.ok(offline.outbox.pending() <= MAX_OUTBOX, `outbox grew to ${offline.outbox.pending()}`);
});

test('a push published while a slow one is in flight is not lost', async () => {
  // The queue is handed to a drain and replaced, rather than read in place:
  // what this device publishes while a `fetch` is awaited lands in the new one,
  // and assigning over the live array afterwards would throw it away.
  const { alice, bob, pub, outbox, fetch } = await sender({ answer: () => ({ status: 201 }) });
  const first = await pub(bob, 'post', { text: 'one' });
  const second = await pub(bob, 'post', { text: 'two' });

  await pub(alice, 'like', { target: first.id, value: true });
  const draining = outbox.drain();
  // While that is in flight, a second like is published.
  await pub(alice, 'like', { target: second.id, value: true });
  await draining;

  assert.equal(outbox.pending(), 1, 'the second like is still owed');
  await outbox.drain();
  assert.equal(fetch.calls.length, 2, 'and goes out');
});

test('blocking somebody drops the key they gave you', async () => {
  const { bob, outbox } = await sender();
  assert.equal(outbox.keysFor(bob.id).length, 1);
  outbox.forget(bob.id);
  assert.equal(outbox.keysFor(bob.id).length, 0);
});

test('a key survives a restart, and an expired one does not come back', async () => {
  const { alice, bob, store, backend, outbox, clock } = await sender();
  const kept = outbox.keysFor(bob.id);
  assert.equal(kept.length, 1);
  outbox.stop();

  const reopened = await new PushOutbox({ backend, store, identity: alice, fetch: fakeFetch(), now: () => clock.get(), auto: false }).open();
  assert.equal(reopened.keysFor(bob.id).length, 1, 'the key was written down');

  reopened.stop();
  const later = await new PushOutbox({ backend, store, identity: alice, fetch: fakeFetch(), now: () => kept[0].exp + 1, auto: false }).open();
  assert.equal(later.keysFor(bob.id).length, 0, 'an expired key is not a key');
});

test('a linked device of mine pushes for what it did, and not for what my other device did', async () => {
  const { alice, bob, pub, outbox, fetch } = await sender();
  const phone = await createDevice(alice, 'Phone');
  await pub(alice, 'device', phone.link);
  const post = await pub(bob, 'post', { text: 'hello' });
  // The like is written on the phone and replicates here. It is this person's
  // act, but it is not this device's: the phone pushed it where it happened.
  await pub(phone.identity, 'like', { target: post.id, value: true });
  await outbox.drain();
  assert.equal(fetch.calls.length, 0);
});

// ---------------------------------------------------------------- the worker
//
// Unit 5.5: the part of the worker that could be wrong. The handlers around it
// cannot be tested in any harness — a real push needs a real push service — so
// everything a handler would otherwise decide is a function, and this is it.

test('a push becomes one line, built from what this device already holds', () => {
  const payload = pushPayloadOf({ k: 'mention', a: 'A'.repeat(43), m: 'B'.repeat(43), ts: 1 });
  const strings = { mention: '{who} vous a mentionné', any: 'Nouvelle activité', someone: 'Quelqu’un' };

  // The name is read here, never sent: the payload carries an id.
  assert.equal(notificationFor(payload, { name: 'Alice', strings }).title, 'Alice vous a mentionné');
  // A profile that has not arrived is the one case a name is not known. It is
  // the normal case for a push, which can outrun replication (§5.5).
  assert.equal(notificationFor(payload, { strings }).title, 'Quelqu’un vous a mentionné');
  assert.ok(!JSON.stringify(payload).includes('Alice'), 'no text, ever');

  // The row it opens, and the tag that keeps a retry from stacking (§5.6).
  const notice = notificationFor(payload, { name: 'Alice', strings });
  assert.equal(notice.hash, '#/notifications');
  assert.equal(notice.tag, `mention:${'B'.repeat(43)}`);
  assert.equal(notificationFor({ ...payload, k: 'follow', m: undefined }, { strings }).tag, `follow:${'A'.repeat(43)}`);
});

test('"just new activity" is the reader’s choice, and is enforced on the reader’s device', () => {
  const payload = pushPayloadOf({ k: 'like', a: 'A'.repeat(43), m: 'B'.repeat(43), ts: 1 });
  const strings = { like: '{who} liked your post', any: 'New activity' };

  // The sender sent a kind and an id; this person asked for neither on a lock
  // screen, and that is settled here rather than trusted to the sender (§5.5).
  const quiet = notificationFor(payload, { name: 'Alice', strings, detail: 'any' });
  assert.equal(quiet.title, 'New activity');
  assert.ok(!quiet.title.includes('Alice'));
  assert.equal(quiet.tag, 'any', 'one line, replaced rather than stacked');

  // And the other direction: a sender that volunteered nothing says nothing,
  // whatever this device would have allowed.
  assert.equal(notificationFor({ v: 1, k: 'any', ts: 1 }, { name: 'Alice', strings }).title, 'New activity');
});

test('a payload that does not check out shows nothing to build a line from', () => {
  for (const bad of [
    null,
    'a string',
    { v: 2, k: 'like', a: 'A'.repeat(43), ts: 1 },
    { v: 1, k: 'shout', a: 'A'.repeat(43), ts: 1 },
    { v: 1, k: 'like', a: 'nope', ts: 1 },
    { v: 1, k: 'like', a: 'A'.repeat(43), m: 'nope', ts: 1 },
  ]) {
    assert.equal(readPushPayload(bad), null, `accepted ${JSON.stringify(bad)}`);
    assert.equal(notificationFor(bad), null);
  }
  // The handler shows "New activity" for a null, because `userVisibleOnly`
  // means a push that showed nothing would cost the subscription — but that
  // decision is the handler's, and this function says only "nothing to say".

  // Every kind the sender can write is a kind this can read, which is the one
  // way the two files could drift apart.
  for (const k of ['like', 'repost', 'reply', 'mention', 'follow']) {
    assert.ok(PUSH_KINDS.includes(k));
    assert.ok(notificationFor(pushPayloadOf({ k, a: 'A'.repeat(43), m: null, ts: 1 })));
  }
});

test('the built worker carries the mapping, with nothing left to resolve', async () => {
  // The build inlines src/sw-notify.js into dist/sw.js (vite.config.js), so
  // the one way this could ship broken is a token that was never filled in or
  // an `export` the inliner left behind — both of which make a worker that
  // throws on registration and an app that silently stops working offline.
  const { readFile } = await import('node:fs/promises');
  const built = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8').catch(() => null);
  if (built === null) return; // no build here; `npm run build` makes one

  assert.ok(built.includes('function notificationFor'), 'the mapping was not inlined');
  assert.ok(!/\bexport\b/.test(built), 'an export survived the inlining');
  for (const token of ['__NOTIFY__', '__PRECACHE__', '__BUILD__']) {
    assert.ok(!built.includes(token), `${token} was never filled in`);
  }
});
