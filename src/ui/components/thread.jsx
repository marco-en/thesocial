// The pieces threads are made of (DESIGN.md §4.3): references to another post,
// the line saying who a post answers or who passed it on, the card a quote
// rewisp carries, and the placeholder for a post this device doesn't hold.
//
// They live apart from posts.jsx because the composer shows them too (what you
// are replying to, what you are quoting).

import { Link as RouterLink } from 'react-router';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import RepeatIcon from '@mui/icons-material/Repeat';
import { shortId, sortTime } from '../../core/views.js';
import { useMe } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useNow } from '../state/useEmitter.js';
import { useNetworkState } from '../state/network.js';
import { useWantAuthor } from '../state/refs.jsx';
import { useEntry, useName } from '../state/seeds.js';
import { useI18n, useT } from '../i18n/index.jsx';
import { StatusDot } from './common.jsx';
import { UserAvatar } from './UserAvatar.jsx';
import { PostImages } from './PostImages.jsx';
import { PostVideo } from './PostVideo.jsx';
import { AuthorLink, ShortId } from './people.jsx';

/** The page of a post: its thread. A ref's author names the log to look in. */
export const postPath = ({ id, author }) => `/p/${author}/${id}`;
/** A ref to a post we hold: its log is the one that signed it. */
export const refOf = (entry) => ({ id: entry.id, author: entry.msg.author });

/** "Alice rewisped" above a post that is in the feed because someone passed it on. */
export function RewispLine({ persons }) {
  const t = useT();
  const me = useMe();
  const views = useViews();
  if (!persons.length) return null;
  const name = (person) => (person === me ? t('shell.you') : views.nameOf(person) ?? shortId(person));
  const label =
    persons.length === 1
      ? t('thread.rewispedBy', { name: name(persons[0]) })
      : persons.length === 2
        ? t('thread.rewispedByTwo', { first: name(persons[0]), second: name(persons[1]) })
        : t('thread.rewispedByMany', { first: name(persons[0]), count: persons.length - 1 });
  return (
    <Stack direction="row" spacing={0.75} className="rewisp-line" sx={{ alignItems: 'center', mb: 0.75, color: 'text.secondary' }}>
      <RepeatIcon fontSize="small" />
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Stack>
  );
}

/** Who a reply answers. The ref names them, so the parent itself isn't needed. */
export function ReplyLine({ to }) {
  const t = useT();
  const views = useViews();
  const name = useName(to.author);
  return (
    <Typography variant="body2" color="text.secondary" className="reply-line" sx={{ mt: 0.25 }}>
      {t('thread.replyingTo')}
      <Link component={RouterLink} to={postPath(to)} color="inherit" underline="hover">
        {name ?? shortId(views.personOf(to.author))}
      </Link>
    </Typography>
  );
}

/**
 * Another post inside this one: what a quote rewisp carries, or what the
 * composer is about to answer or quote. A placeholder until it arrives, and
 * never its own quote: one level only, so a chain of quotes can't make one
 * card fetch a tree of posts.
 *
 * A post a link carried (§4.4) stands in here too, when this device doesn't
 * hold it: `useEntry` prefers the stored one and falls back to the seed.
 */
export function QuoteCard({ quote, className = 'quote' }) {
  const { fmt } = useI18n();
  const views = useViews();
  const now = useNow();
  const held = useEntry(quote.id);
  const post = held?.msg.type === 'post' ? held : null;
  // Both hooks run whether or not the post is here: `author` is null until it is.
  const author = post ? views.authorOf(post) : null;
  const name = useName(author);
  const frame = { mt: 1, p: 1.25, border: 1, borderColor: 'divider', borderRadius: 2 };
  if (!post) {
    return (
      <Box className={`${className} missing`} sx={frame}>
        <MissingPost target={quote} />
      </Box>
    );
  }
  const { body } = post.msg;
  return (
    <Box className={className} sx={frame}>
      <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <UserAvatar id={author} name={name} size="small" />
        <AuthorLink id={author} name={name} />
        <ShortId id={author} />
        <Link
          component={RouterLink}
          to={postPath(quote)}
          className="time"
          variant="body2"
          color="text.secondary"
          underline="hover"
          title={fmt.dateTime(post.msg.ts)}
        >
          · {fmt.timeAgo(sortTime(post), now)}
        </Link>
      </Stack>
      {body.text && (
        <Typography
          className="post-text"
          sx={{
            mt: 0.5,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitLineClamp: 6,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {body.text}
        </Typography>
      )}
      {body.images && <PostImages images={body.images} sensitive={body.sensitive === true} />}
      {body.video && <PostVideo video={body.video} log={post.msg.author} sensitive={body.sensitive === true} />}
    </Box>
  );
}

/**
 * Said under a post that came from the link rather than from the network
 * (DESIGN.md §4.4). Its signature has been checked, so the text and the author
 * are not in question; what this device cannot see is the thread around it, or
 * whether the author has published anything since.
 */
export function SeededNote() {
  const t = useT();
  const { searching } = useNetworkState();
  return (
    <Stack direction="row" spacing={1} className="seeded-note" sx={{ alignItems: 'center', px: 1.5 }}>
      {searching && <StatusDot state="connecting" />}
      <Typography variant="body2" color="text.secondary">
        {t('thread.fromLink')}
      </Typography>
    </Stack>
  );
}

/**
 * Stands in for a post this device doesn't hold, and asks for its log while it
 * is on screen (DESIGN.md §4.3). A reference to a message that was never
 * written looks exactly like one that hasn't arrived, so this never promises
 * the post exists.
 */
export function MissingPost({ target, children }) {
  const t = useT();
  const views = useViews();
  const { searching, inRoom } = useNetworkState();
  useWantAuthor(target.author);
  const looking = searching && inRoom(views.personOf(target.author));
  return (
    <Stack direction="row" spacing={1} className="missing-post" sx={{ alignItems: 'center' }}>
      {looking && <StatusDot state="connecting" />}
      <Typography variant="body2" color="text.secondary">
        {children ?? t(looking ? 'thread.missingLooking' : 'thread.missingNotYet')}
      </Typography>
    </Stack>
  );
}
