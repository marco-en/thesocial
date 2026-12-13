// The pieces a group conversation is made of (docs/MESSAGING.md §6.2, §14):
// its avatar, the dialogs that make one and change who is in it, and the card
// that shows its members and who may do what to them.
//
// Three things about groups that the interface has to carry honestly, because
// they are not how a server-based messenger behaves:
//
//   - **Who is in a group is not public.** The membership lives in the
//     conversation's encrypted state, so the only members this screen can
//     name are the ones the epoch we hold names. Somebody added a moment ago
//     by another member is not there until their frame arrives.
//   - **Every member checks the rules for itself** (epochs.js `authorize`):
//     any member may add, only an admin may remove, admins may promote, and
//     *nobody* may demote. So the buttons are not a permission system — they
//     are this device's reading of the epoch it holds, and the service refuses
//     the same things again.
//   - **Changes can be concurrent**, and then they are merged by a rule rather
//     than agreed (§6.2). The card says when that happened instead of hiding
//     it, because the result may not be what either member asked for.
//
// A group needs a ratcheted session with every member, which means a prekey
// bundle from one of their devices (§4.5). Someone with none cannot be put in
// a group at all, and the picker says so where it would otherwise offer them.

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import Alert from '@mui/material/Alert';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Checkbox from '@mui/material/Checkbox';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Collapse from '@mui/material/Collapse';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import ListItemButton from '@mui/material/ListItemButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { MAX_GROUP_NAME, MAX_MEMBERS } from '../../core/epochs.js';
import { isAuthorId } from '../../core/feed.js';
import { PUBLIC_KEY_LENGTH } from '../../core/crypto.js';
import { useMe, useServices } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useToast } from '../state/toast.jsx';
import { useI18n, useT } from '../i18n/index.jsx';
import { chatMessage } from '../i18n/errors.js';
import { EmptyState } from './common.jsx';
import { UserAvatar } from './UserAvatar.jsx';
import { DisplayName, ShortId } from './people.jsx';
import { hueOf } from '../lib/format.js';

/** A stable empty list, so a picker that excludes nobody does not re-scan every render. */
const EMPTY = Object.freeze([]);

const SIZES = {
  small: { width: 28, height: 28, fontSize: '1rem' },
  medium: { width: 40, height: 40, fontSize: '1.25rem' },
  large: { width: 64, height: 64, fontSize: '2rem' },
};

/**
 * A group's avatar: the same colour-from-id as a person's, with a group mark
 * instead of an initial. A group id is a hash like any other author id (§6.2),
 * so nothing but the mark tells the two apart at a glance — which is the point.
 */
export function GroupAvatar({ id, size = 'medium', sx }) {
  const hue = hueOf(id);
  return (
    <Avatar
      aria-hidden="true"
      className="avatar group-avatar"
      sx={[
        SIZES[size],
        { bgcolor: `hsl(${hue} 65% 88%)`, color: `hsl(${hue} 55% 30%)` },
        (theme) => theme.applyStyles('dark', { bgcolor: `hsl(${hue} 40% 28%)`, color: `hsl(${hue} 80% 85%)` }),
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <GroupsOutlinedIcon fontSize="inherit" />
    </Avatar>
  );
}

/**
 * Everyone this device could put in a group: people it knows of, minus those
 * already in it, minus anyone with no prekey bundle — a group frame is
 * ratcheted or it does not exist (§6.2), so there is no sealed fallback to
 * offer them.
 *
 * `blocked` is the second group: people the picker can see and cannot use. The
 * caller shows them as refused rather than leaving them out, so "where is
 * Carol?" has an answer.
 */
function useCandidates(exclude) {
  const { language } = useI18n();
  const me = useMe();
  const { chats } = useServices();
  const views = useViews();
  const collator = useMemo(() => new Intl.Collator(language, { sensitivity: 'base' }), [language]);
  return useMemo(() => {
    const out = [];
    const blocked = [];
    for (const person of views.knownAuthors()) {
      if (person === me || exclude.includes(person)) continue;
      (chats.canJoinGroup(person) ? out : blocked).push(person);
    }
    const order = (list) =>
      list.sort(
        (a, b) =>
          (views.isFollowing(a) ? 0 : 1) - (views.isFollowing(b) ? 0 : 1) ||
          (views.nameOf(a) ? 0 : 1) - (views.nameOf(b) ? 0 : 1) ||
          collator.compare(views.nameOf(a) ?? '', views.nameOf(b) ?? '') ||
          (a < b ? -1 : a > b ? 1 : 0),
      );
    return { candidates: order(out), blocked: order(blocked) };
  }, [chats, views, me, exclude, collator]);
}

/** The list a group's members are chosen from: check the people to invite. */
function MemberPicker({ exclude, chosen, onToggle, room }) {
  const t = useT();
  const views = useViews();
  const { candidates, blocked } = useCandidates(exclude);

  if (!candidates.length && !blocked.length) return <EmptyState>{t('groups.nobodyToAdd')}</EmptyState>;

  return (
    <Stack className="member-picker" sx={{ maxHeight: 320, overflowY: 'auto', mx: -1 }}>
      {candidates.map((person) => {
        const on = chosen.includes(person);
        return (
          <ListItemButton
            key={person}
            className="candidate"
            data-id={person}
            selected={on}
            disabled={!on && room <= 0}
            onClick={() => onToggle(person)}
            sx={{ borderRadius: 1 }}
          >
            <Checkbox checked={on} tabIndex={-1} disableRipple size="small" sx={{ mr: 0.5 }} />
            <UserAvatar id={person} name={views.nameOf(person)} size="small" />
            <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'baseline', flexWrap: 'wrap', ml: 1.5, minWidth: 0 }}>
              <Typography component="span" sx={{ fontWeight: 600 }}>
                <DisplayName name={views.nameOf(person)} />
              </Typography>
              <ShortId id={person} />
            </Stack>
          </ListItemButton>
        );
      })}
      {blocked.length > 0 && (
        <Box className="no-bundle" sx={{ px: 1.5, pt: 1.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t('groups.noBundleNote', { count: blocked.length })}
          </Typography>
        </Box>
      )}
    </Stack>
  );
}

/** Paste an id to invite somebody this device knows nothing about yet. */
function InviteById({ onAdd, disabled }) {
  const t = useT();
  const me = useMe();
  const { chats } = useServices();
  const toast = useToast();
  const [value, setValue] = useState('');

  const add = () => {
    const id = value.trim();
    if (!isAuthorId(id)) return toast(t('people.invalidId', { length: PUBLIC_KEY_LENGTH }), 'error');
    if (id === me) return toast(t('people.ownId'), 'error');
    // The same refusal the service would give, one step earlier: without a
    // bundle there is no session to send an epoch's keys over (§4.5).
    if (!chats.canJoinGroup(id)) return toast(t('errors.chat.noDevice'), 'error');
    onAdd(id);
    setValue('');
  };

  return (
    <Stack direction="row" spacing={1} className="invite-by-id" sx={{ alignItems: 'center' }}>
      <TextField
        name="member-id"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          add();
        }}
        placeholder={t('people.pasteId')}
        size="small"
        fullWidth
        autoComplete="off"
        disabled={disabled}
        slotProps={{ htmlInput: { 'aria-label': t('groups.idToInvite'), spellCheck: false } }}
      />
      <Button onClick={add} disabled={disabled || !value.trim()}>
        {t('groups.addMember')}
      </Button>
    </Stack>
  );
}

/** The people chosen so far, each removable. */
function Chosen({ chosen, onToggle }) {
  const views = useViews();
  if (!chosen.length) return null;
  return (
    <Stack direction="row" spacing={0.75} useFlexGap className="chosen" sx={{ flexWrap: 'wrap' }}>
      {chosen.map((person) => (
        <Chip
          key={person}
          data-id={person}
          label={views.nameOf(person) ?? person.slice(0, 8)}
          onDelete={() => onToggle(person)}
          size="small"
        />
      ))}
    </Stack>
  );
}

/**
 * Make a group. The creator is its first admin (§6.2), and the group exists on
 * this device the moment it is made: the invitation to everybody else is the
 * epoch itself, carried over the pairwise sessions, so there is no code to
 * hand out and nothing to wait for before writing in it.
 */
export function NewGroupDialog({ onClose }) {
  const t = useT();
  const { groups } = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  // Nobody is in it yet but us, so nothing is excluded: a person already
  // chosen stays in the list with their box ticked, which is how you take them
  // out again without hunting for the chip.
  const exclude = EMPTY;
  const toggle = (person) => setChosen((list) => (list.includes(person) ? list.filter((p) => p !== person) : [...list, person]));
  // Ourselves included: §17's cap is on the group, not on the invitations.
  const room = MAX_MEMBERS - 1 - chosen.length;

  const submit = async (event) => {
    event.preventDefault();
    event.stopPropagation(); // the dialog is a portal: React would bubble this to an enclosing form
    if (busy || !name.trim() || !chosen.length) return;
    setBusy(true);
    try {
      const group = await groups.create({ name: name.trim(), members: chosen });
      onClose();
      navigate(`/messages/${group.id}`);
    } catch (err) {
      toast(chatMessage(t, err), 'error');
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      className="new-group-dialog"
      slotProps={{ paper: { component: 'form', onSubmit: submit } }}
    >
      <DialogTitle>{t('groups.newTitle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t('groups.newIntro')}
          </Typography>
          <TextField
            autoFocus
            name="group-name"
            label={t('groups.nameLabel')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
            slotProps={{ htmlInput: { maxLength: MAX_GROUP_NAME } }}
          />
          <Chosen chosen={chosen} onToggle={toggle} />
          <MemberPicker exclude={exclude} chosen={chosen} onToggle={toggle} room={room} />
          <InviteById onAdd={(id) => toggle(id)} disabled={busy || room <= 0} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="contained" className="new-group-create" disabled={busy || !name.trim() || !chosen.length}>
          {busy ? <CircularProgress size={20} /> : t('groups.create')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Invite people to a group that exists. Every add rolls the epoch and costs a
 * frame, so they are collected first and sent one after another — and each one
 * is checked by every other member against the epoch *it* holds, which is why
 * one refused add does not undo the ones before it.
 */
export function AddMembersDialog({ group, onClose }) {
  const t = useT();
  const { groups } = useServices();
  const toast = useToast();
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  // The members, and only them: somebody chosen a moment ago stays in the list
  // with their box ticked, so the click that chose them can undo itself.
  const exclude = group.members;
  const toggle = (person) => setChosen((list) => (list.includes(person) ? list.filter((p) => p !== person) : [...list, person]));
  const room = MAX_MEMBERS - group.members.length - chosen.length;

  const submit = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (busy || !chosen.length) return;
    setBusy(true);
    try {
      for (const person of chosen) await groups.invite(group.id, person);
      onClose();
    } catch (err) {
      toast(chatMessage(t, err), 'error');
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      className="add-members-dialog"
      slotProps={{ paper: { component: 'form', onSubmit: submit } }}
    >
      <DialogTitle>{t('groups.addTitle', { name: group.name })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t('groups.addIntro')}
          </Typography>
          <Chosen chosen={chosen} onToggle={toggle} />
          <MemberPicker exclude={exclude} chosen={chosen} onToggle={toggle} room={room} />
          <InviteById onAdd={(id) => toggle(id)} disabled={busy || room <= 0} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="contained" className="add-members-submit" disabled={busy || !chosen.length}>
          {busy ? <CircularProgress size={20} /> : t('groups.addMember')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Rename a group. A rename rolls the epoch, because it has to reach everyone. */
export function RenameGroupDialog({ group, onClose }) {
  const t = useT();
  const { groups } = useServices();
  const toast = useToast();
  const [name, setName] = useState(group.name);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const title = name.trim();
    if (busy || !title) return;
    setBusy(true);
    try {
      await groups.rename(group.id, title);
      onClose();
    } catch (err) {
      toast(chatMessage(t, err), 'error');
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="xs"
      className="rename-group-dialog"
      slotProps={{ paper: { component: 'form', onSubmit: submit } }}
    >
      <DialogTitle>{t('groups.renameTitle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t('groups.renameIntro')}
          </Typography>
          <TextField
            autoFocus
            name="group-name"
            label={t('groups.nameLabel')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
            slotProps={{ htmlInput: { maxLength: MAX_GROUP_NAME } }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="contained" className="rename-group-submit" disabled={busy || !name.trim() || name.trim() === group.name}>
          {t('common.save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Leaving is final from this device's side: the epoch we announce is the one without us. */
export function LeaveGroupDialog({ group, onClose, onLeft }) {
  const t = useT();
  const { groups } = useServices();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const leave = async () => {
    setBusy(true);
    try {
      await groups.leave(group.id);
      onLeft();
    } catch (err) {
      toast(chatMessage(t, err), 'error');
      setBusy(false);
      onClose();
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" className="leave-group-dialog">
      <DialogTitle>{t('groups.leaveTitle', { name: group.name })}</DialogTitle>
      <DialogContent>
        <Typography>{t('groups.leaveText')}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button variant="contained" color="error" className="leave-group-confirm" onClick={leave} disabled={busy}>
          {t('groups.leave')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Who is in a group, and what this device may do about it.
 *
 * Folded away by default and opened by its own heading: it sits directly under
 * the group's name, where a reader looks for "who is in this?", and costs no
 * screen until that question is asked. The rows stay mounted while it is
 * closed — `Collapse` without `unmountOnExit` — so opening it is instant and
 * nothing re-sorts under the pointer.
 *
 * The admin marks and the actions come from the epoch we hold, not from a
 * server's word: `isAdmin` says whether *we* may remove or promote, and every
 * other member will check the same rules against its own epoch before adopting
 * what we propose (§6.2). There is no demote, by design — an epoch that takes
 * admin from somebody without removing them is refused whoever proposed it —
 * so no button offers one. The card does not spell those rules out in prose:
 * what it offers is already this device's reading of them.
 */
export function MembersCard({ group }) {
  const { t, language } = useI18n();
  const me = useMe();
  const views = useViews();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(false);
  // Ourselves first, then by name in the language being read — the same
  // collator the People list uses, so accents and non-Latin scripts land
  // where a reader of that language expects them.
  const collator = useMemo(() => new Intl.Collator(language, { sensitivity: 'base' }), [language]);
  const members = useMemo(
    () =>
      [...group.members].sort(
        (a, b) =>
          (a === me ? -1 : b === me ? 1 : 0) ||
          (views.nameOf(a) ? 0 : 1) - (views.nameOf(b) ? 0 : 1) ||
          collator.compare(views.nameOf(a) ?? '', views.nameOf(b) ?? '') ||
          (a < b ? -1 : a > b ? 1 : 0),
      ),
    [group.members, me, views, collator],
  );

  return (
    <Card className="card group-members" data-open={open ? 'yes' : 'no'}>
      <CardContent sx={{ py: 1, '&:last-child': { pb: 1 } }}>
        {/* The button is inside the heading and not the other way round: a
            heading is not phrasing content, so it cannot live in a button. */}
        <Typography variant="h2" component="h2" sx={{ mb: 0 }}>
          <ButtonBase
            className="group-members-toggle"
            aria-expanded={open}
            onClick={() => setOpen((on) => !on)}
            sx={{ font: 'inherit', width: '100%', justifyContent: 'space-between', borderRadius: 1, px: 0.5, py: 0.75, textAlign: 'start' }}
          >
            {t('groups.members', { count: members.length })}
            <ExpandMoreIcon
              fontSize="small"
              sx={{ color: 'text.secondary', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }}
            />
          </ButtonBase>
        </Typography>
        <Collapse in={open}>
          <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.5 }}>
            {members.map((person, i) => (
              <Box component="li" key={person} className="group-member" data-id={person}>
                {i > 0 && <Divider />}
                <MemberRow group={group} person={person} />
              </Box>
            ))}
          </Stack>
          {group.isMember && (
            <Button variant="outlined" size="small" className="group-add-member" sx={{ mt: 1.5, mb: 0.5 }} onClick={() => setAdding(true)}>
              {t('groups.addMember')}
            </Button>
          )}
        </Collapse>
        {adding && <AddMembersDialog group={group} onClose={() => setAdding(false)} />}
      </CardContent>
    </Card>
  );
}

function MemberRow({ group, person }) {
  const t = useT();
  const me = useMe();
  const { groups } = useServices();
  const views = useViews();
  const toast = useToast();
  const [anchor, setAnchor] = useState(null);
  const name = views.nameOf(person);
  const admin = group.admins.includes(person);
  // Our own row never carries these: removing yourself is leaving (the service
  // says so with `chat.leaveInstead`), and nobody may demote.
  const canRemove = group.isMember && group.isAdmin && person !== me;
  const canPromote = group.isMember && group.isAdmin && !admin;

  const act = async (what) => {
    setAnchor(null);
    try {
      if (what === 'remove') await groups.remove(group.id, person);
      else await groups.promote(group.id, person);
    } catch (err) {
      toast(chatMessage(t, err), 'error');
    }
  };

  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', py: 1 }}>
      <UserAvatar id={person} name={name} size="small" />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
          <Typography component="span" sx={{ fontWeight: 650 }}>
            {person === me ? t('groups.you') : <DisplayName name={name} />}
          </Typography>
          <ShortId id={person} />
          {admin && <Chip label={t('groups.admin')} size="small" className="admin-chip" />}
        </Stack>
      </Box>
      {(canRemove || canPromote) && (
        <>
          <IconButton
            size="small"
            className="member-menu"
            aria-label={t('groups.memberActions', { name: name ?? person.slice(0, 8) })}
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            <MoreVertIcon fontSize="small" />
          </IconButton>
          <Menu open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)}>
            {canPromote && (
              <MenuItem className="promote" onClick={() => act('promote')}>
                {t('groups.promote')}
              </MenuItem>
            )}
            {canRemove && (
              <MenuItem className="remove-member" onClick={() => act('remove')}>
                {t('groups.removeMember')}
              </MenuItem>
            )}
          </Menu>
        </>
      )}
    </Stack>
  );
}

/**
 * What a group says about itself beyond its messages: a merge nobody asked
 * for, frames that have not arrived, and whether we are still in it.
 *
 * None of these is a failure, and none of them is dismissible, because each is
 * about something that happened rather than about how the software works.
 */
export function GroupNotices({ conversation }) {
  const t = useT();
  const { group, gaps } = conversation;
  return (
    <>
      {group.left && (
        <Alert severity="info" className="group-left">
          {t('groups.leftNote')}
        </Alert>
      )}
      {group.merged !== null && (
        <Alert severity="info" className="group-merged">
          {t('groups.mergedNote')}
        </Alert>
      )}
      {gaps > 0 && (
        <Alert severity="warning" className="group-gaps">
          {t('groups.gapNote', { count: gaps })}
        </Alert>
      )}
    </>
  );
}
