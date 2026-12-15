// #/u/<id>: someone's profile, their posts and what they passed on. While it
// is open, their author room is joined so the page can fill in from anyone who
// has their posts. Their replies are behind the second tab: on their own they
// read as half a conversation.

import { useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Stack from '@mui/material/Stack';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Typography from '@mui/material/Typography';
import { useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useNetworkState } from '../state/network.js';
import { useT } from '../i18n/index.jsx';
import { IdLine, StatusDot } from '../components/common.jsx';
import { UserAvatar } from '../components/UserAvatar.jsx';
import { DisplayName, FollowButton, MessageButton } from '../components/people.jsx';
import { PersonBlockNote, PersonMenu } from '../components/blocks.jsx';
import { FeedList, PostList } from '../components/posts.jsx';

export function PersonPage({ author }) {
  const t = useT();
  const { store, rooms } = useServices();
  const views = useViews();
  const [tab, setTab] = useState('posts');
  const name = views.nameOf(author);
  const bio = views.profiles.get(author)?.bio;
  const feed = views.personFeed(author);
  const replies = views.repliesBy(author);

  useEffect(() => {
    rooms?.view(author);
    return () => rooms?.view(null);
  }, [rooms, author]);

  return (
    <Stack spacing={1.5}>
      <Card className="card person">
        <CardContent>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }} className="person-top">
            <UserAvatar id={author} name={name} size="large" />
            <Box className="person-title" sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="h1" sx={{ mb: 0.25 }}>
                <DisplayName name={name} />
              </Typography>
              <IdLine id={author} />
            </Box>
            <Stack spacing={1} sx={{ alignItems: 'stretch' }}>
              <FollowButton author={author} />
              <MessageButton author={author} />
              <PersonMenu author={author} />
            </Stack>
          </Stack>
          {bio && (
            <Typography className="bio" sx={{ mt: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {bio}
            </Typography>
          )}
          <Typography variant="body2" color="text.secondary" className="meta" sx={{ mt: 1 }}>
            {t('people.posts', { count: views.postCountOf(author) })}
            {views.replyCountBy(author) > 0 && ` · ${t('thread.replies', { count: views.replyCountBy(author) })}`} ·{' '}
            {t('people.followers', { count: views.followersOf(author).size })} ·{' '}
            {t('person.followingCount', { count: views.followingOf(author).size })}
          </Typography>
          <PersonBlockNote author={author} />
          {!store.latest(author) && !views.isHidden(author) && <NotReachedYet author={author} />}
        </CardContent>
      </Card>
      <Tabs value={tab} onChange={(_event, next) => setTab(next)} className="person-tabs" sx={{ minHeight: 0 }}>
        <Tab value="posts" label={t('person.tabPosts')} className="tab-posts" />
        <Tab value="replies" label={t('person.tabReplies')} className="tab-replies" />
      </Tabs>
      {tab === 'posts' ? (
        <FeedList items={feed} emptyText={t('person.noPosts')} />
      ) : (
        <PostList entries={replies} emptyText={t('person.noReplies')} />
      )}
    </Stack>
  );
}

function NotReachedYet({ author }) {
  const t = useT();
  const { searching, inRoom, rooms } = useNetworkState();
  if (!searching || !inRoom(author)) {
    return (
      <Typography color="text.secondary" sx={{ mt: 1.5 }}>
        {t('person.notReached')}
      </Typography>
    );
  }
  const others = rooms.find((r) => r.author === author)?.others;
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mt: 1.5 }}>
      <StatusDot state="connecting" />
      <Typography color="text.secondary" className="muted searching">
        {Number.isFinite(others) && others > 0
          ? t('person.lookingWithPeers', { count: others })
          : t('person.looking')}
      </Typography>
    </Stack>
  );
}
