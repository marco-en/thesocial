// Backup and restore of your identity (DESIGN.md §3.1): the Backup section of
// your profile, and the restore dialog, also offered by the welcome form.

import { useEffect, useMemo, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { BACKUP_EXTENSION, BackupError, MAX_BACKUP_BYTES, MIN_PASSWORD_LENGTH } from '../../core/backup.js';
import { shortId } from '../../core/views.js';
import { localStore } from '../../core/web-storage.js';
import { reloadTo, takeNote } from '../lib/handover.js';
import { authoredCount, messageCount } from '../../core/devices.js';
import {
  DISMISSED_KEY,
  canInstallToHomeScreen,
  dismissalFor,
  environmentOf,
  isDismissed,
  storageRisk,
} from '../lib/storage-risk.js';
import { useMe, useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useToast } from '../state/toast.jsx';
import { useI18n } from '../i18n/index.jsx';
import { errorMessage } from '../i18n/errors.js';
import { Section } from './common.jsx';

/**
 * What went wrong, in the reader's language: a BackupError says which problem
 * it is and gets translated; anything else is the browser's own words, which
 * only the sentence around them can be.
 */
const reasonOf = (t, err, key) =>
  err instanceof BackupError ? errorMessage(t, err) : t(key, { reason: String(err?.message ?? err) });

/** Set before the reload that follows a restore, so the restored page can say it worked. */
const restoredKey = (profileName) => `wisp/restored/${profileName}`;

/** Hand `bytes` to the browser as a downloaded file. */
function saveFile(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// `wisp-backup-….wisp`, with the old product's name: the extension and the
// file's magic are frozen so that backups people already hold keep opening
// (docs/RENAME.md §4.4), and a `thesocial-backup-….wisp` would only look like a
// mismatch. The interface calls it a backup from The Social in words instead.
function backupFileName(id, ts) {
  const d = new Date(ts);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `wisp-backup-${shortId(id)}-${day}${BACKUP_EXTENSION}`;
}

/**
 * The level dismissed before, or null. Silent where storage is unavailable —
 * and note that the dismissal lives in the storage the warning is about, so a
 * browser that carries out the deletion forgets the dismissal too. That is the
 * right way round: what comes back after a sweep is a first run with nothing
 * left to warn anybody about.
 */
function readDismissal(storage = localStore()) {
  try {
    return storage?.getItem(DISMISSED_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeDismissal(level, storage = localStore()) {
  try {
    storage?.setItem(DISMISSED_KEY, dismissalFor(level));
  } catch {
    // Private browsing, a full quota, a blocked origin: it stays dismissed for
    // this page and comes back on the next one, which is a small price.
  }
}

/**
 * The note for a reader whose browser deletes the app's data on a timer
 * (docs/INSTALL.md §8), shown in the Backup card because that is where one of
 * the two things that help already is, and carrying the other as a sentence
 * because iOS fires no install event and Share → *Add to Home Screen* is
 * unguessable.
 *
 * It is not a banner over the feed and not an error. It appears only for the
 * reader it is true of (lib/storage-risk.js), says what to do in the order
 * that works, and can be waved away.
 */
function StorageRiskNote({ hasOwnData, backupCurrent, onBackup }) {
  const { t } = useI18n();
  const environment = useMemo(() => environmentOf(), []);
  const [dismissed, setDismissed] = useState(readDismissal);
  const level = storageRisk({ ...environment, hasOwnData, backupCurrent });
  if (level === 'none' || isDismissed(level, dismissed)) return null;

  const dismiss = () => {
    setDismissed(level);
    writeDismissal(level);
  };

  return (
    <Alert
      severity={level === 'exposed' ? 'warning' : 'info'}
      className="storage-risk"
      data-level={level}
      closeText={t('common.dismiss')}
      onClose={dismiss}
      slotProps={{ closeButton: { className: 'storage-risk-dismiss' } }}
      sx={{ mb: 2 }}
    >
      <Typography variant="body2" sx={{ mb: 1 }}>
        {t(level === 'exposed' ? 'storage.exposed' : 'storage.covered')}
      </Typography>
      <Typography variant="body2">
        {t(canInstallToHomeScreen(environment.userAgent, environment.maxTouchPoints) ? 'storage.installHomeScreen' : 'storage.installElsewhere')}
      </Typography>
      {level === 'exposed' && (
        <Button size="small" variant="contained" className="storage-risk-backup" onClick={onBackup} sx={{ mt: 1.5 }}>
          {t('backup.download')}
        </Button>
      )}
    </Alert>
  );
}

/** The Backup card of #/me: state of the last backup, download, restore. */
export function BackupSection() {
  const { t, fmt } = useI18n();
  const { backups, store, profileName, identity } = useServices();
  const me = useMe();
  useViews(); // re-render when the log grows, so "out of date" shows
  const toast = useToast();
  const [dialog, setDialog] = useState(null); // 'backup' | 'restore' | null

  useEffect(() => {
    if (!takeNote(restoredKey(profileName))) return;
    toast(t('backup.restored'), 'success');
  }, [profileName, toast]);

  if (!identity.isRoot) {
    return (
      <Section title={t('backup.title')} className="backup">
        <Typography className="backup-status">{t('backup.onMainDevice')}</Typography>
      </Section>
    );
  }

  const last = backups.last;
  // Whether a new backup would hold anything the last one does not. Only what
  // the person wrote is compared: a device publishes and rotates its own
  // messaging keys (docs/MESSAGING.md §4.2), and saying a backup is out of
  // date because of that would be saying it about nothing. A record written
  // before those keys existed has only a total, so that is what it is read as.
  const backedUp = last?.authored;
  const seq = backedUp === undefined ? messageCount(store, me) : authoredCount(store, me);
  // The same two facts the status is made of are what decides whether a reader
  // on Safari's timer is merely on it or standing to lose everything.
  const backupCurrent = Boolean(last) && seq <= (backedUp ?? last.seq);
  let status = t('backup.none');
  if (last && !backupCurrent) status = t('backup.outOfDate', { date: fmt.date(last.at) });
  else if (last) status = t('backup.upToDate', { date: fmt.date(last.at) });

  return (
    <Section title={t('backup.title')} className="backup">
      <Typography sx={{ mb: 1 }}>{t('backup.intro')}</Typography>
      <StorageRiskNote hasOwnData={seq > 0} backupCurrent={backupCurrent} onBackup={() => setDialog('backup')} />
      <Typography color="text.secondary" variant="body2" className="backup-status" sx={{ mb: 2 }}>
        {status}
      </Typography>
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        <Button variant="contained" className="backup-open" onClick={() => setDialog('backup')}>
          {t('backup.download')}
        </Button>
        <Button variant="outlined" className="restore-open" onClick={() => setDialog('restore')}>
          {t('backup.restore')}
        </Button>
      </Stack>
      {dialog === 'backup' && <BackupDialog onClose={() => setDialog(null)} />}
      {dialog === 'restore' && <RestoreDialog onClose={() => setDialog(null)} />}
    </Section>
  );
}

function BackupDialog({ onClose }) {
  const { t, fmt } = useI18n();
  const { backups } = useServices();
  const me = useMe();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    event.stopPropagation(); // the dialog is a portal: React would bubble this submit to an enclosing form
    if (password.length < MIN_PASSWORD_LENGTH) return setError(t('backup.tooShort', { min: MIN_PASSWORD_LENGTH }));
    if (password !== confirm) return setError(t('backup.mismatch'));
    setError(null);
    setBusy(true);
    try {
      const result = await backups.create(password);
      saveFile(result.bytes, backupFileName(me, result.createdAt));
      const missing = result.missingImages > 0;
      toast(
        missing ? t('backup.downloadedMissing', { count: result.missingImages }) : t('backup.downloaded'),
        missing ? 'warning' : 'success',
      );
      onClose();
    } catch (err) {
      setError(reasonOf(t, err, 'backup.couldNotMake'));
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" className="backup-dialog" slotProps={{ paper: { component: 'form', onSubmit: submit } }}>
      <DialogTitle>{t('backup.downloadTitle')}</DialogTitle>
      <DialogContent>
        <Typography sx={{ mb: 2 }}>{t('backup.downloadIntro')}</Typography>
        <Stack spacing={2}>
          <TextField
            autoFocus
            type="password"
            name="password"
            label={t('backup.password')}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            helperText={t('backup.passwordHelp', { min: MIN_PASSWORD_LENGTH })}
          />
          <TextField
            type="password"
            name="confirm"
            label={t('backup.repeatPassword')}
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
          {error && (
            <Alert severity="error" className="backup-error">
              {error}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy} className="backup-cancel">
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="contained" className="backup-submit" disabled={busy}>
          {t(busy ? 'backup.encrypting' : 'backup.downloadAction')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Pick a backup file and its password, see whose identity it holds, then
 * restore it. The page reloads with the restored identity.
 */
export function RestoreDialog({ onClose }) {
  const { t, rich, fmt } = useI18n();
  const { backups, store, profileName } = useServices();
  const me = useMe();
  const views = useViews();
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [opened, setOpened] = useState(null); // the decrypted backup, once checked
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  const pick = (event) => {
    const chosen = event.target.files?.[0] ?? null;
    event.target.value = ''; // choosing the same file again still fires change
    setError(chosen && chosen.size > MAX_BACKUP_BYTES ? t('backup.fileTooLarge') : null);
    setFile(chosen && chosen.size <= MAX_BACKUP_BYTES ? chosen : null);
  };

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      setOpened(await backups.open(new Uint8Array(await file.arrayBuffer()), password));
    } catch (err) {
      setError(reasonOf(t, err, 'backup.couldNotRead'));
    }
    setBusy(false);
  };

  const restore = async () => {
    setBusy(true);
    setError(null);
    try {
      await backups.restore(opened);
      reloadTo('#/me', restoredKey(profileName));
    } catch (err) {
      setError(reasonOf(t, err, 'backup.couldNotRestore'));
      setBusy(false);
    }
  };

  const submit = (event) => {
    event.preventDefault();
    event.stopPropagation(); // the dialog is a portal: React would bubble this submit to an enclosing form
    if (busy) return;
    if (opened) restore();
    else if (file && password) open();
  };

  const sameIdentity = opened?.id === me;
  const current = views.profiles.get(me);
  // What a restore here would replace. Only what the person wrote counts: a
  // browser that has published nothing but its own messaging keys has nothing
  // to lose, and warning about it would be a warning about nothing.
  const ownMessages = authoredCount(store, me);

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" className="restore-dialog" slotProps={{ paper: { component: 'form', onSubmit: submit } }}>
      <DialogTitle>{t('backup.restoreTitle')}</DialogTitle>
      <DialogContent>
        {!opened ? (
          <Stack spacing={2}>
            <Typography>{t('backup.restoreIntro')}</Typography>
            <input ref={input} type="file" className="restore-file" hidden onChange={pick} />
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', minWidth: 0 }}>
              <Button variant="outlined" onClick={() => input.current.click()} disabled={busy} sx={{ flex: 'none' }}>
                {t('common.chooseFile')}
              </Button>
              <Typography color="text.secondary" noWrap className="restore-file-name">
                {file ? file.name : t('common.noFileChosen')}
              </Typography>
            </Stack>
            <TextField
              type="password"
              name="password"
              label={t('backup.password')}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Stack>
        ) : (
          <Stack spacing={2} className="restore-summary">
            <Typography>
              {rich('backup.summary', {
                name: opened.name ?? t('backup.unnamedIdentity'),
                id: shortId(opened.id),
                date: fmt.date(opened.createdAt),
                posts: t('backup.posts', { count: opened.messages.filter((m) => m.type === 'post').length }),
                images: t('backup.images', { count: opened.blobs.length }),
              })}
            </Typography>
            {sameIdentity ? (
              <Typography>{t('backup.sameIdentity')}</Typography>
            ) : (
              <>
                {ownMessages > 0 && (
                  <Alert severity="warning" className="restore-replaces">
                    {t('backup.replaces', { name: current?.name ?? t('common.unnamed'), id: shortId(me) })}
                  </Alert>
                )}
                <Typography>{t('backup.oneAtATime', { date: fmt.date(opened.createdAt) })}</Typography>
              </>
            )}
          </Stack>
        )}
        {error && (
          <Alert severity="error" className="restore-error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        {opened ? (
          <Button type="submit" variant="contained" className="restore-confirm" disabled={busy} color={ownMessages > 0 && !sameIdentity ? 'warning' : 'primary'}>
            {t(busy ? 'backup.restoring' : ownMessages > 0 && !sameIdentity ? 'backup.replaceAndRestore' : 'backup.restoreAction')}
          </Button>
        ) : (
          <Button type="submit" variant="contained" className="restore-submit" disabled={busy || !file || !password}>
            {t(busy ? 'backup.decrypting' : 'backup.openBackup')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
