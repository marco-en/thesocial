// Derived state, computed from the logs in a store (DESIGN.md §2, "Views").
//
// Everything is per person, not per log: a person's linked devices write logs
// of their own (§3.2), and their posts, follows, likes and rewisps count as the
// person's. Profiles come from the root log only. For follows, likes and
// rewisps the latest wins across all of a person's logs, by time (see
// `byTime`).
//
// Threads (§4.3) are assembled here as well: replies grouped by the message
// they answer, rewisps folded into one feed item per post. All of it describes
// what this device happens to hold — a thread lives in the log of everyone who
// replied, so a reply count is "replies here", never a total.
//
// And the events a notification is made of (docs/NOTIFICATIONS.md §4.1): the
// likes, reposts, replies, mentions and follows that are about something of
// mine. They are read from the same loop as everything else and shaped into
// rows elsewhere (src/core/notices.js) — nothing about them is published or
// stored.

import { linkDevices } from './devices.js';
import { quoteOf, replyOf, rewispOf } from './refs.js';

export const SHORT_ID_LENGTH = 8;

// How far up a chain of replies we walk for a thread's first post or an
// entry's ancestors. Deep enough for any readable thread, and a stop in case a
// client ever writes a chain designed to be endless.
const MAX_THREAD_DEPTH = 64;

/**
 * How many notice events are carried out of a build (NOTIFICATIONS.md §4.2),
 * newest first. Everything that grows with the network is bounded, and this one
 * is bounded twice: the rows built from these are capped again (notices.js).
 */
export const MAX_NOTICE_EVENTS = 500;

/** Sort time: the author's claim, but never later than when we received it. */
export const sortTime = (entry) => Math.min(entry.msg.ts, entry.receivedAt ?? entry.msg.ts);

const newestFirst = (a, b) => sortTime(b) - sortTime(a) || (a.id < b.id ? -1 : 1);
const oldestFirst = (a, b) => sortTime(a) - sortTime(b) || (a.id < b.id ? -1 : 1);

/**
 * The counting entries of `person`'s logs of the given types, oldest first.
 * One log keeps its own order (seq), whatever its timestamps say; logs are
 * merged by time, a log's time never going backwards. Ties: root log first.
 */
function byTime(store, links, person, types) {
  const events = [];
  for (const author of links.logsOf(person)) {
    let time = 0;
    for (const entry of store.entries(author)) {
      if (!links.counts(entry)) break; // a removed device: nothing after upTo counts
      time = Math.max(time, entry.msg.ts);
      if (types.includes(entry.msg.type)) events.push({ entry, time, root: author === person ? 0 : 1 });
    }
  }
  events.sort((a, b) => a.time - b.time || a.root - b.root || a.entry.msg.seq - b.entry.msg.seq);
  return events.map((e) => e.entry);
}

/** People `me` follows, from all of their logs: Map(target -> ts of the follow). */
export function followsOf(store, me) {
  const links = linkDevices(store);
  const follows = new Map();
  for (const { msg } of byTime(store, links, me, ['follow'])) {
    const target = links.rootOf(msg.body.target);
    if (target === me) continue;
    if (msg.body.following) follows.set(target, msg.ts);
    else follows.delete(target);
  }
  return follows;
}

/**
 * People `me` blocks, from all of their logs: Map(target -> ts of the block)
 * (DESIGN.md §7.3). Read on its own, like `followsOf`, because the services
 * that act on a block — refusing a log, purging it, leaving its room — run
 * below the interface and must not wait for a whole view to be built.
 *
 * Blocking yourself is ignored rather than refused: the message is valid, and
 * dropping it would stall the rest of the log it sits in (§4).
 */
export function blocksOf(store, me) {
  const links = linkDevices(store);
  const blocks = new Map();
  for (const { msg } of byTime(store, links, me, ['block'])) {
    const target = links.rootOf(msg.body.target);
    if (target === me) continue;
    if (msg.body.value) blocks.set(target, msg.ts);
    else blocks.delete(target);
  }
  return blocks;
}

/**
 * @param {Store}    store
 * @param {string}   me
 * @param {object}   [options]
 * @param {Function} [options.hidden]  (person) => true to keep them out of
 *   every feed and listing: someone blocked (whose log is usually purged
 *   already) or muted (whose log is kept, §7.3). Counts, names and profiles
 *   still resolve, so a thread that mentions them still reads.
 */
export function buildViews(store, me, { hidden = () => false } = {}) {
  const links = linkDevices(store);
  const personOf = links.rootOf;
  const profiles = new Map(); // person -> { name, bio, enc, seq }
  const follows = new Map(); // person -> Set(target)
  const followers = new Map(); // target -> Set(person)
  const likes = new Map(); // message id -> Set(person)
  const blocks = new Map(); // person -> Set(target) they block
  const blockedBy = new Map(); // target -> Set(person) blocking them
  const posts = []; // post entries, newest first, replies included
  const postCounts = new Map(); // person -> number of top-level posts
  const replyCounts = new Map(); // person -> number of replies
  const replies = new Map(); // message id -> the entries answering it, oldest first
  const rewisps = new Map(); // message id -> Set(person) whose latest rewisp of it is on
  const rewispsByPerson = new Map(); // person -> [{ entry, target }], newest first
  const entries = new Map(); // message id -> entry, counting messages only
  const people = new Set(); // every person with a log
  // Events that may be about me (NOTIFICATIONS.md §4.1), collected as the logs
  // are read and resolved below: { kind, entry, person, id, ref }. `id` is the
  // message of mine it concerns and `ref` the pointer the event itself carries,
  // which a like has not got — a like's `target` is a bare id, so whether it is
  // about me is a question only the finished `entries` map can answer (§4.2).
  const candidates = [];

  for (const author of store.authors()) {
    const person = personOf(author);
    people.add(person);
    if (person !== author) continue; // device logs are read with their person
    for (const log of links.logsOf(person)) {
      for (const entry of store.entries(log)) {
        if (!links.counts(entry)) break;
        const { type, body, seq } = entry.msg;
        entries.set(entry.id, entry);
        if (type === 'post') {
          posts.push(entry);
          const reply = replyOf(entry.msg);
          const counts = reply ? replyCounts : postCounts;
          counts.set(person, (counts.get(person) ?? 0) + 1);
          if (reply) {
            addToList(replies, reply.parent.id, entry);
            // Answering something of mine. The parent ref names the log it
            // lives in, so this is answerable here and now, and it stays a
            // notice even where the parent itself has not arrived (§4.3).
            if (person !== me && personOf(reply.parent.author) === me) {
              candidates.push({ kind: 'reply', entry, person, id: reply.parent.id, ref: reply.parent });
            }
          }
          // Naming me in a post (§3.1, §4.1). A mention is an author id, not a
          // ref: it concerns no message of mine, so like a follow it carries
          // nothing to look up — the post that names me is the notice. A post
          // naming several of my device logs is one notice, not one each.
          if (person !== me && body.mentions?.some((m) => personOf(m.id) === me)) {
            candidates.push({ kind: 'mention', entry, person, id: null, ref: null });
          }
        } else if (type === 'profile' && log === person) {
          profiles.set(person, { name: body.name.trim(), bio: body.bio ?? '', enc: body.enc, seq });
        }
      }
    }

    // Each of these keeps the entry its latest value came from, because a
    // notice is a thing that happened at a time, and the time is the entry's
    // (§4.4). The value is what decides whether there is anything to tell: an
    // unlike leaves nothing behind, so nothing has to remember it once was on.
    const following = new Map(); // target -> { on, entry }, last value wins
    const liked = new Map(); // message id -> { on, entry }, last value wins
    const rewisped = new Map(); // message id -> { on, entry, target }, last wins
    const blocking = new Map(); // target -> bool, last value wins
    for (const entry of byTime(store, links, person, ['follow', 'like', 'rewisp', 'block'])) {
      const { msg } = entry;
      if (msg.type === 'like') liked.set(msg.body.target, { on: msg.body.value, entry });
      else if (msg.type === 'rewisp') rewisped.set(msg.body.target.id, { on: msg.body.value, entry, target: msg.body.target });
      else if (msg.type === 'block') {
        // Blocking yourself is ignored, not refused (§7.3).
        if (personOf(msg.body.target) !== person) blocking.set(personOf(msg.body.target), msg.body.value);
      } else if (personOf(msg.body.target) !== person) {
        following.set(personOf(msg.body.target), { on: msg.body.following, entry });
      }
    }
    const targets = new Set([...following].filter(([, { on }]) => on).map(([target]) => target));
    follows.set(person, targets);
    for (const target of targets) addToSet(followers, target, person);
    for (const [target, { on }] of liked) if (on) addToSet(likes, target, person);
    // The rest of the notice candidates, from the values that won. Your own
    // actions are never a notice, whichever device of yours did them.
    if (person !== me) {
      for (const [id, { on, entry }] of liked) if (on) candidates.push({ kind: 'like', entry, person, id, ref: null });
      for (const [id, { on, entry, target }] of rewisped) {
        if (on && personOf(target.author) === me) candidates.push({ kind: 'rewisp', entry, person, id, ref: target });
      }
      for (const [target, { on, entry }] of following) {
        if (on && target === me) candidates.push({ kind: 'follow', entry, person, id: null, ref: null });
      }
    }
    const blocked = new Set([...blocking].filter(([, on]) => on).map(([target]) => target));
    blocks.set(person, blocked);
    for (const target of blocked) addToSet(blockedBy, target, person);
    for (const [id, { on, entry, target }] of rewisped) {
      if (!on) continue;
      addToSet(rewisps, id, person);
      addToList(rewispsByPerson, person, { entry, target });
    }
  }

  posts.sort(newestFirst);
  for (const list of replies.values()) list.sort(oldestFirst);
  for (const list of rewispsByPerson.values()) list.sort((a, b) => newestFirst(a.entry, b.entry));

  // A reply names the first post of its thread, but that claim is the
  // replier's. Once the parent is held, the parent's own root wins: a reply
  // that claims a popular post as its root is moved to the thread it really
  // belongs to as soon as the chain arrives.
  const threadRoots = new Map(); // reply id -> the id of its thread's first post
  function threadRootId(entry, depth = 0) {
    const reply = replyOf(entry.msg);
    if (!reply) return entry.id;
    const known = threadRoots.get(entry.id);
    if (known) return known;
    const parent = entries.get(reply.parent.id);
    const root = parent && depth < MAX_THREAD_DEPTH ? threadRootId(parent, depth + 1) : reply.root.id;
    threadRoots.set(entry.id, root);
    return root;
  }

  const threadCounts = new Map(); // first post of a thread -> replies held anywhere under it
  for (const entry of posts) {
    if (!replyOf(entry.msg)) continue;
    const root = threadRootId(entry);
    threadCounts.set(root, (threadCounts.get(root) ?? 0) + 1);
  }

  const authorOf = (entry) => personOf(entry.msg.author);
  const following = follows.get(me) ?? new Set();
  const mine = (person) => person === me || following.has(person);
  // Someone blocked or muted (§7.3). Never ourselves, whatever a stray message
  // says, so a log can't hide its own person from them.
  const isHidden = (author) => {
    const person = personOf(author);
    return person !== me && hidden(person) === true;
  };
  const visible = (entry) => !isHidden(entry.msg.author);

  /**
   * Feed items: { id, post, target, rewispedBy, time }. One item per post, so
   * a post rewisped by three people you follow is one item, and a post you
   * already have from its author gains the rewisp attribution rather than a
   * second item. Its place in the feed is the newest of the events that put it
   * there, which is what a rewisp is for. `post` is null while a rewisped post
   * hasn't arrived; `target` then says which log to look in.
   */
  function feedItems(postEntries, rewispEvents) {
    const items = new Map();
    const itemFor = (id) => {
      let item = items.get(id);
      if (!item) items.set(id, (item = { id, post: null, target: null, rewispedBy: [], time: 0 }));
      return item;
    };
    for (const entry of postEntries) {
      const item = itemFor(entry.id);
      item.post = entry;
      item.time = Math.max(item.time, sortTime(entry));
    }
    const byTarget = new Map();
    for (const event of rewispEvents) {
      // A rewisp pointing at a hidden person's post is hidden with it (§4.3),
      // and a hidden author's log is never fetched for one.
      if (isHidden(event.target.author)) continue;
      addToList(byTarget, event.target.id, event);
    }
    for (const [id, events] of byTarget) {
      const post = entries.get(id);
      if (post && post.msg.type !== 'post') continue; // only posts travel on
      if (post && !visible(post)) continue;
      events.sort((a, b) => newestFirst(a.entry, b.entry));
      const item = itemFor(id);
      if (post) item.post = post;
      else item.target = events[0].target;
      item.rewispedBy = events.map((event) => event.person);
      item.time = Math.max(item.time, sortTime(events[0].entry));
    }
    return [...items.values()].sort((a, b) => b.time - a.time || (a.id < b.id ? -1 : 1));
  }

  const rewispEventsOf = (person) => (rewispsByPerson.get(person) ?? []).map((event) => ({ person, ...event }));

  /**
   * The candidates that really are about me, newest first
   * (NOTIFICATIONS.md §4.1): { kind, entry, person, about, target, time }.
   *
   *   kind    'like' | 'rewisp' | 'reply' | 'mention' | 'follow'
   *   entry   the event itself — the like, the repost, the reply, the post
   *           that named me
   *   person  who did it, never me and never anyone hidden
   *   about   my message it concerns, as an entry, or null
   *   target  the ref of that message, for looking it up when it is not held;
   *           null for a follow or a mention, which concern no message of mine
   *   time    `sortTime` of the event, which is what the rows are ordered by;
   *           whether it is *new* is `entry.receivedAt`, and nothing else (§4.4)
   *
   * It runs after the loop above rather than in it, because `entries` is only
   * complete here: a like of my post can be read before the post is indexed.
   * Computed once per build, and only if somebody asks.
   */
  let noticeEvents = null;
  function resolveNotices() {
    const out = [];
    for (const candidate of candidates) {
      const { kind, entry, person, id, ref } = candidate;
      if (isHidden(person)) continue;
      // A follow and a mention each concern nothing of mine: the event is the
      // whole of what happened, and there is no message to resolve or to wait
      // for. The post that names me is `entry`, as a reply's is.
      if (kind === 'follow' || kind === 'mention') {
        out.push({ kind, entry, person, about: null, target: null, time: sortTime(entry) });
        continue;
      }
      const about = entries.get(id) ?? null;
      // Held wins over claimed: a reply or repost can name any log as its
      // target's, so once the message itself is here, it says whose it is.
      if (about && (authorOf(about) !== me || about.msg.type !== 'post')) continue;
      // A like of something this device does not hold is not a notice — it
      // cannot be, there is nothing to say it is about (§4.1). It becomes one
      // by itself when the post arrives, because none of this is stored.
      if (!about && !ref) continue;
      out.push({ kind, entry, person, about, target: about ? { id: about.id, author: about.msg.author } : ref, time: sortTime(entry) });
    }
    out.sort((a, b) => b.time - a.time || (a.entry.id < b.entry.id ? -1 : 1));
    return out.slice(0, MAX_NOTICE_EVENTS);
  }

  const view = {
    me,
    profiles,
    follows,
    followers,
    likes,
    posts,
    replies,
    rewisps,
    following,

    /** The person a log belongs to: its root id, or the log's own id. */
    personOf,
    /** The person who wrote an entry, whichever of their devices it came from. */
    authorOf,
    /** A person's devices, removed ones included: [{ key, name, active, upTo, since }]. */
    devicesOf: (person) => links.devicesOf(person),
    /** Display name, or null if the person never published a profile. */
    nameOf: (author) => profiles.get(personOf(author))?.name ?? null,
    isFollowing: (author) => following.has(personOf(author)),
    likesOf: (messageId) => likes.get(messageId) ?? EMPTY_SET,
    followersOf: (author) => followers.get(personOf(author)) ?? EMPTY_SET,
    followingOf: (author) => follows.get(personOf(author)) ?? EMPTY_SET,
    postCountOf: (author) => postCounts.get(personOf(author)) ?? 0,
    replyCountBy: (author) => replyCounts.get(personOf(author)) ?? 0,

    /**
     * Blocking (§7.3), all per person. `blockedBy` is everyone we hold a block
     * from; `blockersAmongFollows` narrows it to the people you follow, which
     * is the only count the interface ever shows — a global one is brigadable
     * by anyone willing to make keypairs (§12).
     */
    blocks,
    blockedBy: (author) => blockedBy.get(personOf(author)) ?? EMPTY_SET,
    blocksOf: (author) => blocks.get(personOf(author)) ?? EMPTY_SET,
    blockersAmongFollows: (author) => {
      const person = personOf(author);
      if (mine(person)) return EMPTY_SET; // never demote yourself or someone you follow
      const blockers = blockedBy.get(person);
      if (!blockers) return EMPTY_SET;
      return new Set([...blockers].filter((blocker) => blocker !== me && following.has(blocker)));
    },
    /** True if this person is blocked or muted here: kept out of feeds and listings. */
    isHidden,

    /** What happened to something of mine, newest first (see resolveNotices). */
    noticeEvents: () => (noticeEvents ??= resolveNotices()),

    /** The entry with this id if this device holds it and it counts, else null. */
    entryOf: (id) => entries.get(id) ?? null,
    /**
     * Every post that reached this device, newest first, minus the hidden
     * people's. `posts` itself stays whole, because resolving a reply's
     * ancestors or a quote's target has to see what is there whoever wrote it;
     * this is the list a reader is shown.
     */
    everyone: () => posts.filter(visible),
    /** Someone's top-level posts, newest first (their replies are separate). */
    postsBy: (author) => posts.filter((e) => authorOf(e) === personOf(author) && !replyOf(e.msg)),
    /** Someone's replies, newest first. */
    repliesBy: (author) => posts.filter((e) => authorOf(e) === personOf(author) && replyOf(e.msg)),
    /** Someone's rewisps that are on: [{ entry, target }], newest first. */
    rewispsBy: (author) => rewispsByPerson.get(personOf(author)) ?? EMPTY_LIST,

    /** The replies to a message that reached this device, oldest first. */
    repliesTo: (messageId) => (replies.get(messageId) ?? EMPTY_LIST).filter(visible),
    /** Direct replies held here. Not a total: see the note at the top. */
    replyCountOf: (messageId) => (replies.get(messageId) ?? EMPTY_LIST).filter(visible).length,
    /** Replies held anywhere under a thread's first post. */
    threadCountOf: (rootId) => threadCounts.get(rootId) ?? 0,
    /** The first post of an entry's thread: verified through the parent where held, claimed otherwise. */
    threadRootOf: (entry) => threadRootId(entry),
    /** The chain above an entry, oldest first, as far as this device holds it. */
    ancestorsOf: (entry) => {
      const chain = [];
      for (let current = entry, i = 0; i < MAX_THREAD_DEPTH; i++) {
        const reply = replyOf(current.msg);
        const parent = reply && entries.get(reply.parent.id);
        if (!parent) break;
        chain.push((current = parent));
      }
      return chain.reverse();
    },
    /** People whose latest rewisp of a message is on. */
    rewispsOf: (messageId) => rewisps.get(messageId) ?? EMPTY_SET,
    /**
     * The refs a reply to this entry carries: the entry as parent, and the
     * first post of its thread as root — verified where we hold the chain, and
     * otherwise the claim the parent passes on. `author` is the log each lives
     * in, which is what makes it findable (§4.3).
     */
    replyRefsTo: (entry) => {
      const parent = { id: entry.id, author: entry.msg.author };
      const reply = replyOf(entry.msg);
      if (!reply) return { parent, root: parent };
      const root = entries.get(threadRootId(entry));
      return { parent, root: root ? { id: root.id, author: root.msg.author } : reply.root };
    },
    /** The post a quote rewisp carries, if this device holds it. */
    quotedBy: (entry) => {
      const quote = quoteOf(entry.msg);
      if (!quote || isHidden(quote.author)) return null;
      const post = entries.get(quote.id);
      return post?.msg.type === 'post' && visible(post) ? post : null;
    },

    /**
     * Your feed: top-level posts and quotes by you and the people you follow,
     * their rewisps, and their replies to you or to someone you follow — a
     * reply to a stranger is half a conversation, so it stays on their page.
     */
    homeFeed: () =>
      feedItems(
        posts.filter((entry) => {
          if (!mine(authorOf(entry)) || !visible(entry)) return false;
          const reply = replyOf(entry.msg);
          return !reply || mine(personOf(reply.parent.author));
        }),
        [me, ...following].filter((person) => !isHidden(person)).flatMap(rewispEventsOf),
      ),
    /** Someone's page: their top-level posts and their rewisps, newest first. */
    personFeed: (author) => {
      const person = personOf(author);
      return feedItems(
        posts.filter((entry) => authorOf(entry) === person && !replyOf(entry.msg)),
        rewispEventsOf(person),
      );
    },
    /**
     * Every person worth listing: anyone whose profile has arrived, anyone who
     * has written a post, and anyone **you** follow. Hidden people are left
     * out, so they are neither listed nor counted; `blocks` and `blockedBy`
     * still name them, which is what the Blocks settings read to offer taking
     * it back.
     *
     * Holding a log earns no place here, however valid its messages, because
     * two kinds of log are not people (DESIGN.md §3):
     *
     *   - **A page load.** Opening the site creates an identity, and the prekey
     *     bundle a device published at first run made that a log of one
     *     message. Open replication (§7) hands every log to everyone, so a
     *     crawler, or anyone who looked once and left, arrived everywhere as a
     *     nameless row. Builds since publish nothing until the person writes
     *     something (sessions.js), but the logs already out there stay.
     *   - **A seed** (docs/SEED.md), whose log holds follows and nothing else.
     *     It is infrastructure, and an archive seed follows whatever the people
     *     list hands it — which is why "somebody follows them" cannot be what
     *     puts a nameless log on the page: the seed's 24 follows would put back
     *     every page load this rule leaves out. Your own follows do count: a
     *     follow by id arrives before the log does, and what you chose to
     *     follow you have to be able to see and undo.
     *
     * Nobody is hidden by this — `#/u/<id>` renders for any id, and a post in a
     * feed still carries its author. What is withheld is a place in a list.
     */
    knownAuthors: () =>
      new Set(
        [...people, ...followers.keys()].filter(
          (person) =>
            !isHidden(person) &&
            (profiles.has(person) || (postCounts.get(person) ?? 0) + (replyCounts.get(person) ?? 0) > 0 || following.has(person)),
        ),
      ),
  };
  return view;
}

const EMPTY_SET = Object.freeze(new Set());
const EMPTY_LIST = Object.freeze([]);

function addToSet(map, key, value) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

function addToList(map, key, value) {
  let list = map.get(key);
  if (!list) map.set(key, (list = []));
  list.push(value);
}

export const shortId = (id) => id.slice(0, SHORT_ID_LENGTH);
