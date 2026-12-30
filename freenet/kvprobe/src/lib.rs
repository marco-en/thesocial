//! A Freenet delegate that exposes its own secret store as a flat key-value
//! store, so that the store's real limits can be *measured* instead of guessed.
//!
//! Why this exists: a web app inside Freenet's container has no IndexedDB and
//! no Web Locks — the frame is sandboxed without `allow-same-origin`, so its
//! origin is opaque (`docs/FREENET.md` §2). A delegate runs outside that frame,
//! in the node, and `DelegateCtx` gives it a persistent store with
//! `get_secret` / `set_secret` / `has_secret` / `remove_secret` /
//! `list_secrets(prefix)`. If that store is large enough and quick enough, The
//! Social can keep its local replica there and nothing has to become permanent
//! to run on Freenet. That is the question `docs/FREENET.md` §6.1 turns on, and
//! nothing in the published documentation answers it: `freenet-stdlib` documents
//! no size ceiling at all, and says only that `list_secrets` is "capped by the
//! host" without saying at what. Hence: ask the node.
//!
//! The delegate is deliberately dumb. It applies no schema, no encryption of
//! its own (the node derives the store's key itself), and no policy beyond
//! reporting who asked. Everything interesting is in what the node does with
//! the calls, which is the thing being measured.
//!
//! Wire format — one request is one `ApplicationMessage` payload:
//!
//! ```text
//! u8       op
//! u32 LE   request id, echoed back
//! u16 LE   key length
//! [u8]     key
//! [u8]     value (the rest of the payload; empty for reads)
//! ```
//!
//! and one response is one `ApplicationMessage` payload:
//!
//! ```text
//! u32 LE   request id
//! u8       status: 0 ok, 1 not found, 2 error
//! [u8]     body, per op
//! ```
//!
//! The request id is carried in the payload because the transport has no
//! correlation of its own: `DelegateResponse` names the delegate, not the
//! request that caused it, so a client with two requests in flight cannot tell
//! the answers apart without putting the id inside. (Raven serialises its reads
//! for the same reason — see `docs/FREENET.md` §8.)

use freenet_stdlib::prelude::*;

/// Fetch a value. Body: the value.
pub const OP_GET: u8 = 1;
/// Store a value. Body: empty.
pub const OP_SET: u8 = 2;
/// Delete a value. Body: empty. Status 1 if it was not there.
pub const OP_DEL: u8 = 3;
/// Does a key exist? Body: one byte, 1 or 0.
pub const OP_HAS: u8 = 4;
/// Keys under a prefix. Body: `u32 LE count`, then `u16 LE len` + key, repeated.
pub const OP_LIST: u8 = 5;
/// Who is asking? Body: `u8` kind (0 none, 1 web app, 2 delegate) + 32 id bytes.
pub const OP_WHOAMI: u8 = 6;
/// A value's length, without moving the value. Body: `u32 LE`.
pub const OP_LEN: u8 = 7;
/// A value's FNV-1a digest, computed in the node. Body: `u64 LE`.
///
/// This is how a large value is checked without being carried back over the
/// socket: it separates "the store kept the bytes" from "the socket can return
/// them", which are two different ceilings and would otherwise be measured as
/// one.
pub const OP_SUM: u8 = 8;
/// Store `n` copies of one value under `<key><index>`, in a single call.
/// Request value is `u32 LE n` followed by the value. Body: `u32 LE` written.
///
/// Also here to separate two ceilings: filling the store from a loop of
/// round trips would measure the round trip, not the store.
pub const OP_FILL: u8 = 9;

pub const STATUS_OK: u8 = 0;
pub const STATUS_NOT_FOUND: u8 = 1;
pub const STATUS_ERROR: u8 = 2;

const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x100_0000_01b3;

/// FNV-1a, 64-bit. Not a cryptographic hash and does not need to be: it is here
/// to notice corruption and truncation, not to resist an adversary.
pub fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h = FNV_OFFSET;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(FNV_PRIME);
    }
    h
}

/// A parsed request.
pub struct Request<'a> {
    pub op: u8,
    pub id: u32,
    pub key: &'a [u8],
    pub value: &'a [u8],
}

impl<'a> Request<'a> {
    pub fn parse(payload: &'a [u8]) -> Option<Self> {
        if payload.len() < 7 {
            return None;
        }
        let op = payload[0];
        let id = u32::from_le_bytes([payload[1], payload[2], payload[3], payload[4]]);
        let key_len = u16::from_le_bytes([payload[5], payload[6]]) as usize;
        let rest = &payload[7..];
        if rest.len() < key_len {
            return None;
        }
        Some(Request {
            op,
            id,
            key: &rest[..key_len],
            value: &rest[key_len..],
        })
    }
}

fn reply(id: u32, status: u8, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(5 + body.len());
    out.extend_from_slice(&id.to_le_bytes());
    out.push(status);
    out.extend_from_slice(body);
    out
}

/// Answer one request. Split out from `process` so the framing can be unit
/// tested off-wasm, where `DelegateCtx`'s host calls are unavailable.
pub fn answer(ctx: &mut DelegateCtx, origin: Option<&MessageOrigin>, payload: &[u8]) -> Vec<u8> {
    let Some(req) = Request::parse(payload) else {
        return reply(0, STATUS_ERROR, b"malformed request");
    };

    match req.op {
        OP_GET => match ctx.get_secret(req.key) {
            Some(v) => reply(req.id, STATUS_OK, &v),
            None => reply(req.id, STATUS_NOT_FOUND, &[]),
        },
        OP_SET => {
            if ctx.set_secret(req.key, req.value) {
                reply(req.id, STATUS_OK, &[])
            } else {
                // The host refused. The whole point of the probe is to find out
                // at what size this starts happening, so the size is echoed
                // back rather than just the failure.
                let mut body = Vec::new();
                body.extend_from_slice(&(req.value.len() as u64).to_le_bytes());
                reply(req.id, STATUS_ERROR, &body)
            }
        }
        OP_DEL => {
            if ctx.remove_secret(req.key) {
                reply(req.id, STATUS_OK, &[])
            } else {
                reply(req.id, STATUS_NOT_FOUND, &[])
            }
        }
        OP_HAS => reply(req.id, STATUS_OK, &[u8::from(ctx.has_secret(req.key))]),
        OP_LIST => {
            let keys = ctx.list_secrets(req.key);
            let mut body = Vec::new();
            body.extend_from_slice(&(keys.len() as u32).to_le_bytes());
            for k in &keys {
                body.extend_from_slice(&(k.len() as u16).to_le_bytes());
                body.extend_from_slice(k);
            }
            reply(req.id, STATUS_OK, &body)
        }
        OP_WHOAMI => {
            let mut body = Vec::new();
            match origin {
                Some(MessageOrigin::WebApp(id)) => {
                    body.push(1);
                    body.extend_from_slice(id.as_bytes());
                }
                Some(MessageOrigin::Delegate(key)) => {
                    body.push(2);
                    body.extend_from_slice(key.bytes());
                }
                None => body.push(0),
                // `MessageOrigin` is `#[non_exhaustive]`: a later node may
                // introduce a kind this build has never heard of, and the probe
                // should report that rather than fail to compile against it.
                Some(_) => body.push(3),
            }
            reply(req.id, STATUS_OK, &body)
        }
        OP_LEN => match ctx.get_secret_len(req.key) {
            Some(n) => reply(req.id, STATUS_OK, &(n as u32).to_le_bytes()),
            None => reply(req.id, STATUS_NOT_FOUND, &[]),
        },
        OP_SUM => match ctx.get_secret(req.key) {
            Some(v) => reply(req.id, STATUS_OK, &fnv1a(&v).to_le_bytes()),
            None => reply(req.id, STATUS_NOT_FOUND, &[]),
        },
        OP_FILL => {
            if req.value.len() < 4 {
                return reply(req.id, STATUS_ERROR, b"fill needs a count");
            }
            let n = u32::from_le_bytes([req.value[0], req.value[1], req.value[2], req.value[3]]);
            let value = &req.value[4..];
            let mut written: u32 = 0;
            for i in 0..n {
                let mut key = req.key.to_vec();
                key.extend_from_slice(&i.to_le_bytes());
                if !ctx.set_secret(&key, value) {
                    break;
                }
                written += 1;
            }
            reply(req.id, STATUS_OK, &written.to_le_bytes())
        }
        other => reply(req.id, STATUS_ERROR, &[other]),
    }
}

// Only the wasm build constructs this: off-wasm the `#[delegate]` macro's entry
// points are not emitted, so a host build sees a type nothing names.
#[allow(dead_code)]
struct KvProbe;

#[delegate]
impl DelegateInterface for KvProbe {
    fn process(
        ctx: &mut DelegateCtx,
        _parameters: Parameters<'static>,
        origin: Option<MessageOrigin>,
        message: InboundDelegateMsg,
    ) -> Result<Vec<OutboundDelegateMsg>, DelegateError> {
        match message {
            InboundDelegateMsg::ApplicationMessage(app) => {
                let payload = answer(ctx, origin.as_ref(), &app.payload);
                Ok(vec![OutboundDelegateMsg::ApplicationMessage(
                    ApplicationMessage::new(payload).processed(true),
                )])
            }
            // Nothing else is asked of this delegate. Returning no messages is
            // the documented way to say "handled, nothing to send".
            _ => Ok(vec![]),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_round_trips_through_the_framing() {
        let mut payload = vec![OP_SET];
        payload.extend_from_slice(&7u32.to_le_bytes());
        payload.extend_from_slice(&3u16.to_le_bytes());
        payload.extend_from_slice(b"abc");
        payload.extend_from_slice(b"value");

        let req = Request::parse(&payload).expect("parses");
        assert_eq!(req.op, OP_SET);
        assert_eq!(req.id, 7);
        assert_eq!(req.key, b"abc");
        assert_eq!(req.value, b"value");
    }

    #[test]
    fn a_truncated_request_is_refused_rather_than_panicking() {
        // A key length that runs past the end of the payload is the shape a
        // buggy client or a truncated frame produces, and indexing on it would
        // panic the delegate instance.
        let mut payload = vec![OP_GET];
        payload.extend_from_slice(&1u32.to_le_bytes());
        payload.extend_from_slice(&64u16.to_le_bytes());
        payload.extend_from_slice(b"short");
        assert!(Request::parse(&payload).is_none());
        assert!(Request::parse(&[]).is_none());
        assert!(Request::parse(&[OP_GET, 0, 0, 0]).is_none());
    }

    #[test]
    fn the_digest_is_the_one_the_client_computes() {
        // Pinned against the JS implementation in web/src/kv.js; if either side
        // drifts, the size ladder would report corruption that is not there.
        assert_eq!(fnv1a(b""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(fnv1a(b"a"), 0xaf63_dc4c_8601_ec8c);
        assert_eq!(fnv1a(b"the social"), 0x5a51_daf1_502d_5b27);
    }
}
