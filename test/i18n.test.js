// The interface's language: which one is chosen, how a message becomes text,
// and whether every catalogue can actually answer every key the code asks for.
//
// The last part is the one that catches real breakage: a key added to en.js and
// forgotten elsewhere, a plural without the forms its language needs, a
// placeholder mistranslated into something interpolate() will never fill.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LANGUAGES, DEFAULT_LANGUAGE, baseSubtag, directionOf, isLanguage } from '../src/ui/i18n/languages.js';
import {
  resolveLanguage,
  matchPreferred,
  languageForPage,
  savedLanguage,
  saveLanguage,
  STORAGE_KEY,
} from '../src/ui/i18n/resolve.js';
import { createTranslator, interpolate, templateOf, formatNumber } from '../src/ui/i18n/format.js';
import { createFormats } from '../src/ui/i18n/formats.js';
import { errorMessage, reasonMessage } from '../src/ui/i18n/errors.js';
import { messages as en } from '../src/ui/i18n/messages/en.js';
import { messages as fr } from '../src/ui/i18n/messages/fr.js';
import { messages as it } from '../src/ui/i18n/messages/it.js';
import { messages as es } from '../src/ui/i18n/messages/es.js';
import { messages as zh } from '../src/ui/i18n/messages/zh.js';
import { messages as ja } from '../src/ui/i18n/messages/ja.js';
import { messages as ar } from '../src/ui/i18n/messages/ar.js';

const CATALOGUES = { en, fr, it, es, zh, ja, ar };

// A fake localStorage: the real one can also be missing or throw, which
// savedLanguage and saveLanguage have to survive without taking the page down.
const fakeStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    size: () => data.size,
  };
};

const hostileStorage = {
  getItem() {
    throw new Error('blocked origin');
  },
  setItem() {
    throw new Error('quota exceeded');
  },
  removeItem() {
    throw new Error('blocked origin');
  },
};

// ---------------------------------------------------------------- the registry

test('every language in the registry has a catalogue, a name and a direction', () => {
  assert.deepEqual(
    LANGUAGES.map((l) => l.code),
    ['en', 'fr', 'it', 'es', 'zh', 'ja', 'ar'],
  );
  for (const { code, name, dir } of LANGUAGES) {
    assert.ok(CATALOGUES[code], `no catalogue for ${code}`);
    assert.ok(name.length > 0, `${code} has no name`);
    assert.ok(dir === 'ltr' || dir === 'rtl', `${code} has a strange direction`);
    // The name is written in the language itself, so the menu reads to the
    // person looking for their own language.
    assert.equal(name, name.trim());
  }
  assert.equal(directionOf('ar'), 'rtl');
  assert.equal(directionOf('en'), 'ltr');
  // An unknown code is not a crash: it reads as English, left to right.
  assert.equal(directionOf('kl'), 'ltr');
  assert.ok(!isLanguage('kl'));
});

test('a tag matches on its base subtag only', () => {
  assert.equal(baseSubtag('fr-CA'), 'fr');
  assert.equal(baseSubtag('zh-Hans-CN'), 'zh');
  assert.equal(baseSubtag('zh-TW'), 'zh');
  assert.equal(baseSubtag('es-419'), 'es');
  assert.equal(baseSubtag('AR'), 'ar');
  assert.equal(baseSubtag('pt_BR'), 'pt');
  assert.equal(baseSubtag('  ja  '), 'ja');
  // Not language tags.
  assert.equal(baseSubtag(''), '');
  assert.equal(baseSubtag(null), '');
  assert.equal(baseSubtag(undefined), '');
  assert.equal(baseSubtag('english'), '');
  assert.equal(baseSubtag('x'), '');
  assert.equal(baseSubtag('../../etc/passwd'), '');
});

// --------------------------------------------------------------- which language

test('the browser’s preference list picks the first language we have', () => {
  assert.equal(matchPreferred(['fr-CA', 'en-US']), 'fr');
  assert.equal(matchPreferred(['nb-NO', 'da', 'it-CH', 'en']), 'it');
  assert.equal(matchPreferred(['zh-TW', 'zh-Hans']), 'zh');
  // Nothing we have: the caller decides what to do, so this is null, not 'en'.
  assert.equal(matchPreferred(['nb-NO', 'da']), null);
  assert.equal(matchPreferred([]), null);
  assert.equal(matchPreferred(), null);
});

test('?lang= wins, then the saved choice, then the browser, then English', () => {
  const browser = ['ja-JP', 'en-US'];

  // 1. the address
  assert.equal(resolveLanguage({ requested: 'it', saved: 'fr', preferred: browser }), 'it');
  assert.equal(resolveLanguage({ requested: 'it-CH', saved: 'fr', preferred: browser }), 'it');
  // 2. the saved choice, when the address asks for nothing we have
  assert.equal(resolveLanguage({ requested: null, saved: 'fr', preferred: browser }), 'fr');
  assert.equal(resolveLanguage({ requested: 'xx', saved: 'fr', preferred: browser }), 'fr');
  // 3. the browser
  assert.equal(resolveLanguage({ preferred: browser }), 'ja');
  assert.equal(resolveLanguage({ saved: 'nope', preferred: browser }), 'ja');
  // 4. English
  assert.equal(resolveLanguage({ preferred: ['nb-NO'] }), DEFAULT_LANGUAGE);
  assert.equal(resolveLanguage({}), DEFAULT_LANGUAGE);
  assert.equal(resolveLanguage(), DEFAULT_LANGUAGE);
});

test('a first visit reads the browser’s languages, and the choice is remembered after', () => {
  const storage = fakeStorage();
  const navigator = { languages: ['ar', 'fr-FR', 'en'] };

  // No saved choice yet: Accept-Language, as the browser holds it.
  assert.equal(languageForPage({ search: '', storage, navigator }), 'ar');

  // The menu saves a choice, and it outranks the browser from then on.
  saveLanguage('fr', storage);
  assert.equal(savedLanguage(storage), 'fr');
  assert.equal(languageForPage({ search: '', storage, navigator }), 'fr');

  // ?lang= overrides for this page only, and does not touch what is saved.
  assert.equal(languageForPage({ search: '?lang=en&profile=alice', storage, navigator }), 'en');
  assert.equal(savedLanguage(storage), 'fr');

  // Forgetting the choice falls back to the browser again.
  saveLanguage(null, storage);
  assert.equal(savedLanguage(storage), null);
  assert.equal(languageForPage({ search: '', storage, navigator }), 'ar');
});

test('only a browser with no languages list falls back to navigator.language', () => {
  const storage = fakeStorage();
  assert.equal(languageForPage({ search: '', storage, navigator: { language: 'es-MX' } }), 'es');
  assert.equal(languageForPage({ search: '', storage, navigator: {} }), 'en');
  assert.equal(languageForPage({ search: '', storage, navigator: undefined }), 'en');
});

test('stored rubbish and unavailable storage both mean "no saved choice"', () => {
  assert.equal(savedLanguage(fakeStorage({ [STORAGE_KEY]: 'klingon' })), null);
  assert.equal(savedLanguage(fakeStorage({ [STORAGE_KEY]: '' })), null);
  assert.equal(savedLanguage(fakeStorage()), null);
  assert.equal(savedLanguage(undefined), null);
  // Private browsing, a blocked origin, a full quota: nothing throws, the page
  // simply does not remember.
  assert.equal(savedLanguage(hostileStorage), null);
  assert.doesNotThrow(() => saveLanguage('fr', hostileStorage));
  assert.doesNotThrow(() => saveLanguage(null, hostileStorage));
  assert.doesNotThrow(() => saveLanguage('fr', undefined));
  // A code we don't have is never written, so a later visit can't be stuck.
  const storage = fakeStorage();
  saveLanguage('klingon', storage);
  assert.equal(storage.size(), 0);
});

// ------------------------------------------------------------------ the format

test('placeholders are filled, doubled braces are literal, a missing one stays visible', () => {
  assert.equal(interpolate('Hello {name}', { name: 'Ada' }), 'Hello Ada');
  assert.equal(interpolate('{a} and {b}', { a: 'x', b: 'y' }), 'x and y');
  assert.equal(interpolate('{{name}}'), '{name}');
  assert.equal(interpolate('{{{name}}}', { name: 'Ada' }), '{Ada}');
  assert.equal(interpolate('?profile={{name}}'), '?profile={name}');
  // A value the caller forgot is left as the placeholder: a bug you can see in
  // the interface beats a sentence with a hole in it.
  assert.equal(interpolate('Hello {name}'), 'Hello {name}');
  assert.equal(interpolate('Hello {name}', { other: 1 }), 'Hello {name}');
  // An empty string is a value, not a missing one.
  assert.equal(interpolate('Hello {name}', { name: '' }), 'Hello ');
  assert.equal(interpolate('Hello {name}', { name: null }), 'Hello ');
  // Nothing to fill.
  assert.equal(interpolate('Home'), 'Home');
});

test('numbers in a message are written in the language’s own digits', () => {
  assert.equal(interpolate('{count} peers', { count: 1234 }, 'en'), '1,234 peers');
  assert.equal(interpolate('{count} nœuds', { count: 1234 }, 'fr'), '1 234 nœuds');
  assert.equal(formatNumber('en', 1234), '1,234');
  assert.equal(formatNumber('ar', 3), new Intl.NumberFormat('ar').format(3));
  // A language Intl doesn't know is not a crash.
  assert.equal(formatNumber('not a locale', 7), '7');
  // Only numbers go through the number format.
  assert.equal(interpolate('{id}', { id: '1234' }, 'fr'), '1234');
  assert.equal(formatNumber('en', NaN), 'NaN');
  assert.equal(formatNumber('en', 'x'), 'x');
});

test('the plural form follows the language, not the catalogue', () => {
  const entry = {
    zero: 'zero',
    one: 'one',
    two: 'two',
    few: 'few',
    many: 'many',
    other: 'other',
  };
  const pick = (language, count) => templateOf({ k: entry }, 'k', { count }, language);

  // English: one and other.
  assert.equal(pick('en', 1), 'one');
  assert.equal(pick('en', 0), 'other');
  assert.equal(pick('en', 2), 'other');

  // French counts zero as singular.
  assert.equal(pick('fr', 0), 'one');
  assert.equal(pick('fr', 1), 'one');
  assert.equal(pick('fr', 2), 'other');

  // Japanese and Chinese have one form.
  assert.equal(pick('ja', 1), 'other');
  assert.equal(pick('zh', 7), 'other');

  // Arabic uses all six.
  assert.equal(pick('ar', 0), 'zero');
  assert.equal(pick('ar', 1), 'one');
  assert.equal(pick('ar', 2), 'two');
  assert.equal(pick('ar', 3), 'few');
  assert.equal(pick('ar', 11), 'many');
  assert.equal(pick('ar', 100), 'other');

  // A form the catalogue leaves out falls back to `other`.
  assert.equal(templateOf({ k: { other: 'other' } }, 'k', { count: 1 }, 'en'), 'other');
  // No count at all: `other` is the neutral wording.
  assert.equal(templateOf({ k: entry }, 'k', {}, 'ar'), 'other');
  assert.equal(templateOf({ k: entry }, 'k', { count: 'many' }, 'ar'), 'other');
  // Nothing there.
  assert.equal(templateOf({}, 'k', {}, 'en'), null);
  assert.equal(templateOf(null, 'k', {}, 'en'), null);
});

test('a key the language is missing comes from English; one nobody has comes back as itself', () => {
  const missing = [];
  const { t } = createTranslator({
    language: 'fr',
    messages: { 'nav.home': 'Accueil' },
    fallback: en,
    onMissing: (key) => missing.push(key),
  });

  assert.equal(t('nav.home'), 'Accueil');
  assert.equal(t('nav.network'), en['nav.network']); // not translated here: English, not blank
  assert.equal(t('no.such.key'), 'no.such.key');
  assert.deepEqual(missing, ['no.such.key']);

  // English itself has no fallback, and must not need one.
  const plain = createTranslator({ language: 'en', messages: en });
  assert.equal(plain.t('nav.home'), en['nav.home']);
});

test('<b> marks emphasis: t() drops the markers, parts() splits around them', () => {
  const { t, parts } = createTranslator({
    language: 'en',
    messages: {
      link: 'Choose <b>Link to an existing account</b> on the welcome page.',
      both: '<b>{name}</b> and <b>{other}</b>',
      none: 'Nothing in bold.',
    },
  });

  assert.equal(t('link'), 'Choose Link to an existing account on the welcome page.');
  assert.deepEqual(parts('link'), [
    'Choose ',
    { bold: 'Link to an existing account' },
    ' on the welcome page.',
  ]);
  assert.deepEqual(parts('none'), ['Nothing in bold.']);
  assert.deepEqual(parts('both', { name: 'Ada', other: 'Bo' }), [
    { bold: 'Ada' },
    ' and ',
    { bold: 'Bo' },
  ]);
  // An unknown key is still one part, so a caller can always map over it.
  assert.deepEqual(parts('no.such.key'), ['no.such.key']);
});

// ----------------------------------------------------------------- the formats

test('times and sizes are written in the chosen language, not the machine’s locale', () => {
  const formats = (language) => {
    const { t } = createTranslator({ language, messages: CATALOGUES[language], fallback: en });
    return createFormats(language, t);
  };

  const now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const en_ = formats('en');
  assert.equal(en_.timeAgo(now, now), 'now');
  assert.equal(en_.timeAgo(now - 30_000, now), 'now'); // under 45 seconds
  assert.equal(en_.timeAgo(now - 5 * 60_000, now), '5m');
  assert.equal(en_.timeAgo(now - 3 * 3_600_000, now), '3h');
  assert.equal(en_.timeAgo(now - 2 * 86_400_000, now), '2d');
  // Over a week it becomes a date, in the language being shown.
  assert.equal(en_.timeAgo(now - 30 * 86_400_000, now), en_.shortDate(now - 30 * 86_400_000));
  // A clock that is behind doesn't produce a negative age.
  assert.equal(en_.timeAgo(now + 60_000, now), 'now');

  // A video's length reads as a clock: minutes unpadded, seconds padded, and
  // hours only when there are any (DESIGN.md §4.5).
  assert.equal(en_.duration(0), '0:00');
  assert.equal(en_.duration(47_000), '0:47');
  assert.equal(en_.duration(47_400), '0:47');
  assert.equal(en_.duration(185_000), '3:05');
  assert.equal(en_.duration(3_725_000), '1:02:05');

  for (const { code } of LANGUAGES) {
    const f = formats(code);
    for (const text of [f.timeAgo(now - 5 * 60_000, now), f.date(now), f.shortDate(now), f.dateTime(now)]) {
      assert.ok(typeof text === 'string' && text.length > 0, `${code} produced no date`);
      assert.ok(!text.includes('{'), `${code} left a placeholder in a date: ${text}`);
    }
    // Sizes are whole kilobytes under a megabyte, and never "0 KB" for a real file.
    assert.ok(f.size(0).includes(f.number(0)));
    assert.ok(f.size(1).includes(f.number(1)), `${code}: a 1-byte file read as 0 KB`);
    assert.ok(f.size(2 * 1024 * 1024).includes(f.number(2)));
    assert.ok(f.megabytes(20 * 1024 * 1024).includes(f.number(20)));
    // A length is in the language's own digits too, seconds padded to two.
    const minuteFive = f.duration(65_000);
    assert.ok(minuteFive.includes(f.number(1)) && minuteFive.includes(f.number(5)), `${code}: 1:05 read as ${minuteFive}`);
    assert.ok(!minuteFive.includes('{'), `${code} left a placeholder in a length: ${minuteFive}`);
    assert.equal(f.duration(5_000).split(':').at(-1).length, 2, `${code}: seconds are not padded`);
  }

  // The interface language decides, so Japanese dates look Japanese.
  assert.notEqual(formats('ja').date(now), formats('en').date(now));
});

// ------------------------------------------------------------------ the errors

test('an error from core or net is translated by its code, and falls back to its message', () => {
  const { t } = createTranslator({ language: 'fr', messages: fr, fallback: en });

  // A code the catalogue has: the French wording, not the English in the Error.
  const wrongPassword = Object.assign(new Error('Wrong password, or a damaged file.'), {
    code: 'backup.wrongPassword',
  });
  assert.equal(errorMessage(t, wrongPassword), fr['errors.backup.wrongPassword']);

  // Parameters travel with the code.
  const tooShort = Object.assign(new Error('Use a password of at least 12 characters.'), {
    code: 'backup.passwordTooShort',
    params: { min: 12 },
  });
  assert.ok(errorMessage(t, tooShort).includes('12'));

  // No code, or a code nobody translated: the English message, which every one
  // of these errors carries, rather than a key shown to the reader.
  assert.equal(errorMessage(t, new Error('Something specific')), 'Something specific');
  assert.equal(
    errorMessage(t, Object.assign(new Error('Something specific'), { code: 'nope.nope' })),
    'Something specific',
  );
  assert.equal(errorMessage(t, null), '');
  assert.equal(errorMessage(t, 'a string'), 'a string');

  // A reason is sometimes already text (a peer's own words), sometimes an error.
  assert.equal(reasonMessage(t, 'already text'), 'already text');
  assert.equal(reasonMessage(t, wrongPassword), fr['errors.backup.wrongPassword']);
});

// ------------------------------------------------------------ the whole catalogue

test('every language answers every key the code can ask for', () => {
  const keys = Object.keys(en);
  assert.ok(keys.length > 300, 'the English catalogue looks truncated');

  for (const [code, catalogue] of Object.entries(CATALOGUES)) {
    if (code === DEFAULT_LANGUAGE) continue;
    const missing = keys.filter((key) => !(key in catalogue));
    const extra = Object.keys(catalogue).filter((key) => !(key in en));
    assert.deepEqual(missing, [], `${code} is missing keys`);
    assert.deepEqual(extra, [], `${code} has keys English doesn’t`);
  }
});

test('a message that counts has every plural form its language needs', () => {
  for (const [code, catalogue] of Object.entries(CATALOGUES)) {
    const rules = new Intl.PluralRules(code);
    // The categories this language actually uses, found the same way
    // templateOf() finds them. 0–200 covers every Arabic form, including the
    // `other` that only appears at 100.
    const needed = new Set(['other']);
    for (let n = 0; n <= 200; n += 1) needed.add(rules.select(n));

    for (const [key, entry] of Object.entries(catalogue)) {
      if (typeof entry === 'string') continue;
      assert.equal(typeof entry, 'object', `${code}/${key} is neither text nor plural forms`);
      for (const category of needed) {
        assert.equal(
          typeof entry[category],
          'string',
          `${code}/${key} has no "${category}" form, which this language needs`,
        );
      }
      for (const category of Object.keys(entry)) {
        assert.ok(needed.has(category), `${code}/${key} has a "${category}" form this language never uses`);
      }
    }

    // A key English counts on must count in every language: dropping the
    // plural forms would show the `other` wording for a count of one.
    for (const [key, entry] of Object.entries(en)) {
      if (typeof entry === 'string') continue;
      assert.equal(typeof catalogue[key], 'object', `${code}/${key} should have plural forms`);
    }
  }
});

test('no translation invents a placeholder the code will never fill', () => {
  const names = (value) =>
    new Set(
      (typeof value === 'string' ? [value] : Object.values(value)).flatMap((text) => [
        ...String(text).matchAll(/(?<!\{)\{(\w+)\}/g),
      ].map((match) => match[1])),
    );

  for (const [code, catalogue] of Object.entries(CATALOGUES)) {
    if (code === DEFAULT_LANGUAGE) continue;
    for (const [key, entry] of Object.entries(catalogue)) {
      const allowed = names(en[key]);
      for (const name of names(entry)) {
        assert.ok(
          allowed.has(name),
          `${code}/${key} asks for {${name}}, which the code doesn’t pass (English takes ${[...allowed].join(', ') || 'nothing'})`,
        );
      }
    }
  }
});

test('every message renders without leaving a placeholder or a stray tag', () => {
  // Values for every placeholder English uses, so one pass over a catalogue
  // proves each message can actually be filled in.
  const values = {
    count: 3,
    n: 5,
    min: 12,
    max: 8,
    length: 43,
    ready: 28,
    seconds: 60,
    size: 1.5,
    total: '12 MB',
    cached: '3 MB',
    cap: '50 MB',
    number: 2,
    name: 'Ada',
    who: 'Ada and 2 others',
    first: 'Ada',
    second: 'Bo',
    other: 'Bo',
    id: 'abc',
    date: '9 December 2026',
    profile: 'alice',
    browser: 'Firefox',
    system: 'Linux',
    label: 'image 1',
    reason: 'the network dropped',
    text: 'see you there',
    replies: '3 replies',
    messages: '7 posts',
    posts: '7 posts',
    images: '2 images',
    address: '203.0.113.7',
    scheme: 'http',
    port: 'abc',
    entry: 'turns:relay.example',
    code: 437,
  };

  for (const code of Object.keys(CATALOGUES)) {
    const { t, parts } = createTranslator({ language: code, messages: CATALOGUES[code], fallback: en });
    for (const key of Object.keys(en)) {
      for (const count of [0, 1, 2, 3, 11, 100]) {
        const text = t(key, { ...values, count });
        assert.ok(text !== key, `${code}/${key} produced nothing`);
        assert.ok(!/\{\w+\}/.test(text), `${code}/${key} left a placeholder: ${text}`);
        assert.ok(!/<\/?b>/.test(text), `${code}/${key} left a <b> marker: ${text}`);
        // Whatever t() shows, parts() has to be able to split it.
        assert.equal(
          parts(key, { ...values, count })
            .map((part) => (typeof part === 'string' ? part : part.bold))
            .join(''),
          text,
        );
      }
    }
  }
});

test('“The Social” is never translated, and the catalogues agree on the product’s own words', () => {
  // The name is the name. A translated one in a message would read as a
  // different application — and this name needs the guard more than "Wisp"
  // did, because it looks like an ordinary phrase that a translator would
  // helpfully render (docs/RENAME.md §8).
  let checked = 0;
  for (const [code, catalogue] of Object.entries(CATALOGUES)) {
    for (const [key, entry] of Object.entries(en)) {
      if (typeof entry !== 'string' || !entry.includes('The Social')) continue;
      checked++;
      const translated = catalogue[key];
      assert.ok(
        typeof translated === 'string' && translated.includes('The Social'),
        `${code}/${key} should still name The Social`,
      );
    }
  }
  // The loop above is vacuous if the name ever stops appearing in en.js, which
  // is how this test quietly stopped guarding anything during the rename.
  assert.ok(checked > 0, 'en.js should name the product somewhere');
});

test('no catalogue invents a translated or declined form of the name', () => {
  // The forms a well-meaning translator reaches for first, in the languages
  // where the name reads as an article plus an adjective.
  const WRONG = ['La Social', 'El Social', 'Le Social', 'Il Social', 'Lo Social', 'ザ・ソーシャル', 'الاجتماعي'];
  for (const [code, catalogue] of Object.entries(CATALOGUES)) {
    for (const [key, entry] of Object.entries(catalogue)) {
      const texts = typeof entry === 'string' ? [entry] : Object.values(entry ?? {});
      for (const text of texts) {
        if (typeof text !== 'string') continue;
        for (const wrong of WRONG) {
          assert.ok(!text.includes(wrong), `${code}/${key} translates the product’s name: “${wrong}”`);
        }
      }
    }
  }
});
