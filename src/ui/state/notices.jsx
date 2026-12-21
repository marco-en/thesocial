// React side of the notifications screen (docs/NOTIFICATIONS.md §4): the rows,
// the counts the bell and the app icon show, and the mark that says when the
// screen was last looked at.
//
// It is a provider rather than a hook, because the badge is read from the top
// bar on every screen and the rows from one page, and both have to agree. The
// rows themselves are derived (§4.2): nothing here is published or stored, and
// the only thing written down is one number.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SEEN_AT_KEY, badgeCount, buildNotices } from '../../core/notices.js';
import { useServices } from './services.jsx';
import { useViews } from './views.jsx';
import { useChats } from './chats.jsx';
import { useToast } from './toast.jsx';
import { BLOCK_THRESHOLDS } from './blocks.jsx';
import { useI18n } from '../i18n/index.jsx';
import { noticeLine } from '../components/notices.jsx';

const NoticesContext = createContext(null);

export function NoticesProvider({ children }) {
  const { settings, saveSettings } = useServices();
  const views = useViews();
  const { open } = useChats();
  // The mark lives in the settings, which are a plain object shared with the
  // rest of the app; the copy in state is what re-renders the badge when the
  // screen is opened.
  const [seenAt, setSeenAt] = useState(() => settings[SEEN_AT_KEY] ?? 0);
  // The settings are a mutable object nothing announces a change to, so the
  // card that edits them says when it has (`refresh`), and the counts below are
  // read again. One number, once, when somebody flips a switch.
  const [, setEdits] = useState(0);
  const refresh = useCallback(() => setEdits((n) => n + 1), []);

  // A conversation you accepted counts as someone you follow (§4.5), and
  // someone the people you follow have blocked does not, however accepted.
  const accepted = useMemo(() => {
    const partners = new Set(open.map((conversation) => conversation.partner).filter(Boolean));
    return (person) => partners.has(person);
  }, [open]);
  const threshold = BLOCK_THRESHOLDS.includes(settings.blockThreshold) ? settings.blockThreshold : 2;
  const demoted = useCallback(
    (person) => threshold > 0 && views.blockersAmongFollows(person).size >= threshold,
    [views, threshold],
  );

  const built = useMemo(() => buildNotices(views, { seenAt, accepted, demoted }), [views, seenAt, accepted, demoted]);
  const badge = badgeCount(built, settings);

  const markSeen = useCallback(async () => {
    const now = Date.now();
    settings[SEEN_AT_KEY] = now;
    setSeenAt(now);
    await saveSettings(settings);
  }, [settings, saveSettings]);

  const value = useMemo(() => ({ ...built, seenAt, badge, markSeen, refresh }), [built, seenAt, badge, markSeen, refresh]);

  return (
    <NoticesContext.Provider value={value}>
      <AppBadge count={badge} />
      <NoticeToast notice={built.follows[0] ?? null} enabled={settings.noticesInApp !== false} />
      {children}
    </NoticesContext.Provider>
  );
}

/**
 * @returns {{ notices, follows, everyone, unseenFollows, unseenEveryone, seenAt, badge, markSeen, refresh }}
 */
export function useNotices() {
  const value = useContext(NoticesContext);
  if (!value) throw new Error('useNotices() outside <NoticesProvider>');
  return value;
}

/**
 * The count on the installed app's icon (§4.6). It needs no permission, no push
 * service and no network, and it survives the app being closed — which is also
 * why it could not ship before the screen: the only thing that takes the number
 * off is the mark that opening the screen sets.
 *
 * A browser without it (every browser on Linux, Firefox everywhere) is not an
 * error anybody reads: the bell in the top bar carries the same number.
 */
function AppBadge({ count }) {
  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;
    // Both return promises and both reject when the page is not installed, or
    // for no stated reason at all; there is nothing to do about either.
    if (count > 0) navigator.setAppBadge(count).catch(() => {});
    else navigator.clearAppBadge?.().catch(() => {});
  }, [count]);
  return null;
}

/**
 * One line at the foot of the screen when something happens while the app is
 * open, for the people you follow only — the same set the badge counts (§4.6).
 * No sound, and nothing at all for the first build of the rows, which is the
 * backlog rather than news.
 */
function NoticeToast({ notice, enabled }) {
  const { t } = useI18n();
  const views = useViews();
  const toast = useToast();
  const shown = useRef(null); // null until the first build has been seen

  useEffect(() => {
    // The newest row, and how much of it there is: a second like of the same
    // post is a new line, and nothing else about the row changes.
    const mark = notice ? `${notice.key}:${notice.entries.length}` : '';
    const first = shown.current === null;
    const changed = shown.current !== mark;
    shown.current = mark;
    if (first || !changed || !notice?.unseen || !enabled) return;
    toast(noticeLine(t, views, notice), 'info', { hash: '#/notifications' });
  }, [notice, enabled, t, views, toast]);

  return null;
}
