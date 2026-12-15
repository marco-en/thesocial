// People → Blocks (DESIGN.md §7.3): the two lists, and how much weight the
// blocks of the people you follow carry in this reader's own feed.
//
// The threshold is the reader's, and so is the choice to turn it off: twenty
// people who follow each other can bury someone for the twenty-first, and
// showing the count with its names is as far as this design goes to keep that
// visible.

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useViews } from '../state/views.jsx';
import { useBlocks, useBlockThreshold, BLOCK_THRESHOLDS } from '../state/blocks.jsx';
import { useToast } from '../state/toast.jsx';
import { useI18n } from '../i18n/index.jsx';
import { Section } from './common.jsx';
import { AuthorLink, ShortId } from './people.jsx';

export function BlocksCard() {
  const { t } = useI18n();
  const blocks = useBlocks();
  const blocked = [...blocks.blocked()].sort();
  const muted = [...blocks.muted()].sort();

  return (
    <Section title={t('blocks.title')} className="blocks-settings">
      <Typography variant="body2" color="text.secondary">
        {t('blocks.intro')}
      </Typography>

      <PersonList
        className="blocked-list"
        heading={t('blocks.blockedHeading', { count: blocked.length })}
        empty={t('blocks.noneBlocked')}
        people={blocked}
        actionLabel={t('blocks.unblock')}
        onAction={(author) => blocks.unblock(author)}
        toastKey="blocks.unblocked"
      />
      <Divider sx={{ my: 1.5 }} />
      <PersonList
        className="muted-list"
        heading={t('blocks.mutedHeading', { count: muted.length })}
        empty={t('blocks.noneMuted')}
        people={muted}
        actionLabel={t('blocks.unmute')}
        onAction={(author) => blocks.unmute(author)}
        toastKey="blocks.unmuted"
      />
      <Divider sx={{ my: 1.5 }} />
      <ThresholdChoice />
    </Section>
  );
}

function PersonList({ className, heading, empty, people, actionLabel, onAction, toastKey }) {
  const { t } = useI18n();
  const views = useViews();
  const toast = useToast();
  const act = async (author) => {
    await onAction(author);
    toast(t(toastKey), 'success');
  };
  return (
    <Box className={className}>
      <Typography sx={{ fontWeight: 650, mt: 1 }}>{heading}</Typography>
      {!people.length && (
        <Typography variant="body2" color="text.secondary">
          {empty}
        </Typography>
      )}
      {people.map((author) => (
        <Stack key={author} direction="row" spacing={1} className="blocks-row" sx={{ alignItems: 'baseline', py: 0.5, flexWrap: 'wrap' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <AuthorLink id={author} name={views.nameOf(author)} /> <ShortId id={author} />
          </Box>
          <Button className="blocks-undo" size="small" onClick={() => act(author)}>
            {actionLabel}
          </Button>
        </Stack>
      ))}
    </Box>
  );
}

function ThresholdChoice() {
  const { t } = useI18n();
  const [threshold, setThreshold] = useBlockThreshold();
  return (
    <>
      <Typography sx={{ fontWeight: 650 }} id="block-threshold-label">
        {t('blocks.thresholdTitle')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('blocks.thresholdDesc')}
      </Typography>
      <RadioGroup
        aria-labelledby="block-threshold-label"
        name="blockThreshold"
        value={String(threshold)}
        onChange={(event) => setThreshold(Number(event.target.value))}
        sx={{ my: 0.5 }}
      >
        {BLOCK_THRESHOLDS.map((value) => (
          <FormControlLabel
            key={value}
            value={String(value)}
            control={<Radio size="small" />}
            label={value === 0 ? t('blocks.thresholdOff') : t('blocks.thresholdAt', { count: value })}
          />
        ))}
      </RadioGroup>
    </>
  );
}
