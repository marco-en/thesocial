// Background image downloads, and how much image data this device holds.

import { useState } from 'react';
import FormControlLabel from '@mui/material/FormControlLabel';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Typography from '@mui/material/Typography';
import { useServices } from '../../state/services.jsx';
import { useEmitterVersion } from '../../state/useEmitter.js';
import { useI18n } from '../../i18n/index.jsx';
import { Section } from '../../components/common.jsx';

const OPTIONS = [
  { value: 'always', label: 'network.imagesAlways' },
  { value: 'unmetered', label: 'network.imagesUnmetered' },
  { value: 'never', label: 'network.imagesNever' },
];

// What the store says about itself, and whether it is worth saying (§9).
// 'evicting' is the store working as designed, so it explains rather than
// warns; 'full' is the one state it cannot leave on its own.
const PRESSURE = {
  evicting: { label: 'network.imagesEvicting', color: 'text.secondary' },
  full: { label: 'network.imagesFull', color: 'warning.main' },
};

export function ImagesCard() {
  const { t, fmt } = useI18n();
  const { media, blobs, settings, saveSettings } = useServices();
  const [mode, setMode] = useState(media.prefetch);
  useEmitterVersion(media, ['change']);
  useEmitterVersion(blobs, ['pressure', 'limits']);
  const { total, cached } = blobs.usage();
  const { cacheBytes } = blobs.limits();
  const pressure = PRESSURE[blobs.pressure()];

  const change = async (event) => {
    const value = event.target.value;
    setMode(value);
    settings.imagePrefetch = value;
    media.setPrefetch(value);
    await saveSettings(settings);
  };

  return (
    <Section title={t('network.images')} className="images-settings">
      <Typography sx={{ fontWeight: 650 }} id="image-prefetch-label">
        {t('network.imagesTitle')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('network.imagesDesc')}
      </Typography>
      <RadioGroup aria-labelledby="image-prefetch-label" name="imagePrefetch" value={mode} onChange={change} sx={{ my: 0.5 }}>
        {OPTIONS.map((option) => (
          <FormControlLabel key={option.value} value={option.value} control={<Radio size="small" />} label={t(option.label)} />
        ))}
      </RadioGroup>
      <Typography variant="body2" color="text.secondary" className="image-usage">
        {t('network.imagesUsage', {
          total: fmt.megabytes(total),
          cached: fmt.megabytes(cached),
          cap: fmt.megabytes(cacheBytes),
        })}
      </Typography>
      {pressure && (
        <Typography variant="body2" color={pressure.color} className="image-pressure" sx={{ mt: 0.5 }}>
          {t(pressure.label)}
        </Typography>
      )}
    </Section>
  );
}
