# Mentions and notifications — design

Status: settled · **all five stages built** (in-app notifications §9.1; mentions release 1
§9.2, release 2 §9.3, conversations §9.4; push §9.5) · **one thing is still owed**: the
probe of unit 5.1 is written and has not been run against the three real push services
(§5.2) · Last updated: 2026-12-22

Two things the social network is missing: a way to **name someone in a post** so that the
name is a link to them and they get told, and a **place where the things that happened to
you are collected** — likes, reposts, replies, mentions. And on a phone where the app is
installed, a notification that arrives when the app is not running.

This document is the design for all three. It is written against
[DESIGN.md](DESIGN.md) (the message format §4, derived state §2, blocking §7.3, the
threat model §11) and [INSTALL.md](INSTALL.md) (the service worker, the manifest), and it
replaces the one line those two currently say about notifications — that they "still want
a server to push from, which is the one thing there is not". §5 is the argument that this
is not true: a push service is not a server we would have to operate, and a peer's browser
can post to one directly.

What is built is §4 — `noticeEvents()` in [views.js](../src/core/views.js),
[notices.js](../src/core/notices.js), the screen at `#/notifications`, the bell, the read
mark, the icon badge and the settings card, now with **all five kinds** — and **both halves
of §3**: a `mentions` field a post may carry (§3.1), the frozen validator that admits it
(§3.2), the renderer that turns it into a link to a person (§3.3), and now the `@`
completion that writes one (§3.4) — the query under the caret, the ranking, the offsets
resolved at submit, and the popup in the composer. Release 2 is a **deploy** a day behind
release 1, not a commit behind it (§2): the two were written in one sitting, as §9 said
they could be, and what the day governs is the order they go out in.

**§5 is built too**, which was the half this document existed to argue was possible:
[push.js](../src/core/push.js) encrypts a payload to a subscription's keys (RFC 8291) and
signs for it (RFC 8292), [wake.js](../src/core/wake.js) holds the rules about who may ring
whose phone, [push-outbox.js](../src/core/push-outbox.js) is the sender, the wake key is a
payload in a conversation like any other, and [sw.js](../src/sw.js) wakes and shows a line
assembled out of what the device already held. It is off by default and says what it costs
before it asks (§5.9). One thing is genuinely not done and is marked everywhere it
matters: the probe of §5.2 is written (`npm run probe:push`) and nobody has yet pressed its
button in Chrome, Firefox and Safari. **Until that has happened, the claim this whole
section rests on — that a push service answers a cross-origin POST from a page — is still a
claim**, and the code is written so that a vendor who refuses is one person who never gets
woken rather than an error anybody reads.

Lines marked *as built* below are where the code refines or differs from what was planned;
everything else reads as it was written. Nothing in this document is a design only.

Every decision this document once left open has been taken; they are recorded with their
answers in §11. The words it uses for its own pieces are the plainest ones available, and
only three are its own: a **notice** is one row on the notifications screen, a **wake key**
is what you hand somebody so their browser can make your phone buzz, and **the wait** is the
gap between the release that accepts a new field and the release that writes one.

---

## 0. What this adds, at a glance

| Piece | Where | New on the wire? |
|-------|-------|------------------|
| A mention in a post **(accepted)** | `mentions` in a `post` body | **Yes** — a new body field, and so a two-release deploy (§2) |
| A mention rendered as a link to `#/u/<id>` **(built)** | `src/ui/components/posts.jsx` | No |
| `@` completion while typing | `src/ui/components/Composer.jsx` | No |
| A mention as a row on the notifications screen **(built)** | `views.noticeEvents()`, `notices.js` | No — derived, like every other notice |
| The notifications screen and its badge **(built)** | `#/notifications`, a new page | **No** — derived from logs already held (§4.2) |
| A count on the installed app's icon **(built)** | `navigator.setAppBadge` | No |
| A notification on a phone with the app closed **(built)** | Web Push, peer to push service (§5) | A new private payload kind, which does **not** fork a log (§5.3) |
| A key that lets somebody wake your phone **(built)** | `wake-key`, a payload in a conversation (§5.3) | As above: a payload, not a message type |

Only one of these changes what a signed message may contain, and it is the one that
decides the deploy order.

## 1. Why this was deferred, and what changed

Two reasons were given, and only one of them was right.

**"Notifications want a server to push from."** Half true. Showing a notification needs no
server at all — `registration.showNotification()` works whenever the page or the worker is
alive. What needs a push service is waking a phone whose app is closed, because nothing of
ours runs then. But the push service is not a backend we operate: it is Google's, Mozilla's
or Apple's, already on the device, and the Web Push protocol is an ordinary HTTPS POST that
**a peer's browser can make directly** (§5.2). So the missing piece was never a server. It
was a design for who is allowed to wake your phone, which is §5.4 and is the interesting
part.

**Mentions were never deferred for a reason; they were just not built.** They are the
cheaper half of this document and the riskier one to deploy, for the reason in §2.

## 2. The constraint that shapes everything: a body is validated strictly

`isPostBody` ([feed.js](../src/core/feed.js)) ends in `hasExactKeys`, which rejects a body
carrying **any key it does not know**. A rejected message is not a message this client
ignores — it is one the store never writes:

```js
if (!result.ok) return { status: 'invalid', author, reason: result.reason };
```

A log is a dense array indexed by `seq` ([store.js](../src/core/store.js)). Drop message 42
and message 43 arrives with `seq > feed.length + 1`, which is a `gap` — forever, because
42 will be re-fetched, re-validated and re-dropped every time. **One post with a `mentions`
field silently ends that author's log for every client that has not updated**, and the
fork does not heal. This is the failure the frozen `rewisp` name exists to avoid, written
out in that body validator's comment.

So mentions deploy in **two releases**, like stage B messaging (MESSAGING.md §18) and like
video (DESIGN.md §13.14):

1. **Release 1 — accept.** `isPostBody` admits `mentions`; views index them; the post card
   renders them as links; the composer does **not** write them. Nothing on the network
   changes. This is the release whose only job is to be deployed and waited on.
2. **Release 2 — write.** The composer's `@` completion, and `mentions` in what it
   publishes.

**The wait between them is one day** (§11, decision 2). That is not a general rule, it is
what today's network is: two people, both of whose copies are updated by hand, so there is
nobody to wait for. The two releases stay two releases anyway, and the validator stays
frozen, because the hazard comes back with the third installed copy — and a copy installed
from a home screen takes up a new build only the next time the app is fully closed
(INSTALL.md), which nobody can see or hurry. The order costs a day now and cannot be
retrofitted later.

*As built*, release 1 is stage 2 entire (§9.2): one commit for the validator, so that the
thing which has to be deployed and waited on is a single, readable change, and three more
for the renderer and the notice, none of which touches the wire. **The day starts at the
deploy, not at the commit** — nothing in the code can know when a copy was taken up, which
is the whole reason the rule is a wait and not a check.

There is a second, subtler consequence. **The acceptance rule written in release 1 can
never be tightened.** If a later composer writes a mention that release 1's validator
refuses, release 1 clients fork on it. So §3.2 keeps the validator to what a message can
prove about itself, and puts every judgement of taste in the renderer, which is free to
change in any release because rendering is not acceptance.

## 3. Mentions

### 3.1 What a mention is on the wire

A mention is **not** parsed out of text. Display names are not unique, are not stable, and
contain spaces, so `@Marco Ennilo` cannot be resolved to a key by any amount of parsing —
and resolving user text to a *routing target* is exactly the kind of thing this project
does not do (compare `refs.js`: a reference carries the author because "a message id
resolves to nothing on its own").

A post body gains one optional field:

```js
{
  text: "morning @Marco Ennilo — the tracker list you mentioned is in trackers.json",
  mentions: [{ at: 8, len: 14, id: "<43-char author id>" }]
}
```

- `at`, `len` — the span of `text` the mention occupies, in UTF-16 code units, the units
  `String.prototype.slice` counts in. The text is inside the same signed message and
  canonical JSON is byte-exact, so these indices mean the same thing in every client
  forever.
- `id` — the author id, which is the public key, which is what rooms and gossip are keyed
  by. Unlike a message id it needs no companion field to be findable.

Why spans, rather than a bare list of ids and a text convention like `@alice`:

- **Names have spaces.** A delimiter-free parse cannot find the end of `@Marco Ennilo`.
- **An old client renders it correctly.** A client that knows nothing of `mentions` shows
  `@Marco Ennilo` as plain text, which reads exactly as intended. No invented syntax
  (`@[2]`, `@{id}`) leaks into what people see on a build that cannot interpret it. This is
  worth more than it sounds: forward compatibility here is not politeness, it is §2.
- **Nothing has to be re-parsed.** The renderer is handed the spans; it never guesses.

Cost: about 70 bytes per mention of the 16 KB a message may hold. `LIMITS.mentions = 8`,
on the reasoning that gave `images: 4` — a post naming more than eight people is not a
post, and the ceiling is the cheapest thing in this document to get right.

*As built*, exactly this, and `createMessage` refuses a body the validator would refuse, so
stage 3's composer is tied to release 1's rule by the same function every reader checks it
with — a writer cannot publish a log-forking post by accident.

### 3.2 What the validator checks, and what it deliberately does not

Frozen at release 1 (§2). It checks only what the message can prove about itself:

```js
// in isPostBody's optional keys: 'mentions'
(b.mentions === undefined || (b.text !== undefined && isMentionList(b.mentions, b.text)))
```

- an array of 1 to `LIMITS.mentions` entries, each with exactly `{ at, len, id }`
- `isAuthorId(id)`, and the ids are distinct
- `at` and `len` integers, `len >= 2` (an `@` and at least one character), `at >= 0`,
  `at + len <= text.length`
- `text[at] === '@'`
- strictly ascending and non-overlapping: each `at >= previous.at + previous.len`

And it does **not** check:

- that the span looks like a name, contains no newline, or begins at a word boundary. Each
  is a nicety a later composer might reasonably break, and breaking it after release 1 forks
  logs. The renderer applies them instead (§3.3).
- that the named person exists, has a profile, or is someone this device has heard of. An
  id is a key; there is no registry to check it against, and a mention of someone whose log
  has not arrived is the normal case, not an error.
- that the text in the span resembles the name the id publishes. It cannot: the author's
  text is fixed at signing time and the name is whatever the profile says today. §3.3 is
  where that gap is handled, and it is handled by not trusting the text.

*As built* as `isMentionList(mentions, text)`, exported from [feed.js](../src/core/feed.js)
so the test can hold it to every bound rather than reach it through a post body. One thing
it cannot check turned up in writing those tests and is worth the line: **a message id and
an author id have the same encoding** — 43 base64url characters, a public key and a hash
being the same length — so a `mentions` entry naming a message instead of a person is
indistinguishable here and is simply a link to a log nobody holds. That is the ordinary
case of a mention of someone whose log has not arrived (§3.3's fallback), and it fetches
nothing, so there is nothing to refuse.

### 3.3 Rendering a mention

In `PostText` ([posts.jsx](../src/ui/components/posts.jsx)), alongside `splitLinks`. The
text is split into plain runs, URLs, and mention spans; a mention becomes the same
`AuthorLink` + `ShortId` pair every other name in the app is shown as, pointing at
`#/u/<id>`.

**The label comes from the profile, not from the text.** `views.nameOf(id)` is what is
shown, because a post saying `@Marco Ennilo` while `id` belongs to someone else is a thing
anyone can sign, and the rest of the app has never let an author's own claim about a name
stand. Where no profile has arrived, the author's text is shown instead, in the muted
italic the app already uses for `Unnamed` — honest about being unverified — and **the
short id is beside it either way**, which is the app's existing answer to "names are not
unique" and is here also the answer to "a mention can lie about whose name it is".

The niceties the validator refuses to own live here, and may change freely:

- a span is clamped at the first newline it contains
- a span whose preceding character is a letter, digit or `.` is left as plain text, so a
  mention cannot hide inside an email address or a URL
- a span overlapping a URL that `splitLinks` found is left as plain text; the URL wins

A mention of someone hidden (blocked or muted, §7.3) still renders — the thread has to read
— but as the name and short id with no link and no fetch, matching how a hidden person's
name already resolves in a thread while their posts do not appear.

*As built*, the splitter is one function, `splitText(text, mentions)` in
[format.js](../src/ui/lib/format.js), and `splitLinks` is now that function with no
mentions: URLs and mention spans are placed in one pass over the text, which is what makes
"the URL wins an overlap" a comparison rather than a second parse. A mention part is
`{ text, mention: <id> }` — the author's own characters beside the id a name is read from,
never from each other. The renderer is `Mention` in
[posts.jsx](../src/ui/components/posts.jsx): `.mention` with `data-id`, the `AuthorLink` +
`ShortId` pair kept on one line, and the
author's text shown in the muted italic class `.unverified` where no profile has arrived.
Spans a peer signed but this renderer will not show — out of order, overlapping, clamped
away to nothing — fall back to being the characters they always were, and rejoining every
part gives back the signed text exactly, which is the property the test checks for all of
them at once.

### 3.4 Typing one: the `@` completion

In the composer, and in the conversation composer (§3.5), as one shared component so there
is one behaviour to learn.

**Finding the query.** On every change of the text, look back from the caret for the last
`@` that is at the start of the text or preceded by whitespace or an opening bracket. Take
what follows it up to the caret, stopping at a newline, at 32 characters, or when it
contains more than two spaces. That is the query; an empty one is legal and lists the
likeliest people.

**Candidates**, in this order, all with `views.isHidden` filtered out:

1. people in the thread being replied to — the parent's author first, then the rest of the
   chain. Most mentions are written in a reply and name somebody already in it.
2. people you follow
3. people who follow you
4. everyone else `views.knownAuthors()` lists

Matched on name prefix and on word-start prefix within the name (so `en` finds "Marco
Ennilo"), case- and diacritic-insensitively via `Intl.Collator(locale, { sensitivity:
'base' })`, and on short-id prefix, which is how you name the right one of two people
called the same thing. Ten shown, avatar and short id with each. Arrow keys, Enter and Tab
to take one; Escape to dismiss; and it closes itself when nothing matches, so typing an
email address does not fight a popup.

**Picking one** replaces the query with `@Name ` and remembers `{ id, name }` in the
draft's mention list, beside the text and images `usePersistentState` already keeps.

**Offsets are computed at submit, never maintained while typing.** The text can be edited
anywhere at any time; tracking spans through that is a bug farm. Instead, when the post is
published, each remembered mention is matched against the final text by searching for
`@Name`, left to right, each occurrence claimed by at most one mention. A mention whose
text the author edited away simply is not in the post — which is the right reading of
having deleted it. Two people with identical display names get the occurrences in the order
they were picked; the short id the card renders discloses which is which, and this is the
one case the design accepts getting cosmetically wrong rather than inventing a syntax to
disambiguate.

**No implicit mentions.** Replying to someone does not add a mention of them: the reply
itself is already a notice (§4.1), and a mention appearing in text nobody typed is text
nobody typed.

*As built*, the three rules are [ui/lib/mentions.js](../src/ui/lib/mentions.js) —
`mentionQuery`, `mentionCandidates`, `resolveMentions` — beside the splitter of §3.3 and
with no interface around them, and what is left is
[MentionComplete.jsx](../src/ui/components/MentionComplete.jsx): a hook that holds the
query and who is highlighted, and the list that shows them, so the conversation composer
(§3.5) adds a field to a payload rather than a behaviour to learn. Eight things the plan
above does not say, each the kind of decision that only comes up once something is typed
into a real box:

- **An opening bracket is any script's.** `\p{Ps}` — `(`, `[`, `「`, `（` — rather than the
  three ASCII ones, which is the same reasoning the renderer's "not after a letter, a digit
  or a dot" rule has (§3.3), from the other side.
- **Yourself is not offered**, as nowhere else in the app offers you to yourself, and
  anyone a block or a mute hides is left out: silencing somebody and then being handed
  their name is what a mute exists to prevent.
- **Inside a tier, the app's own order for people**: those with a name first, by name
  through the collator, then by id — what People and the group picker already sort by. The
  thread tier keeps the order it was given, which is the point of it.
- **A quote rewisp counts as something being answered**, so its author heads the list as a
  parent's would. It is a reply in everything but the field it rides in.
- **Someone with no profile is named by their short id**, which is exactly what the card
  renders for a person no name has arrived for (§3.3) — so the author types what the reader
  will read, and a mention still works before a log does.
- **One span per person.** The frozen rule wants the ids distinct (§3.2), so naming
  somebody twice names them once, at the first occurrence, and the rest stays the
  characters it always was.
- **The first candidate is highlighted**, so Enter takes it the way every other `@`
  completion does; Escape dismisses, after which Enter is a newline again. Handled keys are
  stopped there, so Escape does not also close the reply dialog the composer may be in, and
  Ctrl/⌘ + Enter is left alone because that posts.
- **Over the ceiling, the earliest in the text survive** (§3.1), and an insertion that
  would pass `LIMITS.postLength` is not made rather than truncated. A post ends up with a
  `mentions` field only when at least one span survived, since an empty list is a thing the
  validator refuses rather than a post naming nobody.

### 3.5 Mentions in conversations

The completion belongs in the conversation composer too — naming someone in a group chat is
the obvious case. Carrying the spans needs a `mentions` field in the **payload**
(`isPayload` / `isGroupPayload` in [chat.js](../src/core/chat.js)), not in a log message.
That is a much cheaper change than §2: a payload an old client cannot read is dropped
without a log forking, so the worst case is a message that does not arrive rather than a
log that splits for good. Worth doing, and worth doing after §3.1–3.4 rather than with them.

*As built* for the accepting half (unit 4.1), **three** validators rather than the two this
section names: stage A's `isPayload`, stage B's `isFramePayload` — which is what a 1:1
message actually travels as now (MESSAGING.md §5) — and stage C's `isGroupPayload`, each
gaining the field through one shared rule beside them, which is `isMentionList` from
[feed.js](../src/core/feed.js) and so literally the rule frozen at release 1. Three things
that only showed up in the writing:

- **The spans are of the text the payload writes, which is the trimmed one.** `payloadOf`
  and its two siblings trim, as they always have, so whoever resolves offsets has to
  resolve them against the trimmed text; a payload whose spans do not line up throws there
  rather than sealing a message no reader will accept — the same tie between writer and
  frozen rule that `createMessage` makes for a post (§3.1).
- **Naming people is not in the length.** A payload is padded to a bucket before it is
  sealed (MESSAGING.md §5), and a line naming somebody pads to the same length as one
  naming nobody. The worst case — the longest text there is naming the full eight — still
  lands in the largest bucket with room to spare, so nothing a composer can write is sealed
  and then refused.
- **A restored record is checked too.** A backup is a file the person chose, not therefore
  a file this code wrote, so `isChatRecord` ([chats.js](../src/core/chats.js)) holds a
  record's `mentions` to the same rule — and accepts their absence, which is what every
  record in an older backup looks like.

The renderer is shared rather than copied: `PostText` and `Mention` moved out of
[posts.jsx](../src/ui/components/posts.jsx) into
[RichText.jsx](../src/ui/components/RichText.jsx), which a post's text and a conversation's
bubble now both use. One argument came with it — `inherit`, which hands the link and the
short id the surrounding colour, because a bubble's own background decides what can be read
on it and the app's link colour on a filled bubble cannot be.

*As built* for the writing half (unit 4.2), the conversation composer gained a `people`
prop and nothing else: the members of a group, or the person on the other side of a 1:1,
which is the thread tier of §3.4 in a box that has no thread. Three things the plan did not
say:

- **The popup opens upwards.** The message box is pinned to the foot of the window, where
  there is nothing below it to open into, so `MentionComplete` took an `above` argument —
  the one difference between the two boxes, and it is a placement.
- **Enter does two things in order, and the scenario proves both.** While the popup is open
  it takes the highlighted person; the moment it closes it is the send it has always been.
  In the post composer the second half is Ctrl/⌘ + Enter, so this is the one place where
  the same bare key means two things, half a second apart.
- **What is replaced is the query, not what the field's caret says.** `pick` used to splice
  at `selectionStart`; it now ends the replacement where the query itself ends, which is
  where the caret was when the query was read. The two agree while somebody is typing, and
  only the query is right when they are not — a caret moved since says the popup is stale,
  and a field nothing has ever focused says nothing at all. That last case is how the
  scenario found it.

A mention in a conversation raises **no notice**: notices are derived from the logs
everyone replicates (§4.2) and a payload is not in them, so what tells you about a message
naming you is the thing that already tells you about a message — the conversation's unread
count. Nothing about §4 changes, which is the other half of why this field costs so much
less than §2's.

Mentions never go anywhere else. Not in a profile bio, not in a group's name (§11,
decision 5): a bio is not a conversation, and each would want a wait of its own for one
link nobody asked for.

## 4. Notifications

A **notice** is one row on the notifications screen: something that happened to something
of yours, and who did it.

### 4.1 What counts

| Notice | Derived from | Condition |
|--------|--------------|-----------|
| liked your post | a `like` | `body.value` and `body.target` is a message in one of my logs |
| reposted your post | a `rewisp` | `body.value` and `body.target.author` is one of my logs |
| replied to you | a `post` with `reply` | `reply.parent.author` is one of my logs |
| mentioned you | a `post` with `mentions` | some `mentions[].id` resolves to me |
| followed you | a `follow` | `body.following` and `body.target` resolves to me |

"One of my logs" means any of my devices (§3.2): `links.logsOf(me)` on the way in,
`personOf` on the way out, as everywhere else. A mention of a *device* log's id is a
mention of the person.

*As built*, all five exist. `views.noticeEvents()` answers with `{ kind, entry, person,
about, target, time }` per event — `entry` the like, repost, reply, mention or follow
itself, `about` my message it concerns as an entry, and `target` the ref to look that
message up by.

*As built*, the "a like whose target this device does not hold is not a notice" rule turns
out to divide the kinds in two, and the reason is worth stating: **a like's `target` is a
bare message id, while a reply's parent and a repost's target each name the log they live
in.** So a like has to find the post before it can know it is about me, and a reply or a
repost is about me by its own account — which is why those two still make a row when the
post has not arrived (§4.3's placeholder), and a like simply does not. Where the message
*is* held, what it says wins over what the event claims: a reply naming my log as its
parent's, whose parent turns out to be someone else's post, is no notice.

*As built*, a **mention divides the kinds the other way**: a like, a repost and a reply each
concern a message of mine, and a mention concerns none — it is a post of *theirs* that
names me. So it resolves as a follow does, with `about` and `target` both null, and the
post that named me is the event's own `entry`, exactly as a reply's is. A post naming
several of my device logs is one notice and not one each.

Follows are in the table although the request named four kinds. They are free — follows are
already read into views — and a social network that tells you about a like but not about a
follower is a strange one. Together with a mention they are the notices with nothing of
yours attached, which is why they are listed last in the grouping.

**A like, repost or follow that was taken back is not a notice.** `views` already resolves
each of them last-value-wins per person, so an unlike leaves nothing behind to tell you
about, and nothing has to remember that it once was there. A reply or a mention cannot be
taken back, because a log is append-only.

Never a notice: **your own** actions (liking your own post, your own device's reply), and
anything from someone hidden by a block or a mute (§7.3). A like whose target this device
does not hold is not a notice either — it cannot be: without the post there is nothing to
say it is about. That case resolves itself when the post arrives, because notices are
derived and not stored (§4.2).

### 4.2 Where it is derived, and why nothing is stored

Notices are **derived state, not a log**. Nothing is published, nothing is written to the
store, there is no `notice` message type — and so this whole section needs no protocol
change and no wait. Everything in §4.1 is already in the logs; it has simply never been
read from the recipient's side.

`buildViews` ([views.js](../src/core/views.js)) already walks every entry of every log, and
the loop that reads follows, likes, reposts and blocks by time is already handed each event
with its time. Picking out the ones that are about me is one more branch in a loop that is
already running, so there is no second walk of the logs.

It cannot all happen *in* that branch, though, and the reason is worth writing down: a like
of my post can be read before my post has been indexed, so whether a like is about me is
not a question the loop can answer at the moment it sees it. So the branch collects
candidates — cheap, a push onto an array — and the resolution runs afterwards over that
short list, where `entries` and `personOf` are complete. The cost is a few comparisons per
event plus one pass over at most 500 candidates.

Bounded, like everything else that grows with the network: at most 500 events considered,
at most 200 notices kept, newest first. The shaping — grouping, sections, read state, caps
— belongs in a module of its own, `src/core/notices.js`, on the model of `blocks.js` and
`images.js`: a small reader over what views already know.

*As built*, the candidates for a like, a repost and a follow are not raw events but the
**values that won**: the loop already resolves each of those last-value-wins per person,
and reading the candidate off that resolved map is what makes "a like that was taken back
is not a notice" true without anything remembering that it once was. One entry is kept
beside each value, because a notice is something that happened at a time. A reply is
collected in the post loop, where it is read. The two caps land in the two modules they
belong to: `MAX_NOTICE_EVENTS = 500` in views, `MAX_NOTICES = 200` in notices.js.

### 4.3 Grouping

One notice per *thing that happened to a thing of mine*, not one per event — the model
`feedItems` already uses for reposts:

```js
{ kind, key, about, who, entries, time, unseen, section }
```

`about` is my message it concerns (an entry, or `null` for a follow), `who` the people
newest-first, `entries` the events themselves. "Alice and 4 others liked your post" is one
row; it sorts by its newest event, so a second like brings it back to the top. Replies and
mentions are **not** collapsed across people — each is something to read — but several
replies to the same post of mine group under it.

*As built*, the row carries two more fields and the grouping answers both halves of that
last sentence with one rule. The fields are `target`, the ref of my message, which is what
the placeholder below needs when the message is not held, and `collapsed`, which says which
of the two readings a row gets. The rule is that **every** kind groups by (section, kind,
my message); what differs is the rendering — a like, a repost or a follow reads as "Alice
and 4 others" above the post of mine, while a reply row shows each of its `entries` as its
own card, each already carrying the line that names what it answers, so the post of mine is
not repeated above them. Follows have no message of mine to group by, so they are one row
with everybody in it, and the people themselves are the row, each with a way to follow back. The section is part of the key, which is §4.5's point made one step
earlier: a stranger's like of the same post never joins the row that counts.

*As built*, a mention row groups like a follow row and renders like a reply row, which is
what having no message of mine to group by comes to: every post naming me in a section is
one row, `collapsed` false, each of its `entries` shown as its own card. "Alice and 1 other
mentioned you" above two posts reads as it should, and a stranger naming me is the same row
in the other section, never in the one the badge counts.

A notice whose post has not arrived (a reply to a post of mine this device no longer holds,
a mention in a post that has not replicated) renders with the existing `MissingPost`
placeholder. It is the same situation and should look the same.

*As built*, the mention half of that sentence was waiting for stage 5, and stage 5 is here:
a mention is read *from* the post that carries it, so there is no mention notice without the
post — but a **push** (§5.5) arrives ahead of replication, which is the whole reason the
placeholder is named here, and is now a thing that happens rather than a thing anticipated.

### 4.4 Read state: when you last looked

Read marks are local and published nowhere, exactly as conversation read marks are
(`chatState`, core/chats.js). One number per device, in the settings IndexedDB already
behind `useServices().settings`:

- `noticesSeenAt` — the local clock when the screen was last opened.
- **unseen = `entry.receivedAt > noticesSeenAt`**, never the message's own `ts` and never
  `sortTime`. `receivedAt` is this device's own clock (store.js: "receivedAt is local,
  unsigned"), so it is monotonic here and cannot be backdated by a sender. A message that
  arrives days late with an old `ts` is still new *to me*, which is what a badge is about.
  Display order still uses `sortTime`, so the list reads chronologically.

Two cases to get right, both of which would otherwise flood somebody with hundreds of
notifications about things they already know:

- **First run**, where everything in the store is "new": set `noticesSeenAt` to now on the
  first launch that finds it unset.
- **After a restore from backup** (§3.1), where every restored message gets a fresh
  `receivedAt`: set it to now as the last step of the restore.

*As built*: the first run is `bootstrap.js`, which sets the mark whenever the settings have
no number in them; the restore is the last line of `restoreBackup`, after the log is in and
the identity has been switched, so a restore that failed leaves the mark where it was. The
restore case earns its keep in a way §3.1 does not make obvious — a backup carries only
your own logs, so nothing *in the file* can be a notice. What it changes is the browser it
lands in: one that has been replicating the network for a while is suddenly holding other
people's likes and follows of posts that have only now become yours. The screen also
freezes which rows were new **when it was opened**, because marking them seen is the next
thing it does, and a highlight that vanishes as you look at it tells you nothing.

### 4.5 Two sections, because anyone can make a keypair

Identities are free and replication is open: a mention is the classic way to put text in
front of somebody who did not ask for it, and a badge that a stranger can light up is a
badge nobody trusts. The app already draws this line once — a conversation from someone you
do not follow is a *request*, not an unread count — so notices draw it in the same place,
and the two sections are called on screen exactly what they are:

- **People you follow** — someone you follow, or someone whose conversation you have
  accepted. This is what the badge counts and the only section that may reach a phone
  (§5.4).
- **Everyone** — the rest. Its own quiet section with its own count, no badge, no push.

Two filter chips at the top of the screen with those names, the first selected. A setting
turns on badging for *Everyone* too, for people who want it; the default answers the
question "can a stranger make my phone buzz" with no.

*As built*, "someone whose conversation you have accepted" is read from the conversations
the Messages screen calls open, and `blockersAmongFollows` never demotes someone you follow
yourself, so the demotion below only ever moves an accepted conversation — which is exactly
the one case where the two halves of this set could disagree.

Someone demoted by the blocks of people you follow (§7.3) lands under **Everyone**
regardless, which is the same collapse the feed already applies, one step earlier.

### 4.6 Where it lives in the interface

A page at `#/notifications` (`src/ui/pages/NoticesPage.jsx`), plus a **bell in the top bar**
carrying the badge. The bell rather than a seventh item in the navigation, because
`NAV_ITEMS` drives the phone's bottom bar and six is already as many as fits — and because
the badge should be visible from every screen, which the top bar is and the current section
is not.

The bottom bar does get it, though, and there is room without crowding: **Network leaves
the phone's bottom bar**, where it is the least-used of the six, and stays reachable from
the peers pill that is already in the top bar on every screen. So `NAV_ITEMS` gains a flag
for "not in the bottom bar", Notifications takes the free slot, and the side navigation on
wide screens lists all seven as it does today.

While the app is open, a new notice from someone you follow also raises the existing toast
(`useToast`) — one line, tappable, no sound. That is the whole of what a running app needs.

**The icon badge.** `navigator.setAppBadge(count)` / `clearAppBadge()`, called whenever the
unseen count for People you follow changes, behind a `'setAppBadge' in navigator` check. On
an installed app it puts the count on the home-screen icon and it survives the app closing:
no permission prompt, no push service, no network, about ten lines.

It cannot ship before the screen, though, however cheap it is. The only thing that clears
the count is the mark set by opening the screen (§4.4), so a badge on its own would be a
number on an icon that nothing can take off.

*As built*: `NAV_ITEMS` gained `bottom: false`, Network carries it, and `BOTTOM_NAV_ITEMS`
is what the phone's bar renders — the side list still shows all seven. The bell carries the
number both as a badge (`.notices-badge`) and as `data-count`, because a badge of zero is
hidden but still has the text "0" in it, which no test can read an answer out of. One switch
turns the whole count off (§6), and it returns zero rather than hiding a number, so nothing
is ever left on an icon with nothing to clear it.

## 5. The phone: a notification when the app is not running

### 5.1 What a browser can do with nothing

| State | What works |
|-------|-----------|
| App open | `showNotification()`, toasts, badge — all of it, no permission needed for the in-app ones |
| App installed, closed, badge set earlier | the count stays on the icon |
| App closed, something happens on the network | **nothing runs**. No worker, no timer, no connection |

The last row is the whole problem. A service worker is not a background process; it is woken
by events, and with the app closed the only event that wakes it is a **push**.

### 5.2 Web Push without a server we operate

The shape of Web Push:

1. The device subscribes: `registration.pushManager.subscribe({ userVisibleOnly: true,
   applicationServerKey })`, and gets back `{ endpoint, keys: { p256dh, auth } }`. The
   endpoint is a URL at the browser vendor's push service — `fcm.googleapis.com`,
   `updates.push.services.mozilla.com`, `web.push.apple.com`.
2. Anyone who holds that subscription can send: an HTTPS POST to `endpoint`, body
   encrypted to `p256dh`/`auth` (RFC 8291, `aes128gcm`), headers carrying a VAPID JWT
   (RFC 8292) signed by the private key matching `applicationServerKey`.
3. The push service delivers it; the worker's `push` handler runs and calls
   `showNotification`.

Step 2 is **an ordinary cross-origin POST**, and the Web Push protocol requires push
services to answer one from a browser — CORS, with `Location` and `TTL` exposed — precisely
so that a sender can be a web application. So the sender does not have to be a server. **It
can be the browser of the peer who liked your post.**

That is the trick this design rests on, and it is also the first thing to verify rather
than assume: a 40-line probe against a real subscription on Chrome, Firefox and Safari,
before anything else here is built. If a vendor's endpoint refuses cross-origin requests,
push to users of *that* vendor does not work and the rest of the design is unaffected — the
key simply has no taker, and §4's in-app notifications and icon badge carry on. Write it
so a refusing endpoint is one disabled feature, never an error anybody reads.

*As built.* Three things this section said, said more exactly now that it has been written
against.

**The claim is weaker than this paragraph made it sound, and the probe matters more.**
"The Web Push protocol requires push services to answer one from a browser" is not in RFC
8030: that document defines the request an application server makes and says nothing
whatever about CORS. What is true is that Google's, Mozilla's and Apple's endpoints are
*run* so as to answer one. That is a reasonable thing to depend on and not a thing to
assume, which is exactly why unit 5.1 is the gate — and the gate has **not been passed**.
`npm run probe:push` serves a page that subscribes for real, sends a deliberately
malformed cross-origin POST (an answer of any kind is the result; a `TypeError` is the
claim being false), then sends a real encrypted and signed one and waits for its own
worker to report it. Its results belong here, and this is where they will go:

| Browser | Subscribes | Answers a cross-origin POST | Accepts a real push | Arrives |
|---------|-----------|-----------------------------|---------------------|---------|
| Chrome | not yet run | | | |
| Firefox | not yet run | | | |
| Safari | not yet run | | | |

**It is not 40 lines, and could not have been.** A real subscription needs a real browser
signed in to a real push service, so there is no headless version of this: it is a page, a
person and three browsers (`scripts/probe/`), with a small node server beside it that
serves only that page and the modules it imports and prints what comes back. It imports
the app's own `src/core/push.js` rather than a copy, so a passing probe also says that our
RFC 8291 and RFC 8292 code is right about a thing that matters — the RFCs' own test
vectors say it agrees with the documents, and only this says it agrees with Google.

**A cross-origin POST is governed by our own Content-Security-Policy**, which is the one
way this feature can be refused before it reaches anybody's network — and the one way it
can pass every local check and fail only on the deployed site, since the policy is not
enforced by the dev server. `connect-src` now names the three push origins and Edge's
legacy one, in both copies of the policy (vite.config.js and public/_headers, which
`test/pwa.test.js` holds in step), and the probe prints the origin it actually saw so this
list can be kept honest.

### 5.3 The wake key: what you hand someone so they can wake you

A subscription plus a signing key is **a key that makes your phone buzz**. There is nothing
else to it and nothing else checks it: whoever holds it can ring that phone, because there
is no server of ours in the path to ask. It is private, it is per device, and it goes to
named people over the channel this app already has for exactly that: an encrypted message
in a conversation.

```js
{ v: 1, kind: 'wake-key',
  sub: { endpoint, p256dh, auth },   // or null to take it back
  vapid: { pub, priv },              // this device's own P-256 keypair, not a shared one
  exp }                              // when to stop trying
```

Carried in the ordinary `chat` / `dm` envelope as a new **payload kind** — not a new log
message type. A payload an old client cannot read is dropped and the log is unaffected
(§3.5), so this needs no wait, only a check that an older client drops an unknown payload
*quietly*, without showing an empty bubble or an error in the conversation.

**The VAPID keypair is the user's own, and its private half is in the key.** This is
deliberate and needs saying plainly, because it looks wrong. The push service verifies the
JWT against the key the subscription was made with, so every sender must be able to sign —
and a key every sender holds is not a secret. VAPID's purpose is to identify the sending
application to the push service for abuse handling, not to protect the user; what protects
the user is that **the endpoint is the secret**. Giving each person their own keypair
instead of compiling one into the bundle costs nothing, and it means a key that gets
rate-limited or blocked takes one person down rather than everybody at once (§11,
decision 3). That person re-subscribes and hands out a new key.

A wake key is per device: each of your devices subscribes separately and sends its own. A
sender keeps up to 8 of them per person and pushes to all of them, since it cannot know
which one you are holding.

*As built.* The shape is exactly the one above, and three details were decided by writing
it.

**A device is its VAPID public key, not its endpoint.** The eight slots are keyed off
`vapid.pub`, because a push service rotates an endpoint whenever it likes (§5.7) and a
device that re-subscribes keeps the keypair it generated — so keying off the endpoint
would fill all eight slots with one phone. It is also what makes "a null `sub` takes it
back" mean anything: such a key names no endpoint, so what it takes back has to be
whatever that *device* had subscribed with.

**`exp` is a month, renewed inside the last week** (`WAKE_KEY_TTL_MS`). It is the only
thing that limits the damage of having given a key to somebody who turned out not to
deserve it, since there is no server to revoke anything at; a month is short enough to
matter and long enough that a device used now and then keeps working. An `exp` that has
passed is dropped when the outbox loads, not merely ignored at use — a restart that
quietly restored a key its owner had let lapse would be the wrong kind of robust.

**It arrives where every other payload does, and leaves nothing behind.** `Chats` checks
`isWakeKey` on both envelopes — the sealed box and the ratcheted frame — before it checks
whether the payload is a message, exactly as it already did for a group's control frames,
and reports it as an event (`'wake-key'`) rather than storing it: conversations are not
where a key that rings a phone belongs. No bubble, no conversation, no unread count, and
`sendWake` accepts nobody — handing out a key is not talking to somebody. The one rough
edge: a key written on a device whose `device` message has not arrived is filed under that
device's log rather than under its person, and is simply replaced by the next one that
comes after the link.

### 5.4 Who may wake you

Two questions, and they have different answers.

**Who holds a wake key of yours: the people you follow, and the people whose conversation
you have accepted.** Nobody else. This is the same set as the People-you-follow section
(§4.5), which is the point: *a push only ever carries a notice the badge would have counted
anyway.*

**Who sends a given push: only the person who did the thing** (§11, decision 4). Alice
likes your post, so Alice's browser pushes it, from the device she liked it on, right then.
Nobody else pushes on her behalf, even though everyone you follow holds a key that would
let them. A notice is therefore pushed by exactly one person, which keeps the rule small
enough to say in one sentence — and keeping it in one sentence matters more here than
anywhere else in this document, because what is being handed out is the ability to ring
somebody's phone.

Mechanically: when a client publishes a `like`, `rewisp`, reply or mention, it checks
whether the person it concerns has sent it a wake key, and if so sends the push right then.
When it has no network, the attempt waits in a small bounded outbox and is retried while
the event is still fresh (24 hours), then dropped.

*As built.* "Only the person who did the thing" is enforced as **only the device that did
the thing**: `pushEventsFor` refuses an entry that does not sit in this device's own log.
That is narrower than the sentence above and is what the sentence meant — a like written
on a phone and replicated to a laptop was already pushed by the phone, and the laptop
pushing it again is a second buzz for one act. The two consequences below are unchanged;
one more is that the "same person's two devices both pushing after a sync" which §5.6
allows for cannot now happen at all, so `Topic` is left collapsing retries.

A reply that also names the person it answers is **one** notice, not two: the reply wins
and the mention is dropped, because two buzzes for one act is the thing §5.6 is about.

Two consequences, both real and neither an oversight:

- **A reply from a follower you do not follow back will not reach your phone while the app
  is closed.** It is in the app when you open it, under "Everyone". On a network with no
  ban authority and free identities, that is the conservative line, and it is the line the
  Messages section already draws (§11, decision 1).
- **If the person who did it goes offline before the push gets through, no push arrives.**
  See §5.6, which is where that cost is paid and why it is accepted.

### 5.5 What the push carries

At most 4096 bytes, encrypted to the subscription's own keys, so the push service sees
ciphertext:

```js
{ v: 1, k: 'mention' | 'reply' | 'like' | 'repost' | 'follow', a: <author id>, m: <message id>?, ts }
```

**No text, ever.** Not the post, not a name — the worker resolves the name itself, by
opening the same IndexedDB and reading the author's profile, read-only, falling back to the
short id when the profile has not arrived. So "Marco Ennilo mentioned you" is assembled on
the device out of what the device already holds, and the only thing that travelled was a
key and a kind.

This matters because the push may arrive **before the post does** — that is the whole point
of pushing rather than waiting for gossip. Tapping it opens `#/notifications`, which shows
the notice with the `MissingPost` placeholder until replication catches up (§4.3).

For people who want even less on a lock screen, a setting sends `{ v, k: 'any' }` and
nothing else, and the worker shows "New activity". `userVisibleOnly: true` is mandatory
anyway: the browser requires that every push show *something*, and a push that showed
nothing would get the subscription revoked.

*As built*, two changes, and the first is a straightforward improvement on what is written
above.

**The "just new activity" setting is the reader's and is applied by the reader's worker**,
not sent by the sender. The sender always sends the kind; `notificationFor` in
[sw-notify.js](../src/sw-notify.js) decides what may be shown, reading `pushDetail` from
the same database it reads the name from. A setting enforced on the device that shows the
notification works whatever the sender does with it, which a setting the sender has to
honour does not — and the sender was never told the preference anyway, so this also saves
a field. `{ k: 'any' }` remains a thing a sender may send and is still handled.

**The worker is given its lines rather than translating them.** A service worker has no
interface around it and cannot reach the message catalogues, so a notification assembled
there would have been in English on a French phone. The app leaves the handful of lines it
needs in storage (`pushStrings`) in the reader's own language whenever the language
changes, and the worker interpolates one name into one of them. That is one line of state
and it buys the whole of §10's seven languages on a lock screen.

The payload-to-notification mapping is a module of its own and is **inlined into dist/sw.js
by the build**, not imported by it: a worker written from a template is one file, and the
per-build cache name and the precache list both rest on that (INSTALL.md). Keeping it a
module anyway is what lets the part that could be wrong be unit-tested while the handlers
around it stay a shell — and it means the validator that *reads* a push payload shares no
module with the one that writes it, so the two cannot be wrong in the same way.

### 5.6 Duplicates, retries, and what one sender costs

With one sender per notice (§5.4), a push depends on that person's browser being able to
reach the push service in the 24 hours the outbox keeps trying. If they close the tab and
do not come back, the push never happens: the notice is in the app when you next open it,
with the badge and the icon count that need no network at all. That is the price of the
narrow rule, it is paid in a notification that is late rather than one that is wrong, and
it is why §4's half of this document is the half that matters.

What is cheap and worth having anyway is **RFC 8030's `Topic` header**: two pushes with the
same topic replace one another at the push service rather than stacking. Topic = the first
22 characters of the event id, which is already a hash. One sender still produces
duplicates — a retry after an answer that never arrived, a device that re-subscribed and
was handed the same event again, the same person's two devices both pushing after a sync —
and this collapses all of them into the one notification they should have been.

Senders rate-limit themselves (at most 10 pushes per recipient per hour) and skip an event
older than an hour, so that coming online after a week of backlog cannot turn into a
hundred buzzes.

Send with `TTL: 86400` and `Urgency: normal`.

*As built*, **there is one window and it is an hour**. §5.4 above says the outbox retries
"while the event is still fresh (24 hours)" and this paragraph says a sender skips anything
older than an hour; both cannot hold, and the hour is the one worth keeping — a notice
pushed 23 hours late is precisely the buzz this paragraph exists to prevent. So an event
older than an hour is dropped from the outbox rather than retried, and the outbox is small
(40) for the same reason: a queue of things only worth sending within the hour is a queue
whose length is a measure of what will be thrown away. `TTL: 86400` is unchanged and is a
different clock — how long the *push service* holds a message for a phone that is off,
once it has accepted it.

A failure that never reached the push service is retried (six attempts, which an outage
either outlasts or does not); a 404 or a 410 drops that key on the first answer and nothing
tries it again; anything else — a 429, a 500 — is the push service's business and is not
retried into, because the notice is in the app either way.

### 5.7 When it breaks

Subscriptions expire, get rotated, and are revoked when a browser decides notifications
were ignored. A sender that gets **404 or 410** from the endpoint drops that wake key on
the spot and stops trying. A subscription that changes locally fires
`pushsubscriptionchange` in the worker, which re-subscribes and the app hands out new keys
on the next run. Nothing here shows anybody an error or asks anybody to wait: a dead key is
a key that goes away, and a push that does not arrive is a notice that is there when the
app opens.

### 5.8 What each platform allows

| Platform | Push with the app closed |
|----------|--------------------------|
| Android, Chrome/Edge/Firefox | yes, installed or not |
| Desktop Chrome, Edge, Firefox | yes |
| **iOS / iPadOS 16.4+** | **only when added to the Home Screen**, and the permission must be asked from a real tap |
| Desktop Safari 16+ | yes |
| iOS before 16.4 | no, and nothing to be done about it |

So on an iPhone the feature is only offered after the app is installed, and the prompt
explains that before it asks. `navigator.setAppBadge` (§4.6) has roughly the same shape of
support and is what the unsupported cases fall back to.

### 5.9 What the push service learns, and what to say about it

It never sees content: the payload is encrypted to keys it does not have. It does see that
a device subscribed to this app got a push, how big it was and when — which is metadata
about your social activity, held by Google, Mozilla or Apple, tied to a device. Padding
each payload to a fixed 400 bytes removes the size channel; the timing one cannot be
removed, only declined.

That is a real cost and the honest conclusion is that it must be **off by default, with an
explanation at the moment of turning it on** — in the person's own words, not a legal one:
*"Your phone's maker (Google, Apple or Mozilla) will know when something happens for you,
though never what. The people you follow get a key that lets them wake your phone; you can
take it back at any time."* An app with no backend has earned the right to ask before it
adds one to the path, even someone else's.

## 6. Settings and defaults

In the Network section, as a card of its own beside Images and Videos — the pattern
`VideosCard` already sets, and the section where "what this device does with the network"
already lives.

| Setting | Default | Built |
|---------|---------|-------|
| Notifications in the app (toasts, badge, icon count) | on | yes |
| Count "Everyone" in the badge too | off | yes |
| Wake this device when it is closed (push) | **off** | yes |
| Show who and what on the lock screen, or just "new activity" | who and what, once push is on | yes |
| Which kinds notify | all five | not yet |

Per-person mute already exists and should silence notices from that person too; that is one
line in the hidden filter and not a setting.

*As built*, the card holds four of the five rows, and the push pair comes with something
the other rows did not need: **the explanation of §5.9 sits above the switch**, not in a
dialog after it and not in a link beside it. That is the whole point of it — an app with no
backend has earned the right to say what turning this on costs before it asks, and a
browser's own permission prompt says nothing about the push service or the key.

Where push cannot be used the switch is off and disabled with one line saying which of
three reasons it is — this is an iPhone that has not been installed (§5.8), this browser
has no push service at all, or notifications have been refused for this site — because
which one it is is the only part the person can act on. None of the three is an error, a
toast or a dialog: the two rows above them keep working, which is the whole of §5.2's
"one disabled feature".

The last row has run out of excuses — stage 3 writes mentions, so every one of the five
kinds is now a kind somebody can cause — and it did not come with the composer after all:
it is not one of the four units stage 3 is made of (§9.3) and the design does not say what
turning a kind off should do to the *screen*, only to what notifies. Both answers are
defensible (a row you can still find, or a row that is not there), which makes it a
decision rather than a line of code, and it is now the **only** piece of this table waiting
on one. Until it is taken, all five kinds notify, and per-person mute is the way to silence
a person rather than a kind.

## 7. Threat model, the rows this adds

For DESIGN.md §11:

| Threat | Mitigation |
|--------|------------|
| A mention used to put text in front of someone | A mention from outside the people you follow lands under "Everyone": no badge, no push, no sound (§4.5) |
| A mention that lies about whose name it is | The label is read from the mentioned id's own profile, never from the author's text, and the short id is shown beside it as it is everywhere else (§3.3) |
| A mention pointing at a log nobody holds, to make a client chase it | A mention is an author id, not a ref: it is a link and a notice, and fetches nothing on its own. It joins no room and queues no lookup |
| A `mentions` field forking the logs of clients that predate it | Two releases with a wait between them, and a validator frozen at release 1 so no later composer can write what an earlier client refuses (§2) |
| Anyone being able to wake your phone | A push needs a wake key; a wake key is a private message, sent only to the people you follow and the conversations you accepted (§5.4) |
| Someone you follow using your wake key to spam you | Only the person who did the thing may push it, so a key held is not a licence to push anything (§5.4); at most 10 per recipient per hour, nothing older than an hour, `Topic` collapses the rest; taking the key back is re-subscribing, and blocking drops it |
| The push service reading what it carries | The payload is encrypted to the subscription's keys (RFC 8291), carries no text at all, and is padded to a fixed size (§5.5, §5.9) |
| The push service learning when things happen for you | Unavoidable, which is why push is off by default and says so before it is turned on (§5.9) |
| A notification flood after restoring a backup | Restore sets the seen mark to now; unseen is measured on local `receivedAt`, never on a sender's `ts` (§4.4) |
| A sender backdating a like to push it to the top of the list | Order is `sortTime`, which is already capped at when we received it; unseen is `receivedAt` alone |

## 8. Deploy order

Each stage is useful on its own and none of them blocks on the next. §9 splits each of them
into the units it is actually built in.

1. **Notifications, in-app** — `notices.js`, the page, the bell, the two sections, the read
   mark, `setAppBadge`. No protocol change, no wait, no permission prompt. This is most of
   the value and should go first and alone. **Done** (§9.1).
2. **Mentions, release 1** — accept `mentions`, render it, index it. Nothing writes one. The
   notice kind exists and is dead code until stage 3, which is fine. **Done** (§9.2), and
   the day of §2 runs from when it is deployed.
3. **Mentions, release 2** — the `@` completion and mentions in published posts. A day after
   release 1 (§2). **Built** (§9.3); what the day governs is when it is *deployed*, and
   release 1 has to be out there first.
4. **Mentions in conversations** — the payload field and the same completion in the chat
   composer.
5. **Push** — the probe of §5.2 first, then wake keys, the worker's `push` handler, the
   settings card. Off by default. **Built** (§9.5), with the probe written and not yet run:
   it is a by-hand check against three real browsers and it gates nothing in the code, only
   the confidence that any of this reaches a phone. Deploying it costs nothing either way —
   the feature is off until somebody turns it on, and a vendor that refuses is one person
   who never gets woken.

## 9. Development units

§8 says what order the five stages go in. This says what a stage is *made of*: units small
enough that each is one commit with one test gate, and each leaves the app in a state
somebody could use. No unit is half a feature behind a flag, and no unit's gate is "it
looks right".

| Stage | What it delivers | Units | Needs first | On the wire | Status |
|-------|------------------|-------|-------------|-------------|--------|
| **1** | Notifications, in-app: the screen, the bell, the two sections, the read mark, the icon badge | 1.1–1.6 | nothing | nothing changes | **built** |
| **2** | Mentions, release 1: accepted, indexed, rendered. Nothing writes one | 2.1–2.4 | nothing | **a new body field** (§2) | **built** |
| **3** | Mentions, release 2: the `@` completion and `mentions` in published posts | 3.1–3.4 | release 1 **deployed**, plus a day | writes that field | **built** |
| **4** | Mentions in conversations | 4.1–4.2 | stage 3, which is built | a payload field; no log forks (§3.5) | **built** |
| **5** | Push: waking a phone whose app is closed | 5.1–5.6 | the probe of §5.2 answering | a private payload kind (§5.3) | **built**, probe not yet run |

Stage 1 is most of the value and needs nothing from anybody: no protocol change, no wait,
no permission prompt. Stages 2 and 3 are a day apart and could be written in one sitting,
as long as they are *deployed* as two (§2). Stage 5 is paced by something outside the code:
a real browser's push service answering 5.1.

*As built*, stage 5 was written with 5.1 **written and not run**, which is a departure from
"nothing below starts until it answers" and is worth being explicit about. The reasoning is
the one video's release 1 used (DESIGN.md §13.14): none of 5.2–5.6 is a thing the probe's
answer can invalidate. RFC 8291 and RFC 8292 are documents with published test vectors,
`Topic` and the rate limit are rules about time, the wake key is a payload in a
conversation, and the worker's mapping is a function — a vendor refusing cross-origin
senders makes none of that wrong, it makes it unused by the people on that vendor's
browser, which the code already treats as one disabled feature. What the probe still
decides is whether this feature does anything at all, and until it is run the answer is
honestly unknown.

Two gates run on every unit: `npm test` (node, `test/*.test.js`), and for anything that
touches the interface `npm run test:browser` — the browser units plus the two-tab scenario,
which finds elements by the plain class names the components set (§10). A unit that adds a
string passes `test/i18n.test.js` only once all seven catalogues answer the key, so new copy
belongs to the unit that introduces it and is never a follow-up.

Where a unit's value is a rule rather than a screen, the rule is written as a function with
no interface around it and tested there — the span splitter beside `splitLinks`, the offset
resolution, the candidate ranking, the push encryption. What is left of the component is
then thin enough that the scenario test is all it needs. Commits read as the stage and the
unit, as video's did: `Notices 1.3`, `Mentions 2.1`.

Each unit also rewrites the lines of this document it makes true, in the "as built" form
MESSAGING.md §18 uses, and the last unit of a stage updates DESIGN.md §13.15.

### 9.1 Stage 1 — notifications, in-app

***Built**, all six units. Blocked by nothing; blocks nothing. Derived state only (§4.2):
nothing was published, stored or changed on the wire, and no permission was asked for.*

| Unit | What lands | Test gate | Status |
|------|-----------|-----------|--------|
| **1.1** | In [views.js](../src/core/views.js): the five kinds of §4.1 picked out for me, as a flat list of what happened, who did it, and which message of mine it concerns | `test/views.test.js`: each kind; my own actions left out; a hidden person left out; a like or mention of one of my *device* logs counts as me; a like, repost or follow that was taken back is nothing; a like whose post this device does not hold is absent, and present once the post arrives | **built** — four kinds, `noticeEvents()`; the mention kind is unit 2.4, since no message can carry one yet |
| **1.2** | `src/core/notices.js`: grouping, order, caps and the split into the two sections, as a function of that list and nothing else | `test/notices.test.js`: one row per thing of mine; a later like puts its row back on top; replies and mentions not collapsed across people but grouped under one post; a follow has no post attached; 500 events considered, 200 kept; the two sections | **built** — `buildNotices(views, { seenAt, accepted, demoted })`; the 500 is views' cap, the 200 is this module's |
| **1.3** | The read mark: `noticesSeenAt` in the settings object ([bootstrap.js](../src/bootstrap.js)), set on first run and as the last step of a restore ([backup.js](../src/core/backup.js)) | `test/notices.test.js`: unseen measured on `receivedAt` and never on `ts`, including a backdated `ts` and a message that arrives days late; `test/backup.test.js`: a restore leaves nothing unseen | **built** — `markNoticesSeen(backend)` serves both moments |
| **1.4** | The screen: `NoticesPage.jsx`, its route, the bell with `.notices-badge`, `NAV_ITEMS` gaining the "not in the bottom bar" flag with Network taking it, the two chips, rows built from `PostCard` and `MissingPost` | `test/e2e/app-scenario.js`: a like by someone Alice follows raises her badge, the row opens the post, opening the screen clears the badge, a stranger's like shows under "Everyone" and never in the badge; `test/i18n.test.js` | **built** — plus `state/notices.jsx`, which the bell and the screen both read, so the two cannot disagree |
| **1.5** | `navigator.setAppBadge` / `clearAppBadge` behind the `'setAppBadge' in navigator` check, and the toast on a new notice from someone you follow | unit: the count the badge is given; scenario: the toast's line; the icon itself by hand on an installed copy | **built** — `badgeCount()` is the unit; the toast is tappable, which the toast service had to learn (it sits above the router, so it sets the hash) |
| **1.6** | The settings card: the in-app rows of §6 | scenario toggles; `test/i18n.test.js` | **built** — two rows (§6); the scenario proves the second by counting a stranger's like only once it is asked for |

The stage is shippable at **1.4**; 1.5 and 1.6 are polish on something already useful.

One thing the scenario found that had nothing to do with notifications, and is fixed with
it: **restoring a backup, and linking this browser as a device, each raised their "it
worked" notice on the page they were about to throw away.** `location.hash = '#/me'` before
`location.reload()` navigates the live app as well, which mounts the section that reads the
mark left for the *next* page, consumes it, and shows the notice for the few milliseconds
before the reload commits — so the page that should say it worked found nothing. The reload
usually won that race; a heavier first render is all it took to lose it, and what broke was
a message rather than anything that looks like a bug. Both flows now go through
[ui/lib/handover.js](../src/ui/lib/handover.js), where a page on its way out says so once,
and the note is left for the page it was written for.

### 9.2 Stage 2 — mentions, release 1 (accept)

***Built**, all four units. Blocked by nothing; blocks stage 3, which may not be deployed
until a day after this one is (§2). Nothing in *this* release writes a `mentions` field, so
nothing on the network changes — which is the whole job of it. Stage 3 is the release that
writes one.*

| Unit | What lands | Test gate | Status |
|------|-----------|-----------|--------|
| **2.1** | `LIMITS.mentions`, `isMentionList`, and `'mentions'` among `isPostBody`'s optional keys ([feed.js](../src/core/feed.js)) — its own commit, because this is the one that has to be deployed and waited on | `test/mentions.test.js`, exhaustively, since it is frozen: spans at the bounds, overlapping, descending, duplicate ids, `len` of 1, `mentions` with no `text`, nine entries, a span not starting at `@`; `test/feed.test.js` unchanged; and replication — a post with `mentions`, then another post, both arriving at a second node with no gap | **built** — `isMentionList` is exported, so the test holds the frozen rule directly; `createMessage` refuses what it refuses (§3.1) |
| **2.2** | The splitter in [ui/lib/format.js](../src/ui/lib/format.js): plain runs, URLs and mention spans, with the §3.3 niceties | `test/format.test.js`: clamped at a newline, left plain when preceded by a letter, digit or `.`, the URL winning an overlap, spans at either end of the text, surrogate pairs counted as the UTF-16 units `slice` counts | **built** — `splitText(text, mentions)`, with `splitLinks` as its no-mentions case, so both kinds of span are placed in one pass (§3.3) |
| **2.3** | `PostText` renders them: `AuthorLink` + `ShortId`, the label from `views.nameOf`, the muted-italic fallback, no link for a hidden person | scenario: a seeded post with a mention renders a link to `#/u/<id>` showing the *profile's* name and not the author's text; `test/i18n.test.js` | **built** — the scenario's post says "@Someone Else" over Alice's id in a browser holding her profile, and the card reads "Alice" |
| **2.4** | The mention notice: one kind added to 1.1 and 1.2. Dead code until stage 3 | `test/views.test.js` and `test/notices.test.js` over a hand-published mention post | **built** — it resolves as a follow does and renders as a reply does (§4.1, §4.3); the copy is `notices.mention` in all seven catalogues |

### 9.3 Stage 3 — mentions, release 2 (write)

***Built**, all four units. Deploys a day after release 1 is out, which is the only part of
this stage a commit cannot settle (§2).*

Three of its four units are pure and could be written earlier; none of them may be *wired*
earlier.

| Unit | What lands | Test gate | Status |
|------|-----------|-----------|--------|
| **3.1** | `mentionQuery(text, caret)` — the §3.4 look-back | unit: at the start of the text, after whitespace or a bracket, stopping at a newline, at 32 characters and at a third space; an empty query is legal; no `@` is null | **built** — the bracket is `\p{Ps}`, so it is one in any script |
| **3.2** | `resolveMentions(text, picked)` — offsets computed at submit | unit: a mention edited away is dropped, two identical names claim occurrences left to right, a name carrying regex metacharacters, more than `LIMITS.mentions` trimmed — and `isValidBody('post', body)` true of every output, which is what ties the writer to 2.1's frozen rule | **built** — the names are searched for with `indexOf`, so a name is never a pattern, and one person gets one span (§3.4) |
| **3.3** | Candidate ranking | unit over a views fixture: the thread's chain first, then follows, followers, the rest; case- and diacritic-insensitive word-start matching; short-id prefix; hidden filtered out; ten shown | **built** — `mentionCandidates` asks a views for four functions and nothing else, which is what the fixture is |
| **3.4** | The popup (`.mention-complete`) wired into the composer, the draft's mention list, `mentions` in what it publishes | scenario: type `@`, pick with the keyboard, post — the other tab shows the link resolving to the right profile and the mention notice arriving (§10) | **built** — the scenario presses real keys through the debugger's input path, so Enter taking a candidate instead of breaking the line is tested rather than assumed |

### 9.4 Stage 4 — mentions in conversations

***Built**, both units. Wanted stage 3's components, which were built and shaped for it:
the rules are functions over text and a views, and the popup is a hook plus a list — so
this stage added a field to a payload and a prop to a component, and no behaviour anybody
has to learn twice.*

| Unit | What lands | Test gate | Status |
|------|-----------|-----------|--------|
| **4.1** | `mentions` accepted in `isPayload` / `isGroupPayload` ([chat.js](../src/core/chat.js)), bubbles rendered with 2.2's splitter | `test/chat.test.js`: round-trip and the size accounting against `MAX_PAYLOAD_BYTES`; and that a reader which does not know the field drops the payload **quietly** — no empty bubble, nothing in the conversation | **built** — three validators, not two (stage B's `isFramePayload` is the 1:1 path now), one rule between them; `chats.send` takes the field, which nothing in the interface wrote until 4.2 |
| **4.2** | The composer writes them, in a conversation and in a group | scenario; `test/stage-c.test.js` for the group path | **built** — the same hook, with `people` naming who is already in the conversation, and one argument added to the popup: `above`, since this box sits at the foot of the window |

Accept ships before write here too, for a tenth of §2's cost: a payload an old client cannot
read is a dropped message, not a dropped field, so the two want different releases but not
different days.

### 9.5 Stage 5 — push

***Built**, all six units — with 5.1 **written and not yet run**, which is the one thing
this document still owes (§5.2, and the note under §9's table about why the rest was
written anyway). Off by default; nothing about it is on for anybody who has not read the
line above the switch and turned it on.*

| Unit | What lands | Test gate | Status |
|------|-----------|-----------|--------|
| **5.1** | `scripts/push-probe.js`: the §5.2 cross-origin POST against a real subscription on Chrome, Firefox and Safari | it *is* the gate. Nothing below starts until it answers, and its answers are written into §5.2 | **written, not run** — `npm run probe:push`; a page, a person and three browsers (`scripts/probe/`), because a real subscription needs a real push service and no harness can give it one |
| **5.2** | `src/core/push.js`: RFC 8291 `aes128gcm` to a subscription's keys, the RFC 8292 VAPID JWT, the fixed 400-byte padding — a function over bytes, WebCrypto only | `test/push.test.js` against the RFCs' own test vectors, not against our own output | **built** — RFC 8291's example reproduced byte for byte, every one of its Appendix A intermediate values included, and RFC 8292's published token verified against the key published beside it |
| **5.3** | Subscribing and the wake key: the payload kind, one per device, at most 8 per person, `exp`, taking it back with a null `sub`, dropped on 404/410 | `test/push.test.js` with an injected clock; `test/chat.test.js` for the payload kind; `test/blocks.test.js` for a block dropping the key | **built** — the rules in `wake.js`, the state in `push-outbox.js`; a device is its VAPID key and not its endpoint, for the reason in §5.3 |
| **5.4** | The sender: **your own actions only**, the bounded outbox, `Topic`, the rate limit, the freshness window, `TTL`/`Urgency` | `test/push.test.js` with an injected `fetch` and clock: the headers; nothing sent for somebody else's like, even holding their recipient's key; duplicates collapsed by topic; 10 per recipient per hour; nothing older than an hour; nothing to someone who does not follow you; nothing at all while the setting is off | **built** — "your own actions" is enforced as *this device's own log*, so a phone's like is never pushed again by the laptop it synced to (§5.4) |
| **5.5** | The worker: the payload-to-notification mapping as a function, then the thin `push`, `notificationclick` and `pushsubscriptionchange` handlers in [sw.js](../src/sw.js) | unit for the mapping, the `'any'` setting included; the handlers by hand, with 5.1 | **built** — the mapping is [sw-notify.js](../src/sw-notify.js), a module the build inlines into one worker file; the lock-screen setting is applied here, on the reader's device (§5.5) |
| **5.6** | The permission flow, the iOS install gate (§5.8), the §5.9 explanation, the settings rows, off by default | scenario with `pushManager` absent: the rows explain themselves and nothing errors — a refusing or missing push service is one disabled feature, never an error anybody reads | **built** — the scenario takes `PushManager` away *before the app's own script runs*, which is the only moment a capability can be made to look absent; `getRegistration()` rather than `ready`, because `ready` never settles where no worker is registered and a switch that spins is worse than one that says it cannot be used |

Two things here are honestly untestable: the real endpoints, and the worker handler. 5.1
covers the first by hand and 5.5 shrinks the second to a shell over a function that is
tested. Everything between them is a function over an injected `fetch` and an injected
clock.

*As built*, the shell is thinner than "a shell" promised and is worth saying what is in it,
since it is the one part of this stage nothing checks: `push` reads the payload, opens the
app's own database read-only to look up one name and two settings, and shows one
notification; `notificationclick` focuses an open window and tells it which hash to go to,
or opens one; `pushsubscriptionchange` re-subscribes with the same application server key
and tells nobody. There is no network in any of them and there must not be — a worker woken
by a push has seconds, and the post it is about has very likely not arrived yet, which is
the whole point of pushing rather than waiting for gossip.

## 10. Tests

In the house style, which is "the browser tests find elements by plain class names":

- `test/mentions.test.js` — the validator, exhaustively, since it is frozen: spans at the
  bounds of the text, overlapping, descending, duplicated ids, `len` of 1, a `mentions`
  with no `text`, and the one that matters most — **a post with a `mentions` field is
  accepted by this build and its absence changes nothing about every existing fixture**.
  *As built*, it ends with the replication case rather than the shape: a post that names
  people and the post after it both land at a second node, which is the fork of §2 not
  happening, said in the only terms that matter.
- `test/notices.test.js` — each kind of §4.1; own actions excluded; hidden people excluded;
  a like, repost or follow taken back; the two sections; grouping and its caps; unseen
  against `receivedAt` and not `ts`; the late-arriving message; the restore case. *As
  built*, the half of this that is about which events exist at all lives in
  `test/views.test.js`, beside the rest of what that loop derives, and the restore case in
  `test/backup.test.js`, beside the rest of what a restore does.
- Offset resolution at submit (§3.4) as a unit test of its own: edited text, deleted
  mention, two people with one name, a name containing a regex metacharacter. *As built*,
  all three of stage 3's rules are tested in `test/mentions.test.js`, under the frozen
  validator they have to satisfy, and the last test there is that tie itself: every span
  `resolveMentions` writes over an awkward text — the same name twice, two people of one
  name, a name whose first character is two UTF-16 units — is a body release 1 accepts.
- `test/chat.test.js` — the field in a payload: the frozen rule over all three validators
  at once, the round trip through a real conversation, the size accounting, and the one
  that is the point of accepting a release early — **a payload carrying a field this build
  does not know is dropped quietly**: no conversation, no empty bubble, and the message
  after it arrives as if nothing had happened. *As built*, the old reader is played by a
  payload with an unknown key, which is what `mentions` looks like to a build that predates
  it, and the test asserts the silence rather than the refusal.
- `test/push.test.js` — the RFC 8291 and RFC 8292 vectors; and the sender over an injected
  `fetch`: its headers, its rate limit, its freshness window, and that it pushes **only**
  what this device's own person did. *As built*, the RFC half goes further than "the
  vectors": RFC 8291 publishes every intermediate value of its example in Appendix A, and
  each one is checked separately, because a test that can only compare the final ciphertext
  says a thing is wrong and not where. It also decrypts a push from the *receiver's* side
  with the receiver's own key, which is the only end-to-end statement available without a
  push service — and the only one that would have caught the first version of this code,
  which appended HKDF's counter byte to every `info` itself and so derived keys that agreed
  with nothing in the world. RFC 8292's example signature cannot be reproduced (ECDSA is
  randomised), so what is checked is that **its** token verifies against **its** key, that a
  single flipped character of the signature does not, and that ours has the same shape and
  verifies too. The sender half adds what the design decided rather than what the RFCs did:
  nothing for a linked device's act, one notice for a reply that also names its parent's
  author, a dead key dropped on a 410 and never tried again, the queue bounded under a long
  outage, and a key that survives a restart but not its own `exp`.
- `test/stage-c.test.js` — naming somebody in a **group**: the spans the composer's own
  `resolveMentions` writes, carried to both other members and read back from each of their
  conversations, and a span that does not fit its text refused before anything is sealed.
- The browser tests get the bell's badge (`.notices-badge`) and the completion popup
  (`.mention-complete`), and the e2e scenario gains one mention passed between two peers,
  with the link resolving to the right profile on the receiving side. *As built* for stage
  2, the mention is carried by a **seeded link** instead (DESIGN.md §4.4), for the reason
  video's first release used one: no composer writes the field yet, and a link is the one
  way to put a post with such a field into a real browser. *As built* for stage 3, the
  peer-to-peer half arrived as promised and in the same scenario: Alice types `@`, is
  offered the people her device knows of, dismisses the popup with Escape, narrows it to
  Bob, takes him with the keyboard and posts — and at Bob's tab the post carries the span,
  the name is read from his own profile, the link goes to his page, and the mention is on
  his bell and in the row the other four kinds use. The keys are pressed through the
  debugger's input path rather than dispatched as events, so what is tested is that the
  completion takes Enter *instead of* the textarea, which a synthetic event cannot show.
  *As built* for stage 4, the scenario names somebody in a **group** made in the interface:
  Alice is offered the two other members and never herself, takes Bob with the keyboard,
  sends with the same key a moment later, and the span is read three ways — her own bubble
  and his, where his name comes from his own profile and the link goes to his page, and the
  third member's, who runs the core with no interface and finds the span in the payload
  itself (`window.__carol.named()`). The typing happens in Alice's tab because a key press
  from the debugger reaches one of the open tabs and not whichever was last brought to the
  front; what the other tabs do here is read.
- `src/sw-notify.js`'s mapping, tested in `test/push.test.js`: one push becomes one line built
  from what the device already holds, the name is read here and never sent, "just new
  activity" is honoured whatever the sender said, a payload that does not check out yields
  nothing to show, and every kind the sender can write is a kind the reader can read —
  which is the one way two files with no import between them could drift apart. Plus one
  check on `dist/sw.js` itself, because the build inlines that module and the two ways that
  can ship broken — a token never filled in, an `export` left behind — both make a worker
  that throws on registration and an app that silently stops working offline.
- `test/pwa.test.js` gained the push origins in `connect-src`, in both copies of the
  policy. It is the only check that would catch a feature which works everywhere locally
  and is refused by our own headers on the deployed site.
- Push itself cannot be tested in this harness. The probe of §5.2 is a script under
  `scripts/`, run by hand against real browsers, and its results belong in this document.
  *As built*, the browser scenario does cover the half of §5.6 that needs no push service:
  `PushManager` is taken away from Bob's tab before the app's own script runs, and the step
  then reads what the settings card says for itself — the explanation of §5.9 above the
  switch rather than below it, the switch off and disabled, the line saying which of the
  three reasons it is, and the two rows that need no push service still working. That is
  how most browsers in the world look to this app, and the whole of the gate is that it
  costs one disabled row.

## 11. Decisions taken

1. **A follower you do not follow back cannot reach your phone.** The argument for letting
   them was that most of a real notification feed comes from people you do not follow; the
   argument against is that free identities make that a spam channel with no authority to
   appeal to. Taken as no (§5.4), and revisitable: it is one member of a set and a rate
   limit, not a shape.
2. **One day between mention release 1 and release 2.** The general rule wants however long
   it takes installed copies to update, which nobody can observe. Today's network is two
   people who update their own copies, so the answer is a day. The two releases and the
   frozen validator stay (§2): they cost a day now and cannot be added back later, and the
   hazard returns with the third installed copy.
3. **The VAPID keypair is per person.** One key in the bundle would be simpler and is what
   every other web app does, because every other web app has one sender. Per person costs
   nothing and means a key that gets blocked takes one person down instead of everybody
   (§5.3).
4. **Only the person who did the thing pushes it.** Any peer holding a wake key could have
   pushed any event it had replicated, and `Topic` would have collapsed the duplicates —
   more reliable, at the price of a rule nobody can state in a sentence and of many more
   peers routinely ringing your phone. Taken as the narrow one (§5.4); what it costs is in
   §5.6, and it is paid in a notification that is late rather than wrong.
5. **Mentions never appear in profile bios or group names.** Not now and not later: a bio is
   not a conversation, and each would want a wait of its own (§3.5).
