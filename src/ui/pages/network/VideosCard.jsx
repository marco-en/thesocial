// Background video downloads (DESIGN.md §7.4).
//
// Its own card rather than a fourth option on the images one, because the two
// are different sizes of decision: a minute of video is about ten megabytes
// where a picture is two hundred kilobytes, and the default is stricter here
// — the first few seconds, which is also exactly what is kept of a followed
// author's clip, so pressing play starts at once and nothing is fetched
// twice. None of the three downloads on mobile data, whatever the image
// setting says.

import { useState } from 'react';
import FormControlLabel from '@mui/material/FormControlLabel';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Typography from '@mui/material/Typography';
import { useServices } from '../../state/services.jsx';
import { useI18n } from '../../i18n/index.jsx';
import { Section } from '../../components/common.jsx';

const OPTIONS = [
  { value: 'always', label: 'network.videosAlways' },
  { value: 'opening', label: 'network.videosOpening' },
  { value: 'never', label: 'network.videosNever' },
];

export function VideosCard() {
  const { t } = useI18n();
  const { media, settings, saveSettings } = useServices();
  const [mode, setMode] = useState(media.videoPrefetch);

  const change = async (event) => {
    const value = event.target.value;
    setMode(value);
    settings.videoPrefetch = value;
    media.setVideoPrefetch(value);
    await saveSettings(settings);
  };

  return (
    <Section title={t('network.videos')} className="videos-settings">
      <Typography sx={{ fontWeight: 650 }} id="video-prefetch-label">
        {t('network.videosTitle')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('network.videosDesc')}
      </Typography>
      <RadioGroup aria-labelledby="video-prefetch-label" name="videoPrefetch" value={mode} onChange={change} sx={{ my: 0.5 }}>
        {OPTIONS.map((option) => (
          <FormControlLabel key={option.value} value={option.value} control={<Radio size="small" />} label={t(option.label)} />
        ))}
      </RadioGroup>
    </Section>
  );
}
