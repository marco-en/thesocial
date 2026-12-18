// Dates, relative times and sizes in the language being shown.
//
// All of it goes through the chosen interface language rather than the
// browser's own locale, so switching the interface to Japanese switches the
// dates too; a person reading in one language and seeing dates in another is
// the bug this avoids.

import { formatNumber } from './format.js';

const KIB = 1024;
const MIB = 1024 * 1024;

const dateFormats = new Map();

function dateFormat(language, options) {
  const key = `${language}\u0000${JSON.stringify(options)}`;
  let format = dateFormats.get(key);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat(language, options);
    } catch {
      format = new Intl.DateTimeFormat('en', options);
    }
    dateFormats.set(key, format);
  }
  return format;
}

/**
 * The formatters a component needs, bound to one language and translator.
 * `t` comes from the translator, so the short forms ("5m") and the units
 * ("MB") are translated like any other message.
 */
export function createFormats(language, t) {
  /** A date on its own: "9 December 2026". */
  const date = (ts) => dateFormat(language, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ts));

  /** The short date a time older than a week falls back to. */
  const shortDate = (ts) => dateFormat(language, { dateStyle: 'short' }).format(new Date(ts));

  /** Date and time, for the tooltip on a post's age. */
  const dateTime = (ts) => dateFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));

  /** "now", "5m", "3h", "2d", then a date. */
  const timeAgo = (ts, now = Date.now()) => {
    const seconds = Math.max(0, Math.round((now - ts) / 1000));
    if (seconds < 45) return t('time.now');
    if (seconds < 3600) return t('time.minutes', { n: Math.round(seconds / 60) });
    if (seconds < 86400) return t('time.hours', { n: Math.round(seconds / 3600) });
    if (seconds < 7 * 86400) return t('time.days', { n: Math.round(seconds / 86400) });
    return shortDate(ts);
  };

  /**
   * A byte count as KB or MB. Under a megabyte it is whole kilobytes (and
   * never "0 KB" for something that exists); above, one decimal.
   */
  const size = (bytes) =>
    bytes < MIB
      ? t('units.kb', { size: bytes === 0 ? 0 : Math.max(1, Math.round(bytes / KIB)) })
      : t('units.mb', { size: Number((bytes / MIB).toFixed(1)) });

  /** Megabytes with one decimal below 10 MB, whole above: for storage totals. */
  const megabytes = (bytes) =>
    t('units.mb', { size: Number((bytes / MIB).toFixed(bytes < 10 * MIB ? 1 : 0)) });

  /**
   * A length of time as a clock reading: "0:47", "3:05", "1:02:09". Each part
   * is in the language's own digits, and only the first is unpadded, so the
   * reading is as short as what it measures.
   */
  const duration = (ms) => {
    const seconds = Math.max(0, Math.round(ms / 1000));
    const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
    if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
    return parts
      .map((part, i) => (i === 0 ? formatNumber(language, part) : formatNumber(language, part, { minimumIntegerDigits: 2, useGrouping: false })))
      .join(':');
  };

  /** A plain number in the language's digits, for counts shown on their own. */
  const number = (value) => formatNumber(language, value);

  return { date, shortDate, dateTime, timeAgo, size, megabytes, duration, number };
}
