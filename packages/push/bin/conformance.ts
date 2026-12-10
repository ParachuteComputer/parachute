// node bin/conformance.ts: this package's own conformance run, one line per check.
import { conformance } from "../src/index.ts";

const r = await conformance();
for (const c of r.checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.name}${c.detail ? `: ${c.detail}` : ""}`);
console.log(r.ok ? "all checks pass" : "some checks fail");
if (!r.ok) process.exitCode = 1;
