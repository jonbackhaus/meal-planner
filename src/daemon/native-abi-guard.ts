import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";

/**
 * Boot-time native-module ABI guard (bd cwf, decision ekd).
 *
 * `better-sqlite3` (and the `sqlite-vec` extension loaded into it) are compiled
 * per Node ABI (`process.versions.modules`). Prod runs Node 26 from its own
 * clone; a build made under a different major surfaces as an obscure
 * "was compiled against a different Node.js version" dlopen error at some
 * arbitrary later point. This exercises both addons up front so a mismatch
 * fails at boot with an actionable message (flows to `handleBootFailure`).
 */

export interface NativeModuleProbe {
  /** Human-readable module name used in the error message. */
  name: string;
  /** Loads/exercises the native addon; throws if it can't. */
  load: () => void;
}

const ABI_MISMATCH_RE =
  /NODE_MODULE_VERSION (\d+)[\s\S]*?requires\s+NODE_MODULE_VERSION (\d+)/;

/** Default probes: open an in-memory DB and load sqlite-vec into it. */
export function defaultProbes(): NativeModuleProbe[] {
  return [
    {
      name: "better-sqlite3",
      load: () => {
        new Database(":memory:").close();
      },
    },
    {
      name: "sqlite-vec",
      load: () => {
        const db = new Database(":memory:");
        try {
          sqliteVec.load(db);
        } finally {
          db.close();
        }
      },
    },
  ];
}

export function assertNativeAbi(
  probes: NativeModuleProbe[] = defaultProbes(),
  runtime: { version: string; modules: string } = {
    version: process.version,
    modules: process.versions.modules,
  },
): void {
  for (const probe of probes) {
    try {
      probe.load();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const match = ABI_MISMATCH_RE.exec(message);
      if (!match) {
        throw new Error(
          `Native module ${probe.name} failed to load under node ${runtime.version} (ABI ${runtime.modules}): ${message}`,
          { cause: err },
        );
      }
      throw new Error(
        `Native module ${probe.name} was compiled for node ABI ${match[1]} but the running node ${runtime.version} requires ABI ${match[2] ?? runtime.modules} (process.versions.modules=${runtime.modules}). ` +
          "Rebuild with the same node that runs the daemon: `pnpm rebuild` or `pnpm install --frozen-lockfile`.",
        { cause: err },
      );
    }
  }
}
