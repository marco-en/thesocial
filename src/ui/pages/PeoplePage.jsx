// #/people: follow by id, everyone this device knows of, and the blocks and
// mutes it keeps (DESIGN.md §7.3).

import { Fragment, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Divider from '@mui/material/Divider';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { isAuthorId } from '../../core/feed.js';
import { PUBLIC_KEY_LENGTH } from '../../core/crypto.js';
import { useMe } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { usePublish } from '../state/actions.js';
import { useToast } from '../state/toast.jsx';
import { useNetworkState } from '../state/network.js';
import { useI18n, useT } from '../i18n/index.jsx';
import { EmptyState } from '../components/common.jsx';
import { UserAvatar } from '../components/UserAvatar.jsx';
import { AuthorLink, FollowButton, ShortId } from '../components/people.jsx';
import { BlocksCard } from '../components/BlocksCard.jsx';

export function PeoplePage() {
  return (
    <Stack spacing={1.5}>
      <FollowByIdForm />
      <PeopleList />
      <BlocksCard />
    </Stack>
  );
}

function FollowByIdForm() {
  const t = useT();
  const me = useMe();
  const publish = usePublish();
  const toast = useToast();
  const { searching } = useNetworkState();
  const [value, setValue] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    const id = value.trim();
    if (!isAuthorId(id)) return toast(t('people.invalidId', { length: PUBLIC_KEY_LENGTH }), 'error');
    if (id === me) return toast(t('people.ownId'), 'error');
    if (await publish('follow', { target: id, following: true })) {
      setValue('');
      toast(t(searching ? 'people.followedSearching' : 'people.followedWaiting'), 'success');
    }
  };

  return (
    <Card component="form" className="card follow-form" onSubmit={submit}>
      <CardContent>
        <Typography variant="h2" component="h2" sx={{ mb: 1.5 }}>
          {t('people.followById')}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <TextField
            name="id"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={t('people.pasteId')}
            size="small"
            fullWidth
            autoComplete="off"
            slotProps={{ htmlInput: { 'aria-label': t('people.idToFollow'), spellCheck: false } }}
          />
          <Button type="submit" variant="contained">
            {t('people.follow')}
          </Button>
        </Stack>
      </CardContent>
    </Card>
  );
}

function PeopleList() {
  const { t, language } = useI18n();
  const me = useMe();
  const views = useViews();
  const collator = useMemo(() => new Intl.Collator(language, { sensitivity: 'base' }), [language]);
  const people = [...views.knownAuthors()].filter((a) => a !== me);
  if (!people.length) return <EmptyState>{t('people.empty')}</EmptyState>;
  // People you follow first, then named people by name, then the rest by id.
  // Names are sorted with a collator for the language being read, so accents
  // and non-Latin scripts land where a reader of that language expects them.
  people.sort(
    (a, b) =>
      (views.isFollowing(a) ? 0 : 1) - (views.isFollowing(b) ? 0 : 1) ||
      (views.nameOf(a) ? 0 : 1) - (views.nameOf(b) ? 0 : 1) ||
      collator.compare(views.nameOf(a) ?? '', views.nameOf(b) ?? '') ||
      (a < b ? -1 : a > b ? 1 : 0),
  );
  return (
    <Card className="card people">
      <CardContent sx={{ py: 0.5 }}>
        {people.map((author, i) => (
          <Fragment key={author}>
            {i > 0 && <Divider />}
            <PersonRow author={author} />
          </Fragment>
        ))}
      </CardContent>
    </Card>
  );
}

function PersonRow({ author }) {
  const t = useT();
  const views = useViews();
  const name = views.nameOf(author);
  const bio = views.profiles.get(author)?.bio;
  return (
    <Stack direction="row" spacing={1.5} className="person-row" sx={{ alignItems: 'flex-start', py: 1.5 }}>
      <UserAvatar id={author} name={name} />
      <Box className="person-main" sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} useFlexGap className="person-name" sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
          <AuthorLink id={author} name={name} />
          <ShortId id={author} />
        </Stack>
        {bio && (
          <Typography className="bio" sx={{ mt: 0.25, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {bio}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary" className="meta" sx={{ mt: 0.25 }}>
          {t('people.posts', { count: views.postCountOf(author) })} ·{' '}
          {t('people.followers', { count: views.followersOf(author).size })}
        </Typography>
      </Box>
      <FollowButton author={author} />
    </Stack>
  );
}
