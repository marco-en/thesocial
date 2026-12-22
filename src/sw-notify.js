// What a push turns into on a lock screen (docs/NOTIFICATIONS.md §5.5).
//
// This file is **inlined into dist/sw.js by the build** (vite.config.js), not
// imported by it: a service worker written from a template is one file, and
// one file is what makes the precache and the per-build cache name mean what
// they say. So nothing here imports anything, and nothing here may — which is
// also why the validation of a push payload lives here rather than beside the
// code that writes one (core/wake.js). A reader that shares a module with its
// writer is a reader that can be wrong in the same way.
//
// It is a plain module all the same, so `test/push.test.js` imports it and
// tests it as a function. That is unit 5.5's whole trick: the handlers in
// sw.js cannot be tested in any harness — a real push needs a real push
// service — so everything that could be wrong is moved out of them and into
// here, and what is left over there is a shell thin enough to read.
//
// Two rules it exists to keep:
//
//   **No text ever travelled.** The payload carries a kind and an id. The name
//   on the lock screen is read from the profile this device already holds, and
//   is "Someone" when it holds none. A sender cannot put a word in front of
//   anybody.
//
//   **The detail setting is the reader's, and is applied here.** A person who
//   wants nothing on a lock screen but "New activity" gets that whatever the
//   sender sent, because the choice is enforced on the device that shows the
//   notification rather than trusted to the device that caused it.

/** The kinds a push may carry: the five of §4.1, plus the one that says nothing. */
export const PUSH_KINDS = ['like', 'repost', 'reply', 'mention', 'follow', 'any'];

const ID = /^[A-Za-z0-9_-]{43}$/;

/**
 * A decrypted push payload, checked: `{ k, a, m, ts }`, or null.
 *
 * As untrusted as anything else that arrives from outside: the push service
 * cannot read it, which is not the same as nobody having written it. A payload
 * that does not check out shows nothing — and `userVisibleOnly` means a push
 * that shows nothing costs the subscription, which is the right price for a
 * sender putting rubbish on somebody's phone.
 */
export function readPushPayload(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.v !== 1) return null;
  const { k, a, m, ts } = value;
  if (!PUSH_KINDS.includes(k)) return null;
  const at = Number.isSafeInteger(ts) && ts >= 0 ? ts : 0;
  if (k === 'any') return { k, a: null, m: null, ts: at };
  if (typeof a !== 'string' || !ID.test(a)) return null;
  if (m !== undefined && m !== null && (typeof m !== 'string' || !ID.test(m))) return null;
  return { k, a, m: m ?? null, ts: at };
}

/**
 * The notification to show, or null if there is nothing to show.
 *
 * `strings` is the handful of lines this needs, in the reader's own language,
 * left in storage by the app the last time it ran (§5.5 as built): a worker
 * has no interface around it and cannot reach the message catalogues, and a
 * notification in English on a French phone is worse than the one line of
 * state this costs.
 *
 * @param {object} payload   as `readPushPayload` returns it
 * @param {object} [options]
 * @param {string|null} [options.name]  the author's display name, if held here
 * @param {object} [options.strings]    `{ like, repost, reply, mention, follow, any, someone }`
 * @param {'who'|'any'} [options.detail] what this person allows on a lock screen
 */
export function notificationFor(payload, { name = null, strings = {}, detail = 'who' } = {}) {
  const read = readPushPayload(payload);
  if (!read) return null;
  const say = (key, fallback) => strings[key] || fallback;

  // "Just new activity", either because this person asked for that or because
  // the sender sent nothing more (§5.5). Nothing identifying either way.
  if (detail !== 'who' || read.k === 'any') {
    return { title: say('any', 'New activity'), tag: 'any', hash: '#/notifications', renotify: true };
  }

  const who = name || say('someone', 'Someone');
  const line = say(read.k, DEFAULTS[read.k]).replace('{who}', who);
  return {
    title: line,
    // One notification per thing, so a retry and a second device pushing the
    // same event replace each other here as well as at the push service
    // (§5.6). Without a message to name, the kind and the person are the thing.
    tag: read.m ? `${read.k}:${read.m}` : `${read.k}:${read.a}`,
    hash: '#/notifications',
    renotify: false,
  };
}

/** The English lines, used only when the app has not left better ones behind. */
const DEFAULTS = {
  like: '{who} liked your post',
  repost: '{who} reposted your post',
  reply: '{who} replied to you',
  mention: '{who} mentioned you',
  follow: '{who} followed you',
};
