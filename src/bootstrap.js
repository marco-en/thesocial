// Startup without any UI: checks, profile lock, storage, identity, networking.
// Returns the services the interface works with, or throws a BootError that
// the UI shows as a full-page message.
//
// URL parameters:
//   ?profile=<name>    separate identity and database (e.g. one per tab for testing)
//   ?trackers=<urls>   comma-separated ws(s):// tracker URLs instead of the kept
//                      list (TrackerBook): exactly these, nothing learned or shared

import { isSupported } from './core/crypto.js';
import { IdbBackend } from './core/idb-backend.js';
import { loadOrCreateIdentity } from './core/identity.js';
import { Store } from './core/store.js';
import { Blocks } from './core/blocks.js';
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

const NAMESPACE = 'p2p-social/v1';
// imagePrefetch: 'always' | 'unmetered' | 'never' (DESIGN.md §7.2)
// turn: the person's own relay, off until they set one (DESIGN.md §5)
// blockThreshold: how many of the people you follow must have blocked someone
//   before their posts are collapsed behind a line; 0 is off (DESIGN.md §7.3)
const DEFAULT_SETTINGS = { internet: true, local: true, rooms: true, imagePrefetch: 'unmetered', blockThreshold: 2, turn: NO_TURN };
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
 * Hold an exclusive Web Lock for this profile for the life of the page, so two
 * tabs never write the same log (which would fork it). False if already held.
 */
function lockProfile(name) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    navigator.locks.request(`p2p-social/profile/${name}`, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise(() => {}) : undefined;
    });
  });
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
 * @returns {Promise<{ store, blobs, blocks, seeds, chats, sessions, groups, swarm, network, rooms, media, backups, devices, identity, settings, saveSettings, profileName }>}
 */
export async function bootstrap(params = new URLSearchParams(location.search)) {
  const profileName = params.get('profile') ?? 'default';

  if (!PROFILE_RE.test(profileName)) throw new BootError('boot.invalidProfile', 'boot.invalidProfileText');
  if (!window.isSecureContext) throw new BootError('boot.insecure', 'boot.insecureText');
  if (!(await isSupported())) throw new BootError('boot.unsupported', 'boot.unsupportedText');
  if (!(await lockProfile(profileName))) {
    throw new BootError('boot.alreadyOpen', 'boot.alreadyOpenText', { profile: profileName });
  }

  if (profileName !== 'default') document.title = `${profileName} · The Social`;

  const backend = new IdbBackend(`p2p-social/${profileName}`);
  await backend.open();
  navigator.storage?.persist?.().catch(() => {}); // ask the browser not to evict our data

  const identity = await loadOrCreateIdentity(backend);
  const store = new Store(backend);
  await store.open();

  // Blocking and muting (DESIGN.md §7.3), opened before anything can connect:
  // what this device refuses to carry has to be settled before the first
  // message arrives, or a blocked log would be stored and then purged again.
  const blocks = await new Blocks({ backend, store, identity }).open();

  const saved = (await backend.getMeta('settings')) ?? {};
  // `turn` is merged a level deeper, so a settings object saved before it
  // existed (or by an older version) gains the missing fields, and so that
  // every boot gets its own object for the interface to edit.
  const settings = { ...DEFAULT_SETTINGS, ...saved, turn: { ...NO_TURN, ...(saved.turn ?? {}) } };
  const saveSettings = (value) => backend.setMeta('settings', { ...value });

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
  const media = new Media({ store, blobs, exchange, me: identity.id, prefetch: settings.imagePrefetch, isMetered }).start();
  navigator.connection?.addEventListener?.('change', () => media.refresh());

  const network = new Network({
    swarm,
    namespace: NAMESPACE,
    trackers: fixedTrackers ?? trackerBook.active(),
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
  backups.setChats(chats); // a backup carries conversations from stage B on (§9)
  media.addSource((hash) => chats.blobRef(hash));
  const followConversations = () => rooms.converse(chats.partners());
  chats.on('change', followConversations);
  followConversations();
  if (settings.internet) network.enableInternet();
  if (settings.local) network.enableLocal();
  // Leaving the page: stop discovery and close every connection, so peers see
  // us go at once. Left to the browser, the connections would linger at the
  // peers' end until WebRTC gives up on them (~15 s).
  window.addEventListener('pagehide', () => {
    trackerBook?.stop(); // saves what it learned
    blocks.stop();
    chats.stop();
    rooms.stop();
    network.stop();
    swarm.close();
  });
  // A page restored from the back/forward cache has nothing running: start over.
  window.addEventListener('pageshow', (event) => event.persisted && location.reload());

  return { store, blobs, blocks, seeds, chats, sessions, groups, swarm, network, rooms, media, backups, devices, identity, settings, saveSettings, profileName };
}
