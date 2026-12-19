// T-1256 walkthrough: each screen of docs/SCREENS.md as an applet file of its own, so the bench can draw it (its
// function is `<Name>Screen`: a screen named for a part, Board, would otherwise hide the part it imports):
//   npx vite-node scripts/walkthrough-t1256/screens.ts <dir>
//   npm run bench -- <dir>/dashboard.tsx --shots <dir>/shots/dashboard --states sample
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2];
if (!out) { console.error("Usage: npx vite-node scripts/walkthrough-t1256/screens.ts <dir>"); process.exit(2); }
mkdirSync(out, { recursive: true });
const doc = readFileSync(join(process.cwd(), "docs/SCREENS.md"), "utf8");
const screens = doc.slice(doc.indexOf("## Screens"));
for (const m of screens.matchAll(/### (\w+)\n[\s\S]*?```tsx\n([\s\S]*?)```/g)) {
  const [, name, code] = m;
  const at = code.startsWith("<Page") ? 0 : code.indexOf("\n<Page") + 1;
  const kit = new Set([...code.matchAll(/(?<![\w$.)\]])<([A-Z]\w+)/g)].map((x) => x[1]));
  for (const call of ["num", "when", "toast"]) if (new RegExp(`\\b${call}\\.`).test(code)) kit.add(call);
  const indent = (s: string, by: string) => s.split("\n").filter((l, i, a) => l || i < a.length - 1).map((l) => by + l).join("\n");
  const file = [
    ...(/\buseState\b/.test(code) ? ['import { useState } from "react";'] : []),
    `import { ${[...kit].sort().join(", ")} } from "parachute";`, "",
    `export default function ${name}Screen() {`, indent(code.slice(0, at), "  "), "  return (", indent(code.slice(at), "    "), "  );", "}", "",
  ].join("\n");
  writeFileSync(join(out, `${name.toLowerCase()}.tsx`), file);
  console.log(join(out, `${name.toLowerCase()}.tsx`));
}
