// The video of a post (DESIGN.md §4.5), as the first of the two releases shows
// it. Release 1 accepts, stores and replicates a `video` body; it does not play
// one. So the card shows what the signed post already carries and nothing else:
//
//   the blurred inline `thumb`, in a box of the video's own shape
//   its size and duration, from the signed `total` and `ms`
//   a play glyph, and a line saying playing comes later
//
// No byte is fetched here — not the poster, not the manifest, not a segment.
// That is the point of accepting the field a release early: a reader running
// this version sees a video exists, sees what it would cost, and never meets an
// empty card or an error about a post that is perfectly valid. The glyph is
// deliberately not a button: a press that cannot do anything is worse than a
// picture of one. R1.4 replaces this file's body, not its place in the card.
//
// `sensitive` works as it does for images: blurred harder, nothing revealed
// until someone asks.

import { useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import PlayCircleIcon from '@mui/icons-material/PlayCircle';
import { thumbUrl } from '../state/media.js';
import { useI18n } from '../i18n/index.jsx';
import { Badge, SensitiveCover } from './PostImages.jsx';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function PostVideo({ video, sensitive = false }) {
  const { t, fmt } = useI18n();
  const [revealed, setRevealed] = useState(!sensitive);
  const hidden = !revealed;
  const shape = clamp(video.width / video.height, 3 / 4, 2);
  const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' };

  return (
    <Box className="post-video" sx={{ mt: 1, mb: 1 }}>
      <Box
        role="img"
        aria-label={video.alt ?? t('video.video')}
        sx={{
          position: 'relative',
          aspectRatio: String(shape),
          borderRadius: 1,
          overflow: 'hidden',
          border: 1,
          borderColor: 'divider',
          bgcolor: 'action.hover',
        }}
      >
        <Box
          component="img"
          src={thumbUrl(video.thumb)}
          alt=""
          aria-hidden
          sx={{ ...fill, filter: `blur(${hidden ? 24 : 12}px)`, transform: 'scale(1.15)' }}
        />
        {!hidden && (
          <>
            <PlayCircleIcon
              aria-hidden
              sx={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                fontSize: 64,
                color: 'rgba(255, 255, 255, 0.85)',
                filter: 'drop-shadow(0 1px 3px rgba(0, 0, 0, 0.5))',
                pointerEvents: 'none',
              }}
            />
            <Badge sx={{ right: 8 }}>
              {t('video.sizeAndLength', { size: fmt.size(video.total), length: fmt.duration(video.ms) })}
            </Badge>
            {video.alt && <Badge sx={{ left: 8 }}>{t('images.alt')}</Badge>}
          </>
        )}
        {hidden && <SensitiveCover onShow={() => setRevealed(true)} />}
      </Box>
      <Typography className="video-not-yet" variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {t('video.playsLater')}
      </Typography>
    </Box>
  );
}
