// Walks a fragmented MP4 and reports where its segments are.
//
// This is the part of the spike that answers a question the design asserts:
// §4.6 claims "the fragment boundaries *are* the segment boundaries", which is
// only true if the boundaries can actually be found in the muxer's output.
//
// An ISO base media box is  size (u32 BE) | type (4 chars) | payload, with
// size 1 meaning a 64-bit size follows the type, and size 0 meaning "to the
// end of the file". A fragmented file is:
//
//   ftyp moov            the initialisation segment: what a decoder needs first
//   moof mdat            one fragment
//   moof mdat            another
//   ...
//
// so the init segment is everything before the first `moof`, and a media
// segment is one `moof` and everything after it up to the next `moof`.
//
// If this file survives the spike it belongs in src/ui/lib/ beside the image
// encoder, not here.

/** Every top-level box: { type, start, end, size }. Throws on a malformed one. */
export function boxes(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    let size = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    let header = 8;
    if (size === 1) {
      if (offset + 16 > bytes.length) throw new Error(`truncated 64-bit size at ${offset}`);
      const big = view.getBigUint64(offset + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`box at ${offset} is absurdly large`);
      size = Number(big);
      header = 16;
    } else if (size === 0) {
      size = bytes.length - offset; // runs to the end
    }
    if (size < header || offset + size > bytes.length) {
      throw new Error(`box '${type}' at ${offset} claims ${size} bytes, ${bytes.length - offset} left`);
    }
    out.push({ type, start: offset, end: offset + size, size });
    offset += size;
  }
  if (offset !== bytes.length) throw new Error(`${bytes.length - offset} trailing bytes that are not a box`);
  return out;
}

/**
 * Cut a fragmented MP4 into the pieces §4.5 would store:
 * { init: Uint8Array, segments: Uint8Array[], layout }.
 *
 * `layout` is the box sequence, so a file that is not fragmented the way we
 * asked can be seen rather than guessed at.
 */
export function segment(bytes) {
  const found = boxes(bytes);
  const layout = found.map((box) => box.type).join(' ');
  const first = found.findIndex((box) => box.type === 'moof');
  if (first === -1) {
    throw new Error(`no 'moof' box: this file is not fragmented (boxes: ${layout})`);
  }
  const init = bytes.subarray(0, found[first].start);
  const starts = found.filter((box) => box.type === 'moof').map((box) => box.start);
  const segments = starts.map((start, i) => bytes.subarray(start, starts[i + 1] ?? bytes.length));
  return { init, segments, layout };
}

/** Join an init segment and some media segments back into one playable file. */
export function join(init, segments) {
  const total = init.length + segments.reduce((n, s) => n + s.length, 0);
  const out = new Uint8Array(total);
  out.set(init, 0);
  let offset = init.length;
  for (const segment of segments) {
    out.set(segment, offset);
    offset += segment.length;
  }
  return out;
}
