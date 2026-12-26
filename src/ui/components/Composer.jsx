// The form for writing: a new post, a reply, or a quote rewisp (DESIGN.md
// §4.2, §4.3). The same component in all three; what changes is the message it
// publishes, the draft it keeps, and what it shows above the text.
//
// Typing `@` offers the people this device knows of and writes the person
// picked into the post's `mentions` (docs/NOTIFICATIONS.md §3.4). What the
// draft remembers is who was picked, never where: the offsets are worked out
// once, from the text as it finally stands, when the post is published.
//
// Images come from the attach button, a paste, or a drop on the form. Each is
// resized and re-encoded on this device (src/ui/lib/images.js) before it can
// be posted; the original file never leaves it. The text and the attached
// images are kept per draft while you visit other sections, or close the
// dialog.
//
// A video is the same bargain and a longer one (§4.5, §4.6). It arrives the
// same three ways, or from the camera, and it is re-encoded here too — which
// for video takes minutes rather than a moment, so it has a progress bar and a
// cancel button, and its draft survives leaving the section. A post carries
// **either** pictures **or** one video, never both: four videos in a card is a
// layout problem, a bandwidth problem, and an autoplay pattern this project
// exists not to adopt.

import { useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { LIMITS, MAX_MESSAGE_BYTES } from '../../core/feed.js';
import { canonicalize, randomId, utf8 } from '../../core/encoding.js';
import { imagesOf } from '../../core/images.js';
import { videoOf } from '../../core/videos.js';
import { useMe, useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { usePublish } from '../state/actions.js';
import { useToast } from '../state/toast.jsx';
import { usePersistentState } from '../state/usePersistentState.js';
import { draftImages, useDraftImages } from '../state/draftImages.js';
import { draftVideo, useDraftVideo } from '../state/draftVideo.js';
import { useI18n, useT } from '../i18n/index.jsx';
import { errorMessage, imageMessage } from '../i18n/errors.js';
import { imageEntry, preparedBytes, prepareImage } from '../lib/images.js';
import { prepareVideo, preparedVideoBytes, videoEntry } from '../lib/videos.js';
import { canUseCamera, recordingSupport } from '../lib/video-record.js';
import { resolveMentions } from '../lib/mentions.js';
import { MentionComplete, useMentionComplete } from './MentionComplete.jsx';
import { QuoteCard, refOf } from './thread.jsx';
import { VideoRecorder } from './VideoRecorder.jsx';

const COUNTER_FROM = 500; // show characters left once fewer than this remain
const EMPTY_PICKED = [];
const EMPTY_CHAIN = [];
const ENVELOPE_BYTES = 400; // author, seq, prev, ts, type and signature around the body

// What the form shows for a post, a reply and a quote rewisp, by message key.
const KINDS = {
  post: { label: 'composer.newPost', placeholder: 'composer.postPlaceholder', submit: 'composer.post' },
  reply: { label: 'composer.reply', placeholder: 'composer.replyPlaceholder', submit: 'composer.reply' },
  quote: { label: 'composer.quote', placeholder: 'composer.quotePlaceholder', submit: 'composer.rewisp' },
};

/**
 * Bytes of your own media in your own posts, replies included: this is about
 * the device, not the feed.
 *
 * Every version of every image, and for a video the manifest, the poster and
 * every segment — the whole of what it costs. Your own videos are the class
 * nothing evicts, so they are also what can push the store past its ceiling
 * (DESIGN.md §9), which makes this the one number that says so before it does.
 */
function useOwnMediaBytes() {
  const me = useMe();
  const views = useViews();
  return useMemo(() => {
    let total = 0;
    for (const entry of [...views.postsBy(me), ...views.repliesBy(me)]) {
      for (const image of imagesOf(entry.msg)) total += image.bytes + (image.zoom?.bytes ?? 0);
      const video = videoOf(entry.msg);
      if (video) total += video.total + video.bytes + video.poster.bytes;
    }
    return total;
  }, [views, me]);
}

/**
 * @param {object}   [options]
 * @param {object}   [options.replyTo]   the entry being answered: publishes a reply
 * @param {object}   [options.quote]     the entry to carry along: publishes a quote rewisp
 * @param {Function} [options.onDone]    called once something was published
 * @param {boolean}  [options.embedded]  inside a card or dialog of its own: no card here
 * @param {boolean}  [options.focus]     take the caret on mount: for a dialog, which was asked for
 */
export function Composer({ replyTo = null, quote = null, onDone, embedded = false, focus = false }) {
  const { t, fmt } = useI18n();
  const { blobs } = useServices();
  const views = useViews();
  const publish = usePublish();
  const toast = useToast();
  const kind = replyTo ? 'reply' : quote ? 'quote' : 'post';
  const draftKey = replyTo || quote ? `${kind}:${(replyTo ?? quote).id}` : 'post';
  const draft = draftImages(draftKey);
  const videos = draftVideo(draftKey);
  const [text, setText] = usePersistentState(`draft:${draftKey}`, '');
  const [sensitive, setSensitive] = usePersistentState(`draft:sensitive:${draftKey}`, false);
  // Who was named while writing, beside the text and the images (§3.4). Where
  // each name sits in the text is nobody's business until submit.
  const [picked, setPicked] = usePersistentState(`draft:mentions:${draftKey}`, EMPTY_PICKED);
  const items = useDraftImages(draftKey);
  const video = useDraftVideo(draftKey);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [altFor, setAltFor] = useState(null); // id of the image whose description is being edited
  const [altVideo, setAltVideo] = useState(false);
  const [recording, setRecording] = useState(false);
  const fileInput = useRef(null);
  const textInput = useRef(null);
  const ownBytes = useOwnMediaBytes();
  // The people already in what is being answered, the one being answered first:
  // most mentions are written in a reply and name somebody in it (§3.4).
  const chain = useMemo(() => {
    const answered = replyTo ?? quote;
    if (!answered) return EMPTY_CHAIN;
    const above = views.ancestorsOf(answered).reverse().map((entry) => views.authorOf(entry));
    return [...new Set([views.authorOf(answered), ...above])];
  }, [views, replyTo, quote]);
  const mention = useMentionComplete({ text, setText, inputRef: textInput, picked, setPicked, chain });

  const left = LIMITS.postLength - text.length;
  const processing = items.some((item) => item.status === 'processing') || (video !== null && video.status !== 'ready');
  const draftBytes =
    items.reduce((n, item) => n + (item.prepared ? preparedBytes(item.prepared) : 0), 0) +
    (video?.prepared ? preparedVideoBytes(video.prepared) : 0);
  const hasMedia = items.length > 0 || video !== null;
  const canPost = !busy && !processing && (text.trim().length > 0 || hasMedia);
  // Asked once: a browser does not grow a camera or a recorder mid-session.
  const canRecord = useMemo(() => canUseCamera() && recordingSupport().ok, []);

  /**
   * Prepare a clip, from the camera or from a file, and keep it in the draft
   * while it happens (§4.6). The encode is the long part and reports progress;
   * hashing, cutting and the poster are the short one and do not.
   */
  const addVideo = async (produced, { id, controller }) => {
    try {
      if (!videos.update(id, { status: 'preparing', progress: null })) return; // removed while encoding
      const prepared = await prepareVideo(produced);
      if (controller.signal.aborted) return;
      const posterUrl = URL.createObjectURL(new Blob([prepared.poster.bytes], { type: prepared.poster.type }));
      videos.update(id, { status: 'ready', prepared, posterUrl, notes: prepared.notes });
    } catch (err) {
      if (!controller.signal.aborted) {
        videos.clear();
        toast(t('composer.videoFailed', { reason: errorMessage(t, err) }), 'error');
      }
    }
  };

  /** A file the person picked: encoded here, on this device, before it can be posted. */
  const importFile = (file) => {
    const id = randomId(8);
    const controller = new AbortController();
    videos.set({ id, name: file.name || t('composer.unnamedVideo'), status: 'encoding', progress: 0, prepared: null, posterUrl: null, alt: '', notes: [], controller });
    // Loaded here and only here: a device that only ever records never
    // downloads the encoder (§4.6).
    import('../lib/video-import.js')
      .then(({ importVideo }) =>
        importVideo(file, {
          signal: controller.signal,
          onProgress: (fraction) => videos.update(id, { progress: fraction }),
        }),
      )
      .then(
        (produced) => addVideo(produced, { id, controller }),
        (err) => {
          if (controller.signal.aborted || err?.code === 'video.cancelled') return;
          videos.clear();
          toast(t('composer.videoFailed', { reason: errorMessage(t, err) }), 'error');
        },
      );
  };

  const addFiles = (fileList) => {
    const files = [...fileList];
    const clip = files.find((file) => file.type.startsWith('video/'));
    const images = files.filter((file) => file.type.startsWith('image/'));
    // A post carries either pictures or one video (§4.5), so the two are not
    // offered together rather than being refused afterwards.
    if (clip && (images.length || draft.get().length)) {
      toast(t('composer.eitherOr'), 'warning');
    } else if (clip) {
      if (videos.get()) toast(t('composer.oneVideo'), 'warning');
      else importFile(clip);
      return;
    }
    if (images.length && videos.get()) {
      toast(t('composer.eitherOr'), 'warning');
      return;
    }
    if (images.length < files.length && !clip) toast(t('composer.onlyImages'), 'warning');
    const room = LIMITS.images - draft.get().length;
    if (images.length > room) toast(t('composer.upToImages', { count: LIMITS.images }), 'warning');
    for (const file of images.slice(0, Math.max(0, room))) {
      const id = randomId(8);
      draft.add({ id, name: file.name, isGif: file.type === 'image/gif', status: 'processing', prepared: null, previewUrl: null, alt: '' });
      prepareImage(file).then(
        (prepared) => {
          const others = draft.get().filter((item) => item.id !== id);
          if (others.length === draft.get().length) return; // removed while it was encoding
          if (others.some((item) => item.prepared?.display.hash === prepared.display.hash)) {
            draft.remove(id);
            toast(t('composer.alreadyAttached'), 'warning');
            return;
          }
          const previewUrl = URL.createObjectURL(new Blob([prepared.display.bytes], { type: prepared.display.type }));
          draft.update(id, { status: 'ready', prepared, previewUrl });
        },
        (err) => {
          draft.remove(id);
          toast(
            t('composer.imageFailed', {
              name: file.name || t('composer.unnamedImage'),
              reason: imageMessage(t, err),
            }),
            'error',
          );
        },
      );
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!canPost) return;
    const attached = draft.get();
    const body = {};
    const trimmed = text.trim();
    if (trimmed) body.text = trimmed;
    // The offsets, worked out here and only here (§3.4). `isValidBody` refuses
    // anything release 1 would refuse, so this cannot publish a post that forks
    // a reader's log — and a name edited away is simply not in the post.
    if (trimmed && picked.length) {
      const named = resolveMentions(trimmed, picked);
      if (named.length) body.mentions = named;
    }
    const clip = videos.get();
    if (attached.length) {
      body.images = attached.map((item) => imageEntry(item.prepared, item.alt));
      if (sensitive) body.sensitive = true;
    } else if (clip?.status === 'ready') {
      body.video = videoEntry(clip.prepared, clip.alt);
      if (sensitive) body.sensitive = true;
    }
    // Each reference costs about 240 bytes of the 16 KB a message may take
    // (§4.3), so it goes in before the size is checked.
    if (replyTo) body.reply = views.replyRefsTo(replyTo);
    if (quote) body.quote = refOf(quote);
    if (utf8(canonicalize(body)).length + ENVELOPE_BYTES > MAX_MESSAGE_BYTES) {
      toast(t('composer.tooLong'), 'error');
      return;
    }
    setBusy(true);
    try {
      // Blobs first: peers that see the post can fetch its images at once.
      for (const { prepared } of attached) {
        await blobs.put(prepared.display.hash, prepared.display.bytes);
        if (prepared.zoom) await blobs.put(prepared.zoom.hash, prepared.zoom.bytes);
      }
      // The manifest first of all, then the segments and the poster: a peer
      // that has the post can find nothing else about the video without it
      // (§4.5), and `prepared.blobs` is already in that order.
      if (body.video) for (const blob of clip.prepared.blobs) await blobs.put(blob.hash, blob.bytes);
      if (await publish('post', body)) {
        setText('');
        setSensitive(false);
        setPicked(EMPTY_PICKED);
        draft.clear();
        videos.clear();
        onDone?.();
      }
    } catch (err) {
      toast(t(body.video ? 'composer.couldNotSaveVideo' : 'composer.couldNotSaveImages', { reason: err.message }), 'error');
    } finally {
      setBusy(false);
    }
  };

  const onDragOver = (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setDragging(true);
  };
  const onDrop = (event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const altItem = items.find((item) => item.id === altFor);

  const form = (
    <Box
      component="form"
      className={embedded ? 'composer embedded' : 'composer'}
      onSubmit={submit}
      onDragOver={onDragOver}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget) && setDragging(false)}
      onDrop={onDrop}
      sx={dragging ? { outline: 2, outlineColor: 'primary.main', outlineOffset: 2, borderRadius: 1 } : undefined}
    >
      {replyTo && (
        <Typography variant="body2" color="text.secondary" className="replying-to" sx={{ mb: 0.5 }}>
          {t('composer.replyingTo', { name: views.nameOf(views.authorOf(replyTo)) ?? t('composer.them') })}
        </Typography>
      )}
      <Box sx={{ position: 'relative' }}>
        <TextField
          name="text"
          value={text}
          autoFocus={focus}
          inputRef={textInput}
          onChange={(event) => {
            setText(event.target.value);
            mention.update(event.target);
          }}
          onBlur={mention.close}
          onPaste={(event) => {
            const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
            if (!files.length) return;
            event.preventDefault();
            addFiles(files);
          }}
          onKeyDown={(event) => {
            if (mention.onKeyDown(event)) return;
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              event.currentTarget.closest('form').requestSubmit();
            }
          }}
          placeholder={t(KINDS[kind].placeholder)}
          multiline
          minRows={3}
          fullWidth
          variant="standard"
          slotProps={{
            htmlInput: {
              maxLength: LIMITS.postLength,
              'aria-label': t(KINDS[kind].label),
              'aria-expanded': mention.open,
              autoComplete: 'off',
            },
            input: { disableUnderline: true, sx: { fontSize: '1.05rem' } },
          }}
        />
        <MentionComplete state={mention} />
      </Box>
      {quote && <QuoteCard quote={refOf(quote)} />}

      {items.length > 0 && (
        <Box className="draft-images" sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1, mt: 1 }}>
          {items.map((item, i) => (
            <DraftImage key={item.id} draft={draft} item={item} index={i} count={items.length} onAlt={() => setAltFor(item.id)} />
          ))}
        </Box>
      )}
      {items.some((item) => item.isGif) && (
        <Typography variant="caption" color="text.secondary" component="p" className="gif-note" sx={{ mt: 0.5 }}>
          {t('composer.gifNote')}
        </Typography>
      )}
      {video && <DraftVideo draft={videos} item={video} onAlt={() => setAltVideo(true)} />}

      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', borderTop: 1, borderColor: 'divider', pt: 1, mt: 1 }}>
        <Tooltip title={t('composer.addMediaHint')}>
          <span>
            <IconButton
              aria-label={t('composer.addMedia')}
              className="attach"
              onClick={() => fileInput.current.click()}
              disabled={items.length >= LIMITS.images || video !== null}
              sx={{ ml: -1 }}
            >
              <AddPhotoAlternateOutlinedIcon />
            </IconButton>
          </span>
        </Tooltip>
        {canRecord && (
          <Tooltip title={t('composer.recordHintShort')}>
            <span>
              <IconButton
                aria-label={t('composer.record')}
                className="record"
                onClick={() => setRecording(true)}
                disabled={video !== null || items.length > 0}
              >
                <VideocamOutlinedIcon />
              </IconButton>
            </span>
          </Tooltip>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          className="image-input"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = '';
          }}
        />
        {hasMedia && (
          <Button
            size="small"
            className="sensitive-toggle"
            aria-pressed={sensitive}
            color={sensitive ? 'warning' : 'inherit'}
            variant={sensitive ? 'contained' : 'text'}
            startIcon={<VisibilityOffOutlinedIcon />}
            onClick={() => setSensitive(!sensitive)}
            sx={sensitive ? undefined : { color: 'text.secondary' }}
          >
            {t('composer.sensitive')}
          </Button>
        )}
        <Typography variant="caption" color="text.secondary" className="image-total" sx={{ mr: 'auto', display: { xs: 'none', sm: 'block' } }}>
          {ownBytes + draftBytes > 0
            ? t('composer.yourMedia', { size: fmt.size(ownBytes) }) +
              (draftBytes ? ` · ${t('composer.addsThis', { size: fmt.size(draftBytes) })}` : '')
            : t('composer.sendHint')}
        </Typography>
        <Typography variant="body2" color="warning.main" className="counter" sx={{ ml: 'auto' }}>
          {left < COUNTER_FROM ? fmt.number(left) : ''}
        </Typography>
        <Button type="submit" variant="contained" className="submit" disabled={!canPost}>
          {t(processing ? 'composer.preparing' : KINDS[kind].submit)}
        </Button>
      </Stack>
      {altItem && <AltDialog draft={draft} item={altItem} onClose={() => setAltFor(null)} />}
      {altVideo && video?.status === 'ready' && (
        <AltDialog draft={videos} item={{ id: video.id, previewUrl: video.posterUrl, alt: video.alt }} onClose={() => setAltVideo(false)} video />
      )}
      {recording && (
        <VideoRecorder
          onClose={() => setRecording(false)}
          onCaptured={(produced) => {
            setRecording(false);
            const id = randomId(8);
            const controller = new AbortController();
            videos.set({
              id,
              name: t('composer.recordedClip'),
              status: 'preparing',
              progress: null,
              prepared: null,
              posterUrl: null,
              alt: '',
              notes: produced.notes ?? [],
              controller,
            });
            addVideo(produced, { id, controller });
          }}
        />
      )}
    </Box>
  );

  // In a dialog the paper around it is the card already.
  return embedded ? (
    form
  ) : (
    <Card className="card">
      <CardContent>{form}</CardContent>
    </Card>
  );
}

function DraftImage({ draft, item, index, count, onAlt }) {
  const t = useT();
  const label = t('composer.imageLabel', { n: index + 1 });
  const overlay = { bgcolor: 'rgba(0, 0, 0, 0.6)', color: '#fff', '&:hover': { bgcolor: 'rgba(0, 0, 0, 0.8)' } };
  return (
    <Box
      className="draft-image"
      data-status={item.status}
      sx={{ position: 'relative', aspectRatio: '1 / 1', borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', border: 1, borderColor: 'divider' }}
    >
      {item.previewUrl ? (
        <Box component="img" src={item.previewUrl} alt={item.alt || ''} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      ) : (
        <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }} aria-label={t('composer.preparingImage', { label })}>
          <CircularProgress size={24} />
        </Box>
      )}
      <IconButton size="small" aria-label={t('composer.removeImage', { label })} className="remove" onClick={() => draft.remove(item.id)} sx={{ position: 'absolute', top: 4, right: 4, p: 0.25, ...overlay }}>
        <CloseIcon fontSize="small" />
      </IconButton>
      {item.status === 'ready' && (
        <Stack direction="row" sx={{ position: 'absolute', left: 4, right: 4, bottom: 4, alignItems: 'center' }}>
          <Button size="small" className="alt-button" onClick={onAlt} sx={{ minWidth: 0, px: 0.75, py: 0, fontSize: '0.7rem', fontWeight: 700, ...overlay }}>
            {t(item.alt ? 'composer.altSet' : 'composer.altAdd')}
          </Button>
          <Box sx={{ ml: 'auto', display: 'flex', gap: 0.25 }}>
            {index > 0 && (
              <IconButton size="small" aria-label={t('composer.moveEarlier', { label })} onClick={() => draft.move(item.id, -1)} sx={{ p: 0.1, ...overlay }}>
                <ChevronLeftIcon fontSize="small" />
              </IconButton>
            )}
            {index < count - 1 && (
              <IconButton size="small" aria-label={t('composer.moveLater', { label })} onClick={() => draft.move(item.id, 1)} sx={{ p: 0.1, ...overlay }}>
                <ChevronRightIcon fontSize="small" />
              </IconButton>
            )}
          </Box>
        </Stack>
      )}
    </Box>
  );
}

/**
 * The clip attached to this draft, while it is being made and once it is
 * (§4.6). A post carries one, so this is one card rather than a grid: the
 * poster where an image's preview would be, the length and the size from the
 * numbers the post will sign, and — because this is the first thing in the app
 * that takes minutes — a bar and a cancel button that works at any point.
 */
function DraftVideo({ draft, item, onAlt }) {
  const { t, fmt } = useI18n();
  const ready = item.status === 'ready';
  const overlay = { bgcolor: 'rgba(0, 0, 0, 0.6)', color: '#fff', '&:hover': { bgcolor: 'rgba(0, 0, 0, 0.8)' } };
  return (
    <Box
      className="draft-video"
      data-status={item.status}
      sx={{ position: 'relative', mt: 1, borderRadius: 1, overflow: 'hidden', border: 1, borderColor: 'divider', bgcolor: 'action.hover' }}
    >
      {item.posterUrl ? (
        <Box sx={{ position: 'relative' }}>
          <Box component="img" src={item.posterUrl} alt={item.alt || ''} sx={{ display: 'block', width: '100%', maxHeight: 280, objectFit: 'contain', bgcolor: 'common.black' }} />
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
            <PlayArrowRoundedIcon sx={{ fontSize: 56, color: '#fff', filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.6))' }} />
          </Box>
        </Box>
      ) : (
        <Stack spacing={1} sx={{ p: 2 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <CircularProgress size={20} />
            <Typography variant="body2" color="text.secondary" className="video-status">
              {t(item.status === 'encoding' ? 'composer.videoEncoding' : 'composer.videoPreparing', { name: item.name })}
            </Typography>
          </Stack>
          {/* Determinate while the encoder reports, indeterminate where the
              step cannot say — never a bar that sits still and means nothing. */}
          {item.progress === null ? (
            <LinearProgress className="video-progress" />
          ) : (
            <LinearProgress variant="determinate" value={Math.round(item.progress * 100)} className="video-progress" />
          )}
        </Stack>
      )}

      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', p: 1 }}>
        {ready && (
          <Typography variant="caption" color="text.secondary" className="video-size">
            {t('video.sizeAndLength', { size: fmt.size(item.prepared.total), length: fmt.duration(item.prepared.ms) })}
          </Typography>
        )}
        {item.notes?.includes('trimmed') && (
          <Typography variant="caption" color="warning.main" className="video-trimmed">
            {t('composer.videoTrimmed', { seconds: LIMITS.videoMs / 1000 })}
          </Typography>
        )}
        {item.notes?.includes('silent') && (
          <Typography variant="caption" color="warning.main" className="video-silent">
            {t('composer.videoSilent')}
          </Typography>
        )}
        {ready && (
          <Button size="small" className="alt-button" onClick={onAlt} sx={{ ml: 'auto', minWidth: 0, px: 0.75, fontSize: '0.7rem', fontWeight: 700 }}>
            {t(item.alt ? 'composer.altSet' : 'composer.altAdd')}
          </Button>
        )}
      </Stack>

      <IconButton
        size="small"
        aria-label={t(ready ? 'composer.removeVideo' : 'composer.cancelVideo')}
        className="remove"
        onClick={() => draft.clear()}
        sx={{ position: 'absolute', top: 4, right: 4, p: 0.25, ...overlay }}
      >
        <CloseIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

function AltDialog({ draft, item, onClose, video = false }) {
  const { t, fmt } = useI18n();
  const [alt, setAlt] = useState(item.alt);
  const save = (event) => {
    event.preventDefault();
    event.stopPropagation(); // the dialog is a portal: React would bubble this submit to the composer's form

    draft.update(item.id, { alt: alt.trim() });
    onClose();
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" className="alt-dialog" slotProps={{ paper: { component: 'form', onSubmit: save } }}>
      <DialogTitle>{t(video ? 'composer.describeVideo' : 'composer.describeImage')}</DialogTitle>
      <DialogContent>
        {item.previewUrl && (
          <Box component="img" src={item.previewUrl} alt="" sx={{ display: 'block', maxWidth: '100%', maxHeight: 240, mx: 'auto', mb: 2, borderRadius: 1 }} />
        )}
        <TextField
          autoFocus
          name="alt"
          value={alt}
          onChange={(event) => setAlt(event.target.value)}
          placeholder={t(video ? 'composer.altVideoPlaceholder' : 'composer.altPlaceholder')}
          multiline
          minRows={2}
          fullWidth
          helperText={`${fmt.number(alt.length)} / ${fmt.number(LIMITS.altLength)}`}
          slotProps={{ htmlInput: { maxLength: LIMITS.altLength, 'aria-label': t(video ? 'composer.altVideoLabel' : 'composer.altLabel') } }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="submit" variant="contained">
          {t('common.save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * The composer in a dialog: replying to a post from a feed, or passing one on
 * with something of your own (DESIGN.md §4.3). What you are answering is shown
 * above the box, so you can see it while the feed is behind the dialog.
 */
export function ComposerDialog({ replyTo = null, quote = null, onClose }) {
  const t = useT();
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" className="composer-dialog">
      <DialogTitle>{t(replyTo ? 'composer.replyDialogTitle' : 'composer.quoteDialogTitle')}</DialogTitle>
      <DialogContent>
        {replyTo && <QuoteCard quote={refOf(replyTo)} className="parent" />}
        <Composer replyTo={replyTo} quote={quote} onDone={onClose} embedded focus />
      </DialogContent>
    </Dialog>
  );
}
