/* =====================================================================
   Growth Buddy — Dashboard (Home) screen
   ===================================================================== */
import {
  h,
  Card,
  Icon,
  Check,
  plural,
  openOverlay,
  formatTime as sharedFormatTime,
  thinkingLabel,
  Thinking,
  refreshIcons,
  rovingGroup,
} from './gb-kit.js';
import { MoneyHomeCard } from './money-home.js';
import { normalizeMoney, billsDue } from './money-core.js';
import { toast } from './toast.js';
import { OutlookCard } from './outlook-card.js';
/* outlook.js drags the whole Insights engine (insights.js) with it, ~20 kB of the
   boot chunk. It loads beside wave 1 instead: app.js loadData awaits
   loadOutlook() with the five boot calls, so it is here by Home's first render. */
let outlook = null;
export const loadOutlook = () => import('./outlook.js').then((m) => (outlook = m.outlook));
import { CacheStorage } from './cache-storage.js';
import { occursOn } from './recurrence.js';
import { TAGS, toMin, DayRuler, validRoutine, routineBlocks } from './day-line.js';
import {
  HOME_WIDGETS,
  resolveHomeLayout,
  sortHabitsForHome,
  habitDue,
  homeGoals,
  topStreaks,
  taskWhen,
  localDayKey,
  tasksForToday,
  getAccountZone,
  accountToday,
  accountMinutes,
} from './home-order.js';
import { suggestReminderTime } from './habit-stats.js';
import { waterFish, bubbleRise } from './water-fish.js';
import { sleepToConfirm } from './nudges.js';
import { pickOneThing } from './one-thing.js';
import { dateKey } from './dates.js'; // not todayKey: Home's today is the account's (todayKey below)
import { fmtDate, fmtNumber } from './i18n.js';
import {
  groupBySlot,
  mealSlotForHour,
  DRINKS,
  effectiveMl,
  suggestWaterGoalMl,
  dayMicros,
} from './nutrition.js';

/* Today in the ACCOUNT's timezone, as app.js todayKey() and the server see it:
   the device's day made a one-tap sleep or mood look like it did nothing when
   the two zones differ. app.js render() sets it (home-order.js setAccountZone). */
const todayKey = () => accountToday();
// The account's day of an instant, to compare with todayKey(); localDayKey is the device's.
const accountDayOf = (d) => accountToday(d);

const ONBOARD_KEY = 'gb.onboardDismissed';

/* Reduced motion jumps straight there. */
const calmScroll = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

/* The checklist's "tick a habit" step: bring the first unticked habit's check
   into view and onto the keyboard. */
function focusFirstHabit() {
  const btn = document.querySelector('.gb-habit-strip .gb-habit-line:not(.is-done) .gb-check');
  if (!btn) return;
  btn.scrollIntoView({ block: 'center', behavior: calmScroll() });
  btn.focus({ preventScroll: true });
}

/* First-run checklist: shown until the basics are set up (or dismissed). Each
   step marks itself done from existing data, so it doubles as live progress. */
function OnboardingCard({
  tasks,
  habits,
  wellness,
  onAddHabit,
  onAddTask,
  onAddTodayTask,
  onAddMood,
  onStarterPack,
  remindersAsk,
  onEnableReminders,
  onOnboardDismiss,
}) {
  if (CacheStorage.getItem(ONBOARD_KEY) === '1') return null;
  const blocked = remindersAsk === 'blocked';
  const hasHabits = (habits || []).length > 0;
  // The step list is fixed for the card's lifetime: a step that came and went
  // made "of 4" read "of 3" a minute later. Each one ticks on its own data, so
  // one action never ticks two.
  const steps = [
    // One tap that sets up most of the rest: habits, reminders and targets for a goal.
    onStarterPack && {
      done: hasHabits,
      label: 'Pick a goal, we set it up',
      hint: 'Sleep, money, fitness, food, focus, water or family meals',
      icon: 'target',
      action: onStarterPack,
    },
    {
      // Ever, not today: longestStreak keeps a tick from an earlier day.
      done: (habits || []).some((hb) => hb.doneToday || Number(hb.longestStreak) > 0),
      label: hasHabits ? 'Tick off your first habit' : 'Add your first habit',
      hint: hasHabits ? 'Tap the circle next to it' : 'Something to do daily',
      icon: 'repeat',
      action: hasHabits ? focusFirstHabit : onAddHabit,
    },
    // Asked here, once there is something to ring, not before the account had
    // anything (it used to be setup's notifications step). Absent where push can't work.
    // Blocked is not done: no reminder can ring. The step says how to undo it;
    // the tap re-asks, and its toast says the same if the browser still refuses.
    remindersAsk && {
      done: remindersAsk === 'done',
      label: blocked ? 'Notifications are blocked' : 'Get reminded on time',
      hint: blocked
        ? 'Allow them for this site in your browser’s settings, then tap here'
        : 'Turn on notifications for your reminders',
      icon: 'bell',
      action: onEnableReminders,
    },
    {
      done: (tasks || []).length > 0,
      label: 'Add a task for today',
      hint: 'One thing to get done',
      icon: 'list-todo',
      // Due today, as the step says (NEW-5); the generic Add opens blank.
      action: onAddTodayTask || onAddTask,
    },
    {
      // Ever, not today: a today-only check re-opened the checklist every morning.
      done: !!(wellness && wellness.moodByDate && Object.keys(wellness.moodByDate).length),
      label: 'Log how you feel',
      hint: 'A quick mood check-in',
      icon: 'smile-plus',
      action: onAddMood,
    },
  ].filter(Boolean);
  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) {
    CacheStorage.setItem(ONBOARD_KEY, '1'); // all set — don't show again
    if (onOnboardDismiss) onOnboardDismiss();
    return null;
  }
  return Card({
    className: 'gb-onboard',
    children: [
      h(
        'div',
        { class: 'gb-onboard-head' },
        h(
          'div',
          null,
          h('div', { class: 'gb-onboard-kicker' }, 'Getting started'),
          h(
            'h2',
            { class: 'gb-onboard-title' },
            doneCount
              ? doneCount + ' of ' + steps.length + ' done'
              : 'Set up in ' + steps.length + ' quick steps'
          )
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'gb-onboard-dismiss',
            'aria-label': 'Dismiss',
            onclick: () => {
              CacheStorage.setItem(ONBOARD_KEY, '1');
              // On a fresh account the checklist is the whole Home, so hiding it
              // left a blank screen; ask for a re-render to bring the full Home back.
              if (onOnboardDismiss) onOnboardDismiss({ rerender: true });
              const el = document.querySelector('.gb-onboard');
              if (el) el.closest('.gb-dash-block').style.display = 'none';
            },
          },
          Icon('x', { size: 16, sw: 2.4 })
        )
      ),
      h(
        'div',
        { class: 'gb-onboard-steps' },
        // Only what's left: three ticked rows took half a phone screen to say "done".
        ...steps
          .filter((s) => !s.done)
          .map((s) =>
            h(
              'button',
              {
                type: 'button',
                class: 'gb-onboard-step',
                onclick: s.action,
              },
              h(
                'span',
                { class: 'gb-onboard-step-ic' },
                Icon(s.icon, { size: 16, sw: 2.4 })
              ),
              h(
                'span',
                { class: 'gb-onboard-step-tx' },
                h('span', { class: 'gb-onboard-step-l' }, s.label),
                h('span', { class: 'gb-onboard-step-h' }, s.hint)
              ),
              Icon('chevron-right', { size: 16, sw: 2.4 })
            )
          )
      ),
    ],
  });
}

const PRIORITY = {
  High: { bg: 'var(--brand-soft)', fg: 'var(--brand-soft-fg)', dot: 'var(--coral-500)' },
  Medium: { bg: 'var(--warning-soft)', fg: 'var(--warning-soft-fg)', dot: 'var(--sun-500)' },
  Low: { bg: 'var(--surface-3)', fg: 'var(--fg2)', dot: 'var(--warm-400)' },
};

function sleepHours(entry) {
  if (!entry || !entry.bedtime || !entry.wakeTime) return null;
  const bed = entry.bedtime.split(':').map(Number);
  const wake = entry.wakeTime.split(':').map(Number);
  if (bed.length < 2 || wake.length < 2) return null;
  let start = bed[0] * 60 + bed[1];
  let end = wake[0] * 60 + wake[1];
  if (end <= start) end += 24 * 60;
  return Math.round(((end - start) / 60) * 10) / 10;
}

function allGoals(sections) {
  return (sections || []).flatMap((section) => section.goals || []);
}

/* A habit's streak as its last seven days, today on the right; filled = inside
   the current run. ponytail: drawn from `streak` + `doneToday` alone (Home has
   no per-day history loaded), so a day before the run reads "not in the streak"
   rather than a confirmed miss. Load /api/habits/history if it must say more. */
function StreakChain({ streak, doneToday, owed, best }) {
  const n = Number(streak) || 0;
  // A reset run with a past one: "0 · best 12", not a bare 0 that reads as no history.
  const was = !n && Number(best) > 0 ? Number(best) : 0;
  const said = n + '-day streak' + (was ? ', best ' + was : '');
  const before = doneToday ? n - 1 : n; // days of the run before today
  const links = [];
  for (let k = 6; k >= 0; k--) {
    const on = k === 0 ? !!doneToday : k <= before;
    links.push(
      h('i', { class: 'gb-chain-link' + (on ? ' is-on' : '') + (k === 0 && !on && owed ? ' is-owed' : '') })
    );
  }
  return h(
    'span',
    { class: 'gb-chain', role: 'img', 'aria-label': said, title: said },
    h('span', { class: 'gb-chain-links', 'aria-hidden': 'true' }, links),
    h('span', { class: 'gb-chain-n', 'aria-hidden': 'true' }, Icon('flame', { size: 12 }), String(n) + (was ? ' · best ' + was : ''))
  );
}

function QuoteCard({ quote }) {
  const text = quote && quote.body ? quote.body : 'Do one small thing today.';
  const author = quote && quote.author ? ' - ' + quote.author : '';
  return Card({
    className: 'gb-quote-card',
    children: [
      h(
        'div',
        { class: 'gb-quote-eyebrow' },
        Icon('quote', { size: 16, color: 'var(--ai)' }),
        'Quote of the day'
      ),
      h('p', { class: 'gb-quote-text' }, '"' + text + '"' + author),
    ],
  });
}

/* What's still open, each chip its own fix (a glass of water, the sleep or the
   mood dialog). It never congratulates and never asks what another card asks
   (`skip`: the one-thing card's kind; sleep, mood and water while the wellness
   row is on Home; mood while Getting started lists it). */
function planChips({ water, wellness, onQuickAddWater, onAddSleep, onAddMood, skip }) {
  const key = todayKey();
  const sleep = wellness && wellness.sleepByDate ? wellness.sleepByDate[key] : null;
  const mood = wellness && wellness.moodByDate ? wellness.moodByDate[key] : null;
  const waterGoal = Math.max(1, (water && water.goalMl) || 2000);
  const waterPct = Math.min(100, Math.round((((water && water.consumedMl) || 0) / waterGoal) * 100));
  const chips = [];
  const skipped = (k) => (skip || []).includes(k);
  if (water && waterPct < 100 && !skipped('water'))
    chips.push({ label: waterPct + '% water', run: onQuickAddWater && (() => onQuickAddWater(250)), aria: 'Log 250 ml of water' });
  if (!sleep && !skipped('sleep')) chips.push({ label: 'Sleep not logged', run: onAddSleep, aria: 'Log last night’s sleep' });
  if (!mood && !skipped('mood')) chips.push({ label: 'Mood not logged', run: onAddMood, aria: 'Log your mood' });
  return chips.map((chip) =>
    chip.run
      ? h('button', { type: 'button', class: 'gb-coach-chip gb-coach-chip--todo', 'aria-label': chip.aria, onclick: () => chip.run() }, chip.label)
      : h('span', { class: 'gb-coach-chip gb-coach-chip--todo' }, chip.label)
  );
}

/* The one thing today (one-thing.js picks it): pinned above the layout, not a
   widget, so saved layouts never see it. One button, the existing handler; the
   render after it succeeds picks the next thing, or drops the card. */
function oneThingFor({ tasks, habits, water, wellness, money, phoneNight, waterUsualHours, autopilot, stepsGoal, features, skipKinds, onReviewed, onReviewChange, onStepsGoal, toggleTask, toggleHabit, onOpenMoney, onConfirmSleep, onAddSleep, onQuickAddWater, onAddMood }) {
  const act = {
    streak: toggleHabit,
    overdue: toggleTask,
    budget: onOpenMoney && (() => onOpenMoney()),
    sleep: onConfirmSleep,
    water: onQuickAddWater,
    mood: onAddMood && (() => onAddMood()),
    review: onReviewed,
    stepsGoal: onStepsGoal && ((s) => onStepsGoal(s, true)),
  };
  const alt = { review: onReviewChange, stepsGoal: onStepsGoal && ((s) => onStepsGoal(s, false)) };
  const one = pickOneThing({ tasks, habits, water, wellness, money, phoneNight, waterUsualHours, autopilot, stepsGoal, features, skipKinds, can: (k) => !!act[k], today: todayKey(), hour: zoneParts(new Date()) / 60 });
  // The sleep guess's times open the sleep dialog: a night that was close but not right.
  return one && { ...one, run: () => act[one.kind](one.arg), edit: one.kind === 'sleep' ? onAddSleep : null, runAlt: one.alt ? () => alt[one.kind](one.arg) : null };
}

function OneThingCard(one) {
  const title =
    one.kind === 'sleep'
      ? 'Slept ' + sharedFormatTime(one.arg.bedtime) + ' to ' + sharedFormatTime(one.arg.wakeTime) + '?'
      : one.title;
  return Card({
    className: 'gb-coach-card',
    // An array: Card spreads it, and a bare node threw and blanked Home.
    children: [
      h(
        'div',
        { class: 'gb-coach-head' },
        h(
          'div',
          null,
          h('div', { class: 'gb-coach-kicker' }, 'One thing today'),
          one.edit
            ? h('button', { type: 'button', class: 'gb-coach-title gb-sleep-guess', onclick: one.edit, 'aria-label': title + ' Edit' }, title)
            : h('div', { class: 'gb-coach-title' }, title),
          h('div', { class: 'gb-coach-why' }, one.why)
        ),
        h(
          'div',
          { class: 'gb-wellness-quick-opts' },
          h('button', { type: 'button', class: 'gb-btn gb-btn--primary gb-btn--compact', onclick: one.run }, one.label),
          one.runAlt
            ? h('button', { type: 'button', class: 'gb-btn gb-btn--ghost gb-btn--compact', onclick: one.runAlt }, one.alt)
            : null
        )
      ),
    ],
  });
}

/* The morning check-in, one tap each: last night as the phone recorded it, or
   the usual night, or the last logged one (sleepToConfirm, nudges.js), and the
   mood scale itself. Each row goes the moment its entry exists; Edit is the full
   sleep dialog for a night that wasn't the guessed one. */
function WellnessQuick({ usual, askMood, onConfirmSleep, onQuickMood, onAddSleep }) {
  const rows = [];
  if (usual) {
    rows.push(
      h(
        'div',
        { class: 'gb-wellness-quick-row' },
        h(
          onAddSleep ? 'button' : 'span',
          onAddSleep ? { type: 'button', class: 'gb-wellness-quick-ask gb-sleep-guess', onclick: onAddSleep } : { class: 'gb-wellness-quick-ask' },
          usual.source === 'phone'
            ? 'Your phone logged ' + sharedFormatTime(usual.bedtime) + ' to ' + sharedFormatTime(usual.wakeTime) + '. Save it?'
            : 'Slept ' + sharedFormatTime(usual.bedtime) + ' to ' + sharedFormatTime(usual.wakeTime) + '?'
        ),
        h(
          'div',
          { class: 'gb-wellness-quick-opts' },
          h(
            'button',
            { type: 'button', class: 'gb-btn gb-btn--soft gb-btn--compact', onclick: () => onConfirmSleep(usual) },
            'Yes'
          ),
          h('button', { type: 'button', class: 'gb-btn gb-btn--ghost gb-btn--compact', onclick: onAddSleep }, 'Edit')
        )
      )
    );
  }
  if (askMood) {
    rows.push(
      h(
        'div',
        { class: 'gb-wellness-quick-row', role: 'group', 'aria-label': 'How are you feeling?' },
        h('span', { class: 'gb-wellness-quick-ask' }, 'How are you feeling?'),
        h(
          'div',
          { class: 'gb-wellness-quick-opts' },
          // The mood dialog's own scale, so a one-tap answer reads like a full one.
          // `usual`: the night asked about just above, which the same tap also logs.
          [
            ['low', 'Low'],
            ['okay', 'Okay'],
            ['good', 'Good'],
            ['great', 'Great'],
          ].map(([value, label]) =>
            h(
              'button',
              { type: 'button', class: 'gb-btn gb-btn--soft gb-btn--compact', onclick: () => onQuickMood(value, usual) },
              label
            )
          )
        )
      )
    );
  }
  return rows.length ? h('div', { class: 'gb-wellness-quick' }, rows) : null;
}

const sentence = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '');

function WeeklyReflectionCard({ tasks, habits, food, goals, wellness }) {
  // The last 7 days, today included: a weekly card counts the week.
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 6);
  weekAgo.setHours(0, 0, 0, 0);
  const fromKey = localDayKey(weekAgo);
  const inWeek = (key) => !!key && String(key).slice(0, 10) >= fromKey;
  const doneTasks = (tasks || []).filter(
    (t) => t.done && t.doneAt && new Date(t.doneAt).getTime() >= weekAgo.getTime()
  ).length;
  const checkIns = (habits || []).reduce((sum, habit) => sum + (Number(habit.doneThisWeek) || 0), 0);
  // This week's, from each goal's recentActions: actionCount is all-time, so
  // "12 goal actions logged" read as the week's. The server sends 3 a goal, so a
  // goal with all 3 this week and more on record may have more: "3+".
  let weekActions = 0;
  let moreActions = false;
  allGoals(goals).forEach((goal) => {
    const recent = goal.recentActions || [];
    const n = recent.filter((a) => inWeek(a.actionDate || a.createdAt)).length;
    weekActions += n;
    if (n === recent.length && n > 0 && (goal.actionCount || 0) > n) moreActions = true;
  });
  const sleepDays = Object.keys((wellness && wellness.sleepByDate) || {}).filter(inWeek).length;
  const moodDays = Object.keys((wellness && wellness.moodByDate) || {}).filter(inWeek).length;
  const kcal = Math.max(0, (food && food.totalCalories) || 0);
  const lines = [
    plural(doneTasks, 'task') + ' completed this week',
    plural(checkIns, 'habit check-in') + ' this week',
    moreActions
      ? weekActions + '+ goal actions this week'
      : plural(weekActions, 'goal action') + ' this week',
    plural(sleepDays, 'sleep log') + ' and ' + plural(moodDays, 'mood log'),
    kcal ? kcal + ' kcal logged today' : null,
  ].filter(Boolean);
  return Card({
    className: 'gb-reflect-card',
    children: [
      h(
        'h2',
        { class: 'gb-card-titleline' },
        Icon('calendar-heart', { size: 18, sw: 2.4 }),
        'Weekly reflection'
      ),
      h(
        'div',
        { class: 'gb-reflect-list' },
        lines.map((line) => h('div', { class: 'gb-reflect-row' }, line))
      ),
    ],
  });
}

function BadgeCard({ tasks, habits, water, goals, wellness }) {
  const topStreak = topStreaks(habits).days; // a weekly streak counts weeks
  const waterGoal = (water && water.goalMl) || 2000;
  const waterHit = ((water && water.consumedMl) || 0) >= waterGoal;
  const actionCount = allGoals(goals).reduce((sum, goal) => sum + (goal.actionCount || 0), 0);
  const photoCount = ((wellness && wellness.photoHistory) || []).length;
  const badges = [
    { on: (tasks || []).some((t) => t.done), icon: 'check-circle-2', label: 'Task finisher' },
    { on: topStreak >= 5, icon: 'flame', label: '5-day streak' }, // same bar as Achievements' Spark
    { on: waterHit, icon: 'droplets', label: 'Hydrated' },
    { on: actionCount > 0, icon: 'target', label: 'Goal mover' },
    { on: photoCount > 0, icon: 'camera', label: 'Plate logged' },
  ];
  return Card({
    className: 'gb-badge-card',
    children: [
      h('h2', { class: 'gb-card-titleline' }, Icon('award', { size: 18, sw: 2.4 }), 'Milestones'),
      h(
        'div',
        { class: 'gb-badge-grid' },
        badges.map((badge) =>
          h(
            'div',
            { class: 'gb-badge' + (badge.on ? ' is-on' : '') },
            Icon(badge.icon, { size: 16, sw: 2.4 }),
            h('span', null, badge.label)
          )
        )
      ),
    ],
  });
}

/* A suggestion is for a clock time today, so one whose time has gone by is
   noise — the card still offered "Sleep routine · 22:30" at one in the morning,
   and the Add button would book it for a moment that cannot arrive. */
const minutesOfDay = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

function ReminderSuggestionsCard({ habits, water, wellness, reminders, onAddSuggestedReminder }) {
  const key = todayKey();
  // The account's clock: reminder times are account-local (the scheduler's zone).
  const nowMinutes = zoneParts(new Date());
  const stillToCome = (item) => minutesOfDay(item.time) > nowMinutes;
  const items = [];
  // A habit with its own reminder time is already covered (bell, push and
  // WhatsApp at that time); suggesting a second 19:00 one for it read as if
  // its reminder had landed here instead, and Add booked a duplicate.
  // Only a habit still owed today: a paused one, or a weekly one already met,
  // has nothing to be reminded of.
  const missedHabit = (habits || []).find(
    (habit) => !habit.doneToday && !habit.reminderTime && habitDue(habit)
  );
  // The time: when this user already likes to be nudged — the median of the
  // reminder times on their other habits (suggestReminderTime), else 19:00.
  // The server keeps no time of day for a check-in, so "when they usually tick"
  // isn't knowable here.
  if (missedHabit)
    items.push({
      icon: 'repeat',
      text: missedHabit.name + ' reminder',
      time: suggestReminderTime(habits),
      tag: 'health',
    });
  const waterGoal = (water && water.goalMl) || 2000;
  if (((water && water.consumedMl) || 0) < waterGoal * 0.5)
    items.push({ icon: 'droplets', text: 'Drink water', time: '16:00', tag: 'health' });
  if (!((wellness && wellness.sleepByDate) || {})[key])
    items.push({ icon: 'moon', text: 'Sleep routine', time: '22:30', tag: 'personal' });
  /* A suggestion the user already acted on is not a suggestion. Nothing here
     read the reminders that exist, so "Add reminder" stayed on the row after it
     had been added and a second tap booked a duplicate. Matched on the text the
     Add button writes, which is what the suggestion is built from. */
  const booked = new Set(
    (reminders || [])
      .filter((rem) => occursOn(rem, key))
      .map((rem) =>
        String(rem.text || '')
          .trim()
          .toLowerCase()
      )
  );
  const unbooked = (item) => !booked.has(item.text.trim().toLowerCase());

  // Filter before the fallback, not after: with every real suggestion already
  // past, the evening default is still worth offering — but only if it is
  // itself still ahead.
  let live = items.filter((i) => stillToCome(i) && unbooked(i));
  if (!live.length) {
    live = [
      { icon: 'sparkles', text: 'Review tomorrow plan', time: '20:30', tag: 'personal' },
    ].filter((i) => stillToCome(i) && unbooked(i));
  }
  // Nothing left to suggest today. The renderer drops a widget that returns
  // nothing, so the card disappears rather than sitting there empty.
  if (!live.length) return null;
  return Card({
    className: 'gb-suggest-card',
    children: [
      h(
        'h2',
        { class: 'gb-card-titleline' },
        Icon('bell-plus', { size: 18, sw: 2.4 }),
        'Smart reminders'
      ),
      h(
        'div',
        { class: 'gb-suggest-list' },
        live.slice(0, 3).map((item) =>
          h(
            'div',
            { class: 'gb-suggest-row' },
            h('span', { class: 'gb-suggest-icon' }, Icon(item.icon, { size: 16, sw: 2.4 })),
            h(
              'span',
              { class: 'gb-suggest-copy' },
              h('strong', null, item.text),
              h('small', null, sharedFormatTime(item.time))
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'gb-btn gb-btn--soft gb-btn--compact',
                // Up to three of these sit in a column; out of the row's context
                // a screen reader heard "Add reminder" three times over.
                'aria-label': 'Add reminder: ' + item.text + ', ' + sharedFormatTime(item.time),
                onclick: () =>
                  onAddSuggestedReminder && onAddSuggestedReminder(item.text, item.time, item.tag),
              },
              'Add reminder'
            )
          )
        )
      ),
    ],
  });
}

function GoalTimelineCard({ goals }) {
  const actions = allGoals(goals)
    .flatMap((goal) =>
      (goal.recentActions || []).map((action) => ({
        goal: goal.title,
        note: action.note,
        date: action.actionDate || String(action.createdAt || '').slice(0, 10),
      }))
    )
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 4);
  return Card({
    className: 'gb-timeline-card',
    children: [
      h(
        'h2',
        { class: 'gb-card-titleline' },
        Icon('route', { size: 18, sw: 2.4 }),
        'Goal timeline'
      ),
      actions.length
        ? h(
            'div',
            { class: 'gb-timeline-list' },
            actions.map((action) =>
              h(
                'div',
                { class: 'gb-timeline-row' },
                h('span', { class: 'gb-timeline-dot' }),
                h(
                  'span',
                  { class: 'gb-timeline-copy' },
                  h('strong', null, action.note),
                  h('small', null, action.goal + ' - ' + (action.date || 'Today'))
                )
              )
            )
          )
        : h(
            'div',
            { class: 'gb-empty-slim' },
            'Log an action on the Goals tab and your timeline starts here.'
          ),
    ],
  });
}

// The pour in progress (WaterCard): the level it rises from, the total it rises
// to, and when it began. Module-level so it outlives the card: the server's reply
// re-renders ~60ms after the optimistic one, and a fresh card drew the final level
// with no stream, so the pour was never seen.
let pour = null;
const POUR_MS = 1100; // .gb-water-pour.is-active's animation
const RISE_AT = 180; // the stream reaches the water, then the level moves
const RISE_MS = 520; // .gb-water-fill's transition

function WaterCard({ water, onQuickAddWater, onUpdateWaterGoal, onDeleteWater, weightKg }) {
  const goalMl = Math.max(1, (water && water.goalMl) || 2000);
  const consumedMl = Math.max(0, (water && water.consumedMl) || 0);
  const remainingMl = Math.max(0, goalMl - consumedMl);
  const entries = (water && water.entries) || [];
  const pctRaw = Math.round((consumedMl / goalMl) * 100);
  const pct = Math.max(0, Math.min(100, pctRaw));

  // Placed by water-fish.js so each one stays inside the glass and under the
  // surface for its whole swim; they used to swim through the walls, ride the
  // waterline and flop on a dry floor.
  const fishNodes = waterFish(pct, Date.now()).map((f) =>
    h('span', {
      class: 'gb-water-fish f' + f.lane,
      style: {
        '--fish-left': f.left + 'px',
        '--fish-bottom': f.bottom + 'px',
        '--fish-size': f.size + 'px',
        '--fish-swim': f.swim + 'px',
        '--fish-bob': f.bob + 'px',
        '--fish-delay': f.delay + 's',
        '--fish-duration': f.duration + 's',
        '--fish-hue': f.hue,
        '--fish-face': f.face,
      },
    })
  );

  // Newest first; past three the rest sit behind "Show all", which used to be
  // missing, so an earlier glass could be neither seen nor deleted.
  const newestFirst = entries.slice().reverse();
  const latest = entries.length ? entries[entries.length - 1] : null;
  const latestAt = latest ? latest.loggedAt : null;
  const now = Date.now();
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A new pour once per new total. Inside a running pour a new total (the server's
  // effective figure, or a second glass) only moves its target; the same total
  // (the server echoing the optimistic one) changes nothing.
  if (!still && latestAt && now - new Date(latestAt).getTime() < 2400 && (!pour || pour.toMl !== consumedMl)) {
    if (pour && now - pour.at < POUR_MS) pour.toMl = consumedMl;
    else {
      const added = latest.effectiveMl ?? effectiveMl(latest.amountMl, latest.drinkType);
      pour = {
        fromPct: Math.max(0, Math.min(100, Math.round(((consumedMl - added) / goalMl) * 100))),
        toMl: consumedMl,
        at: now,
      };
    }
  }
  const elapsed = pour && !still ? now - pour.at : Infinity;
  const isPouring = elapsed < POUR_MS;
  // The card is rebuilt on every render, so a fill drawn at the new level never
  // transitions: draw it where this pour has got to and move it from there.
  const fromPct =
    elapsed < RISE_AT + RISE_MS
      ? Math.round(pour.fromPct + (pct - pour.fromPct) * Math.max(0, (elapsed - RISE_AT) / RISE_MS))
      : pct;
  const levelStyle = (p) => ({
    transform: 'translateY(' + (100 - p) + '%)',
    '--water-empty': 100 - p + '%',
  });

  function timeLabel(iso) {
    if (!iso) return 'Now';
    try {
      return sharedFormatTime(iso);
    } catch (_) {
      return 'Now';
    }
  }

  function openNumericPrompt(opts) {
    const cfg = Object.assign(
      {
        title: 'Enter value',
        label: 'Value',
        initialValue: '',
        min: 1,
        max: 100,
        confirmLabel: 'Save',
        onConfirm: null,
      },
      opts || {}
    );

    const { sheet, close } = openOverlay({ label: cfg.title });
    const input = h('input', {
      type: 'number',
      class: 'gb-input',
      min: String(cfg.min),
      max: String(cfg.max),
      step: '1',
      value: String(cfg.initialValue || ''),
    });
    const error = h('div', { class: 'gb-water-prompt-error', 'aria-live': 'polite' });
    // Backdating: "I forgot to log yesterday's bottle". Capped at today.
    const dayInput = cfg.withDay
      ? h('input', {
          type: 'date',
          class: 'gb-input',
          value: todayKey(),
          max: todayKey(),
          'aria-label': 'Day',
        })
      : null;
    // What was drunk: tea and coffee count for a little less (nutrition.js
    // HYDRATION). Water first and preselected; the quick buttons are always water.
    let drink = 'water';
    const drinkRow = cfg.withDrink
      ? h(
          'div',
          { class: 'gb-water-drinks', role: 'radiogroup', 'aria-label': 'Drink' },
          DRINKS.map((d) =>
            h(
              'button',
              {
                type: 'button',
                class: 'gb-water-drink' + (d.key === drink ? ' is-on' : ''),
                role: 'radio',
                'aria-checked': String(d.key === drink),
                onclick: (e) => {
                  drink = d.key;
                  for (const b of drinkRow.children) {
                    const on = b === e.currentTarget;
                    b.classList.toggle('is-on', on);
                    b.setAttribute('aria-checked', String(on));
                  }
                },
              },
              d.label
            )
          )
        )
      : null;
    // "Suggested: 2,250 ml" — one tap puts it in the field; Save still saves.
    const suggestBtn = cfg.suggestion
      ? h(
          'button',
          {
            type: 'button',
            class: 'gb-water-suggest',
            onclick: () => {
              input.value = String(cfg.suggestion.value);
              input.focus();
            },
          },
          cfg.suggestion.label
        )
      : null;

    function showError(msg) {
      error.textContent = msg || '';
    }

    // Escape and the backdrop are the shared overlay's job. Enter belongs to the
    // field, not the document — it only ever meant "submit this one input".
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });

    function submit() {
      const value = Number(input.value);
      if (!Number.isFinite(value) || value < cfg.min || value > cfg.max) {
        showError('Enter a value between ' + cfg.min + ' and ' + cfg.max + '.');
        input.focus();
        return;
      }
      if (dayInput && dayInput.value > todayKey()) {
        showError("You can't log water for a day that hasn't happened yet.");
        dayInput.focus();
        return;
      }
      if (typeof cfg.onConfirm === 'function') {
        cfg.onConfirm(Math.round(value), dayInput ? dayInput.value || todayKey() : undefined, drink);
      }
      close();
    }

    sheet.append(
      h('div', { class: 'gb-modal-head' }, h('div', { class: 'gb-modal-title' }, cfg.title)),
      h(
        'div',
        { class: 'gb-modal-body' },
        h(
          'div',
          { class: 'gb-form' },
          h('div', { class: 'gb-field-label' }, cfg.label),
          input,
          suggestBtn,
          drinkRow ? h('div', { class: 'gb-field-label' }, 'Drink') : null,
          drinkRow && rovingGroup(drinkRow),
          dayInput ? h('div', { class: 'gb-field-label' }, 'Day') : null,
          dayInput,
          error
        )
      ),
      h(
        'div',
        { class: 'gb-water-prompt-actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'gb-btn gb-btn--primary',
            onclick: submit,
          },
          cfg.confirmLabel
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'gb-btn gb-btn--ghost',
            onclick: close,
          },
          'Cancel'
        )
      )
    );
    setTimeout(() => {
      input.focus();
      input.select();
    }, 60);
  }

  function addCustomAmount() {
    if (!onQuickAddWater) return;
    openNumericPrompt({
      title: 'Add custom water',
      label: 'Amount (ml)',
      initialValue: 300,
      min: 1,
      max: 5000,
      confirmLabel: 'Add water',
      withDay: true,
      withDrink: true,
      onConfirm: (amount, day, drink) => onQuickAddWater(amount, day, drink),
    });
  }

  function setGoalAmount() {
    if (!onUpdateWaterGoal) return;
    // 33 ml per kg of the profile's weight, to the nearest 250; none without one.
    const suggested = suggestWaterGoalMl(weightKg);
    openNumericPrompt({
      suggestion:
        suggested && suggested !== goalMl
          ? {
              value: suggested,
              label: 'Suggested for ' + weightKg + ' kg: ' + fmtNumber(suggested) + ' ml',
            }
          : null,
      title: 'Set daily water goal',
      label: 'Goal (ml/day)',
      initialValue: goalMl,
      min: 1000,
      max: 7000,
      confirmLabel: 'Save goal',
      onConfirm: (amount) => onUpdateWaterGoal(amount),
    });
  }

  // Full height, slid down by what's missing: a transform runs on the
  // compositor where an animated height re-laid the card every frame, and
  // unlike scaleY it doesn't squash the bubbles and wave inside.
  const fill = h(
    'div',
    {
      class: 'gb-water-fill' + (pct === 0 ? ' is-empty' : ''),
      style: { ...levelStyle(fromPct), '--bubble-rise': bubbleRise(pct) + 'px' },
    },
    bubbleRise(pct)
      ? [
          h('span', { class: 'gb-water-bubble b1' }),
          h('span', { class: 'gb-water-bubble b2' }),
          h('span', { class: 'gb-water-bubble b3' }),
        ]
      : null,
    fishNodes
  );
  // The stream reaches the water first (gb-water-pour), then the level rises.
  if (fromPct !== pct) {
    setTimeout(() => {
      void fill.offsetWidth; // the start level is styled before it moves
      const to = levelStyle(pct);
      fill.style.transform = to.transform;
      fill.style.setProperty('--water-empty', to['--water-empty']);
    }, Math.max(20, RISE_AT - elapsed));
  }

  return Card({
    className: 'gb-water-card' + (pct >= 100 ? ' is-goal' : ''),
    children: [
      h(
        'div',
        { class: 'gb-water-head' },
        h(
          'div',
          null,
          h('h2', { class: 'gb-water-title' }, 'Water tracker'),
          // No % chip beside it: the glass fills to the same number, and the
          // big figure says what's left. Three readings of one value was noise.
          h('div', { class: 'gb-water-meta' }, consumedMl + ' of ' + goalMl + ' ml')
        )
      ),

      h(
        'div',
        { class: 'gb-water-visual' },
        h(
          'div',
          { class: 'gb-water-glass' },
          h('div', {
            class: 'gb-water-pour' + (isPouring ? ' is-active' : ''),
            // A re-render picks the stream up where it was instead of restarting it.
            style: isPouring ? { animationDelay: -elapsed + 'ms' } : null,
          }),
          fill
        ),
        // The glass's graduations: quarters of the goal, goal on top. The
        // reading is in the stats beside it, so this is decoration to a reader.
        h(
          'div',
          { class: 'gb-water-scale', 'aria-hidden': 'true' },
          [1, 0.75, 0.5, 0.25, 0].map((k) =>
            h('span', null, fmtNumber(Math.round(goalMl * k)))
          )
        ),
        h(
          'div',
          { class: 'gb-water-stats' },
          // One reading of one value: drunk, of the goal, then what's left.
          h(
            'div',
            { class: 'gb-water-big' },
            fmtNumber(consumedMl),
            h('small', null, 'ml')
          ),
          h('div', { class: 'gb-water-meta' }, 'of ' + fmtNumber(goalMl) + ' ml'),
          h(
            'div',
            { class: 'gb-water-sub' },
            remainingMl > 0
              ? fmtNumber(remainingMl) + ' ml to go'
              : // Past the goal it counts up: "Goal reached" alone hid the extra 500.
                consumedMl > goalMl
                ? fmtNumber(consumedMl - goalMl) + ' ml over goal'
                : 'Goal reached'
          )
        )
      ),

      h(
        'div',
        { class: 'gb-water-actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'gb-water-add',
            'aria-label': '+250 ml, add water',
            onclick: () => onQuickAddWater && onQuickAddWater(250),
          },
          '+250',
          h('small', null, 'ml')
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'gb-water-add',
            'aria-label': '+500 ml, add water',
            onclick: () => onQuickAddWater && onQuickAddWater(500),
          },
          '+500',
          h('small', null, 'ml')
        ),
        h(
          'button',
          {
            type: 'button',
            // One style for all three: a gradient on the largest read as a different
            // kind of button.
            class: 'gb-water-add',
            'aria-label': '+750 ml, add water',
            onclick: () => onQuickAddWater && onQuickAddWater(750),
          },
          '+750',
          h('small', null, 'ml')
        )
      ),

      h(
        'div',
        { class: 'gb-water-actions gb-water-actions--custom' },
        h(
          'button',
          {
            type: 'button',
            class: 'gb-water-add gb-water-add--custom',
            onclick: addCustomAmount,
          },
          'Custom…'
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'gb-water-add gb-water-add--custom',
            onclick: setGoalAmount,
          },
          'Set daily goal'
        )
      ),

      newestFirst.length
        ? h(
            'div',
            { class: 'gb-water-log' },
            newestFirst.map((item, i) =>
              h(
                'div',
                { class: 'gb-water-log-row', 'data-water-id': item.id, hidden: i >= 3 && !showAllWater },
                h(
                  'div',
                  { class: 'gb-water-log-text' },
                  h('span', { class: 'gb-water-log-time' }, timeLabel(item.loggedAt)),
                  h(
                    'span',
                    null,
                    (item.amountMl || 0) +
                      ' ml' +
                      (item.drinkType && item.drinkType !== 'water'
                        ? ' ' +
                          item.drinkType +
                          ' (counts ' +
                          (item.effectiveMl ?? effectiveMl(item.amountMl, item.drinkType)) +
                          ')'
                        : '')
                  )
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'gb-btn gb-btn--icon',
                    onclick: () => onDeleteWater && onDeleteWater(item.id),
                    title: 'Delete',
                    'aria-label': 'Delete water entry',
                  },
                  Icon('x', { size: 16, sw: 2.4 })
                )
              )
            )
          )
        : null,
      newestFirst.length > 3
        ? h(
            'button',
            {
              type: 'button',
              class: 'gb-btn gb-btn--ghost gb-water-more',
              'aria-expanded': String(showAllWater),
              // In place: a re-render would cost the scroll position.
              onclick: (e) => {
                showAllWater = !showAllWater;
                const btn = e.currentTarget;
                btn.previousElementSibling
                  .querySelectorAll('.gb-water-log-row')
                  .forEach((r, i) => (r.hidden = i >= 3 && !showAllWater));
                btn.setAttribute('aria-expanded', String(showAllWater));
                btn.textContent = showAllWater ? 'Show latest 3' : 'Show all';
              },
            },
            showAllWater ? 'Show latest 3' : 'Show all'
          )
        : null,
    ],
  });
}
// The water log's "Show all", kept across repaints (a delete repaints the card).
let showAllWater = false;

/* Slots start at these local hours; "Copy yesterday's" is offered for an empty
   one only once it has begun (a snack, any time). */
const SLOT_STARTS = { breakfast: 4, lunch: 11, dinner: 18, snack: 0 };

/* "2 pieces" for a food logged by the piece, else "120 g". */
const foodAmount = (item) =>
  item.pieces ? plural(item.pieces, 'piece') : item.quantityGrams + ' g';

const FIBRE_TARGET_G = 30; // FoodWeek's fiber target (a flat 30 g)

function FoodCard({ food, onAddFood, onDeleteFood, onEditFood, onCopySlot, copyableSlots }) {
  const total = Math.max(0, (food && food.totalCalories) || 0);
  const entries = (food && food.entries) || [];
  const groups = groupBySlot(entries);
  const micros = dayMicros(food);
  const isToday = !food || !food.date || food.date === todayKey();
  // The account's hour, like isToday's day above.
  const hourNow = Math.floor(zoneParts(new Date()) / 60);
  const nowSlot = mealSlotForHour(hourNow);

  const row = (item) =>
    h(
      'div',
      { class: 'gb-water-log-row', 'data-food-id': item.id },
      // The text is the edit button (as on a Money expense row).
      h(
        onEditFood ? 'button' : 'div',
        onEditFood
          ? {
              type: 'button',
              class: 'gb-food-row-edit',
              onclick: () => onEditFood(item),
              'aria-label': 'Edit ' + item.foodName,
            }
          : { style: { flex: 1 } },
        h('span', null, item.foodName + ' (' + foodAmount(item) + ')'),
        h('span', { class: 'gb-food-row-kcal' }, item.kcalEstimated + ' kcal')
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'gb-btn gb-btn--icon',
          // app.js confirms first and plays the row's exit after.
          onclick: () => onDeleteFood && onDeleteFood(item.id),
          title: 'Delete',
          'aria-label': 'Delete food entry',
        },
        Icon('x', { size: 16, sw: 2.4 })
      )
    );

  // An empty slot that has begun (or the one we're in) offers yesterday's,
  // when yesterday had that meal at all (`copyableSlots`, null until known).
  const copyBtn = (g) =>
    onCopySlot &&
    isToday &&
    copyableSlots &&
    copyableSlots.has(g.slot) &&
    (hourNow >= SLOT_STARTS[g.slot] || g.slot === nowSlot)
      ? h(
          'button',
          {
            type: 'button',
            class: 'gb-food-copy',
            onclick: () => onCopySlot(g.slot),
          },
          Icon('copy', { size: 14, sw: 2.2 }),
          'Copy yesterday’s ' + g.label.toLowerCase()
        )
      : null;

  const slots = groups
    .map((g) =>
      g.entries.length
        ? h(
            'section',
            { class: 'gb-food-slot', 'aria-label': g.label },
            h(
              'div',
              { class: 'gb-food-slot-head' },
              h('span', null, g.label),
              h('span', { class: 'gb-food-slot-kcal' }, g.kcal + ' kcal')
            ),
            h('div', { class: 'gb-water-log' }, g.entries.map(row))
          )
        : copyBtn(g)
    )
    .filter(Boolean);
  const copies = slots.filter((n) => n.classList && n.classList.contains('gb-food-copy'));
  const filled = slots.filter((n) => !copies.includes(n));

  return Card({
    className: 'gb-food-card',
    children: [
      h(
        'div',
        { class: 'gb-water-head' },
        h(
          'div',
          null,
          h('h2', { class: 'gb-water-title' }, 'Food calories'),
          h('div', { class: 'gb-water-meta' }, 'Track meals with Indian average estimates')
        ),
        h('div', { class: 'gb-food-total' }, fmtNumber(total), h('small', null, 'kcal'))
      ),
      // The day measured out by meal: each slot's share of today's kcal. The
      // slot headings below carry the same numbers, so this is visual only.
      total > 0
        ? h(
            'div',
            { class: 'gb-food-measure', 'aria-hidden': 'true' },
            groups
              .filter((g) => g.kcal > 0)
              .map((g) =>
                h(
                  'span',
                  { class: 'gb-food-measure-seg is-' + g.slot, style: { flexGrow: g.kcal } },
                  g.label
                )
              )
          )
        : null,
      h(
        'button',
        {
          type: 'button',
          // Same full-width soft button as the Summary card's "Open summary" below it.
          class: 'gb-btn gb-btn--soft gb-food-check-btn gb-food-add',
          onclick: () => onAddFood && onAddFood(),
        },
        Icon('plus', { size: 16, sw: 2.4 }),
        'Log food'
      ),
      // Only what is known: fibre is estimated, sugar and sodium come from a
      // scanned label, so a day without either shows no 0 for them.
      micros.length
        ? h(
            'div',
            { class: 'gb-food-micros' },
            // Fibre against FoodWeek's flat 30 g target: a lone "Fibre 0 g" had no scale.
            micros.map((m) =>
              h('span', null, m.label + ' ' + m.value + (m.key === 'fiber' ? ' of ' + FIBRE_TARGET_G : '') + ' ' + m.unit)
            )
          )
        : null,
      entries.length
        ? filled
        : h(
            'p',
            { class: 'gb-food-empty' },
            'No food logged yet today.'
          ),
      copies.length ? h('div', { class: 'gb-food-copies' }, copies) : null,
    ],
  });
}

/* ---- Food summary screen (SCREENS.summary) ----
   Nutrition as a thali: four katoris (protein, carbs, fat, fiber) round a plate,
   each ring filled toward its daily target, calories in the middle. Then the
   calorie split, a day-by-day chart per nutrient with the dishes behind it,
   water as tumblers, and Buddy's diet check. Every gram is estimated on the
   server (FoodWeek), and so are the averages and low/ok/high levels, so the
   headline and Buddy's pills agree. The check is an AI call: it runs on a tap,
   and app.js drops it whenever an entry changes. */
const LEVEL_TEXT = { low: 'low', ok: 'good', high: 'high' };
const NUTRIENTS = [
  { key: 'protein', label: 'Protein' },
  { key: 'carbs', label: 'Carbs' },
  { key: 'fat', label: 'Fat' },
  { key: 'fiber', label: 'Fibre' },
];
// Protein and fiber can't really be too high here; carbs and fat can.
const isGood = (key, v) =>
  v === 'ok' || (v === 'high' && (key === 'protein' || key === 'fiber' || key === 'water'));
// The Day by day tab, kept across repaints (a diet check result repaints the screen).
let summaryNutrient = 'protein';

// Flips the Day by day card to one nutrient in place. From a bowl, a calorie
// share or one of Buddy's pills it also brings the card into view, so the tap
// lands on that nutrient's days and the dishes behind them.
function showNutrient(key, reveal) {
  summaryNutrient = key;
  const card = document.querySelector('.gb-daybyday');
  if (!card) return;
  card.querySelectorAll('[data-nutrient]').forEach((el) => {
    const on = el.dataset.nutrient === key;
    if (el.tagName === 'BUTTON') el.setAttribute('aria-pressed', String(on));
    else el.hidden = !on;
  });
  if (!reveal) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  const tab = card.querySelector('button[aria-pressed="true"]');
  if (tab) tab.focus({ preventScroll: true });
}

function dayLabel(date, isToday) {
  return isToday
    ? 'Today'
    : fmtDate(date, 'weekday');
}

function FoodSummaryLink({ onOpen }) {
  return Card({
    className: 'gb-food-week-card',
    children: [
      h(
        'div',
        { class: 'gb-water-head' },
        h(
          'div',
          null,
          h('h2', { class: 'gb-water-title' }, 'Summary'),
          h('div', { class: 'gb-water-meta' }, 'Nutrition, water and calories for the last 7 days')
        )
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'gb-btn gb-btn--soft gb-food-check-btn',
          onclick: () => onOpen && onOpen(),
        },
        Icon('chart-column', { size: 16, sw: 2.4 }),
        'Open summary'
      ),
    ],
  });
}

function summaryHead(title, meta) {
  return h(
    'div',
    { class: 'gb-summary-card-head' },
    h('h2', null, title),
    meta ? h('span', null, meta) : null
  );
}

// Geometry in % of the plate, so it shrinks on a narrow phone instead of
// overflowing: bowls 26.9% wide on the diagonals, 32.5% from the centre.
function NutrientThali(week) {
  const avg = week.averages;
  const tgt = week.targets;
  const angles = [-135, -45, 135, 45];
  return h(
    'figure',
    { class: 'gb-thali-fig' },
    h(
      'div',
      { class: 'gb-thali' },
      h(
        'div',
        { class: 'gb-thali-center' },
        h('span', { class: 'gb-thali-total' }, fmtNumber(week.avgKcal)),
        h('span', { class: 'gb-thali-unit' }, 'kcal a day'),
        h('span', { class: 'gb-thali-of' }, 'goal ' + fmtNumber(week.goalKcal))
      ),
      NUTRIENTS.map((n, i) => {
        const a = (angles[i] * Math.PI) / 180;
        const v = avg[n.key + 'G'];
        const t = Math.max(1, tgt[n.key + 'G']);
        return h(
          'button',
          {
            type: 'button',
            class: 'gb-katori is-' + n.key,
            'aria-label':
              n.label + ': ' + v + ' grams a day, target ' + t + ' grams. Show day by day',
            onclick: () => showNutrient(n.key, true),
            style: {
              left: 50 + 32.5 * Math.cos(a) - 13.4375 + '%',
              top: 50 + 32.5 * Math.sin(a) - 13.4375 + '%',
              '--pct': Math.min(100, Math.round((v / t) * 100)) + '%',
            },
          },
          h(
            'div',
            { class: 'gb-katori-in', 'aria-hidden': 'true' },
            h('strong', null, String(v), h('small', null, 'g')),
            h('span', null, n.label.toUpperCase())
          )
        );
      })
    ),
    h(
      'figcaption',
      { class: 'gb-thali-legend' },
      'A full ring is your daily target. The rings average the days you logged before today, or today if it is the only one.'
    )
  );
}

function CalorieSplit(week) {
  const a = week.averages;
  const kcal = [a.proteinG * 4, a.carbsG * 4, a.fatG * 9];
  const total = kcal[0] + kcal[1] + kcal[2];
  if (!total) return null;
  const goal = Math.max(1, week.goalKcal);
  const share = kcal.map((k) => Math.round((k / total) * 100));
  // The aims are FoodWeek.targets' split: protein from the gram target, 50 / 30 for the rest.
  const aims = [Math.round(((week.targets.proteinG * 4) / goal) * 100), 50, 30];
  const parts = NUTRIENTS.slice(0, 3);
  return Card({
    className: 'gb-food-week-card gb-summary-card',
    children: [
      summaryHead('Where your calories come from'),
      h(
        'div',
        {
          class: 'gb-split-bar',
          role: 'img',
          'aria-label':
            parts.map((n, i) => n.label + ' ' + share[i] + ' percent').join(', ') + ' of calories',
        },
        parts.map((n, i) =>
          h('div', { class: 'is-' + n.key, style: { flexGrow: String(kcal[i]) } })
        )
      ),
      h(
        'div',
        { class: 'gb-split-legend' },
        parts.map((n, i) =>
          h(
            'button',
            { type: 'button', class: 'is-' + n.key, onclick: () => showNutrient(n.key, true) },
            h('span', null, n.label),
            h('b', null, share[i] + '%'),
            h('small', null, 'aim ' + aims[i] + '%')
          )
        )
      ),
    ],
  });
}

function NutrientPanel(week, n, onPickDay) {
  const days = week.days || [];
  const key = n.key + 'G';
  const target = Math.max(1, week.targets[key]);
  const top = Math.max(target * 1.25, ...days.map((d) => d[key]));
  const last = days.length - 1;
  const hits = days.filter((d) => d.count > 0 && d[key] >= target).length;
  const sources = (week.sourcesBy && week.sourcesBy[n.key]) || [];
  const most = Math.max(1, sources.length ? sources[0].g : 1);
  const limit = n.key === 'carbs' || n.key === 'fat';
  return h(
    'div',
    {
      class: 'gb-nutrient-panel is-' + n.key,
      'data-nutrient': n.key,
      hidden: n.key !== summaryNutrient,
    },
    h(
      'p',
      { class: 'gb-summary-meta' },
      n.label +
        ': ' +
        week.averages[key] +
        ' g a day, target ' +
        target +
        ' g. ' +
        (limit ? 'Over target' : 'Target reached') +
        ' on ' +
        hits +
        ' of 7 days.'
    ),
    h(
      'div',
      {
        class: 'gb-food-week-bars',
        role: 'group',
        'aria-label': n.label + ' each day this week, in grams',
      },
      h('div', {
        class: 'gb-food-week-goal',
        // A share of the track, not of the box: the box also holds the 18px value
        // row above and the 22px day row below (.gb-food-week-bars padding).
        style: { bottom: 'calc(22px + (100% - 40px) * ' + (target / top).toFixed(4) + ')' },
      }),
      days.map((d, i) =>
        h(
          'button',
          {
            type: 'button',
            class: 'gb-food-week-col' + (i === last ? ' is-today' : ''),
            'aria-label':
              dayLabel(d.date, i === last) +
              ': ' +
              (d.count ? d[key] + ' grams' : 'nothing logged') +
              ". A closer read on this day",
            onclick: () => onPickDay && onPickDay(d.date),
          },
          // The value rides the top of its own bar; pinned to the column top it
          // floated ~170px over a short one.
          h(
            'div',
            { class: 'gb-food-week-track', 'aria-hidden': 'true' },
            d.count ? h('span', { class: 'gb-food-week-val' }, String(d[key])) : null,
            h('div', {
              class: 'gb-food-week-bar',
              style: { height: d.count ? Math.max(4, (d[key] / top) * 100) + '%' : '0' },
            })
          ),
          h(
            'span',
            { class: 'gb-food-week-day', 'aria-hidden': 'true' },
            dayLabel(d.date, i === last)
          )
        )
      )
    ),
    sources.length
      ? h(
          'div',
          { class: 'gb-nutrient-sources' },
          h(
            'span',
            { class: 'gb-nutrient-sources-title' },
            'Most ' + n.label.toLowerCase() + ' came from'
          ),
          sources.map((s) =>
            h(
              'div',
              { class: 'gb-source-row' },
              h(
                'div',
                { class: 'gb-source-head' },
                h(
                  'span',
                  null,
                  s.name,
                  h('small', null, ' · ' + (s.count === 1 ? 'once' : s.count + ' times'))
                ),
                h('b', null, s.g + ' g')
              ),
              h(
                'div',
                { class: 'gb-source-track' },
                h('div', {
                  class: 'gb-source-bar',
                  style: { width: Math.round((s.g / most) * 100) + '%' },
                })
              )
            )
          )
        )
      : null
  );
}

// The tabs flip panels in place rather than repainting the whole screen.
function DayByDayCard(week, onPickDay) {
  return Card({
    className: 'gb-food-week-card gb-summary-card gb-daybyday',
    children: [
      summaryHead('Day by day'),
      h(
        'div',
        { class: 'gb-nutrient-tabs', role: 'group', 'aria-label': 'Nutrient to show' },
        NUTRIENTS.map((n) =>
          h(
            'button',
            {
              type: 'button',
              class: 'is-' + n.key,
              'data-nutrient': n.key,
              'aria-pressed': String(n.key === summaryNutrient),
              onclick: () => showNutrient(n.key),
            },
            n.label
          )
        )
      ),
      NUTRIENTS.map((n) => NutrientPanel(week, n, onPickDay)),
      h('p', { class: 'gb-summary-hint' }, "Tap a day for a closer read on it."),
    ],
  });
}

function WaterWeekCard(water) {
  const goal = Math.max(1, water.goalMl || 2000);
  const days = water.days || [];
  const last = days.length - 1;
  // Same days as the calorie average (FoodWeek.averaged): finished days with
  // something logged; only today logged, then today. Counting empty days as 0
  // read "0.0 L a day" beside a 0.5 L bar.
  const logged = days.filter((d) => d.ml > 0);
  const past = logged.filter((d) => d !== days[last]);
  const done = past.length ? past : logged;
  const avg = done.length ? done.reduce((s, d) => s + d.ml, 0) / done.length : 0;
  const hits = days.filter((d) => d.ml >= goal).length;
  const litres = (ml) => (ml / 1000).toFixed(1);
  return Card({
    className: 'gb-food-week-card gb-summary-card gb-water-week',
    children: [
      summaryHead('Water', 'goal ' + litres(goal) + ' L'),
      h(
        'p',
        { class: 'gb-summary-meta' },
        // "a day on average" beside 7 bars read as all 7: it is the logged days'.
        litres(avg) + ' L on days you logged. Goal reached on ' + hits + ' of 7 days.'
      ),
      h(
        'figure',
        { class: 'gb-tumblers', role: 'group', 'aria-label': 'Water each day this week' },
        days.map((d, i) =>
          // Read-only: a tap used to ask Buddy (an AI call) about the day.
          h(
            'div',
            {
              class: 'gb-tumbler-col' + (i === last ? ' is-today' : ''),
              role: 'img',
              'aria-label': dayLabel(d.date, i === last) + ': ' + d.ml + ' ml of water',
            },
            h('small', { 'aria-hidden': 'true' }, litres(d.ml)),
            h(
              'div',
              { class: 'gb-tumbler' + (d.ml >= goal ? ' is-full' : ''), 'aria-hidden': 'true' },
              h('div', {
                class: 'gb-tumbler-fill',
                style: { transform: 'scaleY(' + Math.min(1, d.ml / goal).toFixed(3) + ')' },
              })
            ),
            h(
              'span',
              { class: 'gb-tumbler-day', 'aria-hidden': 'true' },
              dayLabel(d.date, i === last)
            )
          )
        )
      ),
    ],
  });
}

// "today", or the weekday a tapped bar belongs to.
function dayName(date) {
  return date === todayKey()
    ? 'today'
    : fmtDate(date, 'weekdayLong');
}

// One day's numbers, straight from the week already on screen: shown the moment a
// day is tapped, while Buddy is still reading it. Like Money's day panel.
function dayFacts(date, week, water) {
  const f = ((week && week.days) || []).find((d) => d.date === date);
  const w = ((water && water.days) || []).find((d) => d.date === date);
  const parts = [];
  if (f) {
    parts.push(
      fmtNumber(f.kcal) + ' of ' + fmtNumber(week.goalKcal) + ' kcal',
      f.count === 1 ? '1 dish' : f.count + ' dishes'
    );
  }
  if (w) {
    parts.push((w.ml / 1000).toFixed(1) + ' of ' + (water.goalMl / 1000).toFixed(1) + ' L water');
  }
  return parts.length ? h('p', { class: 'gb-summary-meta' }, parts.join(' · ')) : null;
}

function DietCheckCard({ check, canCheck, onCheck, week, water, onOpenDay }) {
  const st = check || {};
  const scope = st.scope || 'week';
  const date = scope === 'day' ? st.date : todayKey();
  const what = scope === 'day' ? dayName(date) : 'your week';
  const level = (n, v) =>
    h(
      'button',
      {
        type: 'button',
        class: 'gb-food-level' + (isGood(n.key, v) ? ' is-good' : ''),
        onclick: () => showNutrient(n.key, true),
      },
      n.label + ' · ' + (LEVEL_TEXT[v] || '-')
    );
  let body = null;
  if (st.loading) {
    body = Thinking('Reading ' + what, [
      'Reading the dishes you logged',
      'Weighing protein, carbs, fat and fibre',
      'Writing your tips',
    ]);
  } else if (st.error) {
    body = h('p', { class: 'gb-summary-meta' }, st.error);
  } else if (st.data) {
    const r = st.data;
    body = h(
      'div',
      { class: 'gb-food-check' },
      r.protein
        ? h(
            'div',
            { class: 'gb-food-levels' },
            NUTRIENTS.map((n) => level(n, r[n.key])),
            r.water
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'gb-food-level' + (isGood('water', r.water) ? ' is-good' : ''),
                    onclick: () => {
                      const card = document.querySelector('.gb-water-week');
                      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                      if (card)
                        card.scrollIntoView({
                          behavior: still ? 'auto' : 'smooth',
                          block: 'start',
                        });
                    },
                  },
                  'Water · ' + (LEVEL_TEXT[r.water] || '-')
                )
              : null
          )
        : null,
      h('p', { class: 'gb-food-check-text' }, r.summary),
      r.add && r.add.length
        ? h(
            'ul',
            { class: 'gb-food-check-add' },
            r.add.map((x) => h('li', null, x))
          )
        : null,
      // The AI couldn't answer, so this is the built-in read. Say so, quietly:
      // the stock tips otherwise pass for Buddy's own.
      r.source === 'rules' && r.protein
        ? h(
            'p',
            { class: 'gb-summary-hint' },
            "Standard tips for now. A closer read is unavailable."
          )
        : null
    );
  } else {
    body = h(
      'p',
      { class: 'gb-summary-meta' },
      'Reads the dishes and water you logged and tells you how to close the gaps. Tap a day above for that day alone.'
    );
  }
  const facts = scope === 'day' ? dayFacts(date, week, water) : null;
  return Card({
    className: 'gb-food-week-card gb-summary-card gb-summary-buddy',
    children: [
      h(
        'div',
        { class: 'gb-buddy-eyebrow' },
        Icon('sparkles', { size: 16, sw: 2.4 }),
        'A closer read on ' + what
      ),
      facts,
      body,
      scope === 'day' && !st.loading
        ? h(
            'button',
            {
              type: 'button',
              class: 'gb-btn gb-btn--ghost gb-btn--compact gb-food-check-meals',
              onclick: () => onOpenDay && onOpenDay(date),
            },
            'See these meals in Calendar',
            Icon('chevron-right', { size: 16, sw: 2.6 })
          )
        : null,
      h(
        'div',
        { class: 'gb-food-check-btns' },
        [
          [
            'day',
            date === todayKey() ? 'Check today' : 'Check ' + dayName(date),
            () => onCheck && onCheck(date),
          ],
          ['week', 'Check my week', () => onCheck && onCheck()],
        ].map(([s, label, run]) => {
          const mine = s === scope && (st.loading || st.data || st.error);
          return h(
            'button',
            {
              type: 'button',
              class:
                'gb-btn gb-btn--soft gb-food-check-btn' +
                (mine && st.loading ? ' is-thinking' : ''),
              disabled: !!st.loading || !canCheck,
              onclick: run,
            },
            mine && st.loading ? thinkingLabel('Reading') : mine ? 'Check again' : label
          );
        })
      ),
    ],
  });
}

function ScreenSummary({
  features,
  week,
  water,
  check,
  error,
  hasWeight,
  onCheck,
  onRetry,
  onBack,
  onOpenDay,
  onPickDay,
}) {
  const on = (k) => !features || features[k] !== false;
  // A tapped day is read in the Buddy card; runDietCheck brings the card to the tap.
  const pick = (date) => onPickDay && onPickDay(date);
  const back = h(
    'button',
    {
      type: 'button',
      class: 'gb-btn gb-btn--ghost gb-btn--compact gb-summary-back',
      onclick: onBack,
    },
    Icon('chevron-left', { size: 16, sw: 2.6 }),
    'Food'
  );
  const wrap = (...kids) => h('div', { class: 'gb-rise gb-summary-page' }, back, ...kids);
  if (error) {
    return wrap(
      Card({
        className: 'gb-food-week-card gb-summary-card',
        children: [
          h('p', { class: 'gb-summary-meta' }, error),
          h(
            'button',
            { type: 'button', class: 'gb-btn gb-btn--soft gb-food-check-btn', onclick: onRetry },
            'Try again'
          ),
        ],
      })
    );
  }
  if ((on('food') && !week) || (on('water') && !water)) {
    return wrap(
      Thinking('Loading your week', [
        'Gathering your meals',
        'Adding up each day',
        'Filling in your water',
      ])
    );
  }

  const days = (week && week.days) || [];
  const logged = days.filter((d) => d.count > 0);
  const range = (water && water.days) || days;
  const fmt = (k) =>
    fmtDate(k, 'dayMonth');
  const food = on('food') && logged.length > 0;
  const lv = (week && week.levels) || {};
  // On a light week every gram reads low against a full day's target, so
  // "short on protein, carbs, fat and fibre" sat over a plate 80% carbs. A gap
  // is real only when it is deeper than the calorie shortfall explains; and a
  // macro well over its share of what was eaten is heavy even if its grams aren't.
  const avg = (week && week.averages) || {};
  const tgt = (week && week.targets) || {};
  const ate = week && week.goalKcal ? Math.min(1, (week.avgKcal || 0) / week.goalKcal) : 1;
  const ratio = (k) => (tgt[k + 'G'] ? (avg[k + 'G'] || 0) / tgt[k + 'G'] : 1);
  const short = NUTRIENTS.filter(
    (n) => lv[n.key] === 'low' && (lv.calories !== 'low' || ratio(n.key) < ate * 0.85)
  );
  const macroKcal = { protein: (avg.proteinG || 0) * 4, carbs: (avg.carbsG || 0) * 4, fat: (avg.fatG || 0) * 9 };
  const macroTotal = macroKcal.protein + macroKcal.carbs + macroKcal.fat;
  const aim = { carbs: 50, fat: 30 }; // CalorieSplit's aims
  const heavy = NUTRIENTS.filter(
    (n) =>
      (lv[n.key] === 'high' && !isGood(n.key, 'high')) ||
      (aim[n.key] && macroTotal > 0 && (macroKcal[n.key] / macroTotal) * 100 >= aim[n.key] + 15)
  );
  // "protein and fiber." with each name in its own colour, the full stop inside the last.
  const named = (list) =>
    list.flatMap((n, i) => [
      i === 0 ? '' : i === list.length - 1 ? ' and ' : ', ',
      h('em', { class: 'is-' + n.key }, n.label.toLowerCase() + (i === list.length - 1 ? '.' : '')),
    ]);
  let headline;
  // Calories lead: the ring under the headline shows them, so "on target" can't
  // sit above a plate nearly double its goal.
  if (!food) headline = ['Your week shows up here as you log it.'];
  else if (lv.calories === 'high') headline = ['Your plate is over your calorie goal.'];
  else if (short.length) headline = ['Your plate is short on ', ...named(short)];
  else if (heavy.length)
    headline = [
      lv.calories === 'low' ? 'Your plate is under your calorie goal and heavy on ' : 'Your plate is heavy on ',
      ...named(heavy),
    ];
  else if (lv.calories === 'low') headline = ['Your plate is under your calorie goal.'];
  else headline = ['Your plate is close to target on calories and all four.'];

  const hero = h(
    'section',
    { class: 'gb-summary-hero' },
    range.length
      ? h(
          'span',
          { class: 'gb-summary-eyebrow' },
          fmt(range[0].date) + ' – ' + fmt(range[range.length - 1].date) + ' · daily average'
        )
      : null,
    // h2: the header's "Summary" is the screen's h1.
    h('h2', null, ...headline),
    food
      ? h(
          'p',
          { class: 'gb-summary-sub' },
          (short.length || lv.calories === 'high') && heavy.length
            ? 'And heavy on ' + heavy.map((n) => n.label.toLowerCase()).join(' and ') + '. '
            : '',
          'Targets come from your calorie goal' +
            (hasWeight
              ? ' and weight.'
              : '. Add your weight in Settings for a protein target that fits you.')
        )
      : null
  );

  return wrap(
    h(
      'div',
      { class: 'gb-summary-grid' },
      h(
        'div',
        { class: 'gb-summary-col' },
        hero,
        food ? NutrientThali(week) : null,
        food ? CalorieSplit(week) : null
      ),
      h(
        'div',
        { class: 'gb-summary-col' },
        food ? DayByDayCard(week, pick) : null,
        on('water') ? WaterWeekCard(water) : null,
        on('food')
          ? DietCheckCard({
              check,
              canCheck: logged.length > 0,
              onCheck,
              week,
              water: on('water') ? water : null,
              onOpenDay,
            })
          : null,
        on('food')
          ? h(
              'p',
              { class: 'gb-summary-note' },
              'Nutrients are estimated from the dishes you log, using Indian home and hotel averages. Read them as a direction, not a lab result.'
            )
          : null
      )
    )
  );
}

/* A tick keeps the row where it is for a few seconds: re-sorting at once moved
   the done habit to the bottom and slid the next one under the finger, so a
   second quick tap ticked a habit nobody meant. The renders inside the window
   (the optimistic one, the server's answer) keep the order shown at the tap;
   the first render after it sorts again.
   ponytail: a time window, nothing schedules that re-sort; a timer calling
   render() if the stale order ever shows for too long. */
const HABIT_HOLD_MS = 4000;
let habitHold = null; // { ids, until }
function heldHabitOrder(habits) {
  const sorted = sortHabitsForHome(habits);
  if (!habitHold || Date.now() > habitHold.until) return sorted;
  const at = (hb) => {
    const i = habitHold.ids.indexOf(hb.id);
    return i < 0 ? habitHold.ids.length : i;
  };
  return sorted.map((hb, i) => ({ hb, i })).sort((a, b) => at(a.hb) - at(b.hb) || a.i - b.i).map((x) => x.hb);
}

/* ---- Home: my day, in order ----
   The day as one line: what has a time sits on it in clock order with a Now
   rule between past and ahead; what has no time ("Anytime today") and what is
   still to come after today follow. Its head is the Calendar's day ruler, so
   the shape of the day reads before its list. Rows are compact: time, tick,
   title. Edit, pause and focus live in the row's "..." menu. */

/* The timeline keeps a ticked row where it is, so a fast double or triple tap
   lands on the same check again: an untick within TICK_UNDO_GUARD_MS of the
   tick is the same tap repeating, not a change of mind (the toast's Undo is). */
const TICK_UNDO_GUARD_MS = 1000;
const lastTicked = new Map();
function settledToggle(key, wasDone, run) {
  if (wasDone && Date.now() - (lastTicked.get(key) || 0) < TICK_UNDO_GUARD_MS) return undefined;
  if (!wasDone) lastTicked.set(key, Date.now());
  return run();
}

/* The account's clock as minutes since midnight, the line's one unit. */
function zoneParts(d) {
  return accountMinutes(d);
}
const hhmmOf = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

/* A row's menu as a native popover (light dismiss, Escape and top layer for
   free). Placed under its button when it opens.
   ponytail: it stays put if the page scrolls while open; close on scroll if that shows. */
let menuSeq = 0;
let dayShown = false; // phone: the timeline list unfolded
// Below 1024px Home takes the phone order (CSS .gb-dash--day, same breakpoint).
const phoneLayout = () => !window.matchMedia('(min-width: 1024px)').matches;
function RowMenu(label, items) {
  const id = 'gb-tl-menu-' + ++menuSeq;
  const pop = h(
    'div',
    { id, popover: 'auto', class: 'gb-tl-menu', role: 'menu', 'aria-label': label },
    items.map(([icon, text, run]) =>
      h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          class: 'gb-tl-menu-item',
          onclick: () => {
            pop.hidePopover();
            run();
          },
        },
        Icon(icon, { size: 16, sw: 2.4 }),
        text
      )
    )
  );
  const btn = h(
    'button',
    { type: 'button', class: 'gb-icon-btn gb-tl-more', popovertarget: id, 'aria-haspopup': 'menu', 'aria-label': label },
    Icon('ellipsis', { size: 18, sw: 2.4 })
  );
  pop.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return;
    const r = btn.getBoundingClientRect();
    pop.style.top = r.bottom + 4 + 'px';
    pop.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  });
  pop.addEventListener('toggle', (e) => {
    if (e.newState === 'open') pop.querySelector('button')?.focus();
    else if (pop.contains(document.activeElement) || document.activeElement === document.body) btn.focus();
  });
  return [btn, pop];
}

/* A reminder's notes on Home, without leaving it. One line under the title,
   clamped; a tap opens the full text in place (touch has no hover). With a
   mouse, resting on the row (or tabbing to the line) floats the whole note in
   a peek card instead, so the list never jumps. The line carries the full text
   for a screen reader; the peek is a visual copy. Opened ones are remembered
   by reminder id (openNotes): Home re-renders on any data change, from this
   device or another, and a note being read must not fold shut under the user. */
const openNotes = new Set();
function NotesLine(notes, id) {
  const text = typeof notes === 'string' ? notes.trim() : '';
  if (!text) return null;
  const open = openNotes.has(id);
  const line = h(
    'button',
    { type: 'button', class: 'gb-remnote', 'aria-expanded': open ? 'true' : 'false', 'aria-label': 'Notes: ' + text },
    Icon('text', { size: 12, sw: 2.4 }),
    h('span', { class: 'gb-remnote-text' }, text)
  );
  line.onclick = () => {
    const next = line.getAttribute('aria-expanded') !== 'true';
    line.setAttribute('aria-expanded', String(next));
    if (next) openNotes.add(id);
    else openNotes.delete(id);
  };
  return h('div', { class: 'gb-remnote-wrap' }, line, h('div', { class: 'gb-remnote-peek', 'aria-hidden': 'true' }, text));
}

function tlRow({ time, late, kind, done, paused, node, title, sub, notes, notesId, onTitle, menu, dim }) {
  const notesLine = NotesLine(notes, notesId);
  return h(
    'li',
    {
      class:
        'gb-tl-row is-' + kind + (done ? ' is-done' : '') + (paused ? ' is-paused' : '') + (dim ? ' is-dim' : '') + (notesLine ? ' has-notes' : ''),
    },
    h('span', { class: 'gb-tl-time' + (late ? ' is-late' : '') }, time || ''),
    h('span', { class: 'gb-tl-node' }, node),
    h(
      'div',
      { class: 'gb-tl-main' },
      onTitle
        ? h('button', { type: 'button', class: 'gb-tl-title', onclick: onTitle }, title)
        : h('div', { class: 'gb-tl-title' }, title),
      sub ? h('div', { class: 'gb-tl-sub' }, sub) : null,
      notesLine
    ),
    menu || null
  );
}

function DayTimeline({
  tasks,
  habits,
  reminders,
  showTasks,
  showHabits,
  showRuler,
  toggleTask,
  toggleHabit,
  onEditTask,
  onPauseTask,
  onFocusTask,
  onAddTask,
  onAddHabit,
  onOpenCalendar,
  onAddReminder,
  routine,
  onAddRoutine,
  onReminderDone,
}) {
  const today = todayKey();
  const nowMin = zoneParts(new Date());
  const timed = [];
  const anytime = [];
  const later = [];
  const rems = showRuler
    ? (reminders || []).filter((r) => occursOn(r, today)).sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99')))
    : [];

  rems.forEach((r) => {
    const done = (r.doneDates || []).includes(today);
    const row = tlRow({
      time: r.time ? sharedFormatTime(r.time) : '',
      kind: 'reminder',
      done,
      // The bell ticks today's ring off (Undo in the toast), and back on.
      node: onReminderDone
        ? h(
            'button',
            {
              type: 'button',
              class: 'gb-tl-dot gb-tl-dot--btn',
              style: { '--tag-color': (TAGS[r.tag] || TAGS.other).color },
              'aria-pressed': String(done),
              'aria-label': (done ? 'Not done: ' : 'Done for today: ') + r.text,
              onclick: () => {
                onReminderDone(r.id, today, !done);
                if (!done) toast.action(r.text + ' done for today.', 'Undo', () => onReminderDone(r.id, today, false));
              },
            },
            Icon(done ? 'check' : 'bell', { size: 13, sw: 2.6 })
          )
        : h('span', { class: 'gb-tl-dot', style: { '--tag-color': (TAGS[r.tag] || TAGS.other).color } }, Icon('bell', { size: 13, sw: 2.6 })),
      title: r.text,
      sub: r.endTime ? 'Until ' + sharedFormatTime(r.endTime) : null,
      notes: r.notes,
      notesId: r.id,
      onTitle: onOpenCalendar,
    });
    if (r.time) timed.push({ min: toMin(r.time), row });
    else anytime.push(row);
  });

  const taskRow = (t, time, late) => {
    const p = PRIORITY[t.priority] || PRIORITY.Low;
    const items = [];
    if (onEditTask) items.push(['pencil', 'Edit', () => onEditTask(t)]);
    if (onFocusTask && !t.done && !t.paused) items.push(['timer', 'Start focus', () => onFocusTask(t)]);
    if (onPauseTask && !t.done) items.push([t.paused ? 'play' : 'pause', t.paused ? 'Resume' : 'Pause', () => onPauseTask(t)]);
    const when = late && t.dueAt ? taskWhen(t.dueAt, new Date(), sharedFormatTime, (d) => fmtDate(d, 'dayMonth'), getAccountZone()) : null;
    return h(
      'div',
      { style: { display: 'contents' }, 'data-task-id': t.id },
      tlRow({
        time,
        late,
        kind: 'task',
        done: t.done,
        paused: t.paused,
        node: Check({ done: t.done, onToggle: () => settledToggle('t' + t.id, t.done, () => toggleTask(t.id)), label: t.title, list: 'tasks' }),
        title: t.title,
        sub: [
          t.priority && t.priority !== 'Low' ? h('span', { class: 'gb-tl-pri', style: { '--pri': p.dot } }, t.priority) : null,
          t.paused ? 'Paused' : when,
        ].filter(Boolean),
        onTitle: onEditTask ? () => onEditTask(t) : null,
        menu: items.length ? RowMenu('More for ' + t.title, items) : null,
      })
    );
  };

  if (showTasks) {
    (tasks || []).forEach((t) => {
      const due = t.dueAt ? new Date(t.dueAt) : null;
      const dueKey = due && !Number.isNaN(due.getTime()) ? accountDayOf(due) : null;
      const doneToday = t.done && (!t.doneAt || accountDayOf(new Date(t.doneAt)) === today);
      if (t.done && !doneToday) return; // yesterday's wins are Progress's
      if (t.paused) return void later.push(taskRow(t, '', false));
      if (!dueKey) return void anytime.push(taskRow(t, '', false));
      if (dueKey < today) {
        if (t.done) anytime.push(taskRow(t, '', false));
        else timed.push({ min: -1, row: taskRow(t, 'Late', true) });
        return;
      }
      if (dueKey > today) {
        if (!t.done) later.push(taskRow(t, fmtDate(dueKey, 'dayMonth'), false));
        return;
      }
      const m = zoneParts(due);
      // Labelled by the account's clock it is placed by (formatTime of a Date is the device's).
      timed.push({ min: m, row: taskRow(t, sharedFormatTime(hhmmOf(m)), !t.done && m < nowMin) });
    });
  }

  if (showHabits) {
    heldHabitOrder(habits || []).forEach((hb) => {
      const owed = habitDue(hb);
      const daily = (hb.cadence || 'daily') === 'daily';
      const n = hb.streak || 0;
      const row = tlRow({
        time: hb.reminderTime && owed ? sharedFormatTime(hb.reminderTime) : '',
        kind: 'habit',
        done: !!hb.doneToday,
        dim: !owed && !hb.doneToday,
        node: toggleHabit
          ? Check({
              done: !!hb.doneToday,
              onToggle: () =>
                settledToggle('h' + hb.id, !!hb.doneToday, () => {
                  habitHold = { ids: heldHabitOrder(habits).map((x) => x.id), until: Date.now() + HABIT_HOLD_MS };
                  return toggleHabit(hb.id);
                }),
              label: hb.name,
              list: 'habits',
            })
          : null,
        title: hb.name,
        sub: daily
          ? StreakChain({ streak: n, doneToday: hb.doneToday, owed })
          : h('span', { class: 'gb-chain' }, h('span', { class: 'gb-chain-n' }, Icon('flame', { size: 12 }), n + '-week')),
      });
      if (hb.reminderTime && owed) timed.push({ min: toMin(String(hb.reminderTime)), row });
      else anytime.push(row);
    });
  }

  timed.sort((a, b) => a.min - b.min);
  const rows = [];
  let nowPlaced = false;
  const nowRule = () =>
    h(
      'li',
      { class: 'gb-tl-now', 'aria-label': 'Now, ' + sharedFormatTime(hhmmOf(nowMin)) },
      h('span', { class: 'gb-tl-time' }, 'Now'),
      h('span', { class: 'gb-tl-now-line', 'aria-hidden': 'true' })
    );
  timed.forEach((it) => {
    if (!nowPlaced && it.min > nowMin) {
      rows.push(nowRule());
      nowPlaced = true;
    }
    rows.push(it.row);
  });
  if (!nowPlaced) rows.push(nowRule());

  // The ruler marks what has a time: reminders and today's timed tasks.
  const marks = rems.concat(
    showTasks
      ? (tasks || [])
          .filter((t) => !t.paused && t.dueAt && accountDayOf(new Date(t.dueAt)) === today)
          .map((t) => ({ time: hhmmOf(zoneParts(new Date(t.dueAt))), tag: 'urgent' }))
          .sort((a, b) => a.time.localeCompare(b.time))
      : []
  );
  const count = marks.length;
  // The routine as bands under the marks; its blocks are not items.
  const rt = showRuler ? validRoutine(routine) : null;
  const bands = routineBlocks(rt, today);
  const named = bands.filter((b) => !b.tail);
  const span = (b) => b.name + ' ' + sharedFormatTime(b.from) + ' to ' + sharedFormatTime(b.to);
  const rulerLabel = [plural(count, 'item'), ...named.map(span)].join(', ');
  const head = h(
    'div',
    { class: 'gb-tl-head' },
    h(
      'div',
      { class: 'gb-cal-dayhead-top' },
      h(
        'h2',
        { class: 'gb-cal-dayhead-date' },
        h('span', { class: 'wd' }, fmtDate(today, 'weekdayLong') || ''),
        h('span', { class: 'md' }, fmtDate(today, { day: 'numeric', month: 'long' }))
      ),
      count
        ? h('span', { class: 'gb-cal-dayhead-count' }, plural(count, 'item'))
        : showRuler && onAddReminder
          ? h(
              'span',
              { class: 'gb-tl-empty' },
              'Nothing scheduled',
              h('button', { type: 'button', class: 'gb-tl-add', onclick: onAddReminder }, 'Add')
            )
          : null
    ),
    showRuler
      ? h(
          'button',
          {
            type: 'button',
            class: 'gb-tl-ruler',
            'aria-label': (phoneLayout() ? 'Show the day, ' : 'Open today in Calendar, ') + rulerLabel,
            // Phone: the ruler opens the day in place; wide: Calendar on today.
            onclick: () => (phoneLayout() ? showDay(true) : onOpenCalendar && onOpenCalendar()),
          },
          DayRuler(marks, today, true, bands)
        )
      : null,
    named.length
      ? h(
          'div',
          { class: 'gb-tl-legend', 'aria-hidden': 'true' },
          [...new Map(named.map((b) => [b.kind + b.name, b])).values()].map((b) =>
            h('span', { class: 'is-' + b.kind }, b.name)
          )
        )
      : null,
    h(
      'div',
      { class: 'gb-tl-actions' },
      h(
        'button',
        { type: 'button', class: 'gb-tl-add gb-tl-toggle', 'aria-expanded': String(dayShown), onclick: () => showDay(!dayShown) },
        dayShown ? 'Hide the day' : 'Show the day'
      ),
      showRuler && !rt && onAddRoutine
        ? h('button', { type: 'button', class: 'gb-tl-add gb-tl-routine', onclick: onAddRoutine }, 'Add your routine')
        : null
    )
  );
  // Phone (CSS): the list stays folded behind "Show the day"; Pending above
  // already lists the to-dos, so a phone doesn't read every item twice.
  const showDay = (open) => {
    dayShown = open;
    card.classList.toggle('is-day-shown', open);
    const t = card.querySelector('.gb-tl-toggle');
    t.setAttribute('aria-expanded', String(open));
    t.textContent = open ? 'Hide the day' : 'Show the day';
    if (open) card.querySelector('.gb-tl-list--timed')?.scrollIntoView({ block: 'nearest', behavior: calmScroll() });
  };

  const group = (title, kids, action) =>
    kids.length || action
      ? h(
          'section',
          { class: 'gb-tl-group' },
          h('div', { class: 'gb-tl-group-head' }, h('h3', null, title), action || null),
          kids.length ? h('ul', { class: 'gb-tl-list' }, kids) : null
        )
      : null;
  const addBtns = h(
    'span',
    { class: 'gb-tl-adds' },
    showTasks && onAddTask ? h('button', { type: 'button', class: 'gb-tl-add', onclick: onAddTask }, '+ Task') : null,
    showHabits && onAddHabit ? h('button', { type: 'button', class: 'gb-tl-add', onclick: onAddHabit }, '+ Habit') : null
  );
  const card = Card({
    className: 'gb-tl' + (dayShown ? ' is-day-shown' : ''),
    children: [
      head,
      h('ul', { class: 'gb-tl-list gb-tl-list--timed' }, rows),
      group('Anytime today', anytime, addBtns),
      later.length
        ? h(
            'details',
            { class: 'gb-tl-group gb-tl-later' },
            h('summary', null, h('span', null, 'Coming up and paused'), h('span', { class: 'gb-tl-n' }, String(later.length))),
            h('ul', { class: 'gb-tl-list' }, later)
          )
        : null,
    ],
  });
  return card;
}

/* Mark a bill paid the way the Money tab's button does: stamp paidFor and book
   the expense under the id the WhatsApp path uses, so a tap on both logs one. */
function payBill(money, bill, onSaveMoney) {
  if (!(Number(bill.sub.amount) > 0)) {
    toast.error(null, 'Add an amount to ' + bill.sub.name + ' first.');
    return;
  }
  const before = normalizeMoney(money);
  const next = normalizeMoney(money);
  const sub = next.subscriptions.find((x) => x.id === bill.sub.id);
  if (!sub || (sub.paidFor || '') >= bill.month) return;
  sub.paidFor = bill.month;
  const acct = sub.accountId || ((next.accounts || []).find((a) => !a.archived && ['bank', 'card'].includes(a.kind)) || {}).id;
  next.expenses.unshift({
    id: 'sub-' + sub.id + '-' + bill.month,
    amount: sub.amount,
    category: sub.category || 'others',
    note: sub.name,
    date: todayKey(),
    createdAt: Date.now(),
    ...(acct ? { accountId: acct } : {}),
  });
  onSaveMoney(next, money);
  toast.action(sub.name + ' marked as paid.', 'Undo', () => onSaveMoney(before, next));
}

const PENDING_SHOWN = 5;
let pendingExpanded = false;

/* Today, at a glance: the score as one bar with its parts in mono, then what is
   still open, most urgent first, each a one-tap complete with Undo. Ticking a
   row re-renders Home, so the bar above moves with it. */
function TodayCard(props) {
  const {
  score,
  tasks: allTasks,
  habits,
  water,
  reminders,
  money,
  showWater,
  showReminders,
  showBills,
  toggleTask,
  toggleHabit,
  onReminderDone,
  onSaveMoney,
  } = props;
  const today = todayKey();
  const now = new Date();
  const nowMin = zoneParts(now);
  const tasks = tasksForToday(allTasks, now, getAccountZone());
  const doneTasks = tasks.filter((t) => t.done).length;
  const due = habits.filter((hb) => habitDue(hb) || hb.doneToday);
  const doneHabits = due.filter((hb) => hb.doneToday).length;
  const rems = showReminders ? (reminders || []).filter((r) => occursOn(r, today)) : [];
  const remDone = (r) => (r.doneDates || []).includes(today);
  const doneRems = rems.filter(remDone).length;
  const goal = Math.max(1, (water && water.goalMl) || 2000);
  const pct = Math.min(100, Math.round((((water && water.consumedMl) || 0) / goal) * 100));
  const s = Math.max(0, Math.min(100, Number(score) || 0));

  // Most urgent first: overdue tasks, reminders still ahead, habits not ticked,
  // tasks due later today, bills due or overdue.
  const undoToast = (title, undo) => toast.action(title + ' done.', 'Undo', undo);
  const items = [];
  const open = tasks.filter((t) => !t.done);
  const late = open.filter((t) => new Date(t.dueAt) < now).sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
  late.forEach((t) =>
    items.push({
      title: t.title,
      when: accountDayOf(new Date(t.dueAt)) < today ? 'overdue' : 'overdue · ' + sharedFormatTime(hhmmOf(zoneParts(new Date(t.dueAt)))),
      late: true,
      tick: () => (toggleTask(t.id), undoToast(t.title, () => toggleTask(t.id))),
    })
  );
  const remItem = (r, when, late) => ({
    title: r.text,
    notes: r.notes,
    notesId: r.id,
    when,
    late,
    icon: 'bell',
    tick: onReminderDone && (() => (onReminderDone(r.id, today, true), undoToast(r.text, () => onReminderDone(r.id, today, false)))),
  });
  // Missed: its time has passed today and it isn't checked off.
  rems
    .filter((r) => !remDone(r) && r.time && toMin(r.time) < nowMin)
    .sort((a, b) => a.time.localeCompare(b.time))
    .forEach((r) => items.push(remItem(r, 'missed ' + sharedFormatTime(r.time), true)));
  rems
    .filter((r) => !remDone(r) && (!r.time || toMin(r.time) >= nowMin))
    .sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99')))
    .forEach((r) =>
      items.push(remItem(r, r.time ? sharedFormatTime(r.time) : 'today', false))
    );
  if (toggleHabit)
    due
      .filter((hb) => !hb.doneToday && hb.active !== false)
      .forEach((hb) =>
        items.push({
          title: hb.name,
          when: hb.reminderTime ? sharedFormatTime(hb.reminderTime) : 'habit',
          tick: () => (toggleHabit(hb.id), undoToast(hb.name, () => toggleHabit(hb.id))),
        })
      );
  open
    .filter((t) => !late.includes(t))
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)))
    .forEach((t) =>
      items.push({
        title: t.title,
        when: sharedFormatTime(hhmmOf(zoneParts(new Date(t.dueAt)))),
        tick: () => (toggleTask(t.id), undoToast(t.title, () => toggleTask(t.id))),
      })
    );
  if (showBills && onSaveMoney)
    billsDue(money, today).forEach((b) =>
      items.push({
        title: b.sub.name,
        when: b.overdue ? 'overdue' : 'due today',
        late: b.overdue,
        icon: 'wallet',
        tick: () => payBill(money, b, onSaveMoney),
      })
    );

  const total = tasks.length + due.length + rems.length;
  const best = topStreaks(habits);
  const allDone = total > 0 && !items.length;
  const heading = allDone ? 'All done for today' : s >= 70 ? "You're on track" : s > 0 ? 'Keep it going' : 'Your day starts here';
  const stat = (label, value) => h('span', { class: 'gb-strip-stat' }, h('span', null, label), h('b', null, value));
  const shown = pendingExpanded ? items : items.slice(0, PENDING_SHOWN);
  const more = items.length - shown.length;
  const card = Card({
    className: 'gb-today',
    children: [
      h(
        'section',
        { class: 'gb-strip', 'aria-label': 'Today’s progress' },
        h(
          'div',
          { class: 'gb-strip-top' },
          h('h2', { class: 'gb-strip-title' }, heading),
          h('span', { class: 'gb-strip-pct' }, allDone && best.days ? best.days + '-day streak' : s + '%')
        ),
        h(
          'div',
          { class: 'gb-strip-bar', role: 'progressbar', 'aria-label': 'Daily score', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(s) },
          h('span', { style: { width: s + '%' } })
        ),
        h(
          'div',
          { class: 'gb-strip-stats' },
          due.length ? stat('Habits', doneHabits + '/' + due.length) : null,
          tasks.length ? stat('Tasks', doneTasks + '/' + tasks.length) : null,
          rems.length ? stat('Reminders', doneRems + '/' + rems.length) : null,
          showWater && water ? stat('Water', pct + '%') : null
        )
      ),
      h(
        'section',
        { class: 'gb-pending', 'aria-label': 'Still to do today' },
        h(
          'div',
          { class: 'gb-pending-head' },
          h('h3', null, 'Pending'),
          items.length ? h('span', { class: 'gb-tl-n' }, String(items.length)) : null
        ),
        items.length
          ? h(
              'ul',
              { class: 'gb-pending-list' },
              shown.map((it) => {
                const notes = NotesLine(it.notes, it.notesId);
                const title = h('span', { class: 'gb-pending-title', title: it.title }, it.icon ? Icon(it.icon, { size: 14, sw: 2.4 }) : null, h('span', null, it.title));
                return h(
                  'li',
                  { class: 'gb-pending-row' + (notes ? ' has-notes' : '') },
                  it.tick
                    ? Check({ onToggle: it.tick, label: it.title, list: 'pending' })
                    : h('span', { class: 'gb-tl-dot' }, Icon(it.icon || 'circle', { size: 13, sw: 2.6 })),
                  notes ? h('div', { class: 'gb-pending-main' }, title, notes) : title,
                  h('span', { class: 'gb-pending-when' + (it.late ? ' is-late' : '') }, it.when)
                );
              })
            )
          : h('p', { class: 'gb-pending-calm' }, total ? 'Nothing left for today.' : 'Nothing due today. Add a task or habit to plan it.'),
        more
          ? h(
              'button',
              {
                type: 'button',
                class: 'gb-tl-add gb-pending-more',
                onclick: () => {
                  pendingExpanded = true;
                  const next = TodayCard(props);
                  card.replaceWith(next);
                  refreshIcons();
                  next.querySelectorAll('.gb-pending-row')[PENDING_SHOWN]?.querySelector('button')?.focus();
                },
              },
              '+' + more + ' more'
            )
          : null
      ),
    ],
  });
  return card;
}

/* Sleep, mood and a glass of water as one inline row; the one-tap check-in
   questions (WellnessQuick) sit above it while they are open. */
function WellnessRow({ wellness, water, showWater, phoneNight, onAddSleep, onAddMood, onConfirmSleep, onQuickMood, onQuickAddWater, asked }) {
  const key = todayKey();
  const sleep = wellness && wellness.sleepByDate ? wellness.sleepByDate[key] : null;
  const mood = wellness && wellness.moodByDate ? wellness.moodByDate[key] : null;
  const hours = sleepHours(sleep);
  const usual = !sleep && onConfirmSleep ? sleepToConfirm(wellness && wellness.sleepByDate, key, new Date(), phoneNight) : null;
  const askMood = !mood && !!onQuickMood;
  const quick = WellnessQuick({ usual, askMood, onConfirmSleep, onQuickMood, onAddSleep });
  const goal = Math.max(1, (water && water.goalMl) || 2000);
  const pct = Math.min(100, Math.round((((water && water.consumedMl) || 0) / goal) * 100));
  const chip = (icon, label, value, onclick, aria) =>
    h('button', { type: 'button', class: 'gb-well-chip', onclick, 'aria-label': aria }, Icon(icon, { size: 16, sw: 2.4 }), h('span', null, label), value ? h('b', null, value) : null);
  const chips = [
    (sleep || !(usual || asked === 'sleep')) && chip('moon', 'Sleep', hours == null ? 'Log' : hours + 'h', onAddSleep, hours == null ? 'Log sleep' : 'Sleep ' + hours + ' hours, edit'),
    (mood || !(askMood || asked === 'mood')) && chip('smile-plus', 'Mood', mood ? sentence(mood.mood) : 'Log', onAddMood, mood ? 'Mood ' + mood.mood + ', edit' : 'Log mood'),
    showWater && water && onQuickAddWater && asked !== 'water' && chip('droplets', pct + '%', '+250 ml', () => onQuickAddWater(250), 'Log 250 ml of water, ' + pct + '% of goal so far'),
  ].filter(Boolean);
  if (!quick && !chips.length) return null;
  return h('div', { class: 'gb-well' }, quick, chips.length ? h('div', { class: 'gb-well-row' }, chips) : null);
}

/* Outlook and Plan my day as one suggestion: the strongest pattern, then the
   button that turns the day into a plan, with what is still open beside it. */
function SuggestCard({ outlookData, onDismissInsight, onInsightAction, plan }) {
  const o = outlookData ? OutlookCard({ outlook: outlookData, onDismissInsight, onInsightAction }) : null;
  const rows = o ? [...o[1].childNodes] : [];
  if (!rows.length && !plan) return null;
  // Phone (CSS): one row, the insight's title + Plan my day; the rows open under it.
  const insight = outlookData && outlookData.insight;
  const lead = insight ? insight.title : rows.length ? 'Your outlook' : 'Turn today into a plan';
  const panel = rows.length ? h('div', { class: 'gb-suggest-panel', hidden: true }) : null;
  const compact = h(
    'div',
    { class: 'gb-suggest-compact' },
    h(
      'div',
      { class: 'gb-suggest-line' },
      panel
        ? h(
            'button',
            {
              type: 'button',
              class: 'gb-suggest-lead',
              'aria-expanded': 'false',
              onclick: (e) => {
                const open = panel.hidden;
                if (open && !panel.firstChild) {
                  const again = OutlookCard({ outlook: outlookData, onDismissInsight, onInsightAction });
                  panel.append(...again[1].childNodes);
                  refreshIcons();
                }
                panel.hidden = !open;
                e.currentTarget.setAttribute('aria-expanded', String(open));
              },
            },
            Icon(insight ? insight.icon : 'sparkles', { size: 16, color: 'var(--brand)' }),
            h('span', { title: lead }, lead),
            Icon('chevron-down', { size: 16 })
          )
        : h('span', { class: 'gb-suggest-ask', title: lead }, lead),
      plan
        ? h('button', { type: 'button', class: 'gb-btn gb-btn--primary gb-btn--compact', onclick: plan.onPlanToday }, Icon('sparkles', { size: 16, sw: 2.5 }), 'Plan my day')
        : null
    ),
    panel
  );
  return Card({
    className: 'gb-suggest',
    children: [
      compact,
      rows.length ? h('div', { class: 'gb-suggest-rows' }, rows) : null,
      plan
        ? h(
            'div',
            { class: 'gb-suggest-foot' },
            plan.chips.length ? h('div', { class: 'gb-coach-chiprow' }, plan.chips) : h('span', { class: 'gb-suggest-ask' }, 'Turn today into a plan'),
            h('button', { type: 'button', class: 'gb-btn gb-btn--primary gb-btn--compact', onclick: plan.onPlanToday }, Icon('sparkles', { size: 16, sw: 2.5 }), 'Plan my day')
          )
        : null,
    ],
  });
}

/* ---- Mini Calendar Card ---- */
/* app.js repaints the mini calendar in place (rerenderHomeMiniCalendarIfActive)
   without a features prop; it keeps the ones ScreenDashboard last rendered with. */
let homeFeatures = null;
let miniCalMonth = false; // phone: week strip (false) or the whole month

function MiniCalendarCard({
  features = homeFeatures,
  tasks,
  reminders,
  foodSummary,
  dayFoodLoading,
  dayFoodError,
  calYear,
  calMonth,
  selectedDate,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
  onRetryFood,
}) {
  const MONTHS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const foodOn = !features || features.food !== false;

  // The app's date style ("Sun, 11 Oct", i18n.js), not a hand-built "Sun, October 11".
  const prettyDate = (key) => fmtDate(key, 'weekdayDate');
  const formatTime = (value) => sharedFormatTime(value, 'Any time');
  function prettyTaskTime(iso) {
    if (!iso) return 'No due time';
    try {
      return sharedFormatTime(iso, 'Due');
    } catch (_) {
      return 'Due';
    }
  }
  function keyFromInstant(iso) {
    if (!iso) return '';
    const dt = new Date(iso);
    // The account's day, the one the grid marks as today and Home's Today card files by.
    return Number.isNaN(dt.getTime()) ? '' : accountDayOf(dt);
  }
  // Bucketed by day once per render: the 42-cell grid used to re-filter every
  // task (two Date parses each) per cell.
  const dueByKey = new Map();
  const doneByKey = new Map();
  const bucket = (map, key, t) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(t);
  };
  for (const t of tasks || []) {
    bucket(dueByKey, keyFromInstant(t.dueAt), t);
    if (t.done) bucket(doneByKey, keyFromInstant(t.doneAt), t);
  }
  function dueTasksOn(key) {
    return (dueByKey.get(key) || [])
      .slice()
      .sort((a, b) => String(a.dueAt || '').localeCompare(String(b.dueAt || '')));
  }
  function completedTasksOn(key) {
    return (doneByKey.get(key) || [])
      .slice()
      .sort((a, b) => String(a.doneAt || '').localeCompare(String(b.doneAt || '')));
  }
  function remindersOn(key) {
    return (reminders || [])
      .filter((rem) => occursOn(rem, key))
      .sort((a, b) => String(a.time || '99:99').localeCompare(String(b.time || '99:99')));
  }

  const firstDow = new Date(calYear, calMonth, 1).getDay();
  const today = todayKey();
  const selectedDueTasks = dueTasksOn(selectedDate);
  const selectedCompletedTasks = completedTasksOn(selectedDate);
  const selectedReminders = remindersOn(selectedDate);
  const selectedFood = foodSummary && Array.isArray(foodSummary.entries) ? foodSummary.entries : [];

  const dowRow = h(
    'div',
    { class: 'gb-mini-cal-dow' },
    DOW.map((d) => h('span', { class: 'gb-mini-cal-dow-cell' }, d[0]))
  );

  const cells = [];
  const startDay = 1 - firstDow;
  // The week strip (phone): the row holding the selected day, else today, else the first.
  const rowOf = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    if (y !== calYear || m - 1 !== calMonth) return -1;
    return Math.floor((d - startDay) / 7) * 7;
  };
  const weekStart = Math.max(0, rowOf(selectedDate) >= 0 ? rowOf(selectedDate) : rowOf(today));
  for (let i = 0; i < 42; i++) {
    const dt = new Date(calYear, calMonth, startDay + i);
    const key = dateKey(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const inMonth = dt.getFullYear() === calYear && dt.getMonth() === calMonth;
    // Only what is still to do: a done or paused task is not a busy day.
    const taskCount = dueTasksOn(key).filter((t) => !t.done && !t.paused).length;
    const rems = remindersOn(key);
    // A daily reminder put a "1" on every day ahead, so the badge said nothing.
    // The number counts one-off items only; a repeating one is a dot, and a day
    // with nothing but its routine still reads as free.
    const repeating = rems.filter((r) => r.repeat && r.repeat !== 'none').length;
    const reminderCount = rems.length - repeating;
    const total = taskCount + reminderCount;
    const isFree = total === 0 && key >= today;
    const cls =
      'gb-mini-cal-day' +
      (i >= weekStart && i < weekStart + 7 ? ' is-week' : '') +
      (inMonth ? '' : ' is-other-month') +
      (key === today ? ' is-today' : '') +
      (key === selectedDate ? ' is-selected' : '') +
      (taskCount ? ' has-tasks' : '') +
      (reminderCount ? ' has-reminders' : '') +
      (isFree ? ' is-free' : '');

    cells.push(
      h(
        'button',
        {
          type: 'button',
          class: cls,
          'aria-label':
            prettyDate(key) +
            ', ' +
            (total ? plural(total, 'item') : 'free') +
            (repeating ? ', ' + plural(repeating, 'repeating reminder') : ''),
          onclick: () => onSelectDate(key),
        },
        h('span', { class: 'num' }, String(dt.getDate())),
        // Not rendered (flex container), but it makes the text "12 3" rather than
        // "123", which the label ("Mon, October 12, 3 items") then contains.
        ' ',
        total
          ? h('span', { class: 'badge' }, String(total))
          : repeating
            ? h('span', { class: 'gb-mini-cal-rep' })
            : null
      )
    );
  }

  function daySection(title, count, items, emptyText) {
    return h(
      'div',
      { class: 'gb-mini-cal-section' },
      h(
        'div',
        { class: 'gb-mini-cal-section-head' },
        h('span', { class: 'gb-mini-cal-section-title' }, title),
        h('span', { class: 'gb-mini-cal-section-count' }, String(count))
      ),
      items,
      !count ? h('div', { class: 'gb-mini-cal-empty' }, emptyText) : null
    );
  }

  let foodContent = null;
  if (dayFoodLoading && !selectedFood.length) {
    foodContent = h(
      'div',
      { class: 'gb-mini-cal-empty gb-mini-cal-empty--loading' },
      h('span', { class: 'gb-spinner', 'aria-hidden': 'true' }),
      h('span', null, 'Loading food entries…')
    );
  } else if (dayFoodError && !selectedFood.length) {
    foodContent = h(
      'div',
      { class: 'gb-mini-cal-empty gb-mini-cal-empty--error' },
      h('div', null, dayFoodError),
      h(
        'button',
        {
          type: 'button',
          class: 'gb-btn gb-btn--secondary gb-mini-cal-retry',
          onclick: () => onRetryFood && onRetryFood(selectedDate),
        },
        'Retry'
      )
    );
  } else if (selectedFood.length) {
    foodContent = h(
      'div',
      { class: 'gb-mini-cal-items' },
      selectedFood.map((item) =>
        h(
          'div',
          { class: 'gb-mini-cal-item' },
          h(
            'div',
            { class: 'gb-mini-cal-item-main' },
            h('div', { class: 'gb-mini-cal-item-title' }, item.foodName),
            h(
              'div',
              { class: 'gb-mini-cal-item-sub' },
              foodAmount(item) + ' · ' + item.kcalEstimated + ' kcal'
            )
          ),
          h('span', { class: 'gb-mini-cal-pill' }, item.mealType || 'meal')
        )
      )
    );
  }

  const card = Card({
    className: 'gb-mini-cal-card' + (miniCalMonth ? ' is-month' : '') + (selectedDate === today ? ' is-on-today' : ''),
    children: [
      h(
        'div',
        { class: 'gb-mini-cal-header' },
        h(
          'button',
          {
            type: 'button',
            class: 'gb-mini-cal-nav-btn',
            onclick: onPrevMonth,
            title: 'Previous month',
            'aria-label': 'Previous month',
          },
          Icon('chevron-left', { size: 16 })
        ),
        h('span', { class: 'gb-mini-cal-month' }, MONTHS[calMonth] + ' ' + calYear),
        h(
          'button',
          {
            type: 'button',
            class: 'gb-mini-cal-nav-btn',
            onclick: onNextMonth,
            title: 'Next month',
            'aria-label': 'Next month',
          },
          Icon('chevron-right', { size: 16 })
        )
      ),
      dowRow,
      h('div', { class: 'gb-mini-cal-grid' }, cells),
      h(
        'div',
        { class: 'gb-mini-cal-legend' },
        h(
          'span',
          { class: 'gb-mini-cal-legend-item' },
          h('span', { class: 'dot has-tasks' }),
          'Tasks'
        ),
        h(
          'span',
          { class: 'gb-mini-cal-legend-item' },
          h('span', { class: 'dot has-reminders' }),
          'Reminders'
        ),
        h(
          'span',
          { class: 'gb-mini-cal-legend-item' },
          h('span', { class: 'dot is-repeating' }),
          'Repeating'
        ),
        h('span', { class: 'gb-mini-cal-legend-item' }, h('span', { class: 'dot is-free' }), 'Free')
      ),
      h('div', { class: 'gb-mini-cal-day-title' }, prettyDate(selectedDate)),
      daySection(
        'Tasks due',
        selectedDueTasks.length,
        selectedDueTasks.length
          ? h(
              'div',
              { class: 'gb-mini-cal-items' },
              selectedDueTasks.map((t) =>
                h(
                  'div',
                  { class: 'gb-mini-cal-item' },
                  h(
                    'div',
                    { class: 'gb-mini-cal-item-main' },
                    h('div', { class: 'gb-mini-cal-item-title' }, t.title),
                    h('div', { class: 'gb-mini-cal-item-sub' }, prettyTaskTime(t.dueAt))
                  ),
                  t.done ? h('span', { class: 'gb-mini-cal-pill is-done' }, 'Done') : null
                )
              )
            )
          : null,
        'No tasks due on this day.'
      ),
      daySection(
        'Tasks completed',
        selectedCompletedTasks.length,
        selectedCompletedTasks.length
          ? h(
              'div',
              { class: 'gb-mini-cal-items' },
              selectedCompletedTasks.map((t) =>
                h(
                  'div',
                  { class: 'gb-mini-cal-item is-done' },
                  h(
                    'div',
                    { class: 'gb-mini-cal-item-main' },
                    h('div', { class: 'gb-mini-cal-item-title' }, t.title),
                    h(
                      'div',
                      { class: 'gb-mini-cal-item-sub' },
                      'Completed ' + prettyTaskTime(t.doneAt)
                    )
                  )
                )
              )
            )
          : null,
        'No completed tasks on this day.'
      ),
      foodOn ? daySection('Food', selectedFood.length, foodContent, 'No food logged for this day.') : null,
      foodOn && foodSummary && typeof foodSummary.totalCalories === 'number'
        ? h(
            'div',
            { class: 'gb-mini-cal-total' },
            'Total food: ' + foodSummary.totalCalories + ' kcal'
          )
        : null,
      daySection(
        'Reminders',
        selectedReminders.length,
        selectedReminders.length
          ? h(
              'div',
              { class: 'gb-mini-cal-items' },
              selectedReminders.map((rem) =>
                h(
                  'div',
                  { class: 'gb-mini-cal-item' },
                  h(
                    'div',
                    { class: 'gb-mini-cal-item-main' },
                    h('div', { class: 'gb-mini-cal-item-title' }, rem.text),
                    h(
                      'div',
                      { class: 'gb-mini-cal-item-sub' },
                      formatTime(rem.time) +
                        (rem.repeat && rem.repeat !== 'none' ? ' · ' + rem.repeat : '')
                    )
                  ),
                  h('span', { class: 'gb-mini-cal-pill is-tag' }, rem.tag || 'other')
                )
              )
            )
          : null,
        'No reminders for this day.'
      ),
      // Phone only (CSS): the week strip opens to the month in place.
      h(
        'button',
        {
          type: 'button',
          class: 'gb-tl-add gb-mini-cal-toggle',
          'aria-expanded': String(miniCalMonth),
          onclick: () => {
            miniCalMonth = !miniCalMonth;
            card.classList.toggle('is-month', miniCalMonth);
            card.querySelector('.gb-mini-cal-toggle').setAttribute('aria-expanded', String(miniCalMonth));
            card.querySelector('.gb-mini-cal-toggle').textContent = miniCalMonth ? 'Week' : 'Month';
          },
        },
        miniCalMonth ? 'Week' : 'Month'
      ),
    ],
  });
  return card;
}

/* HOME_WIDGETS and resolveHomeLayout live in home-order.js (DOM-free, so they
   have a node test); re-exported below for the callers that import them here. */

/* ---- Goals widget ----
   The nearest open goals: days to the target, the next unticked milestone, the
   day tracker's count. The whole card opens Goals; nothing is edited here. */
/* Home's way to Family's meal plan, once there is a family: Family sat last in
   More, and nothing on Home said a plan existed (NEW-3). One row, one tap.
   ponytail: an entry, not the plan itself; showing the next meal means
   fetching /api/family/meal-plan on Home, add it if the row proves too thin. */
function FamilyMealsCard({ onOpen }) {
  return Card({
    className: 'gb-home-family',
    children: [
      h('div', { class: 'gb-card-titleline' }, Icon('utensils', { size: 18, sw: 2.4 }), 'Family meals'),
      h(
        'button',
        { type: 'button', class: 'gb-onboard-step', onclick: onOpen },
        h('span', { class: 'gb-onboard-step-ic' }, Icon('users', { size: 16, sw: 2.4 })),
        h(
          'span',
          { class: 'gb-onboard-step-tx' },
          h('span', { class: 'gb-onboard-step-l' }, 'Meals today'),
          h('span', { class: 'gb-onboard-step-h' }, 'Breakfast to dinner, planned for everyone')
        ),
        Icon('chevron-right', { size: 16, sw: 2.4 })
      ),
    ],
  });
}

function GoalsCard({ goals, goalProgress, onOpenGoals }) {
  const rows = homeGoals(goals, goalProgress, todayKey());
  const dueLine = (r) => {
    if (r.daysLeft == null) return 'No target date';
    if (r.daysLeft < 0) return 'Overdue by ' + plural(-r.daysLeft, 'day');
    if (r.daysLeft === 0) return 'Due today';
    return plural(r.daysLeft, 'day') + ' left';
  };
  return Card({
    className: 'gb-home-goals',
    children: [
      h('h2', { class: 'gb-card-titleline' }, Icon('target', { size: 18, sw: 2.4 }), 'Goals'),
      rows.length
        ? h(
            'div',
            { class: 'gb-timeline-list' },
            rows.map((r) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'gb-timeline-row gb-home-goal',
                  style: {
                    width: '100%',
                    textAlign: 'left',
                    background: 'none',
                    border: 0,
                    padding: 0,
                    cursor: 'pointer',
                  },
                  'aria-label': r.goal.title + ', ' + dueLine(r) + '. Open Goals',
                  onclick: onOpenGoals,
                },
                h('span', { class: 'gb-timeline-dot' }),
                h(
                  'span',
                  { class: 'gb-timeline-copy' },
                  h('strong', null, r.goal.title),
                  h(
                    'small',
                    r.daysLeft != null && r.daysLeft < 0
                      ? { style: { color: 'var(--brand-ink)', fontWeight: 600 } }
                      : null,
                    [
                      dueLine(r),
                      r.nextMilestone ? 'Next: ' + r.nextMilestone : null,
                      r.days ? r.days.done + '/' + r.days.total + ' days' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  )
                )
              )
            )
          )
        : h(
            'div',
            { class: 'gb-empty-slim' },
            'No open goals. ',
            h(
              'button',
              {
                type: 'button',
                class: 'gb-btn gb-btn--ghost gb-btn--compact',
                onclick: onOpenGoals,
              },
              'Set one'
            )
          ),
    ],
  });
}

function ScreenDashboard({
  features,
  breakDays, // break.js: days owed nothing, for the top insight
  tasks,
  toggleTask,
  habits,
  toggleHabit,
  goals,
  goalProgress,
  onOpenGoals,
  onOpenCalendar,
  onAddReminder,
  onReminderDone,
  routine,
  onAddRoutine,
  score,
  water,
  wellness,
  phoneNight,
  waterUsualHours,
  autopilot,
  stepsGoal,
  onReviewed,
  onReviewChange,
  onStepsGoal,
  reminders,
  foodSummary,
  dayFoodLoading,
  dayFoodError,
  onAddTask,
  onAddTodayTask,
  inFamily,
  onOpenFamily,
  onEditTask,
  onPauseTask,
  onFocusTask,
  onAddHabit,
  calYear,
  calMonth,
  selectedDate,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
  onRetryFood,
  onPlanToday,
  onAddSleep,
  onAddMood,
  onStarterPack,
  remindersAsk,
  onEnableReminders,
  setupPending,
  onConfirmSleep,
  onQuickMood,
  onOnboardDismiss,
  onAddSuggestedReminder,
  food,
  money,
  onSaveMoney,
  requestReceiptScan,
  expenseGuess,
  onOpenMoney,
  onQuickAddWater,
  homeLayout,
  quickAdd,
  trends,
  insightHistory,
  dismissedInsights,
  onDismissInsight,
  onInsightAction,
  breakEntry,
}) {
  const on = (k) => !features || features[k] !== false;
  homeFeatures = features || null;
  const any = (o) => !!o && Object.keys(o).length > 0;
  const layout = resolveHomeLayout(homeLayout);
  const wellnessOnHome = layout.some((i) => i.id === 'wellness' && i.enabled);
  // Before you've added anything, the checklist IS the screen. Every widget
  // below it renders its own "nothing yet" state, so a new account used to open
  // on nine empty cards saying the same thing three ways — a checklist, a zero
  // score and a row of grey chips. One instruction beats nine blanks. Dismissing
  // the checklist (or adding anything at all) brings the full Home back. Any
  // data counts: an account with reminders and expenses but no task used to
  // see only the checklist, its own reminders and spending hidden behind it.
  const started =
    (tasks || []).length > 0 ||
    (habits || []).length > 0 ||
    (reminders || []).length > 0 ||
    (money && ['expenses', 'income', 'transfers'].some((k) => (money[k] || []).length > 0)) ||
    (food && (food.entries || []).length > 0) ||
    (water && (water.entries || []).length > 0) ||
    (wellness && (any(wellness.moodByDate) || any(wellness.sleepByDate))) ||
    !!inFamily;
  // First run's plan sheet is open over Home: a checklist behind it counting
  // its own steps ("4 quick steps" under "Step 1 of 3") said two things at once.
  if (setupPending && !started) return h('div', { class: 'gb-rise gb-dash gb-dash--single' });
  // The mood step stays for the checklist's lifetime (a fixed step list): while
  // the checklist is up, an empty wellness card is not on Home to ask instead.
  const onboardMood = onAddMood;
  const onboard = OnboardingCard({
    tasks,
    habits,
    wellness,
    onAddHabit,
    onAddTask,
    onAddTodayTask,
    onAddMood: onboardMood,
    onStarterPack,
    remindersAsk,
    onEnableReminders,
    onOnboardDismiss,
  });
  // The checklist's "Log how you feel" step is showing while no mood exists yet.
  const onboardAsksMood = !!onboard && !!onboardMood && !(wellness && any(wellness.moodByDate));
  const one = oneThingFor({
    tasks,
    habits,
    water,
    wellness,
    money,
    phoneNight,
    waterUsualHours,
    autopilot,
    stepsGoal,
    onReviewed,
    onReviewChange,
    onStepsGoal,
    features,
    skipKinds: onboardAsksMood ? ['mood'] : [],
    toggleTask,
    toggleHabit,
    onOpenMoney,
    onConfirmSleep,
    onAddSleep,
    onQuickAddWater,
    onAddMood,
  });
  const oneKind = one && one.kind;
  const planSkip = [oneKind];
  if (wellnessOnHome) planSkip.push('sleep', 'mood', 'water');
  if (onboardAsksMood) planSkip.push('mood');

  // One renderer per widget id. Each returns the card node(s) for that widget.
  // The timeline carries both habits and tasks, and the suggestion card both
  // Outlook and Plan my day: the first of each pair in the layout draws it with
  // whatever of the pair is enabled; the second renders nothing.
  const enabled = (id) => {
    const item = layout.find((i) => i.id === id);
    const def = HOME_WIDGETS.find((w) => w.id === id);
    return !!item && item.enabled && !(def && def.feature && !on(def.feature));
  };
  let timelineDrawn = false;
  let suggestDrawn = false;
  const timeline = () => {
    if (timelineDrawn) return null;
    timelineDrawn = true;
    return DayTimeline({
      tasks,
      habits,
      reminders,
      showTasks: enabled('tasks'),
      showHabits: enabled('habits'),
      showRuler: on('calendar'),
      toggleTask,
      toggleHabit,
      onEditTask,
      onPauseTask,
      onFocusTask,
      onAddTask,
      onAddHabit,
      onOpenCalendar,
      onAddReminder,
      routine,
      onAddRoutine,
      onReminderDone,
    });
  };
  const suggest = () => {
    if (suggestDrawn) return null;
    suggestDrawn = true;
    const outlookData =
      enabled('outlook') && outlook
        ? outlook({
            trends,
            wellness,
            money,
            habits,
            tasks,
            goals: (goals || []).flatMap((s) => s.goals || []),
            goalProgress,
            history: insightHistory || undefined,
            features,
            dismissed: dismissedInsights,
            zone: getAccountZone(),
            breakDays,
          })
        : null;
    const plan = enabled('plan')
      ? {
          onPlanToday,
          chips: planChips({ water: on('water') ? water : null, wellness, onQuickAddWater, onAddSleep, onAddMood, skip: planSkip }),
        }
      : null;
    return SuggestCard({ outlookData, onDismissInsight, onInsightAction, plan });
  };
  const renderers = {
    // A turned-off feature drops out of the cards that summarise it, not just its own card.
    score: () =>
      TodayCard({
        score,
        tasks,
        habits: on('habits') ? habits : [],
        water,
        reminders,
        money,
        showWater: on('water'),
        showReminders: on('calendar'),
        showBills: on('money'),
        toggleTask,
        toggleHabit: on('habits') ? toggleHabit : null,
        onReminderDone,
        onSaveMoney,
      }),
    outlook: suggest,
    plan: suggest,
    wellness: () =>
      WellnessRow({
        wellness,
        water,
        showWater: on('water'),
        phoneNight,
        onAddSleep,
        onAddMood,
        onConfirmSleep: oneKind === 'sleep' ? null : onConfirmSleep,
        onQuickMood: oneKind === 'mood' ? null : onQuickMood,
        onQuickAddWater,
        asked: oneKind,
      }),
    tasks: timeline,
    calendar: () =>
      MiniCalendarCard({
        features,
        tasks,
        reminders,
        foodSummary,
        dayFoodLoading,
        dayFoodError,
        calYear,
        calMonth,
        selectedDate,
        onSelectDate,
        onPrevMonth,
        onNextMonth,
        onRetryFood,
      }),
    habits: timeline,
    goals: () => GoalsCard({ goals, goalProgress, onOpenGoals }),
    reminders: () =>
      ReminderSuggestionsCard({ habits, water, wellness, reminders, onAddSuggestedReminder }),
    money: () => MoneyHomeCard({ money, onSaveMoney, onOpen: onOpenMoney, requestReceiptScan, expenseGuess }),
    family: () => (inFamily && onOpenFamily ? FamilyMealsCard({ onOpen: onOpenFamily }) : null),
  };

  const blockFor = (item) => {
    if (!item || !item.enabled) return null;
    const def = HOME_WIDGETS.find((w) => w.id === item.id);
    if (!def || (def.feature && !on(def.feature))) return null; // respect feature toggles
    const content = renderers[item.id] && renderers[item.id]();
    if (!content) return null;
    const kids = Array.isArray(content) ? content : [content];
    return h('div', { class: 'gb-dash-block gb-w-' + item.id }, ...kids);
  };
  // A young account (the checklist is still up): what it has comes first, the
  // habits it just made on top so the first tick needs no scrolling, then the
  // checklist as the next steps. A widget with nothing in it yet stays out
  // (its first action is a checklist step) and joins once it has data. It used
  // to be the full layout, the new habits ~1,900 px down under eight empties.
  const hasMoney = !!money && ['expenses', 'income', 'transfers'].some((k) => (money[k] || []).length > 0);
  const has = {
    habits: (habits || []).length > 0,
    goals: allGoals(goals).some((g) => !g.completed),
    calendar: (tasks || []).length > 0 || (reminders || []).length > 0,
    tasks: (tasks || []).length > 0,
    wellness: !!wellness && (any(wellness.moodByDate) || any(wellness.sleepByDate)),
    score: score > 0,
    money: hasMoney,
    // No empty state, and Home is its only door: left out, Plan my day was unreachable until the checklist went.
    plan: true,
    family: !!inFamily,
  };
  const young = !!onboard && started;
  const pick = (id) => (has[id] ? blockFor(layout.find((item) => item.id === id)) : null);
  const blocks = young
    ? [pick('habits'), pick('family'), h('div', { class: 'gb-dash-block' }, onboard), ...['plan', 'goals', 'calendar', 'tasks', 'wellness', 'score', 'money'].map(pick)].filter(Boolean)
    : [];

  // Quick add is always first and is not a widget: one sentence logs anything,
  // so it can't be hidden or reordered from the Home layout.
  const qa = quickAdd
    ? h('div', { class: 'gb-dash-block gb-dash-qa' }, Card({ children: [quickAdd] }))
    : null;
  if (onboard && !started) {
    return h(
      'div',
      { class: 'gb-rise gb-dash gb-dash--single gb-dash--onboarding' },
      qa,
      h('div', { class: 'gb-dash-block' }, onboard)
    );
  }
  const pins = [
    breakEntry ? h('div', { class: 'gb-dash-block gb-dash-pin' }, breakEntry) : null,
    one ? h('div', { class: 'gb-dash-block gb-dash-pin' }, OneThingCard(one)) : null,
  ];
  if (young) {
    blocks.unshift(...pins.filter(Boolean));
    if (qa) blocks.unshift(qa);
    const root = h('div', { class: 'gb-rise gb-dash gb-dash--single' }, ...blocks);
    requestAnimationFrame(() => balanceHome(root));
    return root;
  }
  // My day, in order: the score strip, Quick add and the suggestion on top; the
  // day's timeline and the wellness row; then the compact cards in layout order.
  // Desktop puts the timeline on the left and everything else on the right.
  const zone = { score: 'top', outlook: 'top', plan: 'top', habits: 'main', tasks: 'main', wellness: 'main' };
  const top = [];
  const main = [];
  const rest = [];
  layout.forEach((item) => {
    const b = blockFor(item);
    if (b) (zone[item.id] === 'top' ? top : zone[item.id] === 'main' ? main : rest).push(b);
  });
  const stripAt = top.findIndex((b) => b.querySelector('.gb-strip'));
  top.splice(stripAt + 1, 0, qa, ...pins);
  rest.forEach((b) => b.classList.add('gb-day-later')); // phone order, wherever balanceDay puts it
  const root = h(
    'div',
    { class: 'gb-rise gb-dash gb-dash--day' },
    h('div', { class: 'gb-day-top' }, top.filter(Boolean)),
    h('div', { class: 'gb-day-main' }, main),
    h('div', { class: 'gb-day-rest' }, rest)
  );
  requestAnimationFrame(() => balanceDay(root));
  return root;
}

/* Desktop: the timeline stood alone on the left while every card stacked on the
   right, half the page empty beside the calendar. Deal the rest cards, in
   order, under whichever column is shorter. Phone (zones display: contents, so
   both offsetLeft 0) is left alone.
   ponytail: measured once per render, like balanceHome; a resize across 1024px
   keeps the deal until the next render. */
function balanceDay(root) {
  if (!root.isConnected) return;
  const [top, main, rest] = ['.gb-day-top', '.gb-day-main', '.gb-day-rest'].map((s) => root.querySelector(s));
  if (main.offsetLeft === top.offsetLeft) return;
  const items = [...rest.children];
  const heights = items.map((el) => el.offsetHeight); // all before any move: one layout
  let left = main.offsetHeight;
  let right = top.offsetHeight;
  items.forEach((el, i) => {
    if (left < right) {
      main.appendChild(el);
      left += heights[i] + 16; // .gb-dash-block's margin-bottom on desktop
    } else {
      right += heights[i] + 16;
    }
  });
}

/* CSS columns split the widgets in source order, and a block can't break, so a
   700px calendar sat on the knife edge: 1280px Home ended its columns 700px
   apart either way. Once laid out (before the first paint), deal the widgets
   into as many columns as CSS made, each to the shortest so far: the columns
   end within one card of each other. Phone (one column) is left as it is.
   ponytail: measured once per render; a window resized across the column count
   keeps the old deal (display: contents in the CSS keeps it readable) until the
   next render. A ResizeObserver if that ever matters. */
function balanceHome(root) {
  if (!root.isConnected) return;
  const items = [...root.children].filter(
    (el) => el.classList.contains('gb-dash-block') && !el.matches('.gb-dash-qa, .gb-dash-pin')
  );
  const lefts = [...new Set(items.map((el) => el.offsetLeft))].sort((x, y) => x - y);
  if (lefts.length < 2) return;
  const heights = items.map((el) => el.offsetHeight); // all before any move: one layout
  const cols = lefts.map(() => ({ el: h('div', { class: 'gb-dash-col' }), height: 0 }));
  items.forEach((el, i) => {
    const c = cols.reduce((m, x) => (x.height < m.height ? x : m));
    c.height += heights[i] + 22; // the gap between blocks
    c.el.appendChild(el);
  });
  root.appendChild(h('div', { class: 'gb-dash-cols' }, cols.map((c) => c.el)));
}

function ScreenFood({
  features,
  water,
  food,
  onOpenSummary,
  onQuickAddWater,
  onUpdateWaterGoal,
  onAddFood,
  onDeleteWater,
  onDeleteFood,
  onEditFood,
  onCopySlot,
  copyableSlots,
  weightKg,
}) {
  const on = (k) => !features || features[k] !== false;
  return h(
    'div',
    {
      class: 'gb-rise gb-food-screen' + (on('water') && on('food') ? ' gb-food-screen--both' : ''),
      style: { padding: '0 0 24px' },
    },
    on('water')
      ? h(
          'div',
          { class: 'gb-dash-block' },
          WaterCard({ water, onQuickAddWater, onUpdateWaterGoal, onDeleteWater, weightKg })
        )
      : null,
    on('food')
      ? h('div', { class: 'gb-dash-block' }, FoodCard({ food, onAddFood, onDeleteFood, onEditFood, onCopySlot, copyableSlots }))
      : null,
    on('food') || on('water')
      ? h('div', { class: 'gb-dash-block' }, FoodSummaryLink({ onOpen: onOpenSummary }))
      : null
  );
}

/* ---- Fitness × Sleep insight card ---- */
function HabitSleepInsightCard({ habits, wellness }) {
  // Paused fitness habits are out: a paused one's frozen 6-day streak read as live.
  const fitnessHabits = (habits || []).filter((hab) => hab.domain === 'fitness' && hab.active !== false);
  // Owed today, as the score and the Habits header count them: a paused habit
  // made "1/3 Habits today" beside a header reading 1/2.
  const allHabits = (habits || []).filter((hab) => hab.active !== false && (habitDue(hab) || hab.doneToday));
  const sleepEntries = Object.values((wellness && wellness.sleepByDate) || {}).sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || ''))
  );

  // This card correlates two things. Without both it has no correlation to
  // report, and it used to say so at full size: a "Fitness streak —" tile, three
  // tiles repeating numbers Home already shows, and a line asking you to add a
  // fitness habit. A card with nothing to say shouldn't take a card's worth of
  // room; it renders once there's something to correlate.
  if (!fitnessHabits.length || !sleepEntries.length) return null;

  const QUALITY_SCORE = { great: 4, good: 3, okay: 2, low: 1 };
  const avgQualityScore = sleepEntries.length
    ? sleepEntries.reduce((s, e) => s + (QUALITY_SCORE[e.quality] || 2), 0) / sleepEntries.length
    : null;

  const fitnessStreak = fitnessHabits.reduce((m, hab) => Math.max(m, hab.streak || 0), 0);
  const fitnessToday = fitnessHabits.some((hab) => hab.doneToday);
  // Home's rule (ScoreCard): only habits owed today, so a paused one is not a miss.
  const dueHabits = allHabits.filter((hab) => habitDue(hab) || hab.doneToday);
  const habitsDoneToday = dueHabits.filter((hab) => hab.doneToday).length;

  const qualityLabel =
    avgQualityScore == null
      ? '—'
      : avgQualityScore >= 3.5
        ? 'Great'
        : avgQualityScore >= 2.5
          ? 'Good'
          : avgQualityScore >= 1.5
            ? 'Okay'
            : 'Low';

  let insightText = '';
  if (fitnessStreak >= 5 && avgQualityScore != null && avgQualityScore >= 3) {
    insightText =
      'Your ' +
      fitnessStreak +
      '-day fitness streak is paying off — sleep is ' +
      qualityLabel.toLowerCase() +
      '. Keep it up!';
  } else if (fitnessStreak >= 2 && avgQualityScore != null && avgQualityScore < 2.5) {
    insightText =
      fitnessStreak + ' days of fitness — good. A steady bedtime would lift your sleep too.';
  } else if (fitnessStreak === 0 && sleepEntries.some((e) => e.quality === 'low')) {
    insightText = 'Sleep has been low. Exercise is one of the best natural fixes — start small.';
  } else if (fitnessStreak > 0) {
    // A live streak: "Build a fitness streak" under a "6d" tile contradicted it.
    insightText =
      fitnessStreak +
      (fitnessStreak === 1 ? ' day' : ' days') +
      ' of fitness: log sleep each night to see the link.';
  } else if (fitnessToday) {
    insightText = "Fitness done today. Log tonight's sleep to see the effect.";
  } else {
    insightText = 'Build a fitness streak to see how it changes your sleep.';
  }

  const latestSleep = sleepEntries.length ? sleepEntries[0] : null;
  const latestHours = sleepHours(latestSleep);

  return Card({
    className: 'gb-habit-sleep-card',
    children: [
      h(
        'h2',
        { class: 'gb-card-titleline' },
        Icon('activity', { size: 18, sw: 2.4 }),
        'Fitness \xd7 Sleep'
      ),
      h(
        'div',
        { class: 'gb-habit-sleep-metrics' },
        h(
          'div',
          { class: 'gb-habit-sleep-metric' },
          h(
            'div',
            { class: 'gb-habit-sleep-metric-val' },
            fitnessStreak > 0 ? fitnessStreak + 'd' : fitnessToday ? '1d' : '—'
          ),
          h('div', { class: 'gb-habit-sleep-metric-label' }, 'Fitness streak')
        ),
        h(
          'div',
          { class: 'gb-habit-sleep-metric' },
          h(
            'div',
            { class: 'gb-habit-sleep-metric-val' },
            latestHours != null ? latestHours + 'h' : '—'
          ),
          h('div', { class: 'gb-habit-sleep-metric-label' }, 'Last sleep')
        ),
        h(
          'div',
          { class: 'gb-habit-sleep-metric' },
          h('div', { class: 'gb-habit-sleep-metric-val' }, qualityLabel),
          h('div', { class: 'gb-habit-sleep-metric-label' }, 'Sleep quality')
        ),
        h(
          'div',
          { class: 'gb-habit-sleep-metric' },
          h(
            'div',
            { class: 'gb-habit-sleep-metric-val' },
            habitsDoneToday + '/' + dueHabits.length
          ),
          h('div', { class: 'gb-habit-sleep-metric-label' }, 'Habits today')
        )
      ),
      h('div', { class: 'gb-habit-sleep-insight' }, insightText),
    ],
  });
}

export {
  sleepHours,
  StreakChain,
  ScreenDashboard,
  HOME_WIDGETS,
  resolveHomeLayout,
  MiniCalendarCard as RenderMiniCalendarCard,
  ScreenFood,
  ScreenSummary,
  HabitSleepInsightCard,
  QuoteCard,
  WeeklyReflectionCard,
  BadgeCard,
  GoalTimelineCard,
};
