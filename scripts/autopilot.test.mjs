// node scripts/autopilot.test.mjs — when a guess promotes, demotes and writes.
import assert from 'node:assert/strict';
import {
  PROMOTE_AT,
  prune,
  confirmGuess,
  skipGuess,
  recordUndo,
  turnOff,
  activeRules,
  firesToday,
  autoId,
  logAction,
  forget,
  blocked,
  goneMoney,
  syncDerived,
  undoRule,
} from './autopilot.js';

const K = 'expense:tea';
const meta = { note: 'Tea', cat: 'food', at: 9 * 60 };
let ap = {};

// Promote at 5 confirmations with the same amount, not at 4.
for (let i = 1; i < PROMOTE_AT; i++) ap = confirmGuess(ap, K, 20, meta);
assert.equal(ap.r[K].n, 4);
assert.equal(ap.r[K].on, false, 'four is not five');
ap = confirmGuess(ap, K, 20, meta);
assert.equal(ap.r[K].on, true, 'five in a row promotes');
assert.deepEqual(activeRules(ap).map(([k]) => k), [K]);

// A changed amount starts the count again: only a constant number may auto-write.
let b = {};
for (let i = 0; i < 4; i++) b = confirmGuess(b, K, 20, meta);
b = confirmGuess(b, K, 25, meta);
assert.equal(b.r[K].n, 1);
assert.equal(b.r[K].on, false);
// "Not today" breaks the run too.
b = skipGuess(confirmGuess(b, K, 25, meta), K);
assert.equal(b.r[K].n, 0);

// Nothing fires before the usual time; it fires after it.
assert.equal(firesToday(ap.r[K], '2026-12-16', 8 * 60 + 59), false, 'before the usual time');
assert.equal(firesToday(ap.r[K], '2026-12-16', 9 * 60), true);

// One undo: still on, but not again today. Two inside 14 days: demoted.
ap = recordUndo(ap, K, '2026-12-16');
assert.equal(ap.r[K].on, true);
assert.equal(firesToday(ap.r[K], '2026-12-16', 12 * 60), false, 'an undone day never re-books');
assert.equal(firesToday(ap.r[K], '2026-12-17', 12 * 60), true);
const twice = recordUndo(ap, K, '2026-12-20');
assert.equal(twice.r[K].on, false, 'two undos in 14 days demote');
assert.equal(twice.r[K].n, 0);
// Two undos further apart than 14 days do not.
const apart = recordUndo(ap, K, '2027-01-05');
assert.equal(apart.r[K].on, true);
// The same day undone twice (two devices) is one undo.
assert.equal(recordUndo(ap, K, '2026-12-16').r[K].on, true);

// The off switch.
assert.equal(turnOff(ap, K).r[K].on, false);

// No double booking: one id per rule per account day, whatever device or open.
assert.equal(autoId(K, '2026-12-16'), autoId(K, '2026-12-16'));
assert.notEqual(autoId(K, '2026-12-16'), autoId(K, '2026-12-17'), 'midnight starts a new day');
assert.notEqual(autoId(K, '2026-12-16'), autoId('expense:coffee', '2026-12-16'));
assert.ok(autoId('expense:चाय', '2026-12-16').length <= 64, 'fits the ledger id');
assert.match(autoId('expense:चाय', '2026-12-16'), /^auto-[0-9a-z]+-2026-12-16$/);

// The log: one line per ref per day, pruned past 14 days.
let L = logAction({}, { d: '2026-12-01', k: 'money', ref: 'a', t: 'x' }, '2026-12-01');
L = logAction(L, { d: '2026-12-16', k: 'money', ref: 'b', t: 'y' }, '2026-12-16');
L = logAction(L, { d: '2026-12-16', k: 'money', ref: 'b', t: 'y2' }, '2026-12-16');
assert.deepEqual(L.log.map((x) => x.t), ['y2'], 'old line pruned, same ref replaced');
// Removed anywhere counts: a line whose row is gone.
assert.deepEqual(goneMoney(L, new Set(['a'])).map((x) => x.ref), ['b']);
assert.deepEqual(goneMoney(L, new Set(['b'])), []);
// Undone days stay undone, then age out.
const F = forget(L, 'b', '2026-12-16');
assert.equal(F.log.length, 0);
assert.equal(blocked(F, 'b', '2026-12-16'), true);
assert.equal(blocked(F, 'b', '2026-12-15'), false);
assert.equal(blocked(prune(F, '2027-01-10'), 'b', '2026-12-16'), false, 'pruned after 14 days');

// Bills: promoted from history, kept in step, never back on after the off switch.
const B = 'bill:tv';
let d = syncDerived({}, B, true, { label: 'Streaming' });
assert.equal(d.r[B].on, true);
assert.equal(syncDerived(d, B, false).r[B], undefined, 'history no longer holds: back to plain');
const offB = turnOff(d, B);
assert.equal(syncDerived(offB, B, true).r[B].on, false, 'switched off stays off');
// Removing a booked bill demotes it at once and keeps the month for the count.
const und = undoRule(d, { rule: B, ref: 'sub-tv-2026-12', d: '2026-12-16' });
assert.equal(und.r[B].on, false);
assert.equal(und.r[B].undone, '2026-12');
assert.equal(syncDerived(und, B, false).r[B].undone, '2026-12', 'the month survives the sync');
assert.equal(syncDerived(und, B, true).r[B].on, true, 'five fresh months later it may promote again');
// A counted rule's undo goes through recordUndo; a recurring row (no rule state) changes nothing.
assert.equal(undoRule(ap, { rule: K, d: '2026-12-20', ref: 'x' }).r[K].on, false, 'second undo demotes');
assert.deepEqual(undoRule({}, { rule: 'rec:rent', d: '2026-12-16', ref: 'rec-rent-2026-12' }).r, {});

console.log('autopilot.test.mjs: all passed');
