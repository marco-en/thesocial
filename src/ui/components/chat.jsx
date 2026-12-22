// The pieces a conversation is made of: one message, the list they are read
// in, their attachments, and the form that writes the next one
// (docs/MESSAGING.md, stage A).
//
// Attachments are encrypted (chat.js): what peers hold and serve is
// ciphertext, and the key arrives inside the sealed message. So the blurred
// placeholder — which travels in the payload, not as a blob — is all there is
// to look at until the bytes come, exactly as in a post.
//
// A message may name people, as spans of its own text, exactly as a post does
// (docs/NOTIFICATIONS.md §3.5): the same `@` completion writes them and the
// same renderer reads them, so there is one behaviour to learn in either box.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddPhotoAlternateOutlinedIcon from '@mui/icons-material/AddPhotoAlternateOutlined';
import CloseIcon from '@mui/icons-material/Close';
import SendIcon from '@mui/icons-material/Send';
import { CHAT_LIMITS, encryptImage } from '../../core/chat.js';
import { randomId } from '../../core/encoding.js';
import { useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useAttachmentUrl } from '../state/chats.jsx';
import { useToast } from '../state/toast.jsx';
import { useNearScreen, thumbUrl } from '../state/media.js';
import { useNow } from '../state/useEmitter.js';
import { usePersistentState } from '../state/usePersistentState.js';
import { draftImages, useDraftImages } from '../state/draftImages.js';
import { useI18n, useT } from '../i18n/index.jsx';
import { chatMessage, imageMessage } from '../i18n/errors.js';
import { BOTTOM_NAV_HEIGHT } from '../layout/navigation.jsx';
import { prepareImage } from '../lib/images.js';
import { resolveMentions } from '../lib/mentions.js';
import { EmptyState } from './common.jsx';
import { MentionComplete, useMentionComplete } from './MentionComplete.jsx';
import { RichText } from './RichText.jsx';
import { ShortId } from './people.jsx';

const COUNTER_FROM = 500;
const EMPTY_PICKED = [];
const EMPTY_PEOPLE = [];

/** How many messages a conversation shows at first, and adds per page. */
const PAGE_SIZE = 30;

/**
 * One message: a bubble on the right if we wrote it, on the left if we did not.
 *
 * `inGroup` adds the two things a group needs and a 1:1 does not (§6.3): who
 * wrote it, because a bubble on the left could be any of sixty people, and how
 * many other member devices have read ours — a count rather than a tick, and
 * one that comes out of the clocks the frames carry, never out of a receipt.
 */
export function MessageBubble({ message, inGroup = false }) {
  const { t, fmt } = useI18n();
  const views = useViews();
  const now = useNow();
  const mine = message.outgoing;
  const name = inGroup && !mine ? views.nameOf(message.partner) : null;
  return (
    <Box
      className={mine ? 'dm mine' : 'dm theirs'}
      data-id={message.id}
      // Only in a group, where `partner` is who wrote it. In a 1:1 it is the
      // other person whichever way the message went, which this would misname.
      {...(inGroup ? { 'data-from': message.partner } : {})}
      sx={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start', mt: 0.75 }}
    >
      <Box
        sx={{
          maxWidth: { xs: '85%', sm: '70%' },
          minWidth: 0,
          px: 1.5,
          py: 1,
          borderRadius: 2,
          borderBottomRightRadius: mine ? 0.5 : 2,
          borderBottomLeftRadius: mine ? 2 : 0.5,
          bgcolor: mine ? 'primary.main' : 'action.hover',
          color: mine ? 'primary.contrastText' : 'text.primary',
        }}
      >
        {inGroup && !mine && (
          <Typography
            component={RouterLink}
            to={`/u/${message.partner}`}
            variant="caption"
            className="dm-author"
            sx={{ display: 'block', fontWeight: 700, color: 'text.secondary', textDecoration: 'none', mb: 0.25 }}
          >
            {name || <ShortId id={message.partner} />}
          </Typography>
        )}
        {message.text && (
          <Typography className="dm-text" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {/* The names a message carries are read from the profiles those ids
                publish, never from the text (§3.3), and both links take the
                bubble's own colour, since its background decides what can be
                read on it. */}
            <RichText text={message.text} mentions={message.mentions} inherit />
          </Typography>
        )}
        {message.images.length > 0 && <Attachments images={message.images} />}
        <Typography
          variant="caption"
          className="dm-time"
          title={fmt.dateTime(message.ts)}
          sx={{ display: 'block', mt: 0.25, textAlign: 'end', opacity: 0.7 }}
        >
          {fmt.timeAgo(Math.min(message.ts, message.receivedAt), now)}
          {inGroup && mine && message.delivered > 0 && (
            <Box component="span" className="dm-delivered" sx={{ ml: 0.75 }}>
              {t('groups.delivered', { count: message.delivered })}
            </Box>
          )}
        </Typography>
      </Box>
    </Box>
  );
}

/**
 * A conversation's messages, **newest first**: the last thing said is the
 * first thing read, and scrolling down walks backwards through the history.
 *
 * Only a window of the most recent `pageSize` is in the DOM. A sentinel under
 * the last of them asks for the next page as it comes near the viewport, so a
 * conversation with ten thousand messages opens as fast as one with ten and
 * reading backwards never hits a button. The service hands messages over
 * oldest-first in causal order (chats.js, causal.js); the reversal here is a
 * reading order and nothing else, so the order *within* the window is still
 * the one the clocks imply.
 *
 * The window is state, so a caller that changes conversation must give this a
 * `key`: a new conversation starts at its newest page, not at the page the
 * last one had been scrolled to.
 */
export function MessageList({ messages, inGroup = false, emptyText, pageSize = PAGE_SIZE }) {
  const [limit, setLimit] = useState(pageSize);
  const shown = useMemo(() => messages.slice(Math.max(0, messages.length - limit)).reverse(), [messages, limit]);
  const more = messages.length > shown.length;
  const sentinel = useRef(null);

  // One page per time the sentinel is near: the effect re-runs on every new
  // limit, so a sentinel still in view after a page simply asks again.
  useEffect(() => {
    if (!more) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setLimit((n) => n + pageSize); // no observer: fall back to showing everything, a page per render
      return undefined;
    }
    const element = sentinel.current;
    if (!element) return undefined;
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setLimit((n) => n + pageSize), {
      rootMargin: '600px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [more, limit, pageSize]);

  return (
    <Card className="card thread">
      <CardContent>
        {messages.length === 0 ? (
          <EmptyState>{emptyText}</EmptyState>
        ) : (
          <>
            {shown.map((message) => (
              <MessageBubble key={message.id} message={message} inGroup={inGroup} />
            ))}
            {more && (
              <Box ref={sentinel} className="thread-older" sx={{ display: 'grid', placeItems: 'center', py: 2 }}>
                <CircularProgress size={20} />
              </Box>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** A message's attachments, stacked: each is its own picture, at its own shape. */
function Attachments({ images }) {
  const [ref, near] = useNearScreen();
  return (
    <Stack ref={ref} spacing={0.5} className="dm-images" sx={{ mt: 0.5 }}>
      {images.map((image) => (
        <Attachment key={image.hash} image={image} load={near} />
      ))}
    </Stack>
  );
}

function Attachment({ image, load }) {
  const t = useT();
  const { media } = useServices();
  const { url, status } = useAttachmentUrl(image, { load });
  const [loaded, setLoaded] = useState(false);
  const ratio = Math.min(2, Math.max(0.5, image.width / image.height));
  const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' };
  return (
    <Box
      className="dm-image"
      data-status={status}
      sx={{ position: 'relative', aspectRatio: String(ratio), maxHeight: 320, borderRadius: 1.5, overflow: 'hidden', bgcolor: 'action.hover' }}
    >
      <Box component="img" src={thumbUrl(image.thumb)} alt="" aria-hidden sx={{ ...fill, filter: 'blur(12px)', transform: 'scale(1.15)' }} />
      {url && (
        <ButtonBase
          component="a"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('messages.openImage', { label: image.alt ?? t('images.image') })}
          sx={{ ...fill, display: 'block' }}
        >
          <Box
            component="img"
            src={url}
            alt={image.alt ?? ''}
            draggable={false}
            onLoad={() => setLoaded(true)}
            sx={{ ...fill, opacity: loaded ? 1 : 0, transition: 'opacity 200ms' }}
          />
        </ButtonBase>
      )}
      {status === 'waiting' && (
        <Stack direction="row" spacing={0.5} sx={{ position: 'absolute', right: 8, bottom: 8, alignItems: 'center' }}>
          <Typography component="span" sx={{ px: 0.75, borderRadius: 0.5, bgcolor: 'rgba(0, 0, 0, 0.65)', color: '#fff', fontSize: '0.7rem', fontWeight: 700 }}>
            {t('common.notAvailableYet')}
          </Typography>
          <Button size="small" variant="contained" color="inherit" onClick={() => media.retry(image.hash)} sx={{ minWidth: 0, py: 0, px: 1, fontSize: '0.75rem', color: 'text.primary' }}>
            {t('common.retry')}
          </Button>
        </Stack>
      )}
    </Box>
  );
}

/**
 * The form that writes to a conversation. Images go through the same
 * preparation as a post's (DESIGN.md §4.2) — resized and stripped of their
 * metadata on this device — and are then encrypted, one key each, before
 * anything is stored or sent.
 *
 * `target` is a person or a group id: which of the two it is decides where the
 * keys come from, and that decision belongs to the service (chats.js `send`),
 * not here. The draft is kept per target, so a half-written line survives a
 * reload and does not follow you into another conversation.
 *
 * Typing `@` offers people and writes the one picked into the message's
 * `mentions` (docs/NOTIFICATIONS.md §3.5) — the same component, rules and keys
 * as the post composer's. `people` are the ones already in this conversation,
 * who go to the top of the list: the members of a group, or the person on the
 * other side of a 1:1. As in a post, the draft remembers *who* was picked and
 * never where: the offsets are worked out once, from the text as it finally
 * stands, when the message is sent.
 */
export function ChatComposer({ target, people = EMPTY_PEOPLE, disabled = false }) {
  const { t, fmt } = useI18n();
  const { chats } = useServices();
  const toast = useToast();
  const draftKey = `dm:${target}`;
  const draft = draftImages(draftKey);
  const [text, setText] = usePersistentState(`draft:${draftKey}`, '');
  const [picked, setPicked] = usePersistentState(`draft:mentions:${draftKey}`, EMPTY_PICKED);
  const items = useDraftImages(draftKey);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const textInput = useRef(null);
  const mention = useMentionComplete({
    text,
    setText,
    inputRef: textInput,
    picked,
    setPicked,
    chain: people,
    maxLength: CHAT_LIMITS.textLength,
  });

  const left = CHAT_LIMITS.textLength - text.length;
  const processing = items.some((item) => item.status === 'processing');
  const canSend = !busy && !processing && !disabled && (text.trim().length > 0 || items.length > 0);

  const addFiles = (fileList) => {
    const files = [...fileList];
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (images.length < files.length) toast(t('composer.onlyImages'), 'warning');
    const room = CHAT_LIMITS.images - draft.get().length;
    if (images.length > room) toast(t('composer.upToImages', { count: CHAT_LIMITS.images }), 'warning');
    for (const file of images.slice(0, Math.max(0, room))) {
      const id = randomId(8);
      draft.add({ id, name: file.name, isGif: file.type === 'image/gif', status: 'processing', prepared: null, previewUrl: null, alt: '' });
      prepareImage(file).then(
        (prepared) => {
          if (!draft.get().some((item) => item.id === id)) return; // removed while it was encoding
          const previewUrl = URL.createObjectURL(new Blob([prepared.display.bytes], { type: prepared.display.type }));
          draft.update(id, { status: 'ready', prepared, previewUrl });
        },
        (err) => {
          draft.remove(id);
          toast(t('composer.imageFailed', { name: file.name || t('composer.unnamedImage'), reason: imageMessage(t, err) }), 'error');
        },
      );
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!canSend) return;
    setBusy(true);
    try {
      const attached = draft.get();
      const images = [];
      for (const item of attached) images.push(await encryptImage(item.prepared, item.alt));
      // The offsets, worked out here and only here, against the text the
      // payload will carry — which is the trimmed one (chat.js `payloadOf`).
      // A name the author edited away is simply not in the message.
      const trimmed = text.trim();
      const mentions = trimmed && picked.length ? resolveMentions(trimmed, picked) : [];
      await chats.send(target, { text, images, mentions });
      setText('');
      setPicked(EMPTY_PICKED);
      draft.clear();
      // The message just written is now the first in the list (`MessageList`),
      // which is at the top of the page: somebody who had scrolled back
      // through the history would otherwise see nothing happen. The composer
      // is sticky, so it stays where their hands are.
      window.scrollTo({ top: 0 });
    } catch (err) {
      toast(chatMessage(t, err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box
      component="form"
      className="dm-composer"
      onSubmit={submit}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget) && setDragging(false)}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        setDragging(false);
        addFiles(event.dataTransfer.files);
      }}
      sx={{
        position: 'sticky',
        // On a phone the navigation is a bar fixed to the foot of the
        // viewport, painted above the page: a composer at `bottom: 0` is
        // exactly as tall as that bar and spends the whole conversation
        // hidden behind it. So it stops on top of the bar there, and at the
        // foot of the window on a screen wide enough to have no bar.
        bottom: { xs: `${BOTTOM_NAV_HEIGHT}px`, md: 0 },
        // Above the messages, which slide underneath it as they scroll, and
        // below the navigation and the top bar, which are MUI's `appBar`.
        zIndex: 1,
        pt: 1,
        pb: { xs: 1, md: 0 },
        bgcolor: 'background.default',
        ...(dragging ? { outline: 2, outlineColor: 'primary.main', outlineOffset: 2, borderRadius: 1 } : {}),
      }}
    >
      {items.length > 0 && (
        <Stack direction="row" spacing={1} className="dm-draft-images" sx={{ mb: 1, flexWrap: 'wrap' }}>
          {items.map((item) => (
            <Box
              key={item.id}
              className="draft-image"
              data-status={item.status}
              sx={{ position: 'relative', width: 72, height: 72, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', border: 1, borderColor: 'divider' }}
            >
              {item.previewUrl ? (
                <Box component="img" src={item.previewUrl} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              ) : (
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
                  <CircularProgress size={20} />
                </Box>
              )}
              <IconButton
                size="small"
                className="remove"
                aria-label={t('composer.removeImage', { label: item.name || t('composer.unnamedImage') })}
                onClick={() => draft.remove(item.id)}
                sx={{ position: 'absolute', top: 2, right: 2, p: 0.25, bgcolor: 'rgba(0, 0, 0, 0.6)', color: '#fff', '&:hover': { bgcolor: 'rgba(0, 0, 0, 0.8)' } }}
              >
                <CloseIcon fontSize="small" />
              </IconButton>
            </Box>
          ))}
        </Stack>
      )}
      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-end' }}>
        <Tooltip title={t('composer.addImagesHint')}>
          <span>
            <IconButton
              aria-label={t('composer.addImages')}
              className="attach"
              onClick={() => fileInput.current.click()}
              disabled={disabled || items.length >= CHAT_LIMITS.images}
            >
              <AddPhotoAlternateOutlinedIcon />
            </IconButton>
          </span>
        </Tooltip>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          className="image-input"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = '';
          }}
        />
        <Box sx={{ position: 'relative', flex: 1, minWidth: 0 }}>
          <TextField
            name="text"
            value={text}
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
              // While the popup is open Enter takes the highlighted person; it
              // is a send again as soon as it closes.
              if (mention.onKeyDown(event)) return;
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.closest('form').requestSubmit();
              }
            }}
            placeholder={t(disabled ? 'messages.cannotWrite' : 'messages.placeholder')}
            disabled={disabled}
            multiline
            maxRows={6}
            fullWidth
            size="small"
            slotProps={{
              htmlInput: {
                maxLength: CHAT_LIMITS.textLength,
                'aria-label': t('messages.yourMessage'),
                'aria-expanded': mention.open,
                autoComplete: 'off',
              },
            }}
          />
          <MentionComplete state={mention} above />
        </Box>
        {left < COUNTER_FROM && (
          <Typography variant="body2" color="warning.main" className="counter" sx={{ pb: 1 }}>
            {fmt.number(left)}
          </Typography>
        )}
        <IconButton type="submit" className="send" aria-label={t('messages.send')} color="primary" disabled={!canSend}>
          {busy || processing ? <CircularProgress size={22} /> : <SendIcon />}
        </IconButton>
      </Stack>
    </Box>
  );
}
