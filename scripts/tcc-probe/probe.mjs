// TCC probe (RUNBOOK §0.1). Run by launchd via scripts/tcc-probe/run.sh so the
// responsible process is launchd -> node, exactly like the daemon. Foreground
// runs grant the terminal's identity, not the daemon's.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
mkdirSync(`${root}logs`, { recursive: true });
const logPath = `${root}logs/tcc-probe.log`;
const log = (m) =>
  appendFileSync(logPath, `${new Date().toISOString()} ${m}\n`);

function step(name, fn) {
  const t = Date.now();
  try {
    const r = String(fn()).slice(0, 80);
    log(`${name} OK ${Date.now() - t}ms ${r}`);
  } catch (e) {
    log(
      `${name} FAIL ${Date.now() - t}ms ${String(e.stderr || e.message).slice(0, 200)}`,
    );
  }
}

log(`--- probe node=${process.execPath} ${process.version}`);
// 1. Full Disk Access: list the Notes group container.
step(
  "FDA",
  () =>
    readdirSync(`${homedir()}/Library/Group Containers/group.com.apple.notes`)
      .length,
);
// 2. Automation -> Notes (same call shape as the JXA reader).
step("Notes", () =>
  execFileSync(
    "osascript",
    ["-l", "JavaScript", "-e", 'Application("Notes").notes.length'],
    { timeout: 60_000 },
  )
    .toString()
    .trim(),
);
// 3. Calendars: native/ekreader <startISO> <endISO> (as calendar-reader.ts).
const now = new Date();
const end = new Date(now.getTime() + 7 * 864e5);
step("ekreader", () => {
  const out = execFileSync(
    `${root}native/ekreader`,
    [now.toISOString(), end.toISOString()],
    { timeout: 60_000 },
  );
  return `${out.length} bytes`;
});
log("--- done");
