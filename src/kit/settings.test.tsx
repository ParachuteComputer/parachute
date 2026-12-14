// The kit's settings record (docs/WRITE-AN-APPLET.md "Its settings"): an applet's choices live in a record of their own
// beside it, `Settings/<Name>`: fields hold the choices, the body says what they mean. Never in the applet's record,
// never in what this device keeps (useSaved). The vault here stands in for the shell's (the frame's `vault`); the same
// helper through `vaults` on a picked vault is the second store.
// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settings, useSettings } from "./settings";

type Rec = { id: string; path: string; updatedAt: string; fields: Record<string, unknown>; body: string };
/** A vault of records by path, as the frame's `vault` answers: null for a path that isn't there; a write that names an
 *  older version is refused (409), as the hub does. */
function fakeVault() {
  const recs = new Map<string, Rec>();
  let n = 0;
  const stamp = () => `2026-12-04T10:00:${String(++n).padStart(2, "0")}.000Z`;
  const v = {
    recs,
    getRecord: vi.fn(async (ref: string) => { const r = recs.get(ref) ?? [...recs.values()].find((x) => x.id === ref); return r ? { ...r } : null; }),
    createRecord: vi.fn(async (o: { path: string; body: string; fields?: Record<string, unknown> }) => {
      if (recs.has(o.path)) throw Object.assign(new Error("conflict"), { status: 409 });
      const r: Rec = { id: `id${n}`, path: o.path, updatedAt: stamp(), fields: { ...(o.fields ?? {}) }, body: o.body };
      recs.set(o.path, r); return { ...r };
    }),
    updateRecord: vi.fn(async (id: string, c: { if_updated_at?: string; body?: string; fields?: Record<string, unknown> }) => {
      const r = [...recs.values()].find((x) => x.id === id);
      if (!r) throw Object.assign(new Error("not found"), { status: 404 });
      if (c.if_updated_at !== r.updatedAt) throw Object.assign(new Error("conflict: edited elsewhere"), { status: 409 });
      const next: Rec = { ...r, updatedAt: stamp(), fields: { ...r.fields, ...(c.fields ?? {}) }, body: c.body ?? r.body };
      recs.set(r.path, next); return { ...next };
    }),
  };
  return v;
}

const saved = { get: vi.fn(() => undefined), set: vi.fn() };
let vault: ReturnType<typeof fakeVault>;
beforeEach(() => {
  vault = fakeVault();
  saved.get.mockClear(); saved.set.mockClear();
  (globalThis as unknown as { parachute: unknown }).parachute = { vault, saved, storage: { set: vi.fn(), get: vi.fn() } };
});
afterEach(() => cleanup());

const DEFAULTS = { folder: "Inbox/", chips: ["task", "book"], type: "", tag: "" };
const explain = (v: typeof DEFAULTS) => `Captures land in ${v.folder}.`;

describe("settings", () => {
  it("reads the defaults when Parachute/Settings/<Name> isn't there, and writes nothing until saved", async () => {
    const s = settings("Capture", DEFAULTS, { explain });
    expect(s.path).toBe("Parachute/Settings/Capture");
    const r = await s.read();
    expect(r).toEqual({ values: DEFAULTS, saved: false });
    expect(vault.createRecord).not.toHaveBeenCalled();
    expect(vault.updateRecord).not.toHaveBeenCalled();
    expect(vault.recs.size).toBe(0);
  });

  it("reads the choices from the record's fields, keeping a default for what it lacks or holds wrongly", async () => {
    vault.recs.set("Parachute/Settings/Capture", { id: "s1", path: "Parachute/Settings/Capture", updatedAt: "t0", fields: { folder: "Ideas/", chips: "not a list", other: 1 }, body: "" });
    const r = await settings("Capture", DEFAULTS).read();
    expect(r).toEqual({ values: { ...DEFAULTS, folder: "Ideas/" }, saved: true });
  });

  it("backwards compat: reads legacy Settings/<Name> when Parachute/Settings/<Name> is absent, updates it in place, and prefers Parachute/Settings/<Name> when both exist", async () => {
    vault.recs.set("Settings/Capture", { id: "legacy1", path: "Settings/Capture", updatedAt: "t0", fields: { folder: "Legacy/" }, body: "" });
    const s = settings("Capture", DEFAULTS, { explain });
    expect(await s.read()).toEqual({ values: { ...DEFAULTS, folder: "Legacy/" }, saved: true });
    // saving updates the existing legacy record rather than duplicating
    await s.save({ ...DEFAULTS, folder: "Legacy Updated/" });
    expect(vault.recs.get("Settings/Capture")!.fields.folder).toBe("Legacy Updated/");
    expect(vault.recs.has("Parachute/Settings/Capture")).toBe(false);
    // once Parachute/Settings/Capture exists too, it takes precedence
    vault.recs.set("Parachute/Settings/Capture", { id: "canon1", path: "Parachute/Settings/Capture", updatedAt: "t1", fields: { folder: "Canonical/" }, body: "" });
    expect(await s.read()).toEqual({ values: { ...DEFAULTS, folder: "Canonical/" }, saved: true });
  });

  it("backwards compat: falls back to creating Settings/<Name> if a legacy manifest only granted Settings/<Name>", async () => {
    const legacyOnly = {
      get: vi.fn(async (p: string) => {
        if (p.startsWith("Parachute/")) throw Object.assign(new Error("out_of_scope"), { status: 403 });
        return vault.recs.get(p) ?? null;
      }),
      create: vi.fn(async (rec: { path: string; body: string; fields: Record<string, unknown> }) => {
        if (rec.path.startsWith("Parachute/")) throw Object.assign(new Error("out_of_scope"), { status: 403 });
        return vault.createRecord(rec);
      }),
      update: vi.fn((id: string, c: { if_updated_at?: string; body: string; fields: Record<string, unknown> }) => vault.updateRecord(id, c)),
    };
    const s = settings("Capture", DEFAULTS, { explain, store: legacyOnly });
    expect(await s.read()).toEqual({ values: DEFAULTS, saved: false });
    await s.save({ ...DEFAULTS, folder: "Ideas/" });
    expect(vault.recs.get("Settings/Capture")!.fields.folder).toBe("Ideas/");
  });

  it("backwards compat: migrates legacy Settings/<Name> to Parachute/Settings/<Name> on save when legacy path is read-only", async () => {
    vault.recs.set("Settings/Capture", { id: "legacy1", path: "Settings/Capture", updatedAt: "t0", fields: { folder: "Legacy/", tag: "old" }, body: "" });
    const scoped = {
      get: vi.fn(async (p: string) => vault.recs.get(p) ?? null),
      create: vi.fn(async (rec: { path: string; body: string; fields: Record<string, unknown> }) => {
        if (rec.path !== "Parachute/Settings/Capture") throw Object.assign(new Error("out_of_scope"), { status: 403 });
        return vault.createRecord(rec);
      }),
      update: vi.fn(async (id: string, c: { if_updated_at?: string; body: string; fields: Record<string, unknown> }) => {
        const hit = [...vault.recs.values()].find((r) => r.id === id);
        if (!hit || hit.path !== "Parachute/Settings/Capture") throw Object.assign(new Error("out_of_scope"), { status: 403 });
        return vault.updateRecord(id, c);
      }),
    };
    const s = settings("Capture", DEFAULTS, { explain, store: scoped });
    expect(await s.read()).toEqual({ values: { ...DEFAULTS, folder: "Legacy/", tag: "old" }, saved: true });
    await s.save({ ...DEFAULTS, folder: "Migrated/", tag: "old" });
    expect(vault.recs.get("Parachute/Settings/Capture")!.fields).toMatchObject({ folder: "Migrated/", tag: "old" });
    expect(await s.read()).toEqual({ values: { ...DEFAULTS, folder: "Migrated/", tag: "old" }, saved: true });
  });

  it("saves the choices in fields and what they mean in the body, as a new record under Parachute/Settings/<Name> the first time", async () => {
    const s = settings("Capture", DEFAULTS, { explain });
    await s.save({ ...DEFAULTS, folder: "Ideas/" });
    const r = vault.recs.get("Parachute/Settings/Capture")!;
    expect(r.fields).toEqual({ ...DEFAULTS, folder: "Ideas/" });
    expect(r.body).toContain("Captures land in Ideas/.");
    // a plain body for people and their AI: says what the record is and where it is changed
    expect(r.body).toMatch(/Capture/);
  });

  it("an update names the version it read just before writing (if_updated_at): one changed since the screen read it is read again, and the save is the last word", async () => {
    const s = settings("Capture", DEFAULTS, { explain });
    await s.save({ ...DEFAULTS, folder: "Ideas/" });
    const was = vault.recs.get("Parachute/Settings/Capture")!;
    await s.save({ ...DEFAULTS, folder: "Later/" });
    expect(vault.updateRecord).toHaveBeenCalledWith(was.id, expect.objectContaining({ if_updated_at: was.updatedAt, fields: expect.objectContaining({ folder: "Later/" }) }));
    // someone (an AI, another device) changes it; the next save reads it again and names the newer version
    const now = vault.recs.get("Parachute/Settings/Capture")!;
    vault.recs.set(now.path, { ...now, updatedAt: "2026-12-04T11:00:00.000Z", fields: { ...now.fields, tag: "from-ai" } });
    await s.save({ ...DEFAULTS, folder: "Elsewhere/" });
    const last = vault.updateRecord.mock.calls.at(-1)!;
    expect(last[1].if_updated_at).toBe("2026-12-04T11:00:00.000Z");
    expect(vault.recs.get("Parachute/Settings/Capture")!.fields.folder).toBe("Elsewhere/");
  });

  it("never keeps choices on the device (useSaved, storage) nor writes the applet's own record", async () => {
    const s = settings("Capture", DEFAULTS, { explain });
    await s.read();
    await s.save({ ...DEFAULTS, tag: "x" });
    expect(saved.set).not.toHaveBeenCalled();
    const paths = [...vault.createRecord.mock.calls.map((c) => c[0].path), ...vault.updateRecord.mock.calls.map((c) => [...vault.recs.values()].find((r) => r.id === c[0])?.path)];
    expect(paths.every((p) => p === "Parachute/Settings/Capture")).toBe(true);
  });

  it("a name that isn't one record's (a slash, nothing) is refused", () => {
    expect(() => settings("Capture/x", DEFAULTS)).toThrow();
    expect(() => settings("", DEFAULTS)).toThrow();
  });

  it("works through any store: vaults on a picked vault", async () => {
    const made: unknown[] = [];
    const vaults = {
      query: vi.fn(async () => ({ records: [], more: false })),
      get: vi.fn(),
      create: vi.fn(async (key: string, rec: { path: string; body: string; fields: Record<string, unknown> }) => { made.push([key, rec]); return { id: "v1", path: rec.path, updatedAt: "t1", fields: rec.fields, body: rec.body }; }),
      update: vi.fn(),
    };
    (globalThis as unknown as { parachute: Record<string, unknown> }).parachute.vaults = vaults;
    const s = settings("Capture", DEFAULTS, { explain, store: settings.vaults("kitchen") });
    expect(await s.read()).toEqual({ values: DEFAULTS, saved: false });
    await s.save({ ...DEFAULTS, folder: "Ideas/" });
    // through vaults the record is the legacy Settings/<name>: vaults keeps no applet's Parachute/Settings/<Name> (T-625)
    expect(made).toEqual([["kitchen", expect.objectContaining({ path: "Settings/Capture", fields: { ...DEFAULTS, folder: "Ideas/" } })]]);
    expect(vault.createRecord).not.toHaveBeenCalled();
  });
});

describe("useSettings", () => {
  function Form() {
    const [v, save, s] = useSettings("Capture", DEFAULTS, { explain });
    const [said, setSaid] = React.useState("");
    return <div>
      <p>{s.ready ? `folder ${v.folder}` : "reading"}</p>
      <button onClick={() => save({ ...v, folder: "Ideas/" }).then(() => setSaid("kept"), (e: Error) => setSaid(`refused: ${e.message}`))}>save</button>
      <p>{said}</p>
    </div>;
  }
  it("a read still under way when the person saves doesn't put the old choices back", async () => {
    vault.recs.set("Parachute/Settings/Capture", { id: "s1", path: "Parachute/Settings/Capture", updatedAt: "t0", fields: { folder: "Later/" }, body: "" });
    let fresh: (() => void) | null = null;
    (globalThis as unknown as { parachute: Record<string, unknown> }).parachute.onFresh = (cb: () => void) => { fresh = cb; return () => { fresh = null; }; };
    render(<Form />);
    await screen.findByText("folder Later/");
    // the app says a kept read was stale: a read again starts, and is slow
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => { release = r; });
    const real = vault.getRecord.getMockImplementation()!;
    vault.getRecord.mockImplementationOnce(async (ref: string) => { const r = await real(ref); await slow; return r; });
    await act(async () => { fresh!(); });
    await act(async () => { screen.getByText("save").click(); });
    await screen.findByText("kept");
    await act(async () => { release(); await slow; });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText("folder Ideas/")).toBeTruthy();
  });
  it("after a first read that failed, a save changes nothing (it would put the defaults over the person's choices)", async () => {
    vault.recs.set("Parachute/Settings/Capture", { id: "s1", path: "Parachute/Settings/Capture", updatedAt: "t0", fields: { folder: "Later/", tag: "mine" }, body: "" });
    vault.getRecord.mockRejectedValueOnce(new Error("offline"));
    render(<Form />);
    await screen.findByText("folder Inbox/");
    await act(async () => { screen.getByText("save").click(); });
    await screen.findByText(/^refused: /);
    expect(vault.recs.get("Parachute/Settings/Capture")!.fields).toEqual({ folder: "Later/", tag: "mine" });
    expect(vault.updateRecord).not.toHaveBeenCalled();
    // and it reads again, so the person's choices show
    await screen.findByText("folder Later/");
  });

  it("reads again when the app says a kept read was stale (onFresh): a record saved elsewhere shows", async () => {
    let fresh: (() => void) | null = null;
    (globalThis as unknown as { parachute: Record<string, unknown> }).parachute.onFresh = (cb: () => void) => { fresh = cb; return () => { fresh = null; }; };
    function Line() { const [v, , s] = useSettings("Capture", DEFAULTS); return <p>{s.ready ? `folder ${v.folder}` : "reading"}</p>; }
    render(<Line />);
    await screen.findByText("folder Inbox/");
    // the app answered from what it kept; the hub has it now
    vault.recs.set("Parachute/Settings/Capture", { id: "s1", path: "Parachute/Settings/Capture", updatedAt: "t0", fields: { folder: "Ideas/" }, body: "" });
    expect(fresh).toBeTruthy();
    await act(async () => { fresh!(); });
    await screen.findByText("folder Ideas/");
  });

  function Shows() {
    const [v, save, s] = useSettings("Capture", DEFAULTS, { explain });
    return <div>
      <p>{s.ready ? `folder ${v.folder} ${s.saved ? "saved" : "default"}` : "reading"}</p>
      <button onClick={() => void save({ ...v, folder: "Ideas/" })}>save</button>
    </div>;
  }
  it("starts on the defaults, shows the record's choices once read, and a save shows at once and lands in the record", async () => {
    vault.recs.set("Parachute/Settings/Capture", { id: "s1", path: "Parachute/Settings/Capture", updatedAt: "t0", fields: { folder: "Later/" }, body: "" });
    render(<Shows />);
    await screen.findByText("folder Later/ saved");
    await act(async () => { screen.getByText("save").click(); });
    await screen.findByText("folder Ideas/ saved");
    await waitFor(() => expect(vault.recs.get("Parachute/Settings/Capture")!.fields.folder).toBe("Ideas/"));
    expect(saved.set).not.toHaveBeenCalled();
  });
});

// Written the first time (T-734): an applet's settings record shows in the person's vault from its first run, with the
// choices it starts with, but only where that asks no one: a vault of the person's own this device may write, which
// the app tells the kit through `vault.mayKeepSettings` (views/AppletScreen.tsx quietWrite). Never elsewhere.
describe("useSettings, the first time an applet runs", () => {
  const STARTS = { ...DEFAULTS, chips: ["task", "book", "film"] };
  function First({ initialSave }: { initialSave?: typeof DEFAULTS | (() => typeof DEFAULTS) | false }) {
    const [v, , s] = useSettings("Capture", DEFAULTS, { explain, ...(initialSave !== undefined ? { initialSave } : {}) });
    return <p>{s.ready ? `${v.chips.join(",")} ${s.saved ? "saved" : "default"}` : "reading"}</p>;
  }
  const may = (answer: boolean | "throws") => { (vault as unknown as { mayKeepSettings: () => Promise<boolean> }).mayKeepSettings = vi.fn(async () => { if (answer === "throws") throw new Error("no"); return answer; }); };
  it("in a vault that takes it quietly: written with what it starts with (initialSave), and shown as saved", async () => {
    may(true);
    render(<First initialSave={() => STARTS} />);
    await screen.findByText("task,book,film saved");
    expect(vault.recs.get("Parachute/Settings/Capture")!.fields).toEqual(STARTS);
    expect(vault.recs.get("Parachute/Settings/Capture")!.body).toMatch(/^# Capture settings\n\nCaptures land in Inbox\/\./);
  });
  it("with no initialSave: written with the defaults", async () => {
    may(true);
    render(<First />);
    await screen.findByText("task,book saved");
    expect(vault.recs.get("Parachute/Settings/Capture")!.fields).toEqual(DEFAULTS);
  });
  it("in a vault that isn't the person's, or one this device may only read (mayKeepSettings says no): nothing written", async () => {
    for (const answer of [false, "throws"] as const) {
      cleanup(); may(answer);
      render(<First initialSave={() => STARTS} />);
      await screen.findByText("task,book default");
      await new Promise((r) => setTimeout(r, 20));
      expect(vault.createRecord).not.toHaveBeenCalled();
    }
  });
  it("a save of the person's that lands first stands: the first write never writes over a record", async () => {
    may(true);
    // the person's own save reaches the vault while the first write is on its way
    const create = vault.createRecord.getMockImplementation()!;
    vault.createRecord.mockImplementationOnce(async (o) => {
      vault.recs.set(o.path, { id: "mine", path: o.path, updatedAt: "t0", fields: { chips: ["mine"] }, body: "" });
      return create(o);
    });
    render(<First initialSave={() => STARTS} />);
    await vi.waitFor(() => expect(vault.createRecord).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(vault.recs.get("Parachute/Settings/Capture")!.fields).toEqual({ chips: ["mine"] });
    expect(vault.updateRecord).not.toHaveBeenCalled();
  });
  it("in an older app (no mayKeepSettings), with initialSave false, or when the record is there: nothing written", async () => {
    render(<First initialSave={() => STARTS} />);
    await screen.findByText("task,book default");
    cleanup(); may(true);
    render(<First initialSave={false} />);
    await screen.findByText("task,book default");
    cleanup();
    vault.recs.set("Parachute/Settings/Capture", { id: "s1", path: "Parachute/Settings/Capture", updatedAt: "t0", fields: { chips: ["mine"] }, body: "" });
    render(<First initialSave={() => STARTS} />);
    await screen.findByText("mine saved");
    await new Promise((r) => setTimeout(r, 20));
    expect(vault.createRecord).not.toHaveBeenCalled();
    expect(vault.updateRecord).not.toHaveBeenCalled();
  });
});
