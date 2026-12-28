/* =====================================================================
   Growth Buddy — autopilot: a guess confirmed five times logs itself
   ---------------------------------------------------------------------
   Pure, DOM-free. State is `ui_prefs.autopilot` (it rides on every /me, so
   it stays small and prunes itself to 14 days):
     r    {key: {n, v, on, u, m}}  one rule per guess ('expense:<note>').
          n = confirmations in a row with the same value v; on at PROMOTE_AT;
          u = days an automatic entry was undone; DEMOTE_UNDOS inside
          WINDOW_DAYS turn it back into a plain guess. m = what to write.
     log  [{d, k, ref, rule?, t}]  "Done for you": every automatic write of
          the last 14 days (k 'money' | 'habit'), its id and a plain line.
     no   ['ref|day']  days the user undid: never written again.
     seen {d, n}  the evening card's "Looks right": n lines on day d were checked.
   A rule writes a number only when that number was the same five times; a
   changed amount starts the count again. Checked by
   `node scripts/autopilot.test.mjs`.
   ===================================================================== */

export const PROMOTE_AT = 5;
export const DEMOTE_UNDOS = 2;
export const WINDOW_DAYS = 14;
const LOG_MAX = 40;

const DAY_MS = 86400000;
const dayNum = (key) => Math.floor(Date.parse(key + 'T00:00:00Z') / DAY_MS);
const recent = (day, today) => today && dayNum(today) - dayNum(day) < WINDOW_DAYS;

function copy(ap) {
  const a = ap || {};
  return { r: { ...(a.r || {}) }, log: (a.log || []).slice(), no: (a.no || []).slice(), ...(a.seen ? { seen: a.seen } : {}) };
}

/** Drop log lines, undo days and "no" days older than the window. */
export function prune(ap, today) {
  const a = copy(ap);
  a.log = a.log.filter((x) => recent(x.d, today)).slice(-LOG_MAX);
  a.no = a.no.filter((x) => recent(x.slice(x.lastIndexOf('|') + 1), today));
  for (const k in a.r) {
    const u = (a.r[k].u || []).filter((d) => recent(d, today));
    if (u.length !== (a.r[k].u || []).length) a.r[k] = { ...a.r[k], u };
  }
  return a;
}

/** The user took the guess as offered. Same value again counts up; a new one starts at 1. */
export function confirmGuess(ap, key, value, meta) {
  const a = copy(ap);
  const was = a.r[key] || {};
  const v = String(value);
  const n = was.v === v ? (was.n || 0) + 1 : 1;
  a.r[key] = { n, v, on: !!was.on || n >= PROMOTE_AT, u: was.u || [], m: meta };
  return a;
}

/** "Not today": the run of confirmations is broken. */
export function skipGuess(ap, key) {
  const a = copy(ap);
  if (a.r[key] && !a.r[key].on) a.r[key] = { ...a.r[key], n: 0 };
  return a;
}

/** An automatic entry was removed. The second inside the window demotes the rule. */
export function recordUndo(ap, key, day) {
  const a = copy(ap);
  const was = a.r[key];
  if (!was) return a;
  const u = (was.u || []).filter((d) => d !== day && Math.abs(dayNum(day) - dayNum(d)) < WINDOW_DAYS).concat(day);
  a.r[key] = u.length >= DEMOTE_UNDOS ? { ...was, n: 0, on: false, u: [] } : { ...was, u };
  return a;
}

/** The off switch: back to a plain guess, counting from zero. A rule promoted from
    history (a bill) stays off; a counted one comes back only by five new confirmations. */
export function turnOff(ap, key) {
  const a = copy(ap);
  if (a.r[key]) a.r[key] = { ...a.r[key], n: 0, on: false, u: [], off: true };
  return a;
}

/**
 * A rule promoted from history rather than counted (a bill: money-core
 * billOnAutopilot): kept in step so Settings lists it. Never re-enables one the
 * user switched off; keeps the month a removal happened (`undone`), which the
 * history check needs.
 */
export function syncDerived(ap, key, on, meta) {
  const a = copy(ap);
  const r = a.r[key];
  if (on) {
    if (!r || (!r.on && !r.off)) a.r[key] = { ...(r || {}), n: PROMOTE_AT, on: true, u: [], m: meta };
  } else if (r && !r.off) {
    if (r.undone) a.r[key] = { ...r, on: false };
    else delete a.r[key];
  }
  return a;
}

/**
 * The rule side of removing an automatic entry: a bill is demoted at once and
 * remembers the month (its count starts again from zero, money-core
 * billOnAutopilot); a counted rule takes an undo (recordUndo).
 */
export function undoRule(ap, entry) {
  if (!entry || !entry.rule) return copy(ap);
  if (entry.rule.startsWith('bill:')) {
    const a = copy(ap);
    a.r[entry.rule] = { ...(a.r[entry.rule] || {}), on: false, undone: String(entry.ref).slice(-7) };
    return a;
  }
  return recordUndo(ap, entry.rule, entry.d);
}

/** Rules on autopilot: [[key, rule]]. */
export function activeRules(ap) {
  return Object.entries((ap && ap.r) || {}).filter(([, r]) => r && r.on);
}

/**
 * Whether a promoted rule writes today: on, its usual minute `m.at` has passed
 * (`nowMin`, minutes since local midnight), and today was not undone.
 */
export function firesToday(rule, today, nowMin) {
  if (!rule || !rule.on || !rule.m) return false;
  if ((rule.u || []).includes(today)) return false;
  return Number.isFinite(rule.m.at) && nowMin >= rule.m.at;
}

/* djb2 in base 36: the same key gives the same id on every device, whatever
   script the note is written in (a slug of a Hindi note would be empty). */
function hash(s) {
  let x = 5381;
  for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0;
  return (x >>> 0).toString(36);
}

/** The entry's id: one per rule per day, so two devices or two opens write it once. */
export function autoId(key, day) {
  return 'auto-' + hash(key) + '-' + day;
}

/** Add a "Done for you" line (replacing one with the same ref and day). */
export function logAction(ap, entry, today) {
  const a = prune(ap, today);
  a.log = a.log.filter((x) => !(x.ref === entry.ref && x.d === entry.d)).concat(entry).slice(-LOG_MAX);
  return a;
}

/** Take a line off the list and remember the day as undone, so nothing writes it again. */
export function forget(ap, ref, day) {
  const a = copy(ap);
  a.log = a.log.filter((x) => !(x.ref === ref && x.d === day));
  if (!a.no.includes(ref + '|' + day)) a.no.push(ref + '|' + day);
  return a;
}

/** The user undid this ref on this day. */
export function blocked(ap, ref, day) {
  return ((ap && ap.no) || []).includes(ref + '|' + day);
}

/** Today's automatic lines the user has not looked over yet: all of today's, or []
    once "Looks right" covered that many. One added after that brings them back. */
export function toReview(ap, today) {
  const lines = ((ap && ap.log) || []).filter((x) => x.d === today);
  const seen = ap && ap.seen && ap.seen.d === today ? ap.seen.n : 0;
  return lines.length > seen ? lines : [];
}

/** "Looks right" on the evening card. */
export function markReviewed(ap, today) {
  const a = copy(ap);
  a.seen = { d: today, n: a.log.filter((x) => x.d === today).length };
  return a;
}

/** Money lines whose row is gone (deleted anywhere, any device): each is an undo.
    `ids` holds the ids of expenses and income alike. */
export function goneMoney(ap, ids) {
  return ((ap && ap.log) || []).filter((x) => x.k === 'money' && !ids.has(x.ref));
}
