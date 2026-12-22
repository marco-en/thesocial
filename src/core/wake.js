// Wake keys and who may use one (docs/NOTIFICATIONS.md §5.3, §5.4).
//
// A wake key is a subscription at the browser vendor's push service plus the
// VAPID keypair it was made with. **It is a key that makes somebody's phone
// buzz, and nothing else checks it**: there is no server of ours in the path
// to ask, so whoever holds it can ring that phone. That is the whole security
// model, and it is why the rules about it are gathered in one short file
// instead of spread through a service — the set of people who may hold one,
// and the far smaller set of moments at which one may be used, should be
// readable in a sitting.
//
// The rules, in full:
//
//   - **Who holds a key of yours**: the people you follow and the people whose
//     conversation you accepted. Nobody else is sent one. That is the same set
//     the badge counts (§4.5), so a push only ever carries a notice that would
//     have lit the bell anyway.
//   - **Who sends a given push**: only the person who did the thing, from the
//     device they did it on. Everyone you follow holds a key that would let
//     them push anything; none of them may. A notice is pushed by exactly one
//     device, which is what keeps this sentence short enough to be checked.
//   - **How often**: at most ten to one person an hour, nothing about an event
//     older than an hour, and two pushes about the same event collapse at the
//     push service into the one notification they should have been.
//
// Everything here is a pure function. The state, the clock and the network are
// in push-outbox.js; the encryption is in push.js.

import { isAuthorId, LIMITS } from './feed.js';
import { isB64url } from './encoding.js';

export const WAKE_VERSION = 1;
export const WAKE_KIND = 'wake-key';

/**
 * How many wake keys are kept per person: one per device of theirs, and a
 * sender pushes to all of them because it cannot know which one they are
 * holding. Eight is MAX_RECIPIENTS, for the same reason: a person with more
 * devices than that is not a case this design is for.
 */
export const MAX_WAKE_KEYS = 8;

/** Nothing older than this is pushed (§5.6). See the note on the window below. */
export const WAKE_FRESH_MS = 60 * 60 * 1000;

/**
 * How long a wake key this device hands out is good for, and how close to the
 * end of that the app re-subscribes and hands out a fresh one.
 *
 * An `exp` is the one thing in a wake key that limits the damage of having
 * given one to somebody who turned out not to deserve it: there is no server
 * to revoke anything at, so a key that never expired would ring that phone for
 * as long as the subscription lived. A month is short enough to matter and
 * long enough that a device used now and then keeps working.
 */
export const WAKE_KEY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const WAKE_KEY_RENEW_MS = 7 * 24 * 60 * 60 * 1000;

/** At most this many pushes to one person per `WAKE_RATE_WINDOW_MS`. */
export const WAKE_RATE = 10;
export const WAKE_RATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * How many characters of an event's id become its `Topic`. RFC 8030 §5.4
 * allows 32 of the base64url alphabet, and a message id is already a SHA-256
 * in that alphabet, so this is a prefix and not a transformation.
 *
 * 22 characters is 132 bits of a hash: more than enough that two different
 * events never collapse into one notification, which is the only way this
 * could ever lose something.
 */
export const TOPIC_LENGTH = 22;

/** The `Topic` for an event, so a retry replaces its own earlier attempt (§5.6). */
export const topicOf = (eventId) => String(eventId).slice(0, TOPIC_LENGTH);

/**
 * An endpoint is a URL at the vendor's push service, and it is the secret: it
 * is the whole of what someone needs, beyond the keys travelling beside it, to
 * ring the phone. Checked for shape only — there is no list of allowed hosts
 * here, because a browser vendor may use whatever host it likes and an app
 * that refused an unknown one would break on a browser nobody has shipped yet.
 */
const MAX_ENDPOINT_LENGTH = 1024;

const isEndpoint = (value) => {
  if (typeof value !== 'string' || value.length < 12 || value.length > MAX_ENDPOINT_LENGTH) return false;
  try {
    // https only: a push to an http endpoint would hand the ciphertext and the
    // VAPID token to anybody on the path, and no real push service uses one.
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasExactKeys = (obj, keys) =>
  isPlainObject(obj) && keys.every((k) => hasOwn(obj, k)) && Object.keys(obj).every((k) => keys.includes(k));

/**
 * The subscription half: where to post, and the two values RFC 8291 encrypts
 * to. `p256dh` is an uncompressed P-256 point (65 bytes) and `auth` is 16
 * bytes, both base64url, which is exactly what `PushSubscription.toJSON()`
 * hands over.
 */
export const isSubscription = (sub) =>
  hasExactKeys(sub, ['endpoint', 'p256dh', 'auth']) && isEndpoint(sub.endpoint) && isB64url(sub.p256dh, 87) && isB64url(sub.auth, 22);

/**
 * A wake key as it arrives, which is as untrusted as any other payload: it
 * came out of a conversation, so it came from somebody we know, and that is
 * not the same as a value worth storing.
 *
 * `sub: null` takes the key back (§5.3) — the one shape with no subscription
 * in it, and the reason the two halves are checked separately.
 */
export function isWakeKey(payload) {
  return (
    hasExactKeys(payload, ['v', 'kind', 'sub', 'vapid', 'exp']) &&
    payload.v === WAKE_VERSION &&
    payload.kind === WAKE_KIND &&
    (payload.sub === null || isSubscription(payload.sub)) &&
    hasExactKeys(payload.vapid, ['pub', 'priv']) &&
    isB64url(payload.vapid.pub, 87) &&
    isB64url(payload.vapid.priv, 43) &&
    Number.isSafeInteger(payload.exp) &&
    payload.exp >= 0
  );
}

/** The payload of a wake key, checked before it is handed to anybody. */
export function wakePayloadOf({ sub, vapid, exp }) {
  const payload = { v: WAKE_VERSION, kind: WAKE_KIND, sub: sub ?? null, vapid, exp };
  if (!isWakeKey(payload)) throw new TypeError('invalid wake key');
  return payload;
}

/**
 * Take one wake key into the set held for a person: newest first, at most
 * `MAX_WAKE_KEYS`, and one entry per device.
 *
 * A device is identified by its **VAPID public key**, not by its endpoint: an
 * endpoint is rotated by the push service whenever it feels like it (§5.7) and
 * a device that re-subscribes keeps the keypair it generated, so keying off
 * the endpoint would fill the eight slots with one phone. It also makes taking
 * a key back possible at all — a `sub: null` key names no endpoint, so what it
 * takes back is whatever this device had subscribed with.
 */
export function keepWakeKey(keys, payload, at) {
  const rest = keys.filter((key) => key.vapid.pub !== payload.vapid.pub && key.sub.endpoint !== payload.sub?.endpoint);
  if (!payload.sub) return rest.slice(0, MAX_WAKE_KEYS);
  return [{ sub: payload.sub, vapid: payload.vapid, exp: payload.exp, at }, ...rest].slice(0, MAX_WAKE_KEYS);
}

/** The keys of a set that have not expired. An `exp` is a promise, so it is read and not trusted. */
export const liveWakeKeys = (keys, now) => keys.filter((key) => key.exp > now);

/**
 * What one message of ours should wake somebody for: `[{ k, to, m }]`, the
 * fields of the payload §5.5 describes, minus the ones the sender fills in.
 *
 * Two filters, and both of them are §5.4 rather than an optimisation:
 *
 *   - the entry has to sit in **this device's own log**. Not this person's:
 *     a like written on a phone and replicated to a laptop was already pushed
 *     by the phone, and the laptop pushing it again is a second buzz for one
 *     act.
 *   - the act has to concern **somebody else**. Liking your own post, naming
 *     yourself, following yourself: real, and nobody's news.
 *
 * Nothing taken back is an event — an unlike, an unfollow, a repost switched
 * off — for the same reason the notifications screen does not show one (§4.1).
 *
 * @param {object} entry   a store entry: { id, msg, receivedAt }
 * @param {object} options
 * @param {string} options.author     this device's log id
 * @param {string} options.me         this person's id
 * @param {Function} options.authorOf (messageId) => the log that holds it, or null
 * @param {Function} [options.personOf] (log) => the person who writes it
 */
export function pushEventsFor(entry, { author, me, authorOf, personOf = (log) => log }) {
  if (entry?.msg?.author !== author) return [];
  const { type, body } = entry.msg;
  const to = (log) => (log ? personOf(log) : null);
  const events = [];
  const add = (k, person, m = null) => {
    if (person && person !== me && !events.some((event) => event.to === person)) events.push({ k, to: person, m });
  };

  if (type === 'like' && body.value === true) {
    add('like', to(authorOf(body.target)), body.target);
  } else if (type === 'rewisp' && body.value === true) {
    add('repost', to(body.target.author), body.target.id);
  } else if (type === 'follow' && body.following === true) {
    add('follow', personOf(body.target));
  } else if (type === 'post') {
    // A reply first, so that naming the person you are replying to is one
    // notice and not two. `m` is the reply itself: what the notification
    // offers to open is the thing that was written, not the thing it answers.
    if (body.reply) add('reply', to(body.reply.parent.author), entry.id);
    for (const mention of body.mentions ?? []) add('mention', mention.id, entry.id);
  }
  return events.slice(0, LIMITS.mentions + 1);
}

/**
 * The payload a push carries (§5.5). **No text, ever**: a kind, who did it,
 * which message, and when. The name on the lock screen is assembled by the
 * receiving device out of the profile it already holds, so the only things
 * that travelled were a key and a kind.
 *
 * What reads one back is in src/sw-notify.js, deliberately not here: the
 * worker cannot import this file, and a reader sharing a module with its
 * writer is a reader that can be wrong in the same way.
 */
export function pushPayloadOf({ k, a, m = null, ts }) {
  const payload = { v: WAKE_VERSION, k, a, ts };
  if (m) payload.m = m;
  return payload;
}
