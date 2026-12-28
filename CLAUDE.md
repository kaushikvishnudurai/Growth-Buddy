# Growth Buddy

Vanilla-JS + Vite frontend, Spring Boot + MySQL backend, Capacitor mobile wrapper in
`../Growth-Buddy-Mobile`.

## Read the docs before the code

Docs mirror the source tree: **the doc for `X` is `docs/X.md`.** They exist only for files big
enough that reading the code costs real tokens (≥300 lines). Everything else is cheaper to just
open — don't go looking for a doc that isn't in this list.

| Need to work on | Read first |
|---|---|
| app shell, state, routing, any API call, settings, auth views | `docs/scripts/app.js.md` |
| Money Buddy | `docs/scripts/money.js.md` |
| automatic expense capture (bank SMS, UPI notifications, iPhone Shortcut) | `docs/expense-capture-plan.md`, then CODEMAP `bank-msg.js` / `capture.js` / `CaptureService` |
| Home screen / widgets / mini calendar | `docs/scripts/dashboard.js.md` |
| Family tab, meal planner | `docs/scripts/family.js.md` |
| Growth Circle, mentorship | `docs/scripts/circle.js.md` |
| Calendar, reminders, recurrence | `docs/scripts/calendar.js.md` |
| Focus timer, ambient sound | `docs/scripts/timer.js.md` |
| UI primitives (`h`, `Card`, `Icon`, nav) | `docs/scripts/gb-kit.js.md` |
| Goals | `docs/scripts/goals.js.md` |
| Notes, the rich-text editor, photos in notes | `docs/scripts/notes.js.md` |
| Report screen, charts | `docs/scripts/report.js.md` |
| Insights (Report's pattern finder) | `docs/scripts/insights.js.md` |
| Health screen, health readings, phone sync | `docs/scripts/health.js.md` |
| Buddy (AI mentor) chat, streaming replies, crisis card | `docs/scripts/mentor.js.md` |
| push / notifications, the phone's alarm queue | `docs/scripts/push.js.md` |
| notification sounds, custom tones, `gen-chimes` | `docs/scripts/chime.js.md` |
| Capacitor bridge, local notifications, channels, steps | `docs/scripts/native.js.md` |
| story-card sharing (Report / Money) | `docs/scripts/share-card.js.md` |
| achievements / badges, level progress | `docs/scripts/achievements.js.md` |
| any styling | `docs/styles/app.css.md` |
| Money styling | `docs/styles/money.css.md` |
| colors, type, theming | `docs/styles/tokens.css.md` |
| the Home mini calendar's CSS | `docs/styles/mini-calendar.css.md` |
| family/meal-plan backend | `docs/backend/FamilyService.java.md` |
| auth, sessions, user settings | `docs/backend/AuthService.java.md` |
| habits, streaks, freeze tokens | `docs/backend/HabitService.java.md` |
| food logging, photo estimates | `docs/backend/FoodService.java.md` |
| the DB schema | `docs/tableCreationQueries.sql.md` |

**[CODEMAP.md](CODEMAP.md)** covers everything else in one pass: every small frontend module, every
backend package with its full endpoint list, config files, and the repo-wide traps. Read it when you
don't yet know *which* file you need.

Docs name symbols, never line numbers: `grep -n` the name, then read only that range. Line hints
were tried and drifted by up to 1,600 lines. Docs can drift. Locating something → trust them. **Changing something → read the real code**, and
fix the doc line if it was wrong. A doc you touch and don't update is worse than no doc.

## Working here

- Backend: **`./run.sh`** (loads `.env`, frees port 8080). Bare `mvnw spring-boot:run` breaks OTP email.
- Frontend: `npm run dev` (:5173, proxies `/api` + `/ws` to :8080). `npm run lint` before committing.
- Checks that exist (CI runs every `scripts/*.test.mjs` in one loop, so a new one joins by existing — list it here too): `node scripts/insights.test.mjs`, `node scripts/recurrence.test.mjs`,
  `node scripts/calendar.test.mjs`,
  `node scripts/ics-import.test.mjs` (.ics rules into reminders; a rule the zone shift would move a week off is flagged unsupported),
  `node scripts/i18n.test.mjs` (a `YYYY-MM-DD` key formats as that local day — re-runs itself in LA and Kolkata time; plurals, number grouping, `t()` falls back to the key),
  `node scripts/money-merge.test.mjs`, `node scripts/circle-core.test.mjs`, `node scripts/money-calc.test.mjs` (forecast, due/overdue bills, budgets, streaks, loans, CSV; recurring catch-up of missed months, bills that book themselves after 5 unchanged months; pinned clock), `node scripts/money-category.test.mjs` (the tag a new expense starts on: history, then words), **`node scripts/bank-msg.test.mjs`** (bank / UPI message reader against `bank-msg.cases.json`, which `BankMessageParserTest` reads too: add a case there and both readers must pass it), `node scripts/capture.test.mjs` (what a capture sends: fields, never the text; a quick add naming a captured row), `node scripts/review.test.mjs`, `node scripts/outlook.test.mjs`, `node scripts/water-fish.test.mjs` (every fish inside the glass and under the water at every fill), `node scripts/quick-add.test.mjs`, `node scripts/cache-storage.test.mjs` (set-then-remove on one key always ends removed; two tabs queuing in the same instant both keep both ops) (Home's Outlook: top insight, savings and streak pace; any TZ), `node scripts/snap.test.mjs` (the Photo picker offers only switched-on kinds and whitelists the AI's guess), `node scripts/timer.test.mjs`, `node scripts/home-order.test.mjs`, `node scripts/starter-packs.test.mjs`, `node scripts/day-plan.test.mjs`, **`node scripts/money-ledger.test.mjs`** (what a Money save
  sends: an item missed is an expense that never reaches the server, a false delete removes one the
  user still has), `node scripts/push.test.mjs`, `node scripts/health.test.mjs` (which stretch of
  sleep becomes "last night"), `node scripts/health-logic.test.mjs` (how a day's health value is built
  from phone + typed readings: sums add, measurements take the newest; the row a linked habit's typed number becomes; catch-up ticks: a day of the last 7 the phone met the target, with no row and not undone), `node scripts/nudges.test.mjs` (Home's one-tap guesses), `node scripts/autopilot.test.mjs` (a guess confirmed 5 times unchanged writes itself after its usual time; 2 undos in 14 days demote it; one id per rule per day), `node scripts/one-thing.test.mjs` (the priority order of Home's one-thing card), `node scripts/app-logic.test.mjs` (water overlay +
  offline replay order, the tour's once-per-new-account rule, backdated-summary guard, week generation, goal-progress rollback, double-tap
  guard, reminder edit PATCH + time range, nav layout split; helpers in `app-logic.js`), `node scripts/habit-stats.test.mjs`,
  **`node scripts/bundle-budget.mjs`** after `npm run build` (CI runs it: boot chunk and precache
  must stay under measured + 5%; raise the budget at the top of the script on purpose, not by drift),
  **`node scripts/outbox.test.mjs`** (the offline outbox: FIFO, collapse rules, temp-id rewrite,
  4xx drop vs 409 conflict vs network stop — an op lost there is a tick or task the user made),
  `node scripts/goal-milestones.test.mjs`, `node scripts/goal-tasks.test.mjs`, `node scripts/achievements.test.mjs`,
  `node scripts/mentor.test.mjs`, `node scripts/notes-core.test.mjs`, `node scripts/nutrition.test.mjs`
  (two of its rules are mirrored in Java — `MealSlot.forHour`, `DrinkType`),
  **`node scripts/contrast.test.mjs`** (WCAG contrast of the token pairs text and UI actually use,
  both themes: 4.5:1 text, 3:1 focus ring and control edges; then every rule in `styles/`: a raw
  `-50`/`-100` ramp background with no `[data-theme='dark']` twin, or a colour/background pair
  under 4.5:1, fails — see tokens.css.md), `scripts/e2e/contrast.e2e.mjs` (the same pairs read off
  the rendered app in light, dark and premium; needs Vite + the seeded account),
  **`node scripts/tokens.test.mjs`** (every bare `var(--x)` in `styles/` resolves — two dead
  tokens had been silently voiding whole declarations, one of them the modal's transition; also
  every light-theme token has a dark one, and no raw hex colour in a stylesheet rule outside its
  allowlist — use a token),
  **`node scripts/icons.test.mjs`** (every `Icon('name')` is registered in `icons.js` — an
  unregistered one renders as *nothing*: no error, no box, and the UI audit can't see it either),
  `node scripts/gen-chimes.mjs` (regenerates, and asserts none of them is silent or clipping),
  `money.js` and `chime.js` `_demo()` on Vite DEV, `./mvnw test` (every unit test; the `*IT` integration tests run in CI with Docker via Testcontainers, locally `./mvnw test -Dtest='*IT' -Dsurefire.failIfNoSpecifiedTests=false` — including the three that guard
  invariants rather than code: `SchemaCoverageTest`, `AccountDeletionCoverageTest`,
  `SharedRecurrenceCasesTest`), and `scripts/ui-audit.mjs` — walks every screen at
  phone + desktop widths, screenshots each, then **opens one dialog per module and both header
  panels** and checks the shared overlay contract (animates in, carries a shadow, can scroll,
  traps focus, closes on Escape, panels aligned to the bell). Fails on horizontal overflow, a
  console error, or any HTTP 4xx/5xx — and names the request. Needs `npm run dev`, a **seeded** verified account (an empty one has no note or
  reminder to open a dialog from), and a Chrome started with `--remote-debugging-port=9222`
  (`puppeteer.launch()` dies here with an empty stderr; attaching works).
- After web changes, the Capacitor app needs `npm run sync` in `../Growth-Buddy-Mobile`.
- **Bump `BUILD` in `vite.config.js` by one before every push.** It's what the console prints
  at boot (`window.GB_BUILD`), and the only way to tell a live build from a cached one on
  someone's phone. Deriving it from git was tried and reverted: the prod image has no `.git`
  and no git binary, so every build reported 0.
- `grep 'ponytail:'` for deliberate simplifications and their upgrade paths.
- Edited `SOUNDS` in `chime.js` → re-run **`node scripts/gen-chimes.mjs`**; it writes `gb_<key>.wav`
  to `public/` and the mobile `res/raw/` (underscore is load-bearing; why: CODEMAP `chime.js`).
- **New column on an existing `@Entity` → declare it in that table's `CREATE TABLE` in
  `tableCreationQueries.sql` AND add a guarded `ALTER` in a new Flyway file,
  `backend/src/main/java/db/migration/V<n>__what.java` (copy V2).** Two files, two jobs:
  the first builds a new database, the second runs once at boot and is the only thing that can change
  one that already exists. A new table needs both too. Never edit a V file that has run. **Prod is TiDB with `ddl-auto: none`** — it adds nothing and validates nothing — so a
  column that lands only in the `CREATE TABLE` reaches a fresh database and never the live one, and
  the first query naming it 500s. `SchemaCoverageTest` fails the build on an `ALTER` in the schema
  file, on an unguarded `CREATE`, and on a migration for a column no `CREATE TABLE` declares.
- **Removing stored data (a column, a `ui_prefs` key) → a Flyway file**,
  `backend/src/main/java/db/migration/V<n>__what.java`. It runs once at boot, on prod too, and a
  failing one stops the boot. Guard it (`Guard.hasTable` / `hasColumn`; never SQL `PREPARE`, which TiDB garbled): it runs before Hibernate, so a new dev
  database has no tables yet. Never edit one that has run; add the next number.
- New icon → add it to `scripts/icons.js`. New screen → `SCREENS` in `app.js` (+ `NAV_CATALOG` in
  `gb-kit.js` for a nav slot). New entity → add the table to `tableCreationQueries.sql` too;
  `ddl-auto: update` hides the omission in dev and breaks prod, and `SchemaCoverageTest` now
  fails the build if you forget. A table that holds a `user_id` also belongs in
  `AuthService.USER_OWNED_TABLES`, or a deleted account leaves its rows behind —
  `AccountDeletionCoverageTest` checks that one.
- **A reminder's time is a LOCAL time and follows the user.** The delivery scheduler reads the
  user's *current* timezone every tick, so 09:00 stays 09:00 after they move; nothing is pinned to an
  instant at creation. The window is built with `ZonedDateTime.of(day, time, zone)`, never a bare
  `LocalDateTime` — on the morning clocks spring forward, an hour does not happen locally, and a
  02:30 reminder's local window never arrived at all. `DstWindowTest` pins both.
- **Recurrence lives twice** (`scripts/recurrence.js` + `ReminderService.occursOn`, because the
  WhatsApp scheduler can't import JS). Add cases to **`scripts/recurrence.cases.json`** — both
  test suites read it, so neither side can drift alone.
