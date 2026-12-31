// Live networking state for components: connections, discovery and author rooms.

import { useServices } from './services.jsx';
import { useEmitterVersion } from './useEmitter.js';

/**
 * A snapshot of the network, taken at each render; the component re-renders
 * when peers, discovery status or the set of author rooms change.
 */
export function useNetworkState() {
  const { swarm, network, rooms } = useServices();
  useEmitterVersion(swarm, ['peers']);
  useEmitterVersion(network, ['status']);
  useEmitterVersion(rooms, ['change']);

  const peers = swarm.peers();
  return {
    peers,
    /** Connections that finished the handshake (we know who they are). */
    identifiedPeers: peers.filter((p) => p.remote).length,
    internetEnabled: network.internetEnabled,
    /**
     * Whether contracts are the *only* way out — true in a container, where a
     * tracker is unreachable rather than switched off. The wording of the
     * switch and of the status cards follows this, because "find peers through
     * public WebTorrent trackers" describes nothing that can happen there.
     */
    throughContracts: network.freenetAvailable && !network.trackersUsable,
    /**
     * Whether a node is in the picture at all, trackers or no trackers. On the
     * open web this turns true the moment a node is found on this machine
     * (src/net/freenet-node.js) — and then both mechanisms are running, which
     * is the point: one network, two doors (docs/FREENET.md §12).
     */
    withFreenet: network.freenetAvailable,
    localEnabled: network.localEnabled,
    roomsEnabled: Boolean(rooms?.enabled),
    /** Whether rooms are actively looking for the people we follow and view. */
    searching: Boolean(rooms?.enabled && network.internetEnabled),
    trackers: network.trackerStatus(),
    rooms: rooms ? network.rooms() : [],
    inRoom: (author) => network.inRoom(author),
    roomReason: (author) => rooms?.reason(author) ?? null,
  };
}
