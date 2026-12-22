// Pure formatting helpers for the interface. Anything whose wording depends on
// the language lives in src/ui/i18n instead: counts go through the translator's
// plural forms, and times and sizes through createFormats().

/** A stable hue (0–359) for an id, so a person keeps their avatar colour everywhere. */
export function hueOf(id) {
  let hue = 0;
  for (const c of id) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return hue;
}

/** The first character of a name (whole emoji included), upper-cased; '?' without a name. */
export const initialOf = (name) => (name?.trim() ? Array.from(name.trim())[0].toUpperCase() : '?');

/**
 * A default name for this device, from its user agent: "Firefox on Android",
 * "Safari on iPhone"… Browser and system names are product names and stay as
 * they are; `t`, when given, translates what joins them and the fallback.
 */
export function deviceNameFrom(userAgent = '', t = null) {
  const browser = [
    [/Edg\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/Firefox\/|FxiOS/, 'Firefox'],
    [/Chrome\/|CriOS/, 'Chrome'],
    [/Safari\//, 'Safari'],
  ].find(([re]) => re.test(userAgent))?.[1];
  const system = [
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/CrOS/, 'ChromeOS'],
    [/Mac OS X|Macintosh/, 'Mac'],
    [/Windows/, 'Windows'],
    [/Linux/, 'Linux'],
  ].find(([re]) => re.test(userAgent))?.[1];
  if (browser && system) return t ? t('devices.nameOn', { browser, system }) : `${browser} on ${system}`;
  return browser ?? system ?? (t ? t('devices.newDevice') : 'New device');
}

export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'"*_~]$/;
const CLOSERS = { ')': '(', ']': '[', '}': '{' };

/** Drop punctuation that ends the sentence rather than the URL, and closing brackets without an opener. */
function trimUrl(raw) {
  let url = raw;
  for (;;) {
    const last = url.at(-1);
    if (TRAILING_PUNCTUATION.test(last)) {
      url = url.slice(0, -1);
    } else if (CLOSERS[last] && url.split(CLOSERS[last]).length < url.split(last).length) {
      url = url.slice(0, -1);
    } else {
      return url;
    }
  }
}

/** The http(s) links in `text`, as spans: { at, len, part: { text, href } }. */
function urlSpans(text) {
  const spans = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimUrl(match[0]);
    let href;
    try {
      const parsed = new URL(/^www\./i.test(url) ? `https://${url}` : url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') href = parsed.href;
    } catch {}
    if (!href) continue;
    spans.push({ at: match.index, len: url.length, part: { text: url, href } });
  }
  return spans;
}

/**
 * A character that cannot sit just before a mention (docs/NOTIFICATIONS.md
 * §3.3): a letter, a digit or a dot, so that a mention cannot hide inside an
 * email address or something that reads like one.
 */
const NOT_BEFORE_MENTION = /[\p{L}\p{N}.]/u;

/**
 * The spans of `text` a post's `mentions` claim, as far as this renderer is
 * willing to show them (§3.3). The validator has already refused anything a
 * message cannot prove about itself (feed.js), and it deliberately refuses no
 * more than that: every judgement of taste is here instead, where it may change
 * in any release, because rendering is not acceptance (§2).
 *
 *   - a span is clamped at the first newline it contains
 *   - a span whose preceding character is a letter, digit or `.` is left plain
 *   - a span overlapping a URL is left plain: the URL wins
 *
 * Out-of-order or overlapping spans are skipped rather than trusted, because
 * this is handed whatever a peer signed.
 */
function mentionSpans(text, mentions, urls) {
  const spans = [];
  let from = 0;
  for (const { at, len, id } of mentions) {
    if (!Number.isInteger(at) || !Number.isInteger(len) || at < from || at + len > text.length) continue;
    const claimed = text.slice(at, at + len);
    if (claimed[0] !== '@') continue;
    const newline = claimed.search(/[\n\r\u2028\u2029]/);
    const label = newline === -1 ? claimed : claimed.slice(0, newline);
    if (label.length < 2) continue;
    if (at > 0 && NOT_BEFORE_MENTION.test(text[at - 1])) continue;
    const end = at + label.length;
    if (urls.some((url) => url.at < end && at < url.at + url.len)) continue;
    spans.push({ at, len: label.length, part: { text: label, mention: id } });
    from = end;
  }
  return spans;
}

/** Put spans back into the text they came from, with the plain runs between. */
function assemble(text, spans) {
  const parts = [];
  let from = 0;
  for (const span of spans) {
    if (span.at > from) parts.push({ text: text.slice(from, span.at) });
    parts.push(span.part);
    from = span.at + span.len;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/**
 * Splits post text into plain strings and links: [{ text }, { text, href }, …].
 * Only http(s) links are produced, since post text comes from other peers.
 */
export function splitLinks(text) {
  return assemble(text, urlSpans(text));
}

/**
 * The same, with the people a post names woven in: a mention part is
 * `{ text, mention: <author id> }`, where `text` is the author's own characters
 * and `mention` is the id the renderer resolves a name from — never the text
 * (§3.3). Rejoining every part's `text` gives back what was signed.
 */
export function splitText(text, mentions = null) {
  const urls = urlSpans(text);
  if (!mentions?.length) return assemble(text, urls);
  const spans = [...urls, ...mentionSpans(text, mentions, urls)].sort((a, b) => a.at - b.at);
  return assemble(text, spans);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
