// Writing a mention (docs/NOTIFICATIONS.md §3.4), as three functions with no
// interface around them: the query under the caret, who that query could mean,
// and the spans a post ends up carrying (§3.1). The popup that uses them is
// src/ui/components/MentionComplete.jsx, and what it writes is checked by the
// rule frozen at release 1 (`isMentionList` in src/core/feed.js) — a writer
// that gets this wrong is refused by the same function every reader checks a
// mention with, which is what keeps release 2 from forking release 1's logs
// (§2).
//
// Nothing here maintains an offset while somebody types. The text can be
// edited anywhere at any time, so what is remembered while writing is *who was
// picked*, and the offsets are worked out once, at submit, by looking for the
// name in the final text.

import { LIMITS } from '../../core/feed.js';
import { shortId } from '../../core/views.js';

/** Characters after the `@`: past this, what is being typed is not a name. */
export const MENTION_QUERY_MAX = 32;
/** A name of three words is a name; more spaces than that means the sentence moved on. */
const MENTION_QUERY_SPACES = 2;
/** How many people the popup offers. */
export const MENTION_CANDIDATES = 10;

const NEWLINE = /[\n\r\u2028\u2029]/;
/**
 * What may sit just before the `@`: the start of the text, whitespace, or an
 * opening bracket in any script (`\p{Ps}` is `(`, `[`, `{`, `「`, `（`…). The
 * mirror of the renderer's rule that a mention cannot hide inside an email
 * address (§3.3) — here it means a popup does not fight someone typing one.
 */
const BEFORE_MENTION = /[\s\p{Ps}]/u;
/** Word starts inside a name, so `en` finds "Marco Ennilo". */
const WORD_BREAK = /[\s\p{P}\p{S}]+/u;

/** A collator that ignores case and accents, as the completion matches by. */
export const mentionCollator = (language) => new Intl.Collator(language, { sensitivity: 'base' });

/**
 * The text a mention of `id` is written as: the name it publishes, whitespace
 * collapsed so the span is one line and one piece, or the short id where no
 * profile has arrived — which is exactly what the card shows for a person it
 * has no name for (§3.3), so the author reads what the reader will.
 */
export const mentionLabel = (name, id) => (name?.trim() ? name.trim().replace(/\s+/g, ' ') : shortId(id));

/**
 * What is being typed under the caret, as `{ at, query }`, or null when the
 * caret is not in a mention: the last `@` before it that starts the text or
 * follows whitespace or an opening bracket, and what follows that `@` up to
 * the caret — stopping at a newline, at `MENTION_QUERY_MAX` characters, and at
 * a third space. An empty query is legal and means "the likeliest people".
 */
export function mentionQuery(text, caret) {
  const before = text.slice(0, Math.max(0, Math.min(caret ?? text.length, text.length)));
  const at = before.lastIndexOf('@');
  if (at === -1) return null;
  if (at > 0 && !BEFORE_MENTION.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (query.length > MENTION_QUERY_MAX || NEWLINE.test(query)) return null;
  if ((query.match(/ /g)?.length ?? 0) > MENTION_QUERY_SPACES) return null;
  return { at, query };
}

const wordsOf = (name) => name.split(WORD_BREAK).filter(Boolean);

/**
 * Whether `query` names this person: a prefix of their name, a prefix of a word
 * inside it, or a prefix of their id — which is how you name the right one of
 * two people called the same thing, and the only thing that works before a
 * profile has arrived. Names are compared with a collator, so case and accents
 * do not matter; ids are compared as they are, because two ids differing by a
 * letter's case are two people.
 */
function matchesQuery(query, id, name, collator) {
  if (!query) return true;
  if (id.startsWith(query)) return true;
  if (!name) return false;
  const starts = (word) => word.length >= query.length && collator.compare(word.slice(0, query.length), query) === 0;
  return starts(name) || wordsOf(name).some(starts);
}

/**
 * Who the query could mean, best first and at most `limit` of them (§3.4):
 *
 *   1. the people in the thread being answered, the parent's author first —
 *      most mentions are written in a reply and name somebody already in it
 *   2. the people you follow
 *   3. the people who follow you
 *   4. everyone else this device lists
 *
 * Yourself is not offered, as nowhere else in the app offers you to yourself,
 * and anyone hidden by a block or a mute is left out — silencing someone and
 * then being handed their name is the sort of thing a mute exists to prevent.
 * Within a tier the order is the app's own order for people: those with a name
 * first, by name in the language being read, then by id.
 *
 * `views` is used through four of its functions only, so the ranking can be
 * tested over a fixture rather than over a store.
 */
export function mentionCandidates({ views, me, chain = [], query = '', collator = mentionCollator(), limit = MENTION_CANDIDATES }) {
  const nameOf = (id) => views.nameOf(id);
  const rank = new Map(); // id -> tier, first claim wins
  const add = (tier) => (id) => {
    if (!id || id === me || rank.has(id) || views.isHidden(id)) return;
    rank.set(id, tier);
  };
  chain.forEach(add(0));
  [...views.followingOf(me)].forEach(add(1));
  [...views.followersOf(me)].forEach(add(2));
  [...views.knownAuthors()].forEach(add(3));

  const tiers = [[], [], [], []];
  for (const [id, tier] of rank) tiers[tier].push(id);
  for (let tier = 1; tier < tiers.length; tier++) {
    tiers[tier].sort(
      (a, b) =>
        (nameOf(a) ? 0 : 1) - (nameOf(b) ? 0 : 1) ||
        collator.compare(nameOf(a) ?? '', nameOf(b) ?? '') ||
        (a < b ? -1 : a > b ? 1 : 0),
    );
  }
  return tiers
    .flat()
    .filter((id) => matchesQuery(query, id, nameOf(id), collator))
    .slice(0, limit);
}

/**
 * The `mentions` a post carries, worked out at submit from the text as it
 * finally stands and the people who were picked while writing it (§3.4).
 *
 * Each pick is matched by searching the text for `@Name`, left to right, and
 * each occurrence is claimed by at most one pick — so two people with the same
 * display name get the occurrences in the order they were picked, which is the
 * one thing this design accepts getting cosmetically wrong rather than
 * inventing a syntax to disambiguate. A pick whose text the author edited away
 * is simply not in the post, which is the right reading of having deleted it.
 *
 * The result satisfies the frozen rule of §3.2 for this text: spans inside it,
 * each starting at its `@`, strictly ascending, non-overlapping, distinct ids,
 * and no more than `LIMITS.mentions` of them — the earliest in the text when
 * there are more, since what a reader sees first is what the author put first.
 */
export function resolveMentions(text, picked) {
  const spans = [];
  const claimed = []; // [at, end) of the text already spoken for
  for (const { id, name } of picked ?? []) {
    // One span per person: the frozen rule wants distinct ids, so naming
    // somebody twice names them once and leaves the rest as the text it is.
    if (!id || spans.some((span) => span.id === id)) continue;
    const needle = `@${mentionLabel(name, id)}`;
    for (let from = 0; from <= text.length - needle.length; ) {
      const at = text.indexOf(needle, from);
      if (at === -1) break;
      const end = at + needle.length;
      if (claimed.some(([start, stop]) => at < stop && start < end)) {
        from = at + 1;
        continue;
      }
      spans.push({ at, len: needle.length, id });
      claimed.push([at, end]);
      break;
    }
  }
  return spans.sort((a, b) => a.at - b.at).slice(0, LIMITS.mentions);
}
