// Parachute's own folder applets carry, built into the app, exactly the files in their folders: one left out of
// officialFiles.ts would leave the built-in copy unable to run (it names a file it doesn't carry), one extra runs code
// the folder no longer has.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUNDLED, OFFICIAL_NAMES, officialImports } from "./parachuteSource";

const APPLETS = join(import.meta.dirname, "..", "..", "applets");

describe("Parachute's own folder applets, built in", () => {
  for (const name of OFFICIAL_NAMES) {
    it(`${name}: its files are its folder's, and it runs with them`, async () => {
      const dir = join(APPLETS, name);
      const onDisk = existsSync(dir) ? readdirSync(dir).filter((f) => /^[a-z0-9][a-z0-9-]*\.(tsx|jsx|css)$/.test(f)).sort() : [];
      expect(BUNDLED[name].files.map((f) => `${f.name}.${f.extension}`).sort()).toEqual(onDisk);
      for (const f of BUNDLED[name].files) expect(f.body).toBe(readFileSync(join(dir, `${f.name}.${f.extension}`), "utf8"));
      const imp = await officialImports(BUNDLED[name]);
      if (!imp.ok) throw new Error(imp.error);
      expect(imp.imports.length).toBe(BUNDLED[name].files.length);
    });
  }
});
