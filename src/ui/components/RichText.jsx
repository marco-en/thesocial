// Text somebody else wrote, with the two things in it that are not plain
// characters: http(s) links, and the people it names (docs/NOTIFICATIONS.md
// §3.3). One component, because a post's text and a conversation's bubble are
// the same problem — the splitter that finds both kinds of span is
// src/ui/lib/format.js, and the rules it applies are judgements of taste that
// may change in any release, never acceptance (§2).

import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import { useViews } from '../state/views.jsx';
import { splitText } from '../lib/format.js';
import { AuthorLink, ShortId } from './people.jsx';

/**
 * The text, with its URLs clickable (they open in a new tab) and the people it
 * names as links to their pages.
 *
 * `inherit` hands the surrounding colour to both, which is what a message
 * bubble needs: its background decides what can be read on it, and a link
 * painted the app's link colour on a filled bubble cannot be.
 *
 * @param {object}  options
 * @param {string}  options.text        the characters the author signed
 * @param {Array}   [options.mentions]  the spans of it that name people (§3.1)
 * @param {boolean} [options.inherit]   take the surrounding colour
 */
export function RichText({ text, mentions = null, inherit = false }) {
  return splitText(text, mentions).map((part, i) =>
    part.href ? (
      <Link key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow ugc" color={inherit ? 'inherit' : undefined}>
        {part.text}
      </Link>
    ) : part.mention ? (
      <Mention key={i} id={part.mention} text={part.text} inherit={inherit} />
    ) : (
      part.text
    ),
  );
}

/**
 * One name inside a piece of text: the same `AuthorLink` + `ShortId` pair every
 * other name in the app is shown as (§3.3).
 *
 * **The label comes from the profile, never from the text.** Text saying
 * `@Marco Ennilo` while the id belongs to somebody else is a thing anyone can
 * sign, and nowhere else in this app does an author's own claim about a name
 * stand. Where no profile has arrived there is nothing to read it from, so the
 * author's characters are shown instead — in the muted italic `Unnamed` already
 * uses, which is this app's way of saying "unverified" — and the short id is
 * beside it either way.
 *
 * Someone hidden by a block or a mute (§7.3) still renders, because the thread
 * has to read, but as the name and the short id with no link and no fetch.
 */
function Mention({ id, text, inherit = false }) {
  const views = useViews();
  const name = views.nameOf(id);
  const label = name ?? (
    <Box component="span" className="unverified" sx={{ fontStyle: 'italic', color: inherit ? 'inherit' : 'text.secondary', opacity: inherit ? 0.8 : 1 }}>
      {text}
    </Box>
  );
  return (
    <Box component="span" className="mention" data-id={id} sx={{ whiteSpace: 'nowrap' }}>
      {views.isHidden(id) ? (
        <Box component="span" className="author" sx={{ fontWeight: 650 }}>
          {label}
        </Box>
      ) : (
        <AuthorLink id={id} name={label} />
      )}{' '}
      <ShortId id={id} color={inherit ? 'inherit' : undefined} />
    </Box>
  );
}
