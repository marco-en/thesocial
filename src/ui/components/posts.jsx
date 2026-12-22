// Posts: the card for one post, its actions, and paged lists. The pieces a
// thread is made of are in thread.jsx, the form that writes in Composer.jsx.
//
// Threads (DESIGN.md §4.3): a reply says who it answers, a quote rewisp
// carries another post, and a rewisp shows the original card under a line
// saying who passed it on. The reply button opens the composer; the rewisp
// button offers passing the post on as it is, or with something of your own.

import { useState } from 'react';
import { Link as RouterLink } from 'react-router';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Link from '@mui/material/Link';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import FavoriteIcon from '@mui/icons-material/Favorite';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import FormatQuoteIcon from '@mui/icons-material/FormatQuote';
import RepeatIcon from '@mui/icons-material/Repeat';
import { sortTime } from '../../core/views.js';
import { quoteOf, replyOf } from '../../core/refs.js';
import { useMe } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { usePublish } from '../state/actions.js';
import { useNow } from '../state/useEmitter.js';
import { useName } from '../state/seeds.js';
import { useDemotion } from '../state/blocks.jsx';
import { useI18n, useT } from '../i18n/index.jsx';
import { splitText } from '../lib/format.js';
import { DemotedPost, PostMenu } from './blocks.jsx';
import { ShareButton } from './Share.jsx';
import { EmptyState } from './common.jsx';
import { UserAvatar } from './UserAvatar.jsx';
import { PostImages } from './PostImages.jsx';
import { PostVideo } from './PostVideo.jsx';
import { AuthorLink, FollowIfNot, ShortId } from './people.jsx';
import { ComposerDialog } from './Composer.jsx';
import { MissingPost, QuoteCard, ReplyLine, RewispLine, postPath, refOf } from './thread.jsx';

const PAGE_SIZE = 50;

export function PostCard({ entry, rewispedBy = [], highlight = false, seeded = false }) {
  const { fmt } = useI18n();
  const views = useViews();
  const now = useNow();
  const { ts, body } = entry.msg;
  const author = views.authorOf(entry); // the person, whichever device posted it
  const name = useName(author); // from a seeded profile too, when a link carried one
  const reply = replyOf(entry.msg);
  const quote = quoteOf(entry.msg);
  // People you follow blocked this author (DESIGN.md §7.3): collapsed behind a
  // line, never refused, and opened for this card alone.
  const { blockers, collapsed } = useDemotion(author);
  const [shown, setShown] = useState(false);

  if (collapsed && !shown) {
    return (
      <Card component="article" className="card post demoted" data-id={entry.id}>
        <CardContent>
          <RewispLine persons={rewispedBy} />
          <DemotedPost blockers={blockers} onShow={() => setShown(true)} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      component="article"
      className={`card post${highlight ? ' current' : ''}${seeded ? ' seeded' : ''}`}
      data-id={entry.id}
      sx={highlight ? { borderColor: 'primary.main' } : undefined}
    >
      <CardContent>
        <RewispLine persons={rewispedBy} />
        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <Box component={RouterLink} to={`/u/${author}`} tabIndex={-1} sx={{ textDecoration: 'none', alignSelf: 'flex-start' }}>
            <UserAvatar id={author} name={name} />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack component="header" direction="row" spacing={0.75} useFlexGap className="post-head" sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
              <AuthorLink id={author} name={name} />
              <ShortId id={author} />
              <Link
                component={RouterLink}
                to={postPath(refOf(entry))}
                className="time"
                variant="body2"
                color="text.secondary"
                underline="hover"
                title={fmt.dateTime(ts)}
              >
                · {fmt.timeAgo(sortTime(entry), now)}
              </Link>
            </Stack>
            {reply && <ReplyLine to={reply.parent} />}
            {body.text && (
              <Typography className="post-text" sx={{ mt: 0.25, mb: 0.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                <PostText text={body.text} mentions={body.mentions} />
              </Typography>
            )}
            {body.images && <PostImages images={body.images} sensitive={body.sensitive === true} />}
            {body.video && <PostVideo video={body.video} log={entry.msg.author} sensitive={body.sensitive === true} />}
            {quote && <QuoteCard quote={quote} />}
            <PostActions entry={entry} author={author} />
          </Box>
        </Box>
      </CardContent>
    </Card>
  );
}

/** Reply, rewisp and like, each with the count this device can see. */
function PostActions({ entry, author }) {
  const { t, fmt } = useI18n();
  const me = useMe();
  const views = useViews();
  const publish = usePublish();
  const [replying, setReplying] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [menu, setMenu] = useState(null); // the rewisp menu's anchor, while open
  const likers = views.likesOf(entry.id);
  const liked = likers.has(me);
  const rewispers = views.rewispsOf(entry.id);
  const rewisped = rewispers.has(me);
  const replies = views.replyCountOf(entry.id);
  const action = { ml: -1, minWidth: 0, color: 'text.secondary' };

  const rewisp = () => {
    setMenu(null);
    publish('rewisp', { target: refOf(entry), value: !rewisped });
  };

  return (
    <Stack component="footer" direction="row" spacing={1.5} className="post-actions" sx={{ alignItems: 'center' }}>
      <Button
        className="reply"
        aria-label={t('posts.replyAction', { replies: t('thread.replies', { count: replies }) })}
        size="small"
        color="inherit"
        startIcon={<ChatBubbleOutlineIcon />}
        onClick={() => setReplying(true)}
        sx={{ ...action, '&:hover': { color: 'primary.main' } }}
      >
        <span className="reply-count">{fmt.number(replies)}</span>
      </Button>
      <Button
        className={rewisped ? 'rewisp on' : 'rewisp'}
        aria-label={t(rewisped ? 'posts.rewispedAction' : 'posts.rewispAction')}
        aria-pressed={rewisped}
        size="small"
        color="inherit"
        startIcon={<RepeatIcon />}
        onClick={(event) => setMenu(event.currentTarget)}
        sx={{ ...action, ml: 0, color: rewisped ? 'rewisp.main' : 'text.secondary', '&:hover': { color: 'rewisp.main' } }}
      >
        <span className="rewisp-count">{fmt.number(rewispers.size)}</span>
      </Button>
      <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)} className="rewisp-menu">
        <MenuItem className="do-rewisp" onClick={rewisp}>
          <RepeatIcon fontSize="small" sx={{ mr: 1 }} />
          {t(rewisped ? 'posts.undoRewisp' : 'composer.rewisp')}
        </MenuItem>
        <MenuItem
          className="do-quote"
          onClick={() => {
            setMenu(null);
            setQuoting(true);
          }}
        >
          <FormatQuoteIcon fontSize="small" sx={{ mr: 1 }} />
          {t('composer.quote')}
        </MenuItem>
      </Menu>
      <Button
        className={liked ? 'like on' : 'like'}
        aria-pressed={liked}
        aria-label={t(liked ? 'posts.unlike' : 'posts.like')}
        size="small"
        color="inherit"
        startIcon={liked ? <FavoriteIcon /> : <FavoriteBorderIcon />}
        onClick={() => publish('like', { target: entry.id, value: !liked })}
        sx={{ ...action, ml: 0, color: liked ? 'like.main' : 'text.secondary', '&:hover': { color: 'like.main' } }}
      >
        <span className="like-count">{fmt.number(likers.size)}</span>
      </Button>
      <ShareButton entry={entry} />
      <PostMenu author={author} />
      <FollowIfNot author={author} size="small" />
      {replying && <ComposerDialog replyTo={entry} onClose={() => setReplying(false)} />}
      {quoting && <ComposerDialog quote={entry} onClose={() => setQuoting(false)} />}
    </Stack>
  );
}

/**
 * Post text with its http(s) URLs made clickable (they open in a new tab) and
 * the people it names as links to their pages (docs/NOTIFICATIONS.md §3.3).
 */
function PostText({ text, mentions = null }) {
  return splitText(text, mentions).map((part, i) =>
    part.href ? (
      <Link key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow ugc">
        {part.text}
      </Link>
    ) : part.mention ? (
      <Mention key={i} id={part.mention} text={part.text} />
    ) : (
      part.text
    ),
  );
}

/**
 * One name inside a post: the same `AuthorLink` + `ShortId` pair every other
 * name in the app is shown as (§3.3).
 *
 * **The label comes from the profile, never from the text.** A post saying
 * `@Marco Ennilo` while the id belongs to somebody else is a thing anyone can
 * sign, and nowhere else in this app does an author's own claim about a name
 * stand. Where no profile has arrived there is nothing to read it from, so the
 * author's characters are shown instead — in the muted italic `Unnamed` already
 * uses, which is this app's way of saying "unverified" — and the short id is
 * beside it either way.
 *
 * Someone hidden by a block or a mute (§7.3) still renders, because the thread
 * has to read, but as the name and the short id with no link and no fetch.
 */
function Mention({ id, text }) {
  const views = useViews();
  const name = views.nameOf(id);
  const label = name ?? (
    <Box component="span" className="unverified" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>
      {text}
    </Box>
  );
  return (
    <Box component="span" className="mention" data-id={id} sx={{ whiteSpace: 'nowrap' }}>
      {views.isHidden(id) ? (
        <Box component="span" className="author" sx={{ fontWeight: 650 }}>
          {label}
        </Box>
      ) : (
        <AuthorLink id={id} name={label} />
      )}{' '}
      <ShortId id={id} />
    </Box>
  );
}

/** Posts in the order given, `pageSize` at a time. */
export function PostList({ entries, emptyText, pageSize = PAGE_SIZE }) {
  const [limit, setLimit] = useState(pageSize);
  if (!entries.length) return <EmptyState>{emptyText}</EmptyState>;
  const shown = entries.slice(0, limit);
  return (
    <>
      <Stack spacing={1.5} className="posts">
        {shown.map((entry) => (
          <PostCard key={entry.id} entry={entry} />
        ))}
      </Stack>
      <MoreButton hidden={entries.length <= shown.length} onClick={() => setLimit((n) => n + pageSize)} />
    </>
  );
}

/**
 * Feed items from views.homeFeed() / views.personFeed(): posts, posts someone
 * passed on, and placeholders for those that haven't arrived.
 */
export function FeedList({ items, emptyText, pageSize = PAGE_SIZE }) {
  const [limit, setLimit] = useState(pageSize);
  if (!items.length) return <EmptyState>{emptyText}</EmptyState>;
  const shown = items.slice(0, limit);
  return (
    <>
      <Stack spacing={1.5} className="posts">
        {shown.map((item) =>
          item.post ? (
            <PostCard key={item.id} entry={item.post} rewispedBy={item.rewispedBy} />
          ) : (
            <Card key={item.id} component="article" className="card post missing" data-id={item.id}>
              <CardContent>
                <RewispLine persons={item.rewispedBy} />
                <MissingPost target={item.target} />
              </CardContent>
            </Card>
          ),
        )}
      </Stack>
      <MoreButton hidden={items.length <= shown.length} onClick={() => setLimit((n) => n + pageSize)} />
    </>
  );
}

function MoreButton({ hidden, onClick }) {
  const t = useT();
  if (hidden) return null;
  return (
    <Box sx={{ textAlign: 'center', mt: 1, mb: 3 }}>
      <Button className="more" variant="outlined" onClick={onClick}>
        {t('common.showMore')}
      </Button>
    </Box>
  );
}
