// The notifications screen's rows (docs/NOTIFICATIONS.md §4).
//
// A **notice** is one row: something that happened to something of yours, and
// who did it. Nothing here is published, nothing is stored, and there is no
// `notice` message type — every one of them is derived from logs this device
// already holds, which is why this whole file needs no protocol change and no
// deploy order (§4.2). It is a reader over what `views` knows, on the model of
// blocks.js and images.js, and it reads one thing: `views.noticeEvents()`.
//
// Two things it decides that the events themselves do not:
//
//   - **Grouping** (§4.3). One row per thing that happened to a thing of mine,
//     not one per event, which is the model `feedItems` already uses for
//     reposts: "Alice and 4 others liked your post" is one row, and it comes
//     back to the top when a fifth person likes it.
//   - **Which of the two sections it belongs to** (§4.5). Identities are free
//     and replication is open, so a badge anybody can light up is a badge
//     nobody trusts. People you follow — and people whose conversation you have
//     accepted — are counted; everyone else gets a quiet section of their own.
//
// The read mark is here too, because the question "is this new to me" is this
// module's and the answer is the same everywhere it is asked.

/** At most this many rows are kept, newest first (§4.2). */
export const MAX_NOTICES = 200;

/**
 * Where the seen mark is kept: one number, in the settings object that
 * `bootstrap.js` loads (which is why the meta key is named here as well —
 * `markNoticesSeen` writes it from under the interface, and the two must agree
 * on where it is; core must not import bootstrap to find out).
 */
export const SETTINGS_KEY = 'settings';
export const SEEN_AT_KEY = 'noticesSeenAt';

/**
 * Which kinds collapse into "and 4 others" and which are listed one by one. A
 * reply and a mention are each something to read, so several replies to one
 * post of mine group under that post, and the posts that name me group
 * together, without any of them being hidden behind a count (§4.3). A mention
 * concerns no message of mine, so — like a follow — its rows have nothing to
 * group by and become one row holding every post that named me.
 */
const COLLAPSED = new Set(['like', 'rewisp', 'follow']);

/**
 * The rows, from `views.noticeEvents()` and nothing else.
 *
 * @param {object}   views
 * @param {object}   [options]
 * @param {number}   [options.seenAt]   when the screen was last opened, as this
 *   device's own clock reads (§4.4). Unseen is measured on the entry's
 *   `receivedAt` — never on a sender's `ts`, which they choose.
 * @param {Function} [options.accepted] (person) => true if their conversation
 *   has been accepted, which counts as "someone you follow" for the sections.
 * @param {Function} [options.demoted]  (person) => true if the people you follow
 *   have blocked them past the threshold (§7.3): they land under Everyone
 *   whatever else is true of them.
 * @returns {{ notices, follows, everyone, unseenFollows, unseenEveryone }}
 *   `notices` is every row, newest first; `follows` and `everyone` are it split
 *   in two, in the same order.
 */
export function buildNotices(views, { seenAt = 0, accepted = () => false, demoted = () => false } = {}) {
  const groups = new Map(); // key -> row
  const seenWho = new Map(); // key -> Set(person), so one person counts once

  for (const event of views.noticeEvents()) {
    const section = sectionOf(views, event.person, accepted, demoted);
    // One group per section as well as per thing: a stranger's like of the
    // same post never joins the row that lights the badge.
    const about = event.about?.id ?? event.target?.id ?? '';
    const key = `${section}:${event.kind}:${about}`;
    let row = groups.get(key);
    if (!row) {
      // The events arrive newest first, so the first one in is the newest and
      // its time is the row's — which is what brings a row back to the top.
      row = {
        kind: event.kind,
        key,
        section,
        about: event.about,
        target: event.target,
        who: [],
        entries: [],
        time: event.time,
        unseen: false,
        collapsed: COLLAPSED.has(event.kind),
      };
      groups.set(key, row);
      seenWho.set(key, new Set());
    }
    // A post that arrives after the row was opened by an event that lacked it.
    row.about ??= event.about;
    row.entries.push(event.entry);
    if (!seenWho.get(key).has(event.person)) {
      seenWho.get(key).add(event.person);
      row.who.push(event.person);
    }
    if (isNew(event.entry, seenAt)) row.unseen = true;
  }

  const notices = [...groups.values()].sort((a, b) => b.time - a.time || (a.key < b.key ? -1 : 1)).slice(0, MAX_NOTICES);
  const follows = notices.filter((row) => row.section === 'follows');
  const everyone = notices.filter((row) => row.section === 'everyone');
  return {
    notices,
    follows,
    everyone,
    unseenFollows: follows.filter((row) => row.unseen).length,
    unseenEveryone: everyone.filter((row) => row.unseen).length,
  };
}

/**
 * New to *this device*: `receivedAt` is our own clock and unsigned (store.js),
 * so it is monotonic here and cannot be backdated by a sender. A message that
 * arrives days late with an old `ts` is still new to me, which is what a badge
 * is about; where it sits in the list is `sortTime`, which is a different
 * question (§4.4).
 */
const isNew = (entry, seenAt) => (entry.receivedAt ?? 0) > seenAt;

/**
 * People you follow, or whose conversation you accepted — the only section the
 * badge counts and, from stage 5, the only one that may reach a phone (§4.5).
 * Someone the people you follow have blocked past the threshold is under
 * Everyone regardless, which is the same collapse the feed applies one step
 * later. `blockersAmongFollows` never demotes someone you follow yourself, so
 * that only ever moves an accepted conversation.
 */
function sectionOf(views, person, accepted, demoted) {
  if (views.isFollowing(person)) return 'follows';
  if (accepted(person) === true && demoted(person) !== true) return 'follows';
  return 'everyone';
}

/**
 * The number for the bell and the app icon (§4.6): the unseen rows from the
 * people you follow, plus the rest only if this device was asked to count them.
 * Zero while in-app notifications are off, so one switch turns off every count
 * at once rather than leaving a number nothing can clear.
 */
export function badgeCount({ unseenFollows = 0, unseenEveryone = 0 }, { noticesInApp = true, noticesEveryone = false } = {}) {
  if (!noticesInApp) return 0;
  return unseenFollows + (noticesEveryone ? unseenEveryone : 0);
}

/**
 * Write the seen mark straight to storage, for the two moments that have no
 * interface around them (§4.4): the first launch, where everything in the store
 * would otherwise be new, and the last step of a restore, where every restored
 * message has just been given a fresh `receivedAt`. Both are "nothing here is
 * news", and both would otherwise be a flood of hundreds.
 */
export async function markNoticesSeen(backend, at = Date.now()) {
  const settings = (await backend.getMeta(SETTINGS_KEY)) ?? {};
  await backend.setMeta(SETTINGS_KEY, { ...settings, [SEEN_AT_KEY]: at });
  return at;
}
