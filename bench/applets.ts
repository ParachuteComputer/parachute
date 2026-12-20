// What the bench can render (docs/BENCH.md): Parachute's shipped applets as they are in applets/ (with their own files,
// as the app bundles them: src/applet/officialFiles.ts), the fixtures that must fail, and a custom applet handed in by
// the agent CLI (scripts/applet-bench.ts) as `window.__BENCH_APPLET__`.
import starterCode from "../applets/starter.tsx?raw";
import starterMeta from "../applets/starter.json";
import captureCode from "../applets/capture.tsx?raw";
import captureMeta from "../applets/capture.json";
import vaultCode from "../applets/vault.tsx?raw";
import vaultMeta from "../applets/vault.json";
import partsCode from "../applets/parts.tsx?raw";
import partsMeta from "../applets/parts.json";
import brokenSyntax from "./fixtures/broken-syntax.tsx?raw";
import throwsOnRender from "./fixtures/throws-on-render.tsx?raw";
import hostileEscape from "./fixtures/hostile-escape.tsx?raw";
import plain from "./fixtures/plain.tsx?raw";
import overflow from "./fixtures/overflow.tsx?raw";
import shortFoot from "./fixtures/short-foot.tsx?raw";
import lowContrast from "./fixtures/low-contrast.tsx?raw";
import smallTarget from "./fixtures/small-target.tsx?raw";
import stillMotion from "./fixtures/still-motion.tsx?raw";
import { OFFICIAL_FILES } from "../src/applet/officialFiles";
import { defaultManifest } from "./names";

/** One applet as a vault holds it: its record (path, extension, types, fields), its code, and its own files. */
export type BenchApplet = {
  path: string;
  extension: "tsx" | "jsx";
  types?: string[];
  tags?: string[];
  fields: Record<string, unknown>;
  body: string;
  /** Its own files (`./name`, `./name.css`), as the records beside it in its folder hold them. */
  files?: { name: string; extension: "tsx" | "jsx" | "css"; body: string }[];
};


type Meta = { path: string; extension: string; types?: string[]; tags?: string[]; fields: Record<string, unknown> };
const shipped = (meta: Meta, body: string, own?: string): BenchApplet => ({
  path: meta.path, extension: meta.extension as "tsx", ...(meta.types ? { types: meta.types } : {}), ...(meta.tags ? { tags: meta.tags } : {}),
  fields: meta.fields, body, ...(own && OFFICIAL_FILES[own]?.length ? { files: OFFICIAL_FILES[own] } : {}),
});

const fixture = (name: string, body: string): BenchApplet => ({ ...defaultManifest(name), extension: "tsx", body });

export function benchApplet(which: string): BenchApplet | null {
  switch (which) {
    case "starter": return shipped(starterMeta, starterCode);
    case "capture": return shipped(captureMeta, captureCode, "capture");
    case "vault": return shipped(vaultMeta, vaultCode, "vault");
    case "parts": return shipped(partsMeta, partsCode);
    case "fixture:broken-syntax": return fixture("Broken syntax", brokenSyntax);
    case "fixture:throws-on-render": return fixture("Throws on render", throwsOnRender);
    case "fixture:hostile-escape": return fixture("Hostile escape", hostileEscape);
    case "fixture:overflow": return fixture("Overflow", overflow);
    case "fixture:short-foot": return fixture("Short foot", shortFoot);
    case "fixture:low-contrast": return fixture("Low contrast", lowContrast);
    case "fixture:small-target": return fixture("Small target", smallTarget);
    case "fixture:still-motion": return fixture("Still motion", stillMotion);
    case "fixture:plain": return fixture("Plain", plain);
    case "custom": {
      const a = (window as { __BENCH_APPLET__?: BenchApplet }).__BENCH_APPLET__;
      return a && typeof a.body === "string" ? a : null;
    }
    default: return null;
  }
}
