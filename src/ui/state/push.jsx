// Turning push on, and handing out the key that makes it work
// (docs/NOTIFICATIONS.md §5.6).
//
// Three things live here and nowhere else:
//
//   **The permission.** A browser only asks from a real tap, and iOS only asks
//   at all once the app is on the Home Screen (§5.8). So this is a hook with a
//   function in it rather than an effect: nothing here runs until somebody
//   presses the switch.
//
//   **Who gets a key.** The people you follow, and the people whose
//   conversation you accepted — the same set the badge counts (§4.5), which is
//   what makes "a push only ever carries a notice the badge would have counted
//   anyway" true rather than aspirational. Following somebody new hands them
//   one; the key is a message in a conversation and costs one message.
//
//   **Nothing is ever an error anybody reads.** A browser with no push
//   service, a refused permission, a service worker that is not there in
//   development: every one of them is the switch staying off with a line
//   saying why, because this is a feature whose absence costs a notification
//   that was early and nothing else (§5.2).

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { fromB64url } from '../../core/encoding.js';
import { inFreenetContainer } from '../../core/freenet-container.js';
import { generateVapidKeys } from '../../core/push.js';
import { WAKE_KEY_RENEW_MS, WAKE_KEY_TTL_MS, wakePayloadOf } from '../../core/wake.js';
import { useServices } from './services.jsx';
import { useViews } from './views.jsx';
import { useChats } from './chats.jsx';
import { useI18n } from '../i18n/index.jsx';

const PushContext = createContext(null);

/**
 * The service worker's registration, or null if there is none.
 *
 * `getRegistration()` and not `ready`: `ready` is a promise that never settles
 * when no worker is registered, which is exactly the case in development
 * (src/register-sw.js registers nothing there) and in a private window. A
 * switch that spins forever is worse than one that says it cannot be used.
 */
async function workerRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return (await navigator.serviceWorker.getRegistration()) ?? null;
  } catch {
    return null;
  }
}

/**
 * What this browser can do, asked once. Four answers, not two: "yes", "no",
 * "not until this is installed" — the iOS case, and the only one the person
 * can do something about — and "not here", which is Freenet.
 *
 * The Freenet answer is a fact about the page, not about the browser, and it
 * has to be asked for separately because the browser's own answer is wrong:
 * inside a container `PushManager` and `Notification` are both present and
 * `'serviceWorker' in navigator` is true, while *reading*
 * `navigator.serviceWorker` throws "Service worker is disabled because the
 * context is sandboxed" (measured; it is the same shape as the storage probe
 * in core/support.js). Left to the feature test, the app would offer the
 * switch, ask for a permission the frame answers with `denied`, and report
 * "this browser is refusing notifications" to somebody who was never asked.
 */
export function pushSupport() {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return { supported: false, needsInstall: false };
  if (inFreenetContainer()) return { supported: false, needsInstall: false, inFreenet: true };
  const api = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // iPhones and iPads, including the iPad that reports itself as a Mac: a
  // touch-capable "Mac" is an iPad (navigator.platform is a lie there, and
  // maxTouchPoints is not).
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  if (ios && !installed) return { supported: false, needsInstall: true };
  return { supported: api, needsInstall: false };
}

export function PushProvider({ children }) {
  const { push, settings, saveSettings, chats } = useServices();
  const views = useViews();
  const { open } = useChats();
  const { t } = useI18n();
  const [{ supported, needsInstall, inFreenet = false }] = useState(pushSupport);
  const [on, setOn] = useState(() => settings.pushWake === true);
  const [detail, setDetailState] = useState(() => (settings.pushDetail === 'any' ? 'any' : 'who'));
  const [state, setState] = useState('idle'); // 'idle' | 'working' | 'denied' | 'unavailable'
  const handing = useRef(false);
  const again = useRef(false);
  const [pass, setPass] = useState(0);

  // The lines the worker shows, in this person's language. Written whenever
  // the language changes, and not only when push is turned on: somebody who
  // switches to Japanese should not get an English lock screen until they
  // happen to toggle something.
  useEffect(() => {
    push.setStrings({
      like: t('notices.like'),
      repost: t('notices.rewisp'),
      reply: t('notices.reply'),
      mention: t('notices.mention'),
      follow: t('notices.follow'),
      any: t('network.pushAny'),
      someone: t('notices.someone'),
    });
  }, [push, t]);

  /** Everyone who should hold a key of ours: §4.5's set, exactly. */
  const recipients = useMemo(() => {
    const people = new Set([...views.following]);
    for (const conversation of open) if (conversation.partner) people.add(conversation.partner);
    people.delete(views.me);
    return [...people];
  }, [views, open]);

  const turnOff = useCallback(async () => {
    setState('working');
    const own = push.own();
    try {
      const registration = await workerRegistration();
      const subscription = await registration?.pushManager?.getSubscription();
      await subscription?.unsubscribe();
    } catch {
      // The subscription is already gone, or there is no worker. Either way
      // what matters next is taking the key back from the people who hold it.
    }
    // A null `sub` under the same VAPID key is how a key is taken back (§5.3).
    // Best effort and never awaited into a failure: somebody unreachable today
    // holds a key that expires on its own (`exp`), which is what `exp` is for.
    if (own) {
      const taken = wakePayloadOf({ sub: null, vapid: own.vapid, exp: own.exp });
      for (const person of own.given ?? []) await chats.sendWake(person, taken).catch(() => {});
    }
    await push.setOwn(null);
    settings.pushWake = false;
    await saveSettings(settings);
    setOn(false);
    setState('idle');
  }, [push, chats, settings, saveSettings]);

  /**
   * Subscribe and keep what came back. Called from a tap, because that is the
   * only moment a browser will ask; and called again by the effect below when
   * the key is close to expiring, which needs no tap because the permission
   * has already been given.
   */
  const subscribe = useCallback(async () => {
    const registration = await workerRegistration();
    if (!registration) throw new Error('no service worker here');
    const vapid = await generateVapidKeys();
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true, // not optional: a browser requires every push to show something
      applicationServerKey: fromB64url(vapid.pub),
    });
    const json = subscription.toJSON();
    await push.setOwn({
      sub: { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth },
      vapid,
      exp: Date.now() + WAKE_KEY_TTL_MS,
      given: [],
    });
  }, [push]);

  const turnOn = useCallback(async () => {
    if (!supported) return setState('unavailable');
    setState('working');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState('denied');
        return;
      }
      await subscribe();
    } catch {
      // A browser whose push service refused, a worker that is not registered
      // (development), a private window. One disabled feature, never an error.
      setState('unavailable');
      return;
    }
    settings.pushWake = true;
    await saveSettings(settings);
    setOn(true);
    setState('idle');
  }, [supported, subscribe, settings, saveSettings]);

  const setDetail = useCallback(
    async (value) => {
      setDetailState(value);
      settings.pushDetail = value;
      await saveSettings(settings);
    },
    [settings, saveSettings],
  );

  // Hand the key to everybody who should have it, and re-subscribe when the
  // one we have is nearly out. One at a time and never twice at once: this
  // writes to the log, and following twenty people at once should not become
  // twenty overlapping passes over the same list.
  useEffect(() => {
    if (!on) return;
    // A pass is already running: note that the list moved under it and run
    // once more when it is done, rather than overlapping two passes over the
    // same people — this writes to the log.
    if (handing.current) {
      again.current = true;
      return;
    }
    handing.current = true;
    (async () => {
      try {
        let own = push.own();
        if (own && own.exp - Date.now() < WAKE_KEY_RENEW_MS) {
          await subscribe();
          own = push.own();
        }
        if (!own) return;
        const payload = wakePayloadOf({ sub: own.sub, vapid: own.vapid, exp: own.exp });
        for (const person of recipients) {
          if ((push.own()?.given ?? []).includes(person)) continue;
          // `canWriteTo` because a person who has published no key cannot be
          // sent anything at all, and a wake key is not worth an error.
          if (!chats.canWriteTo(person)) continue;
          try {
            await chats.sendWake(person, payload);
            await push.markGiven(person);
          } catch {
            // They will get one the next time this runs.
          }
        }
      } finally {
        handing.current = false;
        if (again.current) {
          again.current = false;
          setPass((n) => n + 1);
        }
      }
    })();
  }, [on, recipients, push, chats, subscribe, pass]);

  const value = useMemo(
    () => ({ supported, needsInstall, inFreenet, on, state, detail, turnOn, turnOff, setDetail }),
    [supported, needsInstall, inFreenet, on, state, detail, turnOn, turnOff, setDetail],
  );
  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
}

/**
 * @returns {{ supported, needsInstall, inFreenet, on, state, detail, turnOn, turnOff, setDetail }}
 */
export function usePush() {
  const value = useContext(PushContext);
  if (!value) throw new Error('usePush() outside <PushProvider>');
  return value;
}
