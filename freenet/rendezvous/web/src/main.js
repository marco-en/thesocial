// The proof: two browsers meet in a Freenet contract and end up talking
// directly over WebRTC, with no tracker and no server of ours anywhere.
//
// Both pages run this same code. Neither is told which part to play: they
// publish a hello into the room, and whichever public key sorts lower makes the
// offer. That is deliberate — a rendezvous that needs someone to be designated
// the offerer needs a coordinator, which is the thing being removed.

import { Rendezvous, roomId } from './rendezvous.js';

// Every WebSocket this page asks for, recorded before anything can open one.
// The proof's claim is not only that the contract works but that nothing else
// was contacted, and this is the page's own evidence for it.
const sockets = [];
const RealWebSocket = window.WebSocket;
window.WebSocket = function (url, protocols) {
  sockets.push(String(url));
  return new RealWebSocket(url, protocols);
};
window.WebSocket.prototype = RealWebSocket.prototype;

const report = {
  ok: false,
  stage: 'starting',
  role: null,
  sockets,
  iceCandidateTypes: [],
  log: [],
};
window.__proof = report;

// The app runs in the shell's sandboxed iframe, and a driver attached to the
// tab evaluates in the top document, so the report has to be handed upwards.
setInterval(() => {
  try {
    parent.postMessage({ __proofReport: JSON.parse(JSON.stringify(report)) }, '*');
  } catch {}
}, 250);

const say = (msg) => {
  report.log.push(msg);
  const el = document.getElementById('log');
  if (el) el.textContent = report.log.join('\n');
};

const enc = new TextEncoder();
const dec = new TextDecoder();
const hex = (b) => Array.from(b.slice(0, 6)).map((x) => x.toString(16).padStart(2, '0')).join('');

/** Non-trickle ICE: one complete description, as src/net/peer.js does it. */
function gathered(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (pc.iceGatheringState === 'complete') {
        pc.removeEventListener('icegatheringstatechange', done);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', done);
    // Gathering can stall behind an unreachable STUN server; a description
    // with host candidates only still connects two peers on one machine.
    setTimeout(resolve, 6000);
  });
}

async function main() {
  const params = new URLSearchParams(location.search);
  const topic = params.get('topic') ?? 'proof';
  const stun = params.get('stun');

  report.stage = 'loading contract';
  const wasm = new Uint8Array(await (await fetch('rendezvous.wasm')).arrayBuffer());
  say(`contract wasm: ${wasm.length} bytes`);

  report.stage = 'identity';
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const identity = {
    privateKey: pair.privateKey,
    publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
  };
  report.me = hex(identity.publicKey);
  say(`me: ${report.me}`);

  const rv = new Rendezvous({ wasm, topic, identity, log: say });
  report.room = hex(roomId(`the-social/rendezvous/v1/${topic}`).slice(0, 6));
  report.contractKey = rv.contractKey;
  say(`room contract: ${rv.contractKey}`);

  // --- the WebRTC side, built before the first envelope arrives -----------
  const pc = new RTCPeerConnection(stun ? { iceServers: [{ urls: stun }] } : {});
  pc.addEventListener('icecandidate', (e) => {
    if (e.candidate) {
      const type = e.candidate.candidate.split(' ')[7];
      if (type && !report.iceCandidateTypes.includes(type)) report.iceCandidateTypes.push(type);
    }
  });
  pc.addEventListener('connectionstatechange', () => say(`rtc: ${pc.connectionState}`));

  // A negotiated channel on a fixed id: both sides create it, so neither has
  // to wait for the other's `datachannel` event.
  const channel = pc.createDataChannel('rendezvous-proof', { negotiated: true, id: 0 });
  const heard = new Promise((resolve) => {
    channel.addEventListener('message', (e) => resolve(e.data));
  });
  channel.addEventListener('open', () => {
    say('data channel open');
    channel.send(`hello from ${report.me}`);
  });

  let peer = null;
  let answered = false;

  rv.onEnvelope(async (envelope) => {
    const body = JSON.parse(dec.decode(envelope.payload));
    const from = hex(envelope.from);

    if (body.t === 'hello') {
      if (peer) return;
      peer = envelope.from;
      report.peer = from;
      say(`hello from ${from}`);
      // Lower key offers. Comparing the raw keys needs no agreement beyond
      // the comparison itself.
      const mine = report.me;
      const offerer = mine < from;
      report.role = offerer ? 'offerer' : 'answerer';
      say(`role: ${report.role}`);
      if (offerer) {
        report.stage = 'offering';
        await pc.setLocalDescription(await pc.createOffer());
        await gathered(pc);
        await rv.send({ to: peer, seq: 1, payload: enc.encode(JSON.stringify({ t: 'offer', sdp: pc.localDescription.sdp })) });
        say('offer published to the contract');
      }
      return;
    }

    if (body.t === 'offer' && report.role === 'answerer' && !answered) {
      answered = true;
      report.stage = 'answering';
      say('offer received from the contract');
      await pc.setRemoteDescription({ type: 'offer', sdp: body.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      await rv.send({ to: envelope.from, seq: 1, payload: enc.encode(JSON.stringify({ t: 'answer', sdp: pc.localDescription.sdp })) });
      say('answer published to the contract');
      return;
    }

    if (body.t === 'answer' && report.role === 'offerer' && !pc.currentRemoteDescription) {
      report.stage = 'connecting';
      say('answer received from the contract');
      await pc.setRemoteDescription({ type: 'answer', sdp: body.sdp });
    }
  });

  report.stage = 'opening room';
  await rv.open();
  say('room open, subscribed');

  // Announce ourselves. Whoever is already in the room hears it; whoever
  // arrives later reads it out of the state on their first get.
  report.stage = 'saying hello';
  await rv.send({ to: null, seq: 1, payload: enc.encode(JSON.stringify({ t: 'hello' })) });
  say('hello published');

  report.stage = 'waiting for the data channel';
  const message = await Promise.race([
    heard,
    new Promise((_, rej) => setTimeout(() => rej(new Error('no data-channel message within 60s')), 60_000)),
  ]);

  report.received = String(message);
  report.stage = 'done';
  report.ok = report.received.startsWith('hello from ') && !report.received.includes(report.me);
  say(`received over WebRTC: ${report.received}`);
  say(report.ok ? 'PROOF OK' : 'PROOF FAILED');
}

main().catch((err) => {
  report.error = String(err?.stack ?? err);
  report.ok = false;
  say(`FAILED at "${report.stage}": ${err}`);
});
