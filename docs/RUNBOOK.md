# Go-Live Runbook — Meal Planner v1.0

How to take the daemon from "code-complete on `main`" to "posting a weekly draft
in Slack." Everything here is **ops** — the runtime code is done; these are the
external accounts, secrets, env vars, and the launch/verify sequence.

> **Read this first — populate the recipe index once.** The daemon auto-syncs
> from Apple Notes before each real generation (`q95.8`, merged), but on a fresh
> machine the recipe index (`./data/*.sqlite`) starts empty. Run **`pnpm sync`**
> once up front (see [§6](#6-populate-the-recipe-index)) so the very first plan
> has a corpus to select from — the initial embed also downloads the local model
> and can take a minute. After that, the weekly run keeps the index fresh on its
> own.

---

## 0. Prerequisites

- The **family Mac** that will host the daemon (must stay awake — see [§7](#7-keep-the-mac-awake-launchd)).
- **Node ≥ 22** and **pnpm** (`packageManager` pins `pnpm@11.11.0`). Dev uses
  whatever node you like; **prod uses only the official tarball node at
  `~/.local/node`** — see [§0.0](#00-prod-layout--bd-wod).
- Apple Notes on that Mac containing the recipe corpus (the Recipe MCP reads
  local Notes via `osascript`/JXA — this is why the daemon is local, not cloud).
  This requires two macOS privacy (TCC) grants for the process that runs the
  daemon — **Automation → Notes** and **Full Disk Access** — which launchd
  **cannot** grant interactively. Do [§0.1](#01-macos-permissions-tcc--grant-before-first-run) **before** the first run, and re-verify after every OS update.
- Admin access to your **Slack workspace** (to install an app).
- An **Anthropic** account you can create an API workspace/key in.
- Decide your secret-storage path: **1Password service account** (recommended)
  or a **chmod-600 env file** (simpler). Both are supported by `loadSecrets`.

```bash
pnpm install
pnpm build          # tsc -> dist/
pnpm test           # sanity: full suite green
```

### 0.0 Prod layout  · `bd wod`

Prod is **not** run from the dev checkout (`~/Projects/jonbackhaus/meal-planner`).
Three locations, each with one job, so a dev build or a Homebrew upgrade can
never change what the launchd daemon runs:

| What | Path | Notes |
|------|------|-------|
| **node** | `~/.local/node` (`bin/node`) | Official nodejs.org LTS `darwin-arm64` tarball. |
| **code** | `~/.local/opt/meal-planner` | Git clone on `main`: `dist/`, `node_modules/`, `native/ekreader`. |
| **state** | `~/.local/share/meal-planner` | The plist `WorkingDirectory`: `data/` + `logs/`. |

- `data/` holds `meal-planner.prod.sqlite`, the recipe index
  (`recipe-index.sqlite`), `backups/` (`session-<UTC-ISO>.sqlite`),
  `boot-failure-state.json` and `meal-planner.log`. `logs/` holds
  `meal-planner.{out,err}.log` (plist `StandardOutPath`/`StandardErrorPath`).
  Every state path in the code is `./data/...` relative to the process cwd, so
  pointing `WorkingDirectory` at the state dir moves all of it with no code
  change.
- `native/ekreader` is resolved relative to the code (`import.meta.url` in
  `src/calendar/calendar-reader.ts`), not the cwd, so it is found inside the
  clone. Its Calendars grant follows its signing identity, not its path.
- Prod uses **no `.env`**: config comes from the plist `EnvironmentVariables` and
  secrets from 1Password. (`.env` only affects dev `pnpm dev`/`pnpm sync`.)
- The probe script (`scripts/tcc-probe/run.sh`) lives in the clone and writes
  its log to `<clone>/logs/tcc-probe.log`, not the state dir.

**Install node (one-time)** — never Homebrew node for prod: Homebrew builds are
ad-hoc signed, so every upgrade voids the TCC grants, and `brew pin` freezes
node but not its dylib deps (`dyld: Library not loaded`).

```bash
V=v26.x.y     # current LTS line (26 "Lithium", ABI 147) from https://nodejs.org/en/download
mkdir -p ~/.local && cd "$(mktemp -d)"
curl -fsSLO https://nodejs.org/dist/$V/node-$V-darwin-arm64.tar.gz
curl -fsSLO https://nodejs.org/dist/$V/SHASUMS256.txt
grep " node-$V-darwin-arm64.tar.gz\$" SHASUMS256.txt | shasum -a 256 -c -
tar -xzf node-$V-darwin-arm64.tar.gz
codesign -dv --verbose=2 node-$V-darwin-arm64/bin/node 2>&1 | grep TeamIdentifier   # expect HX7739G8FX
mv -f node-$V-darwin-arm64 ~/.local/node
~/.local/node/bin/node --version
```

Both checks must pass (checksum `OK`, `TeamIdentifier=HX7739G8FX`) before the
`mv`. `pnpm` comes from corepack/`packageManager`; run it with
`PATH="$HOME/.local/node/bin:$PATH"` so the build uses prod node.

### 0.1 macOS permissions (TCC) — grant before first run

The daemon needs three macOS **TCC** (Transparency, Consent & Control) grants:

1. **Automation → Notes** — `osascript`/JXA controlling Notes.app (how
   `readNotes` reads note bodies).
2. **Full Disk Access** — reading `NoteStore.sqlite` directly (the NoteStore
   hashtag read, `q95.13`) and the Notes group container. Granted to the
   daemon's **`node` binary at its resolved path** — `~/.local/node/bin/node`
   (see below).
3. **Calendars** (v2.0+, only if `calendar.enabled=true`) — the compiled
   **native EventKit** helper `native/ekreader` (built by `pnpm build:native`;
   how `readCalendarEvents`, `src/calendar/calendar-reader.ts`, reads events).
   This grant targets **`native/ekreader` itself, not `node`**. `pnpm
   build:native` signs it with a stable Apple Development certificate
   (`--identifier com.backhaus.meal-planner.ekreader`, overridable via
   `MP_EKREADER_SIGN_IDENTITY`) and embeds an `Info.plist` usage description
   (without it macOS auto-denies silently), so the grant **survives rebuilds**;
   only an OS upgrade drops it. Grant the bare binary, never a `.app` wrapper.
   `ekreader` also disclaims TCC responsibility on launch (it re-spawns itself
   via `posix_spawn` + `responsibility_spawnattrs_setdisclaim`), so the grant keys
   on its own signing identity regardless of which `node` launched it; this is
   required because a hardened-runtime node (official nodejs.org build, bd `ekd`)
   cannot obtain Calendars for a child (bd `c91`).
   Degrade-safe: with `calendar.enabled=false` (the default) or an
   ungranted/failed read (native EventKit denies **fast**, no hang), the daemon
   falls back to the static cook-night count and alerts `#agent-alerts` once
   (ADR-0004 D6).

**Foreground grants do not carry to the daemon.** TCC keys on the *responsible
process*. Running `pnpm sync`, `native/ekreader`, or `osascript` from a terminal
grants the **terminal's** identity, not launchd → `node`; on macOS 27 the daemon
then still fails (Notes `-1743`, ekreader "Calendars access not granted") even
though the same command works in your shell (proven twice: bd `uzt`, bd `17g`).
Launchd has no UI of its own, so the prompts must be raised from a job launched
**by launchd, with the same `node`** the daemon uses. That is what the probe
does.

**Grant + verify with the launchd probe** (`scripts/tcc-probe/`, bd `jvr`):

1. **Full Disk Access first.** System Settings → **Privacy & Security → Full
   Disk Access** → **＋** → add the daemon's `node` at its **resolved** path
   (⌘⇧G to type it): **`~/.local/node/bin/node`** (expand `~` to the real home
   directory). Not a symlink, so no resolution surprise; the probe prints it as
   `node (real)` — confirm it matches, add it, then continue.
2. **Build the helper** (if `calendar.enabled=true`), in the prod clone:
   `PATH="$HOME/.local/node/bin:$PATH" pnpm build:native` (§0.0).
3. **Run the probe:**
   ```bash
   scripts/tcc-probe/run.sh
   ```
   It renders a throwaway LaunchAgent (`com.backhaus.tcc-probe`, `RunAtLoad`,
   **no** `KeepAlive`) whose `ProgramArguments[0]` is the same `node` as the
   live daemon plist (only that key is read; falls back to
   `/opt/homebrew/bin/node` — pre-cutover only; the live plist now names
   `~/.local/node/bin/node`); set `TCC_PROBE_NODE=<path>` to probe a different
   node), bootstraps it, waits for it to finish, prints this
   run's lines from `logs/tcc-probe.log`, and boots it out. The probe job does
   three steps, each logged as `STEP OK|FAIL <ms>`:
   - `FDA` — lists the Notes group container.
   - `Notes` — `osascript -l JavaScript 'Application("Notes").notes.length'`
     (Automation → Notes).
   - `ekreader` — `native/ekreader <startISO> <endISO>` (Calendars).
   **Answer each macOS prompt** that appears (Allow). A `FAIL` on the first run
   is expected when its prompt was not yet answered.
4. **Run it a second time** to prove no prompt remains. The timing is the tell:
   a prompt-free step finishes in **tens of ms** (e.g. Notes ~140ms, ekreader
   ~25ms); a step that blocked on a prompt takes **seconds** (e.g. 2713ms /
   1751ms). All three steps `OK` and fast means the grants are in place for the
   daemon's context. If any step still `FAIL`s, fix that toggle in System
   Settings (Automation → Notes, Full Disk Access, Calendars) and re-run.

Do this **before** the first real run: under launchd a prompt cannot be shown,
so an ungranted read either returns nothing or hangs `osascript` (a hang vector
for the trigger watchdog, `bd6.11`; the read is also bounded by `notes-reader`'s
`READ_TIMEOUT_MS`).

### 0.2 Re-verify after every macOS update

**A macOS upgrade can reset or drop these TCC grants**, and a **new node binary
path** reads as a brand-new, ungranted process (proven: Full Disk Access and
Automation → Notes are lost when the path changes). That is why prod node lives
at the fixed path `~/.local/node` and is upgraded **in place** (§0.2.1) —
never via Homebrew, whose upgrades move the Cellar path. Either
turns the next weekly sync into a **silent or hanging no-op** with the daemon
otherwise looking healthy. After any OS update (or node upgrade), **re-verify
before trusting the next Sunday** by re-running the probe (§0.1 steps 1–4):

```bash
scripts/tcc-probe/run.sh     # all three steps OK, each in tens of ms
```

- Do **not** use a foreground `pnpm sync` or a terminal-run `native/ekreader`
  as the check: it exercises the terminal's grants, not the daemon's, and can
  pass while launchd fails.
- If the daemon reads **0 notes while the index already holds recipes**, it
  **alerts loudly** to `#agent-alerts` + the local log (proceed + alert,
  `fkg.7`) instead of silently planning against a stale index — treat that
  alert as "re-run the probe and re-check Automation + Full Disk Access", not
  "the corpus is empty".
- If `calendar.enabled=true` (v2.0+), the **Calendars** grant (on
  `native/ekreader`, not `node`) can be dropped by an **OS upgrade** — a dropped
  grant degrades to the static cook-night count + a one-time `#agent-alerts`
  alert (ADR-0004 D6) rather than a hang or failed post. Re-grant by re-running
  the probe and answering the prompt. A `pnpm build:native` recompile does
  **not** drop it (stable-cert designated requirement, bead ob8/12p).

#### 0.2.1 Node upgrade + rollback

Upgrade in place so the path (and therefore the FDA + Automation → Notes
grants) is unchanged. These are prod-deploy actions: the user runs them.

```bash
V=v26.x.y     # new release on the prod LTS line; download + verify exactly as in §0.0 (SHASUMS256 + team HX7739G8FX)
mv -f ~/.local/node ~/.local/node.prev
mv -f node-$V-darwin-arm64 ~/.local/node          # the verified, extracted tarball
~/.local/node/bin/node --version
~/.local/opt/meal-planner/scripts/tcc-probe/run.sh   # twice; all steps OK, tens of ms the second time
launchctl kickstart -k gui/$(id -u)/com.backhaus.meal-planner
```

Rebuild native modules against the new node first if the ABI changed
(`PATH="$HOME/.local/node/bin:$PATH" pnpm install --frozen-lockfile` in the
clone, before the kickstart). Then confirm `launchctl list | grep
com.backhaus.meal-planner` shows a PID and a fresh
`~/.local/share/meal-planner/data/backups/session-*.sqlite` appears.

**Rollback:** `mv -f ~/.local/node ~/.local/node.failed && mv -f ~/.local/node.prev
~/.local/node`, rebuild native modules if you rebuilt them, kickstart. Same
path, so the grants still apply. Delete `node.prev` once the new node has run a
full week.

### 0.3 Apple-schema-change risk  · `bd fkg.7`

The Notes automation interface and the `NoteStore.sqlite` schema are **private
Apple surfaces that can change across macOS versions** — a JXA property that
disappears/renames, or a NoteStore table/column change, can break `readNotes`
or the hashtag read (`q95.13`) even with permissions fully granted. This is a
known, accepted v1.0 risk (both reads fail soft — a Notes read failure is
proceed + alert, and a failed NoteStore tag read preserves cached tags rather
than wiping them, `q95.13`). After a **major** macOS upgrade, treat the §0.2
`pnpm sync` re-verify as also covering schema drift: a read that returns
implausibly empty or malformed after an upgrade may be a schema change, not a
permission loss — check the daemon's logs / `#agent-alerts` and, if needed, the
`osascript` output by hand before the next weekly run.

---

## 1. Create the Slack app + channels  · `bd bj1.1`

1. Create three channels in your workspace:
   - `#meal-plan` — the **prod** draft target.
   - `#dev-meal-plan` — the **dev** draft target (isolated from prod).
   - `#agent-alerts` — operational alerts (failures, cost caps, stale rows).
2. Create a Slack app (<https://api.slack.com/apps> → *From scratch*), pick the
   workspace.
3. **OAuth & Permissions → Bot Token Scopes:** add **`chat:write`**. That is the
   only scope v1.0 needs — it is outbound-only via the Web API. Do **not** enable
   Socket Mode or add an app-level (`xapp-…`) token; those are a v3.0 concern.
4. **Install to Workspace.** Copy the **Bot User OAuth Token** (`xoxb-…`).
5. **Invite the bot** to all three channels: `/invite @your-app` in each. The bot
   can only post to channels it's a member of.
6. Grab each channel's **ID** (not its name): open the channel → channel name →
   *About* → copy the `C0…` ID at the bottom. The daemon **requires channel IDs**
   and rejects `#name`-style values by design (a name lookup could silently
   resolve a dev run into the prod channel).

You now have: `xoxb-…` token, and three `C0…` channel IDs.

---

## 2. Create the Anthropic API workspace + key  · `bd fkg.4`

1. In the Anthropic Console, create a dedicated **API workspace** for this bot
   (isolates spend and lets you scope a key).
2. Create an **API key** in that workspace. Copy the `sk-ant-…` value.
3. Set a **low spend alert** on the workspace (Anthropic offers alerts, not
   enforced per-key cutoffs — the *hard* dollar cap is enforced in our code via
   `generationDollarCap`; the console alert is your backstop). Start low, e.g.
   \$5–10/mo; the weekly cron is cheap and the real runaway risk (a v3.0 revision
   loop) doesn't exist yet in v1.0.

Model/pricing note (`docs/SPEC.md` §9.3): default model is `claude-sonnet-5` at
`medium` effort. `modelRates` in `src/config/config.ts` seeds Sonnet-5 pricing
for cost accounting; edit that map if pricing changes.

---

## 3. Store the two secrets

v1.0 loads exactly two secrets: the **Slack bot token** and the **Anthropic API
key** (`src/secrets/secrets.ts`). Pick one source — `loadSecrets` auto-detects
**1Password** when `OP_SERVICE_ACCOUNT_TOKEN` is present, otherwise falls back to
**env**.

### Option A — 1Password (recommended)

1. Use a **dedicated vault** (`Meal-Planner`) holding one item per secret, each
   with a `credential` field: `anthropic-api` (the `sk-ant-…` key) and
   `slack-app` (the `xoxb-…` token). A dedicated vault keeps these isolated from
   unrelated secrets and lets the service account be scoped to exactly them.
2. Create a **service account** with **read-only** access to **only** the
   `Meal-Planner` vault (least privilege); copy its token (shown once).
3. Set these env vars for the daemon (the `op` CLI must be installed and on
   `PATH`):

   ```bash
   export OP_SERVICE_ACCOUNT_TOKEN="ops_…"
   export MP_OP_SLACK_TOKEN_REF="op://Meal-Planner/slack-app/credential"
   export MP_OP_ANTHROPIC_KEY_REF="op://Meal-Planner/anthropic-api/credential"
   ```

   Verify the refs resolve without printing the secrets:
   `op read "$MP_OP_ANTHROPIC_KEY_REF" >/dev/null && echo ok`. To rotate the
   service account, issue the new token and confirm `op read` works **before**
   revoking the old one.

   > If `OP_CONNECT_HOST` / `OP_CONNECT_TOKEN` are set in the environment, the
   > loader strips them from the `op` child env on purpose — Connect vars
   > outrank the service-account token and would misdirect auth. You don't need
   > them; just be aware.

Boot loads secrets with a **15s timeout** — a hung `op` CLI fails boot loudly
rather than hanging forever.

### Option B — env file (simpler)

Put the raw values in a **chmod-600** file that only the daemon user can read,
and export them before launch:

```bash
export MP_SLACK_BOT_TOKEN="xoxb-…"
export MP_ANTHROPIC_API_KEY="sk-ant-…"
```

Either way, the daemon wires the Anthropic key into `process.env.ANTHROPIC_API_KEY`
itself (the Agent SDK reads it there). **Never** commit either secret; keep them
out of logs (the code is careful never to echo secret values).

### Rotating the secrets

Secrets are loaded **once at boot** — `loadSecrets()` runs during startup and the
Anthropic key is wired into `process.env.ANTHROPIC_API_KEY` at that point
(`src/secrets/secrets.ts` + the boot wiring in `src/index.ts`). The running
daemon holds them in memory and **never re-reads them**, so a rotated secret is
**not picked up until the daemon restarts**. Rotate in this order so the daemon
is never running against a revoked credential:

**Slack bot token (`xoxb-…`)**

1. In the Slack app (**OAuth & Permissions**), rotate/reinstall to mint a new
   Bot User OAuth Token. (If the old one is compromised, you can revoke after
   step 3; otherwise leave it valid until then.)
2. **Update the value in your secret store** — the 1Password `slack-app` item's
   `credential` field (Option A), or `MP_SLACK_BOT_TOKEN` in the env file /
   plist `EnvironmentVariables` (Option B). The `op://` ref does not change.
3. **Restart the daemon** so it reloads the new token:
   `launchctl unload … && launchctl load ~/Library/LaunchAgents/com.backhaus.meal-planner.plist`
   (see §7).
4. **Verify with a dev dry-run** before trusting prod — relaunch once in
   dev + dry-run (§5, `MP_PROFILE=dev MP_POST_MODE=dry-run MP_FIRE_ON_START=1`),
   or a dev live post, and confirm it posts / renders with no auth error. Then
   revoke the old token in Slack.

**Anthropic API key (`sk-ant-…`)**

1. In the Anthropic Console (the dedicated workspace, §2), create a **new** API
   key; keep the old one active until step 4.
2. **Update the value in your secret store** — the 1Password `anthropic-api`
   item's `credential` field, or `MP_ANTHROPIC_API_KEY` (env/plist). The `op://`
   ref does not change.
3. **Restart the daemon** (as above) so it reloads and re-wires
   `process.env.ANTHROPIC_API_KEY`.
4. **Verify with a dev dry-run** — a dev + dry-run fire still calls the Agent
   SDK, so a bad key fails loudly there without touching prod spend. Once the
   run succeeds, **revoke the old key** in the console.

> Rotating the **1Password service-account token** itself (not the secrets it
> guards) is different: issue the new token and confirm `op read` works
> **before** revoking the old one (see Option A above), then update
> `OP_SERVICE_ACCOUNT_TOKEN` and restart the daemon.

---

## 4. Configuration — environment variables

All config is read from `MP_`-namespaced env vars at boot
(`src/config/config.ts`, `src/config/profile.ts`, `src/index.ts`). **Required**
vars have no default and fail boot loudly if missing.

### Required

| Var | Meaning | Example |
|-----|---------|---------|
| `MP_TIMEZONE` | IANA zone that pins the week boundary + trigger | `America/Chicago` |
| `MP_TRIGGER_TIME` | 24h `HH:MM` weekly fire time | `06:00` |
| `MP_CHANNEL_ID_PROD` | prod `#meal-plan` channel **ID** | `C0ABC123` |
| `MP_CHANNEL_ID_DEV` | dev `#dev-meal-plan` channel **ID** | `C0DEF456` |
| `MP_ALERTS_CHANNEL_ID` | `#agent-alerts` channel **ID** (see note) | `C0GHI789` |

> `MP_ALERTS_CHANNEL_ID` is only *required in practice* when `postMode === "post"`.
> If it's unset while posting, the daemon **warns and falls back to local-log-only
> alerts** (it will not crash) — but you'd miss Slack alerts, so set it for prod.
> Both `MP_CHANNEL_ID_DEV` and `MP_CHANNEL_ID_PROD` are validated even though only
> the active profile's channel is used, and dev/prod SQLite paths must differ.

### Profile + behavior

| Var | Default | Meaning |
|-----|---------|---------|
| `MP_PROFILE` | `prod` | `dev` or `prod` — bundles channel, DB path, force, post mode |
| `MP_POST_MODE` | `post` | `post` (real Slack) or `dry-run` (render + log only) |
| `MP_FORCE_REGENERATE` | dev=`true`, prod=`false` | bypass the week-keyed idempotency guard |
| `MP_SQLITE_PATH_PROD` | `./data/meal-planner.prod.sqlite` | prod session DB |
| `MP_SQLITE_PATH_DEV` | `./data/meal-planner.dev.sqlite` | dev session DB (must differ from prod) |
| `MP_FIRE_ON_START` | unset | set to `1` to fire one trigger immediately at boot (test-fire) |
| `MP_LOG_PATH` | `./data/meal-planner.log` | durable local alert log |
| `MP_RECIPES_FOLDER` | `Food` | food-only Apple Notes folder the sync reads from (never a smart folder that also aggregates Drinks) |
| `MP_HOUSEHOLD` | built-in default | household prose for the planner (see note) |
| `MP_HEALTHCHECK_URL` | unset (disabled) | external dead-man-switch ping URL (see §11) |

> **`MP_HOUSEHOLD`**: the built-in default already encodes the hard constraint
> (a vegetarian daughter — every dinner must be vegetarian, cleanly separable,
> or paired with a veg dish). Override it to add the rest of your household's
> real prose (picky eaters, other dietary notes). Whatever you set, keep the
> vegetarian constraint in the text.

### Planner tuning (validated against the real corpus)

| Var | Default | Decision |
|-----|---------|----------|
| `MP_COOK_NIGHTS_CONSTRAINED` / `MP_COOK_NIGHTS_RELAXED` | `4` / `2` | slot counts |
| `MP_ACTIVE_MAX_MINUTES` | `60` | hard active-time gate; its fail-closed `confidence` threshold ratified at `0.5` — `bd b7n` |
| `MP_FANOUT_MULTIPLIER` | `4` | candidate pool size |
| `MP_VEG_FLOOR_K` | `2` | veg-satisfiable floor — validated as-is, `bd kd5` |
| `MP_UNTESTED_RATE` | `0.15` | untested-recipe injection rate — validated as-is, `bd kd5` |
| `MP_GENERATION_DOLLAR_CAP` | `2` | **hard** per-run \$ cap; exceeding it fails the run + alerts |

`bd b7n`, `bd kd5`, `bd l7x` are now **ratified** against the real 764-recipe
corpus (`bd q95.6` / `8zs.6`):

- **b7n** — `active_max` `confidence` threshold ratified at **`0.5`** (commit
  6b1d73d); 0.5 sits just above the low-confidence danger cluster (keeps 547
  weeknight-eligible recipes).
- **l7x** — seed-query strategy ratified as **category-seeded multi-query**
  (6 category seeds, quality-aware; commit e10eb31), replacing the single
  generic seed that under-recalled.
- **kd5** — `vegFloorK` / `untestedRate` **validated as-is** once retrieval
  became quality-aware + multi-seed (commit e10eb31).

---

## 5. First run — always dev + dry-run first

Verify the whole pipeline **without** touching the prod channel or Anthropic
spend surprises. Start in dev, dry-run, fire-on-start:

```bash
export MP_PROFILE=dev
export MP_POST_MODE=dry-run
export MP_FIRE_ON_START=1
export MP_TIMEZONE="America/Chicago"
export MP_TRIGGER_TIME="06:00"
export MP_CHANNEL_ID_DEV="C0DEF456"
export MP_CHANNEL_ID_PROD="C0ABC123"     # validated even in dev
# …secrets from §3…

pnpm dev        # tsx watch src/index.ts   (or: node dist/index.js after `pnpm build`)
```

Expected: the daemon logs `meal-planner daemon starting…`, warns if system sleep
isn't disabled, runs startup catch-up, then (because `MP_FIRE_ON_START=1`) fires
one trigger and prints a **`[DRY-RUN post] channel=… ts=dryrun-1`** block with the
fully rendered plan. Nothing is sent to Slack; a synthetic `ts` is used.

**If the plan is empty / thin:** the recipe index probably isn't populated yet — run [§6 `pnpm sync`](#6-populate-the-recipe-index) first; it's not a bug in the planner.

Then promote to a **dev live post** (real Slack, dev channel) to confirm the bot
token + channel membership work end-to-end:

```bash
export MP_POST_MODE=post
export MP_ALERTS_CHANNEL_ID="C0GHI789"
pnpm dev
```

You should see a real message in `#dev-meal-plan` and `[Slack post] channel=… ts=…`
in the logs.

---

## 6. Populate the recipe index

The daemon auto-syncs before each real generation, but populate the index once
up front so the first plan isn't empty:

```bash
# secrets + config from §3–§4 must be in the environment (loadConfig + loadSecrets run)
pnpm sync            # one pass: read Apple Notes -> embed -> extract; prints total/processed/skipped + $ spend
```

- File your recipe notes under the Apple Notes folder named by
  `MP_RECIPES_FOLDER` (default `Food`); anything else is ignored. Point this at
  the food-only folder, **not** a smart folder that aggregates other courses
  (e.g. a `Recipes` smart folder pulling in a `Drinks` subfolder) — beverages
  are untagged, pass the dinner gate, and get planned as meals.
- The first run downloads the local embedding model
  (`Xenova/all-MiniLM-L6-v2` — needs network + a minute); extraction is
  hash-gated, so re-runs are cheap.
- `pnpm sync` writes the **same** index the daemon reads and posts nothing to
  Slack — safe to run any time to refresh.

Confirm afterwards that `./data/*.sqlite` exists and has rows before trusting a
real plan. Thereafter the weekly run keeps it fresh; a whole-sync failure during
a weekly run is non-fatal (proceed + alert to `#agent-alerts`) — including a
**suspicious empty read** (0 notes read while the index holds recipes), which
now alerts loudly as a likely TCC/permission loss rather than passing silently
(`fkg.7`; grant/re-verify in [§0.1](#01-macos-permissions-tcc--grant-before-first-run)/[§0.2](#02-re-verify-after-every-macos-update)).

> A foreground `pnpm sync` grants only your terminal's identity, not the
> daemon's. If it (or the daemon) reads nothing, do the launchd probe in
> [§0.1](#01-macos-permissions-tcc--grant-before-first-run) first; it is almost
> never a planner bug.

---

## 7. Keep the Mac awake (launchd)

The weekly trigger is an **in-process scheduler**, not a launchd calendar job —
so the process must be **resident and the Mac awake**. launchd's role is only
boot-launch + restart-on-crash.

1. **Disable sleep** (daemon warns via `pmset -g` at boot if it can't confirm this):
   ```bash
   sudo pmset -a sleep 0 disablesleep 1     # or configure "prevent sleep" appropriately
   ```
2. **Install the committed LaunchAgent plist** — a template is checked in at
   `deploy/launchd/com.backhaus.meal-planner.plist` (with a step-by-step
   `deploy/launchd/README.md`). Copy it out of git and adapt the machine-local
   copy; do **not** hand-author your own or edit real values into the tracked
   file:
   ```bash
   cp -f deploy/launchd/com.backhaus.meal-planner.plist \
     ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
   ```
   Then edit the copy in `~/Library/LaunchAgents/`:
   - Replace `/Users/YOUR_USERNAME` with the real home directory (launchd does
     not expand `~`). The template then points at the §0.0 layout:
     `ProgramArguments` = `[~/.local/node/bin/node,
     ~/.local/opt/meal-planner/dist/index.js]`, `WorkingDirectory` =
     `~/.local/share/meal-planner`, and `StandardOutPath`/`StandardErrorPath` =
     `~/.local/share/meal-planner/logs/meal-planner.{out,err}.log` (all
     absolute). Build the clone first (§7.1) so `dist/index.js` exists.
   - The node path is what needs the Automation/Full Disk Access grants from
     §0.1: TCC keys on the binary, so a *different* node path needs both
     re-granted (hence the in-place upgrade, §0.2.1). If
     `calendar.enabled=true`, the **Calendars** grant (§0.1 item 3) targets
     `native/ekreader` instead (granted once, stable across rebuilds via the
     cert signature — not tied to the `node` path).
   - `PATH` under `EnvironmentVariables` must include `/opt/homebrew/bin` so the
     daemon finds `op` (else a boot crash-loop).
   - Fill in real secret/config values under `EnvironmentVariables` (or set
     `OP_SERVICE_ACCOUNT_TOKEN` and rely on the 1Password source — see §3).
     **Never commit the filled-in copy back to git.**
   - `mkdir -p ~/.local/share/meal-planner/{data,logs}` so the
     `StandardOutPath`/`StandardErrorPath` files can be created.

   The committed plist already fixes the invariant bits: `RunAtLoad` +
   `KeepAlive` (boot-launch + restart-on-crash), `ThrottleInterval` (bounds
   the crash-loop relaunch rate — see below), and **no**
   `StartCalendarInterval` — the weekly timing is owned in-process, never by
   launchd.
3. Load it: `launchctl load ~/Library/LaunchAgents/com.backhaus.meal-planner.plist`
   (verify with `launchctl list | grep com.backhaus.meal-planner`).

### 7.1 Deploy a new version (prod)  · `bd wod`

Prod runs the **compiled** `dist/` in `~/.local/opt/meal-planner`, built with
prod node. `git pull` in the dev checkout does nothing for prod. These are
prod-deploy actions: the user runs them, one command per `!` line.

```bash
git -C ~/.local/opt/meal-planner pull --ff-only
cd ~/.local/opt/meal-planner && PATH="$HOME/.local/node/bin:$PATH" pnpm install --frozen-lockfile && pnpm build && pnpm build:native
launchctl kickstart -k gui/$(id -u)/com.backhaus.meal-planner
```

Build alone doesn't restart the resident process; a restart alone runs stale
code — you need both. (`kickstart -k` is enough unless the plist itself
changed, which needs `bootout`/`bootstrap`.) Verify read-only: `launchctl list |
grep com.backhaus.meal-planner` shows a PID, `ls
~/.local/opt/meal-planner/dist/<new-module>`, and a fresh
`~/.local/share/meal-planner/data/backups/session-*.sqlite`.

### 7.2 Migrate prod from the dev-checkout layout  · `bd 3re`

One-time cutover from "daemon runs out of the dev checkout with Homebrew node"
to §0.0. Run by the user (the live plist, `launchctl` and the prod build are
prod-deploy actions). Never print `EnvironmentVariables` values.

1. **Install node** at `~/.local/node` (§0.0), verified.
2. **Clone + build:**
   ```bash
   mkdir -p ~/.local/opt && git clone https://github.com/jonbackhaus/meal-planner.git ~/.local/opt/meal-planner
   cd ~/.local/opt/meal-planner && PATH="$HOME/.local/node/bin:$PATH" pnpm install --frozen-lockfile && pnpm build && pnpm build:native
   ```
3. **Full Disk Access** for `~/.local/node/bin/node` (§0.1 step 1); Automation →
   Notes and Calendars are granted by the probe in step 7.
4. **Stop the daemon:** `launchctl bootout gui/$(id -u)/com.backhaus.meal-planner`.
5. **Copy state** (the dev checkout is `$DEV`, e.g.
   `~/Projects/jonbackhaus/meal-planner`):
   ```bash
   mkdir -p ~/.local/share/meal-planner
   cp -Rpf "$DEV/data" "$DEV/logs" ~/.local/share/meal-planner/
   ```
   Copy only after the bootout so the SQLite files are quiescent. The dev
   `data/` also holds dev DBs; they are inert in prod (`MP_PROFILE=prod` reads
   only `meal-planner.prod.sqlite`) and can be pruned later.
6. **Edit the live plist:** back it up, then replace only the four keys, using
   absolute paths:
   ```bash
   P=~/Library/LaunchAgents/com.backhaus.meal-planner.plist
   cp -fp "$P" "$P.pre-wod"
   H=$HOME
   plutil -replace ProgramArguments -json "[\"$H/.local/node/bin/node\",\"$H/.local/opt/meal-planner/dist/index.js\"]" "$P"
   plutil -replace WorkingDirectory -string "$H/.local/share/meal-planner" "$P"
   plutil -replace StandardOutPath -string "$H/.local/share/meal-planner/logs/meal-planner.out.log" "$P"
   plutil -replace StandardErrorPath -string "$H/.local/share/meal-planner/logs/meal-planner.err.log" "$P"
   ```
   Confirm `EnvironmentVariables.PATH` still includes `/opt/homebrew/bin`
   (`plutil -extract EnvironmentVariables.PATH raw -o - "$P"`; that one key only).
7. **Probe twice** (§0.1 steps 3–4): `~/.local/opt/meal-planner/scripts/tcc-probe/run.sh`
   — answer the prompts on the first run; all steps `OK` and fast on the second.
8. **Start:** `launchctl bootstrap gui/$(id -u) "$P"` (the job was booted out
   in step 4, so `kickstart` has nothing to restart).
9. **Verify:** `launchctl list | grep com.backhaus.meal-planner` shows a PID, and
   a fresh `~/.local/share/meal-planner/data/backups/session-*.sqlite` exists in
   the **new** dir. Check `sqlite3 ~/.local/share/meal-planner/data/meal-planner.prod.sqlite
   "select week_key,status from session order by week_key desc limit 3"`.
10. **Rollback:** keep the old prod sqlite (and `$P.pre-wod`) in the dev checkout
    for a few weeks; to revert, `bootout`, restore `$P.pre-wod`, `bootstrap`.
    Changes made in the new state dir after cutover are not in the old DB.

**Crash-loop bound (bd meal-planner-dx2).** A fatal boot error (e.g.
`loadSecrets()` timing out under `withTimeout`, `src/index.ts`) makes `main()`
reject and the process `exit(1)`; under `KeepAlive=true` with no throttle,
launchd used to relaunch as fast as it could, and a hung `op` CLI (macOS
consent-prompt dialogs, 2026-09-23) or wedged dependency produced an
unbounded crash loop (the Aug outage: ~93k err-log lines). Two mitigations
now bound that, applied together:
- The template plist sets `ThrottleInterval` to `60` seconds (looser than
  the 15s secrets-load timeout itself, so one genuine timeout doesn't trip
  it, but a real loop is throttled hard).
- `src/daemon/boot-failure-guard.ts` wraps the top-level `main().catch(...)`
  boundary with an in-process exponential backoff (capped at 60s) before
  `exit(1)`, and dedups the "repeated boot failure" alert to the durable
  local log (`./data/meal-planner.log` by default) so a rapid loop logs
  once per ~30 min window, not once per attempt — belt-and-suspenders with
  the plist throttle, and the only one of the two that still applies to a
  hand-run daemon outside launchd.

  **Currently live (as of this bead landing): the deployed
  `~/Library/LaunchAgents/com.backhaus.meal-planner.plist` has both
  `KeepAlive` and `RunAtLoad` set to `false`** — a stopgap from before this
  fix existed, so the daemon neither restarts on crash nor starts on
  reboot/login (start it manually with
  `launchctl kickstart gui/$(id -u)/com.backhaus.meal-planner`). Once this
  fix is deployed (§7.1 build + reload the live plist so `dist/` picks up
  `boot-failure-guard.ts`), restore both to `true` in the live copy (see the
  plist-editing gotcha in `CLAUDE.md` — `plutil -replace`, back up first,
  diff both versions' `plutil -convert json` output) and reload:
  ```bash
  plutil -replace KeepAlive -bool true ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
  plutil -replace RunAtLoad -bool true ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
  launchctl unload ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
  launchctl load   ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
  ```
  This restore is an ops step on the live machine, not part of landing the
  code — it is NOT done by this bead's PR.

**Crash-safety you get for free:** the orchestrator writes the session row at
`generating` *before* posting, so a mid-flight crash is detectable. On restart,
startup catch-up handles three cases — live row → skip; past trigger with no row →
generate; stale `generating` row → **alert once, mark failed, never auto-repost**
(a rare manual re-run is accepted to guarantee no duplicate posts). Use the
operator re-run affordance (`src/orchestrator/rerun.ts`, `--force` for non-failed
rows) if you ever need to regenerate a week by hand.

---

## 8. Go to prod

Once dev-live looks right and the index is populated:

```bash
export MP_PROFILE=prod
export MP_POST_MODE=post
unset  MP_FIRE_ON_START          # let the weekly schedule drive it
export MP_CHANNEL_ID_PROD="C0ABC123"
export MP_ALERTS_CHANNEL_ID="C0GHI789"
# prod defaults: forceRegenerate=false (idempotency guard ON)
```

Load via launchd (§7). The daemon will:
`boot → startup catch-up → wait for the weekly trigger → sync recipes →
compose pools → LLM select → validate + repair → enrich → post the draft to
#meal-plan → track/hard-cap cost → alert #agent-alerts + local log on anomalies.`

**First prod week:** watch `#agent-alerts` and the local log
(`~/.local/share/meal-planner/data/meal-planner.log`) around `MP_TRIGGER_TIME` on the first Sunday. You can
also do one controlled real test-fire by launching once with `MP_FIRE_ON_START=1`
in prod, confirming the post, then relaunching without it.

---

## 8.1 Enable v2.0 (calendar + weather)  · epics `r0o` / `0v7` / `468`

v2.0 (calendar-driven day assignment + capacity, weather signal, make-ahead prep
scheduling) ships **off by default** — a fresh prod boot behaves exactly like
v1.0 (a static all-FULL schedule, unordered slot-typed post). Turn it on
deliberately, and **grant the TCC first** or it silently degrades.

> **The daemon reads env from the plist `EnvironmentVariables`, NOT `.env`.** All
> the vars below go in your machine-local
> `~/Library/LaunchAgents/com.backhaus.meal-planner.plist` (the committed
> template `deploy/launchd/…` carries them commented). `.env` only affects
> `pnpm dev`/`pnpm sync`.

**Ordered checklist:**

1. **Build and grant the "Calendars" TCC to `native/ekreader` — do this first.**
   ```bash
   # in ~/.local/opt/meal-planner (§7.1), with prod node on PATH
   pnpm build && pnpm build:native
   ```
   TCC keys on the exact `native/ekreader` binary (bead ob8 — this grant no
   longer targets `node`). `ekreader` disclaims
   TCC responsibility by re-spawning itself, so this holds even under a hardened
   official-build node (bd `ekd`/`c91`). Grant it **in the daemon's context** with the launchd
   probe (§0.1) — a foreground run of `ekreader` or `readCalendarEvents` grants
   only your terminal and does **not** carry to the launchd daemon on macOS 27:
   ```bash
   scripts/tcc-probe/run.sh      # answer the Calendars prompt, then run it again
   ```
   The `ekreader` step `OK` in tens of ms on the second run (not
   "Calendars access not granted") means the grant is in place — native
   EventKit is millisecond-fast and fails closed immediately on denial. The
   grant **survives rebuilds** — `pnpm build:native` signs with a stable cert
   (designated requirement = identifier + team), so a recompile keeps the same
   TCC identity. Only an **OS upgrade** can drop it; re-run the probe if so.

2. **Set the calendar vars in the plist** (uncomment the v2.0 block in your
   local copy):
   - `MP_CALENDAR_ENABLED` → `true` (master switch).
   - `MP_CALENDAR_INCLUDE` → JSON allowlist of the family's **real** Calendar.app
     calendar names + roles. Names must match Calendar.app **exactly**. Roles:
     - `cook` — an event **fully covering** the cooking window blocks it → the
       night is **NONE** (a partial overlap → QUICK). Use for "we're out /
       travelling / eating out" calendars.
     - `logistics` — **any** overlap pulls a cook away → the night is **QUICK**.
       Use for kids' activities, drives, appointments.
     - Example (adapt to your calendars):
       `[{"name":"Family Schedule","role":"logistics"},{"name":"Appointments","role":"cook"}]`
     - Tip: **exclude noisy calendars.** `Siri Suggestions` mirrors events
       already on other calendars (double-counts). **Travel calendars like
       `TripIt` are a trap as role `cook`** — a trip shows as a *multi-day
       all-day* banner, and an all-day cook event zeros out **every** night it
       spans (even if whoever's home can still cook), so a vacation week comes
       back as mostly "no cook — leftovers" (cf. `bd swl`). Prefer calendars
       whose events genuinely constrain *this week's* cooking. An **empty**
       allowlist means nothing marks a night busy → every night stays FULL (you
       get day *ordering* but no capacity signal), so a non-empty list is what
       makes it worthwhile.
   - `MP_CALENDAR_COOKING_WINDOW_START` / `_END` → the dinner-prep window an
     event must overlap to affect a night (defaults `16:30`/`19:30`).
   - `MP_QUICK_ACTIVE_MAX` → minutes; a meal placed on a QUICK night must be
     `active ≤ this` **or** make-ahead (default `30`).

3. **(Optional) Set the weather vars** for the `temperature_band` soft signal:
   `MP_WEATHER_LATITUDE` / `MP_WEATHER_LONGITUDE` (decimal degrees). Both must be
   set; unset = weather silently skipped (seasonal-only). Keyless — no account.

4. **Reload the daemon** so it re-reads the plist env:
   ```bash
   launchctl unload ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
   launchctl load   ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
   ```

5. **Verify with a controlled test-fire** (`MP_FIRE_ON_START=1` for one launch,
   then relaunch without it). On a healthy calendar-enabled run the `#meal-plan`
   post is **day-ordered (Mon→Sun)** with weekday labels and capacity annotations
   (quick / leftover nights), and any make-ahead meal shows a "prep … → serve …"
   note. If it still posts an **unordered** slot-typed set, the calendar path
   degraded — check `#agent-alerts`/the log for the degrade line and re-confirm
   the TCC grant + `MP_CALENDAR_ENABLED=true`.

**Degrade-don't-fail (by design):** a missing/denied calendar, a read failure, or
`MP_CALENDAR_ENABLED=false` falls back to the v1.0 static schedule, alerts
`#agent-alerts` **once**, and still posts — it never fails a Sunday. Weather
degrades **silently** (no alert). So a misconfiguration degrades gracefully
rather than skipping the week.

---

## 8.2 Enable v3.0 (Socket Mode revision + Todoist commit + recency)  · epics `4u4` / `3e2` / `iu7` / `v9v`

v3.0 (live in-thread revision, `/mp-approve` → commit to Todoist,
recency/semantic dedup) ships **off by default** — the daemon **gates the whole
inbound path on the Slack app-level token being present** (`daemon.ts`). With no
`slackAppToken`, it logs `[socket-mode] slackAppToken not set; skipping Socket
Mode connection` and behaves exactly like v2.0 (outbound-only). Turn it on by
adding the token + Todoist config, then reloading. **No new TCC grant** — Socket
Mode is a network websocket and Todoist is HTTP (the `ekreader` Calendars grant
from §8.1 is untouched).

> Same rule as §8.1: the daemon reads env from the plist `EnvironmentVariables`,
> NOT `.env`. The committed template `deploy/launchd/…` carries the v3.0 block
> commented. **Rebuild `dist/` and reload** (§7.1: pull + build in
> `~/.local/opt/meal-planner`, then kickstart) — prod runs the compiled
> `node dist/index.js`, so build without reload runs the old process and reload
> without build runs stale code; you need both.

**Prerequisite — the Slack app config (one-time, §1/§9.2):** in the app config,
enable **Socket Mode** → generate an **app-level token** (`xapp-…`, scope
`connections:write`), add the `channels:history` / `groups:history` + `commands`
bot scopes, **enable Event Subscriptions → subscribe to the `message.channels`
bot event** (see the note below — this step is easy to miss and fails
silently), and **register the slash commands** `/mp-approve` (commit),
`/mp-resume` (clear a cost-pause), `/mp-regenerate` (full-replace regenerate,
bd meal-planner-8u6), and `/mp-reset` (discard in-flight work + revert to the
last posted plan, bd meal-planner-2b2). Slash commands and thread events
both arrive over the socket (no public endpoint), but they have **different**
config prerequisites — see below.

> **Event Subscriptions are separate from scopes (2026-07-26 inbound outage).**
> The `channels:history` scope only grants *permission* to receive
> `message.channels`; it does **not** subscribe the app to it. Enabling Socket
> Mode doesn't either — `connections:write` is all the websocket handshake
> needs, so **the connection opens normally and the daemon logs
> `[socket-mode] connection opened` even when no events will ever be
> delivered.** Thread replies then vanish with no error anywhere: Slack sends
> nothing, and `attachEventRouter` has nothing to log (its drop paths only fire
> for events it actually receives). Turn it on at Slack API dashboard →
> *Event Subscriptions* → toggle **Enable Events** on → *Subscribe to bot
> events* → add **`message.channels`** (add `groups:history`'s counterpart
> `message.groups` too if the target channel is private), then **reinstall the
> app** if prompted.
>
> **Diagnostic:** slash commands arrive over a *different* Socket Mode envelope
> (`slash_commands`) that needs only command registration, **not** Event
> Subscriptions. So `/mp-resume` working while thread replies are ignored
> isolates the fault to Event Subscriptions specifically, rather than to the
> socket, the tokens, or the daemon. `/mp-resume` is the safe probe — on a week
> that isn't cost-paused it just replies "nothing to resume" with no LLM spend,
> no Todoist write, and no plan mutation.
>
> Note this app has **no `app_mentions:read` scope and no `app_mention`
> handler**: the v3.0 listener is scoped to *thread replies* (SPEC §7), so
> tagging `@Meal Planner` at top level in the channel does nothing, by design
> (bd meal-planner-kqq).

> **Renaming note (bd meal-planner-o0v):** these commands were renamed from
> `/mealplan-approved` / `/mealplan-resume` to `/mp-approve` / `/mp-resume`.
> Slash commands are workspace-wide app config, **not** derived from the code —
> so an already-installed app keeps serving the OLD names until you **re-register
> them under the new names in the Slack app config** (Slack API dashboard →
> *Slash Commands*: delete the two old entries, add `/mp-approve` and
> `/mp-resume`). The daemon only matches the new strings after this session, so
> until re-registration the old commands reach the socket but no-op and the new
> ones aren't recognized by Slack. No token/scope change is needed.

**Ordered checklist:**

1. **Store the two v3.0 secrets** in the `Meal-Planner` 1Password vault (the
   read-only service account already covers new items/fields in that vault):
   - the Slack **app-level token** (`xapp-…`), and
   - a Todoist **personal API token** (Todoist → Settings → Integrations →
     Developer → API token).

   Verify each ref resolves **with the service-account token exported** (a bare
   `op read` with no `OP_SERVICE_ACCOUNT_TOKEN` falls back to interactive auth
   and fails with an `authorization timeout` — that is an auth miss, not a
   missing field; `unset OP_CONNECT_HOST`/`OP_CONNECT_TOKEN` if set, they outrank
   the service-account token):
   ```bash
   export OP_SERVICE_ACCOUNT_TOKEN="ops_…"
   op read "op://Meal-Planner/slack-app/socket-mode"  >/dev/null && echo slack-ok
   op read "op://Meal-Planner/todoist-api/credential" >/dev/null && echo todoist-ok
   ```

2. **Set the v3.0 vars in the plist** (uncomment the v3.0 block in your local
   copy):
   - `MP_OP_SLACK_APP_TOKEN_REF` → the app-level token's `op://` ref
     (e.g. `op://Meal-Planner/slack-app/socket-mode` — stored as a field on the
     existing `slack-app` item). **This is the master switch** — its presence is
     what opens Socket Mode.
   - `MP_OP_TODOIST_TOKEN_REF` → the Todoist token's `op://` ref.
   - `MP_TODOIST_PROJECT_ID_PROD` → the target Todoist project **ID**. Get it
     from the **v1** API — `curl -s -H "Authorization: Bearer <token>"
     https://api.todoist.com/api/v1/projects` — and take the `id` of the
     matching project. Without it the commit has no destination. **Do not**
     source this from the project URL or from the deprecated
     `rest/v2/projects` endpoint: both can hand back a pre-migration numeric
     ID, which the v1 API's own `project_id` query param then rejects with
     `TodoistApiError: Invalid argument value (argument: project_id)` on
     every recency read (meal-planner-54i) — v1 requires the new
     non-numeric/base32 ID format.
   - Optional (defaults shown): `MP_TODOIST_TITLE_TEMPLATE` (`{title}`),
     `MP_TODOIST_RECIPE_LINK_FORMAT` (empty), and the three revision cost caps
     `MP_REVISION_CYCLE_TOKEN_CAP` (150000 tokens/cycle),
     `MP_REVISION_THREAD_TURN_CAP` (25 turns/thread),
     `MP_REVISION_THREAD_DOLLAR_CAP` (`5` — shared with the generation budget).
   - Env-fallback source instead of 1Password: `MP_SLACK_APP_TOKEN` /
     `MP_TODOIST_API_TOKEN` with the raw values.

3. **Rebuild and reload** so the daemon runs the v3.0 `dist/` and re-reads the
   plist env (build in `~/.local/opt/meal-planner`, §7.1):
   ```bash
   pnpm build
   launchctl unload ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
   launchctl load   ~/Library/LaunchAgents/com.backhaus.meal-planner.plist
   launchctl list | grep com.backhaus.meal-planner        # PID present = loaded
   ```

4. **Verify v3.0 is live:**
   - **Socket connected:** the stdout log (plist `StandardOutPath`, e.g.
     `logs/meal-planner.out.log`) shows `[socket-mode] connection opened` — NOT
     the `skipping Socket Mode connection` line. **This line is necessary but
     NOT sufficient** — it proves only that the websocket handshake succeeded,
     and it appears identically when Event Subscriptions are off and no event
     will ever be delivered (see the prerequisite note above). Do not treat it
     as proof the inbound path works; only the next two checks do that.
   - **Revision loop:** reply in the current week's `#meal-plan` thread (e.g.
     "swap Tuesday for something lighter") → within the debounce window the
     daemon re-posts a **new** revised-plan message in-thread (append, never an
     edit). **Nothing at all happening — no reply and no new log lines — points
     at Event Subscriptions**, not the daemon; confirm with `/mp-resume`, which
     reaches the socket over a separate envelope that doesn't need them.
   - **Commit:** run `/mp-approve` → tasks appear in the Todoist project
     (each description carries a `mp:rid=<recipe_id>` marker) and a
     **confirmation** posts as a thread reply.

**Degrade / rollback (by design):**
- **Absent app-level token** (or removed from the plist + reload) ⇒ Socket Mode
  is skipped and the daemon reverts to exact v2.0 behavior — the clean, instant
  rollback if the inbound path misbehaves.
- **Todoist read failure** (recency, §6.3) degrades **silently** to no-dedup and
  never fails the week; recency only affects planning once completed tasks with
  `mp:rid` markers exist over the lookback window (default 8 weeks), so it is a
  no-op until the family has committed and **checked off** meals.
- **Revision cost cap breach** transitions that thread to `paused_cost`, alerts
  `#agent-alerts`, and posts an in-thread "paused for cost" note — it never dies
  silently. An operator clears the pause with **`/mp-resume`** on the
  paused week's thread (resolves to the active week, calls the live guard's
  `resetPause` → back to `suggested`; never auto-resumes — ADR-0007 D6).

**Operator commands, at a glance** (all workspace-wide slash commands, always
resolved to the CURRENT active week's thread — no approver gating, private
family workspace = operators):

| Command | Does | Reach for it when… | `paused_cost` behavior |
| --- | --- | --- | --- |
| `/mp-approve` | Commits the current `working_plan` to Todoist + posts a confirmation reply. | The draft (as revised so far) looks good and is ready to cook from. | n/a — approval isn't gated on the cost pause. |
| `/mp-resume` | Clears a `paused_cost` guard (back to `suggested`); no plan change. | A thread got paused for cost and the revision/regenerate loop needs to keep going. | Clears the pause (that's its whole job). |
| `/mp-regenerate` | Full-replace: discards `working_plan` and re-runs the SAME generation/selection pipeline a week's first-ever post uses, posting the fresh result as a NEW thread reply (`suggested` again, even from `committed` — re-approval required). | The draft (or an already-committed week) needs a do-over from scratch rather than another incremental in-thread edit. | **Refuses** — logs and no-ops; an explicit `/mp-reset` is required first (ADR-0007 D6: only an operator reset may clear a cost pause, never a regenerate). |
| `/mp-reset` | Cancels any in-flight/pending revision and reverts `working_plan` to the most recent successfully-posted plan (`last_posted_plan`); posts a brief in-thread confirmation. Never calls the LLM. | An in-flight revision (or regenerate) went sideways and the safest move is "undo to what was last actually posted." | **Clears the pause** (back to `suggested`) in addition to reverting the plan — this is the one command ratified to lift a cost pause via a revert rather than a resume. |

> **Deploy note (bd meal-planner-2b2/cny):** wiring `/mp-regenerate`/`/mp-reset`
> into the daemon ships alongside the repo's **FIRST real SQLite migration**
> (`to: 2`, a nullable `last_posted_plan` column — see §10). That activates the
> pre-migration-backup gate (§10) at the next boot: the mandatory pre-migration
> snapshot fires once, then the migration applies. As with any source change
> meant to reach the daemon, this requires **`pnpm build` + a launchd
> unload/reload** (§8.1's own gotcha) — build alone doesn't restart the resident
> process, and a reload without a fresh build just re-runs the stale `dist/`
> that predates the migration.

> **Verified live 2026-07-26** (PR #60): after the plist edit + reload the daemon
> logged `[socket-mode] connection opened`. Socket transport confirmed up;
> revision/commit exercise on the next real thread interaction.

---

## 9. Post-launch checklist

- [ ] `#meal-plan` received a sensible draft at the scheduled time.
- [ ] `#agent-alerts` is quiet on a healthy run (alerts fire only on real anomalies —
      no heartbeat, no "skipping this week" chatter by design).
- [ ] `./data/meal-planner.prod.sqlite` has a session row for the week
      (`suggested`, with `thread_ts`, `working_plan`, `token_spend`, `cost_usd`).
- [ ] Anthropic spend for the run is well under `MP_GENERATION_DOLLAR_CAP`.
- [ ] The Mac stayed awake across the weekend (no sleep warning in logs).

---

## 10. Session-DB backups  · `bd bd6.13`

The **session DB** (`./data/meal-planner.{prod,dev}.sqlite`) is the permanent
historical record and the v3.0 `thread_ts → week_key` reverse map — rows are
**retained, never cleaned up** (ADR 0002). Losing it is the SPEC's "deaf bot"
failure, so the daemon backs it up automatically. Backups use better-sqlite3's
online **`.backup()`** (a WAL-consistent snapshot) — **not** a filesystem `cp`,
which can copy a torn DB mid-write. Copies land in **`./data/backups/`** (prod:
`~/.local/share/meal-planner/data/backups/`) (git-
ignored) as `session-<timestamp>.sqlite`.

Two triggers:

- **Rolling boot copy** — taken at every daemon boot, **before** the schema
  migration runner touches the DB. **Best-effort:** a backup failure is logged
  and boot continues (a backup problem must never keep the daemon down).
  Retention: the **last 8** boot copies are kept; older ones are pruned.
- **Pre-migration copy** — a mandatory snapshot (`…-premigration.sqlite`, kept
  indefinitely, never pruned) taken right before a real schema migration
  applies. If it fails, boot **aborts before migrating** rather than run a
  destructive change with no snapshot. v1.0 shipped **zero** real migrations
  (the only schema step was the non-destructive baseline `user_version = 1`
  stamp), so this branch stayed dormant until bd meal-planner-2b2's `to: 2`
  (`/mp-reset`'s nullable `last_posted_plan` column) — the repo's **FIRST**
  real additive migration. Any boot on or after that release takes this
  mandatory pre-migration snapshot once, then applies the migration; the
  rolling boot copy already covers the baseline stamp.

Schema versioning is `PRAGMA user_version` with a forward-only runner
(`src/orchestrator/migrations.ts`); the current schema is **v2** (bd
meal-planner-2b2's `last_posted_plan` column).

> **The recipe index is NOT auto-backed-up here** — it is fully regenerable
> with **`pnpm sync`** (re-reads Apple Notes → re-embeds → re-extracts), so it
> needs only the ad-hoc `.bak` it already has. Only the session DB holds
> irreplaceable state.

**Restore** (rare — e.g. disk corruption): stop the daemon, copy the chosen
`./data/backups/session-<timestamp>.sqlite` back over the live
`./data/meal-planner.<profile>.sqlite` (remove any stale `-wal`/`-shm`
sidecars), then relaunch.

---

## 11. External dead-man switch  · `bd fkg.8`

**The risk:** the daemon's own alert channel lives *inside* the process that
might die. If launchd stops relaunching, the Mac sleeps (an OS update reverting
`pmset`), or a secret expires at boot, the daemon can be down for **weeks** with
no post and no alert — startup catch-up only helps if the process actually
starts. SPEC §9.4 deliberately keeps heartbeats *out* of `#agent-alerts`; the
fix is a watcher that lives **outside** the daemon's failure domain.

The daemon supports a **healthchecks.io-style dead-man ping**: on each genuine
weekly trigger it pings a check URL, and the external service alerts *you*
(email/SMS) when a ping is **missed**. It is **best-effort and never blocks a
run** (short timeout, all errors swallowed), and **disabled by default** — until
you set `MP_HEALTHCHECK_URL` the daemon behaves exactly as before.

**Setup (one-time):**

1. Create a free check at [healthchecks.io](https://healthchecks.io) (or any
   compatible service): **period = 1 week**, plus a grace window (a day or two)
   to cover the trigger time and a slow run. Configure its notification
   (email/SMS/etc.) on the service side.
2. Copy the check's ping URL and set it as a secret-ish env var (the URL path is
   effectively a token — the daemon never logs it):
   ```bash
   export MP_HEALTHCHECK_URL="https://hc-ping.com/<your-uuid>"
   ```
   Add it to the launchd plist `EnvironmentVariables` (or your env file) the
   same way as the other `MP_*` vars, then restart the daemon.
3. Verify: a dev + dry-run test-fire (`MP_FIRE_ON_START=1`, §5) will send one
   success ping — confirm the check flips to "up" on the service dashboard.

On a **successful** run the base URL is pinged ("host alive, trigger fired");
on a **caught generation failure** the daemon also POSTs `<url>/fail`, so a
failed-but-alive run surfaces externally too, independent of the internal
`#agent-alerts` alert. A *silent* death (no ping at all) is exactly what the
service's missed-ping alert catches.

---

## Reference — where things live

| Concern | File |
|---------|------|
| Boot / composition root | `src/index.ts`, `src/orchestrator/compose.ts` |
| Config env vars | `src/config/config.ts` |
| dev/prod profile bundle | `src/config/profile.ts` |
| Secret loading (1Password / env) | `src/secrets/secrets.ts` |
| Daemon lifecycle + sleep check | `src/daemon/daemon.ts`, `src/daemon/system-check.ts` |
| Weekly scheduler | `src/daemon/scheduler.ts` |
| State machine / catch-up / re-run | `src/orchestrator/{generate,startup,resume,rerun}.ts` |
| Session-DB backup + schema migrations | `src/orchestrator/{backup,boot-backup,migrations}.ts` |
| Planner pipeline | `src/planner/build-plan.ts` |
| Recipe sync + wiring | `src/recipe-mcp/{sync,sync-runner}.ts`, `src/sync-cli.ts` |
| Slack post + alerts | `src/slack/{slack-poster,slack-alerter,render}.ts` |
| Cost cap | `src/cost/{cost-meter,metered-llm-client}.ts` |

Authoritative design: `docs/SPEC.md` (§7 profiles, §9 ops) and
`docs/adr-000{1,2,3}-*.md`.
