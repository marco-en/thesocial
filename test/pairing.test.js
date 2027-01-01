import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Emitter } from '../src/core/emitter.js';
import { Store } from '../src/core/store.js';
import { MemoryBackend } from '../src/core/memory-backend.js';
import { loadOrCreateIdentity } from '../src/core/identity.js';
import { linkDevices } from '../src/core/devices.js';
import { buildViews } from '../src/core/views.js';
import { Swarm } from '../src/net/swarm.js';
import {
  CODE_LENGTH,
  PairingError,
  createDeviceService,
  decodeLinkCode,
  decodeLinkReply,
  encodeLinkCode,
  encodeLinkReply,
  formatPairingCode,
  isLinkCode,
  isLinkReply,
  newPairingCode,
  normalizePairingCode,
  pairingSecrets,
} from '../src/net/pairing.js';
import { encodeSignal } from '../src/net/manual-signaling.js';
import { connPair, link, sameClock, until } from './helpers.js';

/** Stands in for the trackers: networks that join the same pairing topic get connected. */
class Hub {
  rooms = new Map(); // topic -> Set(FakeNetwork)

  join(network, topic) {
    let room = this.rooms.get(topic);
    if (!room) this.rooms.set(topic, (room = new Set()));
    for (const other of room) {
      const [a, b] = connPair();
      setTimeout(() => {
        network.emit('pairing', a, topic);
        other.emit('pairing', b, topic);
      }, 0);
    }
    room.add(network);
  }

  leave(network, topic) {
    this.rooms.get(topic)?.delete(network);
  }
}

/**
 * Connections the person carries the signaling for. The offer is a token the
 * other side looks the waiting connection up by, which is all a real SDP does
 * here — `v=0` because isSessionDescription insists on a plausible one.
 */
const carried = new Map();
let carriedNext = 0;

class FakeNetwork extends Emitter {
  constructor(hub, { online = true, canLink = true } = {}) {
    super();
    this.hub = hub;
    this.online = online;
    this.canLink = canLink;
  }
  joinPairing(topic) {
    if (this.online) this.hub.join(this, topic);
    return this.online;
  }
  leavePairing(topic) {
    this.hub.leave(this, topic);
  }
  async createLinkConnection() {
    if (!this.canLink) throw new Error('no peer connections here');
    const sdp = `v=0\r\nlink ${carriedNext++}`;
    const [mine, theirs] = connPair();
    // Only the initiator is handed an answer, so only it needs to take one.
    mine.acceptAnswer = async () => (mine.answered ? false : (mine.answered = true));
    carried.set(sdp, theirs);
    return { peer: mine, description: { type: 'offer', sdp } };
  }
  async acceptLinkConnection(offer) {
    const peer = carried.get(offer.sdp);
    if (!peer) throw new Error('no such offer');
    carried.delete(offer.sdp);
    return { peer, description: { type: 'answer', sdp: offer.sdp } };
  }
}

/** A browser profile: backend, store, the identity it loads, a network and the device service. */
async function browser(hub, options) {
  const backend = new MemoryBackend();
  const identity = await loadOrCreateIdentity(backend);
  const store = new Store(backend);
  await store.open();
  const network = new FakeNetwork(hub, options);
  const devices = createDeviceService({ backend, store, identity, network });
  return { backend, identity, store, network, devices };
}

/** The same profile after a reload: what it stored, loaded again. */
async function reload(profile, hub) {
  const identity = await loadOrCreateIdentity(profile.backend);
  const store = new Store(profile.backend);
  await store.open();
  const network = new FakeNetwork(hub);
  return { ...profile, identity, store, network, devices: createDeviceService({ backend: profile.backend, store, identity, network }), swarm: new Swarm(store, identity) };
}

async function alice(hub) {
  const main = await browser(hub);
  await main.store.publish(main.identity, 'profile', { name: 'Alice', enc: main.identity.encryptionPublicKey });
  await main.store.publish(main.identity, 'post', { text: 'from the laptop' });
  return main;
}

test('pairing codes: random, typed loosely, shown in groups', () => {
  const code = newPairingCode();
  assert.equal(code.length, CODE_LENGTH);
  assert.notEqual(newPairingCode(), code);
  assert.equal(normalizePairingCode(formatPairingCode(code).toLowerCase()), code);
  assert.equal(normalizePairingCode(' 0oO1iL ' + code.slice(6)), '000111' + code.slice(6));
  assert.equal(normalizePairingCode(code.slice(1)), null);
  assert.equal(normalizePairingCode(code.slice(1) + 'U'), null);
  assert.match(formatPairingCode(code), /^\w{5}-\w{5}-\w{5}-\w{5}$/);
});

test('a new device links to the main device and continues as the same person', async () => {
  const hub = new Hub();
  const laptop = await alice(hub);
  const phone = await browser(hub);
  const throwaway = phone.identity.id;

  const linking = phone.devices.link('Phone');
  const [added, joined] = await Promise.all([laptop.devices.add(formatPairingCode(linking.code).toLowerCase()), linking.done]);
  assert.equal(added.name, 'Phone');
  assert.deepEqual(joined, { root: laptop.identity.id, name: 'Alice' });
  assert.equal(hub.rooms.values().next().value.size, 0, 'both left the pairing room');

  // The laptop's log now lists the phone; the phone holds the whole log.
  const links = linkDevices(laptop.store);
  assert.equal(links.device(added.key).root, laptop.identity.id);
  assert.ok(sameClock(laptop, phone));

  // After its reload the phone is Alice, writing its own log.
  const phone2 = await reload(phone, hub);
  assert.equal(phone2.identity.id, laptop.identity.id);
  assert.notEqual(phone2.identity.id, throwaway);
  assert.equal(phone2.identity.author, added.key);
  assert.equal(phone2.identity.isRoot, false);
  assert.equal(phone2.identity.encryptionPublicKey, laptop.identity.encryptionPublicKey);
  const post = await phone2.store.publish(phone2.identity, 'post', { text: 'from the phone' });

  // Replicated to a third peer, the phone's post is Alice's.
  const bob = { store: new Store(new MemoryBackend()), identity: await loadOrCreateIdentity(new MemoryBackend()) };
  await bob.store.open();
  bob.swarm = new Swarm(bob.store, bob.identity);
  const laptopSwarm = new Swarm(laptop.store, laptop.identity);
  link(phone2, { swarm: laptopSwarm });
  link({ swarm: laptopSwarm }, bob);
  await until(() => bob.store.get(post.id), { message: "the phone's post at bob" });
  const v = buildViews(bob.store, bob.identity.id);
  assert.equal(v.authorOf(bob.store.get(post.id)), laptop.identity.id);
  assert.deepEqual(v.postsBy(laptop.identity.id).map((e) => e.msg.body.text).sort(), ['from the laptop', 'from the phone']);
  laptopSwarm.close();
  phone2.swarm.close();
  bob.swarm.close();
});

test('someone in the pairing room without the code gets nowhere', async () => {
  const hub = new Hub();
  const laptop = await alice(hub);
  const phone = await browser(hub);
  const linking = phone.devices.link('Phone');
  const { topic } = await pairingSecrets(linking.code);

  // An intruder sits in the room first (it saw the room on a tracker, not the code).
  // It listens before it speaks, which is the only way round a race of its own
  // making: a device hangs up on the first frame it cannot decrypt, so an intruder
  // that sends junk the moment it connects can silence the offer before it is sent
  // and end up reading nothing — which would leave the check below with nothing to
  // check. Answering the offer with junk tests the same rejection either way.
  const intruder = new FakeNetwork(hub);
  const seen = [];
  intruder.on('pairing', (conn) => {
    conn.on('message', (data) => {
      seen.push(data);
      conn.send(JSON.stringify({ t: 'pair', iv: 'A'.repeat(16), ct: 'B'.repeat(40) }));
    });
  });
  intruder.joinPairing(topic);

  // Wait for the offer to reach the intruder while the pairing is still running,
  // rather than sampling `seen` after it is over, by when both devices have left
  // the room.
  const adding = laptop.devices.add(linking.code);
  adding.catch(() => {}); // the await below reports a failure; this only keeps the wait from tripping an unhandled rejection
  await until(() => seen.length > 0, { timeout: 10_000, message: 'the offer reaching the intruder' });

  const added = await adding;
  await linking.done;
  assert.equal(linkDevices(laptop.store).device(added.key).root, laptop.identity.id);
  assert.ok(seen.every((data) => !data.includes(laptop.identity.id) && !data.includes('Alice')), 'the intruder could read none of them');
});

test('the main device can stop waiting; offline, it says how to fix it', async () => {
  const hub = new Hub();
  const laptop = await alice(hub);
  const controller = new AbortController();
  const waiting = laptop.devices.add(newPairingCode(), { signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, (err) => err instanceof PairingError && err.message === 'Cancelled.');
  await assert.rejects(laptop.devices.add('too short'), PairingError);

  const offline = await browser(hub, { online: false });
  await assert.rejects(offline.devices.link('Phone').done, /Turn on Internet/);
});

test('only the main device adds devices', async () => {
  const hub = new Hub();
  const laptop = await alice(hub);
  const phone = await browser(hub);
  const linking = phone.devices.link('Phone');
  await Promise.all([laptop.devices.add(linking.code), linking.done]);
  const phone2 = await reload(phone, hub);

  const tablet = await browser(hub);
  const second = tablet.devices.link('Tablet');
  await assert.rejects(phone2.devices.add(second.code), /main device/);
  second.cancel();
  await assert.rejects(second.done, PairingError);
  assert.equal(linkDevices(laptop.store).devicesOf(laptop.identity.id).length, 1);
});

test('a removed device stops counting after its last message the main device held', async () => {
  const hub = new Hub();
  const laptop = await alice(hub);
  const phone = await browser(hub);
  const linking = phone.devices.link('Phone');
  const [added] = await Promise.all([laptop.devices.add(linking.code), linking.done]);
  const phone2 = await reload(phone, hub);
  const laptopSwarm = new Swarm(laptop.store, laptop.identity);
  link(phone2, { swarm: laptopSwarm });
  const kept = await phone2.store.publish(phone2.identity, 'post', { text: 'before removal' });
  await until(() => laptop.store.get(kept.id), { message: 'the post at the laptop' });

  await laptop.devices.remove(added.key);
  assert.equal(linkDevices(laptop.store).device(added.key).upTo, 1);
  const late = await phone2.store.publish(phone2.identity, 'post', { text: 'after removal' });
  await until(() => laptop.store.get(late.id), { message: 'the late post at the laptop' });
  const v = buildViews(laptop.store, laptop.identity.id);
  assert.deepEqual(v.postsBy(laptop.identity.id).map((e) => e.msg.body.text).sort(), ['before removal', 'from the laptop']);
  laptopSwarm.close();
  phone2.swarm.close();
});

// ------------------------------------------- linking with no room in common
//
// The reported bug, as a test: a copy inside a Freenet container and a copy on
// the public site share no pairing room and never can (docs/FREENET.md §12.5).
// Separate hubs are exactly that — each joins a room, each is alone in it — so
// the only thing that crosses is what the person carries.

test('a link code and a reply code are a round trip, and nothing else is', async () => {
  const code = newPairingCode();
  const offer = { type: 'offer', sdp: 'v=0\r\nan offer' };
  const text = await encodeLinkCode(code, offer);
  assert.ok(isLinkCode(text) && !isLinkReply(text));
  assert.deepEqual(await decodeLinkCode(text), { code, description: offer });
  // Pasted out of a chat window, with whatever whitespace came with it.
  assert.deepEqual(await decodeLinkCode(`  ${text.slice(0, 10)}\n${text.slice(10)} `), { code, description: offer });

  const answer = { type: 'answer', sdp: 'v=0\r\nan answer' };
  const reply = await encodeLinkReply(answer);
  assert.ok(isLinkReply(reply) && !isLinkCode(reply));
  assert.deepEqual(await decodeLinkReply(reply), answer);

  // Each code is refused in the other's place, and a damaged one says so
  // rather than failing somewhere later as an invalid description.
  await assert.rejects(decodeLinkCode(reply), (err) => err.code === 'pairing.notALinkCode');
  await assert.rejects(decodeLinkReply(text), (err) => err.code === 'pairing.notALinkCode');
  await assert.rejects(decodeLinkCode('p2pl1.not-even-base64url!!'), (err) => err.code === 'pairing.damagedLinkCode');
  await assert.rejects(decodeLinkCode(text.slice(0, -4)), (err) => err.code === 'pairing.damagedLinkCode');
  await assert.rejects(decodeLinkCode(''), (err) => err.code === 'pairing.notALinkCode');
  // An invite code is a different format and is not mistaken for one.
  await assert.rejects(decodeLinkCode(await encodeSignal(offer)), (err) => err.code === 'pairing.notALinkCode');
});

test('a device links across networks that share no room, by codes carried by hand', async () => {
  const freenet = new Hub(); // the container's world
  const web = new Hub(); // the public site's world
  const laptop = await alice(web);
  const phone = await browser(freenet);
  const throwaway = phone.identity.id;

  const linking = phone.devices.link('Phone');
  const text = await linking.linkCode;
  assert.ok(isLinkCode(text));

  // What the person carries to the main device, and what they carry back.
  const answer = await laptop.devices.addByLinkCode(`\n ${text} \n`);
  assert.ok(isLinkReply(answer.code));
  await linking.reply(answer.code);

  const [added, joined] = await Promise.all([answer.done, linking.done]);
  assert.equal(added.name, 'Phone');
  assert.deepEqual(joined, { root: laptop.identity.id, name: 'Alice' });
  assert.equal(linkDevices(laptop.store).device(added.key).root, laptop.identity.id);
  assert.ok(sameClock(laptop, phone));

  // And it is a device of that identity after the reload, exactly as a device
  // linked in a room is: the introduction differed, the linking did not.
  const phone2 = await reload(phone, freenet);
  assert.equal(phone2.identity.id, laptop.identity.id);
  assert.notEqual(phone2.identity.id, throwaway);
  assert.equal(phone2.identity.author, added.key);
  assert.equal(phone2.identity.isRoot, false);
  assert.equal(phone2.identity.encryptionPublicKey, laptop.identity.encryptionPublicKey);
});

test('the other direction: the main device is the one on Freenet', async () => {
  const freenet = new Hub();
  const web = new Hub();
  const laptop = await alice(freenet); // the identity lives inside the container
  const phone = await browser(web); // the new device is an ordinary page

  const linking = phone.devices.link('Laptop browser');
  const answer = await laptop.devices.addByLinkCode(await linking.linkCode);
  await linking.reply(answer.code);
  const [added, joined] = await Promise.all([answer.done, linking.done]);

  assert.equal(added.name, 'Laptop browser');
  assert.equal(joined.root, laptop.identity.id);
  assert.equal(linkDevices(laptop.store).devicesOf(laptop.identity.id).length, 1);
});

test('the codes are refused when they are not this pairing’s', async () => {
  const laptop = await alice(new Hub());
  const phone = await browser(new Hub());

  await assert.rejects(laptop.devices.addByLinkCode('p2pl1.junk'), (err) => err.code === 'pairing.damagedLinkCode');

  // A reply code belonging to nothing: the new device has an offer out, and
  // what comes back has to be an answer to *it*.
  const linking = phone.devices.link('Phone');
  await linking.linkCode;
  await assert.rejects(linking.reply('p2pl1a.junk'), (err) => err.code === 'pairing.damagedLinkCode');
  await assert.rejects(linking.reply(await encodeLinkCode(newPairingCode(), { type: 'offer', sdp: 'v=0\r\no' })), (err) => err.code === 'pairing.notALinkCode');

  // Answered once, it cannot be answered again.
  const answer = await laptop.devices.addByLinkCode(await linking.linkCode);
  // Taken now, because the hang-up below is what settles it.
  const atTheMainDevice = answer.done.catch((err) => err);
  await linking.reply(answer.code);
  await assert.rejects(linking.reply(answer.code), (err) => err.code === 'pairing.replyUsed');

  // Cancelled at the new device, the main device hears the connection go.
  linking.cancel();
  await assert.rejects(linking.done, PairingError);
  assert.equal((await atTheMainDevice)?.code, 'pairing.closed');
});

test('a device that cannot make a connection still links in a room', async () => {
  // No RTCPeerConnection to be had (an old browser, a blocked API): the long
  // code is unavailable and says so, and the short code is unaffected.
  const hub = new Hub();
  const laptop = await alice(hub);
  const phone = await browser(hub, { canLink: false });

  const linking = phone.devices.link('Phone');
  await assert.rejects(linking.linkCode, /no peer connections here/);
  const [added] = await Promise.all([laptop.devices.add(linking.code), linking.done]);
  assert.equal(added.name, 'Phone');
});

test('a realistic offer makes a code a person can actually paste', async () => {
  // Shaped like a real offer, with the candidates a browser puts in one.
  const sdp = [
    'v=0',
    'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    'a=candidate:1 1 udp 2122260223 192.168.1.20 54321 typ host',
    'a=candidate:2 1 udp 1686052607 203.0.113.9 54321 typ srflx raddr 192.168.1.20 rport 54321',
    'a=ice-ufrag:abcd',
    'a=ice-pwd:0123456789abcdef01234567',
    'a=fingerprint:sha-256 ' + Array(32).fill('AB').join(':'),
    'a=setup:actpass',
    'a=mid:0',
    'a=sctp-port:5000',
    '',
  ].join('\r\n');

  const code = newPairingCode();
  const text = await encodeLinkCode(code, { type: 'offer', sdp });
  assert.deepEqual(await decodeLinkCode(text), { code, description: { type: 'offer', sdp } });
  assert.ok(text.length < sdp.length, `a link code (${text.length}) is shorter than the SDP (${sdp.length})`);
  assert.ok(text.length < 1_000, `a link code is a paste, not a file (${text.length} characters)`);
});
