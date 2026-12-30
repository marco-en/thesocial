//! A rendezvous for WebRTC signaling, as a Freenet contract.
//!
//! The Social introduces two browsers to each other by publishing a session
//! description where the other one will look for it. On the open web that place
//! is a WebTorrent tracker — public infrastructure the project does not run,
//! and the one dependency DESIGN.md §1 calls an unavoidable compromise. Inside
//! Freenet's web sandbox a tracker is not merely undesirable but unreachable:
//! the shell refuses every outbound socket except one to the local node
//! (docs/FREENET.md §2). WebRTC itself works there, and so does STUN. Only the
//! introduction is missing, and a contract can be the place peers look.
//!
//! One contract instance is one room. The room id is the contract's parameters,
//! so both peers derive the same contract key from the same topic without
//! having been told it, exactly as they derive the same tracker info-hash now.
//!
//! # The state is a join-semilattice, by construction
//!
//! Freenet requires a merge that is associative, commutative and idempotent,
//! and deprioritises contracts that do not have one. That rules out the obvious
//! design — a growing log of offers, capped at N — because "the newest N of the
//! union" is not a function of the union once anything has been dropped:
//! merging A and B and then C can evict an envelope that merging all three at
//! once would have kept, and the two orders then disagree forever.
//!
//! So the state here is not a log. It is a map from (sender, recipient) to that
//! pair's single latest envelope, and merge is the per-key maximum under a
//! total order. Per-key max of a totally ordered set is a join-semilattice for
//! free: associative, commutative and idempotent whatever order the updates
//! arrive in, and with no eviction rule to get wrong. It is also all a
//! rendezvous needs — nobody wants the offer before last.
//!
//! `fdev verify-merge` runs the network's own verifier over this; see
//! `../README.md` for the invocation and its output.
//!
//! # What the contract does and does not check
//!
//! It checks that every envelope carries an Ed25519 signature by the key that
//! claims to have sent it, over bytes that commit to the room, the recipient
//! and the sequence number. So nobody can forge an offer from somebody else, or
//! replay one into a different room, and the node holding the state cannot
//! alter it undetectably.
//!
//! It does not read the payload. A session description is opaque bytes here,
//! which is the point: the contract is a letterbox, and what the peers put in
//! the envelopes is between them. It does not decide who may enter a room
//! either — a rendezvous is public by nature, as a tracker is.

#![cfg_attr(not(test), no_std)]

extern crate alloc;

use alloc::vec::Vec;
use core::cmp::Ordering;

use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Domain separation: a signature made for this contract can mean nothing else.
const DOMAIN: &[u8] = b"the-social/rendezvous/v1";

/// A session description (or ICE payload) is opaque to the contract, but not
/// unbounded: a peer that may write one arbitrarily large blob into a shared
/// state is a peer that may fill a stranger's disk.
const MAX_PAYLOAD: usize = 16 * 1024;

/// One peer's current message to one other peer (or to the room).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Envelope {
    /// Ed25519 public key of the sender, raw 32 bytes, as WebCrypto exports it.
    pub from: [u8; 32],
    /// Who it is for; `None` is the whole room, which is how an offer is made
    /// before the offerer knows who is listening.
    pub to: Option<[u8; 32]>,
    /// The sender's own counter for this (from, to) pair. Higher wins. It is
    /// ordering, not time: nothing here trusts a clock.
    pub seq: u64,
    /// The session description, opaque.
    pub payload: Vec<u8>,
    /// Ed25519 over `signed_bytes`. A `Vec` rather than `[u8; 64]` only
    /// because serde implements `Deserialize` for byte arrays no longer than
    /// 32; the length is checked on every use.
    pub sig: Vec<u8>,
}

impl Envelope {
    /// The bytes a signature commits to. The room is in here so an envelope
    /// cannot be lifted into another room, and `to` is in here so a directed
    /// answer cannot be re-aimed.
    pub fn signed_bytes(&self, room: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(DOMAIN.len() + room.len() + 32 + 33 + 8 + self.payload.len());
        out.extend_from_slice(DOMAIN);
        out.extend_from_slice(room);
        out.extend_from_slice(&self.from);
        match &self.to {
            // The tag keeps `None` from colliding with a `Some` of zeroes.
            None => out.push(0),
            Some(to) => {
                out.push(1);
                out.extend_from_slice(to);
            }
        }
        out.extend_from_slice(&self.seq.to_be_bytes());
        out.extend_from_slice(&self.payload);
        out
    }

    fn verify(&self, room: &[u8]) -> bool {
        if self.payload.len() > MAX_PAYLOAD {
            return false;
        }
        let Ok(sig_bytes) = <[u8; 64]>::try_from(self.sig.as_slice()) else {
            return false;
        };
        let Ok(key) = VerifyingKey::from_bytes(&self.from) else {
            return false;
        };
        let sig = Signature::from_bytes(&sig_bytes);
        key.verify_strict(&self.signed_bytes(room), &sig).is_ok()
    }

    fn key(&self) -> ([u8; 32], Option<[u8; 32]>) {
        (self.from, self.to)
    }

    /// A content address, used only to break a tie between two envelopes that
    /// share a (from, to, seq). Without it the merge would depend on arrival
    /// order in exactly the case a signer misbehaves, which is the case that
    /// most needs to converge.
    fn id(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(&self.sig);
        h.update(&self.payload);
        h.finalize().into()
    }

    /// The total order the per-key maximum is taken under. Deterministic for
    /// any two distinct envelopes, which is what makes the merge a function of
    /// its inputs rather than of their order.
    fn cmp_order(&self, other: &Self) -> Ordering {
        self.seq.cmp(&other.seq).then_with(|| self.id().cmp(&other.id()))
    }
}

/// The state: one envelope per (sender, recipient).
///
/// Held as a vector sorted by key rather than a map, so that the serialized
/// bytes are canonical — two peers holding the same set must produce the same
/// state, or they will trade deltas forever trying to converge on byte
/// equality they already have semantically.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Rendezvous {
    pub envelopes: Vec<Envelope>,
}

// As with `Summary`: these serve the contract entry points and the tests, and
// neither is compiled when the `contract` feature is off.
#[allow(dead_code)]
impl Rendezvous {
    fn decode(bytes: &[u8]) -> Result<Self, ContractError> {
        if bytes.is_empty() {
            return Ok(Self::default());
        }
        ciborium::from_reader(bytes).map_err(|e| ContractError::Deser(alloc::format!("{e}")))
    }

    fn encode(&self) -> Result<Vec<u8>, ContractError> {
        let mut out = Vec::new();
        ciborium::into_writer(self, &mut out).map_err(|e| ContractError::Other(alloc::format!("{e}")))?;
        Ok(out)
    }

    /// Put the envelopes in the one order this contract considers canonical.
    fn canonicalize(&mut self) {
        self.envelopes.sort_by(|a, b| {
            a.from
                .cmp(&b.from)
                .then_with(|| a.to.cmp(&b.to))
                .then_with(|| a.cmp_order(b))
        });
        self.envelopes.dedup_by(|a, b| a.key() == b.key());
    }

    /// The join. Per-key maximum under `cmp_order`: associative, commutative
    /// and idempotent because it is a maximum, and total because `cmp_order`
    /// is.
    fn merge(&mut self, other: Rendezvous, room: &[u8]) {
        for incoming in other.envelopes {
            if !incoming.verify(room) {
                continue; // an unsigned envelope is not an envelope
            }
            match self.envelopes.iter_mut().find(|held| held.key() == incoming.key()) {
                Some(held) => {
                    if held.cmp_order(&incoming) == Ordering::Less {
                        *held = incoming;
                    }
                }
                None => self.envelopes.push(incoming),
            }
        }
        self.canonicalize();
    }

    /// Build a state the way the contract itself would: join the envelopes
    /// into an empty one. Fixtures and tests use this so they cannot drift
    /// from the merge they are meant to be testing.
    pub fn assembled(envelopes: Vec<Envelope>, room: &[u8]) -> Self {
        let mut state = Self::default();
        state.merge(Rendezvous { envelopes }, room);
        state
    }

    fn valid(&self, room: &[u8]) -> bool {
        // One envelope per key, every one of them signed.
        let mut keys: Vec<_> = self.envelopes.iter().map(|e| e.key()).collect();
        let before = keys.len();
        keys.sort();
        keys.dedup();
        keys.len() == before && self.envelopes.iter().all(|e| e.verify(room))
    }
}

/// The summary a peer sends to say what it already holds: one (key, seq, id)
/// triple per envelope, and never the payloads. A session description is a
/// kilobyte or two and the triple is 73 bytes, so a summary stays far smaller
/// than the state it describes — which the interface requires.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Summary {
    have: Vec<([u8; 32], Option<[u8; 32]>, u64, [u8; 32])>,
}

// Used by the contract entry points and by the tests; without the `contract`
// feature neither is compiled, and the warning is noise rather than a finding.
#[allow(dead_code)]
impl Summary {
    fn of(state: &Rendezvous) -> Self {
        Self {
            have: state
                .envelopes
                .iter()
                .map(|e| (e.from, e.to, e.seq, e.id()))
                .collect(),
        }
    }

    fn holds(&self, e: &Envelope) -> bool {
        let id = e.id();
        self.have
            .iter()
            .any(|(from, to, seq, hid)| *from == e.from && *to == e.to && *seq == e.seq && *hid == id)
    }
}

/// The WASM entry points. Gated on the `contract` feature so that the logic
/// above stays usable on the host — by the fixture generator, and by anything
/// else that wants to merge states without a WASM runtime underneath it.
#[cfg(feature = "contract")]
struct Contract;

#[cfg(feature = "contract")]
#[contract]
impl ContractInterface for Contract {
    fn validate_state(
        parameters: Parameters<'static>,
        state: State<'static>,
        _related: RelatedContracts<'static>,
    ) -> Result<ValidateResult, ContractError> {
        let room = parameters.as_ref();
        let parsed = Rendezvous::decode(state.as_ref())?;
        Ok(if parsed.valid(room) {
            ValidateResult::Valid
        } else {
            ValidateResult::Invalid
        })
    }

    fn update_state(
        parameters: Parameters<'static>,
        state: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> Result<UpdateModification<'static>, ContractError> {
        let room = parameters.as_ref();
        let mut current = Rendezvous::decode(state.as_ref())?;
        // A delta and a full state are the same thing to a semilattice: both
        // are a set of envelopes to join in. That is the whole reason to have
        // one.
        for update in data {
            let bytes = match &update {
                UpdateData::State(s) => s.as_ref(),
                UpdateData::Delta(d) => d.as_ref(),
                UpdateData::StateAndDelta { delta, .. } => delta.as_ref(),
                _ => continue,
            };
            current.merge(Rendezvous::decode(bytes)?, room);
        }
        Ok(UpdateModification::valid(current.encode()?.into()))
    }

    fn summarize_state(
        _parameters: Parameters<'static>,
        state: State<'static>,
    ) -> Result<StateSummary<'static>, ContractError> {
        let parsed = Rendezvous::decode(state.as_ref())?;
        let mut out = Vec::new();
        ciborium::into_writer(&Summary::of(&parsed), &mut out)
            .map_err(|e| ContractError::Other(alloc::format!("{e}")))?;
        Ok(out.into())
    }

    fn get_state_delta(
        _parameters: Parameters<'static>,
        state: State<'static>,
        summary: StateSummary<'static>,
    ) -> Result<StateDelta<'static>, ContractError> {
        let parsed = Rendezvous::decode(state.as_ref())?;
        let theirs: Summary = if summary.as_ref().is_empty() {
            Summary::default()
        } else {
            ciborium::from_reader(summary.as_ref())
                .map_err(|e| ContractError::Deser(alloc::format!("{e}")))?
        };
        let missing: Vec<Envelope> = parsed
            .envelopes
            .into_iter()
            .filter(|e| !theirs.holds(e))
            .collect();
        // Converged: zero bytes, which peers read as "nothing to send" and
        // which the interface asks for by name. Anything else here — even an
        // empty struct's framing — is a broadcast per reconciliation forever.
        if missing.is_empty() {
            return Ok(StateDelta::from(Vec::new()));
        }
        let mut out = Vec::new();
        ciborium::into_writer(&Rendezvous { envelopes: missing }, &mut out)
            .map_err(|e| ContractError::Other(alloc::format!("{e}")))?;
        Ok(out.into())
    }
}

#[cfg(test)]
mod tests {
    //! `fdev verify-merge` proves the laws properly, over hundreds of generated
    //! cases and with the network's own verifier (see `../README.md`). These are
    //! the fast version: they fail in a second rather than a minute, and they
    //! pin the one case that is easy to get wrong by hand — two validly signed
    //! envelopes that claim the same (from, to, seq).

    use super::*;
    use alloc::vec;
    use ed25519_dalek::{Signer, SigningKey};

    const ROOM: [u8; 32] = [7; 32];

    fn envelope(sk: &SigningKey, to: Option<[u8; 32]>, seq: u64, payload: &[u8]) -> Envelope {
        let from = sk.verifying_key().to_bytes();
        let mut e = Envelope { from, to, seq, payload: payload.to_vec(), sig: Vec::new() };
        e.sig = sk.sign(&e.signed_bytes(&ROOM)).to_bytes().to_vec();
        e
    }

    fn state(envelopes: Vec<Envelope>) -> Rendezvous {
        Rendezvous::assembled(envelopes, &ROOM)
    }

    fn merged(a: &Rendezvous, b: &Rendezvous) -> Rendezvous {
        let mut out = a.clone();
        out.merge(b.clone(), &ROOM);
        out
    }

    #[test]
    fn an_unsigned_envelope_is_refused() {
        let alice = SigningKey::from_bytes(&[1; 32]);
        let mut forged = envelope(&alice, None, 1, b"offer");
        forged.payload = b"a different offer".to_vec(); // signature no longer covers this
        assert_eq!(state(vec![forged]).envelopes.len(), 0);
    }

    #[test]
    fn an_envelope_from_another_room_is_refused() {
        let alice = SigningKey::from_bytes(&[1; 32]);
        let e = envelope(&alice, None, 1, b"offer");
        let elsewhere = [9u8; 32];
        assert!(!e.verify(&elsewhere));
        assert!(e.verify(&ROOM));
    }

    #[test]
    fn a_later_seq_replaces_an_earlier_one_for_the_same_pair() {
        let alice = SigningKey::from_bytes(&[1; 32]);
        let first = envelope(&alice, None, 1, b"offer one");
        let second = envelope(&alice, None, 2, b"offer two");
        let s = state(vec![first, second.clone()]);
        assert_eq!(s.envelopes.len(), 1);
        assert_eq!(s.envelopes[0].payload, second.payload);
    }

    #[test]
    fn different_recipients_are_different_slots() {
        let alice = SigningKey::from_bytes(&[1; 32]);
        let bob = SigningKey::from_bytes(&[2; 32]);
        let b = bob.verifying_key().to_bytes();
        let s = state(vec![
            envelope(&alice, None, 1, b"to the room"),
            envelope(&alice, Some(b), 1, b"to bob"),
        ]);
        assert_eq!(s.envelopes.len(), 2);
    }

    /// The case the whole design turns on: a signer publishing two different
    /// payloads at one `seq`. Whichever a peer sees first, both must end up
    /// holding the same one, or they never converge.
    #[test]
    fn a_fork_resolves_the_same_way_in_either_order() {
        let bob = SigningKey::from_bytes(&[2; 32]);
        let x = envelope(&bob, None, 5, b"fork X");
        let y = envelope(&bob, None, 5, b"fork Y");

        let xy = merged(&state(vec![x.clone()]), &state(vec![y.clone()]));
        let yx = merged(&state(vec![y.clone()]), &state(vec![x.clone()]));
        assert_eq!(xy, yx, "a fork resolved differently depending on arrival order");
        assert_eq!(xy.envelopes.len(), 1);
    }

    #[test]
    fn merge_is_commutative_associative_and_idempotent() {
        let alice = SigningKey::from_bytes(&[1; 32]);
        let bob = SigningKey::from_bytes(&[2; 32]);
        let carol = SigningKey::from_bytes(&[3; 32]);
        let a = alice.verifying_key().to_bytes();

        let s1 = state(vec![envelope(&alice, None, 1, b"a1"), envelope(&bob, Some(a), 1, b"b->a")]);
        let s2 = state(vec![envelope(&alice, None, 2, b"a2"), envelope(&carol, Some(a), 1, b"c->a")]);
        let s3 = state(vec![envelope(&bob, None, 5, b"fork X"), envelope(&bob, None, 5, b"fork Y")]);

        assert_eq!(merged(&s1, &s2), merged(&s2, &s1), "not commutative");
        assert_eq!(
            merged(&merged(&s1, &s2), &s3),
            merged(&s1, &merged(&s2, &s3)),
            "not associative"
        );
        let once = merged(&s1, &s2);
        assert_eq!(merged(&once, &s2), once, "not idempotent");
    }

    #[test]
    fn a_converged_peer_is_sent_an_empty_delta() {
        let alice = SigningKey::from_bytes(&[1; 32]);
        let s = state(vec![envelope(&alice, None, 1, b"offer")]);
        let summary = Summary::of(&s);
        let missing: Vec<_> = s.envelopes.iter().filter(|e| !summary.holds(e)).collect();
        assert!(missing.is_empty(), "a peer holding everything was told it was missing something");
    }

    #[test]
    fn a_summary_is_much_smaller_than_its_state() {
        let alice = SigningKey::from_bytes(&[1; 32]);
        // A realistic session description, not a toy payload.
        let sdp = vec![b'x'; 2000];
        let s = state(vec![envelope(&alice, None, 1, &sdp)]);
        let mut state_bytes = Vec::new();
        ciborium::into_writer(&s, &mut state_bytes).unwrap();
        let mut summary_bytes = Vec::new();
        ciborium::into_writer(&Summary::of(&s), &mut summary_bytes).unwrap();
        assert!(
            summary_bytes.len() * 4 < state_bytes.len(),
            "summary {} bytes against state {} bytes",
            summary_bytes.len(),
            state_bytes.len()
        );
    }
}
