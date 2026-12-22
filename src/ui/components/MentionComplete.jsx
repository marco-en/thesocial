// The `@` completion (docs/NOTIFICATIONS.md §3.4): a hook that holds what is
// being typed and who is highlighted, and the popup that shows them. One of
// each, because the composer and the message box (§3.5) have one behaviour to
// learn between them.
//
// The rules it runs on are in src/ui/lib/mentions.js, with no interface around
// them. What is left here is a list, four keys and an insertion.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ListItemButton from '@mui/material/ListItemButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { LIMITS } from '../../core/feed.js';
import { useMe } from '../state/services.jsx';
import { useViews } from '../state/views.jsx';
import { useI18n, useT } from '../i18n/index.jsx';
import { mentionCandidates, mentionCollator, mentionLabel, mentionQuery } from '../lib/mentions.js';
import { UserAvatar } from './UserAvatar.jsx';
import { DisplayName, ShortId } from './people.jsx';

/**
 * @param {object}   options
 * @param {string}   options.text       the text being written
 * @param {Function} options.setText    sets it, caret and all
 * @param {object}   options.inputRef   ref to the textarea it is written in
 * @param {Array}    options.picked     the draft's mention list: [{ id, name }]
 * @param {Function} options.setPicked  sets that list
 * @param {Array}    [options.chain]    the people already in the thread, nearest first
 * @param {number}   [options.maxLength] what the field accepts
 */
export function useMentionComplete({ text, setText, inputRef, picked, setPicked, chain = [], maxLength = LIMITS.postLength }) {
  const me = useMe();
  const views = useViews();
  const { language } = useI18n();
  const collator = useMemo(() => mentionCollator(language), [language]);
  const [query, setQuery] = useState(null); // { at, query } under the caret, or null
  const [active, setActive] = useState(0);
  const caretTo = useRef(null);

  const candidates = useMemo(
    () => (query ? mentionCandidates({ views, me, chain, query: query.query, collator }) : []),
    [query, views, me, chain, collator],
  );
  const open = candidates.length > 0;

  // The caret after an insertion, set once React has put the new text in the
  // field. Not in `pick`: the value there is still the old one.
  useEffect(() => {
    if (caretTo.current === null) return;
    const to = caretTo.current;
    caretTo.current = null;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(to, to);
  });

  /** Call on every change of the text, with the field itself. */
  const update = useCallback((el) => {
    setQuery(mentionQuery(el.value, el.selectionStart ?? el.value.length));
    setActive(0);
  }, []);

  const close = useCallback(() => setQuery(null), []);

  /** Replace the query with `@Name ` and remember who that was (§3.4). */
  const pick = useCallback(
    (id) => {
      if (!query) return;
      const label = mentionLabel(views.nameOf(id), id);
      const insert = `@${label} `;
      // What is replaced is the query, start to end, and the end is where the
      // caret was when the query was read — not where the field's selection
      // happens to be now. The two are the same while somebody types, and only
      // the query is right when they are not: a caret moved since says the
      // popup is stale, and a field that has never been focused says nothing
      // at all.
      const end = query.at + 1 + query.query.length;
      const next = text.slice(0, query.at) + insert + text.slice(end);
      setQuery(null);
      if (next.length > maxLength) return; // nothing silently truncated: the text stays as it is
      setText(next);
      setPicked([...picked.filter((entry) => entry.id !== id), { id, name: label }]);
      caretTo.current = query.at + insert.length;
    },
    [query, text, setText, picked, setPicked, views, inputRef, maxLength],
  );

  /**
   * Arrow keys, Enter and Tab take the highlighted person; Escape dismisses the
   * popup, after which Enter is a newline again. Handled keys are stopped here,
   * so Escape does not also close the dialog the composer may be in, and
   * Ctrl/⌘ + Enter is left alone because that posts.
   */
  const onKeyDown = useCallback(
    (event) => {
      if (!open || event.metaKey || event.ctrlKey || event.altKey) return false;
      switch (event.key) {
        case 'ArrowDown':
          setActive((i) => (i + 1) % candidates.length);
          break;
        case 'ArrowUp':
          setActive((i) => (i - 1 + candidates.length) % candidates.length);
          break;
        case 'Enter':
        case 'Tab':
          pick(candidates[Math.min(active, candidates.length - 1)]);
          break;
        case 'Escape':
          setQuery(null);
          break;
        default:
          return false;
      }
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    [open, candidates, active, pick],
  );

  return { open, candidates, active, setActive, pick, update, close, onKeyDown };
}

/**
 * The list itself, against the box being typed in. The caller wraps the field
 * in something positioned, since the popup places itself against it.
 *
 * `above` opens it upwards, which is what a conversation's composer needs: that
 * box sits at the foot of the window, where there is nothing below it to open
 * into.
 */
export function MentionComplete({ state, above = false }) {
  const t = useT();
  const views = useViews();
  if (!state.open) return null;
  return (
    <Paper
      className="mention-complete"
      elevation={8}
      role="listbox"
      aria-label={t('composer.mentionList')}
      sx={{
        position: 'absolute',
        zIndex: 'modal',
        ...(above ? { bottom: '100%', mb: 0.5 } : { top: '100%' }),
        left: 0,
        minWidth: 260,
        maxWidth: '100%',
        maxHeight: 264,
        overflowY: 'auto',
        py: 0.5,
      }}
    >
      {state.candidates.map((id, i) => (
        <ListItemButton
          key={id}
          className="candidate"
          data-id={id}
          role="option"
          aria-selected={i === state.active}
          selected={i === state.active}
          ref={i === state.active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
          onMouseEnter={() => state.setActive(i)}
          onMouseDown={(event) => event.preventDefault()} // the caret stays in the box
          onClick={() => state.pick(id)}
          sx={{ py: 0.5 }}
        >
          <UserAvatar id={id} name={views.nameOf(id)} size="small" />
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'baseline', flexWrap: 'wrap', ml: 1.5, minWidth: 0 }}>
            <Typography component="span" sx={{ fontWeight: 600 }}>
              <DisplayName name={views.nameOf(id)} />
            </Typography>
            <ShortId id={id} />
          </Stack>
        </ListItemButton>
      ))}
    </Paper>
  );
}
