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
import { CODE_LENGTH, PairingError, formatPairingCode, normalizePairingCode } from '../../net/pairing.js';
import { deviceNameFrom } from '../lib/format.js';
import { reloadTo, takeNote } from '../lib/handover.js';
import { useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useToast } from '../state/toast.jsx';
import { useDeviceRole } from '../state/devices.js';
import { useI18n, useT } from '../i18n/index.jsx';
import { errorMessage } from '../i18n/errors.js';
import { CopyButton, Section } from './common.jsx';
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

/** Main device: enter the code a new device shows, and link it. */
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
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);

  const submit = async (event) => {
    event.preventDefault();
    event.stopPropagation(); // the dialog is a portal: React would bubble this submit to an enclosing form
    if (waiting) return;
    if (!normalizePairingCode(code)) return setError(t('devices.badCode', { length: CODE_LENGTH }));
    setError(null);
    setFreenetHint(false);
    setWaiting(true);
    controller.current = new AbortController();
    try {
      const added = await devices.add(code, { signal: controller.current.signal });
      toast(t('devices.nowYours', { name: added.name }), 'success');
      onClose();
    } catch (err) {
      if (controller.current?.signal.aborted) return;
      setError(reasonOf(t, err, 'devices.couldNotAdd'));
      // Nothing answered, and this page could not have heard a device on
      // Freenet even if one was calling: a node answers only a page it served
      // itself, so a public origin has no contract door (docs/FREENET.md
      // §12.5). Said here rather than in the error, because the error is also
      // the right one for a mistyped code.
      setFreenetHint(err?.code === 'pairing.noAnswer' && !canReachNode());
      setWaiting(false);
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" className="device-add-dialog" slotProps={{ paper: { component: 'form', onSubmit: submit } }}>
      <DialogTitle>{t('devices.addTitle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>{rich('devices.addIntro')}</Typography>
          <TextField
            autoFocus
            name="code"
            label={t('devices.codeLabel')}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            disabled={waiting}
            autoComplete="off"
            slotProps={{ htmlInput: { spellCheck: false, style: { fontFamily: monoFamily, textTransform: 'uppercase' } } }}
          />
          {waiting && (
            <Box className="device-add-waiting">
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {t('devices.looking')}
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
        <Button type="submit" variant="contained" className="device-add-submit" disabled={waiting || !code.trim()}>
          {t('devices.linkDevice')}
        </Button>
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
            {/*
              In a container this code is only ever called into a contract
              room, so the main device has to have a contract door too — which
              a page served from the internet cannot have, whatever node the
              reader is running (docs/FREENET.md §12.5, §12.8). Said while the
              code is on screen rather than after the ten-minute timeout: the
              wait would end in "no device answered", which is true and useless
              when no device could have answered.
            */}
            {inFreenetContainer() && (
              <Alert severity="info" className="link-freenet">
                {rich('devices.codeInFreenet')}
              </Alert>
            )}
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {t('devices.waitingForMain')}
              </Typography>
              <LinearProgress />
            </Box>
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
