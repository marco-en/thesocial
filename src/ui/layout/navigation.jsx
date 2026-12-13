// The sections in the navigation (side list on wide screens, bottom bar on phones).
// Add an entry here and a matching <Route> in App.jsx to add a section.
//
// `label` is a message key, not a label: the navigation is rendered in whatever
// language is current (see AppShell).

import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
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

export const NAV_ITEMS = [
  { id: 'home', label: 'nav.home', icon: <HomeOutlinedIcon /> },
  { id: 'everyone', label: 'nav.everyone', icon: <PublicOutlinedIcon /> },
  { id: 'people', label: 'nav.people', icon: <PeopleOutlineIcon /> },
  { id: 'messages', label: 'nav.messages', icon: <MailOutlineIcon /> },
  { id: 'network', label: 'nav.network', icon: <HubOutlinedIcon /> },
  { id: 'me', label: 'nav.profile', icon: <PersonOutlineIcon /> },
];

/** The nav item a path belongs to (your own /u/<id> counts as Profile), or null. */
export function activeSection(pathname, me) {
  const [section, arg] = pathname.replace(/^\//, '').split('/');
  if (section === 'u') return arg === me ? 'me' : null;
  if (section === 'messages') return 'messages';
  return NAV_ITEMS.some((item) => item.id === section) ? section : null;
}
