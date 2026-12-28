/* =====================================================================
   Growth Buddy — Web Push client
   Enable/disable browser push. Fetches the VAPID public key from the server,
   asks the browser for permission, subscribes via the active service worker,
   and registers the subscription with the backend. Degrades quietly when push
   is unsupported or the server has no VAPID keys configured.
   Inside the Capacitor app none of that exists — an Android WebView has no
   PushManager — so the same three calls route to on-device local notifications
   instead. That path raises its permission sheet as Growth Buddy rather than
   as Chrome, which is the whole point of shipping a native shell.

   Timed reminders take the same fork. On the web the server pushes them
   (ReminderDeliveryScheduler -> Web Push); in the app there is nothing to push
   TO — an Android WebView has no PushManager, so it can never register a
   subscription — which is why reminders arrived in the in-app bell and nowhere
   else. `syncReminderNotifications` queues them on the device instead, off the
   same recurrence rules the calendar draws from.
   ===================================================================== */

import {
  localNotificationsAvailable,
  localNotificationPermission,
  requestLocalNotifications,
  scheduleLocalNotification,
  scheduleLocalNotifications,
  cancelPendingLocalNotifications,
  registerNotificationActions,
  TIMER_ALARM_ID,
  SILENT_CHANNEL,
  versionedChannel,
  pruneCustomChannels,
  deliveredLocalBodies,
  setNativeSnooze,
} from './native.js';
import { occursOn } from './recurrence.js';
import { drinkRateByHour } from './water-stats.js';
import { SOUNDS, customChime, customChimes } from './chime.js';
import { localKey as dayKey } from './dates.js';
import { onBreakDay } from './break.js';

/* Why push can't be turned on here, in words. A plain-http address (the phone on
   the Mac's Wi-Fi IP) hides service workers, and "this browser doesn't support it"
   sent people looking through settings for a switch that isn't there. */
export function pushUnsupportedMessage() {
  return typeof window !== 'undefined' && window.isSecureContext === false
    ? 'Notifications need a secure (https) address. Open the Growth Buddy app, or this site over https.'
    : 'This browser doesn’t support push notifications.';
}

export function pushSupported() {
  if (localNotificationsAvailable()) return true;
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Is this browser already subscribed? */
export async function pushSubscribed() {
  if (localNotificationsAvailable()) {
    return (await localNotificationPermission()) === 'granted';
  }
  if (!pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    return !!(await reg.pushManager.getSubscription());
  } catch (_) {
    return false;
  }
}

/**
 * Turn push on. `api` is the app's fetch wrapper. Returns a status string:
 * 'ok' | 'unsupported' | 'unconfigured' | 'denied' | 'error'.
 */
export async function enablePush(api) {
  if (localNotificationsAvailable()) {
    const perm = await requestLocalNotifications();
    return perm === 'granted' ? 'ok' : perm === 'unsupported' ? 'unsupported' : 'denied';
  }
  if (!pushSupported()) return 'unsupported';
  let info;
  try {
    info = await api('/api/push/public-key');
  } catch (_) {
    return 'error';
  }
  if (!info || !info.configured || !info.publicKey) return 'unconfigured';

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';

  try {
    // `ready` never settles without an active worker (Vite dev has none, a failed
    // install leaves none), and the button just sat there. Give up into 'error'.
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, no) => setTimeout(() => no(new Error('no service worker')), 10000)),
    ]);
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(info.publicKey),
      });
    }
    const json = sub.toJSON();
    await api('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({
        endpoint: sub.endpoint,
        p256dh: json.keys && json.keys.p256dh,
        auth: json.keys && json.keys.auth,
      }),
    });
    return 'ok';
  } catch (_) {
    return 'error';
  }
}

/** Turn push off: unsubscribe locally and tell the server to forget the endpoint. */
export async function disablePush(api) {
  // Android owns the switch once permission is granted; an app cannot revoke its
  // own. The caller tells the user where the system toggle lives.
  if (localNotificationsAvailable()) return;
  if (!pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
      await api('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }).catch(() => {});
    }
  } catch (_) {
    /* ignore */
  }
}

/**
 * Fire a notification right now, to prove the wiring works. On native this is a
 * local notification; on the web the server pushes it, so the caller keeps using
 * /api/push/test there.
 */
export async function pushTestLocal(sound) {
  return scheduleLocalNotification({
    id: 1,
    title: 'Growth Buddy',
    body: 'Notifications are working. See you at your next reminder.',
    // The same file, channel AND own-sound bytes a real reminder uses, so a
    // test on 'Silent' is silent and a test on an own sound builds its channel
    // with that sound. It once passed the channel without the bytes: native.js
    // then built gb-tone-custom-<id> as a plain channel with the phone's sound,
    // and since a channel's sound is frozen, every real reminder on that sound
    // rang the default for good.
    ...alarmTone(sound),
  });
}

/* ---- The device's alarm queue --------------------------------------------

   Everything below is the app-only half of notifications: the server can only
   deliver to a Web Push subscription and the WebView can never register one,
   so timed reminders and water nudges are queued on the device instead.

   How far ahead to queue. Android will not hold an unbounded number of alarms
   and the set is rebuilt on every launch and every change, so two weeks is
   runway nobody reaches. Water gets a shorter one on purpose: at a nudge every
   two hours it would otherwise fill the whole queue and push real reminders off
   the end.
   ponytail: an app left unopened for longer than the horizon goes quiet. The
   fix is a push or a periodic background task; neither is worth it while
   opening the app re-arms everything. */
const HORIZON_DAYS = 14;
const WATER_HORIZON_DAYS = 3;
const MAX_QUEUED = 100;

/** Defaults for the water nudge, and the shape `ui_prefs.water` is stored in. */
export const WATER_DEFAULTS = { on: false, everyMins: 120, from: '09:00', to: '21:00' };


/** 'HH:MM' as minutes past local midnight. */
function minuteOfDay(hhmm, fallback) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  if (!m) return fallback;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}

/** A reminder's own lead, else the default; anything odd counts as "at the time". */
function leadOf(rem, lead) {
  const own = rem.notifyBefore;
  const v = own === null || own === undefined ? lead : own;
  return Number.isFinite(+v) && +v > 0 && +v <= 1440 ? Math.round(+v) : 0;
}

function atOn(day, minutes) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes, 0, 0);
}

/**
 * Expand reminder definitions into the notifications they'd fire.
 *
 * Pure, and exported for `push.test.mjs` — the awkward parts (an occurrence
 * earlier today has already passed, an all-day reminder has no time to fire at,
 * recurrence and skips) are exactly the parts that can't be checked on a phone.
 *
 * Each rings `notifyBefore` minutes ahead of its time, or `lead` (the user's
 * default, `ui_prefs.reminderLead`) when it has none — the same rule as
 * `ReminderPrefs.leadFor` on the server. A lead can put tomorrow's 00:10 on
 * tonight. A snoozed reminder also rings at `snoozedUntil`.
 */
export function upcomingReminderAlarms(reminders, now, days = HORIZON_DAYS, lead = 0, shown = new Set()) {
  const out = [];
  for (const rem of reminders || []) {
    const snoozed = rem && rem.snoozedUntil ? new Date(rem.snoozedUntil) : null;
    if (snoozed && snoozed.getTime() > now.getTime()) {
      // No day: which occurrence a snooze belongs to isn't known here, so its
      // Done just clears the card rather than guessing a day to check off.
      const buttons = reminderButtons(rem, null);
      // `snoozeAt`: the phone re-arms a snooze pressed on the card too, and the
      // patched plugin (GbRing) posts whichever of the two copies fires first.
      if (buttons.extra) buttons.extra.snoozeAt = snoozed.getTime();
      out.push({
        title: 'Snoozed reminder',
        body: rem.text,
        at: snoozed,
        sound: rem.sound || null,
        ...buttons,
      });
    }
  }
  for (let i = 0; i < days; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const key = dayKey(day);
    for (const rem of reminders || []) {
      // No time means an all-day note on the calendar. There is no moment to
      // ring at, and 00:00 would ring in the middle of the night.
      if (!rem || !rem.time || !occursOn(rem, key)) continue;
      // Checked off in the app (doneDates rides on the list DTO): dealt with.
      if (Array.isArray(rem.doneDates) && rem.doneDates.indexOf(key) !== -1) continue;
      const [hh, mm] = String(rem.time).split(':').map(Number);
      // A time that doesn't parse would make an Invalid Date, and every check
      // below passes on NaN — the alarm would be queued with a NaN id and the
      // whole batch rejected. Skip it instead.
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
      let ahead = leadOf(rem, lead);
      let at = atOn(day, hh * 60 + mm - ahead);
      // The early ring has gone but the reminder hasn't: ring on time instead
      // (the server does the same for one made inside its own lead).
      // Not when that early alert is already in the shade (`shown`, its body): a
      // re-sync between the two rang the same reminder twice.
      if (ahead && at.getTime() <= now.getTime() && !shown.has(rem.text + ' \u00b7 at ' + String(rem.time).slice(0, 5))) {
        ahead = 0;
        at = atOn(day, hh * 60 + mm);
      }
      // A second alert (notifyBefore2), the same rule as the server's
      // secondDueDay: none when it would ring with the first, and no fallback to
      // on-time when it has already gone; the first alert covers that.
      const two = secondLeadOf(rem, leadOf(rem, lead));
      if (two !== null) {
        const at2 = atOn(day, hh * 60 + mm - two);
        if (at2.getTime() > now.getTime() && at2.getTime() !== at.getTime()) {
          const body2 = two ? rem.text + ' \u00b7 at ' + String(rem.time).slice(0, 5) : rem.text;
          out.push({ title: 'Growth Buddy', body: body2, at: at2, sound: rem.sound || null, ...reminderButtons(rem, key) });
        }
      }
      if (at.getTime() <= now.getTime()) continue;
      // A reminder can carry its own chime key; null/absent means the user's
      // default, which only `upcomingAlarms` below knows.
      const body = ahead ? rem.text + ' \u00b7 at ' + String(rem.time).slice(0, 5) : rem.text;
      out.push({ title: 'Growth Buddy', body, at, sound: rem.sound || null, ...reminderButtons(rem, key) });
    }
  }
  return out;
}

/* ---- Notification buttons ----
   Three sets, registered on the phone by syncDeviceAlarms and named on each
   notification by `actionTypeId`; `extra` says what a press acts on, and
   app.js `handleNotificationAction` carries it out. A habit gets Done only when
   one tap can finish it: a measured habit needs its number and a quit habit
   has nothing to tick, so those stay plain cards that open the app. */
export const ACTION_TYPES = { reminder: 'gb-reminder', habit: 'gb-habit', water: 'gb-water' };
export const WATER_ACTION_ML = 250;

/** The button sets, in the shape LocalNotifications.registerActionTypes takes. Pure. */
export function notificationActionTypes(snoozeLabel = 'Snooze') {
  // foreground: iOS runs the app for the press. Android ignores it: a press goes
  // to the app's NotificationActionReceiver (mobile repo), in the background.
  const btn = (id, title) => ({ id, title, foreground: true });
  return [
    { id: ACTION_TYPES.reminder, actions: [btn('done', 'Done'), btn('snooze', snoozeLabel)] },
    { id: ACTION_TYPES.habit, actions: [btn('done', 'Done')] },
    { id: ACTION_TYPES.water, actions: [btn('water', '+' + WATER_ACTION_ML + ' ml')] },
  ];
}

/**
 * Where a tap on the card itself goes, from its `extra`: `{ screen, day? }`, or
 * null to just open the app where it was. The web's service worker does the
 * same from the push's `url` (/#calendar, /#report ...). Pure.
 */
export function notificationTarget(extra) {
  const x = extra || {};
  if (x.kind === 'reminder') return { screen: 'calendar', day: x.day || null };
  if (x.kind === 'habit') return { screen: 'habits' };
  if (x.kind === 'water') return { screen: 'home' };
  if (x.kind === 'focus') return { screen: 'focus' };
  return null;
}

/** `day` is the occurrence the press checks off; null leaves Done a plain dismiss. */
function reminderButtons(rem, day) {
  return rem.id ? { actionTypeId: ACTION_TYPES.reminder, extra: { kind: 'reminder', id: rem.id, day } } : {};
}

/** Whether one tap finishes this habit: not a quit habit, not a measured one. */
export function habitTickable(habit) {
  return !!habit && habit.kind !== 'quit' && (!habit.metric || habit.metric === 'none');
}

/** The second alert's lead, or null: none set, nonsense, or the same as the first. */
function secondLeadOf(rem, lead1) {
  const v = rem.notifyBefore2;
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(+v);
  if (!Number.isFinite(n) || n < 0 || n > 1440 || n === lead1) return null;
  return n;
}

/**
 * Quiet hours: `ui_prefs.quietStart` / `quietEnd` ('HH:MM', local; may wrap
 * midnight; equal or missing = off). True when `at` falls inside, end exclusive.
 * Mirrors ReminderPrefs.isQuiet. Only the nudges the app sends on its own are
 * held back by it (habit reminders and the water nudge), never a timed
 * reminder the user set: they chose that minute.
 */
export function isQuietAt(quiet, at) {
  if (!quiet) return false;
  const from = minuteOfDay(quiet.start, null);
  const to = minuteOfDay(quiet.end, null);
  if (from === null || to === null || from === to) return false;
  const m = at.getHours() * 60 + at.getMinutes();
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/**
 * Local hours the user drinks in on most days (60%+), from recent water log
 * times. A nudge right after one of them is noise. Needs 5 logged days.
 */
export function usualDrinkHours(times) {
  const { days, rate } = drinkRateByHour(times);
  if (days < 5) return [];
  return rate.map((r, h) => (r >= 0.6 ? h : -1)).filter((h) => h >= 0);
}

/**
 * How far to ease the water nudge off when it is being ignored: 1 (as set), 2
 * (half as often) once nothing was logged for 3 full days, 0 (stopped) after 6.
 * Counted from the last drink logged, or from the day the nudge was switched on
 * (`p.onSince`), so it starts over the moment a glass is logged. Read off the
 * water log itself, so there is no counter to keep. `p.keep`: never ease.
 */
export function waterEase(times, p, now) {
  if (!p || p.keep) return 1;
  const midnight = (t) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const stamps = (times || []).map((t) => new Date(t)).concat(p.onSince ? [new Date(p.onSince + 'T00:00')] : []);
  const last = Math.max(...stamps.map((t) => t.getTime()).filter(Number.isFinite), 0);
  const idle = last ? Math.round((midnight(now) - midnight(new Date(last))) / 864e5) - 1 : Infinity;
  return idle >= 6 ? 0 : idle >= 3 ? 2 : 1;
}

/**
 * The water nudge: a fixed drumbeat between two local times, every day. Not a
 * calendar entry — there is nothing to anchor, repeat or skip, which is why it
 * doesn't go through `recurrence.js`.
 */
export function upcomingWaterAlarms(prefs, now, days = WATER_HORIZON_DAYS) {
  const p = Object.assign({}, WATER_DEFAULTS, prefs || {});
  // `ease` (waterEase) is not a stored pref either; app.js adds it per sync.
  if (!p.on || p.ease === 0) return [];
  // A 5-minute drumbeat is a fault, not a preference, and it would fill the
  // whole queue in an afternoon.
  const every = Math.max(30, Number(p.everyMins) || WATER_DEFAULTS.everyMins) * (p.ease || 1);
  const from = minuteOfDay(p.from, 9 * 60);
  const to = minuteOfDay(p.to, 21 * 60);
  // An inverted or empty window means "no waking hours" — silence beats
  // guessing, and it's what an unfinished edit in the picker looks like.
  if (to <= from) return [];
  // `usualHours` (usualDrinkHours) is not a stored pref; app.js adds it per sync.
  const usual = new Set(p.usualHours || []);
  const out = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    for (let m = from; m <= to; m += every) {
      const at = atOn(day, m);
      if (at.getTime() <= now.getTime()) continue;
      // The hour just before this slot is one they usually drink in: no nudge.
      if (usual.has(Math.floor((m - 1) / 60))) continue;
      out.push({
        title: 'Time for water',
        body: 'A glass now keeps today\u2019s goal in reach.',
        at,
        actionTypeId: ACTION_TYPES.water,
        extra: { kind: 'water' },
      });
    }
  }
  return out;
}

/**
 * One alarm a day for a habit with a reminder time set, skipped for a habit
 * already checked in today. Daily only, regardless of the habit's own
 * cadence — the UI calls this field "Daily reminder," and there is no
 * per-day-of-week input to honor anything else.
 */
export function upcomingHabitAlarms(habits, now, days = HORIZON_DAYS) {
  const out = [];
  for (const habit of habits || []) {
    if (!habit || !habit.reminderTime) continue;
    const [hh, mm] = String(habit.reminderTime).split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
    for (let i = 0; i < days; i++) {
      // doneToday only describes today (i === 0) — a habit checked in this
      // morning still needs tomorrow's alarm, so the skip can't cover the
      // whole horizon.
      if (i === 0 && habit.doneToday) continue;
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      const at = atOn(day, hh * 60 + mm);
      if (at.getTime() <= now.getTime()) continue;
      // `extra` on every habit alarm, so a tap opens Habits; the Done button
      // only where one tap finishes it.
      const extra = { kind: 'habit', id: habit.id, day: dayKey(day) };
      const buttons = habitTickable(habit) ? { actionTypeId: ACTION_TYPES.habit, extra } : { extra };
      out.push({ title: 'Growth Buddy', body: habit.name, at, sound: habit.sound || null, ...buttons });
    }
  }
  return out;
}

/* Only the synthesised chimes have a rendered file. 'off', an unknown key, and
   the user's own sound (a data URL, no file: its channel carries it instead,
   see channelForTone) all have none.

   The underscore is not cosmetic: gen-chimes.mjs writes these into the
   Capacitor project's res/raw as well as the web bundle, and an Android raw
   resource name may only contain [a-z0-9_]. `gb-chime` is not a legal one and
   resolves to nothing at all — no error, no sound. */
function soundFile(key) {
  return SOUNDS[key] ? 'gb_' + key + '.wav' : undefined;
}

/* Which channel a tone rings on. Named here rather than left to the plugin,
   which would invent one at an importance that never shows a banner — see the
   long note in native.js. A tone with no rendered file shares one channel that
   rings with the phone's own sound. The user's own sound gets a channel per
   sound, named by its id: a channel's sound is frozen, and a re-upload is a new
   id, so it is a new channel rather than an edit nothing would apply. */
function channelForTone(key) {
  if (key === 'off') return SILENT_CHANNEL;
  const own = customChime(key);
  if (own) return customChannel(own);
  return versionedChannel(SOUNDS[key] ? 'gb-tone-' + key : 'gb-tone-default');
}

/* '-r2': build 100's ids (no suffix) may already exist on a phone as a channel
   with the phone's default sound (the Test button above, see pushTestLocal), and
   a channel can't be re-sounded — re-creating a deleted id even restores its old
   settings. So new ids; pruneCustomChannels deletes the old ones. Not '-v<N>':
   isStaleChannel would read that as another CHANNEL_VERSION and prune it. */
function customChannel(own) {
  return versionedChannel('gb-tone-custom-' + own.key.slice('custom:'.length).toLowerCase() + '-r2');
}

/* The tone last handed to syncDeviceAlarms: the user's default, for an alarm
   armed outside the queue (the focus timer's end) that has no app state of its own. */
let deviceTone;
/* Before the first sync (a focus session resumed at boot) the app's own reading of
   the user's tone; without it that alarm rang the default channel, loud on Silent. */
let toneSource = null;
export function setToneSource(fn) {
  toneSource = fn;
}

/** What a local notification needs to ring `key` (default: the user's tone): file, own sound, channel. */
export function alarmTone(key = deviceTone !== undefined ? deviceTone : toneSource ? toneSource() : undefined) {
  const own = customChime(key);
  return {
    sound: soundFile(key),
    // What native.js needs to build that sound's channel on the phone.
    customSound: own ? { name: own.name, url: own.url } : undefined,
    // 'Silent' means a silent notification, not no notification. Android
    // takes the sound from the CHANNEL, so a channel built without one keeps
    // the system default — which made the Silent tone ring the phone's own
    // sound, the loudest possible reading of it. The old answer was to queue
    // nothing at all, and that cost the user the reminder along with the
    // sound: it arrived in the in-app bell and on WhatsApp, and never on the
    // phone. A channel at IMPORTANCE_LOW shows in the shade and never makes
    // a sound, which is what the picker has always promised.
    channelId: channelForTone(key),
  };
}

/**
 * The whole queue, in firing order. `sound` is a chime key from `chime.js`;
 * the matching `gb_<key>.wav` rides in both the web bundle and the Capacitor
 * project's res/raw (gen-chimes.mjs writes both), and `channelId` names the
 * channel we build it into — see native.js for why we can't let the plugin do it.
 */
/* What the phone's RingService plays when a reminder rings like an alarm: the
   built-in tone's res/raw file, else the own sound's channel id (its file is
   named after it), else the default channel's (the phone's own sound). Null
   for Silent, which stays a quiet card. */
export function ringRef(tone) {
  if (!tone || tone.channelId === SILENT_CHANNEL) return null;
  return tone.sound || tone.channelId || null;
}

export function upcomingAlarms({ reminders, water, habits, sound, lead, quiet, breakPrefs, ring, shown } = {}, now = new Date()) {
  // Quiet hours drop the water nudge and habit reminders, never a reminder the
  // user timed themselves (isQuietAt). A break (ui_prefs.breakFrom..breakUntil,
  // break.js) drops habit alarms on its days, the same as the server's.
  const loud = (n) => !isQuietAt(quiet, n.at);
  const queue = upcomingReminderAlarms(reminders, now, HORIZON_DAYS, lead, shown)
    .concat(upcomingWaterAlarms(water, now).filter(loud))
    .concat(upcomingHabitAlarms(habits, now).filter((n) => loud(n) && !onBreakDay(breakPrefs, dayKey(n.at))));
  queue.sort((a, b) => a.at - b.at);
  // Ids come from the minute a notification fires in, not its place in the
  // queue. A counter looked safe — the queue is cancelled whole and rebuilt —
  // but cancelling leaves notifications already sitting in the phone's shade
  // alone, and the rebuilt batch handed their ids straight back to the next
  // alarms. Android replaces a notification when one with the same id arrives,
  // so deleting a reminder silently wiped delivered ones off the lock screen.
  // Everything queued is in the future and everything delivered is in the past,
  // and a later minute is always a bigger number, so the two can't collide.
  const used = new Set();
  return queue.slice(0, MAX_QUEUED).map((n) => {
    // 4 bits of room for alarms sharing a minute, then step forward until the
    // id is free. Clamping the 17th into the 16th slot instead would have let
    // one reminder quietly overwrite another. Every id still sits at or above
    // its own minute, which is the property that keeps it clear of anything
    // already delivered — and inside a signed 32-bit int until the year 2225.
    let id = Math.floor(n.at.getTime() / 60000) * 16;
    while (used.has(id)) id++;
    used.add(id);
    // Each reminder's own tone if it set one, the user's default otherwise.
    // The water nudge never sets one, so it always follows the default.
    const tone = alarmTone(n.sound || sound);
    // `ring` (ui_prefs.reminderRing, Android): a reminder rings like an alarm,
    // its tone played on the alarm stream by RingService (native.js posts the
    // card on RING_CHANNEL). Never a water or habit nudge.
    const r = ring && n.extra && n.extra.kind === 'reminder' ? ringRef(tone) : null;
    if (r) n.extra = Object.assign({}, n.extra, { ring: r });
    return Object.assign(n, { id }, tone);
  });
}

/* Every change to the device's alarm set goes through one chain. A sync awaits
   permission, cancels, then schedules what it computed at the start: two
   interleaved (A cancels, B cancels, B schedules, A schedules) left A's older
   list armed, and logout's cancel landing inside a sync was followed by that
   sync re-arming the old account's alarms. Exported for push.test.mjs. */
let alarmChain = Promise.resolve();
export function serialAlarms(fn) {
  const run = alarmChain.then(fn);
  alarmChain = run.catch(() => {});
  return run;
}

/** Cancel every alarm on this device (sign-out), in turn with any sync still running. */
export function cancelAllAlarms() {
  return serialAlarms(() => cancelPendingLocalNotifications());
}

/**
 * Re-arm this device. No-op on the web (the server pushes there) and when the
 * user hasn't granted notifications. Returns how many are queued.
 */
export function syncDeviceAlarms(opts) {
  return serialAlarms(() => syncNow(opts));
}

async function syncNow(opts) {
  if (!localNotificationsAvailable()) return 0;
  if ((await localNotificationPermission()) !== 'granted') return 0;
  deviceTone = opts && opts.sound;
  // Cheap and idempotent; redone per sync because the Snooze label follows
  // the user's snooze length.
  await registerNotificationActions(notificationActionTypes(opts && opts.snoozeLabel));
  // An offline Snooze is re-armed on the phone itself, so it needs the length too.
  if (opts && opts.snoozeMinutes) setNativeSnooze(opts.snoozeMinutes);
  const queue = upcomingAlarms({ ...opts, shown: await deliveredLocalBodies() }, new Date());
  // A deleted sound's channel would sit in the phone's Settings forever.
  await pruneCustomChannels(customChimes().map((c) => customChannel(c)));
  // Cancel first: an edited or deleted reminder must not keep its old alarm,
  // and rebuilding the whole set is cheaper to reason about than diffing it.
  // Not the focus timer's: a session running while reminders re-sync must
  // still ring at its end.
  await cancelPendingLocalNotifications({ keep: [TIMER_ALARM_ID] });
  return (await scheduleLocalNotifications(queue)) ? queue.length : 0;
}
