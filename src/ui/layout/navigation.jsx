// The sections in the navigation (side list on wide screens, bottom bar on phones).
// Add an entry here and a matching <Route> in App.jsx to add a section.
//
// `label` is a message key, not a label: the navigation is rendered in whatever
// language is current (see AppShell).

import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
import NotificationsOutlinedIcon from '@mui/icons-material/NotificationsOutlined';
import HubOutlinedIcon from '@mui/icons-material/HubOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';

/**
 * How tall the phone's bottom bar is, in pixels, its top border included
 * (MUI's `BottomNavigation` is 56 high).
 *
 * Anything that pins itself to the bottom of a small screen has to clear it,
 * because the bar is `position: fixed` at the foot of the viewport and painted
 * above the content: a message composer stuck to `bottom: 0` would spend the
 * whole conversation hidden behind it. The composer is the one such thing
 * (`ChatComposer`), and this is the number it clears.
 */
export const BOTTOM_NAV_HEIGHT = 57;

/**
 * The sections, in order. `bottom: false` keeps one out of the phone's bottom
 * bar, where six is as many as fits; the side list on wide screens shows all of
 * them (docs/NOTIFICATIONS.md §4.6). Network is the one left out: it is the
 * least-used of the six and stays one tap away through the peers pill, which is
 * in the top bar on every screen.
 */
export const NAV_ITEMS = [
  { id: 'home', label: 'nav.home', icon: <HomeOutlinedIcon /> },
  { id: 'everyone', label: 'nav.everyone', icon: <PublicOutlinedIcon /> },
  { id: 'people', label: 'nav.people', icon: <PeopleOutlineIcon /> },
  { id: 'messages', label: 'nav.messages', icon: <MailOutlineIcon /> },
  { id: 'notifications', label: 'nav.notifications', icon: <NotificationsOutlinedIcon /> },
  { id: 'network', label: 'nav.network', icon: <HubOutlinedIcon />, bottom: false },
  { id: 'me', label: 'nav.profile', icon: <PersonOutlineIcon /> },
];

/** The sections the phone's bottom bar carries. */
export const BOTTOM_NAV_ITEMS = NAV_ITEMS.filter((item) => item.bottom !== false);

/** The nav item a path belongs to (your own /u/<id> counts as Profile), or null. */
export function activeSection(pathname, me) {
  const [section, arg] = pathname.replace(/^\//, '').split('/');
  if (section === 'u') return arg === me ? 'me' : null;
  if (section === 'messages') return 'messages';
  return NAV_ITEMS.some((item) => item.id === section) ? section : null;
}
