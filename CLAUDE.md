# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

This file provides instructions and context for AI coding agents working on this project.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:6cd5cc61 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

## Git Authority — this repo opts in to Team-maintainer

**This section is the repository's explicit opt-in** required by the Agent
Context Profiles block above. That block is bd-managed (regenerated from a
template) and defaults to the conservative git policy; this section overrides
it, and the block itself defers to repository instructions.

**The active profile is Team-maintainer, unconditionally.** Landing work is
part of the job, not a separate approval step:

- **Default workflow is branch → PR → CI green → squash-merge → cleanup.** Run
  it end to end without pausing for push/merge approval. Watch with
  `gh pr checks <n> --watch`; merge with
  `gh pr merge <n> --squash --delete-branch`. **Never merge red.**
- **Re-run the gates yourself on the pushed branch before merging.** Never
  merge on a subagent's or an earlier step's "it passed."
- **Close beads, run quality gates, commit, and push as part of session close.**
  Don't leave verified work stranded locally — that is not "done."

Still genuinely blocking, and worth interrupting for:

- An explicit current "do not commit" / "do not push" instruction — that always wins.
- Anything irreversible or leaving the repo: force-push, history rewrite,
  branch/tag deletion beyond merged feature branches, published releases,
  secrets, prod data.
- **Design semantics.** Ambiguity in *behavior* — an unratified state-machine
  interaction, a cost/limit default, a schema shape — is what deserves the
  escalation budget. A revertible squash-merge behind green CI is not.

An instruction to "finish", "land", or "ship" work carries push-and-merge
authority. State any assumption once and proceed; don't re-raise it each turn.
Background task notifications are not user turns, and their "do not interpret
as acknowledgement" boilerplate prevents *fabricating* consent — it is not
evidence that consent was required. See the bd memory
`workflow-land-work-by-default-when-told-to-finish` for the incident this
encodes.

## Autonomy — personal tool the family relies on

Work through ready beads end to end without check-ins. This sets where to stop:

- **Proceed:** bugs and tasks with clear acceptance criteria, through merge on
  green (see Git Authority above). Run `/code-review` on larger changes, and on
  any change to the state machine, SQLite schema, Slack posting or Todoist commit.
- **Ask first:** prod deploys and daemon restarts, migrations or writes to the
  prod database, `--profile prod` runs, and raising a cost cap.
  `.claude/settings.json` prompts for the common commands, but a script can
  bypass those prompts, so this rule applies however the action is run.
- **Never decide a `DECISION:` bead.** Comment with options and a
  recommendation, leave it open, and move to other ready work. Do the same when
  a bead turns out to need a product, schema or cost decision.
- **Closing a bead takes evidence** for each acceptance criterion, such as test
  output or a dev dry-run draft. If one can only be checked in prod, say so on
  the bead and leave it open.
- **This repo is public.** Never commit family data, session databases, real
  plans, Slack content or credentials.

## Beads State — Dolt only, the JSONL export is untracked

**Dolt is authoritative and syncs via `refs/dolt/data` on origin; bead state
never rides a git commit.** `.beads/issues.jsonl` is a local, gitignored export
(untracked 2026-09-27) — every `bd` write used to rewrite it and dirty the tree,
forcing a beads-only commit (or a direct push to `main`) after each claim or
close. Now:

- **Change beads freely mid-session** (claim, comment, close) — nothing to
  commit. Close a bead on its feature branch before merging if convenient; it
  no longer matters for git.
- **Push once at session close:** `bd dolt push`, and confirm with
  `git ls-remote origin refs/dolt/data`. That push is what backs up bead state
  off the machine — skipping it strands the session's issue changes locally.
- `node scripts/beads-diff.mjs a.jsonl b.jsonl` still diffs two exports by
  issue id (e.g. a fresh `bd export -o` vs. an older copy) if you need a
  semantic comparison; its HEAD/`--staged` modes are moot now.

## Project Status

**v1.0–v3.0 are on `main`**: the weekly daemon, v2.0 weather + calendar + day
assignment, and the v3.0 Socket Mode revision loop, Todoist commit and `/mp-*`
operator commands. v4.0 (grocery list → AnyList) is not built yet; ops steps
live in `docs/RUNBOOK.md`. The design docs in `docs/` remain the authoritative
source for intent and invariants:

- `docs/SPEC.md` — the authoritative design document (v1.0). Read this first. Section numbers (§) are referenced throughout the ADRs.
- `docs/adr-0001-recipe-mcp-structured-field-interface.md` — Recipe MCP two-tier tool interface + ingest-time extraction + frozen ingredient schema.
- `docs/adr-0002-orchestrator-state-machine-idempotency.md` — session schema, state machine, week-keyed idempotency, startup catch-up.
- `docs/adr-0003-planner-hybrid-selection-contract.md` — planner prompt, `WeekPlan` output schema, and deterministic post-validation.
- `docs/adr-0004-v2.0-calendar-contract.md` — calendar source, event→capacity classification, cook-night derivation, prep scheduling.
- `docs/adr-0005-v2.0-day-assignment.md` — populating the nullable `day`: mechanism, format, validation, render.
- `docs/adr-0006-todoist-commit-recency-contract.md` — Todoist task schema, recipe-id round-trip, task-id persistence, phase ordering.
- `docs/adr-0007-v3.0-revision-loop-protocol.md` — revision mutation semantics, re-post format, debounce, revision/approval concurrency, cost-cap pause/resume.

When implementing, **the ADRs override the SPEC** where they refine it, and both are more specific than this file. Keep them in sync when a decision changes.

## Build & Test

The **stack** (per SPEC §3.2) is **Node/TypeScript** (Node ≥ 22, pnpm), driving Claude via the **Claude Agent SDK** (chosen over the raw Messages API for native stdio MCP support), with the **Slack Web API**, **SQLite** (`better-sqlite3` + `sqlite-vec`), and local **MCP servers over stdio**. The daemon is managed by `launchd` (boot-launch + `KeepAlive` only; the weekly trigger is an in-process scheduler, not a launchd calendar job).

Commands (from `package.json`):

```bash
pnpm install                 # deps (CI: pnpm install --frozen-lockfile)
pnpm build                   # tsc -p tsconfig.json → dist/
pnpm typecheck               # tsc --noEmit (source)
pnpm typecheck:test          # tsc -p tsconfig.test.json (tests)
pnpm test                    # vitest run (full suite)
pnpm vitest run <path>       # single test file
pnpm vitest run -t "<name>"  # single test by name
pnpm lint                    # biome check .
pnpm format                  # biome format --write .
pnpm dev                     # tsx watch src/index.ts (dev daemon)
pnpm sync                    # tsx src/sync-cli.ts (recipe sync CLI)
```

Model config (SPEC §9.3): `claude-sonnet-5` at medium effort, as per-context config (not hardcoded). Gotchas — manual thinking `budget_tokens` is rejected (use `effort`); non-default `temperature`/`top_p`/`top_k` are rejected; the new tokenizer runs ~1.0–1.35× higher token counts (size cost caps accordingly).

**Local run & ops gotchas:**
- **`.env` auto-loads for `pnpm dev`/`pnpm sync`** (the scripts pass `--env-file-if-exists=.env`) — but a hand-run *built* daemon (`node dist/index.js`) does not; `set -a; source ./.env; set +a` first. launchd carries the same vars via the plist `EnvironmentVariables`, not your shell.
- **Prod layout (bd wod)** — node `~/.local/node` (official tarball), code = a separate clone `~/.local/opt/meal-planner` on `main`, state = `~/.local/share/meal-planner` (the plist `WorkingDirectory`: `data/` + `logs/`; all state paths are `./data/...` relative to cwd, `native/ekreader` resolves relative to the code). The dev checkout no longer feeds prod. Prod has no `.env`. RUNBOOK §0.0/§7.
- **Deploy = pull + build in the prod clone, then restart** — prod runs the *compiled* `node dist/index.js` from `~/.local/opt/meal-planner`, so merging to `main` or building in the dev checkout never reaches the daemon (a merged module simply doesn't exist in prod's `dist/` yet). Run **`git -C ~/.local/opt/meal-planner pull --ff-only`**, then in that clone **`PATH="$HOME/.local/node/bin:$PATH" pnpm install --frozen-lockfile && pnpm build && pnpm build:native`**, then **`launchctl kickstart -k gui/$(id -u)/com.backhaus.meal-planner`** (kill + restart in one step; `unload`/`load` is only needed when the plist itself changed). Build alone doesn't restart the resident process; a restart alone runs stale code. Confirm with `launchctl list | grep com.backhaus.meal-planner` (a PID, not `-`) and a fresh `~/.local/share/meal-planner/data/backups/session-*.sqlite`. Asymmetry: `pnpm dev`/`pnpm sync` use tsx and run `src/` directly (no build); prod is the built `dist/`. CI builds fresh per run, so it's unaffected. Quick check: `dist/index.js` mtime vs newest `src/*.ts`, or `ls ~/.local/opt/meal-planner/dist/<new-module>/`.
- **macOS has no `timeout`** — bound a hangable command (`op`, sync, the daemon) with a background sleep-kill watchdog (`cmd & p=$!; (sleep N; kill -9 $p) & wait $p`), not `timeout`.
- **A full recipe re-sync is expensive** — a note-reader/hash change invalidates the index, so the whole corpus re-processes and exceeds the default `MP_GENERATION_DOLLAR_CAP=2`. Use the **`/resync-recipes`** skill (`.claude/skills/resync-recipes/`), which raises the cap for the one-off out-of-band `pnpm sync` and runs it under a watchdog (RUNBOOK §6; bead a9e).
- **launchd plist gotchas** — `PATH` must include `/opt/homebrew/bin` (else `op` isn't found → boot crash-loop), and it needs the *real* `OP_SERVICE_ACCOUNT_TOKEN` (not the template placeholder); the daemon's `node` (`~/.local/node/bin/node`) needs Full Disk Access + Automation→Notes (TCC keys on the binary path — upgrade node **in place** at the same path, never to a new path; RUNBOOK §0.2.1). `ProgramArguments`/`WorkingDirectory`/log paths must be absolute (launchd doesn't expand `~`). RUNBOOK §0.1/§7.
- **Verify/grant TCC in the daemon's context, not the terminal's** — a foreground check runs under the terminal's identity and can pass while launchd fails. Bootstrap a throwaway LaunchAgent (`RunAtLoad`, no `KeepAlive`, same `~/.local/node/bin/node` `ProgramArguments`; `scripts/tcc-probe/run.sh` does this) that opens NoteStore, runs an `osascript` Notes count and execs `native/ekreader`; the user answers any prompt, run it a second time to prove no prompt, then `launchctl bootout` it. **Never use Homebrew node for prod** (ad-hoc signed, so every upgrade voids the grants; and **never `brew pin node`**: the pin freezes node but not its versioned dylib deps (`simdjson`/`simdutf`), so a later `brew upgrade` leaves node unable to start (`dyld: Library not loaded`)). `brew pin` also doesn't apply to casks (`1password-cli`). Prod uses the official tarball node at `~/.local/node` (decision `ekd`; verify SHASUMS256 + codesign team `HX7739G8FX`).
- **Prod's calendar read is `native/ekreader` (EventKit), not node** (bead ob8/12p) — built by `pnpm build:native` (macOS-only, NOT part of `pnpm build`/CI, so it never runs there); it needs its own **Calendars** TCC grant separate from node's Automation/FDA grants. `build:native` signs it with a stable Apple Development cert (`--identifier com.backhaus.meal-planner.ekreader`, override via `MP_EKREADER_SIGN_IDENTITY`) + embeds an `Info.plist` usage-description, so the grant survives rebuilds (stable designated requirement — only an OS upgrade drops it). **On macOS 27 a foreground run's grant does NOT carry to the launchd daemon** (2026-11-18, bd uzt): grant it in the daemon's context with a throwaway launchd probe job (see the TCC bullet below). Grant the bare binary launchd execs, never a `.app` wrapper — TCC keys on the exact identity. RUNBOOK §0.1 item 3/§8.1.
- **Inspecting live prod state** — prod session rows live in `~/.local/share/meal-planner/data/meal-planner.prod.sqlite` (dev: `./data/meal-planner.dev.sqlite` in the dev checkout; `./data/meal-planner.{prod,dev}.sqlite` are the `MP_SQLITE_PATH_*` defaults, relative to cwd) and the table is **`session`, singular**: `sqlite3 ~/.local/share/meal-planner/data/meal-planner.prod.sqlite "select week_key,status,thread_ts from session order by week_key desc"`. Gotcha: `sqlite3` pointed at a wrong path **silently creates an empty DB** rather than erroring, so a typo presents as "no such table" and leaves junk in `data/`. From the agent's shell, `sqlite3` (even `-readonly`/`mode=ro`) fails on that path with `unable to open database file (14)`; open it as `sqlite3 "file:$HOME/.local/share/meal-planner/data/meal-planner.prod.sqlite?immutable=1" "..."` (read-only, no lock; fine for a stopped daemon or a point-in-time peek). **But `immutable=1` ignores the WAL**, so with the daemon running it can miss the newest rows (2026-12-20: the current week's row was absent). For current state, copy the `.sqlite` plus its `-wal`/`-shm` files to the scratchpad and query the copy.
- **Reconstructing the daemon boot timeline** — stdout/stderr are `~/.local/share/meal-planner/logs/meal-planner.{out,err}.log` (plist `StandardOutPath`). The log carries **no timestamps**, but every boot writes `~/.local/share/meal-planner/data/backups/session-<UTC-ISO>.sqlite`, so those filenames give the boot times. Needed to judge whether a given Slack message ts arrived while a socket was actually connected.
- **Stale dev daemons accumulate** — earlier sessions leave `node dist/index.js` processes alive for days. `launchctl list | grep com.backhaus.meal-planner` gives the ONE real prod PID; any other `ps aux | grep dist/index.js` match is a stray. They're harmless (dev profile, dry-run, preview DB) but confuse diagnosis.
- **Slack introspection with the prod bot token** — `TOK=$(op read "op://Meal-Planner/slack-app/credential")`, then `curl -H "Authorization: Bearer $TOK"` against `auth.test` / `conversations.history` / `conversations.replies` reads exactly what the daemon sees. Granted scopes appear **only** in the `x-oauth-scopes` response header (`curl -D - -o /dev/null`), never in the JSON body.
- **The live plist holds the real `OP_SERVICE_ACCOUNT_TOKEN`** (`~/Library/LaunchAgents/com.backhaus.meal-planner.plist`) — list `EnvironmentVariables` key names only, never values. Edit it with `plutil -insert/-replace` (which drops its XML comments) after a `cp -fp` backup, and verify by comparing both versions' `plutil -convert json` output in-process. `KeepAlive` and `RunAtLoad` were restored to **true** on 2026-09-29 after `dx2` (PR #78, in-process boot-failure backoff) landed; the live copy still lacks the template's `ThrottleInterval`.
- **Prod-deploy actions are the user's to run** — auto mode's classifier blocks agent edits to the live plist, `launchctl` restarts, and the prod `pnpm build` as "Production Deploy". Hand the user the commands to run via `!`, **one command per `!` line/turn** — a multi-line paste into a single `!` runs only the first line (2026-09-29: the build silently didn't run). Then verify read-only yourself (`ls dist/<new-module>`, `launchctl list`, newest backup). For a multi-command step, write a script to the scratchpad (with `set -euo pipefail` and an abort if the target already exists) and hand over one `! bash <script>` line — this ran the whole 2026-12-15 `3re` cutover cleanly. On 2026-12-24, after the user explicitly asked for the deploy in-session, the agent ran such a script itself (pull, build, `kickstart`) without being blocked; `build:native` was skipped because `native/` had not changed.
- **macOS unified log rotates within days** — capture TCC/Gatekeeper evidence during an incident, not after. In zsh, call `/usr/bin/log` (bare `log` is a shell builtin and fails with "too many arguments").

## Architecture Overview

A **persistent local daemon** on the family Mac (not cloud — the recipe source is a local-only Apple Notes MCP with a local vector DB that cloud schedulers can't reach). Each Sunday it syncs recipes, drafts a weekly meal plan, and posts it to Slack `#meal-plan`. The full daemon architecture is built in v1.0 even though inbound interactivity doesn't land until v3.0 — a deliberate choice to avoid a later rewrite.

Weekly flow: `in-process scheduler (+ startup catch-up)` → `sync recipes via Recipe MCP` → `generate plan (Agent SDK)` → `post draft to Slack (Web API)`.

**Phased delivery** (build the machinery early, defer emitting content):
- **v1.0 (MVP):** recipe sync + ingest extraction → hybrid planner → post an **unordered, slot-typed set** (no day assignment) to `#meal-plan`. Writes nothing anywhere. Full daemon + scheduler + SQLite state machine + idempotency + startup catch-up present; Socket Mode **not** open.
- **v2.0:** live weather (Open-Meteo) + **calendar** (introduces day assignment) + Todoist recency read → semantic dedup.
- **v3.0:** Socket Mode listener → in-thread revision + `/mp-approve` → commit to Todoist.
- **v4.0:** grocery list normalize/aggregate → `#grocery-list` → `/grocerylist-approved` → AnyList.

**Three subsystems:**
1. **Recipe MCP server** (ADR 0001, owned by us) — two-tier interface: cheap `search_recipes(query, filters)` for fan-out (semantic intent in `query`, structured predicates like `active_max` in `filters`), full `get_recipe(id)` for the ~5–6 chosen. An **ingest-time extraction pass** (hash-gated, at sync) produces the structured `{prep, active, total}` times and the frozen ingredient block.
2. **Orchestrator daemon** (ADR 0002) — SQLite session state keyed by `week_key`, the state machine, and startup recovery. The orchestrator owns retrieval and pool composition; it is glue, not a data-science workload.
3. **Planner** (ADR 0003) — a **hybrid**: deterministic hard filters run first as `search_recipes` predicates, then the LLM does *selection only* over the survivors, emitting a structured `WeekPlan` (which IS the stored `working_plan`); the Slack draft is rendered from it.

## Conventions & Patterns

Invariants pulled from the design docs — preserve these when implementing:

- **Write-before-post ordering** (ADR 0002): insert the session row at `generating` **before** posting to Slack, then update to `suggested` + `thread_ts` + `working_plan` after the post returns a `ts`. A Slack side effect can't be transactional with the local write; this ordering is what makes a mid-flight crash detectable.
- **Week-keyed idempotency** (ADR 0002): all generation gates on "does a session row exist for this `week_key`?" — one check covers restart catch-up, timer double-fire, and manual re-runs. Requires the week-boundary timezone pinned in config.
- **"Active week" is computed, not stored** — it's the session row whose `week_key` equals the current plan-week (clock-derived). Never a stored flag. Rows are **retained, never cleaned up** (historical record + late-reply mapping).
- **Startup catch-up, three cases:** live row → skip; no row past trigger → generate; stale `generating` row → alert once, set `failed`, **never auto-repost** (accepts a rare manual re-run to guarantee no duplicates).
- **Hard filter vs. LLM** (SPEC §6, ADR 0003): hard constraints (active-time `<60`, veg-satisfiable floor) are **structured metadata predicates**, never semantic search. Everything else is an LLM reasoning input. The planner selects; it does not filter.
- **Capture is not aggregation** (ADR 0001): v1.0 losslessly *captures* ingredient fields (always keep `raw` as fallback); v4.0 reconciles. Keep `prep` separate from `name`.
- **Deterministic post-validation** with one bounded repair retry on the planner output (ADR 0003 D5).
- **Cost caps are dollar-denominated and enforced in code** (SPEC §9.3) — Anthropic offers alerts, not enforced per-key cutoffs. A *turn* = one inbound-message response cycle; a *run* = all Agent SDK calls within one cycle (budget aggregates across them). The real risk is a runaway v3.0 revision loop, not the weekly cron.
- **dev/prod profile** (SPEC §7): a single `--profile dev|prod` switch bundles settings that must move together — target channel **ID** (never a name lookup), a **separate** SQLite path for dev, force-regenerate (on in dev), and post-vs-dry-run.
- **Slack**: outbound posts go through the Web API (`chat:write`); inbound thread replies and `/mp-*` slash commands arrive over Socket Mode with the app-level token (ADR 0007).
- `day` is nullable in the plan schemas and populated by v2.0 day assignment (ADR 0005).
- **Every rule `validate.ts` enforces must be stated in the planner prompt** (`input.ts`), with the same pool names. Change them together; an unstated rule burns the single repair retry (PR #86, bead `9k0`).
- **Any code that writes `working_plan` needs a test that `resumeQuietly` loads the result.** The store accepts a bare `WeekPlan` without a type error, but resume requires the enriched shape (PR #89, bead `fvf`).

## Non-Interactive Shell Commands

**ALWAYS use non-interactive flags** with file operations to avoid hanging on confirmation prompts. `cp`, `mv`, and `rm` may be aliased to `-i` (interactive) mode on some systems, causing the agent to hang indefinitely waiting for y/n input.

```bash
# Force overwrite / delete without prompting
cp -f source dest           # NOT: cp source dest
mv -f source dest           # NOT: mv source dest
rm -f file                  # NOT: rm file
rm -rf directory            # NOT: rm -r directory
cp -rf source dest          # NOT: cp -r source dest
```

Other commands that may prompt: `scp`/`ssh` → `-o BatchMode=yes`; `apt-get` → `-y`; `brew` → `HOMEBREW_NO_AUTO_UPDATE=1`.
