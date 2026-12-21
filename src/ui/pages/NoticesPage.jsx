// #/notifications: what happened to things of yours (docs/NOTIFICATIONS.md §4).
//
// Two sections, and they are called on screen exactly what they are (§4.5):
// identities are free and replication is open, so a badge a stranger can light
// up is a badge nobody trusts. **People you follow** is what the badge counts;
// **Everyone** is the rest, in its own quiet section with its own count.
//
// Opening the screen is what marks everything as seen (§4.4). The rows that
// were new when it opened stay marked until you leave, because a highlight that
// vanishes as you look at it tells you nothing.

import { useEffect, useState } from 'react';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useNotices } from '../state/notices.jsx';
import { useI18n } from '../i18n/index.jsx';
import { EmptyState } from '../components/common.jsx';
import { NoticeRow } from '../components/notices.jsx';

export function NoticesPage() {
  const { t } = useI18n();
  const { follows, everyone, unseenFollows, unseenEveryone, markSeen } = useNotices();
  const [section, setSection] = useState('follows');
  // What was new when the screen opened, frozen: marking it seen is the next
  // thing that happens, and that would otherwise take the highlight with it.
  const [wasUnseen] = useState(() => new Set([...follows, ...everyone].filter((row) => row.unseen).map((row) => row.key)));

  useEffect(() => {
    markSeen();
    // Once, on opening. A notice arriving while the screen is open is read
    // where it lands, and the mark is set again the next time it is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = section === 'follows' ? follows : everyone;
  const chips = [
    { id: 'follows', label: t('notices.sectionFollows'), count: unseenFollows },
    { id: 'everyone', label: t('notices.sectionEveryone'), count: unseenEveryone },
  ];

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} className="notice-sections" sx={{ px: 0.5, flexWrap: 'wrap' }}>
        {chips.map((chip) => (
          <Chip
            key={chip.id}
            className={`section-chip ${chip.id}${chip.id === section ? ' on' : ''}`}
            label={chip.count ? `${chip.label} · ${chip.count}` : chip.label}
            color={chip.id === section ? 'primary' : 'default'}
            variant={chip.id === section ? 'filled' : 'outlined'}
            onClick={() => setSection(chip.id)}
            aria-pressed={chip.id === section}
          />
        ))}
      </Stack>
      {section === 'everyone' && (
        <Typography className="intro" variant="body2" color="text.secondary" sx={{ px: 0.5 }}>
          {t('notices.everyoneIntro')}
        </Typography>
      )}
      {rows.length ? (
        <Stack spacing={1.5} className="notices">
          {rows.map((row) => (
            <NoticeRow key={row.key} notice={row} unseen={wasUnseen.has(row.key)} />
          ))}
        </Stack>
      ) : (
        <EmptyState>{t(section === 'follows' ? 'notices.empty' : 'notices.emptyEveryone')}</EmptyState>
      )}
    </Stack>
  );
}
