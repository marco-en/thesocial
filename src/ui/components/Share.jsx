// Sharing a link to a post (DESIGN.md §4.4).
//
// Two links, offered as two items, because they are two different decisions:
//
//   Copy link              the address alone. Every service the link passes
//                          through learns an author id and a message id.
//   Copy link with the post the address carrying the signed post, so it opens
//                          with no peers and no network at all — and so those
//                          same services learn its content.
//
// The second is offered only while the post fits a link (§4.4); above the cap
// `postLinks` returns null for it and only the plain address is shown. Where
// the browser has a share sheet, it is offered first with the plain link,
// since that is the one someone means when they tap Share.

import { useState } from 'react';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import IosShareIcon from '@mui/icons-material/IosShare';
import LinkIcon from '@mui/icons-material/Link';
import NoteAltOutlinedIcon from '@mui/icons-material/NoteAltOutlined';
import { useServices } from '../state/services.jsx';
import { useToast } from '../state/toast.jsx';
import { useT } from '../i18n/index.jsx';
import { copyText } from '../lib/format.js';
import { postLinks, shareUrl } from '../lib/share.js';

/** The newest profile in a log, or null — the name a seeded link can carry. */
function profileIn(store, log) {
  let latest = null;
  for (const entry of store.entries(log)) if (entry.msg.type === 'profile') latest = entry;
  return latest;
}

export function ShareButton({ entry }) {
  const t = useT();
  const { store } = useServices();
  const toast = useToast();
  const [menu, setMenu] = useState(null);
  const [links, setLinks] = useState(null);

  const open = async (event) => {
    setMenu(event.currentTarget);
    // The post's own log, not the person's: a profile only counts in the log
    // that signed it, which is what encodeSeed will accept (§3.2, §4.4).
    setLinks(await postLinks(entry, profileIn(store, entry.msg.author)));
  };

  const copy = async (url) => {
    setMenu(null);
    const ok = await copyText(url);
    toast(t(ok ? 'share.copied' : 'common.copyFailed'), ok ? 'success' : 'error');
  };

  const share = async () => {
    setMenu(null);
    if (!(await shareUrl(links.plain, t('share.title')))) await copy(links.plain);
  };

  const canShare = Boolean(globalThis.navigator?.share);

  return (
    <>
      <IconButton
        className="share"
        aria-label={t('share.action')}
        size="small"
        onClick={open}
        sx={{ ml: 0, color: 'text.secondary', '&:hover': { color: 'primary.main' } }}
      >
        <IosShareIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)} className="share-menu">
        {canShare && (
          <MenuItem className="do-share" disabled={!links} onClick={share}>
            <ListItemIcon>
              <IosShareIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>{t('share.share')}</ListItemText>
          </MenuItem>
        )}
        <MenuItem className="do-copy-link" disabled={!links} onClick={() => copy(links.plain)}>
          <ListItemIcon>
            <LinkIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>{t('share.copyLink')}</ListItemText>
        </MenuItem>
        {links?.seeded && (
          <MenuItem className="do-copy-seeded" onClick={() => copy(links.seeded)}>
            <ListItemIcon>
              <NoteAltOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText primary={t('share.copySeeded')} secondary={t('share.copySeededHint')} />
          </MenuItem>
        )}
      </Menu>
    </>
  );
}
