//! Writes the fixtures `fdev verify-merge` replays: a room's parameters and a
//! set of states a peer could genuinely have held.
//!
//! The interesting cases are the ones where two peers disagree — the same
//! (from, to) pair at different `seq`, and the same (from, to, seq) with two
//! different payloads, which is a signer misbehaving and the case most likely
//! to make a careless merge order-dependent.
//!
//!   cargo run --example gen_states -- <out-dir>

use std::{fs, path::PathBuf};

use ed25519_dalek::{Signer, SigningKey};
use the_social_rendezvous::{Envelope, Rendezvous};

const DOMAIN: &[u8] = b"the-social/rendezvous/v1";

fn signed(room: &[u8], sk: &SigningKey, to: Option<[u8; 32]>, seq: u64, payload: &[u8]) -> Envelope {
    let from = sk.verifying_key().to_bytes();
    let mut e = Envelope { from, to, seq, payload: payload.to_vec(), sig: Vec::new() };
    // Sign exactly the bytes the contract will check.
    let mut msg = Vec::new();
    msg.extend_from_slice(DOMAIN);
    msg.extend_from_slice(room);
    msg.extend_from_slice(&from);
    match &to {
        None => msg.push(0),
        Some(t) => {
            msg.push(1);
            msg.extend_from_slice(t);
        }
    }
    msg.extend_from_slice(&seq.to_be_bytes());
    msg.extend_from_slice(payload);
    assert_eq!(msg, e.signed_bytes(room), "fixture and contract disagree on signed bytes");
    e.sig = sk.sign(&msg).to_bytes().to_vec();
    e
}

fn write(dir: &PathBuf, room: &[u8], name: &str, envelopes: Vec<Envelope>) {
    let state = Rendezvous::assembled(envelopes, room);
    let mut out = Vec::new();
    ciborium::into_writer(&state, &mut out).unwrap();
    fs::write(dir.join(name), &out).unwrap();
    println!("{name}: {} envelopes, {} bytes", state.envelopes.len(), out.len());
}

fn main() {
    let dir = PathBuf::from(std::env::args().nth(1).expect("usage: gen_states <out-dir>"));
    fs::create_dir_all(&dir).unwrap();

    let room = [7u8; 32];
    fs::write(dir.join("params.bin"), room).unwrap();

    let alice = SigningKey::from_bytes(&[1u8; 32]);
    let bob = SigningKey::from_bytes(&[2u8; 32]);
    let carol = SigningKey::from_bytes(&[3u8; 32]);
    let (a, b) = (alice.verifying_key().to_bytes(), bob.verifying_key().to_bytes());

    // Alice's broadcast offer, twice — a renewed offer at a higher seq.
    let a_offer1 = signed(&room, &alice, None, 1, b"v=0 alice offer 1");
    let a_offer1_c = a_offer1.clone();
    let a_offer2 = signed(&room, &alice, None, 2, b"v=0 alice offer 2");
    // Bob's answer to Alice, and Carol's answer to Alice.
    let b_ans = signed(&room, &bob, Some(a), 1, b"v=0 bob answer");
    let c_ans = signed(&room, &carol, Some(a), 1, b"v=0 carol answer");
    // Alice answering Bob — a different key from her broadcast.
    let a_to_b = signed(&room, &alice, Some(b), 1, b"v=0 alice to bob");
    // The nasty one: same (from, to, seq), two payloads. Both are validly
    // signed; a merge has to pick the same one every time regardless of which
    // it saw first.
    let fork_x = signed(&room, &bob, None, 5, b"fork X");
    let fork_y = signed(&room, &bob, None, 5, b"fork Y");

    // Empty: a room nobody has spoken in yet.
    write(&dir, &room, "s0_empty.cbor", vec![]);
    // Three peers' partial views, overlapping but not equal.
    write(&dir, &room, "s1.cbor", vec![a_offer1.clone(), b_ans.clone()]);
    write(&dir, &room, "s2.cbor", vec![a_offer2.clone(), c_ans.clone()]);
    write(&dir, &room, "s3.cbor", vec![a_to_b.clone(), b_ans.clone(), fork_x.clone()]);
    write(&dir, &room, "s4.cbor", vec![a_offer1, fork_y.clone()]);
    // Both sides of the fork at once, and the converged whole.
    write(&dir, &room, "s5_fork.cbor", vec![fork_x.clone(), fork_y.clone()]);
    write(&dir, &room, "s6_all.cbor", vec![a_offer2.clone(), b_ans.clone(), c_ans, a_to_b.clone(), fork_x.clone(), fork_y.clone()]);

    // Transitions: the state a peer HELD and the state it REACHED by merging
    // in what another peer sent. `transition_path_agreement` cannot be checked
    // without these — a pair of loose states says only that both existed,
    // while a transition says the second was reached from the first, which is
    // what makes "merging it back must reproduce it" a law rather than an
    // accusation against every contract that ever dropped anything.
    //
    // ORDER IS LOAD-BEARING: base first, result second. Both are built by the
    // same `assembled` the contract merges with, so the pair is a real step
    // and not an assertion about one.
    let base = vec![a_offer1_c.clone(), b_ans.clone()];
    let mut reached = base.clone();
    reached.extend_from_slice(&[a_offer2.clone(), a_to_b.clone()]);
    write(&dir, &room, "t1_base.cbor", base);
    write(&dir, &room, "t1_result.cbor", reached);

    // A step that resolves the fork: a peer holding one side receives the other.
    write(&dir, &room, "t2_base.cbor", vec![fork_x.clone()]);
    write(&dir, &room, "t2_result.cbor", vec![fork_x.clone(), fork_y.clone()]);

    // --- the caps -------------------------------------------------------
    //
    // Everything above fits in a room several times over, so none of it says
    // anything about what happens when one is full — and a cap is the part of
    // a merge most likely to depend on the order things arrived in. These
    // states overfill the room, in halves that overlap, so the verifier has to
    // agree with itself about which peers are in it.
    let crowd: Vec<SigningKey> = (0..48u8).map(|i| SigningKey::from_bytes(&[i.wrapping_add(17); 32])).collect();
    let hellos: Vec<Envelope> = crowd.iter().map(|sk| signed(&room, sk, None, 1, b"v=0 hello")).collect();
    // Two peers' partial views of one crowded room, overlapping in the middle.
    write(&dir, &room, "s7_crowd_a.cbor", hellos[..30].to_vec());
    write(&dir, &room, "s8_crowd_b.cbor", hellos[20..].to_vec());
    // One sender with more directed messages in flight than it may keep, in a
    // room that is also over its broadcast cap: both caps at once, since they
    // are applied in sequence and that is where a composition goes wrong.
    let mut flood: Vec<Envelope> = crowd
        .iter()
        .take(12)
        .map(|sk| signed(&room, &alice, Some(sk.verifying_key().to_bytes()), 1, b"v=0 alice offer"))
        .collect();
    flood.extend_from_slice(&hellos);
    write(&dir, &room, "s9_crowd_full.cbor", flood.clone());
    // A transition into a full room: a peer holding the first half receives
    // the rest, and some of what it held has to go.
    write(&dir, &room, "t3_base.cbor", hellos[..30].to_vec());
    write(&dir, &room, "t3_result.cbor", flood);
}
