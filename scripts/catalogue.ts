// Makes what lists the kit's parts from the catalogue (src/kit/catalogue.ts): the Parts applet and the reference page.
//   npm run catalogue          writes applets/parts.tsx and docs/COMPONENTS.md
//   npm run catalogue -- --check   exits 1 when either is stale (the test does the same)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APPLET_PATH, DOCS_PATH, buildApplet, buildDocs } from "../src/kit/catalogue.gen.ts";

const root = join(import.meta.dirname, "..");
const hasShot = (name: string) => existsSync(join(root, "docs", "components", `${name}.png`));
const made: [string, string][] = [[APPLET_PATH, buildApplet()], [DOCS_PATH, buildDocs(undefined, hasShot)]];
const check = process.argv.includes("--check");
let stale = 0;
for (const [path, text] of made) {
  const at = join(root, path);
  const now = existsSync(at) ? readFileSync(at, "utf8") : "";
  if (now === text) { console.log(`${path}: fresh`); continue; }
  stale++;
  if (check) console.error(`${path}: stale. Run \`npm run catalogue\`.`);
  else { writeFileSync(at, text); console.log(`${path}: written`); }
}
if (check && stale) process.exit(1);
