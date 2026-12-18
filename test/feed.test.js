import { test } from 'node:test';
import assert from 'node:assert/strict';
import { utf8, fromUtf8, canonicalize } from '../src/core/encoding.js';
import { seal, sign } from '../src/core/crypto.js';
import { createIdentity } from '../src/core/identity.js';
import {
  createMessage,
  verifyMessage,
  messageId,
  isValidBody,
  signDeviceClaim,
  signPrekeyClaim,
  prekeyClaim,
  MESSAGE_TYPES,
  LIMITS,
} from '../src/core/feed.js';

const alice = await createIdentity();
const bob = await createIdentity();

const profileBody = (id = alice) => ({ name: 'Alice', bio: 'hi', enc: id.encryptionPublicKey });

// A video in a post (DESIGN.md §4.5): the manifest blob's hash and size, the
// shape and length of what it describes, a poster on the display-image budget
// and the inline placeholder. `H` is a well-formed hash.
const H = (c) => c.repeat(43);
const poster = (fields = {}) => ({ hash: H('p'), type: 'image/webp', width: 1280, height: 720, bytes: 120_000, ...fields });
const video = (fields = {}) => ({
  hash: H('m'),
  bytes: 4_000,
  type: 'video/mp4',
  width: 1280,
  height: 720,
  ms: 47_000,
  total: 12 * 1024 * 1024,
  poster: poster(),
  thumb: 'T'.repeat(40),
  ...fields,
});
const image = (fields = {}) => ({ hash: H('a'), type: 'image/webp', width: 1280, height: 960, bytes: 200_000, thumb: 'T'.repeat(40), ...fields });

test('first message: seq 1, prev null, valid signature, stable id', async () => {
  const { id, msg } = await createMessage(alice, null, 'profile', profileBody(), { ts: 1000 });
  assert.equal(msg.author, alice.id);
  assert.equal(msg.seq, 1);
  assert.equal(msg.prev, null);
  assert.equal(msg.ts, 1000);

  const result = await verifyMessage(msg);
  assert.deepEqual(result, { ok: true, id });
  assert.equal(await messageId(msg), id);
});

test('second message links to the first', async () => {
  const first = await createMessage(alice, null, 'post', { text: 'one' });
  const second = await createMessage(alice, { seq: 1, id: first.id }, 'post', { text: 'two' });
  assert.equal(second.msg.seq, 2);
  assert.equal(second.msg.prev, first.id);
  assert.equal((await verifyMessage(second.msg)).ok, true);
});

test('key order does not matter for verification', async () => {
  const { id, msg } = await createMessage(alice, null, 'post', { text: 'x' });
  const shuffled = { sig: msg.sig, body: msg.body, type: msg.type, ts: msg.ts, prev: msg.prev, seq: msg.seq, author: msg.author };
  assert.deepEqual(await verifyMessage(shuffled), { ok: true, id });
});

test('any change to a signed field breaks the signature', async () => {
  const first = await createMessage(alice, null, 'post', { text: 'one' });
  const { msg } = await createMessage(alice, { seq: 1, id: first.id }, 'post', { text: 'original' });
  const variants = {
    author: { ...msg, author: bob.id },
    seq: { ...msg, seq: 3 },
    prev: { ...msg, prev: 'A'.repeat(43) },
    ts: { ...msg, ts: msg.ts + 1 },
    body: { ...msg, body: { text: 'edited' } },
    'body whitespace': { ...msg, body: { text: 'original ' } },
  };
  for (const [field, variant] of Object.entries(variants)) {
    const result = await verifyMessage(variant);
    assert.equal(result.ok, false, `changing ${field} must fail`);
  }
});

test('structural checks reject malformed messages', async () => {
  const { msg } = await createMessage(alice, null, 'post', { text: 'x' });
  const cases = {
    'extra field': { ...msg, extra: 1 },
    'missing field': (({ ts, ...rest }) => rest)(msg),
    'seq 0': { ...msg, seq: 0 },
    'seq float': { ...msg, seq: 1.5 },
    'prev on seq 1': { ...msg, prev: 'A'.repeat(43) },
    'missing prev on seq 2': { ...msg, seq: 2 },
    'negative ts': { ...msg, ts: -1 },
    'string ts': { ...msg, ts: '1' },
    'unknown type': { ...msg, type: 'poll' },
    'prototype key type': { ...msg, type: 'toString' },
    'bad sig encoding': { ...msg, sig: msg.sig.slice(1) },
    'array': [msg],
    'null': null,
  };
  for (const [name, value] of Object.entries(cases)) {
    const result = await verifyMessage(value);
    assert.equal(result.ok, false, name);
    assert.ok(result.reason, name);
  }
});

test('a validly signed message with an extra field is still rejected', async () => {
  // Fields outside the schema would be unsigned or ignored; refuse them outright.
  const unsigned = { author: alice.id, seq: 1, prev: null, ts: 1, type: 'post', body: { text: 'x' }, extra: 1 };
  const sig = await sign(alice.signingKey, utf8(canonicalize(unsigned)));
  assert.equal((await verifyMessage({ ...unsigned, sig })).ok, false);
});

test('a JSON "__proto__" key is treated as an extra field', async () => {
  const { msg } = await createMessage(alice, null, 'post', { text: 'x' });
  const parsed = JSON.parse(JSON.stringify(msg).replace('"body":{', '"body":{"__proto__":{"admin":true},'));
  assert.equal((await verifyMessage(parsed)).ok, false);
});

test('createMessage refuses invalid bodies', async () => {
  await assert.rejects(createMessage(alice, null, 'post', { text: '' }), TypeError);
  await assert.rejects(createMessage(alice, null, 'post', { text: 'x', more: 1 }), TypeError);
  await assert.rejects(createMessage(alice, null, 'nope', {}), TypeError);
});

test('body validators', async () => {
  const msgId = (await createMessage(alice, null, 'post', { text: 'x' })).id;
  const box = await seal([bob.encryptionPublicKey, alice.encryptionPublicKey], utf8('hi'));
  const proof = await signDeviceClaim(bob.signingKey, alice.id);
  const link = { key: bob.id, name: 'Phone', active: true, proof };
  const unlink = { key: bob.id, name: 'Phone', active: false, upTo: 3 };

  // Stage B's two types (docs/MESSAGING.md §4.2, §5), accepted before
  // anything writes them: a key entry is a tag, a header and a wrapped
  // content key, and a prekey bundle is signed by the device whose log
  // carries it.
  const tags = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefg'; // one base64url character per entry
  const entry = (tag = 'A') => ({ t: tag.repeat(11), h: 'H'.repeat(72), w: 'W'.repeat(64) });
  const entries = (n) => Array.from({ length: n }, (_, i) => entry(tags[i]));
  const frame = { k: [entry('A'), entry('B')], c: 'C'.repeat(1024) };
  const bundle = { ik: bob.encryptionPublicKey, spk: alice.encryptionPublicKey, exp: 1 };
  const prekeys = { ...bundle, spkSig: await signPrekeyClaim(alice.signingKey, bundle) };

  const ref = { id: msgId, author: bob.id };
  const valid = {
    profile: [profileBody(), { name: 'A', enc: alice.encryptionPublicKey }],
    post: [
      { text: 'hello' },
      { text: 'x'.repeat(LIMITS.postLength) },
      { text: 'a reply', reply: { parent: ref, root: ref } },
      { text: 'a quote', quote: ref },
      { text: 'both', reply: { parent: ref, root: { id: msgId, author: alice.id } }, quote: ref },
      { video: video() }, // accepted a release before anything writes one (§4.5)
    ],
    follow: [{ target: bob.id, following: true }, { target: bob.id, following: false }],
    like: [{ target: msgId, value: true }],
    rewisp: [{ target: ref, value: true }, { target: ref, value: false }],
    // A block names a log, not a message (DESIGN.md §7.3). Blocking yourself
    // is a valid message here on purpose: it is ignored where blocks are read,
    // because refusing it would stall the rest of that log (§4).
    block: [{ target: bob.id, value: true }, { target: bob.id, value: false }, { target: alice.id, value: true }],
    dm: [box],
    chat: [
      frame,
      { k: [entry()], c: 'C'.repeat(22) }, // one device, the shortest payload
      { k: entries(LIMITS.chatKeys), c: 'C'.repeat(22) },
      { k: [{ ...entry(), h: 'H'.repeat(115) }], c: 'C'.repeat(LIMITS.sealedCiphertextLength) },
    ],
    prekeys: [prekeys, { ...prekeys, exp: Number.MAX_SAFE_INTEGER }],
    device: [link, unlink, { ...unlink, upTo: 0 }],
  };
  const invalid = {
    profile: [
      { name: '', enc: alice.encryptionPublicKey },
      { name: '   ', enc: alice.encryptionPublicKey },
      { name: 'x'.repeat(LIMITS.nameLength + 1), enc: alice.encryptionPublicKey },
      { name: 'A', enc: 'short' },
      { name: 'A', bio: 'x'.repeat(LIMITS.bioLength + 1), enc: alice.encryptionPublicKey },
      { name: 'A', enc: alice.encryptionPublicKey, avatar: 'x' },
    ],
    post: [
      { text: ' \n ' },
      { text: 'x'.repeat(LIMITS.postLength + 1) },
      { text: 5 },
      {},
      { reply: { parent: ref, root: ref } }, // a reply still needs text or images
      { quote: ref }, // a quote with nothing of its own is a rewisp
      { text: 'x', reply: { parent: ref } },
      { text: 'x', reply: { parent: ref, root: ref, extra: 1 } },
      { text: 'x', reply: { parent: ref, root: msgId } },
      { text: 'x', reply: ref },
      { text: 'x', quote: { id: msgId } },
      { text: 'x', quote: { id: msgId, author: bob.id, extra: 1 } },
      { text: 'x', quote: { id: msgId.slice(1), author: bob.id } },
      { text: 'x', quote: msgId },
    ],
    follow: [{ target: 'bob', following: true }, { target: bob.id, following: 'yes' }],
    like: [{ target: bob.id.slice(1), value: true }, { target: msgId }],
    rewisp: [
      { target: msgId, value: true }, // a bare message id resolves to nothing
      { target: ref },
      { target: ref, value: 'yes' },
      { target: { id: msgId, author: 'bob' }, value: true },
      { target: ref, value: true, extra: 1 },
    ],
    block: [
      { target: ref, value: true }, // a block is about a log, so not a ref
      { target: bob.id },
      { target: bob.id, value: 'yes' },
      { target: 'bob', value: true },
      { target: bob.id, value: true, extra: 1 },
    ],
    dm: [
      { ...box, to: bob.id },
      { ...box, keys: [] },
      { ...box, keys: Array(9).fill(box.keys[0]) },
      { ...box, keys: [{ ...box.keys[0], to: bob.id }] },
      { ...box, iv: 'short' },
      { ...box, ct: 'x'.repeat(LIMITS.sealedCiphertextLength + 1) },
    ],
    chat: [
      { k: [entry()] }, // no payload
      { c: frame.c }, // no key entries
      { ...frame, extra: 1 },
      { k: [], c: frame.c },
      { k: entries(LIMITS.chatKeys + 1), c: frame.c },
      { k: [entry('A'), entry('A')], c: frame.c }, // two entries, one tag
      { k: [{ ...entry(), t: 'A'.repeat(10) }], c: frame.c },
      { k: [{ ...entry(), h: 'H'.repeat(71) }], c: frame.c },
      { k: [{ ...entry(), h: 'H'.repeat(116) }], c: frame.c },
      { k: [{ ...entry(), w: 'W'.repeat(63) }], c: frame.c },
      { k: [{ t: entry().t, h: entry().h }], c: frame.c },
      { k: [{ ...entry(), extra: 1 }], c: frame.c },
      { k: entry(), c: frame.c },
      { k: [entry()], c: 'C'.repeat(21) },
      { k: [entry()], c: 'C'.repeat(LIMITS.sealedCiphertextLength + 1) },
      { k: [entry()], c: 'not base64url!' },
    ],
    prekeys: [
      { ...prekeys, extra: 1 },
      { ik: prekeys.ik, spk: prekeys.spk, exp: 1 }, // no signature
      { ...prekeys, spk: undefined },
      { ...prekeys, ik: 'short' },
      { ...prekeys, spk: prekeys.ik }, // a prekey that is the long-term key
      { ...prekeys, spkSig: prekeys.spkSig.slice(1) },
      { ...prekeys, exp: 0 },
      { ...prekeys, exp: -1 },
      { ...prekeys, exp: 1.5 },
      { ...prekeys, exp: '1' },
    ],
    device: [
      { ...link, proof: undefined },
      { ...link, upTo: 3 },
      { ...link, active: 'yes' },
      { ...link, key: 'short' },
      { ...link, name: ' ' },
      { ...link, name: 'x'.repeat(LIMITS.nameLength + 1) },
      { ...link, extra: 1 },
      { ...unlink, upTo: undefined },
      { ...unlink, upTo: -1 },
      { ...unlink, upTo: 1.5 },
      { ...unlink, proof },
    ],
  };
  assert.deepEqual(Object.keys(valid).sort(), [...MESSAGE_TYPES].sort());
  for (const type of MESSAGE_TYPES) {
    for (const body of valid[type]) assert.equal(isValidBody(type, body), true, `${type} valid: ${JSON.stringify(body).slice(0, 60)}`);
    for (const body of invalid[type]) assert.equal(isValidBody(type, body), false, `${type} invalid: ${JSON.stringify(body).slice(0, 60)}`);
  }
});

test('a dm message round-trips through create and verify', async () => {
  const box = await seal([bob.encryptionPublicKey, alice.encryptionPublicKey], utf8('hi bob'));
  const { id, msg } = await createMessage(alice, null, 'dm', box);
  assert.deepEqual(await verifyMessage(JSON.parse(JSON.stringify(msg))), { ok: true, id });
});

test('a device message links a key only with that key\'s proof for this log', async () => {
  const carol = await createIdentity();
  const link = async (body) => (await createMessage(alice, null, 'device', body)).msg;
  const proof = await signDeviceClaim(bob.signingKey, alice.id);
  assert.equal((await verifyMessage(await link({ key: bob.id, name: 'Phone', active: true, proof }))).ok, true);

  // Bob agreed to be Carol's device, not Alice's; and Carol can't vouch for Bob.
  const forCarol = await signDeviceClaim(bob.signingKey, carol.id);
  assert.equal((await verifyMessage(await link({ key: bob.id, name: 'Phone', active: true, proof: forCarol }))).reason, 'bad device proof');
  const byCarol = await signDeviceClaim(carol.signingKey, alice.id);
  assert.equal((await verifyMessage(await link({ key: bob.id, name: 'Phone', active: true, proof: byCarol }))).reason, 'bad device proof');

  // Removing a device needs no proof; a log can't list itself.
  assert.equal((await verifyMessage(await link({ key: bob.id, name: 'Phone', active: false, upTo: 0 }))).ok, true);
  const self = await link({ key: alice.id, name: 'Me', active: false, upTo: 0 });
  assert.equal((await verifyMessage(self)).ok, false);
});

test('a prekeys message carries its own device\'s signature over the bundle', async () => {
  const bundle = { ik: bob.encryptionPublicKey, spk: alice.encryptionPublicKey, exp: Date.now() + 30 * 86_400_000 };
  const publish = async (body) => (await createMessage(alice, null, 'prekeys', body)).msg;

  const signed = await publish({ ...bundle, spkSig: await signPrekeyClaim(alice.signingKey, bundle) });
  assert.deepEqual(await verifyMessage(JSON.parse(JSON.stringify(signed))), { ok: true, id: await messageId(signed) });

  // Signed by another key, or over another bundle: the log is still Alice's,
  // so a bundle quoted out of it would verify against the wrong device.
  const byBob = await publish({ ...bundle, spkSig: await signPrekeyClaim(bob.signingKey, bundle) });
  assert.equal((await verifyMessage(byBob)).reason, 'bad prekey signature');
  const forOther = await signPrekeyClaim(alice.signingKey, { ...bundle, exp: bundle.exp + 1 });
  assert.equal((await verifyMessage(await publish({ ...bundle, spkSig: forOther }))).reason, 'bad prekey signature');

  // What is signed, byte for byte: a bundle in a contact code has to produce
  // the same bytes outside the log as inside it.
  assert.equal(
    fromUtf8(prekeyClaim(bundle)),
    `{"exp":${bundle.exp},"ik":"${bundle.ik}","spk":"${bundle.spk}","t":"wisp/prekey"}`,
  );
});

// ------------------------------------------------------- video (DESIGN.md §4.5)
//
// Release 1 of two: `video` is accepted, stored, replicated and shown long
// before the composer can write one, because §4's validation is exact and a
// field an old client rejects turns every later message of that log into a
// permanent silent gap. Which makes this test the one that matters most: the
// field set it pins down cannot be revised without another two-release cycle.

test('a post can carry one video, with text, alt or sensitive alongside it', () => {
  assert.ok(isValidBody('post', { video: video() }));
  assert.ok(isValidBody('post', { text: 'look', video: video() }));
  assert.ok(isValidBody('post', { video: video({ alt: 'A cat jumping off a table' }) }));
  assert.ok(isValidBody('post', { video: video(), sensitive: true }));
  assert.ok(isValidBody('post', { video: video({ type: 'video/webm' }) }));
  // A reply or a quote can be a video, like any other post with something of its own.
  const ref = { id: H('i'), author: bob.id };
  assert.ok(isValidBody('post', { video: video(), reply: { parent: ref, root: ref } }));
  assert.ok(isValidBody('post', { video: video(), quote: ref }));
  // The bounds themselves are valid at their edge.
  assert.ok(isValidBody('post', { video: video({ ms: LIMITS.videoMs, total: LIMITS.videoBytes, bytes: LIMITS.manifestBytes }) }));
  assert.ok(isValidBody('post', { video: video({ ms: 1, total: 1, bytes: 1 }) }));
  assert.ok(isValidBody('post', { video: video({ width: LIMITS.imageSide, height: LIMITS.imageSide }) }));
  assert.ok(isValidBody('post', { video: video({ thumb: 'T'.repeat(16) }) }));
  assert.ok(isValidBody('post', { video: video({ thumb: 'T'.repeat(LIMITS.thumbLength), alt: 'x'.repeat(LIMITS.altLength) }) }));
});

test('video bodies: every bound is checked', () => {
  const cases = {
    // The whole field set is required: nothing here is optional but `alt`.
    ...Object.fromEntries(
      Object.keys(video()).map((key) => [`missing ${key}`, { video: Object.fromEntries(Object.entries(video()).filter(([k]) => k !== key)) }]),
    ),
    'unknown field': { video: video({ codecs: 'avc1.4d401f' }) }, // the manifest's business, not the post's
    'video not an object': { video: H('m') },
    'two videos': { video: [video(), video()] },
    // One video or some images, never both (§4.5).
    'with images': { video: video(), images: [image()] },
    'bad manifest hash': { video: video({ hash: 'short' }) },
    'manifest over the blob ceiling': { video: video({ bytes: LIMITS.manifestBytes + 1 }) },
    'empty manifest': { video: video({ bytes: 0 }) },
    'fractional manifest size': { video: video({ bytes: 4000.5 }) },
    'mov type': { video: video({ type: 'video/quicktime' }) },
    'image type': { video: video({ type: 'image/webp' }) },
    'zero width': { video: video({ width: 0 }) },
    'too wide': { video: video({ width: LIMITS.imageSide + 1 }) },
    'fractional height': { video: video({ height: 720.5 }) },
    'over the duration cap': { video: video({ ms: LIMITS.videoMs + 1 }) },
    'zero duration': { video: video({ ms: 0 }) },
    'string duration': { video: video({ ms: '47000' }) },
    'over the byte cap': { video: video({ total: LIMITS.videoBytes + 1 }) },
    'zero total': { video: video({ total: 0 }) },
    'negative total': { video: video({ total: -1 }) },
    'poster over the display budget': { video: video({ poster: poster({ bytes: LIMITS.imageBytes + 1 }) }) },
    'poster with a thumb of its own': { video: video({ poster: poster({ thumb: 'T'.repeat(40) }) }) },
    'poster without bytes': { video: video({ poster: (({ bytes, ...rest }) => rest)(poster()) }) },
    'poster of a video type': { video: video({ poster: poster({ type: 'video/mp4' }) }) },
    'poster is the manifest': { video: video({ poster: poster({ hash: H('m') }) }) },
    'poster is a bare hash': { video: video({ poster: H('p') }) },
    'thumb too long': { video: video({ thumb: 'T'.repeat(LIMITS.thumbLength + 1) }) },
    'thumb too short': { video: video({ thumb: 'T'.repeat(15) }) },
    'thumb not base64url': { video: video({ thumb: 'T'.repeat(30) + '+' }) },
    'empty alt': { video: video({ alt: ' ' }) },
    'alt too long': { video: video({ alt: 'x'.repeat(LIMITS.altLength + 1) }) },
    // `sensitive` still needs something to cover.
    'sensitive with neither': { text: 'x', sensitive: true },
  };
  for (const [name, body] of Object.entries(cases)) {
    assert.equal(isValidBody('post', body), false, name);
  }
});

test('a signed post with a video, the longest alt and the longest thumb fits in one message', async () => {
  const body = {
    text: 'y'.repeat(LIMITS.postLength),
    video: video({ thumb: 'T'.repeat(LIMITS.thumbLength), alt: 'x'.repeat(LIMITS.altLength) }),
    sensitive: true,
  };
  const { msg } = await createMessage(alice, null, 'post', body);
  assert.equal((await verifyMessage(JSON.parse(JSON.stringify(msg)))).ok, true);
});

test('a chat message round-trips through create and verify', async () => {
  const body = { k: [{ t: 'A'.repeat(11), h: 'H'.repeat(72), w: 'W'.repeat(64) }], c: 'C'.repeat(256) };
  const { id, msg } = await createMessage(alice, null, 'chat', body);
  assert.deepEqual(await verifyMessage(JSON.parse(JSON.stringify(msg))), { ok: true, id });
});
