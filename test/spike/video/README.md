# Video spike — Stage 0

Throwaway. It exists to answer the questions [DESIGN.md](../../../docs/DESIGN.md) §4.6 says
to answer **before** anything in §4.5 is built, because the answers can reshape the field set
of a `video` post body — and that field set cannot be revised cheaply once a release accepts
it (§4, the two-release rule).

Nothing here runs under `npm test`: the Node test glob is `test/*.test.js`, and this needs a
real file, a real device and somebody reading numbers.

## Running it

```sh
npm start        # then open http://localhost:8080/test/spike/video/
```

Pick a video — ideally about a minute of 1080p from a phone camera, which is the case the
composer has to survive — and press **Run both spikes**.

It will not work from `dist/`: the built page's CSP (`vite.config.js`) allows scripts only
from its own origin, and this loads mediabunny from a CDN. That is deliberate — a spike must
not add a dependency to `package.json` before §14's decision to adopt one has been taken. If
the CDN is blocked, `npm install --no-save mediabunny` and change `MEDIABUNNY_URL` at the top
of `spike.js` to `/node_modules/mediabunny/dist/modules/index.js`.

## Run it on each of these

The point is the spread, not any single number:

| | Why |
|---|---|
| Desktop Chrome | the baseline; everything should work |
| Desktop Firefox | `VideoEncoder` only since 130 |
| Android Chrome | the realistic phone case for encode time and heat |
| **iPhone, Safari 26+** | full WebCodecs |
| **iPhone, Safari before 26** | the row the whole iOS path rests on |
| Firefox for Android | expected to fail S1 entirely and fall to `MediaRecorder` |

## What each result decides

- **`audioCopy.audioSurvived`** — the one that matters most. Mediabunny copies a track
  through unless something forces a transcode, so giving only `video` options should leave
  the audio alone and need no `AudioEncoder`. If this is false, §4.6's Safari-before-26 path
  does not exist and tier 3 (`MediaRecorder`) has to cover every iPhone below 26.
- **`audioReencode.ok`** — whether there is an `AudioEncoder` here at all. Expected false on
  Safari before 26. If it is false while `audioCopy.audioSurvived` is true, that is exactly
  the result the design predicts.
- **`audioCopy.timesRealtime`** — encode time over source duration. Above about 1× on a
  mid-range phone, importing a file is a minutes-long wait and `MediaRecorder` capture
  (R2.1) should ship well before import (R2.2).
- **`audioCopy.bytes`** — against `LIMITS.videoBytes` (25 MB proposed) and `videoMs`
  (60 000). If a minute at 720p lands far from ~10 MB, those numbers change.
- **`segments.overOneMb`** — must be 0. A segment over `MAX_BLOB_BYTES` cannot be stored or
  transferred, so if the muxer produces any, §4.5 needs a smaller fragment duration or a
  rule for splitting one.
- **`segments.count` and `meanBytes`** — the real shape of a video's blob list, which feeds
  the manifest-size claim in §4.5 and the in-flight limits in §7.4.
- **`playWhole.played`** — whether release 1 can ship with no MSE, as §4.5's "shortcut worth
  taking first" assumes. If false, progressive playback stops being an optimisation and
  becomes a prerequisite.
- **`playWhole.seekedTo`** — fragmented MP4 without an index can refuse to seek. If the seek
  lands nowhere near the target, the player needs the index or the viewer loses scrubbing.
- **`playPartial.played`** — whether a partial hold is watchable, which is what §7.4's
  "a partial holder is still useful" and the *"0:28 of 0:47 ready"* display depend on.
- **`heapGrowthMb`** — Chrome only. A phone killing the tab mid-encode is the failure §4.6
  cares about most; if this is large, the conversion needs streaming output rather than
  `BufferTarget`.

## Writing the results down

Paste each device's JSON report into §4.6, replacing *"Every number below is a proposal, not
a measurement."* Then resolve what the numbers resolve:

- §14, **whether there is video at all** — chiefly the encode time and output size.
- §14, **which codecs** — what the conversion actually chose when `codec` was left unset.
- §4.5's `LIMITS` proposals, and the fragment duration.

If the numbers are bad, amending §4.5 with them and closing §14 the other way is a complete
outcome. That is what a spike is for.
