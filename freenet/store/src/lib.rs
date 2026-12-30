//! The Social's local store on Freenet.
//!
//! A web app inside Freenet's container has no IndexedDB: the frame is
//! sandboxed without `allow-same-origin`, so its origin is opaque and every
//! storage API refuses it (`docs/FREENET.md` §2). A delegate runs in the node
//! instead of the frame, and its secret store is persistent, survives a node
//! restart, and is reachable from the page. This delegate is that store, with
//! nothing on top: the app sees a flat key-value interface and keeps its own
//! schema, exactly as it does over IndexedDB.
//!
//! # The one thing this delegate exists to do
//!
//! A delegate's key is `blake3(code_hash || parameters)`, and its secrets are
//! scoped to that key — **not** to the app that wrote them. Measured, not
//! assumed: `freenet/kvprobe` published the same page twice under two signing
//! keys, and the second app, registering the same delegate bytes, read the
//! first one's values and listed all of its keys. The wasm ships inside the
//! page, so anybody who can load the app has the bytes.
//!
//! So a delegate holding an identity has to police the caller itself, and that
//! is what `parameters` is for here: it carries the 32-byte instance id of the
//! one web contract allowed to use this store. Every message whose
//! `MessageOrigin` is not that contract is refused. Two consequences, both
//! wanted:
//!
//! * The key becomes app-specific, since the id is hashed into it, so two apps
//!   do not even address the same store.
//! * An attacker who registers these bytes with *our* parameters gets a
//!   delegate that refuses them, because the origin the node attests is their
//!   contract and not ours. The parameters are public; the origin is not
//!   theirs to choose. The same probe checked that too: a plain WebSocket
//!   client with no web contract behind it was refused outright by the node
//!   ("not supported"), so the attested origin is the node's to give.
//!
//! The check is in one place, [`authorised`], and it is the first thing
//! `process` does.
//!
//! # Wire format
//!
//! One request is one `ApplicationMessage` payload:
//!
//! ```text
//! u8       op
//! u32 LE   request id, echoed back
//! u16 LE   key length
//! [u8]     key
//! [u8]     value (the rest; op-specific)
//! ```
//!
//! and one response:
//!
//! ```text
//! u32 LE   request id
//! u8       status: 0 ok, 1 not found, 2 error, 3 forbidden
//! [u8]     body, per op
//! ```
//!
//! The id is inside the payload because the transport has no correlation of its
//! own: `DelegateResponse` names the delegate, not the request, so two requests
//! in flight are otherwise indistinguishable.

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
/// Who is asking, as the node attests it? Body: `u8` kind + 32 id bytes.
pub const OP_WHOAMI: u8 = 6;
/// A value's length, without moving the value. Body: `u32 LE`.
pub const OP_LEN: u8 = 7;
/// Store several values in one call. Request value is a sequence of
/// `u16 LE key length`, key, `u32 LE value length`, value. Body: `u32 LE`
/// written before the first failure.
///
/// This saves round trips, not writes: a round trip costs about 0.3 ms and a
/// `set_secret` about 14 ms, so the cost of a flush is the number of secrets it
/// touches. The batch is here so that one flush is one message, which keeps the
/// client simple, not because it makes the writes cheaper.
pub const OP_SET_MANY: u8 = 8;
/// Delete several keys in one call. Request value is a sequence of
/// `u16 LE key length`, key. Body: `u32 LE` deleted.
pub const OP_DEL_MANY: u8 = 9;

pub const STATUS_OK: u8 = 0;
pub const STATUS_NOT_FOUND: u8 = 1;
pub const STATUS_ERROR: u8 = 2;
/// The caller is not the app this store belongs to.
pub const STATUS_FORBIDDEN: u8 = 3;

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

/// Reads a `u16`-prefixed byte string, returning it and what follows.
fn take_short<'a>(bytes: &'a [u8]) -> Option<(&'a [u8], &'a [u8])> {
    if bytes.len() < 2 {
        return None;
    }
    let n = u16::from_le_bytes([bytes[0], bytes[1]]) as usize;
    let rest = &bytes[2..];
    if rest.len() < n {
        return None;
    }
    Some((&rest[..n], &rest[n..]))
}

/// Reads a `u32`-prefixed byte string, returning it and what follows.
fn take_long<'a>(bytes: &'a [u8]) -> Option<(&'a [u8], &'a [u8])> {
    if bytes.len() < 4 {
        return None;
    }
    let n = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    let rest = &bytes[4..];
    if rest.len() < n {
        return None;
    }
    Some((&rest[..n], &rest[n..]))
}

fn reply(id: u32, status: u8, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(5 + body.len());
    out.extend_from_slice(&id.to_le_bytes());
    out.push(status);
    out.extend_from_slice(body);
    out
}

/// Whether this caller may use the store.
///
/// `parameters` is the 32-byte instance id of the app that owns it. Anything
/// else — another web app, another delegate, or a caller the node did not
/// attest at all — is refused.
///
/// Empty parameters mean "no owner configured", and that is refused rather than
/// waved through: a store with no owner is a store every app on the node
/// shares, which is the failure this delegate exists to prevent. A build
/// mistake should lock the app out of its own data, loudly, rather than open it
/// to everyone, quietly.
pub fn authorised(parameters: &[u8], origin: Option<&MessageOrigin>) -> bool {
    if parameters.len() != 32 {
        return false;
    }
    match origin {
        Some(MessageOrigin::WebApp(id)) => id.as_bytes() == parameters,
        _ => false,
    }
}

/// Answer one request, having already established that the caller may.
///
/// Split from `process` so that the framing and the batch parsing can be unit
/// tested off-wasm, where `DelegateCtx`'s host calls do not exist.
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
                // The size is echoed back because the one thing that makes the
                // node refuse a write is the value being too big, and the
                // client cannot otherwise tell a refusal from a bug.
                reply(req.id, STATUS_ERROR, &(req.value.len() as u64).to_le_bytes())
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
                // `MessageOrigin` is `#[non_exhaustive]`: report an unknown
                // kind rather than fail to build against a later node.
                Some(_) => body.push(3),
            }
            reply(req.id, STATUS_OK, &body)
        }
        OP_LEN => match ctx.get_secret_len(req.key) {
            Some(n) => reply(req.id, STATUS_OK, &(n as u32).to_le_bytes()),
            None => reply(req.id, STATUS_NOT_FOUND, &[]),
        },
        OP_SET_MANY => {
            let mut rest = req.value;
            let mut written: u32 = 0;
            while !rest.is_empty() {
                let Some((key, after_key)) = take_short(rest) else {
                    return reply(req.id, STATUS_ERROR, b"malformed batch");
                };
                let Some((value, after_value)) = take_long(after_key) else {
                    return reply(req.id, STATUS_ERROR, b"malformed batch");
                };
                if !ctx.set_secret(key, value) {
                    // Stop at the first refusal and say how far it got: the
                    // client has to know which writes landed, because the ones
                    // that did are not rolled back.
                    return reply(req.id, STATUS_ERROR, &written.to_le_bytes());
                }
                written += 1;
                rest = after_value;
            }
            reply(req.id, STATUS_OK, &written.to_le_bytes())
        }
        OP_DEL_MANY => {
            let mut rest = req.value;
            let mut deleted: u32 = 0;
            while !rest.is_empty() {
                let Some((key, after_key)) = take_short(rest) else {
                    return reply(req.id, STATUS_ERROR, b"malformed batch");
                };
                if ctx.remove_secret(key) {
                    deleted += 1;
                }
                rest = after_key;
            }
            reply(req.id, STATUS_OK, &deleted.to_le_bytes())
        }
        other => reply(req.id, STATUS_ERROR, &[other]),
    }
}

// Only the wasm build constructs this; off-wasm the `#[delegate]` macro's entry
// points are not emitted, so a host build sees a type nothing names.
#[allow(dead_code)]
struct Store;

#[delegate]
impl DelegateInterface for Store {
    fn process(
        ctx: &mut DelegateCtx,
        parameters: Parameters<'static>,
        origin: Option<MessageOrigin>,
        message: InboundDelegateMsg,
    ) -> Result<Vec<OutboundDelegateMsg>, DelegateError> {
        match message {
            InboundDelegateMsg::ApplicationMessage(app) => {
                let payload = if authorised(parameters.as_ref(), origin.as_ref()) {
                    answer(ctx, origin.as_ref(), &app.payload)
                } else {
                    // Refuse with the caller's own request id, so a legitimate
                    // client that has somehow lost its authorisation gets an
                    // answer it can act on rather than a hang. Nothing about
                    // the store is disclosed.
                    let id = Request::parse(&app.payload).map(|r| r.id).unwrap_or(0);
                    reply(id, STATUS_FORBIDDEN, &[])
                };
                Ok(vec![OutboundDelegateMsg::ApplicationMessage(
                    ApplicationMessage::new(payload).processed(true),
                )])
            }
            _ => Ok(vec![]),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: [u8; 32] = [7u8; 32];

    fn origin_of(id: [u8; 32]) -> MessageOrigin {
        MessageOrigin::WebApp(ContractInstanceId::new(id))
    }

    #[test]
    fn the_owning_app_is_allowed() {
        assert!(authorised(&APP, Some(&origin_of(APP))));
    }

    #[test]
    fn another_app_is_refused() {
        // The case the kvprobe measurement found: a second web contract with
        // the same delegate bytes could otherwise read everything.
        assert!(!authorised(&APP, Some(&origin_of([9u8; 32]))));
    }

    #[test]
    fn a_caller_the_node_did_not_attest_is_refused() {
        assert!(!authorised(&APP, None));
    }

    #[test]
    fn a_store_with_no_owner_configured_refuses_everyone() {
        // Locking the app out of its own data is the safe direction for a build
        // mistake; sharing the data with every app on the node is not.
        assert!(!authorised(&[], Some(&origin_of(APP))));
        assert!(!authorised(&[1, 2, 3], Some(&origin_of([1u8; 32]))));
    }

    #[test]
    fn a_request_round_trips_through_the_framing() {
        let mut payload = vec![OP_SET];
        payload.extend_from_slice(&7u32.to_le_bytes());
        payload.extend_from_slice(&3u16.to_le_bytes());
        payload.extend_from_slice(b"abc");
        payload.extend_from_slice(b"value");

        let req = Request::parse(&payload).expect("parses");
        assert_eq!((req.op, req.id, req.key, req.value), (OP_SET, 7, &b"abc"[..], &b"value"[..]));
    }

    #[test]
    fn a_truncated_request_is_refused_rather_than_panicking() {
        // A key length that runs past the end of the payload is the shape a
        // truncated frame has, and indexing on it would panic the instance.
        let mut payload = vec![OP_GET];
        payload.extend_from_slice(&1u32.to_le_bytes());
        payload.extend_from_slice(&64u16.to_le_bytes());
        payload.extend_from_slice(b"short");
        assert!(Request::parse(&payload).is_none());
        assert!(Request::parse(&[]).is_none());
        assert!(Request::parse(&[OP_GET, 0, 0, 0]).is_none());
    }

    #[test]
    fn a_batch_is_read_pair_by_pair() {
        let mut batch = Vec::new();
        for (k, v) in [(&b"one"[..], &b"1"[..]), (&b"two"[..], &b"22"[..])] {
            batch.extend_from_slice(&(k.len() as u16).to_le_bytes());
            batch.extend_from_slice(k);
            batch.extend_from_slice(&(v.len() as u32).to_le_bytes());
            batch.extend_from_slice(v);
        }

        let mut rest = &batch[..];
        let mut seen = Vec::new();
        while !rest.is_empty() {
            let (key, after_key) = take_short(rest).expect("a key");
            let (value, after_value) = take_long(after_key).expect("a value");
            seen.push((key.to_vec(), value.to_vec()));
            rest = after_value;
        }
        assert_eq!(seen, vec![(b"one".to_vec(), b"1".to_vec()), (b"two".to_vec(), b"22".to_vec())]);
    }

    #[test]
    fn a_batch_cut_short_is_refused_rather_than_panicking() {
        // A length that promises more than the frame holds.
        let mut batch = Vec::new();
        batch.extend_from_slice(&3u16.to_le_bytes());
        batch.extend_from_slice(b"key");
        batch.extend_from_slice(&99u32.to_le_bytes());
        batch.extend_from_slice(b"short");
        let (_key, after_key) = take_short(&batch).expect("a key");
        assert!(take_long(after_key).is_none());
    }
}
