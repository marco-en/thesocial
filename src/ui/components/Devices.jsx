// Your devices (DESIGN.md §3.2): the Devices card of your profile, the dialog
// in which the main device adds one, and the one in which a new browser links
// itself to an existing identity (offered by the welcome form).

import { useEffect, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { LIMITS } from '../../core/feed.js';
import { inFreenetContainer } from '../../core/freenet-container.js';
import { canReachNode } from '../../net/freenet-node.js';
import { CODE_LENGTH, PairingError, formatPairingCode, isLinkCode, normalizePairingCode } from '../../net/pairing.js';
import { deviceNameFrom } from '../lib/format.js';
import { reloadTo, takeNote } from '../lib/handover.js';
import { useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useToast } from '../state/toast.jsx';
import { useDeviceRole } from '../state/devices.js';
import { useI18n, useT } from '../i18n/index.jsx';
import { errorMessage } from '../i18n/errors.js';
import { CodeBox, CopyButton, Section } from './common.jsx';
import { monoFamily } from '../theme.js';

/** A PairingError is translated by its code; anything else keeps its own words. */
const reasonOf = (t, err, key) =>
  err instanceof PairingError ? errorMessage(t, err) : t(key, { reason: String(err?.message ?? err) });

/** Set before the reload that follows linking, so the linked page can say it worked. */
const linkedKey = (profileName) => `wisp/linked/${profileName}`;

/** The Devices card of #/me. */
export function DevicesSection() {
  const { t, fmt } = useI18n();
  const { identity, profileName } = useServices();
  const views = useViews();
  const toast = useToast();
  const role = useDeviceRole();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null); // a device

  useEffect(() => {
    if (!takeNote(linkedKey(profileName))) return;
    toast(t('devices.thisBrowserLinked'), 'success');
  }, [profileName, toast]);

  const devices = views.devicesOf(identity.id).filter((d) => d.active);
  const rows = [
    { key: identity.id, name: t('devices.mainDevice'), detail: t('devices.holdsMainKey'), self: identity.isRoot },
    ...devices.map((d) => ({
      ...d,
      detail: d.since ? t('devices.addedOn', { date: fmt.date(d.since) }) : null,
      self: d.key === identity.author,
      removable: role === 'main',
    })),
  ];

  return (
    <Section title={t('devices.title')} className="devices">
      {role === 'removed' ? (
        <Alert severity="error" className="device-removed" sx={{ mb: 2 }}>
          {t('devices.removedWarning')}
        </Alert>
      ) : (
        <Typography sx={{ mb: 1.5 }}>{t(role === 'main' ? 'devices.mainIntro' : 'devices.linkedIntro')}</Typography>
      )}
      <Stack component="ul" className="device-list" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mb: role === 'main' ? 2 : 0 }}>
        {rows.map((row) => (
          <Stack component="li" key={row.key} direction="row" spacing={1.5} className="device" data-key={row.key} sx={{ alignItems: 'center' }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography className="device-name" noWrap>
                {row.name}
                {row.self && <Chip label={t('devices.thisDevice')} size="small" sx={{ ml: 1 }} />}
              </Typography>
              {row.detail && (
                <Typography variant="body2" color="text.secondary">
                  {row.detail}
                </Typography>
              )}
            </Box>
            {row.removable && (
              <Button size="small" color="error" className="device-remove" onClick={() => setRemoving(row)}>
                {t('common.remove')}
              </Button>
            )}
          </Stack>
        ))}
      </Stack>
      {role === 'main' && (
        <Button variant="contained" className="device-add" onClick={() => setAdding(true)}>
          {t('devices.add')}
        </Button>
      )}
      {adding && <AddDeviceDialog onClose={() => setAdding(false)} />}
      {removing && <RemoveDeviceDialog device={removing} onClose={() => setRemoving(null)} />}
    </Section>
  );
}

/**
 * Main device: take what the new device is showing, and link it.
 *
 * One field for both kinds of code. A short code is typed and answered in a
 * pairing room; a long one was pasted because the two devices have no room in
 * common, and is answered with a reply code to carry back (pairing.js). The
 * person is not asked which situation they are in — the code says.
 */
function AddDeviceDialog({ onClose }) {
  const { t, rich } = useI18n();
  const { devices } = useServices();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  // Shown under a "no device answered" from a page a node would refuse: the
  // one reason for that silence this page can rule in but not rule out.
  const [freenetHint, setFreenetHint] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [reply, setReply] = useState(null); // the code to carry back, once there is one
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);

  const pasted = isLinkCode(code);

  const linked = (added) => {
    toast(t('devices.nowYours', { name: added.name }), 'success');
    onClose();
  };

  const failed = (err) => {
    if (controller.current?.signal.aborted) return;
    setError(reasonOf(t, err, 'devices.couldNotAdd'));
    // Nothing answered in the room, and this page could not have heard a
    // device on Freenet even if one was calling: a node answers only a page it
    // served itself, so a public origin has no contract door (docs/FREENET.md
    // §12.5). The way through is the long code, which needs no room at all.
    setFreenetHint(err?.code === 'pairing.noAnswer' && !canReachNode());
    setWaiting(false);
  };

  const submit = async (event) => {
    event.preventDefault();
    event.stopPropagation(); // the dialog is a portal: React would bubble this submit to an enclosing form
    if (waiting) return;
    if (!pasted && !normalizePairingCode(code)) return setError(t('devices.badCode', { length: CODE_LENGTH }));
    setError(null);
    setFreenetHint(false);
    setWaiting(true);
    controller.current = new AbortController();
    const signal = controller.current.signal;
    try {
      if (pasted) {
        const answer = await devices.addByLinkCode(code, { signal });
        setReply(answer.code);
        answer.done.then(linked, failed);
      } else {
        linked(await devices.add(code, { signal }));
      }
    } catch (err) {
      failed(err);
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" className="device-add-dialog" slotProps={{ paper: { component: 'form', onSubmit: submit } }}>
      <DialogTitle>{t('devices.addTitle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>{rich('devices.addIntro')}</Typography>
          {!reply && (
            <TextField
              autoFocus
              name="code"
              label={t('devices.codeLabel')}
              helperText={t('devices.codeOrLinkCode')}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={waiting}
              autoComplete="off"
              multiline={pasted}
              maxRows={4}
              slotProps={{
                htmlInput: {
                  spellCheck: false,
                  // A long code is pasted verbatim and is case-sensitive; only
                  // the short one is typed, and only it is upper-cased.
                  style: { fontFamily: monoFamily, ...(pasted ? { fontSize: '0.75rem' } : { textTransform: 'uppercase' }) },
                },
              }}
            />
          )}
          {reply && (
            <Box className="device-add-reply">
              <Typography sx={{ mb: 1 }}>{rich('devices.replyIntro')}</Typography>
              <CodeBox code={reply} />
            </Box>
          )}
          {waiting && (
            <Box className="device-add-waiting">
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {t(reply ? 'devices.waitingForNew' : 'devices.looking')}
              </Typography>
              <LinearProgress />
            </Box>
          )}
          {error && (
            <Alert severity="error" className="device-add-error">
              {error}
            </Alert>
          )}
          {freenetHint && (
            <Alert severity="info" className="device-add-freenet">
              {t('devices.addNotFreenet')}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        {!reply && (
          <Button type="submit" variant="contained" className="device-add-submit" disabled={waiting || !code.trim()}>
            {t(pasted ? 'devices.makeReply' : 'devices.linkDevice')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function RemoveDeviceDialog({ device, onClose }) {
  const t = useT();
  const { devices } = useServices();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      // Removal is three things, not one (docs/MESSAGING.md §12): the `device`
      // message, a new epoch for every group this identity is in, and the
      // sessions with that device dropped. The toast says so when there were
      // groups to re-key, because "it also re-keyed four conversations" is not
      // a detail to leave silent.
      const done = await devices.remove(device.key);
      toast(
        done?.groups
          ? t('devices.removedWithGroups', { name: device.name, count: done.groups })
          : t('devices.removed', { name: device.name }),
        'success',
      );
    } catch (err) {
      toast(reasonOf(t, err, 'devices.couldNotRemove'), 'error');
    }
    onClose();
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" className="device-remove-dialog">
      <DialogTitle>{t('devices.removeTitle', { name: device.name })}</DialogTitle>
      <DialogContent>
        <Typography>{t('devices.removeIntro')}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button variant="contained" color="error" className="device-remove-confirm" onClick={remove} disabled={busy}>
          {t('common.remove')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * New browser: name this device, show a one-time code for the main device to
 * enter, and wait. Once linked, the page reloads as a device of that identity.
 */
export function LinkDeviceDialog({ onClose }) {
  const { t, rich } = useI18n();
  const { devices, profileName } = useServices();
  const [name, setName] = useState(() => deviceNameFrom(navigator.userAgent, t));
  const [linking, setLinking] = useState(null); // { code, done, cancel }
  const [error, setError] = useState(null);
  const current = useRef(null);
  useEffect(() => () => current.current?.cancel(), []);

  const start = (event) => {
    event?.preventDefault();
    event?.stopPropagation(); // the dialog is a portal: React would bubble this submit to an enclosing form
    if (!name.trim()) return;
    setError(null);
    const attempt = devices.link(name.trim());
    current.current = attempt;
    setLinking(attempt);
    attempt.done.then(
      () => {
        current.current = null;
        reloadTo('#/me', linkedKey(profileName));
      },
      (err) => {
        if (current.current !== attempt) return; // cancelled, or replaced by a new code
        current.current = null;
        setLinking(null);
        setError(reasonOf(t, err, 'devices.linkingFailed'));
      },
    );
  };

  const close = () => {
    const attempt = current.current;
    current.current = null;
    attempt?.cancel();
    onClose();
  };

  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" className="link-dialog" slotProps={{ paper: { component: 'form', onSubmit: start } }}>
      <DialogTitle>{t('devices.linkTitle')}</DialogTitle>
      <DialogContent>
        {!linking ? (
          <Stack spacing={2}>
            <Typography>{t('devices.linkIntro')}</Typography>
            <TextField
              autoFocus
              name="device-name"
              label={t('devices.nameLabel')}
              helperText={t('devices.nameHelp')}
              value={name}
              onChange={(event) => setName(event.target.value)}
              slotProps={{ htmlInput: { maxLength: LIMITS.nameLength } }}
            />
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Typography>{rich('devices.codeIntro')}</Typography>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }} useFlexGap>
              <Typography
                className="link-code"
                component="code"
                sx={{ fontFamily: monoFamily, fontSize: { xs: '1.15rem', sm: '1.4rem' }, letterSpacing: '0.06em', userSelect: 'all' }}
              >
                {formatPairingCode(linking.code)}
              </Typography>
              <CopyButton text={formatPairingCode(linking.code)} size="small" />
            </Stack>
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {t('devices.waitingForMain')}
              </Typography>
              <LinearProgress />
            </Box>
            {/*
              The short code only reaches a main device that can join the same
              pairing room. Inside a container that means another copy on
              Freenet, because no node will let the public site in
              (docs/FREENET.md §12.5) — so there the second way is open from
              the start rather than offered after ten minutes of silence.
            */}
            <AcrossNetworks attempt={linking} defaultOpen={inFreenetContainer()} />
          </Stack>
        )}
        {error && (
          <Alert severity="error" className="link-error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{t('common.cancel')}</Button>
        {!linking && (
          <Button type="submit" variant="contained" className="link-start" disabled={!name.trim()}>
            {t(error ? 'devices.showNewCode' : 'devices.showCode')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/**
 * New device: the second way to be found — the person carries the codes.
 *
 * Needed when the two devices share no pairing room and never will: a page on
 * the public site and a page inside a Freenet container, in either direction
 * (docs/FREENET.md §12.5). It is not a different kind of linking, only a
 * different introduction, so it runs alongside the short code on the same
 * pairing and whichever the main device answers is the one that wins.
 *
 * The long code is prepared as soon as the dialog opens, whether or not this
 * section is showing: gathering the candidates for it takes a moment, and a
 * person who opens the section has already decided to wait for something.
 */
function AcrossNetworks({ attempt, defaultOpen }) {
  const { t, rich } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const [code, setCode] = useState(null);
  const [failed, setFailed] = useState(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    attempt.linkCode.then(
      (text) => live && setCode(text),
      (err) => live && setFailed(errorMessage(t, err)),
    );
    return () => {
      live = false;
    };
  }, [open, attempt, t]);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      await attempt.reply(reply);
      // From here the two devices are talking and `done` has the outcome, so
      // this step says only that the answer was taken.
      setAccepted(true);
    } catch (err) {
      setError(errorMessage(t, err));
      setSending(false);
    }
  };

  if (!open) {
    return (
      <Button size="small" className="link-across-open" onClick={() => setOpen(true)} sx={{ alignSelf: 'flex-start' }}>
        {t('devices.acrossOpen')}
      </Button>
    );
  }

  return (
    <Stack spacing={1.5} className="link-across">
      <Typography variant="body2" color="text.secondary">
        {t('devices.acrossIntro')}
      </Typography>
      {failed ? (
        <Alert severity="error" className="link-across-failed">
          {failed}
        </Alert>
      ) : !code ? (
        <Typography variant="body2" color="text.secondary">
          {t('devices.acrossPreparing')}
        </Typography>
      ) : (
        <>
          <Typography variant="body2">{rich('devices.acrossStep1')}</Typography>
          <CodeBox code={code} />
          <Typography variant="body2">{t('devices.acrossStep2')}</Typography>
          <TextField
            name="link-reply"
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            placeholder={t('devices.acrossReplyPlaceholder')}
            disabled={accepted}
            multiline
            minRows={2}
            fullWidth
            size="small"
            slotProps={{ htmlInput: { spellCheck: false } }}
          />
          {!accepted && (
            <Button
              variant="outlined"
              className="link-across-send"
              disabled={sending || !reply.trim()}
              onClick={send}
              sx={{ alignSelf: 'flex-start' }}
            >
              {t('devices.acrossConnect')}
            </Button>
          )}
          {error && (
            <Alert severity="error" className="link-across-error">
              {error}
            </Alert>
          )}
        </>
      )}
    </Stack>
  );
}
