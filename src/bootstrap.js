// Startup without any UI: checks, storage, identity, networking. Returns the
// services the interface works with, or throws a BootError that the UI shows
// as a full-page message.
//
// Which tab may run this, and when it has to take it all apart again, is
// src/session.js: bootstrap() builds a running app and hands back the two
// functions that end it (`halt` and `shutdown`), but decides nothing about
// whose turn it is.
//
// URL parameters:
//   ?profile=<name>    separate identity and database (e.g. one per tab for testing)
//   ?trackers=<urls>   comma-separated ws(s):// tracker URLs instead of the kept
//                      list (TrackerBook): exactly these, nothing learned or shared

import { isSupported } from './core/crypto.js';
import { storageProblem } from './core/support.js';
import { containerContractId, inFreenetContainer } from './core/freenet-container.js';
import { DEFAULT_NODE_HOST, canReachNode, findNode } from './net/freenet-node.js';
import { IdbBackend } from './core/idb-backend.js';
import { loadOrCreateIdentity } from './core/identity.js';
import { Store } from './core/store.js';
import { Blocks } from './core/blocks.js';
import { SEEN_AT_KEY, SETTINGS_KEY } from './core/notices.js';
import { BlobStore } from './core/blobs.js';
import { Chats } from './core/chats.js';
import { Sessions } from './core/sessions.js';
import { Groups } from './core/groups.js';
import { SeedStore } from './core/seed.js';
import { createBackupService } from './core/backup.js';
import { Swarm } from './net/swarm.js';
import { Network } from './net/network.js';
import { Rooms } from './net/rooms.js';
import { BlobExchange } from './net/blob-exchange.js';
import { Media } from './net/media.js';
import { TrackerBook } from './net/tracker-book.js';
import { turnConfig, NO_TURN } from './net/turn.js';
import { createDeviceService } from './net/pairing.js';
import { PushOutbox } from './core/push-outbox.js';

const NAMESPACE = 'p2p-social/v1';
// imagePrefetch: 'always' | 'unmetered' | 'never' (DESIGN.md §7.2)
// videoPrefetch: 'always' | 'opening' | 'never' (DESIGN.md §7.4) — stricter
//   than the image one by default and on a metered connection, because a clip
//   is ten megabytes a minute
// turn: the person's own relay, off until they set one (DESIGN.md §5)
// blockThreshold: how many of the people you follow must have blocked someone
//   before their posts are collapsed behind a line; 0 is off (DESIGN.md §7.3)
// noticesInApp / noticesEveryone: the badge, the icon count and the toast, and
//   whether a stranger may light them up (docs/NOTIFICATIONS.md §6). The second
//   answers "can anyone with a keypair make my phone buzz" with no.
// noticesSeenAt: when the notifications screen was last opened, on this
//   device's own clock. Not a default: a first launch sets it to now, because
//   everything already in the store would otherwise be new (§4.4).
// pushWake: whether this device may be woken when it is closed, and may wake
//   others (docs/NOTIFICATIONS.md §5). Off, and off is the default that needs
//   no argument: turning it on puts somebody else's push service in the path
//   of your social activity, and hands the people you follow a key that rings
//   your phone. Both are explained at the moment it is offered (§5.9).
// pushDetail: 'who' | 'any' — how much a notification may say on a lock
//   screen. Read by the service worker, on the device that shows it (§5.5).
const DEFAULT_SETTINGS = {
  internet: true,
  local: true,
  rooms: true,
  imagePrefetch: 'unmetered',
  videoPrefetch: 'opening',
  blockThreshold: 2,
  noticesInApp: true,
  noticesEveryone: false,
  pushWake: false,
  pushDetail: 'who',
  turn: NO_TURN,
};
const PROFILE_RE = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * A startup failure the UI shows as a full-page message. It names message keys
 * rather than carrying English, so the page is in the reader's language
 * (src/ui/components/Fatal.jsx); `detail` is for text that comes from the
 * browser and can't be translated.
 */
export class BootError extends Error {
  constructor(titleKey, textKey = null, params = {}, detail = null) {
    super(titleKey);
    this.titleKey = titleKey;
    this.textKey = textKey;
    this.params = params;
    this.detail = detail;
  }
}

/** The ?trackers= override, or null to use the kept list. */
function trackersFrom(param) {
  if (!param) return null;
  const urls = param.split(',').filter((url) => {
    try {
      return ['ws:', 'wss:'].includes(new URL(url).protocol);
    } catch {
      return false;
    }
  });
  return urls.length ? urls : null;
}

/**
 * Where to look for a Freenet node: the `?node=` override, or the default.
 *
 * `?node=off` looks for none, which is what a test suite wants — a probe that
 * finds whatever node the developer happens to be running would make the web
 * build's tests depend on the machine they run on. `?node=host:port` points it
 * somewhere else, which is how the end-to-end suite points it at a node it
 * started itself.
 *
 * Null, whatever the parameter says, on an origin a node would refuse
 * (`canReachNode`).
 */
export function nodeHostFrom(params = new URLSearchParams(location.search), hostname = globalThis.location?.hostname ?? '') {
  const value = params.get('node');
  // A page the node would refuse asks nothing, whatever the parameter says: see
  // `canReachNode`. This is checked before the override rather than after, so
  // that a stray `?node=` in a link cannot make a public page start probing
  // somebody's loopback.
  if (!canReachNode(hostname)) return null;
  if (value === null || value === '') return DEFAULT_NODE_HOST;
  if (value === 'off') return null;
  return /^[A-Za-z0-9.-]+:\d{1,5}$/.test(value) ? value : DEFAULT_NODE_HOST;
}

/**
 * The profile this page is for. Throws a BootError on a name that could not be
 * one, which is worth knowing before anything is opened or taken over.
 */
export function profileFrom(params = new URLSearchParams(location.search)) {
  const name = params.get('profile') ?? 'default';
  if (!PROFILE_RE.test(name)) throw new BootError('boot.invalidProfile', 'boot.invalidProfileText');
  return name;
}

/**
 * What this browser has to be able to do before the app is worth starting.
 * Asked before the profile is taken from another tab, so a browser that cannot
 * run the app never interrupts one that can.
 *
 * Storage is asked about last and by *using* it, not by looking for it. Every
 * browser has an `indexedDB`, including the ones that will not let it be
 * opened, so this is the one capability a feature test cannot answer
 * (core/support.js). Before it was here, a browser that refuses storage got
 * through preflight on the strength of its Web Crypto and then threw from
 * `backend.open()` below — a stack trace where a sentence belongs.
 *
 * Inside a Freenet container the storage question is not asked at all, and the
 * answer there would be "no": the frame is sandboxed without
 * `allow-same-origin`, so IndexedDB refuses by design (docs/FREENET.md §2).
 * That build keeps its data in the node instead (core/freenet-backend.js), so
 * refusing to start would be wrong — and still telling an ordinary browser the
 * truth is why the check is skipped by *where the page is served from* rather
 * than by whether the store happened to work.
 */
export function preflight() {
  // Asked once per page: no answer can change while it is open, and taking the
  // profile back from another tab must not re-run key generation.
  return (preflight.done ??= (async () => {
    if (!window.isSecureContext) throw new BootError('boot.insecure', 'boot.insecureText');
    if (!(await isSupported())) throw new BootError('boot.unsupported', 'boot.unsupportedText');
    if (inFreenetContainer()) return;
    const problem = await storageProblem();
    // The browser's own reason goes in `detail`: it is untranslated, because
    // the browser wrote it, and it is the only part that says which refusal
    // this is.
    if (problem) throw new BootError(problem.titleKey, problem.textKey, {}, problem.detail);
  })());
}

/**
 * Open the store this build keeps its data in.
 *
 * One branch, in one place, which is the whole reason the backend is a seam:
 * served from a Freenet node, the data lives in a delegate inside that node;
 * anywhere else, in IndexedDB. Everything above this line is identical either
 * way — `Store` and the services take a backend and do not ask which.
 *
 * The Freenet modules are imported dynamically rather than at the top of this
 * file so that the ordinary build does not carry Freenet's WebSocket SDK, which
 * is larger than it would be worth. `freenet-container.js` is the exception: it
 * is the question, it has no dependencies, and it has to be answered before
 * knowing whether to ask the rest — so it is in the entry chunk, and the note
 * at the top of it says why nothing may be shared with the other two.
 */
async function openBackend(profileName) {
  const appId = containerContractId();
  if (appId) {
    const [{ FreenetKv }, { FreenetBackend }] = await Promise.all([
      import('./core/freenet-kv.js'),
      import('./core/freenet-backend.js'),
    ]);
    // The delegate ships with the app: it is the store, and the node needs its
    // bytes to run it. `./` is relative to the contract, which is the only
    // thing that resolves inside a container (docs/FREENET.md §8).
    const response = await fetch('./store.wasm');
    // A plain Error on purpose: session.js turns anything that is not a
    // BootError into "Something went wrong while starting" with the reason
    // underneath, which is the right shape for a build fault. `boot.noStorage`
    // would be a lie here — it tells people to try an ordinary window.
    if (!response.ok) throw new Error(`the store delegate is missing from this build (${response.status})`);
    const kv = new FreenetKv({ wasm: new Uint8Array(await response.arrayBuffer()), appId });
    // One node serves one copy of the app, so two profiles would otherwise
    // share one identity: the prefix keeps them apart exactly as a separate
    // database does in the browser.
    const backend = new FreenetBackend({ kv, prefix: profileName === 'default' ? '' : `${profileName}/` });
    await backend.open();
    return backend;
  }

  const backend = new IdbBackend(`p2p-social/${profileName}`);
  await backend.open();
  navigator.storage?.persist?.().catch(() => {}); // ask the browser not to evict our data
  return backend;
}

/**
 * The rendezvous contract rooms are addressed by, or null if it is not there.
 *
 * It ships beside the app — in *every* build, not only the container one,
 * because a room's address is derived from the contract's exact bytes: a peer
 * that compiled the contract itself, with a different toolchain, derives a
 * different room and meets nobody (src/net/freenet-room.js). Two builds of this
 * app serving two different rendezvous.wasm would be two networks again, by the
 * same arithmetic, which is why `public/rendezvous.wasm` is a committed,
 * pinned release artifact rather than something each build compiles
 * (scripts/build-contracts.sh).
 */
async function rendezvousContract() {
  try {
    const response = await fetch('./rendezvous.wasm');
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    // Discovery through contracts is then simply not on offer. Unlike the
    // store, this is not fatal: an app that cannot find peers still works on
    // what it holds, and says so where it says the rest (Phase 3).
    return null;
  }
}

/**
 * True on a connection the browser reports as metered (Save-Data, or mobile
 * data). Only Chromium browsers report it; elsewhere this is always false and
 * the "Images" setting is the way to save data.
 */
function isMetered() {
  const connection = navigator.connection;
  return Boolean(connection && (connection.saveData || connection.type === 'cellular'));
}

/**
 * @returns {Promise<{ store, blobs, blocks, seeds, chats, sessions, groups, push, swarm, network, rooms, media, backups, devices, identity, settings, saveSettings, profileName }>}
 */
export async function bootstrap(params = new URLSearchParams(location.search)) {
  const profileName = profileFrom(params);
  await preflight();

  if (profileName !== 'default') document.title = `${profileName} · The Social`;

  const backend = await openBackend(profileName);

  const identity = await loadOrCreateIdentity(backend);
  const store = new Store(backend);
  await store.open();

  // Blocking and muting (DESIGN.md §7.3), opened before anything can connect:
  // what this device refuses to carry has to be settled before the first
  // message arrives, or a blocked log would be stored and then purged again.
  const blocks = await new Blocks({ backend, store, identity }).open();

  const saved = (await backend.getMeta(SETTINGS_KEY)) ?? {};
  // `turn` is merged a level deeper, so a settings object saved before it
  // existed (or by an older version) gains the missing fields, and so that
  // every boot gets its own object for the interface to edit.
  const settings = { ...DEFAULT_SETTINGS, ...saved, turn: { ...NO_TURN, ...(saved.turn ?? {}) } };
  const saveSettings = (value) => backend.setMeta(SETTINGS_KEY, { ...value });
  // The first launch that finds no seen mark sets it to now (NOTIFICATIONS.md
  // §4.4). Without this, a browser that restored or replicated a backlog
  // before this build arrived would open on hundreds of unseen notices — all
  // of them about things their owner already knows. A restore sets it the same
  // way, as its last step (core/backup.js).
  if (typeof settings[SEEN_AT_KEY] !== 'number') {
    settings[SEEN_AT_KEY] = Date.now();
    await saveSettings(settings);
  }

  const blobs = await new BlobStore(backend).open();
  // Messages that arrived in a link rather than from a peer (DESIGN.md §4.4).
  // Deliberately in memory and nowhere near `store`: a seeded message is
  // outside its log, so it must not reach the clock, a peer, or IndexedDB.
  const seeds = new SeedStore();
  // Stage B (docs/MESSAGING.md §18, release 2): this device's messaging keys,
  // the prekey bundle it publishes in its own log, and the ratchet state of
  // every session it holds. Opened before the backup service, which carries
  // conversation history now that a message key is spent on first use (§9).
  const sessions = await new Sessions({ backend, store, identity }).open();
  // Stage C (docs/MESSAGING.md §4.5): group membership and the sender chains
  // of every epoch. Opened after the sessions, because an epoch's keys travel
  // over them and a group without them is a group nothing can be said in.
  const groups = await new Groups({ backend, store, identity, sessions }).open();
  const backups = await createBackupService({ backend, store, blobs, identity });
  const fixedTrackers = trackersFrom(params.get('trackers'));
  const trackerBook = fixedTrackers ? null : await new TrackerBook({ backend }).load();
  const swarm = new Swarm(store, identity, {
    blobs: true,
    helloExtras: () => (trackerBook ? { trackers: trackerBook.shareable() } : {}),
  });
  const exchange = new BlobExchange({ swarm, blobs }).start();
  const media = new Media({
    store,
    blobs,
    exchange,
    me: identity.id,
    prefetch: settings.imagePrefetch,
    videoPrefetch: settings.videoPrefetch,
    isMetered,
  }).start();
  navigator.connection?.addEventListener?.('change', () => media.refresh());

  // Inside a container the node is what served the page, so the contract is
  // loaded now and the trackers are left out — there a socket to one is refused
  // by the shell, not merely unwanted. On the open web it is the other way
  // round: the trackers are certain, the node is a maybe, and finding out is
  // left to the `findNode` call below so that it cannot delay the first paint.
  const container = inFreenetContainer();
  const nodeHost = container ? location.host : nodeHostFrom(params);
  const network = new Network({
    swarm,
    namespace: NAMESPACE,
    trackers: fixedTrackers ?? trackerBook.active(),
    rendezvousWasm: container ? await rendezvousContract() : null,
    freenetHost: nodeHost ?? DEFAULT_NODE_HOST,
    useTrackers: !container,
    ...turnConfig(settings.turn),
  });
  if (trackerBook) {
    network.on('tracker-health', (url, ok) => trackerBook.record(url, ok));
    swarm.on('hello', (remote, frame) => trackerBook.learn(remote, frame.trackers));
    trackerBook.on('change', () => network.setTrackers(trackerBook.active()));
    trackerBook.start();
  }
  const rooms = new Rooms({
    network,
    swarm,
    store,
    me: identity.id,
    enabled: settings.rooms,
    isBlocked: (person) => blocks.isBlocked(person),
  }).start();
  // A block takes a room away and an unblock asks for the log again, so the
  // room set is recomputed as soon as either happens (here or on another device).
  blocks.on('change', () => rooms.update());
  // Removing a device rolls every group epoch and drops the sessions with it
  // (docs/MESSAGING.md §12), so the device service is given the messaging
  // state that removal has to touch.
  const devices = createDeviceService({ backend, store, identity, network, sessions, groups });
  // Conversations (docs/MESSAGING.md): opening the DMs already here, then
  // following the store. The people we talk to are asked for from every peer
  // but get no room of their own, so the trackers learn nothing from it.
  const chats = await new Chats({ backend, store, blobs, identity, sessions, groups }).open();
  // Waking a phone whose app is closed (docs/NOTIFICATIONS.md §5): the wake
  // keys other people have handed this device, and the small queue of pushes
  // it owes. Opened whatever the setting says — it has to be here to *receive*
  // a key, and `enabled` is what decides whether it ever sends one, read live
  // so that flipping the switch needs no restart.
  const push = await new PushOutbox({
    backend,
    store,
    identity,
    enabled: () => settings.pushWake === true,
  }).open();
  // A wake key is a payload in a conversation (§5.3), so it arrives where
  // every other payload does and is handed straight on: `Chats` reports one
  // and keeps none, and this is the only thing that holds them.
  chats.on('wake-key', (person, payload) => {
    push.keyFrom(person, payload).catch(() => {});
  });
  // Blocking somebody is not a state in which to be holding a key that rings
  // their phone (§7, and the same line the rooms are rebuilt on).
  blocks.on('change', () => {
    for (const person of push.people()) if (blocks.isBlocked(person)) push.forget(person);
  });

  backups.setChats(chats); // a backup carries conversations from stage B on (§9)
  media.addSource((hash) => chats.blobRef(hash));
  const followConversations = () => rooms.converse(chats.partners());
  chats.on('change', followConversations);
  followConversations();
  // One question — find peers over the network, or don't. How many mechanisms
  // answer it is network.js's business, and it uses every one it can reach
  // (docs/FREENET.md §5, §12).
  if (settings.internet) await network.enableInternet();
  if (settings.local) network.enableLocal();

  // Where a node could be reached, keep asking whether one has appeared on this
  // machine, and start using it when one has. A reader with a node is a bridge
  // between the people the trackers introduce and the people contracts
  // introduce; without such a bridge those are two networks (docs/FREENET.md
  // §12).
  //
  // `nodeHostFrom` is null in two cases, and neither asks: inside a container,
  // where the node is already in hand, and on a page served from anywhere but
  // this machine, which a node refuses outright (§12.5) and which has no
  // business opening sockets to a reader's loopback.
  const stopLookingForNode =
    container || !nodeHost
      ? null
      : findNode({
          host: nodeHost,
          onFound: async () => {
            const wasm = await rendezvousContract();
            // No contract to address rooms with — an old deploy, or a build
            // that did not ship it. The trackers carry on; nothing is worse
            // than before.
            if (!wasm) return;
            await network.useRendezvous(wasm, { enable: settings.internet !== false });
          },
        });

  // ---------------------------------------------------------- taking it apart
  //
  // Two halves, because what ends the app differs in how much time it has.
  //
  // halt() is the synchronous one, and the one that matters: after it nothing
  // in this tab writes. No timer is pending, no connection is open, no scan is
  // scheduled. It is what the page being closed can still manage, and what
  // another tab needs done before it may take the profile over — a single
  // forgotten timer waking up in a tab that thinks it is asleep would append
  // to a log the other tab is also appending to, and fork it.
  //
  // shutdown() adds the half that needs to wait: the writes already under way
  // finish, and only then is the database let go. A page on its way out never
  // gets this far, which costs nothing — every write was durable in itself.

  // `write: false` starts no write at all, not even a parting one. A page
  // about to be frozen halts that way: a transaction opened on the way down is
  // never committed, and an uncommitted transaction holds its object store
  // against every connection — including the tab taking the profile over,
  // which would sit at "Starting…" until this one woke up again.
  let halted = false;
  const halt = ({ write = true } = {}) => {
    if (halted) return;
    halted = true;
    // Discovery and connections first: no new frame can arrive after this, so
    // nothing feeds the scans being stopped below. Peers also see us go at
    // once — left to the browser, our connections would linger at their end
    // until WebRTC gives up on them (~15 s).
    stopLookingForNode?.();
    network.stop();
    swarm.close();
    trackerBook?.stop({ save: write }); // saves what it learned
    rooms.stop();
    media.stop();
    exchange.stop();
    blocks.stop();
    chats.stop();
    push.stop();
    sessions.stop();
    blobs.close();
  };

  let ending = null;
  const shutdown = () =>
    (ending ??= (async () => {
      halt();
      // The conversation scan writes as it runs (messaging keys, group epochs):
      // let the pass that is in flight finish before the door is shut on it.
      await chats.idle().catch(() => {});
      backend.close();
    })());

  return {
    store,
    blobs,
    blocks,
    seeds,
    chats,
    sessions,
    groups,
    push,
    swarm,
    network,
    rooms,
    media,
    backups,
    devices,
    identity,
    settings,
    saveSettings,
    profileName,
    halt,
    shutdown,
  };
}
