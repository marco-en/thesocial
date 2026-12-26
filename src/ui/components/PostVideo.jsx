// The video of a post (DESIGN.md §4.5), as release 1 plays it: hold the whole
// clip, join its fragments, hand the result to <video>. What a card shows is
// therefore one of five things, in a box the post's own dimensions reserved:
//
//   idle         the poster, the signed size and length, and a play button
//   loading      "0:28 of 0:47 ready" over the poster, and how far round it is
//   ready        the player, an ordinary <video> with its own controls
//   unplayable   a line saying so, with nothing to retry (§4.5)
//   unreachable  the same card with no button: a post that came in a link
//                carries no log to ask anybody for, so there is nothing to
//                press (§4.4, and the seeded note beside it says why)
//
// **Pressing play is what spends the bytes.** The poster is an image and
// arrives with the images; of the video itself not one segment is asked for
// until somebody asks for it — unless their own setting prefetched the opening
// (§7.4), which is the same decision taken in advance. Nothing autoplays:
// muted autoplay in a feed is a bandwidth decision made on the reader's behalf
// and an attention pattern this project has no reason to adopt (§1). The
// <video> that replaces the poster does start, because by then the press has
// happened and the bytes are here.
//
// `sensitive` works as it does for images: blurred, and nothing fetched —
// poster included — until someone asks.

import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import CircularProgress from '@mui/material/CircularProgress';
import Typography from '@mui/material/Typography';
import PlayCircleIcon from '@mui/icons-material/PlayCircle';
import { thumbUrl, useBlobUrl, useNearScreen, useVideo } from '../state/media.js';
import { useI18n } from '../i18n/index.jsx';
import { Badge, SensitiveCover } from './PostImages.jsx';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const centred = { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' };

export function PostVideo({ video, log = null, sensitive = false }) {
  const { t, fmt } = useI18n();
  const [ref, near] = useNearScreen();
  const [revealed, setRevealed] = useState(!sensitive);
  const hidden = !revealed;
  const poster = useBlobUrl(video.poster, { load: near && revealed });
  const { phase, ms, waiting, url, start, retry } = useVideo(video, log);
  const shape = clamp(video.width / video.height, 3 / 4, 2);
  const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' };
  const playing = phase === 'ready' && !hidden;
  // A press that cannot do anything is worse than a picture of one: no button
  // where the bytes are unreachable (a post that came in a link, §4.4) or the
  // manifest has already been refused (§4.5).
  const pressable = !hidden && (phase === 'idle' || phase === 'loading');

  // `data-size` is the box the signed numbers reserved, as `.post-images`
  // carries `data-count`: it is what lets a test say that what the player
  // decoded is what the post declared (test/e2e/app-scenario.js).
  return (
    <Box ref={ref} className="post-video" data-phase={phase} data-size={`${video.width}x${video.height}`} sx={{ mt: 1, mb: 1 }}>
      <Box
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
        {poster.url && !hidden && !playing && (
          <Box component="img" src={poster.url} alt={video.alt ?? ''} draggable={false} sx={fill} />
        )}
        {playing && (
          // `controls` is the browser's player, which is also its full screen,
          // its volume and its scrubbing: a file this one holds whole seeks
          // without anything of ours.
          <Box component="video" className="video-player" src={url} controls autoPlay playsInline poster={poster.url ?? undefined} sx={{ ...fill, objectFit: 'contain', bgcolor: '#000' }} />
        )}
        {pressable && phase === 'idle' && (
          <ButtonBase className="video-play" onClick={start} aria-label={t('video.play')} sx={centred}>
            <PlayCircleIcon sx={{ fontSize: 64, color: 'rgba(255, 255, 255, 0.85)', filter: 'drop-shadow(0 1px 3px rgba(0, 0, 0, 0.5))' }} />
          </ButtonBase>
        )}
        {pressable && phase === 'loading' && (
          // Not a button any more: it was pressed, and the ring is how far that
          // press has got. Indeterminate until the first segment lands, because
          // before that there is nothing to be a fraction of.
          <Box className="video-loading" sx={centred}>
            <CircularProgress
              variant={ms > 0 ? 'determinate' : 'indeterminate'}
              value={Math.min(100, Math.round((ms / video.ms) * 100))}
              size={56}
              sx={{ color: 'rgba(255, 255, 255, 0.85)' }}
            />
          </Box>
        )}
        {!hidden && !playing && (
          <Badge sx={{ right: 8 }}>
            {phase === 'loading'
              ? t('video.readyOf', { ready: fmt.duration(ms), length: fmt.duration(video.ms) })
              : t('video.sizeAndLength', { size: fmt.size(video.total), length: fmt.duration(video.ms) })}
          </Badge>
        )}
        {video.alt && !hidden && !playing && <Badge sx={{ left: 8 }}>{t('images.alt')}</Badge>}
        {hidden && <SensitiveCover onShow={() => setRevealed(true)} />}
      </Box>
      {/* A video that cannot be completed says how far it got and goes on
          trying, rather than parking somebody on a spinner (§7.4). An
          unplayable one offers nothing: the bytes match what the author
          signed, so no peer has a better copy (§4.5). */}
      {phase === 'unplayable' && (
        <Typography className="video-unplayable" variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t('video.unplayable')}
        </Typography>
      )}
      {waiting && !hidden && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
          <Typography className="video-waiting" variant="body2" color="text.secondary">
            {t('video.waiting')}
          </Typography>
          <Button size="small" onClick={retry} sx={{ minWidth: 0, py: 0, px: 1 }}>
            {t('common.retry')}
          </Button>
        </Box>
      )}
    </Box>
  );
}
