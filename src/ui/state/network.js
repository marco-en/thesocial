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
     * Whether "over the network" means Freenet contracts rather than trackers.
     * What the switch says has to follow what it does (network.js
     * `enableInternet`), and the status cards name what they are showing.
     */
    throughContracts: network.freenetAvailable,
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
