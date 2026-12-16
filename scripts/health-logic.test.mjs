// node scripts/health-logic.test.mjs — how a day's health value is built from
// phone + hand-typed readings, the form's limits, and the sleep band.
import assert from 'node:assert/strict';
import {
  dayValue,
  series,
  latestValue,
  readingError,
  habitReadingPlan,
  nightOnBand,
  nights,
  addDays,
  lastDays,
  durationLabel,
  entriesFor,
  resolveHealthLayout,
  moveHealthMetric,
  moveHealthSection,
  healthInsights,
  HEALTH_TYPES,
  HEALTH_METRICS,
  catchUpTicks,
} from './health-logic.js';

const R = (type, value, day, source = 'manual', extra = {}) => ({ id: Math.random().toString(36), type, value, day, source, ...extra });

// Sum metrics: the phone's total plus what was typed in (what the phone missed).
const rs = [R('steps', 6000, '2026-10-11', 'phone'), R('steps', 2500, '2026-10-11'), R('steps', 900, '2026-10-10')];
assert.deepEqual(dayValue(rs, 'steps', '2026-10-11'), { value: 8500, phone: true, manual: true });
assert.equal(dayValue(rs, 'steps', '2026-10-09'), null);
// Two phone rows for one day (syncs raced): counted once, not twice.
assert.equal(dayValue([...rs, R('steps', 6100, '2026-10-11', 'phone')], 'steps', '2026-10-11').value, 8600);
assert.equal(dayValue(rs, 'nope', '2026-10-11'), null);

// Latest metrics: the newest reading of the day wins, whoever wrote it.
const w = [
  R('weight', 71.24, '2026-10-11', 'phone', { measuredAt: '2026-10-11T06:00:00Z' }),
  R('weight', 70.9, '2026-10-11', 'manual', { measuredAt: '2026-10-11T08:00:00Z' }),
];
assert.deepEqual(dayValue(w, 'weight', '2026-10-11'), { value: 70.9, phone: false, manual: true });
const bp = [R('bloodPressure', 121, '2026-10-11', 'manual', { value2: 79, measuredAt: '2026-10-11T07:00:00Z' })];
assert.equal(dayValue(bp, 'bloodPressure', '2026-10-11').value2, 79);

// Series: oldest first, gaps null.
assert.deepEqual(
  series(rs, 'steps', '2026-10-11', 3).map((p) => p.value),
  [null, 900, 8500]
);
assert.equal(latestValue(w, 'weight', '2026-10-20').day, '2026-10-11');
assert.equal(latestValue(w, 'weight', '2026-10-20', 5), null);
assert.equal(entriesFor(rs, 'steps')[0].day, '2026-10-11');

// Days: across a month end and a DST change.
assert.equal(addDays('2026-10-31', 1), '2026-11-01');
assert.equal(addDays('2026-03-01', -1), '2026-02-28');
assert.deepEqual(lastDays('2026-10-02', 3), ['2026-09-30', '2026-10-01', '2026-10-02']);

// Form limits mirror the server.
assert.equal(readingError('steps', '8000'), null);
assert.match(readingError('steps', ''), /number/);
assert.match(readingError('steps', '0'), /1 to 100,000/);
assert.match(readingError('bloodPressure', '120'), /both/);
assert.match(readingError('bloodPressure', '80', '120'), /higher/);
assert.equal(readingError('bloodPressure', '120', '80'), null);
assert.match(readingError('', '1'), /Pick/);

// Sleep band: minutes after 18:00, across midnight.
assert.deepEqual(
  (({ from, to, minutes }) => ({ from, to, minutes }))(nightOnBand({ bedtime: '23:10', wakeTime: '06:50' })),
  { from: 310, to: 770, minutes: 460 }
);
// Asleep before 18:00 (a nap-day shift worker) still lands on the band.
assert.equal(nightOnBand({ bedtime: '17:00', wakeTime: '01:00' }).minutes, 480);
// ...and draws a bar: from the band's top, not wrapped past its end (from 1380 > to 1080).
assert.deepEqual(
  (({ from, to }) => ({ from, to }))(nightOnBand({ bedtime: '17:00', wakeTime: '01:00' })),
  { from: 0, to: 420 }
);
assert.deepEqual(
  (({ from, to }) => ({ from, to }))(nightOnBand({ bedtime: '13:00', wakeTime: '20:00' })),
  { from: 0, to: 120 }
);
// Woke after noon: clipped to the band's end, duration kept.
const late = nightOnBand({ bedtime: '03:00', wakeTime: '13:00' });
assert.equal(late.to, 1080);
assert.equal(late.minutes, 600);
assert.equal(nightOnBand({ bedtime: '', wakeTime: '07:00' }), null);
assert.equal(nightOnBand(null), null);
assert.deepEqual(
  nights({ '2026-10-11': { bedtime: '23:00', wakeTime: '07:00' } }, '2026-10-11', 2).map((n) => !!n.night),
  [false, true]
);
assert.equal(durationLabel(460), '7h 40m');
assert.equal(durationLabel(45), '45m');

// ---- layout: saved order kept, junk dropped, new things appended and shown ----
{
  const L = resolveHealthLayout({ sections: [{ id: 'ledger' }, { id: 'nope' }, { id: 'ledger' }, { id: 'sleep', on: false }], metrics: [{ type: 'weight' }, { type: 'steps', on: false }] });
  assert.deepEqual(L.sections, [{ id: 'ledger', on: true }, { id: 'sleep', on: false }, { id: 'insights', on: true }]);
  assert.equal(L.metrics.length, HEALTH_TYPES.length);
  assert.deepEqual(L.metrics.slice(0, 2), [{ type: 'weight', on: true }, { type: 'steps', on: false }]);
  assert.deepEqual(resolveHealthLayout(null).sections.map((x) => x.id), ['insights', 'sleep', 'ledger']);
  assert.deepEqual(resolveHealthLayout('junk').metrics.map((x) => x.type), HEALTH_TYPES);
  // Moving a metric swaps it with the next one in its own group, skipping other groups' rows.
  const D = resolveHealthLayout(null);
  const moved = moveHealthMetric(D, 'distance', -1);
  const activity = moved.metrics.filter((m) => HEALTH_METRICS[m.type].group === 'activity').map((m) => m.type);
  assert.deepEqual(activity.slice(0, 2), ['distance', 'steps']);
  assert.equal(moveHealthMetric(D, 'steps', -1), null, 'first in its group cannot go up');
  const W = { ...D, metrics: [{ type: 'weight', on: true }, ...D.metrics.filter((m) => m.type !== 'weight')] };
  assert.equal(moveHealthMetric(W, 'weight', -1), null);
  assert.equal(moveHealthMetric(W, 'bodyFat', -1).metrics[0].type, 'bodyFat', 'swaps across an other-group row');
  assert.deepEqual(moveHealthSection(D, 'ledger', -1).sections.map((x) => x.id), ['insights', 'ledger', 'sleep']);
  assert.equal(moveHealthSection(D, 'insights', -1), null);
}

// ---- insights: the user against themselves, only with enough days ----
{
  const T = '2026-10-11';
  const day = (n) => addDays(T, -n);
  const rs2 = [];
  for (let n = 1; n <= 7; n++) rs2.push(R('steps', 9000, day(n), 'phone'));
  for (let n = 8; n <= 14; n++) rs2.push(R('steps', 6000, day(n), 'phone'));
  for (let n = 0; n < 7; n++) rs2.push(R('restingHeartRate', 66, day(n), 'phone'));
  for (let n = 7; n < 37; n++) rs2.push(R('restingHeartRate', 60, day(n), 'phone'));
  for (let n = 27; n >= 0; n -= 3) rs2.push(R('weight', 78 - (27 - n) * 0.05, day(n)));
  for (let n = 0; n < 4; n++) rs2.push(R('bloodPressure', 132, day(n * 3), 'manual', { value2: 84 }));
  const sleep = {};
  for (let n = 0; n < 14; n++) sleep[day(n)] = n % 2 ? { bedtime: '23:00', wakeTime: '07:00' } : { bedtime: '23:30', wakeTime: '06:30' };
  const all = healthInsights(rs2, sleep, T, { max: 10 });
  const ids = all.map((x) => x.id);
  assert.ok(ids.includes('steps-week') && ids.includes('rhr-usual') && ids.includes('weight-trend') && ids.includes('bp-average'));
  const steps = all.find((x) => x.id === 'steps-week');
  assert.equal(steps.tone, 'good');
  assert.match(steps.text, /9000 steps a day.*50% more.*6000/);
  assert.equal(all.find((x) => x.id === 'rhr-usual').tone, 'watch');
  assert.match(all.find((x) => x.id === 'weight-trend').text, /^Down 1\.\d kg in 4 weeks/);
  assert.match(all.find((x) => x.id === 'bp-average').text, /both numbers are at or above 130\/80/);
  // 126/81: high on the bottom number alone, and it says so.
  const bp = [0, 3, 6].map((n) => R('bloodPressure', 126, day(n), 'manual', { value2: 81 }));
  const one = healthInsights(bp, {}, T).find((x) => x.id === 'bp-average');
  assert.equal(one.title, 'Blood pressure averages 126/81');
  assert.match(one.text, /the bottom number is 80 or more/);
  // Watch items lead, and the list is capped.
  assert.equal(all[0].tone, 'watch');
  assert.equal(healthInsights(rs2, sleep, T).length, 5);
  assert.equal(healthInsights(rs2, sleep, T, { max: 3 }).length, 3);
  // A hidden metric says nothing.
  assert.ok(!healthInsights(rs2, sleep, T, { max: 10, shown: (t) => t !== 'bloodPressure' }).some((x) => x.metric === 'bloodPressure'));
  // Too little data: nothing.
  assert.deepEqual(healthInsights([R('steps', 9000, day(1))], {}, T), []);
  // No emoji, ever.
  assert.ok(all.every((x) => !/\p{Extended_Pictographic}/u.test(x.title + x.text)));
  // Steps and sleep: needs 3+ nights each side of the median, then says the gap.
  const rs3 = [], sl3 = {};
  for (let n = 1; n <= 10; n++) {
    rs3.push(R('steps', n % 2 ? 11000 : 4000, day(n), 'phone'));
    sl3[day(n - 1)] = n % 2 ? { bedtime: '22:30', wakeTime: '07:00' } : { bedtime: '23:30', wakeTime: '06:30' };
  }
  const ss = healthInsights(rs3, sl3, T, { max: 10 }).find((x) => x.id === 'steps-sleep');
  assert.ok(ss, 'steps-sleep insight');
  assert.match(ss.text, /longer/);

  // Sleep on its own: the week's average against 7 hours and the two weeks before.
  // A sleep row has no metric (it opens no ledger history).
  const sl4 = {};
  for (let n = 0; n < 7; n++) sl4[day(n)] = { bedtime: '00:30', wakeTime: '06:00' }; // 5h 30m
  for (let n = 7; n < 21; n++) sl4[day(n)] = { bedtime: '23:00', wakeTime: '06:30' }; // 7h 30m
  const avg = healthInsights([], sl4, T, { max: 10 }).find((x) => x.id === 'sleep-average');
  assert.equal(avg.metric, null);
  assert.equal(avg.tone, 'watch');
  assert.equal(avg.title, 'Averaging 5h 30m of sleep');
  assert.match(avg.text, /Under the 7 hours.*7 nights under 6 hours\. 2h 00m less a night than the two weeks before\./);
  const okSleep = {};
  for (let n = 0; n < 5; n++) okSleep[day(n)] = { bedtime: '22:45', wakeTime: '06:15' };
  const ok = healthInsights([], okSleep, T, { max: 10 });
  assert.equal(ok.find((x) => x.id === 'sleep-average').tone, 'good');
  // Bedtime: steady within half an hour, or wandering by an hour or more.
  const steady = ok.find((x) => x.id === 'sleep-bedtime');
  assert.equal(steady.title, 'A steady bedtime');
  assert.match(steady.text, /around 22:45/);
  const wander = {};
  ['21:00', '01:30', '22:00', '02:00', '21:30', '00:30'].forEach((b, n) => (wander[day(n)] = { bedtime: b, wakeTime: '07:00' }));
  const bed = healthInsights([], wander, T, { max: 10, clock: (t) => '[' + t + ']' }).find((x) => x.id === 'sleep-bedtime');
  assert.equal(bed.title, 'Bedtime moves around');
  assert.match(bed.text, /^Around \[\d\d:\d\d\] on average/);
  // Too few nights: nothing about sleep.
  assert.ok(!healthInsights([], { [day(0)]: { bedtime: '23:00', wakeTime: '07:00' } }, T, { max: 10 }).some((x) => x.id.startsWith('sleep-')));

  // A level week of steps says so, instead of nothing.
  const level = [];
  for (let n = 1; n <= 14; n++) level.push(R('steps', 7000 + (n % 2) * 200, day(n), 'phone'));
  const lv = healthInsights(level, {}, T, { max: 10 }).find((x) => x.id === 'steps-week');
  assert.equal(lv.title, 'A steady week on your feet');
  // Weekdays: Saturdays far above Mondays over 4 weeks.
  const wk = [];
  for (let n = 1; n <= 28; n++) {
    const dow = new Date(day(n) + 'T12:00:00').getDay();
    wk.push(R('steps', dow === 6 ? 14000 : dow === 1 ? 3000 : 7000, day(n), 'phone'));
  }
  const wd = healthInsights(wk, {}, T, { max: 10 }).find((x) => x.id === 'steps-weekday');
  assert.equal(wd.title, 'Saturdays are your most active');
  assert.match(wd.text, /14000 steps on Saturdays against 3000 on Mondays/);
  // Weight that barely moves over 2+ weeks is "holding steady".
  const wt = [0, 5, 10, 15, 20].map((n) => R('weight', 72 + (n % 2) * 0.2, day(n)));
  assert.equal(healthInsights(wt, {}, T, { max: 10 }).find((x) => x.id === 'weight-trend').title, 'Weight is holding steady');
  // A swing in between is not "steady", even when the ends match.
  const swing = [0, 5, 10, 15, 20].map((n, i) => R('weight', [70.3, 75, 74.5, 72, 70][i], day(n)));
  assert.ok(!healthInsights(swing, {}, T, { max: 10 }).some((x) => x.id === 'weight-trend'));
  // Still no emoji anywhere.
  assert.ok([avg, steady, bed, lv, wd].every((x) => !/\p{Extended_Pictographic}/u.test(x.title + x.text)));
}

// A linked habit's typed total becomes one hand row holding only what the day lacks.
{
  const N = 'From habit Walk';
  const phone = { id: 'p', type: 'steps', day: '2026-11-10', value: 5000, source: 'phone' };
  const own = { id: 'h', type: 'steps', day: '2026-11-10', value: 3000, source: 'manual', note: N };
  assert.deepEqual(habitReadingPlan([], 'steps', '2026-11-10', 8000, N), { op: 'create', value: 8000 });
  assert.deepEqual(habitReadingPlan([phone], 'steps', '2026-11-10', 8000, N), { op: 'create', value: 3000 });
  // The phone's own count typed back in: nothing to add.
  assert.deepEqual(habitReadingPlan([phone], 'steps', '2026-11-10', 5000, N), { op: 'none' });
  // Re-saved: the same row moves, never a second one (sums would double).
  assert.deepEqual(habitReadingPlan([phone, own], 'steps', '2026-11-10', 9000, N), { op: 'update', id: 'h', value: 4000, note: N });
  assert.deepEqual(habitReadingPlan([phone, own], 'steps', '2026-11-10', 8000, N), { op: 'none' });
  // Lowered under the rest of the day, or cleared: the habit's row goes.
  assert.deepEqual(habitReadingPlan([phone, own], 'steps', '2026-11-10', 4000, N), { op: 'delete', id: 'h' });
  assert.deepEqual(habitReadingPlan([own], 'steps', '2026-11-10', null, N), { op: 'delete', id: 'h' });
  // Another day's or another note's rows are not its own.
  assert.deepEqual(habitReadingPlan([{ ...own, note: 'treadmill' }], 'steps', '2026-11-10', 8000, N), { op: 'create', value: 5000 });
  // Renamed habit: its old row moves to the new name, never a second row.
  assert.deepEqual(habitReadingPlan([phone, { ...own, note: 'From habit Morning walk' }], 'steps', '2026-11-10', 8000, N), { op: 'update', id: 'h', value: 3000, note: N });
  // Above the metric's ceiling: the stored row is already the capped value, so nothing to send.
  assert.deepEqual(habitReadingPlan([{ ...own, value: 100000 }], 'steps', '2026-11-10', 150000, N), { op: 'none' });
  assert.deepEqual(habitReadingPlan([{ ...own, day: '2026-11-09' }], 'steps', '2026-11-10', 8000, N), { op: 'create', value: 8000 });
  assert.deepEqual(habitReadingPlan([], 'distance', '2026-11-10', 5.25, N), { op: 'create', value: 5.3 });
}

// catchUpTicks: a day the phone met the target while the app stayed closed.
{
  const today = '2026-12-16';
  const walk = { id: 'w', name: 'Walk', healthLink: 'steps', healthTarget: 8000, cadence: 'daily' };
  const steps = { '2026-12-13': 9100, '2026-12-14': 7000, '2026-12-15': 8000, '2026-12-08': 12000, [today]: 9999 };
  const valueOf = (link, day) => (link === 'steps' ? (steps[day] ?? null) : null);
  const history = { w: { since: '2026-12-01', days: [{ date: '2026-12-15', done: true }] } };
  const run = (over = {}) => catchUpTicks({ habits: [walk], history, today, valueOf, ...over }).map((x) => x.day);
  // Met on day -3, not ticked, not undone: ticked. Day -2 missed the target, -1 already done,
  // today is autoTickHabit's, and -8 is past the 7 days the server accepts.
  assert.deepEqual(run(), ['2026-12-13']);
  assert.deepEqual(run({ blocked: (id, day) => id === 'w' && day === '2026-12-13' }), [], 'an undone day stays undone');
  assert.deepEqual(run({ history: { w: { since: '2026-12-14', days: [] } } }), ['2026-12-15'], 'not before the habit existed');
  assert.deepEqual(run({ history: {} }), [], 'no history read: no guess');
  assert.deepEqual(run({ habits: [{ ...walk, cadence: 'weekly' }] }), [], 'a weekly habit is not ticked per day');
  assert.deepEqual(run({ habits: [{ ...walk, active: false }] }), []);
  assert.deepEqual(run({ habits: [{ ...walk, healthTarget: null }] }), [], 'no target, nothing to meet');
  // A row not done is a tick the user took back (or a freeze): never re-ticked.
  assert.deepEqual(run({ history: { w: { since: '2026-12-01', days: [{ date: '2026-12-13', done: false }] } } }), ['2026-12-15']);
}

console.log('health-logic: ok');
