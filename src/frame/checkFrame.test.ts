// The guide's worked frames (docs/CHANGE-YOUR-FRAME.md) are frames the app takes: each passes check-applet --frame with
// no error and no warning, and the one with a `Bar` is known to draw the navigation (its card says so, its hash says so).
import { describe, expect, it } from "vitest";
import { checkFrame } from "./checkFrame";
import { readFileSync } from "node:fs";

/** Each ```tsx block of the guide that is a whole frame (as src/frame/types.test.ts reads them). */
const workedFrames = () => [...readFileSync(`${process.cwd()}/docs/CHANGE-YOUR-FRAME.md`, "utf8").matchAll(/```tsx\n([\s\S]*?)```/g)].map((m) => m[1]).filter((c) => /\bexport default\b/.test(c));

describe("the guide's worked frames", () => {
  it("are three, and each passes the frame check clean", async () => {
    const frames = workedFrames();
    expect(frames).toHaveLength(3);
    const res = await Promise.all(frames.map((f) => checkFrame(f)));
    for (const [i, r] of res.entries()) expect({ i, errors: r.errors, warnings: r.warnings }).toEqual({ i, errors: [], warnings: [] });
    expect(res.map((r) => r.bar)).toEqual([false, true, false]);
  }, 60_000);

  it("a frame that reaches for the network or imports the applets' kit doesn't pass", async () => {
    const r = await checkFrame('import { Card } from "parachute";\nexport default function Frame() { fetch("https://x.example"); return <Card />; }');
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/"@parachute\/frame"/);
    expect(r.warnings.join("\n")).toMatch(/network/);
  });
});
