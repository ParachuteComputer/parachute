// The conformance runner passes on this package, fails on an implementation that breaks a promise, and the runtime
// source reaches nothing Node-only (it runs unchanged in Workers, Bun and browsers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { conformance, seal, shape } from "../src/index.ts";
import pkg from "../package.json" with { type: "json" };

test("every check passes on this package", async () => {
  const r = await conformance();
  assert.ok(r.ok, r.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join("\n"));
  assert.ok(r.checks.length >= 7);
});

test("it catches an implementation that leaks words, pads short or sends silent pushes", async () => {
  const leaky = await conformance({ shape: (env, o) => shape(env, { ...o, detail: "preview" }) });
  assert.ok(leaky.checks.some((c) => !c.ok && /none/.test(c.name)), "detail none leaking");
  const short = await conformance({ seal: (p, k) => seal(p, k, { pad: null }) });
  assert.ok(short.checks.some((c) => !c.ok && /1638/.test(c.name)));
  const loud = await conformance({ shapeWebPush: async () => ({ ok: true, value: { message: {} as never, json: new Uint8Array() } }) });
  assert.ok(loud.checks.some((c) => !c.ok && /visibleOnly/.test(c.name)));
});

test("no dependencies, and no node: imports or Node globals in the runtime source (bin/ is the Node command line)", () => {
  assert.equal(Object.keys((pkg as Record<string, unknown>).dependencies ?? {}).length, 0);
  for (const dir of ["src"]) {
    for (const f of readdirSync(new URL(`../${dir}/`, import.meta.url))) {
      const src = readFileSync(new URL(`../${dir}/${f}`, import.meta.url), "utf8");
      assert.ok(!/from\s+["'](node:|fs|crypto|http|https|net|dns|buffer|path)["']/.test(src), `${dir}/${f} imports Node`);
      assert.ok(!/\b(Buffer|process|require)\b[.(]/.test(src), `${dir}/${f} uses a Node global`);
      assert.ok(!/from\s+["'](?!\.)/.test(src), `${dir}/${f} imports a package`);
    }
  }
});
