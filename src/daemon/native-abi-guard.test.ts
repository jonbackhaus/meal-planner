import { describe, expect, it } from "vitest";
import { assertNativeAbi } from "./native-abi-guard.js";

const MISMATCH =
  "The module '/x/better_sqlite3.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 127. This version of Node.js requires NODE_MODULE_VERSION 147. Please try re-compiling";
const runtime = { version: "v26.0.0", modules: "147" };

describe("assertNativeAbi", () => {
  it("passes with the real native modules", () => {
    expect(() => assertNativeAbi()).not.toThrow();
  });

  it("explains an ABI mismatch with both ABIs, node version and remedy", () => {
    const probes = [
      {
        name: "better-sqlite3",
        load: () => {
          throw new Error(MISMATCH);
        },
      },
    ];
    let msg = "";
    try {
      assertNativeAbi(probes, runtime);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("better-sqlite3");
    expect(msg).toContain("ABI 127");
    expect(msg).toContain("requires ABI 147");
    expect(msg).toContain("v26.0.0");
    expect(msg).toContain("pnpm rebuild");
    expect(msg).toContain("pnpm install --frozen-lockfile");
  });

  it("rethrows other errors with the module named", () => {
    const cause = new Error("boom");
    const probes = [
      { name: "ok", load: () => {} },
      {
        name: "sqlite-vec",
        load: () => {
          throw cause;
        },
      },
    ];
    try {
      assertNativeAbi(probes, runtime);
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain("sqlite-vec");
      expect((e as Error).message).toContain("boom");
      expect((e as Error).cause).toBe(cause);
    }
  });
});
