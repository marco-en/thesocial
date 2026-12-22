import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceNameFrom, splitLinks, splitText } from '../src/ui/lib/format.js';

const links = (text) => splitLinks(text).filter((p) => p.href);

// A mention's id, as the post carries it: 43 base64url characters.
const ID = 'A'.repeat(43);
const OTHER = 'B'.repeat(43);
/** What the mention parts of a split say: the text shown and the id behind it. */
const mentions = (text, list) => splitText(text, list).filter((p) => p.mention).map((p) => [p.text, p.mention]);

test('splitLinks: plain text stays one part', () => {
  assert.deepEqual(splitLinks('hello world'), [{ text: 'hello world' }]);
  assert.deepEqual(splitLinks(''), []);
});

test('splitLinks: finds http(s) and www links in text', () => {
  assert.deepEqual(splitLinks('see https://example.com/a?b=1#c now'), [
    { text: 'see ' },
    { text: 'https://example.com/a?b=1#c', href: 'https://example.com/a?b=1#c' },
    { text: ' now' },
  ]);
  assert.deepEqual(links('go to www.example.org'), [{ text: 'www.example.org', href: 'https://www.example.org/' }]);
  assert.equal(links('a http://x.io b https://y.io').length, 2);
});

test('splitLinks: leaves sentence punctuation and unmatched brackets out of the link', () => {
  assert.equal(links('Look: https://example.com.')[0].text, 'https://example.com');
  assert.equal(links('(see https://example.com)')[0].text, 'https://example.com');
  assert.equal(links('https://en.wikipedia.org/wiki/Foo_(bar)')[0].text, 'https://en.wikipedia.org/wiki/Foo_(bar)');
});

test('splitLinks: never links other schemes', () => {
  assert.deepEqual(links('javascript:alert(1) data:text/html,x file:///etc/passwd'), []);
});

test('splitLinks: rejoining the parts gives back the text', () => {
  const text = 'a https://x.io/(y), www.z.com! end';
  assert.equal(splitLinks(text).map((p) => p.text).join(''), text);
});

// --------------------------------------------- mentions (NOTIFICATIONS.md §3.3)

test('splitText: a mention is a part of its own, carrying the id and the author’s text', () => {
  const text = 'morning @Marco Ennilo — the list is in trackers.json';
  assert.deepEqual(splitText(text, [{ at: 8, len: 13, id: ID }]), [
    { text: 'morning ' },
    { text: '@Marco Ennilo', mention: ID },
    { text: ' — the list is in trackers.json' },
  ]);
  // Without mentions it is what it always was.
  assert.deepEqual(splitText(text), [{ text }]);
  assert.deepEqual(splitText(text, []), [{ text }]);
});

test('splitText: spans at either end of the text, and several in a row', () => {
  assert.deepEqual(mentions('@Al', [{ at: 0, len: 3, id: ID }]), [['@Al', ID]]);
  assert.deepEqual(splitText('hi @Al', [{ at: 3, len: 3, id: ID }]), [{ text: 'hi ' }, { text: '@Al', mention: ID }]);
  assert.deepEqual(
    mentions('@Al @Bo', [
      { at: 0, len: 3, id: ID },
      { at: 4, len: 3, id: OTHER },
    ]),
    [
      ['@Al', ID],
      ['@Bo', OTHER],
    ],
  );
});

test('splitText: a span is clamped at the first newline it contains', () => {
  // The validator will not refuse this (a newline is a judgement of taste, and
  // refusing it after release 1 forks logs), so the renderer clamps instead.
  const text = '@Alice\nand the rest of the post';
  assert.deepEqual(splitText(text, [{ at: 0, len: text.length, id: ID }]), [
    { text: '@Alice', mention: ID },
    { text: '\nand the rest of the post' },
  ]);
  // Nothing but an `@` left once it is clamped: plain text.
  assert.deepEqual(mentions('@\nAlice', [{ at: 0, len: 7, id: ID }]), []);
});

test('splitText: a mention cannot hide inside an address or a word', () => {
  for (const text of ['write to ada@Alice', 'r2@Alice', 'example.com.@Alice']) {
    assert.deepEqual(mentions(text, [{ at: text.indexOf('@'), len: 6, id: ID }]), [], text);
  }
  // Whitespace, punctuation and brackets before it are all fine.
  for (const before of [' ', '(', '\n', '—', ',']) {
    const text = `x${before}@Alice`;
    assert.deepEqual(mentions(text, [{ at: text.indexOf('@'), len: 6, id: ID }]), [['@Alice', ID]], text);
  }
});

test('splitText: a URL wins an overlapping span', () => {
  const text = 'see https://example.com/@Alice for the list';
  assert.deepEqual(mentions(text, [{ at: text.indexOf('@'), len: 6, id: ID }]), []);
  assert.equal(links(text).length, 1, 'and the link is still a link');
  // A mention elsewhere in a text that has a URL is unaffected.
  const both = 'hi @Alice — see https://example.com/x';
  assert.deepEqual(splitText(both, [{ at: 3, len: 6, id: ID }]).map((p) => p.text), [
    'hi ',
    '@Alice',
    ' — see ',
    'https://example.com/x',
  ]);
});

test('splitText: offsets are UTF-16 units, the ones slice() counts in', () => {
  const text = '👋 @Alice';
  assert.deepEqual(mentions(text, [{ at: 3, len: 6, id: ID }]), [['@Alice', ID]]);
  // One place off, as a client counting code points would have it: no `@`
  // there, so nothing is shown as a mention.
  assert.deepEqual(mentions(text, [{ at: 2, len: 6, id: ID }]), []);
  // And a name made of surrogate pairs keeps its characters whole.
  const emoji = 'hi @🌍🌊 there';
  assert.deepEqual(mentions(emoji, [{ at: 3, len: 5, id: ID }]), [['@🌍🌊', ID]]);
});

test('splitText: nothing a peer can sign makes it produce text nobody wrote', () => {
  const text = 'hi @Alice there';
  const span = { at: 3, len: 6, id: ID };
  const refused = [
    [{ ...span, at: 4 }], // not starting at an @
    [{ ...span, at: 99 }], // past the end
    [{ ...span, len: 99 }], // reaching past the end
    [{ ...span, at: -1 }],
    [{ ...span, at: 3.5 }],
    [{ ...span, len: 1 }],
    [span, { at: 5, len: 4, id: OTHER }], // overlapping the one before it
    [{ at: 9, len: 6, id: OTHER }, span], // out of order
  ];
  for (const list of refused) {
    const parts = splitText(text, list);
    assert.equal(parts.map((p) => p.text).join(''), text, JSON.stringify(list));
  }
  // Whatever is or is not shown as a mention, the characters are the post's.
  for (const list of [[span], ...refused]) {
    assert.equal(splitText(text, list).map((p) => p.text).join(''), text);
  }
});

test('deviceNameFrom: browser and system from a user agent', () => {
  const ua = {
    'Chrome on Mac': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    'Safari on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    'Firefox on Android': 'Mozilla/5.0 (Android 14; Mobile; rv:130.0) Gecko/130.0 Firefox/130.0',
    'Edge on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
  };
  for (const [name, agent] of Object.entries(ua)) assert.equal(deviceNameFrom(agent), name);
  assert.equal(deviceNameFrom(''), 'New device');
});
