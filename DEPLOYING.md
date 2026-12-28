# Deploying Growth Buddy

Three artifacts ship independently: the **API** (Spring Boot), the **web app**
(static `dist/`), and the **mobile shell** (Capacitor, in `../Growth-Buddy-Mobile`).

## The two variables that fail silently

Everything else here either works or breaks loudly. These two don't:

**`SPRING_PROFILES_ACTIVE=prod`** — four separate guards key off this string
(`SessionService`, `MailService`, `DataSeeder`, `AuthService`). Without it the
API boots happily on the public dev HMAC secret, logs OTPs to the console
instead of erroring, and seeds a demo account with a well-known UUID. The
Dockerfile bakes it in so a deploy cannot omit it; if you run the jar directly,
you must set it yourself.

**`VITE_API_BASE`** — read at *build* time and baked into the bundle. Get it
wrong and the app calls the visitor's own machine. The app now throws on
startup rather than doing that quietly, but the only fix is a rebuild — and for
a published mobile binary, an app store update.

## One container, both halves (simplest)

The image builds the frontend and the API together, and the API serves the
bundle. Because both come off one origin the app uses relative paths, so
`VITE_API_BASE` is empty and CORS never applies.

```bash
docker build -f backend/Dockerfile -t growth-buddy .
docker run -p 8080:8080 --env-file prod.env growth-buddy
```

Hosting the frontend separately instead? Build with an explicit
`VITE_API_BASE=https://api.example.com`, deploy `dist/` to a static host, and
set `CORS_ALLOWED_ORIGINS` to that host's origin.

## Free hosting, end to end

Runs at no cost on an always-free VM. Every managed option was rejected for one
of two reasons: free MySQL tiers cap near 1GB, and free container tiers sleep —
which silently kills the schedulers (see below).

1. **Oracle Cloud Always Free**, Ampere A1 (ARM). The image builds on arm64.
   Always Free also includes 200GB of block storage, so give the boot volume
   most of it: MySQL is just files on that disk, which is how this ends up with
   far more database room than any free managed tier.
   Google Cloud's always-free `e2-micro` is the fallback if A1 capacity is
   unavailable — 1GB RAM, so build the image elsewhere and only run it there.
2. **A free DuckDNS subdomain** pointed at the instance's public IP. Any stable
   hostname works; the requirement is *stable*, see the warning up top about
   `VITE_API_BASE` being baked in at build time.
3. Open 80 and 443 in **both** the VCN security list and the instance firewall.
   Oracle images ship with iptables rules that drop traffic the security list
   already allowed — a box unreachable despite correct cloud config is almost
   always this.
4. `cp prod.env.example prod.env`, fill it in (add `TRUST_PROXY=true`: Caddy is
   the proxy in front of the app), then `docker compose up -d --build`.

Caddy issues and renews the certificate; port 80 must stay open for renewal.

**Nothing here may scale to zero.** `ReminderDeliveryScheduler` runs every
minute, `DigestScheduler` hourly, `DataCleanupJob` nightly — all inside the JVM.
A host that sleeps the container on idle still answers web requests (it wakes on
HTTP) while firing no crons at all, so reminders and digests simply never send.
Nothing errors. That is what rules out the free tiers that would otherwise fit.

## Render + TiDB (free, no card)

The fallback when no card is available for Oracle. Weaker than a VM — the free
web service sleeps after 15 minutes and has 512MB — but it needs no payment
method and the database is permanent.

**TiDB first**, because the API will not boot without its connection details.
TiDB Cloud Starter is MySQL wire-compatible and free permanently. Create the
cluster, then apply `tableCreationQueries.sql` to it. `ddl-auto: none` means
Hibernate only ever issues DML against it, so the usual MySQL-vs-compatible
risk (schema generation, validation) never comes into play.

**Then the web service.** Render builds the Dockerfile on its own builder, not
on the 512MB instance, so the build has room even though the runtime does not.

| Setting | Value |
|---|---|
| Service type | Web Service |
| Runtime | Docker |
| Dockerfile path | `backend/Dockerfile` |
| Docker build context | `.` — the repo root, **not** `backend/` |
| Instance type | Free |

The context directory is the one people get wrong: the Dockerfile copies
`package.json`, `scripts/` and `styles/` from the repo root to build the
frontend, and fails immediately if pointed at `backend/`.

Environment variables, beyond the ones in `prod.env.example`:

| Variable | Value |
|---|---|
| `DB_HOST` `DB_PORT` `DB_NAME` `DB_USER` `DB_PASSWORD` | from TiDB |
| `DB_SSL_MODE` | `REQUIRED` — TiDB mandates TLS, the opposite of the compose setup |
| `JAVA_OPTS` | leave unset — the image's own default is already sized for 512MB |
| `MAILJET_API_KEY` / `MAILJET_SECRET_KEY` | from Mailjet — see above |
| `CORS_ALLOWED_ORIGINS` | `https://<service-name>.onrender.com` |
| `PORT` | `8080` |
| `TRUST_PROXY` | `true` — see below |
| `TRUST_PROXY_HOPS` | `1` — see below |

**`TRUST_PROXY` is not optional behind any proxy.** Off, the socket peer is the
client, and behind Render (or Caddy) that is the proxy for everyone: the per-IP
limits on login, signup and OTP (10 per 5 minutes) become ONE bucket for the
whole user base, and one script can lock every user out; HSTS is never sent and the sessions list shows the proxy. On, `ClientIp` takes
the entry `TRUST_PROXY_HOPS` from the **right** of `X-Forwarded-For`: each
proxy appends the peer it saw, so the rightmost entry is the one our proxy
wrote and the leftmost is whatever the client sent. One proxy (Caddy, or
Render's edge) = 1. Check it once after a deploy: set
`LOGGING_LEVEL_COM_GROWTHBUDDY_COMMON_CLIENTIP=DEBUG`, sign in from a phone on
mobile data, and the log shows `X-Forwarded-For="…" peer=… -> <ip>`. The
picked address must be the phone's public IP (compare with any "what is my IP"
page). If it is a proxy address instead, raise the hop count by one. Then
remove the DEBUG variable.

**CSP.** The shell's policy is Report-Only and reports to `/api/csp-report`;
violations land in the log as `[csp]` lines. Watch them for a week of real
traffic, then set `CSP_ENFORCE=true`. `CSP_CONNECT_SRC` adds origins to
`connect-src` (only needed if the API or socket ever moves to another host).

**`MAILJET_API_KEY` / `MAILJET_SECRET_KEY` are not optional here.** Render's
free tier blocks outbound SMTP (25/465/587), so Gmail can only time out and
signup returns 500 — no account can be created. `MailService` sends over HTTPS
when these are set.

Mailjet rather than Brevo, which was tried first: `api.brevo.com` resolves into
Cloudflare, and Cloudflare terminates the TLS handshake from Render's shared
egress IPs before a request is ever sent — `SSLHandshakeException: Remote host
terminated the handshake`, which looks like a certificate fault and is not one.
Forcing HTTP/1.1 does not help; nothing client-side does. `api.mailjet.com` is
not fronted that way. Check `dig` before picking a replacement: `api.resend.com`
is behind Cloudflare too.

This is not only a Render problem: **OCI blocks outbound port 25 for every
tenancy created after 2021-06-23**, and Always Free instances report 587/2525
blocked too. Moving to a VM fixes the sleeping schedulers, not email. Treat the
API path as the permanent one and SMTP as the local-development convenience.

The image now defaults to `-XX:MaxRAMPercentage=40 -XX:+UseSerialGC -Xss512k
-XX:+ExitOnOutOfMemoryError`, which is the 512MB budget; set `JAVA_OPTS` only to
override it on bigger hardware. **A heap over ~200MB here breaks email**, not
memorably at boot but later: sending an OTP is the first thing that touches
`java.net.http`, which lazily loads its TLS and selector classes, metaspace
fails to commit against a heap that already took the container's memory, and
signup returns 500 with `OutOfMemoryError: Metaspace` from inside
`MailService.sendViaApi`. Everything that does not send email keeps working,
which is what makes it look like a mail bug. 50% was still too tight.

**Do not cap metaspace.** An earlier version of this file suggested
`-XX:MaxMetaspaceSize=96m`; Spring Boot with JPA and 44 entities loads more
class metadata than that, and the cap turns into the same
`OutOfMemoryError: Metaspace` on the first real request. Cap the heap, which is
the part that actually scales with load, and let metaspace settle where it
needs to (~130MB here).

Worker threads matter for the same reason: `TOMCAT_MAX_THREADS` defaults to 50
(was 300) and `TOMCAT_MIN_SPARE_THREADS` to 5, because thread stacks come out of
the same native memory metaspace needs, and the DB pool is 8 — 300 workers only
queue harder on Hikari. Raise both on a real instance.

`CORS_ALLOWED_ORIGINS` is a chicken-and-egg: the app refuses to start without
it, and you do not know the URL until the service exists. The URL is
`https://<the name you typed>.onrender.com`, so set it from the name up front.

`VITE_API_BASE` needs no build arg — the Dockerfile defaults it to empty, which
is the same-origin answer, and Render serves the API and frontend on one URL.

**Reminders will be unreliable here.** The schedulers only run while the
container is awake, and a free service sleeps after 15 minutes idle. An
external pinger keeps it up, but that is explicitly discouraged by most free
hosts. Treat reminders as degraded until this moves to a VM — the move is env
vars only, the image is identical.

### Keeping it awake

The free service sleeps after 15 minutes idle, and the schedulers only run while
the container is up. `config/KeepAwake` handles it: every 10 minutes the app requests
its own public URL (`RENDER_EXTERNAL_URL`, set by Render; unset elsewhere, so it does
nothing locally), which counts as inbound traffic. It cannot wake an instance that is
already asleep; the next visit does. A failed ping logs `[keep-awake]`.

A GitHub Actions pinger was tried first and removed on 2026-12-27: its requests were
answered with 429. For an outside pinger as well:

- **Target `/actuator/health`**, not `/`. It is already public and unauthenticated,
  and Boot's health aggregate includes the datasource check — so a TiDB outage
  returns 503 and the pinger doubles as real monitoring.
- **5-minute interval** (UptimeRobot's free floor) is well under the 15-minute
  sleep threshold.

Budget it: Render allows **750 instance-hours/month** across all free services and
a month is ~730 hours, so pinging 24/7 leaves ~20 hours of headroom and no room
for a second free service. Pinging only 06:00–24:00 local drops it to ~540 hours
and costs nothing real — a reminder that fires at 3am is not read at 3am.
`DataCleanupJob` (03:30) then runs whenever the service is next awake, which is
fine for a nightly tidy-up.

Keep-alive pinging is discouraged by most free hosts. It is a stopgap until this
moves to an always-on VM, where the schedulers just work and none of this applies.

## API

Required (no defaults under the `prod` profile — the app won't start without them):

| Variable | Notes |
|---|---|
| `DB_HOST` `DB_NAME` `DB_USER` `DB_PASSWORD` | |
| `SESSION_HMAC_SECRET` | 32+ random bytes. `openssl rand -base64 48` |
| `CORS_ALLOWED_ORIGINS` | your web origin, comma-separated. Never localhost |

Optional: `DB_SSL_MODE` (defaults to `REQUIRED` in prod — set `DISABLED` only
for a socket-local MySQL), `DB_POOL_SIZE`, `MAIL_USER`/`MAIL_PASS`,
`OPENAI_API_KEY`, `VAPID_*`, `WHATSAPP_*`, `SETU_*` (the bank feed, below).

**Schema is not auto-created, and not checked either.** `prod` runs
`ddl-auto: none` (`SPRING_JPA_DDL_AUTO` overrides it). Apply
`tableCreationQueries.sql` before the first deploy and before any release that
adds a table — nothing will remind you. A missing column surfaces as a runtime
500 on the first request that touches it, not as a failed boot.

`validate` is the setting you want and it does not pass yet: against a database
built from the schema file it reports 73 type differences, nearly all dialect
spelling (`timestamp` vs `datetime(6)`, `tinyint(1)` vs `bit(1)`, ENUM ordering).
Reconcile those and switch it on. Never `update` — it cannot alter FK-referenced
columns, so it fails halfway and leaves the schema part-migrated.

## Web app

```bash
VITE_API_BASE=https://api.example.com npm run build
# deploy dist/ to any static host
```

Spring serves `dist/` when it finds one, with a one-year immutable cache on the
content-hashed assets, one day then revalidation on the unhashed `/icons/`, and
`no-cache` on `sw.js` (a hard-cached service worker pins clients to a dead build). With no `dist/` it falls back to the raw source
tree with caching off — that fallback is what `./run.sh` uses for local
development, and it has no service worker or bundling.

Source maps are emitted as `hidden`: they land in `dist/` but nothing links to
them. Upload them to your error tracker, don't publish them.

## Mobile

```bash
cd ../Growth-Buddy-Mobile
VITE_API_BASE=https://api.example.com npm run sync
```

`npm run sync` rebuilds the web app and copies `dist` into `www`. The API base
is baked in at that moment, so the variable must be set for *this* command, not
at app launch.

Android release builds need a keystore, passed by env — never committed:

```bash
keytool -genkeypair -v -keystore gb-release.jks -keyalg RSA -keysize 2048 \
        -validity 10000 -alias gb

GB_KEYSTORE=$PWD/gb-release.jks GB_KEYSTORE_PASSWORD=... \
GB_KEY_ALIAS=gb GB_KEY_PASSWORD=... ./gradlew assembleRelease
```

Losing that keystore means you can never update the listing again. Back it up
somewhere that isn't this machine.

Bump `versionCode` in `android/app/build.gradle` for every Play Store upload —
it is still `1`.

## WhatsApp reminders

Live on Meta's free test number with the approved `gb_reminder_v2` UTILITY
template, which means delivery only to the 5 allow-listed recipients. Going
wider needs a real business phone number on a verified business. The scheduler
no-ops cleanly when unconfigured, so this never blocks a deploy.

WhatsApp OTP still rides the reminder template: AUTHENTICATION-category
templates are refused until Meta Business Verification completes. Once it does,
create the auth template and set `WHATSAPP_AUTH_TEMPLATE` — `WhatsAppService`
switches to the copy-code shape with no code change. See `.env.example` for the
variables.

## Backups & incidents

**Documented, not automated.** Nothing below runs on a schedule; nobody is paged.
Until it is automated, it is a checklist a person runs.

### Back up

TiDB Cloud Starter keeps its own automatic backups, but you cannot restore them
into a different cluster on the free tier — so also take a logical dump you hold:

```sh
# Weekly, and always before deploying a new db/migration file. DB_* are the Render values.
mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p"$DB_PASSWORD" \
  --ssl-mode=REQUIRED --single-transaction --no-tablespaces --set-gtid-purged=OFF \
  "$DB_NAME" | gzip > "gb-$(date +%F).sql.gz"
```

(TiDB's `dumpling` works too: `tiup dumpling -h $DB_HOST -P $DB_PORT -u $DB_USER -p $DB_PASSWORD --filetype sql -o ./gb-dump`.)
Store the file somewhere that is not the TiDB account. It holds every user's data —
encrypt it (`gpg -c`) and treat it like the production database.

### Restore

1. Create an empty database (a new TiDB cluster or a fresh `DB_NAME`).
2. `gunzip -c gb-YYYY-MM-DD.sql.gz | mysql -h … -P … -u … -p --ssl-mode=REQUIRED <db>`
3. Nothing to run by hand: Flyway applies newer `db/migration` files at boot (a dump from
   before build 139 may also need `migrations.sql`).
4. Point the Render `DB_*` variables at it and redeploy. Check `/actuator/health` is `UP`.

### After a deploy (smoke test, by hand)

`/actuator/health` → `UP`; open the site, check the console prints the new
`[gb] build` number; sign in; open Home and one lazy screen (Goals); fire
Settings → Alerts → test notification. Errors from real phones land in the server
log as `[client] …` lines (`POST /api/client-errors`).

### Uptime

Nothing alerts today: `KeepAwake` only logs a failed self-ping. Point an UptimeRobot
monitor at `/actuator/health` so a 503 emails someone.

### Rotating a secret

Set the new value in Render, redeploy, then revoke the old one at its source.
What each rotation costs users:

| Secret | Consequence of rotating |
|---|---|
| `SESSION_HMAC_SECRET` | **Every session ends** (stored tokens are HMACs of it) and outstanding push Snooze links stop working. Everyone signs in again. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Every web push subscription is dead; each browser must turn notifications off and on again. Rotate only on a leak. |
| `WHATSAPP_ACCESS_TOKEN` | None if the new token is live before the old is revoked (Meta Business settings → System users). |
| `WHATSAPP_APP_SECRET` | Webhook signatures fail until Meta and Render agree — rotate both together. |
| `AI_GATEWAY_TOKEN` (Cloudflare AI Gateway) | None; AI features fall back to canned answers during the gap. Also rotate the Anthropic key behind the gateway on a leak. |
| `MAILJET_API_KEY` / `MAILJET_SECRET_KEY` | OTP and reset mail stops during the gap — no one can sign up or reset. Be quick. |
| `DB_PASSWORD` | Downtime between the TiDB change and the redeploy. |

### Incident: a secret leaked

Rotate it (table above), check the Render and Cloudflare logs for use, and if
user data may have been read, tell the affected users — the contact address in
`public/privacy.html` is the one they know.

## Bank feed (Account Aggregator via Setu)

Money's "Connect your bank" pulls bank transactions through RBI's Account
Aggregator framework, with Setu as the FIU gateway. It stays hidden until all of
`SETU_CLIENT_ID`, `SETU_CLIENT_SECRET`, `SETU_PRODUCT_INSTANCE_ID` and
`SETU_REDIRECT_URL` are set.

1. On Setu Bridge (bridge.setu.co), create an Account Aggregator FIU product.
   Sandbox gives credentials at once; going live needs Setu's FIU onboarding
   (or your own FIU registration).
2. Copy the client id, secret and product instance id into the variables above.
   `SETU_AA_BASE_URL` is `https://fiu-sandbox.setu.co` for sandbox and
   `https://fiu.setu.co` for live.
3. Set `SETU_REDIRECT_URL` to the web app's URL. The AA sends the user there
   after they approve.
4. Generate `SETU_WEBHOOK_TOKEN` (`openssl rand -hex 24`). Register
   `<api origin>/api/money/bank/webhook?token=<that value>` as the
   notification URL on Bridge. Setu signs nothing, so the token is the only
   gate, and the server re-reads every notified consent or session from Setu
   before acting on it.
5. Apply the `bank_feed_consents` table (the end of `migrations.sql`).

Without the webhook it still works: `BankFeedService.tick` collects sessions
every 15 minutes.

| Rotating | Effect |
|---|---|
| `SETU_CLIENT_SECRET` | Calls fail until Render has the new one. Consents are unaffected. |
| `SETU_WEBHOOK_TOKEN` | Notifications 401 until Bridge has the new URL. The 15-minute tick covers the gap. |
