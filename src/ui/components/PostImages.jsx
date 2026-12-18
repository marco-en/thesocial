// The images of a post (DESIGN.md §4.1): a tiled grid with one layout per
// image count, and the full-screen viewer behind it.
//
//   1 image   its own shape, clamped between 3:4 and 2:1
//   2 images  side by side         } in a 16:9 box, each tile
//   3 images  one tall, two stacked } centre-cropped
//   4 images  2 x 2                 }
//
// Space is reserved from the post's width and height, and the blurred
// placeholder fills each tile until the image arrives, so the feed never
// jumps. Images load when the post comes near the screen; a sensitive post
// loads nothing until someone taps "Show".
//
// `Badge` and `SensitiveCover` are the overlay vocabulary of a media tile, and
// PostVideo.jsx (DESIGN.md §4.5) shows the same two things over a poster.

import { lazy, Suspense, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import { useServices } from '../state/services.jsx';
import { useBlobUrls, useNearScreen, thumbUrl } from '../state/media.js';
import { useT } from '../i18n/index.jsx';

const ImageViewer = lazy(() => import('./ImageViewer.jsx'));

const GAP = '2px';
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function gridFor(count) {
  if (count === 1) return {};
  return {
    display: 'grid',
    gap: GAP,
    gridTemplateColumns: '1fr 1fr',
    gridTemplateRows: count === 2 ? '1fr' : '1fr 1fr',
    aspectRatio: '16 / 9',
  };
}

export function PostImages({ images, sensitive = false }) {
  const { media } = useServices();
  const [ref, near] = useNearScreen();
  const [revealed, setRevealed] = useState(!sensitive);
  const [viewing, setViewing] = useState(null); // index of the image open in the viewer
  const sources = useBlobUrls(images, { load: near && revealed });
  const count = images.length;
  const single = count === 1 ? clamp(images[0].width / images[0].height, 3 / 4, 2) : null;

  return (
    <Box
      ref={ref}
      className="post-images"
      data-count={count}
      sx={{
        position: 'relative',
        mt: 1,
        mb: 1,
        borderRadius: 1,
        overflow: 'hidden',
        border: 1,
        borderColor: 'divider',
        bgcolor: 'action.hover',
        ...(single ? { aspectRatio: String(single) } : gridFor(count)),
      }}
    >
      {images.map((image, i) => (
        <Tile
          key={image.hash}
          image={image}
          index={i}
          count={count}
          source={sources[i]}
          hidden={!revealed}
          onOpen={() => setViewing(i)}
          onRetry={() => media.retry(image.hash)}
        />
      ))}
      {!revealed && <SensitiveCover onShow={() => setRevealed(true)} />}
      {viewing !== null && (
        <Suspense fallback={null}>
          <ImageViewer images={images} index={viewing} onClose={() => setViewing(null)} />
        </Suspense>
      )}
    </Box>
  );
}

function Tile({ image, index, count, source, hidden, onOpen, onRetry }) {
  const t = useT();
  const [loaded, setLoaded] = useState(false);
  const label = image.alt ?? (count > 1 ? t('images.imageOf', { n: index + 1, count }) : t('images.image'));
  const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' };
  return (
    <Box className="post-image" sx={{ position: 'relative', minWidth: 0, minHeight: 0, ...(count === 3 && index === 0 ? { gridRow: '1 / span 2' } : {}), ...(count === 1 ? { height: '100%' } : {}) }}>
      <ButtonBase
        onClick={onOpen}
        disabled={hidden}
        aria-label={hidden ? undefined : t('images.open', { label })}
        sx={{ ...fill, display: 'block', overflow: 'hidden' }}
      >
        <Box component="img" src={thumbUrl(image.thumb)} alt="" aria-hidden sx={{ ...fill, filter: `blur(${hidden ? 24 : 12}px)`, transform: 'scale(1.15)' }} />
        {source.url && !hidden && (
          <Box
            component="img"
            src={source.url}
            alt={image.alt ?? ''}
            draggable={false}
            onLoad={() => setLoaded(true)}
            sx={{ ...fill, opacity: loaded ? 1 : 0, transition: 'opacity 200ms' }}
          />
        )}
      </ButtonBase>
      {image.alt && !hidden && <Badge sx={{ left: 8 }}>{t('images.alt')}</Badge>}
      {source.status === 'waiting' && !hidden && (
        <Box sx={{ position: 'absolute', right: 8, bottom: 8, display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Badge sx={{ position: 'static' }}>{t('common.notAvailableYet')}</Badge>
          <Button size="small" variant="contained" color="inherit" onClick={onRetry} sx={{ minWidth: 0, py: 0, px: 1, fontSize: '0.75rem', color: 'text.primary' }}>
            {t('common.retry')}
          </Button>
        </Box>
      )}
    </Box>
  );
}

/** A caption over a media tile: small, dark, never in the way of a press. */
export function Badge({ children, sx }) {
  return (
    <Typography
      component="span"
      sx={{
        position: 'absolute',
        bottom: 8,
        px: 0.75,
        borderRadius: 0.5,
        bgcolor: 'rgba(0, 0, 0, 0.65)',
        color: '#fff',
        fontSize: '0.7rem',
        fontWeight: 700,
        lineHeight: 1.7,
        pointerEvents: 'none',
        ...sx,
      }}
    >
      {children}
    </Typography>
  );
}

/** What a sensitive post shows instead of its media, until someone asks. */
export function SensitiveCover({ onShow }) {
  const t = useT();
  return (
    <Box
      className="sensitive-cover"
      sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1, bgcolor: 'rgba(0, 0, 0, 0.35)', color: '#fff', textAlign: 'center', p: 2 }}
    >
      <VisibilityOffIcon />
      <Typography sx={{ fontWeight: 650 }}>{t('images.sensitive')}</Typography>
      <Button variant="contained" color="inherit" onClick={onShow} sx={{ color: 'text.primary' }}>
        {t('common.show')}
      </Button>
    </Box>
  );
}
