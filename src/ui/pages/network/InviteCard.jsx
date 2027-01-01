// Invite codes: connect two browsers by swapping codes, with no server at all.
//
// The flow is a small state machine kept outside the component, so an invite
// in progress survives a visit to another section:
//   idle → creating → offer (show code, paste reply) → peer open/closed
//   idle → accepting (paste invite) → reply (show reply code) → peer open/closed

import { useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useServices } from '../../state/services.jsx';
import { useEmitterVersion } from '../../state/useEmitter.js';
import { usePersistentState } from '../../state/usePersistentState.js';
import { useT } from '../../i18n/index.jsx';
import { CodeBox, Section } from '../../components/common.jsx';

const IDLE = { stage: 'idle' };

export function InviteCard() {
  const t = useT();
  const [flow, setFlow] = usePersistentState('invite', IDLE);
  return (
    <Section title={t('network.invite')} className="invite-card">
      <Typography color="text.secondary" sx={{ mb: 1.5 }}>
        {t('network.inviteDesc')}
      </Typography>
      <InviteFlow flow={flow} setFlow={setFlow} />
    </Section>
  );
}

function InviteFlow({ flow, setFlow }) {
  const t = useT();
  const { network } = useServices();
  const reset = () => setFlow(IDLE);

  const create = async () => {
    setFlow({ stage: 'creating' });
    try {
      setFlow({ stage: 'offer', invite: await network.createInvite() });
    } catch (err) {
      // Kept as a reason rather than a sentence, so it is still translated if
      // the language changes while this card is on screen.
      setFlow({ stage: 'failed', reason: String(err?.message ?? err) });
    }
  };

  switch (flow.stage) {
    case 'creating':
      return <Typography color="text.secondary">{t('network.creatingInvite')}</Typography>;
    case 'offer':
      return <OfferStep invite={flow.invite} onDone={reset} />;
    case 'accepting':
      return <AcceptStep onReply={(reply) => setFlow({ stage: 'reply', ...reply })} onCancel={reset} />;
    case 'reply':
      return <ReplyStep code={flow.code} peer={flow.peer} onDone={reset} />;
    case 'failed':
      return (
        <Stack spacing={1.5} sx={{ alignItems: 'flex-start' }}>
          <Alert severity="error" className="invite-status error">
            {t('network.inviteFailed', { reason: flow.reason })}
          </Alert>
          <Button variant="outlined" onClick={reset}>
            {t('common.back')}
          </Button>
        </Stack>
      );
    default:
      return (
        <Stack direction="row" spacing={1}>
          <Button variant="contained" className="invite-create" onClick={create}>
            {t('network.createInvite')}
          </Button>
          <Button variant="outlined" className="invite-have" onClick={() => setFlow({ stage: 'accepting' })}>
            {t('network.haveInvite')}
          </Button>
        </Stack>
      );
  }
}

/** The inviter: show the invite code, then take the reply code. */
function OfferStep({ invite, onDone }) {
  const t = useT();
  const [reply, setReply] = useState('');
  const [error, setError] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const peerState = usePeerState(invite.peer);

  const connect = async () => {
    setConnecting(true);
    setError(null);
    try {
      await invite.complete(reply);
    } catch (err) {
      setError(err.message);
      setConnecting(false);
    }
  };

  return (
    <Stack spacing={2}>
      <Step number={1} text={t('network.sendInvite')}>
        <CodeBox code={invite.code} />
      </Step>
      <Step number={2} text={t('network.pasteTheirReply')}>
        <TextField
          name="reply"
          value={reply}
          onChange={(event) => setReply(event.target.value)}
          placeholder={t('network.theirReplyPlaceholder')}
          multiline
          minRows={3}
          fullWidth
          size="small"
          slotProps={{ htmlInput: { spellCheck: false } }}
        />
      </Step>
      <PeerOutcome
        state={peerState}
        onDone={onDone}
        pending={connecting ? t('network.connecting') : error}
        pendingError={!connecting && !!error}
      >
        <Button variant="contained" className="invite-connect" disabled={connecting || !reply.trim()} onClick={connect}>
          {t('network.connect')}
        </Button>
        <Button
          variant="outlined"
          onClick={() => {
            invite.cancel();
            onDone();
          }}
        >
          {t('common.cancel')}
        </Button>
      </PeerOutcome>
    </Stack>
  );
}

/** The invited person: paste the invite code to get a reply code. */
function AcceptStep({ onReply, onCancel }) {
  const t = useT();
  const { network } = useServices();
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      onReply(await network.acceptInvite(code));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Stack spacing={1.5}>
      <Typography>{t('network.pasteInvite')}</Typography>
      <TextField
        name="invite"
        value={code}
        onChange={(event) => setCode(event.target.value)}
        placeholder={t('network.invitePlaceholder')}
        multiline
        minRows={3}
        fullWidth
        size="small"
        slotProps={{ htmlInput: { spellCheck: false } }}
      />
      <Stack direction="row" spacing={1}>
        <Button variant="contained" className="invite-reply" disabled={busy || !code.trim()} onClick={accept}>
          {t('network.createReplyCode')}
        </Button>
        <Button variant="outlined" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </Stack>
      {error && (
        <Alert severity="error" className="invite-status error">
          {error}
        </Alert>
      )}
    </Stack>
  );
}

/** The invited person: send the reply code back and wait. */
function ReplyStep({ code, peer, onDone }) {
  const t = useT();
  const peerState = usePeerState(peer);
  return (
    <Stack spacing={1.5}>
      <Typography>{t('network.sendReplyCode')}</Typography>
      <CodeBox code={code} />
      <PeerOutcome state={peerState} onDone={onDone} pending={t('network.waitingForPaste')}>
        <Button
          variant="outlined"
          onClick={() => {
            peer.close();
            onDone();
          }}
        >
          {t('common.cancel')}
        </Button>
      </PeerOutcome>
    </Stack>
  );
}

/** Actions while the connection is pending; the result once it opened or failed. */
function PeerOutcome({ state, onDone, pending, pendingError = false, children }) {
  const t = useT();
  if (state === 'open') {
    return (
      <Stack spacing={1.5} sx={{ alignItems: 'flex-start' }}>
        <Alert severity="success" className="invite-status ok">
          {t('network.connected')}
        </Alert>
        <Button variant="contained" onClick={onDone}>
          {t('common.done')}
        </Button>
      </Stack>
    );
  }
  if (state === 'closed') {
    return (
      <Stack spacing={1.5} sx={{ alignItems: 'flex-start' }}>
        <Alert severity="error" className="invite-status error">
          {t('network.connectionFailed')}
        </Alert>
        <Button variant="outlined" onClick={onDone}>
          {t('common.startOver')}
        </Button>
      </Stack>
    );
  }
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1}>
        {children}
      </Stack>
      {pending && (
        <Typography className={pendingError ? 'invite-status error' : 'invite-status'} color={pendingError ? 'error' : 'text.secondary'}>
          {pending}
        </Typography>
      )}
    </Stack>
  );
}

function Step({ number, text, children }) {
  const t = useT();
  return (
    <Stack spacing={0.75}>
      <Typography>
        <strong>{t('network.step', { number })}</strong> {text}
      </Typography>
      {children}
    </Stack>
  );
}

/** 'connecting' | 'open' | 'closed', kept current. */
function usePeerState(peer) {
  useEmitterVersion(peer, ['open', 'close']);
  return peer.state;
}
