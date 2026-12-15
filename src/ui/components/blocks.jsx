// Muting and blocking in the interface (DESIGN.md §7.3).
//
// Mute comes first in every menu, and Block second, because they are not two
// strengths of one thing: muting is private, local and undone without a trace,
// while blocking publishes a message that cannot be taken back, only
// countermanded. The dialog says so before anyone presses it.
//
// `DemotedPost` is the other half: a post whose author enough of the people you
// follow have blocked is collapsed behind a line saying how many, with the
// names on request. It is never a refusal — the reader can always open it.

import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import BlockIcon from '@mui/icons-material/Block';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import VolumeOffIcon from '@mui/icons-material/VolumeOffOutlined';
import VolumeUpIcon from '@mui/icons-material/VolumeUpOutlined';
import { useMe } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useBlocks } from '../state/blocks.jsx';
import { useToast } from '../state/toast.jsx';
import { useI18n, useT } from '../i18n/index.jsx';
import { DisplayName } from './people.jsx';

// The dialog is a sibling of the menu, never a child of it: a MUI Menu
// unmounts its children when it closes, and the press that opens the dialog is
// the same press that closes the menu.

/** The ⋯ menu on a post card: mute or block its author, or take either back. */
export function PostMenu({ author }) {
  const t = useT();
  const me = useMe();
  const [menu, setMenu] = useState(null);
  const [confirming, setConfirming] = useState(false);
  if (author === me) return null;
  return (
    <>
      <IconButton className="post-menu-button" aria-label={t('blocks.more')} size="small" onClick={(event) => setMenu(event.currentTarget)}>
        <MoreHorizIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)} className="post-menu">
        <BlockMenuItems author={author} onDone={() => setMenu(null)} onConfirmBlock={() => setConfirming(true)} />
      </Menu>
      {confirming && <BlockDialog author={author} onClose={() => setConfirming(false)} />}
    </>
  );
}

/** The same menu on a person's page, as a button beside Follow and Message. */
export function PersonMenu({ author }) {
  const t = useT();
  const me = useMe();
  const blocks = useBlocks();
  const [menu, setMenu] = useState(null);
  const [confirming, setConfirming] = useState(false);
  if (author === me) return null;
  const state = blocks.isBlocked(author) ? 'blocked' : blocks.isMuted(author) ? 'muted' : null;
  return (
    <>
      <Button className="person-menu-button" variant="outlined" color={state ? 'error' : 'inherit'} onClick={(e) => setMenu(e.currentTarget)}>
        {state ? t(`blocks.state.${state}`) : t('blocks.more')}
      </Button>
      <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)} className="person-menu">
        <BlockMenuItems author={author} onDone={() => setMenu(null)} onConfirmBlock={() => setConfirming(true)} />
      </Menu>
      {confirming && <BlockDialog author={author} onClose={() => setConfirming(false)} />}
    </>
  );
}

/**
 * Why a blocked person's page is empty: their log was purged, so "nothing has
 * reached this device" would be true and misleading at once.
 */
export function PersonBlockNote({ author }) {
  const t = useT();
  const blocks = useBlocks();
  if (blocks.isBlocked(author)) {
    return (
      <Typography color="text.secondary" className="person-blocked-note" sx={{ mt: 1.5 }}>
        {t('blocks.pageBlocked')}
      </Typography>
    );
  }
  if (blocks.isMuted(author)) {
    return (
      <Typography color="text.secondary" className="person-muted-note" sx={{ mt: 1.5 }}>
        {t('blocks.pageMuted')}
      </Typography>
    );
  }
  return null;
}

/**
 * The menu items themselves, so a person's page can offer them in its own
 * menu. Mute first: wanting quiet should not cost a public statement.
 */
export function BlockMenuItems({ author, onDone, onConfirmBlock }) {
  const t = useT();
  const blocks = useBlocks();
  const toast = useToast();
  const muted = blocks.isMuted(author);
  const blocked = blocks.isBlocked(author);

  const toggleMute = async () => {
    onDone?.();
    if (muted) await blocks.unmute(author);
    else await blocks.mute(author);
    toast(t(muted ? 'blocks.unmuted' : 'blocks.muted'), 'success');
  };

  const unblock = async () => {
    onDone?.();
    if (await blocks.unblock(author)) toast(t('blocks.unblocked'), 'success');
  };

  return (
    <>
      <MenuItem className="do-mute" onClick={toggleMute}>
        <ListItemIcon>{muted ? <VolumeUpIcon fontSize="small" /> : <VolumeOffIcon fontSize="small" />}</ListItemIcon>
        <ListItemText primary={t(muted ? 'blocks.unmute' : 'blocks.mute')} secondary={muted ? null : t('blocks.muteHint')} />
      </MenuItem>
      <MenuItem
        className={blocked ? 'do-block on' : 'do-block'}
        onClick={() => {
          if (blocked) unblock();
          else {
            onDone?.();
            onConfirmBlock?.();
          }
        }}
      >
        <ListItemIcon>
          <BlockIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText primary={t(blocked ? 'blocks.unblock' : 'blocks.block')} secondary={blocked ? null : t('blocks.blockHint')} />
      </MenuItem>
    </>
  );
}

/**
 * Confirming a block. It says the two things a reader cannot see from the
 * button: that the message is public and permanent, and that the person's
 * posts leave this device rather than only being hidden.
 */
function BlockDialog({ author, onClose }) {
  const { t, rich } = useI18n();
  const views = useViews();
  const blocks = useBlocks();
  const toast = useToast();
  const [working, setWorking] = useState(false);
  const name = views.nameOf(author);

  const confirm = async () => {
    setWorking(true);
    const ok = await blocks.block(author);
    setWorking(false);
    onClose();
    if (ok) toast(t('blocks.blockedToast'), 'success');
  };

  return (
    <Dialog open onClose={onClose} className="block-dialog" maxWidth="xs" fullWidth>
      <DialogTitle>{t('blocks.blockTitle', { name: name ?? t('common.unnamed') })}</DialogTitle>
      <DialogContent>
        <DialogContentText component="div">
          <Box component="p" sx={{ mt: 0 }}>
            {rich('blocks.blockPublic')}
          </Box>
          <Box component="p">{t('blocks.blockEffect')}</Box>
          <Box component="p" sx={{ mb: 0 }}>
            {t('blocks.blockAlternative')}
          </Box>
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button className="confirm-block" color="error" variant="contained" disabled={working} onClick={confirm}>
          {t('blocks.block')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * A post collapsed because people you follow blocked its author. Opening it
 * is one press and nothing is remembered, since this is a hint about who wrote
 * something, not a judgement on what it says.
 */
export function DemotedPost({ blockers, onShow }) {
  const t = useT();
  const views = useViews();
  const [who, setWho] = useState(false);
  const names = [...blockers];
  return (
    <Box className="post-demoted">
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <BlockIcon fontSize="small" color="disabled" />
        <Typography variant="body2" color="text.secondary" className="demoted-count" sx={{ flex: 1, minWidth: 0 }}>
          {t('blocks.demoted', { count: blockers.size })}
        </Typography>
        <Button className="demoted-who" size="small" color="inherit" onClick={() => setWho((on) => !on)}>
          {t('blocks.demotedWho')}
        </Button>
        <Button className="demoted-show" size="small" onClick={onShow}>
          {t('common.show')}
        </Button>
      </Stack>
      {who && (
        <Typography variant="body2" color="text.secondary" className="demoted-names" sx={{ mt: 0.5 }}>
          {names.map((person, i) => (
            <Box component="span" key={person}>
              {i > 0 && ', '}
              <DisplayName name={views.nameOf(person)} />
            </Box>
          ))}
        </Typography>
      )}
      <Typography variant="body2" color="text.secondary" className="demoted-note" sx={{ mt: 0.5 }}>
        {t('blocks.demotedNote')}
      </Typography>
    </Box>
  );
}
