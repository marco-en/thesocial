// Page frame: top bar, navigation, and the current section (<Outlet />).

import { useEffect } from 'react';
import { Link as RouterLink, Outlet, useLocation } from 'react-router';
import AppBar from '@mui/material/AppBar';
import BottomNavigation from '@mui/material/BottomNavigation';
import BottomNavigationAction from '@mui/material/BottomNavigationAction';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Toolbar from '@mui/material/Toolbar';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import NotificationsOutlinedIcon from '@mui/icons-material/NotificationsOutlined';
import { useMe } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useNetworkState } from '../state/network.js';
import { useT } from '../i18n/index.jsx';
import { StatusDot } from '../components/common.jsx';
import { UserAvatar } from '../components/UserAvatar.jsx';
import { ColorModeToggle } from './ColorModeToggle.jsx';
import { LanguageMenu } from './LanguageMenu.jsx';
import Badge from '@mui/material/Badge';
import { useChats } from '../state/chats.jsx';
import { useNotices } from '../state/notices.jsx';
import { BOTTOM_NAV_HEIGHT, BOTTOM_NAV_ITEMS, NAV_ITEMS, activeSection } from './navigation.jsx';

const NAV_WIDTH = 176;
const CONTENT_WIDTH = 640;
const SOURCE_URL = 'https://github.com/marco-en/thesocial'; // the AGPL asks that users can get the source
// What The Social is, in plain language (public/about.html, copied to the site root
// by the build). Relative to the page, so it follows the app wherever it is
// served from — a fragment and a query string are not part of the path, so
// `#/p/…` and `?profile=bob` both resolve to the same file.
const ABOUT_URL = 'about.html';
// The commit this copy was built from (vite.config.js). Empty where there was no
// git history to read, and then the footer says nothing rather than something
// untrue. `typeof` because src/ui is also loaded outside Vite, by the browser
// tests, where the global does not exist at all.
const COMMIT = typeof __COMMIT__ === 'string' ? __COMMIT__ : '';

export function AppShell() {
  const me = useMe();
  const { pathname } = useLocation();
  const active = activeSection(pathname, me);
  // One conversation, person or group: the only screen whose last element is
  // pinned to the foot of the window (`ChatComposer`). A sticky element stops
  // at the bottom of its own parent, so anything the shell puts *after* that
  // parent — the source footer, the padding that keeps content off the bottom
  // bar — is distance the composer slides up by at the end of the scroll.
  // Here the page ends where the composer does, and the bar below it is the
  // only thing between the composer and the edge of the screen.
  const conversation = /^\/messages\/.+/.test(pathname);

  useEffect(() => {
    window.scrollTo(0, 0); // returns a Promise in recent browsers: keep it out of the effect's return value
  }, [pathname]);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <TopBar />
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: `${NAV_WIDTH}px minmax(0, ${CONTENT_WIDTH}px)` },
          justifyContent: 'center',
          gap: 3,
          p: { xs: 1.5, md: 2.5 },
          // Room for the bottom navigation, which is fixed over the page —
          // except in a conversation, where the composer stops on top of it.
          pb: conversation ? { xs: `${BOTTOM_NAV_HEIGHT}px`, md: 0 } : { xs: 10, md: 2.5 },
        }}
      >
        <SideNav active={active} />
        {/* `data-route` is the route this shell has *rendered*, which is not
            the same thing as the hash: setting location.hash returns before
            React commits, so for a frame or two the previous page is still on
            screen under the new address. Nothing in the app reads this; the
            browser tests do, so that "go to this page" can wait for the page
            to actually be there instead of acting on the one it is leaving
            (test/e2e/app-scenario.js). */}
        <Box component="main" className="content" data-route={pathname} sx={{ minWidth: 0 }}>
          <Outlet />
          {!conversation && <SourceLink />}
        </Box>
      </Box>
      <BottomNav active={active} />
    </Box>
  );
}

function SourceLink() {
  const t = useT();
  return (
    <Typography component="footer" variant="caption" sx={{ display: 'block', textAlign: 'center', mt: 4, color: 'text.secondary' }}>
      <Link href={SOURCE_URL} target="_blank" rel="noopener noreferrer" color="inherit" className="source-link">
        {t('shell.sourceCode')}
      </Link>
      {' · AGPL-3.0'}
      {COMMIT && (
        <Box
          component="span"
          className="version"
          // Quieter than the line above it, and the hash in a monospace face so
          // that the characters people compare against `git log` are legible.
          sx={{ display: 'block', mt: 0.5, fontSize: '0.7rem', color: 'text.disabled' }}
        >
          {t('shell.version')}{' '}
          {/* dir: the `+` of a dirty tree would otherwise hop to the other end
              of the hash in Arabic, where the paragraph runs right to left. */}
          <Box component="span" dir="ltr" sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
            {COMMIT}
          </Box>
        </Box>
      )}
    </Typography>
  );
}

/**
 * The way in to the page that explains The Social to someone who has just arrived.
 * A new tab rather than a navigation: leaving the app closes every peer
 * connection, and coming back reloads it.
 */
function AboutLink() {
  const t = useT();
  const label = t('shell.about');
  return (
    <Tooltip title={label}>
      <IconButton
        component="a"
        href={ABOUT_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
        size="small"
        className="about-link"
      >
        <InfoIcon />
      </IconButton>
    </Tooltip>
  );
}

/**
 * The way to the notifications screen, carrying its count
 * (docs/NOTIFICATIONS.md §4.6). In the top bar rather than only in the
 * navigation, because the number should be visible from every screen — which
 * the top bar is and the current section is not. What it counts is the people
 * you follow, unless this device was asked to count everyone too (§4.5).
 */
function Bell() {
  const t = useT();
  const { badge } = useNotices();
  const label = t('nav.notifications');
  return (
    <Tooltip title={label}>
      {/* data-count: the number itself, for the browser tests, which a hidden
          badge still renders as text. */}
      <IconButton component={RouterLink} to="/notifications" aria-label={label} size="small" className="bell" data-count={badge}>
        <Badge color="primary" badgeContent={badge} max={99} className="notices-badge">
          <NotificationsOutlinedIcon />
        </Badge>
      </IconButton>
    </Tooltip>
  );
}

function TopBar() {
  const t = useT();
  const me = useMe();
  const views = useViews();
  const { identifiedPeers, internetEnabled, localEnabled } = useNetworkState();
  const name = views.nameOf(me);
  const dot = identifiedPeers ? 'open' : internetEnabled || localEnabled ? 'connecting' : 'off';

  return (
    <AppBar
      position="sticky"
      color="inherit"
      elevation={0}
      className="topbar"
      sx={{ borderBottom: 1, borderColor: 'divider', backdropFilter: 'blur(8px)' }}
    >
      <Toolbar variant="dense" sx={{ gap: 1.5, minHeight: 56 }}>
        <Typography
          component={RouterLink}
          to="/home"
          className="brand"
          sx={{ fontWeight: 750, fontSize: '1.15rem', letterSpacing: '-0.02em', color: 'inherit', textDecoration: 'none', mr: 'auto' }}
        >
          {/* The wordmark, deliberately not a translated message: the name is
              the same in every locale, and it is also the address people type
              (docs/RENAME.md §8). */}
          The Social
        </Typography>
        <Chip
          component={RouterLink}
          to="/network"
          clickable
          variant="outlined"
          className="net-pill"
          title={t('shell.network')}
          icon={<StatusDot state={dot} />}
          label={t('shell.peers', { count: identifiedPeers })}
          sx={{ color: 'text.secondary', '& .MuiChip-icon': { ml: 1.25 } }}
        />
        <Bell />
        <AboutLink />
        <LanguageMenu />
        <ColorModeToggle />
        <Stack
          component={RouterLink}
          to="/me"
          title={t('shell.yourProfile')}
          direction="row"
          spacing={1}
          className="me-link"
          sx={{ alignItems: 'center', color: 'inherit', textDecoration: 'none', fontWeight: 600, maxWidth: 192 }}
        >
          <UserAvatar id={me} name={name} size="small" />
          <Box
            component="span"
            className="me-name"
            sx={{ display: { xs: 'none', sm: 'block' }, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {name ?? t('shell.you')}
          </Box>
        </Stack>
      </Toolbar>
    </AppBar>
  );
}

function SideNav({ active }) {
  const t = useT();
  return (
    <Box
      component="nav"
      aria-label={t('nav.sections')}
      className="tabs"
      sx={{ display: { xs: 'none', md: 'block' }, position: 'sticky', top: 76, alignSelf: 'start' }}
    >
      <List disablePadding>
        {NAV_ITEMS.map((item) => (
          <ListItemButton
            key={item.id}
            component={RouterLink}
            to={`/${item.id}`}
            selected={item.id === active}
            aria-current={item.id === active ? 'page' : undefined}
            data-tab={item.id}
            sx={{ borderRadius: 999, mb: 0.25, '&.Mui-selected': { color: 'primary.main' } }}
          >
            <ListItemIcon sx={{ minWidth: 36, color: 'inherit' }}>
              <NavIcon item={item} />
            </ListItemIcon>
            <ListItemText primary={t(item.label)} slotProps={{ primary: { fontWeight: 550 } }} />
          </ListItemButton>
        ))}
      </List>
    </Box>
  );
}

/** A section's icon, carrying its count where it has one: unread messages, unseen notices. */
function NavIcon({ item }) {
  const { unreadTotal } = useChats();
  const { badge } = useNotices();
  const count = item.id === 'messages' ? unreadTotal : item.id === 'notifications' ? badge : 0;
  if (!count) return item.icon;
  return (
    <Badge color="primary" badgeContent={count} max={99} className={item.id === 'messages' ? 'unread' : 'notices-nav'}>
      {item.icon}
    </Badge>
  );
}

function BottomNav({ active }) {
  const t = useT();
  return (
    <Paper
      component="nav"
      aria-label={t('nav.sections')}
      elevation={0}
      sx={{
        display: { xs: 'block', md: 'none' },
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: (theme) => theme.zIndex.appBar,
        borderTop: 1,
        borderColor: 'divider',
      }}
    >
      {/* The height is MUI's own, named here because the composer pins itself
          above this bar and must know how tall it is (navigation.jsx). */}
      <BottomNavigation showLabels value={active ?? false} sx={{ height: BOTTOM_NAV_HEIGHT - 1 }}>
        {BOTTOM_NAV_ITEMS.map((item) => (
          <BottomNavigationAction
            key={item.id}
            value={item.id}
            label={t(item.label)}
            icon={<NavIcon item={item} />}
            component={RouterLink}
            to={`/${item.id}`}
            sx={{ minWidth: 0, px: 0.5 }}
          />
        ))}
      </BottomNavigation>
    </Paper>
  );
}
