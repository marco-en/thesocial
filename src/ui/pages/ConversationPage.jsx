// #/messages/<id>: one conversation.
//
// While it is open, the other person's log is asked for from every connected
// peer (Rooms#converse) — but their room is not joined, because joining
// `author:X` would tell the trackers that an IP which does not follow X
// publicly is very interested in X (docs/MESSAGING.md §3.1).
//
// What the interface has to be honest about here: a message sent when nobody
// who holds our log is reachable has not gone anywhere yet, and a person with
// no published profile cannot be written to at all.
//
// What it no longer says: which envelope the next message uses, and when a
// session was set up again (§13, §14). Both are still decided and recorded
// per conversation — `encryption`, `legacy` and `resetAt` are on the
// conversation — but neither is something a reader can act on, so neither is
// on screen.
//
// Messages read newest-first and a page at a time (`MessageList`).

import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { useMe, useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useChats, useConversation } from '../state/chats.jsx';
import { useT } from '../i18n/index.jsx';
import { UserAvatar } from '../components/UserAvatar.jsx';
import { DisplayName, ShortId } from '../components/people.jsx';
import { ChatComposer, MessageList } from '../components/chat.jsx';

export function ConversationPage({ partner }) {
  const t = useT();
  const me = useMe();
  const { chats } = useServices();
  const views = useViews();
  const { scanning } = useChats();
  const { messages, state } = useConversation(partner);
  const name = views.nameOf(partner);
  const canWrite = chats.canWriteTo(partner);
  // Who is in this conversation, for the `@` completion: one person, and
  // `useMemo` only so that the list it is handed does not change identity on
  // every render.
  const people = useMemo(() => [partner], [partner]);

  // Opening a conversation reads it. Done on every change, not only on mount,
  // so a message arriving while it is on screen does not leave a badge behind.
  useEffect(() => {
    chats.markRead(partner);
  }, [chats, partner, messages.length]);

  return (
    <Stack spacing={1.5} className="conversation-page" data-partner={partner}>
      <Header partner={partner} name={name} />
      {state === 'request' && <RequestBanner partner={partner} />}
      {state === 'declined' && (
        <Alert severity="info" className="declined">
          {t('messages.declinedNote')}
        </Alert>
      )}
      {!canWrite && (
        <Alert severity="warning" className="no-key">
          {t('messages.noKeyNote')}
        </Alert>
      )}
      <MessageList
        key={partner}
        messages={messages}
        emptyText={t(scanning ? 'messages.reading' : partner === me ? 'messages.notesEmpty' : 'messages.conversationEmpty')}
      />
      {/* The person on the other side heads the `@` list, as the people in a
          thread do in a post (docs/NOTIFICATIONS.md §3.4). */}
      <ChatComposer target={partner} people={people} disabled={!canWrite} />
    </Stack>
  );
}

function Header({ partner, name }) {
  const t = useT();
  const me = useMe();
  return (
    <Card className="card conversation-head">
      <CardContent sx={{ py: 1.5 }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <IconButton component={RouterLink} to="/messages" aria-label={t('common.back')} size="small" className="back" sx={{ ml: -1 }}>
            <ArrowBackIcon />
          </IconButton>
          <Box component={RouterLink} to={`/u/${partner}`} tabIndex={-1} sx={{ textDecoration: 'none', display: 'flex' }}>
            <UserAvatar id={partner} name={name} />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h2" component="h1" sx={{ mb: 0 }}>
              {partner === me ? t('messages.notesToSelf') : <DisplayName name={name} />}
            </Typography>
            <ShortId id={partner} />
          </Box>
          <ConversationMenu partner={partner} />
        </Stack>
      </CardContent>
    </Card>
  );
}

function ConversationMenu({ partner }) {
  const t = useT();
  const { chats } = useServices();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState(null);
  const [confirming, setConfirming] = useState(false);

  const forget = async () => {
    setConfirming(false);
    await chats.forget(partner);
    navigate('/messages');
  };

  return (
    <>
      <IconButton aria-label={t('messages.more')} className="conversation-menu" onClick={(event) => setAnchor(event.currentTarget)}>
        <MoreVertIcon />
      </IconButton>
      <Menu open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)}>
        <MenuItem component={RouterLink} to={`/u/${partner}`} onClick={() => setAnchor(null)}>
          {t('messages.viewProfile')}
        </MenuItem>
        <MenuItem
          className="forget"
          onClick={() => {
            setAnchor(null);
            setConfirming(true);
          }}
        >
          {t('messages.forget')}
        </MenuItem>
      </Menu>
      <Dialog open={confirming} onClose={() => setConfirming(false)} className="forget-dialog">
        <DialogTitle>{t('messages.forgetTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('messages.forgetText')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
          <Button onClick={forget} color="error" variant="contained" className="forget-confirm">
            {t('messages.forget')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/**
 * A first message from someone you do not follow. Nothing is fetched for it
 * beyond the text, and neither answer tells the sender anything: declining is
 * local, so there is no "message not delivered" for them to read.
 */
function RequestBanner({ partner }) {
  const t = useT();
  const { chats } = useServices();
  return (
    <Alert
      severity="info"
      className="request-banner"
      action={
        <Stack direction="row" spacing={1}>
          <Button size="small" className="decline" onClick={() => chats.decline(partner)}>
            {t('messages.decline')}
          </Button>
          <Button size="small" variant="contained" className="accept" onClick={() => chats.accept(partner)}>
            {t('messages.accept')}
          </Button>
        </Stack>
      }
    >
      {t('messages.requestNote')}
    </Alert>
  );
}
