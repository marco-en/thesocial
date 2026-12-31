// #/network: discovery settings, invite codes, and live connection status.

import Stack from '@mui/material/Stack';
import { FreenetCard } from './FreenetCard.jsx';
import { DiscoveryCard } from './DiscoveryCard.jsx';
import { InviteCard } from './InviteCard.jsx';
import { ImagesCard } from './ImagesCard.jsx';
import { VideosCard } from './VideosCard.jsx';
import { NoticesCard } from './NoticesCard.jsx';
import { RelayCard } from './RelayCard.jsx';
import { DeviceCard, PeersCard, RoomsCard, TrackersCard } from './StatusCards.jsx';

export function NetworkPage() {
  return (
    <Stack spacing={1.5}>
      {/* First, and nothing at all outside a Freenet container: where the app
          is running changes what the cards below mean. */}
      <FreenetCard />
      <DiscoveryCard />
      <ImagesCard />
      <VideosCard />
      <NoticesCard />
      <InviteCard />
      <RelayCard />
      <TrackersCard />
      <RoomsCard />
      <PeersCard />
      <DeviceCard />
    </Stack>
  );
}
