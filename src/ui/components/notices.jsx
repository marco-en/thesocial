// One row of the notifications screen (docs/NOTIFICATIONS.md §4.3): what
// happened, who did it, and the thing of yours it happened to.
//
// The rows are grouped in src/core/notices.js; this only renders them. A like
// or a repost shows the post of yours it is about, a reply or a mention shows
// the posts themselves — each is something to read, which is why they are not
// collapsed behind a count — and a follow shows the people, because it is the
// one notice with nothing of yours attached.

import { Link as RouterLink } from 'react-router';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import AlternateEmailIcon from '@mui/icons-material/AlternateEmailOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import FavoriteIcon from '@mui/icons-material/Favorite';
import PersonAddAltIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import RepeatIcon from '@mui/icons-material/Repeat';
import { shortId } from '../../core/views.js';
import { useViews } from '../state/views.jsx';
import { useI18n } from '../i18n/index.jsx';
import { UserAvatar } from './UserAvatar.jsx';
import { AuthorLink, FollowIfNot, ShortId } from './people.jsx';
import { PostCard } from './posts.jsx';
import { MissingPost } from './thread.jsx';

/** How many faces a row shows before it stops at a number. */
const FACES = 3;

const ICONS = {
  like: <FavoriteIcon fontSize="small" />,
  rewisp: <RepeatIcon fontSize="small" />,
  reply: <ChatBubbleOutlineIcon fontSize="small" />,
  mention: <AlternateEmailIcon fontSize="small" />,
  follow: <PersonAddAltIcon fontSize="small" />,
};

const COLOURS = { like: 'like.main', rewisp: 'rewisp.main', reply: 'text.secondary', mention: 'primary.main', follow: 'text.secondary' };

/**
 * The people of a row as one phrase: "Alice", "Alice and Bo", "Alice and 4
 * others" — the shape `RewispLine` already uses, and plain text, because it
 * also has to read as one line in a toast and on a lock screen.
 */
export function whoPhrase(t, views, who) {
  const name = (person) => views.nameOf(person) ?? shortId(person);
  if (!who.length) return '';
  if (who.length === 1) return name(who[0]);
  if (who.length === 2) return t('notices.whoTwo', { first: name(who[0]), second: name(who[1]) });
  return t('notices.whoMany', { first: name(who[0]), count: who.length - 1 });
}

/** "Alice and 4 others liked your post", as one line of text. */
export const noticeLine = (t, views, notice) => t(`notices.${notice.kind}`, { who: whoPhrase(t, views, notice.who) });

export function NoticeRow({ notice, unseen = false }) {
  const { t } = useI18n();
  const views = useViews();
  const { kind, who, about, target, entries } = notice;

  return (
    <Card
      component="article"
      className={`card notice ${kind}${unseen ? ' unseen' : ''}`}
      data-kind={kind}
      sx={unseen ? { borderColor: 'primary.main' } : undefined}
    >
      <CardContent>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Box sx={{ color: COLOURS[kind] ?? 'text.secondary', display: 'flex' }}>{ICONS[kind]}</Box>
          <Stack direction="row" spacing={-0.5} sx={{ alignItems: 'center' }}>
            {who.slice(0, FACES).map((person) => (
              <Box
                key={person}
                component={RouterLink}
                to={`/u/${person}`}
                tabIndex={-1}
                sx={{ textDecoration: 'none', display: 'flex' }}
              >
                <UserAvatar id={person} name={views.nameOf(person)} size="small" />
              </Box>
            ))}
          </Stack>
          <Typography className="notice-line" variant="body2" sx={{ fontWeight: 600 }}>
            {noticeLine(t, views, notice)}
          </Typography>
        </Stack>
        {kind === 'follow' ? (
          <FollowedBy who={who} />
        ) : kind === 'reply' || kind === 'mention' ? (
          <Stack spacing={1} sx={{ mt: 1 }}>
            {entries.map((entry) => (
              <PostCard key={entry.id} entry={entry} />
            ))}
          </Stack>
        ) : (
          <Box sx={{ mt: 1 }}>
            {/* A post of mine this device no longer holds, or a repost naming
                one that never arrived: the same placeholder the feed uses. */}
            {about ? <PostCard entry={about} /> : <MissingPost target={target} />}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

/** The new followers themselves, with a way to follow back. */
function FollowedBy({ who }) {
  const views = useViews();
  return (
    <Stack spacing={0.5} className="followers" sx={{ mt: 1 }}>
      {who.map((person) => (
        <Stack key={person} direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <AuthorLink id={person} name={views.nameOf(person)} />
          <ShortId id={person} />
          <Box sx={{ ml: 'auto' }}>
            <FollowIfNot author={person} size="small" />
          </Box>
        </Stack>
      ))}
    </Stack>
  );
}
