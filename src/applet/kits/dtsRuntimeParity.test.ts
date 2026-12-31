// Parity between applets/parachute.d.ts and the runtime object FRAME_KIT actually builds on window.parachute.
// Every member declared in `declare module "parachute"` must exist at runtime (either on window.parachute from
// FRAME_KIT or in PART_NAMES from partLevel.ts), and any undocumented runtime addition fails unless explicitly allowlisted.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { VaultClient, toNotesSearchParams } from "@openparachute/surface-client";
import { FRAME_KIT } from "./frameKit";
import { PART_NAMES } from "./modules";

type MemberMap = Record<string, Set<string>>;

function parseParachuteDts(dtsPath: string) {
  const src = readFileSync(dtsPath, "utf8");
  const sf = ts.createSourceFile(dtsPath, src, ts.ScriptTarget.ES2022, true);

  const interfaces = new Map<string, ts.InterfaceDeclaration>();
  const topFunctions = new Set<string>();
  const topConsts = new Map<string, ts.TypeNode | undefined>();

  const collectMembers = (node: ts.TypeNode | undefined): Set<string> => {
    const out = new Set<string>();
    if (!node) return out;
    if (ts.isTypeLiteralNode(node)) {
      for (const m of node.members) {
        if ((ts.isPropertySignature(m) || ts.isMethodSignature(m)) && m.name) {
          out.add(m.name.getText(sf));
        }
      }
    } else if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      const iface = interfaces.get(node.typeName.text);
      if (iface) {
        for (const m of iface.members) {
          if ((ts.isPropertySignature(m) || ts.isMethodSignature(m)) && m.name) {
            out.add(m.name.getText(sf));
          }
        }
      }
    } else if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
      for (const t of node.types) {
        for (const name of collectMembers(t)) out.add(name);
      }
    }
    return out;
  };

  let relayReturnMembers = new Set<string>();

  for (const stmt of sf.statements) {
    if (!ts.isModuleDeclaration(stmt) || stmt.name.text !== "parachute" || !stmt.body || !ts.isModuleBlock(stmt.body)) continue;
    for (const s of stmt.body.statements) {
      if (ts.isInterfaceDeclaration(s)) interfaces.set(s.name.text, s);
    }
    for (const s of stmt.body.statements) {
      const exported = ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (!exported) continue;
      if (ts.isFunctionDeclaration(s) && s.name) {
        topFunctions.add(s.name.text);
      } else if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations) {
          if (ts.isIdentifier(d.name)) topConsts.set(d.name.text, d.type);
        }
      }
    }
  }

  const namespaces: MemberMap = {};
  for (const [name, typeNode] of topConsts) {
    const members = collectMembers(typeNode);
    if (members.size > 0) namespaces[name] = members;
    if (name === "services" && typeNode && ts.isTypeLiteralNode(typeNode)) {
      const relaySig = typeNode.members.find((m) => ts.isMethodSignature(m) && m.name.getText(sf) === "relay") as ts.MethodSignature | undefined;
      if (relaySig?.type) relayReturnMembers = collectMembers(relaySig.type);
    }
  }

  return { topFunctions, topConsts, namespaces, relayReturnMembers };
}

function buildRuntimeKit(): Record<string, unknown> {
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
  const w = dom.window as unknown as Window & typeof globalThis & {
    eval(s: string): unknown;
    __UniVC: unknown;
    parachute: Record<string, unknown>;
  };
  Object.defineProperty(w, "parent", { value: { postMessage() {} }, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder });
  w.__UniVC = { VaultClient, toNotesSearchParams };
  w.eval(FRAME_KIT);
  return w.parachute;
}

/** Internal/low-level runtime members intentionally omitted from the public applet d.ts surface. */
const INTERNAL_TOP_LEVEL = new Set([
  "contract",    // frame protocol version constant
  "frameFetch",  // low-level vault fetch transport used by VaultClient
  "call",        // raw RPC bridge helper
  "VaultClient", // class reference for HTML applets / legacy callers
  "audio",       // app-owned shell audio player backing the <Player> kit part
  "onPageRefresh", // shell menu Refresh event hook backing the <Page> kit part
]);

/** Low-level VaultClient methods/fields from @openparachute/surface-client not part of the applet-facing AppletVault contract. */
const INTERNAL_VAULT_METHODS = new Set([
  "fetchImpl",
  "xhrFactory",
  "queryNotesCursor",
  "createNotes",
  "updateNotes",
  "deleteNote",
  "getTag",
  "updateTag",
  "deleteTag",
]);

describe("applets/parachute.d.ts ↔ FRAME_KIT runtime parity", () => {
  const dts = parseParachuteDts(join(process.cwd(), "applets", "parachute.d.ts"));
  const kit = buildRuntimeKit();
  const partSet = new Set<string>(PART_NAMES);

  it("every top-level non-part export declared in parachute.d.ts exists on window.parachute with the expected type", () => {
    for (const fn of dts.topFunctions) {
      if (partSet.has(fn)) continue;
      expect(typeof kit[fn], `parachute.${fn} should be a function at runtime`).toBe("function");
    }
    for (const name of dts.topConsts.keys()) {
      if (partSet.has(name)) continue;
      expect(kit[name], `parachute.${name} should exist at runtime`).toBeDefined();
      expect(typeof kit[name], `parachute.${name} should be an object at runtime`).toBe("object");
    }
  });

  it("every declared namespace member in parachute.d.ts exists on the runtime object", () => {
    const expectedNamespaces = ["vault", "vaults", "app", "voice", "saved", "storage", "services", "techne", "theme", "jobs"];
    for (const ns of expectedNamespaces) {
      expect(dts.namespaces[ns], `expected ${ns} namespace in parachute.d.ts`).toBeDefined();
      const rt = kit[ns] as Record<string, unknown>;
      expect(rt, `expected runtime parachute.${ns}`).toBeTruthy();
      for (const member of dts.namespaces[ns]) {
        expect(member in rt && rt[member] !== undefined, `parachute.${ns}.${member} is declared in parachute.d.ts but missing at runtime`).toBe(true);
      }
    }
  });

  it("every declared services.relay() method exists on the runtime relay object", () => {
    const relay = (kit.services as { relay(id: string): Record<string, unknown> }).relay("test");
    expect(dts.relayReturnMembers.size).toBeGreaterThan(0);
    for (const m of dts.relayReturnMembers) {
      expect(typeof relay[m], `services.relay().${m} missing at runtime`).toBe("function");
    }
    const extra = Object.keys(relay).filter((k) => !dts.relayReturnMembers.has(k));
    expect(extra, "undocumented runtime methods on services.relay()").toEqual([]);
  });

  it("no undocumented top-level or namespace members exist on window.parachute outside the explicit internal allowlist", () => {
    const declaredTop = new Set<string>([...dts.topFunctions, ...dts.topConsts.keys()]);
    const extraTop = Object.keys(kit).filter((k) => !declaredTop.has(k) && !INTERNAL_TOP_LEVEL.has(k));
    expect(extraTop, "undocumented top-level members on window.parachute").toEqual([]);

    for (const ns of ["vaults", "app", "voice", "saved", "storage", "services", "techne", "theme", "jobs"]) {
      const rt = kit[ns] as Record<string, unknown>;
      const declared = dts.namespaces[ns];
      const extra = Object.keys(rt).filter((k) => !declared.has(k));
      expect(extra, `undocumented runtime members on parachute.${ns}`).toEqual([]);
    }

    const vaultObj = kit.vault as Record<string, unknown>;
    const declaredVault = dts.namespaces.vault;
    const extraVaultFns = Object.keys(vaultObj).filter(
      (k) => typeof vaultObj[k] === "function" && !declaredVault.has(k) && !INTERNAL_VAULT_METHODS.has(k),
    );
    expect(extraVaultFns, "undocumented runtime methods on parachute.vault").toEqual([]);
  });
});
