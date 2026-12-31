// Live status: the trackers and the node, author rooms, peers, and what this
// device stores.
//
// The first card names whatever peers are actually being found through, one row
// each (network.js `trackerStatus`): four public trackers on the web, a socket
// to a Freenet node where there is one, and both at once on a web page that
// found a node on this machine — which is the ordinary case for anyone running
// one, and the thing that makes the trackers' peers and Freenet's peers one
// network (docs/FREENET.md §12). Same shape, same dot; only the title changes,
// because the card is answering "what is this app connected to" and inside a
// container the honest answer is not "trackers" (§6 Phase 3).

import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Typography from '@mui/material/Typography';
import { AUTHOR_TOPIC_PREFIX } from '../../../net/network.js';
import { shortId } from '../../../core/views.js';
import { useMe, useServices } from '../../state/services.jsx';
import { useViews } from '../../state/views.jsx';
import { useNetworkState } from '../../state/network.js';
import { useEmitterVersion, useNow } from '../../state/useEmitter.js';
import { useI18n, useT } from '../../i18n/index.jsx';
import { hostOf } from '../../lib/format.js';
import { Section, StatusDot } from '../../components/common.jsx';
import { UserAvatar } from '../../components/UserAvatar.jsx';
import { AuthorLink, ShortId } from '../../components/people.jsx';
import { monoFamily } from '../../theme.js';

// Message keys, resolved where they are shown. A value this device has never
// seen a name for falls through to the raw one, which is better than nothing
// when a newer peer or a newer Rooms uses a word this build doesn't know.
const SOURCE_LABELS = {
  internet: 'network.sourceInternet',
  freenet: 'network.sourceFreenet',
  local: 'network.sourceLocal',
  manual: 'network.sourceManual',
};
const ROOM_REASONS = {
  own: 'network.reasonOwn',
  viewing: 'network.reasonViewing',
  follow: 'network.reasonFollow',
  ref: 'network.reasonRef',
  recent: 'network.reasonRecent',
  leaving: 'network.reasonLeaving',
};
const TRACKER_STATES = { open: 'network.trackerOpen', connecting: 'network.trackerConnecting' };

/** A list of status rows, separated by dividers; muted details go to the right. */
function StatusList({ className = '', children }) {
  return (
    <List disablePadding className={`status-list ${className}`.trim()}>
      {children}
    </List>
  );
}

function StatusRow({ children, ...props }) {
  return (
    <ListItem
      disableGutters
      divider
      sx={{ gap: 1.25, py: 0.75, flexWrap: 'wrap', '&:last-child': { borderBottom: 0 } }}
      {...props}
    >
      {children}
    </ListItem>
  );
}

function Detail({ children, className = '', push = false }) {
  return (
    <Typography component="span" variant="body2" color="text.secondary" className={`muted ${className}`.trim()} sx={push ? { ml: 'auto' } : undefined}>
      {children}
    </Typography>
  );
}

const Badge = ({ label }) => <Chip className="badge" label={label} size="small" color="primary" variant="outlined" />;

export function TrackersCard() {
  const t = useT();
  const { internetEnabled, trackers, throughContracts, withFreenet } = useNetworkState();
  const title = throughContracts ? 'network.node' : withFreenet ? 'network.trackersAndNode' : 'network.trackers';
  return (
    <Section title={t(title)}>
      {internetEnabled ? (
        <StatusList className="trackers">
          {trackers.map((tracker) => (
            <StatusRow key={tracker.url}>
              <StatusDot state={tracker.state} />
              <Typography component="span" sx={{ fontFamily: monoFamily, fontSize: '0.85em' }} className="mono">
                {hostOf(tracker.url)}
              </Typography>
              <Detail push>
                {TRACKER_STATES[tracker.state] ? t(TRACKER_STATES[tracker.state]) : (tracker.error ?? t('network.trackerClosed'))}
              </Detail>
            </StatusRow>
          ))}
        </StatusList>
      ) : (
        <Typography color="text.secondary">{t(throughContracts ? 'network.freenetOff' : 'network.internetOff')}</Typography>
      )}
    </Section>
  );
}

export function RoomsCard() {
  const t = useT();
  const me = useMe();
  const views = useViews();
  const { rooms: roomsService } = useServices();
  const { rooms, roomsEnabled, internetEnabled, roomReason, throughContracts, withFreenet } = useNetworkState();
  if (!roomsService) return null;

  const sorted = [...rooms].sort((a, b) => (a.author === me ? 0 : 1) - (b.author === me ? 0 : 1));
  let content;
  if (!roomsEnabled) content = <Typography color="text.secondary">{t('network.roomsOff')}</Typography>;
  else if (!sorted.length) content = <Typography color="text.secondary">{t('network.noRooms')}</Typography>;
  else {
    content = (
      <StatusList className="rooms">
        {sorted.map((room) => {
          const reason = roomReason(room.author);
          return (
            <StatusRow key={room.author} data-author={room.author}>
              <StatusDot state={room.holders ? 'open' : internetEnabled ? 'connecting' : 'off'} />
              {room.author === me ? (
                <Typography component="span" className="author" sx={{ fontWeight: 650 }}>
                  {t('shell.you')}
                </Typography>
              ) : (
                <AuthorLink id={room.author} name={views.nameOf(room.author)} />
              )}
              <Badge label={ROOM_REASONS[reason] ? t(ROOM_REASONS[reason]) : (reason ?? '')} />
              <Detail push className="room-count">
                {t('network.roomConnected', { count: room.holders }) +
                  (room.others === null
                    ? ''
                    : ` · ${Number.isFinite(room.others) ? t('network.roomOthers', { count: room.others }) : t('network.roomOthersUnknown')}`)}
              </Detail>
            </StatusRow>
          );
        })}
      </StatusList>
    );
  }
  return (
    <Section title={t('network.authorRooms', { count: rooms.length })}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t(
          throughContracts
            ? 'network.authorRoomsFreenetDesc'
            : withFreenet
              ? 'network.authorRoomsBothDesc'
              : 'network.authorRoomsDesc',
        )}
      </Typography>
      {content}
    </Section>
  );
}

export function PeersCard() {
  const { t, fmt } = useI18n();
  const me = useMe();
  const views = useViews();
  const now = useNow();
  const { peers } = useNetworkState();
  return (
    <Section title={t('network.peersTitle', { count: peers.length })}>
      {peers.length ? (
        <StatusList className="peers">
          {peers.map((peer, i) => {
            const roomAuthor = peer.topic?.startsWith(AUTHOR_TOPIC_PREFIX) ? peer.topic.slice(AUTHOR_TOPIC_PREFIX.length) : null;
            return (
              // Index keys: the rows hold no state.
              <StatusRow key={i}>
                {peer.remote ? <UserAvatar id={peer.remote} name={views.nameOf(peer.remote)} size="small" /> : <StatusDot state="connecting" />}
                {peer.remote ? (
                  <AuthorLink id={peer.remote} name={views.nameOf(peer.remote)} />
                ) : (
                  <Detail>{t('network.handshaking')}</Detail>
                )}
                {peer.remote && <ShortId id={peer.remote} />}
                <Badge
                  label={SOURCE_LABELS[peer.source] ? t(SOURCE_LABELS[peer.source]) : (peer.source ?? t('network.sourceUnknown'))}
                />
                {roomAuthor && (
                  <Detail push className="via">
                    {roomAuthor === me
                      ? t('network.viaYourRoom')
                      : t('network.viaRoom', { name: views.nameOf(roomAuthor) ?? shortId(roomAuthor) })}
                  </Detail>
                )}
                <Detail push={!roomAuthor}>{fmt.timeAgo(peer.since, now)}</Detail>
              </StatusRow>
            );
          })}
        </StatusList>
      ) : (
        <Typography color="text.secondary">{t('network.noPeers')}</Typography>
      )}
    </Section>
  );
}

export function DeviceCard() {
  const t = useT();
  const { store } = useServices();
  useEmitterVersion(store, ['message']);
  const authors = store.authors().length;
  return (
    <Section title={t('network.thisDevice')}>
      <Typography>
        {t('network.storedMessages', { messages: t('network.messages', { count: store.size }), count: authors })}
      </Typography>
    </Section>
  );
}
