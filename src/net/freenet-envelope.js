// What a peer puts in a rendezvous room, and how it is signed.
//
// The signed bytes and the CBOR shape here must agree with the contract in
// freenet/rendezvous/src/lib.rs exactly: it verifies these signatures, and an
// envelope whose bytes are assembled differently is simply not signed as far as
// it is concerned. Neither agreement is visible at runtime — a mismatch is a
// signature that does not verify, from inside WASM, with no message.
//
// So this module lives here, in the app, rather than in the proof that first
// needed it, and `freenet/rendezvous/test/wire.test.js` checks it against
// fixtures the Rust side generated. One implementation, tested against the
// contract's own bytes, used by the app and by the proof alike — two copies of
// a wire format that has to match exactly is how a wire format stops matching.

import * as cborg from 'cborg';

const DOMAIN = new TextEncoder().encode('the-social/rendezvous/v1');

/**
 * The largest payload the contract will carry, and so the largest it will
 * accept a signature over. Must equal `MAX_PAYLOAD` in the contract: an
 * envelope over it is refused there silently, which from the sender's side
 * looks like an offer nobody ever answers.
 */
export const MAX_PAYLOAD = 16 * 1024;

const concat = (...parts) => {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const u64be = (n) => {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(n));
  return out;
};

/**
 * The bytes a signature commits to: the domain, the room, the sender, a tagged
 * recipient, the sequence number and the payload. The room is in here so an
 * envelope cannot be lifted into another room, and the tag keeps a missing
 * recipient from colliding with a recipient of 32 zero bytes.
 */
export function signedBytes({ room, from, to, seq, payload }) {
  return concat(
    DOMAIN,
    room,
    from,
    to ? concat(new Uint8Array([1]), to) : new Uint8Array([0]),
    u64be(seq),
    payload,
  );
}

/** Sign one envelope with a WebCrypto Ed25519 private key. */
export async function seal({ room, identity, to, seq, payload }) {
  const body = { from: identity.publicKey, to: to ?? null, seq, payload };
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'Ed25519' }, identity.privateKey, signedBytes({ room, ...body })),
  );
  return { ...body, sig };
}

/**
 * Check an envelope the way the contract does. The contract has already done
 * this — nothing reaches a peer's state unsigned — but a peer that trusts its
 * node to have checked is a peer that trusts its node, and the whole point of
 * signing is not to have to.
 */
export async function opened(room, envelope) {
  if (envelope.payload.length > MAX_PAYLOAD) return false;
  try {
    const key = await crypto.subtle.importKey('raw', envelope.from, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, envelope.sig, signedBytes({ room, ...envelope }));
  } catch {
    return false;
  }
}

// --- the wire -------------------------------------------------------------
//
// serde + ciborium write a struct as a CBOR map with text keys, and `[u8; N]`
// and `Vec<u8>` as CBOR arrays of integers rather than byte strings — that is
// serde's default for a sequence of bytes, not a choice made here. These two
// functions exist to keep that detail in one place.

const toBytes = (a) => (a instanceof Uint8Array ? a : Uint8Array.from(a));

export function encodeState(envelopes) {
  return cborg.encode({
    envelopes: envelopes.map((e) => ({
      from: Array.from(e.from),
      to: e.to ? Array.from(e.to) : null,
      seq: e.seq,
      payload: Array.from(e.payload),
      sig: Array.from(e.sig),
    })),
  });
}

export function decodeState(bytes) {
  if (!bytes || bytes.length === 0) return [];
  const parsed = cborg.decode(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
  return (parsed?.envelopes ?? []).map((e) => ({
    from: toBytes(e.from),
    to: e.to ? toBytes(e.to) : null,
    seq: Number(e.seq),
    payload: toBytes(e.payload),
    sig: toBytes(e.sig),
  }));
}
