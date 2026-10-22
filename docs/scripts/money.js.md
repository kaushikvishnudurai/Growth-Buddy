# scripts/money.js — Money Buddy

Exports: `emptyMoney()`, `normalizeMoney(m)` (returns COPIES of the ledger arrays: aliasing them lost quick-add expenses), `mergeMoney` (no longer called by app.js; kept for `money-merge.test.mjs`), `docDiff` / `applyDocDiff` (from core), `ledgerDiff`, `applyLedgerDiff`, `docPart`, `LEDGER_ARRAYS`,
`MoneyCustomisePane(money, save)`, `ScreenMoney`, `openExpenseModal` (for money-home.js), `MoneyHomeCard` (re-export), `searchExpenses` (for its test),
`removeDocItem(m, key, id)` + `TOMBSTONED`, `ledgerCsv(money)`, and `_calc` (the pure engines —
`forecast`, `upcomingSubs`, `budgetStatus`, `logStreak`, `bestStreak`, `loanLeft`, `loanOutstanding`,
`loanMove`, `recurringDue`, `recurringToCome`, `materialiseRecurring` (re-exported from core), `toHomeAmount`, `challengeProgress`, `challengeEnd`, `newSubscription` — for
`money-calc.test.mjs`, which pins the clock by swapping `Date`).

The screen still sees **one doc** (`GET /api/money`), but it is stored in two places: `expenses`,
`income`, `transfers` are ledger rows (`money_transactions`, last 400 days loaded) and `accounts` are
live balances from the server; everything else is the `MoneyState` document. app.js `saveMoney` splits
a save with `ledgerDiff(before, after)` → `POST /api/money/tx`, and `docPart(m)` → `PUT` only if changed.
Insights are client-side heuristics; the server AI calls are the purchase advisor (`POST /api/money/advice`) and the receipt reader in `openReceiptModal` (`POST /api/money/receipt-scan` via `requestReceiptScan`, app.js's one helper handed to both ScreenMoney and Home, which shrinks the photo with Notes' `shrinkPhoto`); both fall back to no AI, and scanned items are only rows to confirm, never saved by the scan.
The tapped-day summary (`GET /api/money/day-summary`) is rules-only on purpose: its facts are exact,
so the AI only reworded them; the budget goes to Food, whose numbers are estimates.
Tone rule stated at the top of the file: money framed as growth, never guilt.
**Load failure:** app.js `loadSecondaryData` records what didn't arrive in `state.loadFailed` (a Set of labels) and passes `loadFailed` + `onRetryLoad`; with nothing loaded or cached, `ScreenMoney` shows gb-kit's `CrashCard` (Try again re-runs the load) instead of the first-run empty screen.

## Module split (money-core.js / money-home.js / money.js)

Three files so the ~6k-line screen stays out of the boot chunk (boot 551,884 B -> 447,141 B raw):

- **`money-core.js`** (boot; imports only `dates.js`, whose `pad2` / `localKey` (as `dkey`) / `todayKey` it re-exports): everything from `CUR` / `cur` / `applyCurrency` through
  `budgetStatus` — categories (`DEFAULT_CATEGORIES`, `PALETTE`, `KEYWORDS`, `mergedCats`, `catOf`,
  `predictCategory` / `suggestCategory`, see below; the account a Quick add books to is quick-add.js `defaultAccount`, home-currency accounts only), date + currency helpers (`todayKey` (re-exported from home-order.js) … `fmtDateShort`, `toHomeAmount`,
  `readAmount` / `readWhole`, `uid`, `clone`, `slug`), the document model (`emptyMoney`,
  `normalizeMoney`, tombstones + `removeDocItem`, `mergeMoney`, **`docDiff` / `applyDocDiff`** — see
  "Document ops" below), the ledger split (`LEDGER_ARRAYS`,
  `stable`, `ledgerDiff`, `applyLedgerDiff`, `docPart`) and the two engines Home reads
  (`buildInsights`, `budgetStatus`, with `inRange` / `sumAmt` / `byCategory` / `pctChange` / `goalSaved`),
  and `weekVsLast(money)`: this week so far against the **same days** of last week, the one
  week-over-week window (`buildInsights` for Home's card and Coach, `weeklyReview`). `buildInsights`
  says "steady" only when no tag moved more than 25%, and its week lines start "This week" (Home
  shows them under a month figure).
  app.js imports the model from here. `cur` is a live binding: `applyCurrency` in core sets it, money.js
  only reads it (an import can't be assigned).
- **`money-home.js`** (boot): `MoneyHomeCard`, painted from core only. Its "Add expense" does
  `import('./money.js')` on tap and calls `openExpenseModal` with the receipt scanner (toast on failure).
  Its repeat-expense prompt reports each Add / Not today to app.js through the `expenseGuess` prop
  (`noted`, `onAutopilot`): five Adds of the same amount put the guess on autopilot (autopilot.js), and
  the prompt then stays quiet because app.js `runAutopilot` books it. Such a row carries
  `auto: {rule}` (rides in the ledger's `extra`, like `capture`) and shows the "Auto" tag in the expense list.
- **`money.js`** (lazy chunk): imports what it uses from core, re-exports the old public names
  (`emptyMoney` … `mergeMoney`, `TOMBSTONED`, `MoneyHomeCard`) so the tests and older imports still work.
  Loaded by `SCREENS.money` and Settings' Money pane through `lazyScreen`, and on DEV boot by app.js
  so `_demo()` still runs. **Don't import `money.js` statically from a boot module** (app.js,
  dashboard.js, money-home.js) — it pulls the whole screen back into the boot chunk;
  `scripts/bundle-budget.mjs` fails the build if that happens. A new helper Home or app.js needs goes
  in core.

## Doc shape (`emptyMoney`)

```
expenses[]  {id, amount, category, note, date, createdAt, accountId?, orig?{amount, currency, rate}, reflection?{reason, planned, satisfaction}, source?:'bank', bankMask?, mode?, capture?{via, review?, dupOf?, typed?}}   ← ledger (source 'bank' = imported by BankFeedService, id 'bank-<hash>', and one deleted here is not re-imported: `MoneyLedger.importIgnore` skips tombstoned ids; the row shows a "Bank" tag and edits like any other)
income[]    {id, amount, source:'salary'|'other', label, date, accountId?, orig?}                                       ← ledger
transfers[] {id, amount, from?, to?, date, note}   (moving money; never spending or income. Both = between your accounts (`isMove`, the only kind in Recent moves). Only `from` = out to someone, only `to` = in from someone: the loans' one-sided moves. Never neither — MoneyLedger.toRow refuses it)     ← ledger
accounts[]  {id, name, kind:'cash'|'bank'|'card'|'wallet', openingBalance, balance, archived}   (server's, read-only)
loans[]     {id, direction:'given'|'received', party, amount, date, note, settled, accountId?, repaid?[{id?, amount, date, accountId?, final?}]}   (accountId = optional "Given from" / "Received into". `loanMove(m, loan, gone, was)` rebuilds the loan's transfers whole: `loan-<id>` for the full amount on the loan's date (lent = out, no `to`; borrowed = in, no `from`), and `loan-<id>-r<key>` per repayment on ITS date (key = the repayment's own `id`, minted in `openRepay` so two devices repaying at once write two rows; an id-less old one keeps its index `r<i>`) through its own account ("Repaid into" / "Paid from" in `openRepay`, default the loan's; Skip = no move). Settling records the last part as `final` too; Undo drops it. A loan settled before that (no `final`) gets `loan-<id>-s` for the rest, so old balances come out as before. `gone` = deleted: every move goes. Only 400 days of ledger are loaded, so delete and Undo (`was` = the loan before) also put every id the loan may have had in `m.ledgerDeletes`, which `ledgerDiff` sends as deletes (a missing id is a no-op server-side) and `docPart` never stores)   ("Split a bill" writes one 'given' row per person, note `Split: …`)
goals[]     {id, name, target, dueDate, contribs[{id?, amount,date}]}   (new contributions carry an id, so two equal ones from two devices stay two in `applyDocDiff`)
recurring[] {id, kind:'income'|'expense', amount, category (income: 'salary'|'other'), accountId?, day: 1-28|'last', note, active, start:'YYYY-MM-DD', postedFor?:'YYYY-MM'}   (see Recurring below)
subscriptions[] {id, name, amount, dueDay, category, paidFor?:'YYYY-MM', usesPerMonth?}  (built by `newSubscription`: one added after this month's due day starts `paidFor` this month, booking nothing; paid → drops out of upcomingSubs; expense id `sub-<id>-<month>`, same as the server's WhatsApp path; paid is forward-only on both sides; Mark as paid refuses a bill with no amount, as `applyPaid` does) **Bills that book themselves:** money-core `billOnAutopilot(money, sub, today, undoneMonth)` = the bill has an amount and a `sub-<id>-<YYYY-MM>` row at exactly that amount in each of the `BILL_PROMOTE_MONTHS` (5) months before this one (five unchanged Mark-as-paid confirmations, from any path) and none of them is at or before the month the user last removed an automatic one. Then app.js `runAutopilot` marks it paid and books it on its due day (`auto: {rule: 'bill:<id>'}`), this month only; a bill without a fixed amount never books itself. Removing that row (Done for you, the toast, or the Money list) un-pays the bill (`paidFor: null`) and demotes it until five fresh months.
tombstones{} "<list>:<id>" -> ms deleted, for the TOMBSTONED doc lists (loans, goals, subscriptions, challenges, wishlist, recurring); written by `removeDocItem`, honoured by `applyDocDiff` and `mergeMoney`, pruned after 120 days by `normalizeMoney`
budgets{}   categoryKey -> monthly limit
rollover{}  categoryKey -> 'YYYY-MM' switched on | null (off is null, not deleted, so a merge can't turn it back on; merged mine-wins like budgets)
challenges[], wishlist[], customCategories[], noSpendDays[]
settings{reflectThreshold:1000, currency:'₹', defaultTag:'others', defaultTagSet?, lastAccountId?, accountsSetUp?, fx?{'$': 83.2}, accountCurrency?{accountId: '$'|null}}
```

**Home currency for an account that never set one** (`currency` missing from the stored doc): `normalizeMoney` fills it from the device (`currencyFor(locale, timeZone)` in money-core.js: the language's explicit region (never `maximize()`, which invents one) through `REGION_CUR` / `EURO`; an Indian timezone is always ₹, since many Indian phones run en-US; unknown = ₹). A stored currency always wins. `adoptServerMoney` (app.js) records a server copy without one as unsaved, so the first flush after load writes it and WhatsApp / the day summary use it from then on. Asserted in `money-merge.test.mjs`.

`normalizeMoney` is the trust boundary — every array/object defaulted (**a top-level field it doesn't list is dropped**: a new doc field goes in `emptyMoney` AND `normalizeMoney`), `contribs` backfilled, and a
`noSpendDays` entry dropped once that day has a real expense (one place, for every path that logs one).

## Automatic capture (rows with `capture`)

A row automatic capture booked (server `money/CaptureService`, id `cap-…`) carries `capture: {via: 'notif'|'sms'|'share'|'ios', review?, dupOf?, typed?}` in `extra`, plus `bankMask` / `mode` like a bank-feed row, on expenses and income alike. It **counts in every total as it lands**; `review` is set only when the server was genuinely unsure: `'check'` (nothing tied the message to a payment), `'dup'` (`dupOf` = a cash entry typed that day for the same money), `'transfer'` (`dupOf` = the other half of what looks like a move between two of the user's accounts). `typed` = a quick add or WhatsApp sentence already named it (money-core `matchCaptured` skips it).

- `capturedToReview(money)` (money-core) lists them; `captureReviewLine` (Overview, under the slip) shows only when there are any: "N captured payments to check", opening **`openCaptureReview(money, save)`**: one card per row (amount mono, payee in display type, the day / source / account, one plain question) with two named answers from `reviewQuestion`: check = Keep it (with a tag `<select>`) / Not a payment; dup = Same payment (drops this copy) / Two payments; transfer = Between my accounts (drops this row and `dupOf`) / A real payment. A drop has Undo (re-added under new ids, as the expense dialog's delete does). An answered card folds up (`is-done`, 400 ms tap guard so a fast double tap can't answer the card that slides up), the last one leaves "All checked".
- `captureOffer` (Overview, under the slip): for an account with nothing captured, one invitation, Set up = the `openCaptureSetup` prop (app.js, capture-ui.js `CaptureSection` on a sheet), Not now = `settings.captureOfferHidden` in the document.
- Expense and income rows show an "Auto" tag (`gb-money-auto-tag`, ringed while `review` is set) beside where the Bank tag goes.

## Dates

All keys are `YYYY-MM-DD` strings; **all range filtering is string comparison**:
- `inRange(list, from, to)` — `e.date >= from && e.date <= to`
- month scope = `thisMonthPrefix() + '-01'` → `todayKey()`
- `lastMonthPrefix() + '-31'` is a deliberate string-max upper bound, not a real date
- helpers: `todayKey`, `dkey`, `parseKey`, `addDays`, `diffDays`, `daysInMonth`, `weekStartKey`, `lastNDays`

## Engines (pure functions)

| Function | What |
|---|---|
| weekly/monthly insight builders | plain-language "where your money goes" lines |
| `budgetStatus(money)` | per-category `{cat, budget, base, carried, spent, pct, remaining}` for **this month**. `base` = the limit set; `budget` = base + `carried` (rollover: last month's base − its spend, + or −, only when `rollover[cat]` is a month ≤ last month; one level, never below 0). Filter "has a budget" on `base > 0`, not `budget` (an overspent rollover can make `budget` 0) |
| purchase advice `advise` | does it fit the category budget / what it costs a goal, and how many days it sets that goal back at the recent saving pace (`goalPlan().weeklyRate`, only when there is one) |
| savings plan + ETA | from contributions + `dueDate`, no income needed |
| `setAsideThisMonth` / `setAsideInRange` | goal contributions as savings |
| `incomeInRange` / `sumIncome` | income filtering |
| `forecast` (card: "No budgets projected to overflow" only when a budget is set; `potential` is labelled "if you trim <tag> 20%", a what-if, not money left) | `projectSpend` per list: bill expenses (`sub-…` ids) as they are, the single largest expense as a one-off when it is over half the list's total, the rest at its daily pace × days in month; plus `committed` = `bills` not yet paid this month + `recurringOut` (expense repeats still ahead); also `expectedIncome` (income repeats still ahead). Posted repeats (`rec-…` ids) count as fixed, like bills. `willExceed` reads `budgetStatus`'s effective limit. A paid bill is counted once (it used to be run-rated and committed again); a front-loaded one-off no longer projects ×31 into `willExceed` |
| `challengeProgress(money, ch)` | no-spend / daily-cap / save / log / reduce kinds, each judged on its own `start`..`min(today, end)`, never "this month"; won or broken once `today > end` (cap and reduce break at once when over). Reduce = the start's month against the month before it. `challengeEnd(p)` sets a new one's end: month end for save / reduce, `days` from today otherwise (a 30-day log streak runs 30 days) |
| `suggestChallenges(money)` | personalized when data is rich, common presets when thin; a "spend under X today" is never offered once today's spend has reached X; its average is named "this month" (Spending's says "over these 7 days") |
| `salaryPattern(money)` (money-core.js) | `{last, repeat}`: the newest salary (Add income prefills amount + account from it) and `{amount, day}` once two equal salaries fell on the same day of two months (`day: 'last'` only when both were month-ends, so a 29th/30th stays itself and the Repeats day picker shows it), null while an active salary repeat exists. Add income then offers **Repeat monthly**, a `recurring` rule with `postedFor` = the entry's month so it doesn't post a second one beside it. **`salaryDue(money)`**: that pattern's day has come this month and no salary is logged this month yet → `{amount, date, last}`; Add income dates itself to it, and the Income tab's `salaryDueCard` ("Salary ₹60,000 arrived?") logs it in one tap on the last salary's account |
| `amountJumpQuestion(money, ex, cat, typed, home)` | the expense modal's slip check: over 20x the entry's old amount, or 20x its tag's average (3+ others), the first Save shows the question as a warning above the button (`gb-money-jump-warn`, from a capture-phase click listener on the sheet, not a throw: openModal toasts every throw) and relabels it "Save ₹X anyway" until the amount is typed again; the second tap (same amount + tag) saves |
| daily tip | deterministic by day-of-month |
| `financialHealth(money)` | 0–100; **an empty account must score 0** (no phantom points) |
| `searchExpenses(money, q)` | NL-ish query: "how much on food last month" |
| `logStreak` / `bestStreak` | consecutive logging days. A day is logged when it has an expense **or** is in `noSpendDays` (`loggedDays`); the same rule feeds the "log N days" challenge (over its own window) and the health score's "Expense logging" part |
| scenario projection | "cut X% of category for N months" |
| `recoveryPlan` | reallocate from categories with room when over budget |

## Recurring (`recurring[]`)

`recurringDue(money, today)` (now in **money-core.js**, so boot has it) = for each active rule, this
month and up to `RECUR_BACKFILL` (2) months before it, oldest first: the day has come, on or after
`start`, after `postedFor`, no ledger row of id `rec-<ruleId>-<YYYY-MM>`, and, for an earlier month only,
no hand-made row that month for the same amount (`loggedByHand`; an expense also needs the same tag or
note) — then the person logged it themselves. **app.js `runAutopilot`** posts them after every load
(boot and each return to the app), marks each row `auto: {rule: 'rec:<id>'}` ("Auto" tag) and lists it in
Settings, Alerts, Done for you; `ScreenMoney` no longer posts on its own. The id is deterministic, so two
devices posting the same month upsert one row; `postedFor` (forward-only: `materialiseRecurring` only
raises it, later month wins in `applyDocDiff` and `mergeMoney`) stops a deleted occurrence coming
back, a caught-up one included. `day: 'last'` (and the picker's
1–28) means every month has the day. Resume sets `start` to today so a day passed while paused isn't
posted late. Amounts are home currency. UI: `recurringCard` / `openRecurring` on the Income tab
("Every month": add, edit, pause/resume, delete — what it already posted stays).

## Other currencies (light)

`settings.fx` (typed rates, 1 unit = N home; no network) + `settings.accountCurrency`. An entry booked
to a foreign account is **stored in the home currency, converted at entry** (`toHomeAmount`, which
throws when the rate is missing rather than booking 1:1), keeping `orig {amount, currency, rate}` for
the row (`gb-money-exp-orig`) and the CSV's `original` column. So totals, budgets, forecast and the
server's balance never convert; `fmtBalance` shows a foreign account's balance back at the current rate
(ponytail there: a changed rate moves that shown figure). Wired into the expense and income modals and
account balance edits; quick add, bills, receipts and transfers stay home currency. Set up in
Customise → Other currencies.

## Tabs (each returns an array of cards)

| Fn | Contents |
|---|---|
| `tabOverview` | **today hero = the statement slip** (date + "Day N of M" head; what's left for today; past its share, tomorrow's new daily share, never the overshoot as the headline; a perforated tear, then the month's statement lines: budget, spent, left under a rule and double underline, or spent today / this month with no budget) + **`monthTape`** (one cell per day: under / close / over a flat daily share, or depth by spend with no budget; no-spend ringed, today outlined; display-only, cells are far under a 44px target, so a day opens from Spending's 7-day graph; fills in on a visit's first paint only, `tapeShown`), then **`budgetsSection`**, `accountsCard` (balances never set: a balance below zero reads "Not set", with no "isn't logged" warning and no negative total), donut, forecast, **`goalsSection`**, `healthCard` |
| `tabSpending` | actions row (No-spend day is disabled, with the reason under it, once today has spending), last-7-days bars, by-tag breakdown, subscriptions, weekly review, NL search card (12 rows, then "Showing 12 of N. Show all"; rows open the edit dialog), then the expense list (a passbook page: `ledgerDay` heads each day, with the day's total when it has more than one entry; `expRow(..., underDay)` drops the repeated date under it). Subscriptions (due and **overdue** cards carry **Mark as paid**; overdue = this month's due day passed unpaid, it stays listed until paid), **expense list** (this month by default, a month `<select>` over the loaded months — `expMonth`, reset on a fresh visit — tag filter (scrolls sideways under a right-edge fade), heading "Expenses" when the month picker is beside it, 60 rows then **Show more**, `expShown`; **Load older** fetches ~200 rows before the earliest loaded date through the `requestOlderTx(before)` prop (`GET /api/money/tx?before=`; pages hold whole days, `more` says if there is another) into module-level `older`, merged by `withOlder` into the month list and CSV only — never into the document, its rows are read-only; a **CSV** button downloads `ledgerCsv` (through `offerFile`, `shareFirst: false`; in the app it says saving isn't available yet): every loaded expense / income / transfer, newest first, a leading `= + - @` defused, `original` column for foreign-currency rows; **Import** beside it (`gb-money-import`) lazy-loads `import-ui.js` `openCsvImport` with `money`, `known: withOlder(money)` (duplicates are looked for in the older pages too), `save: onSaveMoney` and the `moneySettled` prop (app.js: the save queue idle and nothing left pending). Parsing is `csv-import.js` (one signed amount column and no type column: the preview asks whether a plus is money in or out, so a card export's purchases aren't booked as income); rows go in through the ordinary `save(next, base)` 500 at a time, so a 5,000-row file is ten normal ledger saves (the server refuses over 2,000 a POST) and pending / idempotency / rollback all apply; ids are `csv-<hash>` of date + kind + amount + note + repeat count, so re-importing a file upserts. Imported rows are home currency and never transfers; an account is set only when the file's account column names an active home-currency account (a foreign one would book its amount 1:1). See CODEMAP `csv-import.js` / `import-ui.js`) |
| `budgetsSection` | ONE card (title, intro, bars; no totals row, the hero's statement says them) + ≥80% nudges + recovery card. Was the Budgets tab. None set: a short card offering budgets from `suggestBudgets` ("Use these", one tap: 10% under each tag's last 30 days, scaled to a month, rounded down to 50; nothing under 14 days of history, no tag already past its amount this month) or "Set budgets". The hero's statement counts only budgeted tags, spending in the others on its own line. |
| `goalsSection` | ONE card (title, plan/new-goal actions, goal list). Was the Goals tab; its wishlist moved to Coach. |
| `tabIncome` | one kept-vs-spent bar for the month, the latest 6 income entries with their account (a row with no note shows `incomeName`: Salary / Income) (`showAllIncome` toggles all), **Every month** (`recurringCard`), loans (stats only when there are loans) |
| `tabCoach` | challenges, **wishlist**, journey, insights, personality, tips, share |
| `tabBar` | sub-tab bar: overview, spending, income, coach (words only, no icons) |

`healthCard` turns each part's `fix` (`'budgets' | 'goal' | 'log' | null`, set in `financialHealth`) into a
button, one per distinct fix; the "Next step" tip shows only once nothing is left at zero.

Subscriptions card: total per month **and per year**; each row shows its yearly cost and **cost per use**
(`costPerUse(sub)` = amount / `usesPerMonth`); the row is a button to `openSubscriptionUses`. Loans card has
**Split a bill** (`openSplitBill`, `splitShares(total, parties, includeMe)` — worked in paise, odd paise go to the
others, so the shares plus yours equal the bill to the paisa; exported, pinned in `money-ledger.test.mjs`). Loan rows are signed from your side: lent `+` green (owed to you), borrowed `−` red; the summary says **Owed to you** or **You owe**. Both helpers have asserts in `_demo()`.

Shared row/card builders: `expRow(e, withDelete, underDay, editable = withDelete)` (`underDay` drops the date a `ledgerDay` head already says; search rows are editable without a trash button; trash and other delete buttons name the item in `aria-label`), `subscriptionsCard`, `coachCard`,
`emptyHint`, `stat`, `weekBars`, `openMoneyModal` (adds `modalClass: 'gb-money-sheet gb-money-modal'`, which scope money.css's dialog rules: 44px segments and touch targets, Space Mono amounts), `confirmDelete` (module level; every delete in Money goes through it, the customise pane's tag manager included).

**Share summary** is Money's use of `share-card.js` (Report's "Share my month" is the other). `shareSummary()` draws the week
as a 1080×1920 PNG and opens the OS share sheet (Instagram Stories lives in there); `summaryText()` /
`shareSummaryText()` are the original text path, kept as the fallback for anything that can't take a
file — old WebViews, desktop Firefox, and the Capacitor wrapper. Both share buttons (`weeklyReviewCard`,
the Coach tab) call `shareSummary`.

## Gotchas

- **Everything month-scoped derives from dates**, so it self-clears when the month rolls over. If a
  number looks stale, the culprit is a list that skipped `inRange` — that was the bug in the History
  card (fixed: it now reuses `mExp`).
- Currency: module-level `cur`, set by `applyCurrency(money)` on every render. Not threaded through `fmt()`. Another currency's figure goes through `fmtIn(n, sym)` (see Other currencies).
- Amount fields: `readAmount(input)` keeps paise (the ledger is decimal(14,2)) and refuses a value `type=number` couldn't parse (`validity.badInput`, e.g. "1,250") instead of reading it as 0. Used by expense, income, loan, transfer, goal target and contribution, wishlist price, split total and account balances. Subscriptions, budgets and the reflection threshold stay whole units on purpose (the server's WhatsApp path rounds a subscription's amount, and its expense id is shared with ours): those fields are `inputmode=numeric step=1`, labelled "whole amounts" (not "rupees": the currency symbol is a setting), and read through `readWhole`, which refuses a decimal rather than rounding it. `fmt()` still displays whole units. Caps: `EXPENSE_MAX` (10,000,000) and `AMOUNT_MAX` (1e9) mirror `MoneyLedger`; the expense form and receipt items check the first, Add income the second (on the home amount, inline under the field), since past them the client said "added" and the sync failed. The expense modal checks its own `max` (`EXPENSE_MAX`) in JS, since a number input's `max` is never enforced outside a `<form>` submit; the server holds the same cap for client-written expenses (`MoneyService.applyLedger`, `MoneyLedger.EXPENSE_MAX`) and rounds to paise before its > 0 check, so 0.001 is refused rather than stored as 0. Dates: every money date input (expense, receipt, income, transfer, loan, repayment) has `min: MIN_DAY` (1900-01-01) and its save refuses an earlier day under the field (`tooEarly`, `EARLY_DAY`, the server's wording): the ledger is read from 1900 on, so an older row was counted and listed nowhere.
- Focus after a save that removes its own trigger: `focusAfterSave(...selectors)` (module level, 260 ms, past the overlay exit and a11y.js's refocus) — Save balances lands on the first account row, an expense delete (dialog or row trash, `focusAfterExpenseDelete`) on the next row's edit button (rows carry `data-exp-id`), else Add expense.
- Amount fields that open prefilled (Add income's salary, an edited expense, balances) select on focus, so typing replaces.
- `commit(fn)` mutates the doc then persists via the injected `save`; `money` is the live object.
- **Delete a doc-list item with `removeDocItem`, never a bare `filter`**: without its tombstone an
  edit to it on the other device brings it back at the next merge.
- **Every save re-renders the screen**: app.js calls `ScreenMoney` again. View state therefore lives at module level (`activeTab`, `spendFilter` + `filterScroll`, `lastSearch` typed / `searchAsked` run, `pickedDay`, `showAllIncome`, `tapeShown`, `expShown`, `expMonth`, `loanOrder`, `older`, `daySummaries`). The second group resets on a fresh visit, detected by the previous root being detached (`moneyRoot.isConnected`; app.js builds the new screen before swapping). `loanOrder` keeps loan rows where they were on Settle/Undo until a tab switch.
- A new expense at or above `settings.reflectThreshold` (0 = off) gets a toast with **Reflect**, which opens the "Quick reflection" sheet; it no longer opens by itself. Otherwise, when it is this month's 5th in a tag with no budget, the toast offers **Set budget** at `budgetOffer`'s figure (starter-packs.js, same 30-day rule as below), one tap.
- **Set budgets** (`openSetBudgets`) prefills every tag without a budget from `budgetsFrom(money, today, Infinity)` (starter-packs.js: last 30 days, 10% under, nearest 100, capped at the field's 10,000,000; never Others), marked "Suggested" until typed over. Save accepts them as they are.
- Self-check `_demo()` at the bottom runs **only on Vite DEV**, wrapped in try/catch so it never
  blocks boot. It covers: challenge progress, empty-account health = 0, income/loan sums,
  challenge suggestions. Add an assert here when you touch an engine. It also calls `share-card.js`'s
  `_demo()`, which has no DEV hook of its own.

## Accounts, the week chart, day summaries (Overview / Spending)

- `accountsCard` (Overview, under the hero): balances, `openAddAccount` / `openEditAccount` ("in it right now"
  moves the opening balance, history untouched; remove = archive when it has history) / `openSetBalances`
  (fields prefilled with each home-currency account's balance, a negative cash/bank one as 0, selected on focus; only a changed one is PUT; prompt: shown until `settings.accountsSetUp` or any opening balance, and again while a non-card balance is negative; an expense booked to an account no longer counts as answered), `openTransfer` (From disables itself in To, Swap, quick amounts, "X has ₹… now"),
  and the last 3 transfers with undo — a transfer appears in no spending view, so this is where it's seen.
  Account writes go through the injected `accountRequest`, which app.js queues behind unsent ledger writes.
- "Paid from" / "Received in" = `accountPicker` over `segmented`; the expense modal defaults to
  `settings.lastAccountId`, bills to the first bank/card account (same rule as the WhatsApp path).
  Its tag starts on `defaultTagOf(money)`: Customise's "Default tag" is **Last used** (the newest
  expense's tag) or **Always one tag**, stored as `defaultTagSet` beside `defaultTag` because every
  account starts with `defaultTag: 'others'`, so the tag alone can't say "picked Others" (a doc
  without the flag counts anything but Others as picked; an Others picked before the flag can't be told from the factory default, so it reads as Last used, which is what the form did with it then too); typing a note still re-guesses it until a tag is picked.
  The picker lists active accounts plus `initial` when it is archived, so editing an entry never
  silently moves it. `{allowNone: true}` adds a last **None** segment (`get()` = null); the expense edit passes it and starts on `ex.accountId || null`, so an edit of an expense with no account no longer books it to Cash (saving None deletes `accountId`). An edit is booked by `editedHomeAmount` (money-core.js): an untouched amount on the same account keeps
  `amount` + `orig` as stored, a changed one on the same account keeps the row's currency and rate,
  any move to another account (even with the amount untouched) goes through `toHomeAmount`.
- **Adding and scanning are one button.** A new expense's dialog (`openExpenseModal(money, save, prefillDate,
  existing, scan)`, `scan` = `requestReceiptScan`) leads with "Scan a receipt": a camera pick closes it and
  opens `openReceiptModal(money, save, scan, {file})` (module level, so Home reaches it), which scans that
  photo at once; with a file handed in the native file input is hidden behind a **Retake** button. It
  has the same **Paid from** as the expense form (default `settings.lastAccountId`, remembered on save;
  amounts stay home currency, ponytail). There is no separate Scan receipt button on Spending any more. Each receipt row is name,
  amount, remove, and under them a tag `<select>` (`gb-money-receipt-tag`) on the predicted tag; changing
  it by hand stops renaming from re-guessing (`r.picked`). The scan sends the user's tags
  (`mergedCats` as `{key, label}`) and the AI tags each line from them (`MoneyService.parseReceipt`
  keeps only a key the user has, and folds a discount into the line above, running on into earlier lines when bigger, and a leading one into the next line); an untagged line falls back to `suggestCategory` on its name, then
  on the merchant. No AI: the photo stays as a reference and the rows are typed in.
- **`predictCategory(text, history, categories)`** (money-core.js, pure; `money-category.test.mjs`) is what
  every tag guess is (`suggestCategory(text, money)` = it over `money.expenses` + `mergedCats`): the
  newest expense with the same note, else the one sharing the most words (an Others one only on an exact
  note), else a tag named outright by its label, else `KEYWORDS` by whole word (or a 4+ letter prefix:
  "chocolate" used to be Transport, from "ola"), else 'others'. A user's correction is saved on the
  expense, so it is the next guess with nothing stored for it. Quick add can call it as is.
- `openExpenseModal` also edits: same id, reflection and createdAt kept;
  the expense row's text is the edit button (`gb-money-exp-edit`), delete sits in the dialog (at once, with an Undo toast) and the row (`confirmDelete`). Both go through `dropExpense(m, id)`, which also clears the bill's `paidFor` when the row was its `sub-<id>-<month>` payment. The date is `max` today and refused past it (`fieldRefusal`, under the field): every list ends at today, so a later date vanished. Income has the same edit mode (`openAddIncome(existing)`, row text = edit button); a new one starts on the last salary's amount and account.
- **"Salary arrived?" on Home** = `SalaryNudge` (money-home.js) over `salaryDue` (moved to money-core.js with `salaryPattern`, so the boot chunk has it); it and the Income tab's `salaryDueCard` both log `salaryDueRow(money, due)`.
- `weekBars(expenses, {selected, onPick, noSpendDays})`: amount over each bar, weekday + date under, "No log"
  for an empty day (worked out, not stored), "No spend" for one marked so. An outlier over 3x the next day
  caps the scale at 1.5x the next and draws that bar cut off (`is-clipped`), keeping its real label.
- `dayPanel(day)`: facts from the local copy at once, the server's rules paragraph from `requestDaySummary`, cached
  per screen by the day's entries (`stable()`), with Try again on error. app.js runs `requestDaySummary`
  behind `moneySaveQueue` + `flushLedger`: asked before the new expense reached the server, it
  summarised the old day and that answer was kept under the new key; an empty day offers
  "Add an expense" (date prefilled) and "I spent nothing".
- `searchExpenses` answers are scoped "since <earliest loaded month>", never "all time" (only ~13 months are loaded). Intents, checked in order: **essentials** ("unavoidable", "essential", "necessary": everything outside shopping/entertainment); **worth it** (a negation before skip/avoid/cut, "worth it": rated ≥4/5 or planned); **skip** ("skip", "avoid", "unnecessary", "not worth it"): spends rated ≤2/5 or unplanned wants not rated ≥4, with the
  reason on each row (`e.why`); a question it can't narrow tries its words against notes and tags, then says
  it didn't understand — it used to return every expense as "matching".
- `fmtDateShort` adds the year only when it isn't this year (two "1 Oct" salaries were different Octobers).
- Every save passes its snapshot: `save(next, money)` / `commitOn`. app.js `saveMoney(next, base)` diffs against `base` and lays the change onto the live state (`applyLedgerDiff` for ledger rows, `applyDocDiff` for the document), so an item that arrived after the snapshot is never sent as a delete, and a document key the save didn't touch is never overwritten from the snapshot.

## Document ops (`docDiff` / `applyDocDiff`, money-core.js)

`docDiff(before, after)` is what one save changed in the document part, as ops keyed by what they touch:
`"<list>:<docId>"` for a list item (`docId`: `id`, else a tag's `key`, else the value — no-spend days),
`"<obj>.<key>"` for one key of budgets / rollover / settings / tombstones (`gone: true` = removed),
`"<key>"` for a scalar. Ops combine with `Object.assign` (newest per key wins). `applyDocDiff(copy, ops)`
lays them on any copy: an edited item replaces theirs (keeping the later `paidFor` / `postedFor`; its `contribs` / `repaid` are three-way against the op's `base` item, `union3`: ours, less what they removed, plus what they added), a new
one is appended unless the copy has a tombstone for it, a removed one goes. app.js keeps the ops the
server has not accepted in `<money key>.docPending` and replays them over every copy it adopts from the
server (boot load, back online, a 409, bank Sync now). `money-doc.test.mjs` pins the scenarios: an offline
loan repayment surviving the next load, a stale Home snapshot not dropping the laptop's goal, a 409
keeping our goal contribution and their Mark as paid (`money-merge.test.mjs`: both devices' contributions and repayments), a cleared budget and a deleted tag staying gone.
