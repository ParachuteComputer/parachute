// @vitest-environment node
// The key's commands (make, paste, remove, back up, pair in, pair out) are the app's own screens', never an applet's
// (DESIGN-t570.md D). An applet reaches the shell only through the router's modules; none of them, nor the frame, the
// kit or any applet, reaches the module that calls those commands, and the one capability that grants them is for the
// main window's own pages alone. (Applet frames also have no Tauri bridge: Android's MainFrameOnly.kt, and on every
// platform the ACL refuses a page that isn't the app's own; e2e/hostile.spec.ts asks for them from a frame.)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { reachable } from "../frame/boundary.test";

const ROOT = process.cwd();
const KEY_COMMANDS = ["key_create", "key_import", "key_forget", "key_backup", "screen_private", "pair_start", "pair_confirm", "pair_cancel", "pair_send_start", "pair_send_code", "pair_send_confirm", "pair_send_cancel", "key_sign_in"];
const files = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
};

describe("the key's commands", () => {
  it("are called from src/key/key.ts alone (and the test build's stand-in store)", () => {
    const callers = files("src").filter((f) => KEY_COMMANDS.some((c) => readFileSync(join(ROOT, f), "utf8").includes(`"${c}"`)));
    expect(callers.filter((f) => f !== "src/key/key.ts" && f !== "src/services/e2eKeys.ts")).toEqual([]);
    expect(callers).toContain("src/key/key.ts");
  });

  it("are out of reach of every router module, the frame and the kit", () => {
    const entries = [...files("src/applet/modules"), "src/applet/router.ts", "src/shell/frameBridge.ts", "src/frame/entry.tsx"].filter((f) => statSync(join(ROOT, f), { throwIfNoEntry: false }));
    for (const entry of entries) {
      const reached = reachable(relative("src", entry));
      expect(reached.filter((f) => f.startsWith("key/") || f === "services/e2eKeys.ts"), entry).toEqual([]);
    }
  });

  it("no module an applet calls is named for the key", () => {
    const names = files("src/applet/modules").flatMap((f) => [...readFileSync(join(ROOT, f), "utf8").matchAll(/namespace: "([a-z]+)"/g)].map((m) => m[1]));
    expect(names.length).toBeGreaterThan(5);
    expect(names.filter((n) => /key|pair|nostr/.test(n))).toEqual([]);
  });

  it("are granted only to the main window's own pages", () => {
    const dir = join(ROOT, "src-tauri/capabilities");
    const caps = readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as { permissions: unknown[]; windows?: string[]; webviews?: string[]; local?: boolean; remote?: unknown });
    const granting = caps.filter((c) => c.permissions.some((p) => typeof p === "string" && KEY_COMMANDS.some((k) => p === `allow-${k.replace(/_/g, "-")}`)));
    expect(granting).toHaveLength(1);
    for (const c of granting) {
      expect(c.windows).toEqual(["main"]);
      expect(c.webviews).toBeUndefined();
      expect(c.local).toBe(true);
      expect(c.remote).toBeUndefined();
    }
    expect(granting[0].permissions).toContain("allow-key-backup");
    expect(granting[0].permissions).toContain("allow-screen-private");
  });
});
