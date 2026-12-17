// A local stand-in for a WebTorrent tracker, implementing the part of the
// protocol The Social uses: announce with offers, forwarding offers to random
// peers in the swarm, relaying answers, and 'stopped'.
//
//   node scripts/lib/mock-tracker.js [port]     run standalone (default 8000)

import { fileURLToPath } from 'node:url';
import { startWebSocketServer } from './websocket-server.js';

const isTrackerId = (v) => typeof v === 'string' && v.length === 20;

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export async function startMockTracker({ port = 0, interval = 120 } = {}) {
  const swarms = new Map(); // info_hash -> Map(peer_id -> conn)
  const stats = { announces: 0, offersForwarded: 0, answersForwarded: 0 };

  const server = await startWebSocketServer({
    port,
    onConnection(conn) {
      const memberships = new Set(); // `${info_hash}:${peer_id}`
      const reply = (msg) => conn.send(JSON.stringify(msg));

      conn.on('message', (text) => {
        let msg;
        try {
          msg = JSON.parse(text);
        } catch {
          return reply({ 'failure reason': 'invalid JSON' });
        }
        if (msg?.action !== 'announce' || !isTrackerId(msg.info_hash) || !isTrackerId(msg.peer_id)) {
          return reply({ 'failure reason': 'invalid announce' });
        }
        stats.announces++;
        const { info_hash: infoHash, peer_id: peerId } = msg;
        let swarm = swarms.get(infoHash);
        if (!swarm) swarms.set(infoHash, (swarm = new Map()));

        if (msg.event === 'stopped') {
          if (swarm.get(peerId) === conn) swarm.delete(peerId);
          return;
        }
        swarm.set(peerId, conn);
        memberships.add(`${infoHash}:${peerId}`);

        if (msg.answer) {
          const target = swarm.get(msg.to_peer_id);
          if (target) {
            target.send(JSON.stringify({ action: 'announce', info_hash: infoHash, peer_id: peerId, offer_id: msg.offer_id, answer: msg.answer }));
            stats.answersForwarded++;
          }
          return;
        }
        if (Array.isArray(msg.offers)) {
          const others = shuffle([...swarm.keys()].filter((id) => id !== peerId)).slice(0, msg.offers.length);
          others.forEach((id, i) => {
            const { offer, offer_id: offerId } = msg.offers[i];
            swarm.get(id).send(JSON.stringify({ action: 'announce', info_hash: infoHash, peer_id: peerId, offer_id: offerId, offer }));
            stats.offersForwarded++;
          });
        }
        reply({ action: 'announce', interval, info_hash: infoHash, complete: 0, incomplete: swarm.size });
      });

      conn.on('close', () => {
        for (const membership of memberships) {
          const [infoHash, peerId] = membership.split(':');
          const swarm = swarms.get(infoHash);
          if (swarm?.get(peerId) === conn) swarm.delete(peerId);
        }
      });
    },
  });

  return { url: `ws://127.0.0.1:${server.port}`, stats, close: () => server.close() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tracker = await startMockTracker({ port: Number(process.argv[2] ?? 8000) });
  console.log(`Mock tracker on ${tracker.url} — open the app with ?trackers=${tracker.url}`);
}
