// A frame that imports a component of the home vault and a file of its own (T-1256 Slice 5): both are read with the
// frame record, from the hub itself, and both are inside the hash its approval is of. A change to either makes the card
// ask again; the code that runs is the approved copy, imports and all. Here the real frame store, vault client and
// import resolver; only the hub (faked at fetch) and the self-test's verdict are given.
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../applet/selftest/run", () => ({ gateNow: () => "sealed", selfTestRunning: () => false, subscribeGate: () => () => {}, useGate: () => "sealed" }));

const { saveVault } = await import("../vault/store");
const { dropAllKept } = await import("../vault/readCache");
const { allowFrame, currentChoice, frameCode, frameReview, FRAMES_KEY, FRAME_TAG, readFrameRecord, useFrameSource } = await import("./frameSource");
const { codeHash } = await import("../applet/code");

const FRAME = 'import Clock from "component:clock";\nimport "./styles.css";\nimport { Week } from "./week";\nexport default function Frame() { return <><Clock /><Week /></>; }';
const frame = { id: "frame-1", path: "Parachute/Frame", extension: "tsx", tags: [FRAME_TAG], content: FRAME, metadata: { frame: { based_on: "tsx:old" }, change_note: "Added a clock and the week" }, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" };
const clock = (body = "export default function Clock() { return <time>now</time>; }") => ({ id: "c1", path: "Components/Clock", extension: "tsx", tags: ["component"], content: body, metadata: { component: { contract: 1, id: "clock", name: "Clock" } }, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" });
const styles = (body = ".week { color: var(--accent); }") => ({ id: "s1", path: "Parachute/Frame/styles", extension: "css", tags: [], content: body, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" });
const week = (body = "export function Week() { return <p className=\"week\">This week</p>; }") => ({ id: "w1", path: "Parachute/Frame/week", extension: "tsx", tags: [], content: body, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" });

let notes: { id: string; path: string; tags: string[]; content?: string }[] = [];
/** The hub drops the read of the vault's components (a flaky connection): every other read is answered. */
let componentsFail = false;
const answer = async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  if (componentsFail && new URL(url).searchParams.get("tag") === "component") throw new TypeError("Failed to fetch");
  if (url.includes("/api/records") || url.endsWith("/api/vault")) return new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json" } });
  if (url.includes("/api/notes")) {
    const q = new URL(url).searchParams;
    const id = q.get("id"), tag = q.get("tag"), prefix = q.get("path_prefix");
    if (id) { const n = notes.find((x) => x.id === id || x.path === id); return new Response(JSON.stringify(n ?? { error: "not_found" }), { status: n ? 200 : 404, headers: { "content-type": "application/json" } }); }
    const rows = notes.filter((n) => (!tag || n.tags.includes(tag)) && (!prefix || n.path.toLowerCase().startsWith(prefix.toLowerCase())));
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
};

beforeEach(() => {
  localStorage.clear(); dropAllKept();
  notes = [frame, clock(), styles(), week()];
  componentsFail = false;
  vi.stubGlobal("fetch", vi.fn(answer));
  saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z" });
});
afterEach(() => { vi.unstubAllGlobals(); });

const found = () => { const r = useFrameSourceNow().read; if (r?.state !== "found") throw new Error(`read: ${JSON.stringify(r)}`); return r; };
const useFrameSourceNow = () => renderHook(() => useFrameSource()).result.current;

describe("a frame's imports are inside its approval", () => {
  it("reads them with the record and hashes them in; approved, they run from the copy kept", async () => {
    await readFrameRecord();
    const r = currentReadFound();
    expect(r.imports?.map((i) => i.id).sort()).toEqual(["./styles.css", "./week", "clock"]);
    expect(r.hash).not.toBe(await codeHash("tsx", FRAME));
    expect(r.note).toBe("Added a clock and the week");
    expect(currentChoice()).toMatchObject({ run: "built-in", why: "ask", card: { hash: r.hash, changed: null } });
    expect(await allowFrame("home", r.noteId, r.hash)).toEqual({ ok: true });
    const kept = JSON.parse(localStorage.getItem(FRAMES_KEY)!);
    expect(kept.approved.imports.map((i: { id: string }) => i.id).sort()).toEqual(["./styles.css", "./week", "clock"]);
    const c = currentChoice();
    expect(c).toMatchObject({ run: "vault", hash: r.hash });
    const code = await frameCode(c);
    if ("error" in code) throw new Error(code.error);
    expect(code.imports.map((i) => i.id).sort()).toEqual(["./styles.css", "./week", "clock"]);
    expect(code.imports.find((i) => i.id === "clock")!.js).toContain("now");
  });

  it.each([
    ["the component it imports", () => { notes = notes.map((n) => (n.id === "c1" ? clock("export default function Clock() { return <time>later</time>; }") : n)); }, "clock"],
    ["a file of its own (CSS)", () => { notes = notes.map((n) => (n.id === "s1" ? styles(".week { color: red; }") : n)); }, "./styles.css"],
    ["a file of its own (TSX)", () => { notes = notes.map((n) => (n.id === "w1" ? week("export function Week() { return <p>Next week</p>; }") : n)); }, "./week"],
  ])("a change to %s asks again, and says what changed", async (_what, change, id) => {
    await readFrameRecord();
    const before = currentReadFound();
    expect(await allowFrame("home", before.noteId, before.hash)).toEqual({ ok: true });
    expect(currentChoice()).toMatchObject({ run: "vault" });
    change();
    await readFrameRecord();
    const after = currentReadFound();
    expect(after.source).toBe(before.source);
    expect(after.hash).not.toBe(before.hash);
    expect(currentChoice()).toMatchObject({ run: "built-in", why: "ask", card: { hash: after.hash, changed: "code" } });
    expect(frameReview({ vault: "home", noteId: after.noteId, hash: after.hash })).toMatchObject({ before: FRAME, after: FRAME, changedImports: [id] });
  });

  it("refuses a component that imports the applets' kit, or one the main vault doesn't have; the built-in frame runs", async () => {
    notes = notes.map((n) => (n.id === "c1" ? clock('import { Card } from "parachute";\nexport default function Clock() { return <Card title="now" />; }') : n));
    await readFrameRecord();
    expect(useFrameSourceNow().read).toMatchObject({ state: "bad", error: expect.stringContaining('"parachute"') });
    expect(currentChoice()).toEqual({ run: "built-in", why: "bad" });
    notes = [{ ...frame, content: 'import X from "component:elsewhere";\nexport default function Frame() { return <X />; }' }];
    await readFrameRecord();
    expect(useFrameSourceNow().read).toMatchObject({ state: "bad" });
  });

  it("a frame that imports nothing of the vault is still held to what a frame may import", async () => {
    notes = [{ ...frame, content: 'const fs = require("fs");\nexport default function Frame() { return null; }' }];
    await readFrameRecord();
    expect(useFrameSourceNow().read).toMatchObject({ state: "bad", error: expect.stringContaining("«fs»") });
  });

  it("a frame that imports nothing reads nothing more, and hashes as it always did", async () => {
    const plain = "export default function Frame() { return null; }";
    notes = [{ ...frame, content: plain }];
    const calls = vi.mocked(fetch).mock.calls.length;
    await readFrameRecord();
    expect(vi.mocked(fetch).mock.calls.length - calls).toBe(1);
    expect(currentReadFound()).toMatchObject({ hash: await codeHash("tsx", plain), imports: [], bar: false });
  });

  it("a read of the components that doesn't arrive isn't the frame's fault: the version allowed keeps running", async () => {
    await readFrameRecord();
    const r = currentReadFound();
    expect(await allowFrame("home", r.noteId, r.hash)).toEqual({ ok: true });
    componentsFail = true;
    await readFrameRecord();
    expect(useFrameSourceNow().read).toMatchObject({ state: "unreachable" });
    expect(currentChoice()).toMatchObject({ run: "vault", hash: r.hash });
    // and a component that really is gone is the frame's to fix
    componentsFail = false;
    notes = notes.filter((n) => n.id !== "c1");
    await readFrameRecord();
    expect(useFrameSourceNow().read).toMatchObject({ state: "bad", error: expect.stringContaining("clock") });
  });

  it("a frame too big for this device's storage isn't said to be allowed", async () => {
    await readFrameRecord();
    const r = currentReadFound();
    // (tests' localStorage is src/test-setup.ts's: its setItem, as a full browser's throws)
    const setItem = localStorage.setItem.bind(localStorage);
    const full = vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === FRAMES_KEY && v.length > 2000) throw new DOMException("full", "QuotaExceededError");
      setItem(k, v);
    });
    const res = await allowFrame("home", r.noteId, r.hash);
    full.mockRestore();
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining("storage is full") });
    expect(currentChoice()).toMatchObject({ run: "built-in", why: "ask" });
    // and allowed again under the same hash (after it stopped, say), a write that doesn't land is said too
    expect(await allowFrame("home", r.noteId, r.hash)).toEqual({ ok: true });
    const none = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const again = await allowFrame("home", r.noteId, r.hash);
    none.mockRestore();
    expect(again).toMatchObject({ ok: false, error: expect.stringContaining("storage is full") });
  });
});

function currentReadFound() { return found(); }
