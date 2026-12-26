// Writing a video (DESIGN.md §4.6): the part of the composer that has no DOM
// in it — finding a muxer's fragment boundaries, grouping a recorder's chunks
// into segments, and building the manifest and the post body out of them.
//
// What makes this worth testing in Node rather than in a browser is the other
// side of §4.5. A reader refuses a manifest that contradicts the post naming
// it, and **remembers the refusal for good**: the bytes match a hash the author
// signed, so no peer has a better copy and nothing retries. A composer that
// miscounts by one byte therefore does not publish a slow video, it publishes
// one nobody can ever play. So what this file checks is not that the builder
// agrees with a copy of the rules — it is that `parseManifest` and
// `isValidBody`, the real ones, accept what the real builder wrote.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIMITS } from '../src/core/feed.js';
import { isValidBody } from '../src/core/feed.js';
import { SEGMENT_BYTES, parseManifest, videoProgress } from '../src/core/videos.js';
import { hashB64url } from '../src/core/crypto.js';
import { boxes, join, segment } from '../src/ui/lib/mp4.js';
import { VIDEO_RULES, VideoError, concat, fitVideoSize, groupChunks, planVideo, sourceProblem, spreadDurations } from '../src/ui/lib/video-sizes.js';
import { buildManifest, videoBody } from '../src/ui/lib/videos.js';
import { codecsOf } from '../src/ui/lib/video-record.js';

// ------------------------------------------------------------- fragments

/** One ISO box: size (u32 BE) | type | payload. */
function box(type, payload) {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(payload, 8);
  return out;
}

const filled = (n, fill) => new Uint8Array(n).map((_, i) => (i * 31 + fill) & 0xff);

/** A fragmented MP4 as mediabunny writes one: ftyp moov, then moof mdat pairs. */
const fragmented = (sizes) =>
  concat([
    box('ftyp', filled(16, 1)),
    box('moov', filled(200, 2)),
    ...sizes.flatMap((size, i) => [box('moof', filled(40, i + 3)), box('mdat', filled(size, i + 10))]),
  ]);

test('a fragmented file is cut at its moof boxes, and joining it back gives the same bytes', () => {
  const file = fragmented([1000, 1200, 800]);
  const { init, segments, layout } = segment(file);

  assert.equal(layout, 'ftyp moov moof mdat moof mdat moof mdat');
  assert.equal(segments.length, 3);
  // The init segment is everything a decoder needs first and no media at all.
  assert.equal(init.length, 8 + 16 + 8 + 200);
  assert.deepEqual(join(init, segments), file, 'the player concatenates; nothing may be lost in the cut');
});

test('a file that is not fragmented is refused, with its box layout in the message', () => {
  const progressive = concat([box('ftyp', filled(16, 1)), box('mdat', filled(500, 2)), box('moov', filled(200, 3))]);
  assert.throws(() => segment(progressive), (err) => /not fragmented/.test(err.message) && /ftyp mdat moov/.test(err.message));
});

test('a malformed box is refused rather than read past', () => {
  const bad = new Uint8Array(12);
  new DataView(bad.buffer).setUint32(0, 9999); // claims far more than is there
  bad.set([...'moof'].map((c) => c.charCodeAt(0)), 4);
  assert.throws(() => boxes(bad), /claims 9999 bytes/);
});

// ----------------------------------------------------------- the grouping

test('chunks are grouped to the fragment duration, and closed early on bytes', () => {
  const chunks = Array.from({ length: 9 }, () => ({ bytes: filled(1000, 1), ms: VIDEO_RULES.chunkMs }));
  const groups = groupChunks(chunks);

  // chunkMs 500, fragmentMs 2000: four chunks a segment, the last one short.
  assert.deepEqual(
    groups.map((g) => g.ms),
    [2000, 2000, 500],
  );
  assert.equal(
    groups.reduce((n, g) => n + g.bytes.length, 0),
    9000,
    'grouping moves no bytes',
  );

  // A byte ceiling closes a group before its time is up.
  const fat = Array.from({ length: 4 }, () => ({ bytes: filled(600, 2), ms: 100 }));
  assert.deepEqual(
    groupChunks(fat, { maxBytes: 1000, targetMs: 10_000 }).map((g) => g.bytes.length),
    [600, 600, 600, 600],
  );
  assert.deepEqual(
    groupChunks(fat, { maxBytes: 1300, targetMs: 10_000 }).map((g) => g.bytes.length),
    [1200, 1200],
  );
});

test('durations spread over the segments add up to exactly the signed length', () => {
  for (const [count, ms] of [
    [7, 60_000],
    [1, 1_000],
    [31, 59_999],
    [2, 3],
  ]) {
    const spread = spreadDurations(count, ms);
    assert.equal(spread.length, count);
    assert.equal(
      spread.reduce((a, b) => a + b, 0),
      ms,
      `${count} segments over ${ms} ms`,
    );
    assert.ok(
      spread.every((d) => Number.isInteger(d) && d >= 1),
      'every segment lasts at least a millisecond',
    );
  }
});

// -------------------------------------------------------------- the rules

test('a rendition is scaled down to the long side, never up, and always even', () => {
  assert.deepEqual(fitVideoSize(1920, 1080), { width: 1280, height: 720 });
  assert.deepEqual(fitVideoSize(1080, 1920), { width: 720, height: 1280 }, 'portrait is the phone case');
  assert.deepEqual(fitVideoSize(640, 480), { width: 640, height: 480 }, 'a small source is left alone');
  const odd = fitVideoSize(1111, 999);
  assert.ok(odd.width % 2 === 0 && odd.height % 2 === 0, 'encoders refuse odd dimensions');
});

test('a source is refused for its size, its emptiness or its brevity — never its length', () => {
  const fine = { size: 1000, ms: 5000, width: 1920, height: 1080 };
  assert.equal(sourceProblem(fine), null);
  assert.equal(sourceProblem({ ...fine, size: VIDEO_RULES.maxFileBytes + 1 })?.code, 'video.tooManyBytes');
  assert.equal(sourceProblem({ ...fine, width: 0 })?.code, 'video.noVideoTrack');
  assert.equal(sourceProblem({ ...fine, ms: 10 })?.code, 'video.tooShort');

  // Over the length limit is planVideo's business, and the answer is a trim:
  // refusing the clip somebody just shot spends their time for nothing.
  assert.equal(sourceProblem({ ...fine, ms: LIMITS.videoMs * 10 }), null);
  const plan = planVideo({ ms: LIMITS.videoMs * 10, width: 1920, height: 1080 });
  assert.deepEqual(plan, { width: 1280, height: 720, ms: LIMITS.videoMs, trimmed: true });
  assert.equal(planVideo({ ms: 4000, width: 640, height: 480 }).trimmed, false);
});

test('a codecs string is read out of a MIME type in the form a manifest may carry', () => {
  assert.equal(codecsOf('video/webm;codecs=vp9,opus'), 'vp9,opus');
  assert.equal(codecsOf('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'), 'avc1.42E01E,mp4a.40.2');
  assert.equal(codecsOf('video/webm'), null, 'no parameter, nothing to claim');
  assert.equal(codecsOf('video/mp4; codecs="../../etc"'), null, 'an author writes this and it becomes a MIME type');
});

// ------------------------------------------------------- what gets written

const produced = (pieces, extra = {}) => ({
  mime: 'video/mp4',
  codecs: 'avc1.42E01E,mp4a.40.2',
  width: 1280,
  height: 720,
  ms: 6000,
  pieces,
  ...extra,
});

const pieces = (sizes, ms = 2000) => sizes.map((size, i) => ({ bytes: filled(size, i + 1), ms: i === 0 ? 0 : ms }));

/** A poster as prepareImage would hand one over: a display variant's bytes. */
async function poster(size = 40_000) {
  const bytes = filled(size, 77);
  return { hash: await hashB64url(bytes), type: 'image/webp', width: 1280, height: 720, bytes };
}

test('what the composer builds is what a reader accepts', async () => {
  const clip = produced(pieces([400, 300_000, 290_000, 150_000]));
  const built = await buildManifest(clip);
  const body = videoBody({
    built,
    mime: clip.mime,
    width: clip.width,
    height: clip.height,
    ms: clip.ms,
    poster: await poster(),
    thumb: 'A'.repeat(40),
  });

  // The two checks this whole file exists for.
  assert.ok(isValidBody('post', { text: 'A clip', video: body }), 'the post body is one release 1 accepts');
  const read = parseManifest(built.bytes, body);
  assert.ok(read, 'the manifest agrees with the post that names it');

  // And the agreement is exact, field by field: a card reserved a box and said
  // a length from the signed numbers before any of this arrived.
  assert.equal(read.mime, body.type);
  assert.equal(read.width, body.width);
  assert.equal(read.height, body.height);
  assert.equal(read.ms, body.ms);
  assert.equal(body.total, 400 + 300_000 + 290_000 + 150_000, 'the init segment is in the total');
  assert.equal(built.total, body.total);
  assert.equal(read.seg.length, 3);
  assert.equal(read.init.b, 400);

  // The manifest blob is first in the list: nothing else about a video can be
  // found without it.
  assert.equal(built.blobs[0].hash, built.hash);
  assert.equal(built.blobs.length, 5, 'the manifest, the init segment and three media segments');
  assert.deepEqual(built.blobs.map((b) => b.hash).slice(1), [read.init.h, ...read.seg.map((s) => s.h)]);
});

test('a video entirely held reads as entirely held', async () => {
  // The reason spreadDurations sums exactly: videoProgress adds up the segment
  // durations of what is here and shows it against the signed length (§7.4). A
  // clip whose segments fell a few milliseconds short would sit at "0:05 of
  // 0:06 ready" for good, with nothing left to fetch.
  const durations = spreadDurations(3, 6000);
  const clip = produced(pieces([400, 1000, 1000, 1000]).map((piece, i) => (i === 0 ? piece : { ...piece, ms: durations[i - 1] })));
  const built = await buildManifest(clip);
  const progress = videoProgress(built.manifest, () => true);
  assert.deepEqual(progress, { ms: 6000, complete: true, missing: 0 });
});

test('two segments of identical bytes are one blob and two entries', async () => {
  const same = filled(5000, 3);
  const clip = produced([
    { bytes: filled(400, 1), ms: 0 },
    { bytes: same, ms: 2000 },
    { bytes: same, ms: 2000 },
    { bytes: filled(6000, 4), ms: 2000 },
  ]);
  const built = await buildManifest(clip);

  assert.equal(built.manifest.seg.length, 3, 'three segments');
  assert.equal(built.manifest.seg[0].h, built.manifest.seg[1].h, 'the same bytes are the same blob');
  assert.equal(built.blobs.length, 4, 'the manifest, the init segment and two distinct segments');
  // Counted once per entry, which is what parseManifest bounds `total` by:
  // fetching one blob twice is a saving, not a budget.
  assert.equal(built.total, 400 + 5000 + 5000 + 6000);
  const body = videoBody({ built, mime: clip.mime, width: 1280, height: 720, ms: clip.ms, poster: await poster(), thumb: 'A'.repeat(40) });
  assert.ok(parseManifest(built.bytes, body));
});

test('what a reader would refuse is refused here, before it is published', async () => {
  const code = async (clip) => {
    try {
      await buildManifest(clip);
      return null;
    } catch (err) {
      assert.ok(err instanceof VideoError, 'refusals say which reason, so the interface can translate them');
      return err.code;
    }
  };

  // An init segment and nothing else: parseManifest requires a media segment.
  assert.equal(await code(produced(pieces([400]))), 'video.tooShort');
  // A segment over the blob ceiling can be neither stored nor transferred.
  assert.equal(await code(produced(pieces([400, SEGMENT_BYTES + 1]))), 'video.segmentTooLarge');
  assert.equal(await code(produced(pieces([400, SEGMENT_BYTES]))), null, 'exactly the ceiling is fine');
  // Over the signed ceiling, which is the figure a reader sees before spending.
  const fat = Array.from({ length: 30 }, () => SEGMENT_BYTES);
  assert.equal(await code(produced(pieces([400, ...fat]))), 'video.tooLarge');
  // Longer than a post may carry.
  assert.equal(await code(produced(pieces([400, 1000]), { ms: LIMITS.videoMs + 1 })), 'video.tooLong');
});

test('a segment may not claim to last longer than the whole clip', async () => {
  // parseManifest bounds each entry by the signed duration and does not sum
  // them, so this is the one per-segment reading that can refuse a video.
  const clip = produced([
    { bytes: filled(400, 1), ms: 0 },
    { bytes: filled(1000, 2), ms: 999_999 },
  ]);
  const built = await buildManifest(clip);
  assert.equal(built.manifest.seg[0].ms, clip.ms, 'clamped to the length the post signs');
  const body = videoBody({ built, mime: clip.mime, width: 1280, height: 720, ms: clip.ms, poster: await poster(), thumb: 'A'.repeat(40) });
  assert.ok(parseManifest(built.bytes, body));
});

test('a manifest with too many segments to describe is refused, not truncated', async () => {
  // At roughly 60 bytes an entry a manifest holds thousands of segments inside
  // the 1 MB blob cap (§4.5), so this cannot happen at `videoMs` — but the
  // check is what makes that a fact rather than an estimate.
  const many = Array.from({ length: 20_000 }, (_, i) => ({ bytes: filled(8, i), ms: 1 }));
  await assert.rejects(() => buildManifest(produced([{ bytes: filled(400, 0), ms: 0 }, ...many])), (err) =>
    ['video.manifestTooLarge', 'video.tooLong'].includes(err.code),
  );
});
