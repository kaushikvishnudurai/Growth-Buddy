// node scripts/nudges.test.mjs
import assert from 'node:assert/strict';
import {
  usualSleep,
  sleepFromHours,
  lastNightGuess,
  sleepToConfirm,
  alarmWake,
  repeatExpense,
  usualReminderTime,
  stepsTarget,
  focusMinutesTarget,
  suggestHealthLink,
  suggestStepsGoal,
  renameSteps,
} from './nudges.js';

// usualSleep: median across midnight, 3 nights minimum, today and >14 days ignored.
assert.equal(usualSleep({}, '2026-10-11'), null);
assert.equal(
  usualSleep(
    {
      '2026-10-10': { bedtime: '23:00', wakeTime: '07:00' },
      '2026-10-09': { bedtime: '23:30', wakeTime: '07:00' },
    },
    '2026-10-11'
  ),
  null
);
assert.deepEqual(
  usualSleep(
    {
      '2026-10-11': { bedtime: '03:00', wakeTime: '11:00' }, // today: not history
      '2026-10-10': { bedtime: '23:30', wakeTime: '06:50' },
      '2026-10-09': { bedtime: '00:30', wakeTime: '07:10' },
      '2026-10-08': { bedtime: '00:00', wakeTime: '07:00' },
      '2026-09-01': { bedtime: '20:00', wakeTime: '04:00' }, // too old
    },
    '2026-10-11'
  ),
  { bedtime: '00:00', wakeTime: '07:00' }
);

// lastNightGuess: phone wins, then usual (3 nights), then last night (1-3 days old).
const night3 = {
  '2026-10-10': { bedtime: '23:30', wakeTime: '06:50', quality: 'good' },
  '2026-10-09': { bedtime: '00:30', wakeTime: '07:10' },
  '2026-10-08': { bedtime: '00:00', wakeTime: '07:00' },
};
assert.deepEqual(lastNightGuess(night3, '2026-10-11', { bedtime: '23:10', wakeTime: '06:45', minutes: 455 }), {
  bedtime: '23:10',
  wakeTime: '06:45',
  quality: 'good',
  source: 'phone',
});
assert.deepEqual(lastNightGuess(night3, '2026-10-11'), {
  bedtime: '00:00',
  wakeTime: '07:00',
  quality: 'good',
  source: 'usual',
});
assert.deepEqual(lastNightGuess({ '2026-10-10': { bedtime: '22:45:00', wakeTime: '06:30:00' } }, '2026-10-11'), {
  bedtime: '22:45',
  wakeTime: '06:30',
  quality: 'okay',
  source: 'last',
});
assert.equal(lastNightGuess({ '2026-10-06': { bedtime: '23:00', wakeTime: '07:00' } }, '2026-10-11'), null);
// Yesterday's phone night (app left open past midnight) is not offered as last night.
assert.equal(lastNightGuess({}, '2026-10-11', { bedtime: '23:10', wakeTime: '06:45', date: '2026-10-10' }), null);
assert.equal(lastNightGuess({}, '2026-10-11', { bedtime: '23:10', wakeTime: '06:45', date: '2026-10-11' }).source, 'phone');
assert.equal(lastNightGuess({}, '2026-10-11'), null);
assert.equal(lastNightGuess(undefined, '2026-10-11', null), null);

// The dismissed alarm sets the wake time over the phone's, the usual and the last night.
const phone = { bedtime: '23:10', wakeTime: '06:45', date: '2026-10-11' };
assert.deepEqual(lastNightGuess(night3, '2026-10-11', { ...phone, alarmWake: '06:32' }), {
  bedtime: '23:10',
  wakeTime: '06:32',
  quality: 'good',
  source: 'alarm',
});
assert.deepEqual(lastNightGuess(night3, '2026-10-11', { alarmWake: '06:32' }), {
  bedtime: '00:00',
  wakeTime: '06:32',
  quality: 'good',
  source: 'alarm',
});
// Nothing else known: 8 hours before the alarm.
assert.deepEqual(lastNightGuess({}, '2026-10-11', { alarmWake: '06:30' }), {
  bedtime: '22:30',
  wakeTime: '06:30',
  quality: 'okay',
  source: 'alarm',
});
// An alarm night has already ended: offered at once, not held until the usual wake time.
assert.equal(sleepToConfirm(night3, '2026-10-11', new Date(2026, 9, 11, 6, 35), { alarmWake: '06:32' }).source, 'alarm');
assert.equal(sleepToConfirm(night3, '2026-10-11', new Date(2026, 9, 11, 6, 35), null), null);

// alarmWake: the earliest morning reminder ticked Done close to its time.
const pressed = (h, m) => new Date(2026, 9, 11, h, m).toISOString();
const rem = (time, iso) => ({ time, doneTimes: iso ? { '2026-10-11': iso } : {} });
assert.equal(alarmWake([rem('06:30', pressed(6, 34))], '2026-10-11'), '06:34');
assert.equal(alarmWake([rem('06:30', pressed(6, 34)), rem('06:00', pressed(6, 5))], '2026-10-11'), '06:05');
assert.equal(alarmWake([rem('06:30', pressed(9, 0))], '2026-10-11'), null); // ticked later: a chore, not an alarm
assert.equal(alarmWake([rem('06:30', pressed(6, 15))], '2026-10-11'), null); // ticked well before it rang
assert.equal(alarmWake([rem('13:00', pressed(13, 1))], '2026-10-11'), null); // not a morning time
assert.equal(alarmWake([rem('06:30', null)], '2026-10-11'), null);
assert.equal(alarmWake([{ time: '06:30', doneTimes: { '2026-10-10': pressed(6, 31) } }], '2026-10-11'), null);
assert.equal(alarmWake(undefined, '2026-10-11'), null);

// sleepFromHours (FRC-2): "slept 7h" ends on the logged wake, keeps its quality and note.
assert.deepEqual(sleepFromHours(7, null, { bedtime: '23:00', wakeTime: '06:30', quality: 'good', note: 'n' }, null), {
  bedtime: '23:30',
  wakeTime: '06:30',
  quality: 'good',
  note: 'n',
});
assert.deepEqual(sleepFromHours(7.5, 'ok', null, { bedtime: '23:00', wakeTime: '06:45' }), {
  bedtime: '23:15',
  wakeTime: '06:45',
  quality: 'okay',
  note: '',
});
assert.deepEqual(sleepFromHours(8, null, null, null), { bedtime: '23:00', wakeTime: '07:00', quality: null, note: '' });
assert.equal(sleepFromHours(7, 'poor', null, null).quality, 'low');
assert.equal(sleepFromHours(7, null, { wakeTime: '07:15:00' }, null).wakeTime, '07:15', 'API LocalTime');

// repeatExpense: 4+ days, near the usual time, not already logged today.
const at = (date, h, m = 0) => new Date(date + 'T00:00:00').getTime() + (h * 60 + m) * 60000;
const coffee = ['2026-10-10', '2026-10-09', '2026-10-08', '2026-10-06'].map((d, i) => ({
  date: d,
  amount: i === 0 ? 130 : 120,
  note: i === 0 ? 'Coffee ' : 'coffee',
  category: 'food',
  accountId: i === 0 ? 'acc-1' : 'acc-2',
  createdAt: at(d, 9, 10),
}));
const nine = new Date('2026-10-11T09:30:00');
assert.deepEqual(repeatExpense(coffee, '2026-10-11', nine), {
  note: 'Coffee',
  amount: 120,
  category: 'food',
  accountId: 'acc-1',
  at: 9 * 60 + 10,
});
assert.equal(
  repeatExpense(coffee, '2026-10-11', new Date('2026-10-11T15:00:00')),
  null,
  'wrong time of day'
);
assert.equal(repeatExpense(coffee.slice(1), '2026-10-11', nine), null, 'three days is not a habit');
assert.equal(
  repeatExpense(
    coffee.concat({ date: '2026-10-11', amount: 120, note: 'COFFEE' }),
    '2026-10-11',
    nine
  ),
  null,
  'already logged today'
);
assert.equal(
  repeatExpense(
    coffee.map((e) => ({ ...e, createdAt: undefined })),
    '2026-10-11',
    nine
  ),
  null,
  'no times, so "around now" is unknowable'
);

// usualReminderTime: the most frequent, twice at least.
assert.equal(usualReminderTime([{ time: '09:00:00' }]), null);
assert.equal(
  usualReminderTime([{ time: '09:00:00' }, { time: '18:30' }, { time: '09:00' }, { time: null }]),
  '09:00'
);

// stepsTarget
assert.equal(stepsTarget('Walk 8k steps'), 8000);
assert.equal(stepsTarget('10,000 steps'), 10000);
assert.equal(stepsTarget('Walk 6500'), 6500);
assert.equal(stepsTarget('Walking'), null);
assert.equal(stepsTarget('Walk 30 min'), null);

// focusMinutesTarget
assert.equal(focusMinutesTarget('Read 20 min'), null);
assert.equal(focusMinutesTarget('Deep work 2h'), 120);
assert.equal(focusMinutesTarget('Focus 45 min'), 45);
assert.equal(focusMinutesTarget('Pomodoro'), 25);

// suggestHealthLink: the form's guess at what a habit's name means.
assert.deepEqual(suggestHealthLink('Sleep well'), { link: 'sleep', target: 7 });
assert.deepEqual(suggestHealthLink('Sleep 8h'), { link: 'sleep', target: 8 });
assert.deepEqual(suggestHealthLink('Walk 10k steps'), { link: 'steps', target: 10000 });
assert.deepEqual(suggestHealthLink('Evening walk'), { link: 'steps', target: 8000 });
assert.deepEqual(suggestHealthLink('Run 5 km'), { link: 'distance', target: 5 });
assert.deepEqual(suggestHealthLink('Gym 45 min'), { link: 'workout', target: 45 });
assert.deepEqual(suggestHealthLink('Take the stairs'), { link: 'floors', target: 10 });
assert.equal(suggestHealthLink('Meditate'), null);
assert.equal(suggestHealthLink('Read 20 min'), null);

// A step target from the user's own week, up or down; never from a thin one.
assert.deepEqual(suggestStepsGoal([6400, 6100, 7000, 5200, 6600, null, null], 10000), { usual: 6400, target: 6500, current: 10000 });
assert.equal(suggestStepsGoal([12000, 12400, 11800, 12100, 13000, 12200, 11900], 8000).target, 12000);
assert.equal(suggestStepsGoal([6400, 6100, 7000, 5200, null, null, null], 10000), null, 'four days');
assert.equal(suggestStepsGoal([7600, 7600, 7600, 7600, 7600], 8000), null, 'close enough');
assert.equal(suggestStepsGoal([200, 200, 200, 200, 200], 8000).target, 1000);
assert.equal(renameSteps('Walk 8k steps', 6500), 'Walk 6,500 steps');
assert.equal(renameSteps('10,000 steps', 6500), '6,500 steps');
assert.equal(renameSteps('Evening walk', 6500), 'Evening walk');
assert.equal(stepsTarget(renameSteps('Walk 8k steps', 6500)), 6500, 'the new name reads back as the new target');

console.log('nudges: ok');
