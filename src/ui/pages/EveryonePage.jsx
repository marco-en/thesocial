// #/everyone: every post that has reached this device.

import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useViews } from '../state/views.jsx';
import { useT } from '../i18n/index.jsx';
import { PostList } from '../components/posts.jsx';

export function EveryonePage() {
  const t = useT();
  const views = useViews();
  return (
    <Stack spacing={1.5}>
      <Typography className="intro" color="text.secondary" sx={{ px: 0.5 }}>
        {t('everyone.intro')}
      </Typography>
      <PostList entries={views.everyone()} emptyText={t('everyone.empty')} />
    </Stack>
  );
}
