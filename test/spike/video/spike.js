// Stage 0 of the video plan: the two spikes DESIGN.md §4.6 says to run before
// any of §4.5 is built. Throwaway, and deliberately not wired into any test
// command — it needs a real file, a real device and a human reading numbers.
//
//   S1  can this device re-encode video at all, how long does it take, how big
//       is the result, and does audio survive without an AudioEncoder?
//   S2  does init + fragments, concatenated, play in a <video> with no MSE?
//
// Everything it learns goes into the report at the bottom of the page, which is
// written to be pasted into DESIGN.md §4.6, in place of the support figures its
// opening note says to re-check before building.

// Promoted out of this spike and into the app (DESIGN.md §4.6.1): the box
// walker survived, so the spike uses the one copy rather than keeping its own.
import { segment, join } from '../../../src/ui/lib/mp4.js';

// Pinned, and from a CDN on purpose: a spike must not add a dependency to
// package.json before the decision to adopt one has been taken (§14). Swap this
// for '/node_modules/mediabunny/dist/modules/index.js' after an
// `npm install --no-save mediabunny` if the CDN is unavailable or blocked.
const MEDIABUNNY_URL = 'https://cdn.jsdelivr.net/npm/mediabunny@1.66.4/+esm';

const $ = (id) => document.getElementById(id);
const log = (line = '') => {
  $('log').textContent += `${line}\n`;
  $('log').scrollTop = $('log').scrollHeight;
};
const mb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** Chrome only; elsewhere there is no number to have. */
const heapMb = () => (performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : null);

const results = {
  agent: navigator.userAgent,
  cores: navigator.hardwareConcurrency ?? null,
  memoryGb: navigator.deviceMemory ?? null,
  webCodecs: {
    VideoEncoder: typeof globalThis.VideoEncoder !== 'undefined',
    AudioEncoder: typeof globalThis.AudioEncoder !== 'undefined',
    VideoDecoder: typeof globalThis.VideoDecoder !== 'undefined',
  },
  mediaSource: {
    MediaSource: typeof globalThis.MediaSource !== 'undefined',
    ManagedMediaSource: typeof globalThis.ManagedMediaSource !== 'undefined',
  },
};

let MB_LIB = null;
async function mediabunny() {
  MB_LIB ??= await import(/* @vite-ignore */ MEDIABUNNY_URL);
  return MB_LIB;
}

// --------------------------------------------------------------- S1: encode

/** What the source is, before touching it. */
async function probe(file) {
  const { Input, BlobSource, ALL_FORMATS } = await mediabunny();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  const source = {
    name: file.name,
    bytes: file.size,
    type: file.type,
    seconds: await input.computeDuration(),
    width: video ? await video.getDisplayWidth() : null,
    height: video ? await video.getDisplayHeight() : null,
    rotation: video ? await video.getRotation() : null,
    audio: audio ? { sampleRate: await audio.getSampleRate(), channels: await audio.getNumberOfChannels() } : null,
  };
  return { input, source };
}

/**
 * One conversion. `reencodeAudio` is the whole AudioEncoder question: left
 * false, mediabunny copies the audio track through, which is what §4.6 claims
 * makes Safari before 26 workable.
 */
async function convert(file, { width, bitrate, keyFrameInterval, fragmentSeconds, reencodeAudio }) {
  const { Output, Mp4OutputFormat, BufferTarget, Conversion, Quality } = await mediabunny();
  const { input } = await probe(file);

  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: fragmentSeconds }),
    target: new BufferTarget(),
  });

  const options = {
    input,
    output,
    video: { width, fit: 'contain', quality: new Quality({ bitrate }), keyFrameInterval },
  };
  if (reencodeAudio) options.audio = { quality: new Quality({ bitrate: 128_000 }) };

  const conversion = await Conversion.init(options);
  const discarded = (conversion.discardedTracks ?? []).map((t) => `${t.track?.type ?? '?'}: ${t.reason}`);
  if (!conversion.isValid) {
    return { ok: false, discarded, error: 'conversion.isValid is false' };
  }

  let lastProgress = 0;
  conversion.onProgress = (p) => {
    if (p - lastProgress < 0.05) return;
    lastProgress = p;
    $('progress').textContent = `${Math.round(p * 100)}%`;
  };

  const heapBefore = heapMb();
  const started = performance.now();
  await conversion.execute();
  const elapsed = performance.now() - started;
  $('progress').textContent = '';

  return {
    ok: true,
    discarded,
    elapsed,
    heapGrowthMb: heapBefore === null ? null : Number((heapMb() - heapBefore).toFixed(1)),
    bytes: new Uint8Array(output.target.buffer),
  };
}

// ------------------------------------------------------------- S2: playback

/**
 * Play `bytes` in a <video> through an object URL, then seek to the middle.
 * Resolves to what happened rather than throwing: a refusal is a result.
 */
function playable(bytes, type = 'video/mp4') {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const video = $('player');
    video.src = url;
    const done = (outcome) => {
      clearTimeout(timer);
      resolve(outcome);
    };
    const timer = setTimeout(() => done({ played: false, reason: 'nothing happened within 10 s' }), 10_000);

    video.onerror = () => done({ played: false, reason: video.error ? `${video.error.code}: ${video.error.message}` : 'unknown error' });
    video.onloadedmetadata = async () => {
      const duration = video.duration;
      try {
        await video.play();
      } catch (err) {
        return done({ played: false, duration, reason: `play() refused: ${err.name}` });
      }
      // Seeking is the part a fragmented file without an index can fail at.
      const target = Number.isFinite(duration) ? duration / 2 : 1;
      video.onseeked = () => done({ played: true, duration, seekedTo: Number(video.currentTime.toFixed(2)), seekTarget: Number(target.toFixed(2)) });
      setTimeout(() => {
        video.currentTime = target;
      }, 400);
    };
  });
}

// ------------------------------------------------------------------- the run

async function run(file) {
  $('run').disabled = true;
  $('log').textContent = '';
  const settings = {
    width: Number($('width').value),
    bitrate: Number($('bitrate').value) * 1000,
    keyFrameInterval: Number($('gop').value),
    fragmentSeconds: Number($('gop').value), // one fragment per GOP: the §4.6 claim
  };
  results.settings = settings;

  try {
    log('— source —');
    const { source } = await probe(file);
    results.source = source;
    log(`${source.name}  ${mb(source.bytes)}  ${source.type || 'unknown type'}`);
    log(`${source.width}×${source.height}  ${source.seconds.toFixed(1)} s  rotation ${source.rotation}`);
    log(source.audio ? `audio: ${source.audio.sampleRate} Hz, ${source.audio.channels} ch` : 'audio: none');
    log();

    // ---- S1a: the path we intend to ship — video re-encoded, audio copied.
    log('— S1a: re-encode video, copy audio —');
    const copied = await convert(file, { ...settings, reencodeAudio: false });
    if (!copied.ok) {
      log(`FAILED: ${copied.error}`);
      if (copied.discarded.length) log(`discarded: ${copied.discarded.join(', ')}`);
      results.audioCopy = { ok: false, error: copied.error, discarded: copied.discarded };
    } else {
      const ratio = copied.elapsed / 1000 / source.seconds;
      results.audioCopy = {
        ok: true,
        seconds: Number((copied.elapsed / 1000).toFixed(1)),
        timesRealtime: Number(ratio.toFixed(2)),
        bytes: copied.bytes.length,
        heapGrowthMb: copied.heapGrowthMb,
        discarded: copied.discarded,
        audioSurvived: !copied.discarded.some((d) => d.startsWith('audio')),
      };
      log(`${secs(copied.elapsed)} for ${source.seconds.toFixed(1)} s of video  (${ratio.toFixed(2)}× real time)`);
      log(`output ${mb(copied.bytes.length)}  (source ${mb(source.bytes)})`);
      if (copied.heapGrowthMb !== null) log(`JS heap grew ${copied.heapGrowthMb} MB`);
      if (copied.discarded.length) log(`discarded: ${copied.discarded.join(', ')}`);
      log(results.audioCopy.audioSurvived ? 'audio: SURVIVED without an AudioEncoder' : 'audio: LOST — passthrough did not work here');
      log();

      // ---- The segmentation claim.
      log('— segments —');
      try {
        const { init, segments, layout } = segment(copied.bytes);
        const sizes = segments.map((s) => s.length);
        results.segments = {
          count: segments.length,
          initBytes: init.length,
          minBytes: Math.min(...sizes),
          maxBytes: Math.max(...sizes),
          meanBytes: Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length),
          overOneMb: sizes.filter((n) => n > 1024 * 1024).length,
          layout: layout.slice(0, 200),
        };
        log(`boxes: ${layout.slice(0, 120)}${layout.length > 120 ? ' …' : ''}`);
        log(`init ${mb(init.length)}, ${segments.length} segments`);
        log(`segment size: min ${mb(results.segments.minBytes)}, mean ${mb(results.segments.meanBytes)}, max ${mb(results.segments.maxBytes)}`);
        log(results.segments.overOneMb === 0 ? 'all segments fit MAX_BLOB_BYTES (1 MB)' : `${results.segments.overOneMb} segments OVER 1 MB — §4.5 would have to cut smaller`);
        log();

        // ---- S2: does the whole thing play, rejoined, with no MSE?
        log('— S2: rejoined, played through an object URL —');
        const whole = await playable(join(init, segments));
        results.playWhole = whole;
        log(whole.played ? `plays; duration ${whole.duration?.toFixed?.(1)} s; seek to ${whole.seekTarget} landed at ${whole.seekedTo}` : `DID NOT PLAY: ${whole.reason}`);

        // ---- And the first few segments only: what a partial hold looks like.
        if (segments.length > 2) {
          const part = Math.max(1, Math.ceil(segments.length / 3));
          const partial = await playable(join(init, segments.slice(0, part)));
          results.playPartial = { segments: part, ...partial };
          log(partial.played ? `first ${part} segments alone play (${partial.duration?.toFixed?.(1)} s)` : `first ${part} segments alone: ${partial.reason}`);
        }
        log();
      } catch (err) {
        results.segments = { ok: false, error: String(err.message ?? err) };
        log(`FAILED to segment: ${err.message ?? err}`);
        log();
      }
    }

    // ---- S1b: the same with the audio re-encoded, to see if there is an
    // AudioEncoder at all. Expected to fail on Safari before 26.
    log('— S1b: re-encode audio too (probing AudioEncoder) —');
    try {
      const reencoded = await convert(file, { ...settings, reencodeAudio: true });
      results.audioReencode = reencoded.ok
        ? { ok: true, seconds: Number((reencoded.elapsed / 1000).toFixed(1)), bytes: reencoded.bytes.length, discarded: reencoded.discarded }
        : { ok: false, error: reencoded.error, discarded: reencoded.discarded };
      log(reencoded.ok ? `${secs(reencoded.elapsed)}, output ${mb(reencoded.bytes.length)}` : `FAILED: ${reencoded.error}`);
      if (reencoded.discarded?.length) log(`discarded: ${reencoded.discarded.join(', ')}`);
    } catch (err) {
      results.audioReencode = { ok: false, error: String(err.message ?? err) };
      log(`THREW: ${err.message ?? err}`);
    }
    log();
  } catch (err) {
    results.fatal = String(err.stack ?? err);
    log(`\nFATAL: ${err.message ?? err}`);
    log(String(err.stack ?? '').split('\n').slice(0, 4).join('\n'));
  }

  $('report').value = JSON.stringify(results, null, 2);
  $('run').disabled = false;
  log('— done. Copy the report below. —');
}

$('file').addEventListener('change', () => {
  $('run').disabled = !$('file').files.length;
});
$('run').addEventListener('click', () => run($('file').files[0]));
$('env').textContent = JSON.stringify({ webCodecs: results.webCodecs, mediaSource: results.mediaSource, cores: results.cores, memoryGb: results.memoryGb }, null, 2);
