// Vocabulary lint test (T-592): ensures internal jargon ("hub", "scope", "nsec", "sandbox", "Expose step"), and "notebook" for a vault (T-657),
// never leaks back into everyday user-facing UI copy across views, shell, frame, applets, key screens,
// and user-facing vault error builders.
// Parses TypeScript/TSX with the TypeScript AST so comments, imports, identifiers, type literals,
// CSS class names, routes, and protocol keys are ignored accurately.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { signInAgainHref, signInEndedText } from "./signInEnded";

const ROOT = process.cwd();

const SCAN_TARGETS = [
  "src/views",
  "src/shell",
  "src/frame",
  "applets",
  "src/key",
  "src/applet",
  "src/vault",
  "src/kit",
  "src/copy",
] as const;

/** Files in those folders that hold no person's words at all, each with why. Kept to code held as a string: words in
 *  any other file are scanned, and a technical one is allowlisted by its exact words below. */
const SKIP_FILES: Record<string, string> = {
  "src/applet/kits/frameKit.ts": "the frame kit's own JavaScript, held as one string: code, not copy",
};

const BANNED: { word: string; re: RegExp }[] = [
  { word: "hub", re: /\bhub\b/i },
  { word: "scope", re: /\bscope\b/i },
  { word: "nsec", re: /\bnsec[0-9a-z]*\b/i },
  { word: "sandbox", re: /\bsandbox\b/i },
  { word: "expose step", re: /\bexpose step\b/i },
  // one word for a person's place of notes: vault (T-657, Aaron 12-09; Cloud #520 says the same)
  { word: "notebook", re: /\bnotebooks?\b/i },
];

/** JSX attributes whose string values are shown to the user (or read aloud by screen readers). */
const UI_JSX_ATTRS = new Set([
  "placeholder",
  "title",
  "alt",
  "aria-label",
  "label",
  "action",
  "kicker",
  "sendLabel",
  "legend",
  "act",
  "body",
  "note",
  "error",
  "says",
  "then",
]);

/** Narrow, explicit, justified allowlist for legitimate technical strings shown intentionally. */
const ALLOWLIST: { file: string; word: string; match: RegExp; reason: string }[] = [
  // contract errors for applet authors (the applet's code reads them, never a person), where `hub` is the protocol's word
  {
    file: "src/applet/pointer.ts",
    word: "hub",
    match: /^(a pointer is \{hub, vault|hub is the other hub's address|vault is the vault's name on that hub)/,
    reason: "Pointer contract errors name the pointer record's own `hub` field for applet authors.",
  },
  {
    file: "src/applet/services.ts",
    word: "hub",
    match: /is a Parachute hub, which no applet reaches as a service$/,
    reason: "Services contract error for applet authors: an address that is a Parachute hub, in the protocol's words.",
  },
  {
    file: "src/applet/signals.ts",
    word: "hub",
    match: /^: via is a Parachute hub$/,
    reason: "Signals contract error for applet authors: a signal's `via` naming a Parachute hub.",
  },
  {
    file: "src/applet/techne.ts",
    word: "hub",
    match: /^techne\.at is a Parachute hub, not Techne$/,
    reason: "Techne contract error for applet authors: `techne.at` naming a Parachute hub.",
  },
  {
    file: "src/kit/conformance.ts",
    word: "hub",
    match: /the hub's transcript marker handled itself/,
    reason: "Kit conformance finding read by applet authors and tests, not shown in the app.",
  },
  {
    file: "src/applet/services.ts",
    word: "scope",
    match: /^oauth is \{issuer, scope\}: /,
    reason: "a refused declaration, said to the applet's author: scope is the field's name",
  },
  {
    file: "src/applet/services.ts",
    word: "scope",
    match: /^oauth\.scope is a list of 1 to 16 plain words/,
    reason: "a refused declaration, said to the applet's author: scope is the field's name",
  },
];

export type Hit = { file: string; line: number; word: string; text: string };

function collectFiles(target: string, out: string[] = []): string[] {
  const abs = join(ROOT, target);
  const st = statSync(abs);
  if (st.isFile()) {
    out.push(abs);
    return out;
  }
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const child = join(abs, entry.name);
    if (entry.isDirectory()) collectFiles(relative(ROOT, child), out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.|\.testlib\.ts$|\.d\.ts$/.test(entry.name) && !(relative(ROOT, child).replace(/\\/g, "/") in SKIP_FILES)) out.push(child);
  }
  return out;
}

/** True when a string literal is inside an enclosing JSX attribute; returns the attribute name if so. */
function enclosingJsxAttr(node: ts.Node): string | null {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isJsxAttribute(cur)) return cur.name.getText();
    if (ts.isJsxElement(cur) || ts.isJsxSelfClosingElement(cur) || ts.isFunctionLike(cur) || ts.isBlock(cur)) return null;
    cur = cur.parent;
  }
  return null;
}

/** True when `node` is an argument to a technical API call whose string args are keys/events/selectors, not UI copy. */
function isTechnicalCallArg(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent || !ts.isCallExpression(parent)) return false;
  const callee = parent.expression.getText();
  return /(?:^|\.)(?:console\.(?:log|warn|error|info|debug)|addEventListener|removeEventListener|getItem|setItem|removeItem|searchParams\.(?:get|set|has|delete)|params\.(?:get|set|has|delete)|querySelector|querySelectorAll|closest|matches)$/.test(callee);
}

/** True when a string chunk is a pure route, URL path, CSS class, or single-token technical key/code. */
function isTechnicalToken(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  // Pure app route or query prefix, e.g. "/add?hub=", "/hub-window"
  if (/^\/[a-z0-9/_-]*(\?[a-z0-9_=&%-]*)?$/i.test(trimmed)) return true;
  // Single technical identifier/key/event/class token with no spaces (e.g. "hub", "scope", "grant-hub", "hub:")
  if (!/\s/.test(trimmed)) return true;
  return false;
}

/** Scan one TypeScript/TSX source string for banned vocabulary in user-visible copy. */
export function scanSource(source: string, file: string): Hit[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: Hit[] = [];

  function checkText(node: ts.Node, text: string, fromUiAttr: boolean) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!fromUiAttr && !ts.isJsxText(node) && isTechnicalToken(trimmed)) return;
    for (const { word, re } of BANNED) {
      if (re.test(trimmed)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        hits.push({ file, line: line + 1, word, text: trimmed.slice(0, 120) });
      }
    }
  }

  function visit(node: ts.Node) {
    // Ignore imports, exports, and TypeScript type annotations (e.g. type Foo = "hub" | "scope")
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;

    if (ts.isJsxText(node)) {
      checkText(node, node.text, false);
      return;
    }

    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      // Skip object property keys (e.g. { "hub": ... })
      if (ts.isPropertyAssignment(node.parent) && node.parent.name === node) return;
      const attr = enclosingJsxAttr(node);
      if (attr !== null) {
        if (UI_JSX_ATTRS.has(attr)) checkText(node, node.text, true);
        return;
      }
      if (isTechnicalCallArg(node)) return;
      checkText(node, node.text, false);
      return;
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return hits;
}

describe("user-facing vocabulary lint", () => {
  it("contains zero unallowlisted internal jargon across views, shell, frame, applets, key screens, and vault errors", () => {
    const files = SCAN_TARGETS.flatMap((t) => collectFiles(t));
    expect(files.length).toBeGreaterThan(20);

    const usedAllowlist = new Set<number>();
    const violations: Hit[] = [];

    for (const abs of files) {
      const rel = relative(ROOT, abs).replace(/\\/g, "/");
      const src = readFileSync(abs, "utf8");
      for (const hit of scanSource(src, rel)) {
        const idx = ALLOWLIST.findIndex((a) => a.file === hit.file && a.word === hit.word && a.match.test(hit.text));
        if (idx >= 0) usedAllowlist.add(idx);
        else violations.push(hit);
      }
    }

    expect(
      violations.map((v) => `${v.file}:${v.line} [${v.word}] ${JSON.stringify(v.text)}`),
      "banned internal jargon found in user-visible UI copy"
    ).toEqual([]);

    // Every allowlist entry must be actively needed (no stale allowlist entries)
    expect(usedAllowlist.size, "stale vocabulary allowlist entry").toBe(ALLOWLIST.length);
  });

  it("catches banned jargon when introduced into a view while ignoring comments, imports, routes, and CSS classes", () => {
    const bad = `
      import { hub } from "../vault/hub";
      // Your hub's scope in a comment is fine
      export default function Demo() {
        const route = "/add?hub=https://example.com";
        return (
          <div className="grant-hub">
            <iframe sandbox="allow-scripts" />
            <input placeholder="your-hub.example" />
            <p>Your hub's scope: vault:notes:write</p>
          </div>
        );
      }
    `;
    const hits = scanSource(bad, "src/views/Demo.tsx");
    expect(hits.map((h) => h.word)).toEqual(["hub", "hub", "scope"]);
  });

  it("keeps sign-in-ended copy unified across shell and Vault applet with no dead Settings text", () => {
    expect(signInEndedText("kitchen", true)).toBe("Parachute's sign-in to kitchen has ended.");
    expect(signInEndedText("kitchen", false)).toBe("You no longer reach kitchen. Its owner may have ended your access.");
    expect(signInAgainHref("https://cloud.example kitchen")).toBe("/settings/vaults?again=https%3A%2F%2Fcloud.example%20kitchen");

    const helpers = readFileSync(join(ROOT, "applets/vault/helpers.tsx"), "utf8");
    expect(helpers).toContain("Parachute's sign-in to ${v.name} has ended.");
    expect(helpers).toContain("You no longer reach ${v.name}. Its owner may have ended your access.");
    expect(helpers).not.toMatch(/See Settings|from Settings/);
  });
});
