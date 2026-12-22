// The editor with a note's offline edit still waiting, a note moved meanwhile, and files that can't go: nothing of the
// person's is lost, and nobody else's change is written over unseen. The real screen, vault client, outbox and its
// sender, against a made-up record door that keeps versions and refuses a stale write, as core does.
// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import NoteEdit from "./NoteEdit";
import { dropClient } from "../vault/client";
import { draftsFor, forgetDrafts, RETURN_DRAFT_PREFIX } from "../vault/drafts";
import { DRAFT_RETURN } from "../vault/writeAsk";
import { forgetDoors } from "../vault/records";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";
import { outboxSender, queueWrite, stopOutbox } from "../vault/outbox";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "../vault/outbox/store";

const revOf = (body: string) => createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);
const REC = { issuer: "https://hub.example", vault: "journal", url: "https://hub.example/vault/journal", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c",
  accessToken: "tok", refreshToken: "ref", scope: "vault:journal:read vault:journal:write", addedAt: "2026-12-01T00:00:00.000Z" };
const ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const at = (n: number) => `2026-12-01T10:${String(n).padStart(2, "0")}:00.000Z`;

type Row = { id: string; path: string; body: string; fields: Record<string, unknown>; tags: string[]; types: string[]; createdAt: string; updatedAt: string };
/** The record door. `down`: no answer. `mute`: refusals don't say the body's revision. */
function makeHub() {
  let clock = 1;
  const row: Row = { id: ID, path: "Garden/Plan", body: "Beans first.", fields: { status: "open" }, tags: [], types: ["plan"], createdAt: at(1), updatedAt: at(1) };
  const hub = { row, made: [] as Row[], patches: [] as Record<string, unknown>[], down: false, mute: false, failGets: false, attached: [] as string[], onAttach: () => {}, types: Promise.resolve(),
    /** Someone else's write. */
    write(change: Partial<Row>) { Object.assign(row, change, { updatedAt: at(++clock) }); } };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url), method = (init?.method ?? "GET").toUpperCase(), p = url.pathname;
    if (hub.down) throw new TypeError("Failed to fetch");
    if (p.endsWith("/api/storage/upload")) return json(201, { path: "files/one.png", size: 3, mimeType: "image/png" });
    if (p.endsWith("/attachments")) {
      if (method !== "POST") return json(200, []);
      hub.attached.push(p); row.updatedAt = at(++clock); hub.onAttach();
      return json(201, { id: "att", path: "files/one.png", mimeType: "image/png" });
    }
    if (p.endsWith("/api/records") && method === "POST") {
      const b = JSON.parse(String(init?.body)) as Partial<Row>;
      const made: Row = { id: ID, path: "", body: "", fields: {}, tags: [], types: [], createdAt: at(1), updatedAt: at(1), ...b };
      hub.made.push(made);
      return json(201, made);
    }
    if (p.endsWith("/api/records")) return hub.failGets ? json(500, { error: "trouble" }) : json(200, url.searchParams.get("id") === ID ? [row] : []);
    if (p.endsWith(`/api/records/${ID}`) && method === "GET") return hub.failGets ? json(500, { error: "trouble" }) : json(200, row);
    if (p.endsWith(`/api/records/${ID}`) && method === "PATCH") {
      const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
      hub.patches.push(b);
      if ((b.if_updated_at !== undefined && b.if_updated_at !== row.updatedAt) || (b.if_body_rev !== undefined && b.if_body_rev !== revOf(row.body))) {
        return json(409, { error: "conflict", message: "changed", current_updated_at: row.updatedAt, expected_updated_at: b.if_updated_at, ...(hub.mute ? {} : { current_body_rev: revOf(row.body) }) });
      }
      hub.write({ ...(typeof b.body === "string" ? { body: b.body } : {}), fields: { ...row.fields, ...(b.fields as object | undefined) } });
      return json(200, row);
    }
    if (/\/(types|tags)\b/.test(p)) await hub.types;
    return json(404, { error: "not_found" });
  }) as typeof fetch);
  // (the client sends a file's bytes by XMLHttpRequest)
  vi.stubGlobal("XMLHttpRequest", class {
    upload = {}; status = 0; statusText = ""; responseText = ""; onload: (() => void) | null = null; onerror: (() => void) | null = null;
    open() {} setRequestHeader() {} abort() {} addEventListener() {} getResponseHeader() { return "application/json"; } getAllResponseHeaders() { return ""; }
    send() { setTimeout(() => { this.status = 201; this.responseText = JSON.stringify({ path: "files/one.txt", size: 3, mimeType: "text/plain" }); this.onload?.(); }, 0); }
  });
  return hub;
}

function App() {
  const { key } = useLocation();
  return (
    <Routes>
      <Route path="/v/:vault/new" element={<NoteEdit key={key} />} />
      <Route path="/v/:vault/n/:id/edit" element={<NoteEdit key={key} />} />
      <Route path="/v/:vault/n/:id" element={<p>The note</p>} />
    </Routes>
  );
}
const go = (to: string) => render(<MemoryRouter initialEntries={[to]}><App /></MemoryRouter>);
const openNote = async () => { go(`/v/journal/n/${ID}/edit`); return await screen.findByLabelText("The note's words") as HTMLTextAreaElement; };
/** (the note was read before the connection went: here, the hub answers just for the open) */
const openNoteKept = async () => { hub.down = false; const box = await openNote(); await screen.findByLabelText("status"); hub.down = true; return box; };
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const pick = (...files: File[]) => fireEvent.change(screen.getByLabelText("Choose photo or file to attach"), { target: { files } });

let store: OutboxStore, rec: ReturnType<typeof saveVault>, hub: ReturnType<typeof makeHub>;
/** An edit made offline earlier, on the note as it was at first. */
const queueEdit = (body: string, fields: Record<string, unknown> = { status: "done" }) =>
  queueWrite(rec, { kind: "shell", name: "Parachute" }, { kind: "change", record: ID, payload: { path: "Garden/Plan", body, fields, base: { updatedAt: at(1), bodyRev: revOf("Beans first.") } } });
const offline = (is: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(!is);

beforeEach(async () => {
  stopOutbox(); localStorage.clear(); sessionStorage.clear(); forgetDoors();
  store = createOutboxStore(memoryBackend());
  await store.ready();
  setDeviceOutbox(store);
  rec = saveVault(REC); dropClient(rec.key); setWhose(rec, "mine");
  hub = makeHub();
});
afterEach(async () => { await outboxSender().settled(); stopOutbox(); cleanup(); setDeviceOutbox(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); forgetDoors(); });

describe("a note opened with an offline edit still waiting", () => {
  /** Queued while the hub is away, and still waiting (its own turn later) when it is back. */
  async function waiting(body = "Beans first. Mine.") {
    hub.down = true;
    const item = await queueEdit(body);
    await outboxSender().settled();
    hub.down = false;
    return item;
  }

  it("shows its words and fields, and a save is judged against the version it was written on: someone else's change since is never written over", async () => {
    await waiting();
    hub.write({ body: "Peas, by someone else." });
    // (the sender held off: this is the editor's own save)
    stopOutbox();
    const box = await openNote();
    expect(box.value).toBe("Beans first. Mine.");
    expect((await screen.findByLabelText("status") as HTMLInputElement).value).toBe("done");
    type(box, "Beans first. Mine, more.");
    save();
    await screen.findByText(/This note changed since you opened it/);
    expect(hub.patches[0]).toMatchObject({ body: "Beans first. Mine, more.", fields: { status: "done" }, if_updated_at: at(1), if_body_rev: revOf("Beans first.") });
    expect(hub.row.body).toBe("Peas, by someone else.");
    // Keep mine: the words, and the offline edit's fields with them
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await screen.findByText("The note");
    expect(hub.row).toMatchObject({ body: "Beans first. Mine, more.", fields: { status: "done" } });
    expect(store.all()).toEqual([]);
  });

  it("a save takes the waiting edit's place: nothing goes after it, over it or beside it", async () => {
    await waiting();
    const box = await openNote();
    type(box, "Beans first. Mine, more.");
    save();
    await screen.findByText("The note");
    await outboxSender().sendNow();
    expect(hub.row).toMatchObject({ body: "Beans first. Mine, more.", fields: { status: "done" } });
    expect(hub.made).toEqual([]);
    expect(store.all().filter((i) => i.state !== "done")).toEqual([]);
  });

  it.each([[50, "finishes soon"], [60_000, "goes on and on"]])("saved while a send is under way that %i ms later %s: the save waits a moment for it, never for good", async (ms) => {
    await waiting();
    stopOutbox();
    const box = await openNote();
    await screen.findByLabelText("status");
    let end = () => {};
    const sending = store.backend.exclusive(() => new Promise<void>((ok) => { end = ok; setTimeout(ok, ms); }));
    type(box, "Beans first. Mine, more.");
    save();
    await new Promise((ok) => setTimeout(ok, 20));
    expect(hub.patches).toEqual([]);
    // (nothing typed while it saves can be left behind)
    expect([box.readOnly, (screen.getByLabelText("status") as HTMLInputElement).disabled]).toEqual([true, true]);
    await screen.findByText("The note", {}, { timeout: 4500 });
    expect(hub.row.body).toBe("Beans first. Mine, more.");
    end(); await sending;
    await outboxSender().sendNow();
    expect(hub.patches).toHaveLength(1);
    expect(hub.made).toEqual([]);
  }, 10_000);

  it("the edit reaching the vault while the note is open isn't a change by someone else", async () => {
    await waiting();
    const box = await openNote();
    await screen.findByLabelText("status");
    await outboxSender().sendNow();
    expect(hub.row.body).toBe("Beans first. Mine.");
    type(box, "Beans first. Mine, more.");
    save();
    await screen.findByText("The note");
    expect(hub.row).toMatchObject({ body: "Beans first. Mine, more.", fields: { status: "done" } });
    expect(hub.made).toEqual([]);
  });

  it.each([false, true])("nor is one that reached it between two visits, for the draft begun from it; a change after it (%s) still is", async (since) => {
    await waiting();
    stopOutbox();
    type(await openNote(), "Beans first. Mine, drafted.");
    cleanup();
    await outboxSender().sendNow();
    expect(hub.row.body).toBe("Beans first. Mine.");
    if (since) hub.write({ body: "Peas, by someone else." });
    const box = await openNote();
    expect(box.value).toBe("Beans first. Mine, drafted.");
    save();
    if (since) { await screen.findByText(/This note changed since you opened it/); expect(hub.row.body).toBe("Peas, by someone else."); }
    else { await screen.findByText("The note"); expect(hub.row.body).toBe("Beans first. Mine, drafted."); }
    expect(hub.made).toEqual([]);
  });

  it.each([false, true])("edited again offline, it is the last words that go, on the version the first were written on (the first sent meanwhile: %s)", async (sent) => {
    await waiting();
    if (!sent) stopOutbox();
    const box = await openNote();
    if (sent) { await outboxSender().sendNow(); expect(hub.row.body).toBe("Beans first. Mine."); }
    const away = offline(true);
    hub.down = true;
    type(box, "Beans first. Mine, twice.");
    save();
    await screen.findByText("The note");
    expect(store.all().filter((i) => i.state !== "done")).toHaveLength(1);
    await outboxSender().settled();
    hub.down = false; away.mockReturnValue(true);
    await outboxSender().sendNow();
    expect(hub.row).toMatchObject({ body: "Beans first. Mine, twice.", fields: { status: "done" } });
    expect(hub.made).toEqual([]);
  });

  it("Discard draft goes back to the edit that waits, not to the vault's older words", async () => {
    await waiting();
    const box = await openNote();
    type(box, "Something else");
    cleanup();
    const again = await openNote();
    fireEvent.click(await screen.findByRole("button", { name: "Discard draft" }));
    expect(again.value).toBe("Beans first. Mine.");
  });
});

describe("offline edits the editor wasn't begun from, or that changed since", () => {
  const from = (subject: Parameters<typeof queueWrite>[1]) => (payload: Record<string, unknown>) => queueWrite(rec, subject,
    { kind: "change", record: ID, payload: { path: "Garden/Plan", base: { updatedAt: at(1), bodyRev: revOf("Beans first.") }, ...payload } });
  const applet = from({ kind: "applet", subject: "journal|x", name: "Vault", create: [""], update: [""] }), shell = from({ kind: "shell", name: "Parachute" });

  it("a kept draft saved while a newer offline edit waits: that edit stays waiting, and Discard draft goes back to it", async () => {
    type(await openNote(), "Drafted");
    cleanup();
    stopOutbox();
    const other = await applet({ body: "Edited in Vault", fields: { status: "done" } });
    stopOutbox();
    let box = await openNote();
    expect(box.value).toBe("Drafted");
    fireEvent.click(await screen.findByRole("button", { name: "Discard draft" }));
    expect(box.value).toBe("Edited in Vault");
    await waitFor(() => expect((screen.getByLabelText("status") as HTMLInputElement).value).toBe("done"));
    type(box, "Drafted again");
    cleanup();
    localStorage.setItem(`parachute.editor-draft.v1:journal:${ID}`, JSON.stringify({ into: "journal", text: "Drafted", base: at(1), baseRev: revOf("Beans first.") }));
    box = await openNote();
    expect(box.value).toBe("Drafted");
    save();
    await screen.findByText("The note");
    expect(hub.row.body).toBe("Drafted");
    expect(store.get(other.id)?.payload.body).toBe("Edited in Vault");
  });

  it.each([false, true])("a field changed elsewhere on the waiting edit while the note is open still goes (the note changed by someone else too: %s)", async (theirs) => {
    offline(true); hub.down = true;
    const item = await queueEdit("Beans first. Mine.", { status: "open" });
    stopOutbox();
    const box = await openNoteKept();
    await store.put({ ...store.get(item.id)!, payload: { ...item.payload, fields: { status: "done" } } });
    type(box, "Beans first. Mine, more.");
    save();
    await screen.findByText("The note");
    stopOutbox();
    hub.down = false;
    if (theirs) hub.write({ body: "Peas, by someone else." });
    await outboxSender().sendNow();
    expect(hub.row.fields).toEqual(theirs ? { status: "open" } : { status: "done" });
    // (and the words keep the version they were written on: someone else's are not written over)
    expect(hub.row.body).toBe(theirs ? "Peas, by someone else." : "Beans first. Mine, more.");
    expect(hub.made).toMatchObject(theirs ? [{ body: "Beans first. Mine, more." }] : []);
    expect(store.all().filter((i) => i.state === "waiting")).toEqual([]);
  });

  it("a draft that only says what the vault holds gives way to an offline edit made since", async () => {
    const box = await openNote();
    type(box, "Beans first.x"); type(box, "Beans first.");
    cleanup();
    await applet({ body: "Edited in Vault" });
    stopOutbox();
    expect((await openNote()).value).toBe("Edited in Vault");
  });

  it("a draft begun from an offline edit that took newer words before it was sent isn't saved over them unseen", async () => {
    offline(true); hub.down = true;
    await shell({ body: "One" });
    await outboxSender().settled(); stopOutbox();
    hub.down = false;
    type(await openNote(), "One, drafted");
    cleanup();
    await shell({ body: "One two" });
    vi.restoreAllMocks();
    await outboxSender().sendNow();
    expect(hub.row.body).toBe("One two");
    await openNote();
    save();
    await screen.findByText(/This note changed since you opened it/);
    expect(hub.row.body).toBe("One two");
  });

  it("a draft saved offline while the app's own earlier edit waits never takes its place, however often it is edited again", async () => {
    type(await openNote(), "Mine");
    cleanup();
    offline(true); hub.down = true;
    await queueEdit("Other tab's");
    await outboxSender().settled(); stopOutbox();
    const saveOffline = async (from: string, words?: string) => {
      hub.down = false;
      const box = await openNote();
      expect(box.value).toBe(from);
      hub.down = true;
      if (words) type(box, words);
      save();
      await screen.findByText("The note");
      cleanup(); stopOutbox();
    };
    await saveOffline("Mine");
    await saveOffline("Mine", "Mine, again");
    vi.restoreAllMocks(); hub.down = false;
    await outboxSender().sendNow(); await outboxSender().sendNow();
    expect(hub.row.body).toBe("Other tab's");
    expect(hub.made.map((m) => m.body)).toEqual(["Mine, again"]);
  });

  it("one of two offline edits sent, then edited offline again: no copy beside the note", async () => {
    offline(true); hub.down = true;
    const a = await applet({ body: "One" });
    await queueEdit("One two", {});
    await outboxSender().settled(); stopOutbox();
    hub.down = false;
    const box = await openNote();
    expect(box.value).toBe("One two");
    hub.write({ body: "One" });
    await store.put({ ...store.get(a.id)!, state: "done", result: { id: ID } });
    hub.down = true;
    type(box, "One two three");
    save();
    await screen.findByText("The note");
    await outboxSender().settled();
    vi.restoreAllMocks(); hub.down = false;
    await outboxSender().sendNow();
    expect(hub.row.body).toBe("One two three");
    expect(hub.made).toEqual([]);
  });

  it("the waiting edit given newer words elsewhere and sent while the note is open: an offline save goes beside them, not over", async () => {
    offline(true); hub.down = true;
    const a = await shell({ body: "One" });
    await outboxSender().settled(); stopOutbox();
    hub.down = false;
    const box = await openNote();
    hub.write({ body: "One, other tab's" });
    await store.put({ ...store.get(a.id)!, state: "done", payload: { ...a.payload, body: "One, other tab's" }, result: { id: ID } });
    hub.down = true;
    type(box, "One, mine");
    save();
    await screen.findByText("The note");
    await outboxSender().settled();
    vi.restoreAllMocks(); hub.down = false;
    await outboxSender().sendNow();
    expect(hub.row.body).toBe("One, other tab's");
    expect(hub.made).toMatchObject([{ body: "One, mine" }]);
  });

  it("a field someone set back after the waiting edit reached the vault is their change", async () => {
    hub.down = true;
    await shell({ body: "Mine", fields: { status: "done" } });
    await outboxSender().settled();
    hub.down = false; stopOutbox();
    const box = await openNote();
    await screen.findByLabelText("status");
    await outboxSender().sendNow();
    expect(hub.row).toMatchObject({ body: "Mine", fields: { status: "done" } });
    hub.write({ fields: { status: "open" } });
    type(box, "Mine, more");
    save();
    await screen.findByText(/This note changed since you opened it/);
    expect(hub.row).toMatchObject({ body: "Mine", fields: { status: "open" } });
  });

  it("a field changed in another tab, sent with the waiting edit while the note is open, isn't put back", async () => {
    hub.down = true;
    const a = await shell({ body: "Mine", fields: { status: "draft" } });
    await outboxSender().settled();
    hub.down = false; stopOutbox();
    const box = await openNote();
    await screen.findByLabelText("status");
    await store.put({ ...store.get(a.id)!, payload: { ...a.payload, fields: { status: "done" } } });
    await outboxSender().sendNow();
    expect(hub.row).toMatchObject({ body: "Mine", fields: { status: "done" } });
    type(box, "Mine, more");
    save();
    await screen.findByText(/This note changed since you opened it/);
    expect(hub.row).toMatchObject({ body: "Mine", fields: { status: "done" } });
  });

  it("a field change folded into the waiting edit while the note is open: saving the words alone sends it on, never the older value", async () => {
    hub.down = true;
    await shell({ body: "Mine", fields: { status: "draft" } });
    await outboxSender().settled();
    hub.down = false; stopOutbox();
    const box = await openNote();
    await screen.findByLabelText("status");
    // (set elsewhere on this device, waiting too: the sender lays it on the first)
    hub.down = true;
    await shell({ fields: { status: "done" } });
    await outboxSender().settled();
    expect(store.all().filter((i) => i.state === "waiting")).toMatchObject([{ payload: { body: "Mine", fields: { status: "done" } } }]);
    hub.down = false; stopOutbox();
    type(box, "Mine, more");
    save();
    await screen.findByText("The note");
    await outboxSender().sendNow();
    expect(hub.row).toMatchObject({ body: "Mine, more", fields: { status: "done" } });
  });

  it.each([["the words put back", { body: "Beans first." }, false], ["a field changed, for a draft kept between two visits", { fields: { status: "stopped" } }, true]])("after the waiting edit reached the vault, %s by someone else is their change", async (_, change, leave) => {
    hub.down = true; await shell({ body: "Mine", fields: { status: "done" } }); await outboxSender().settled(); hub.down = false; stopOutbox();
    type(await openNote(), "Mine, more");
    if (leave) cleanup();
    await outboxSender().sendNow(); hub.write(change);
    if (leave) await openNote();
    save();
    await screen.findByText(/This note changed since you opened it/);
  });

  it("an edit made in another tab since, waiting on its own, keeps its field and its words", async () => {
    offline(true); hub.down = true;
    const a = await shell({ body: "Mine", fields: { status: "draft" } });
    await outboxSender().settled(); stopOutbox();
    await store.put({ ...store.get(a.id)!, state: "needs-sign-in" });
    hub.down = false;
    const box = await openNote();
    hub.down = true;
    await shell({ body: "Other tab's", fields: { status: "done" } });
    stopOutbox();
    type(box, "Mine, more");
    save();
    await screen.findByText("The note");
    await outboxSender().settled();
    vi.restoreAllMocks(); hub.down = false;
    for (const i of store.all()) if (i.state === "needs-sign-in") await store.put({ ...i, state: "waiting" });
    await outboxSender().sendNow(); await outboxSender().sendNow();
    expect(hub.row).toMatchObject({ body: "Other tab's", fields: { status: "done" } });
    expect(hub.made).toMatchObject([{ body: "Mine, more" }]);
  });

  it("a field someone changed before the note was opened here is no clash with the words of the waiting edit", async () => {
    hub.down = true;
    await queueEdit("Beans first. Mine.", {});
    await outboxSender().settled(); stopOutbox();
    hub.down = false;
    hub.write({ fields: { status: "stopped" } });
    type(await openNote(), "Beans first. Mine, more.");
    save();
    await screen.findByText("The note");
    expect(hub.row).toMatchObject({ body: "Beans first. Mine, more.", fields: { status: "stopped" } });
  });

  it("a draft begun from an offline edit of a field alone is saved once that edit has been sent", async () => {
    hub.down = true;
    await shell({ fields: { status: "done" } });
    await outboxSender().settled(); stopOutbox();
    hub.down = false;
    type(await openNote(), "Drafted");
    cleanup();
    await outboxSender().sendNow();
    expect(hub.row.fields).toEqual({ status: "done" });
    await openNote();
    save();
    await screen.findByText("The note");
    expect(hub.row).toMatchObject({ body: "Drafted", fields: { status: "done" } });
  });

  it("a draft's field values wait for the fields' kinds, and are never dropped by an early Save", async () => {
    localStorage.setItem(`parachute.editor-draft.v1:journal:${ID}`, JSON.stringify({ into: "journal", text: "Beans first.", base: at(1), values: { status: "done" } }));
    let answer = () => {};
    hub.types = new Promise<void>((ok) => { answer = ok; });
    await openNote();
    const button = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    answer();
    await screen.findByLabelText("status");
    expect(button.disabled).toBe(false);
    save();
    await screen.findByText("The note");
    expect(hub.row.fields).toEqual({ status: "done" });
  });

  it("a draft's value for a field the note doesn't hold, its type unreadable: Save says so and keeps the draft, never drops the value", async () => {
    const key = `parachute.editor-draft.v1:journal:${ID}`;
    localStorage.setItem(key, JSON.stringify({ into: "journal", text: "Beans first. More.", base: at(1), values: { priority: "high" } }));
    await openNote();
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    save();
    expect(await screen.findByText(/Your draft sets priority/)).toBeTruthy();
    expect(hub.patches).toEqual([]);
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ values: { priority: "high" } });
  });

  it("two offline edits sent as one while the note is open, then edited offline again: no copy beside the note", async () => {
    offline(true); hub.down = true;
    await queueEdit("Beans first. One.");
    await queueEdit("Beans first. One. Two.");
    await outboxSender().settled();
    stopOutbox();
    vi.restoreAllMocks(); hub.down = false;
    const box = await openNote();
    expect(box.value).toBe("Beans first. One. Two.");
    await outboxSender().sendNow();
    expect(hub.row.body).toBe("Beans first. One. Two.");
    const away = offline(true); hub.down = true;
    type(box, "Beans first. One. Two. Three.");
    save();
    await screen.findByText("The note");
    await outboxSender().settled();
    hub.down = false; away.mockReturnValue(true);
    await outboxSender().sendNow();
    expect(hub.row.body).toBe("Beans first. One. Two. Three.");
    expect(hub.made).toEqual([]);
  });

  it("an offline edit of a field alone, sent while the note is open, isn't someone else's change", async () => {
    hub.down = true;
    await applet({ fields: { status: "done" } });
    await outboxSender().settled();
    stopOutbox();
    hub.down = false;
    const box = await openNote();
    await screen.findByLabelText("status");
    hub.write({ fields: { status: "done" } });
    type(box, "Beans, then peas.");
    save();
    await screen.findByText("The note");
    expect(hub.row).toMatchObject({ body: "Beans, then peas.", fields: { status: "done" } });
  });
});

describe("what a save replaces", () => {
  const draft = (d: Record<string, unknown>) => localStorage.setItem(`parachute.editor-draft.v1:journal:${ID}`, JSON.stringify({ into: "journal", ...d }));

  it("a kept draft that doesn't say its body's revision isn't given a newer body's", async () => {
    draft({ text: "Drafted long ago", base: at(1) });
    hub.write({ body: "Peas, by someone else." });
    await openNote();
    save();
    await screen.findByText(/This note changed since you opened it/);
    expect(hub.patches[0]!.if_updated_at).toBe(at(1));
    expect(hub.patches[0]).not.toHaveProperty("if_body_rev");
  });

  it("Keep mine names the body it replaces even when the refusal didn't, and the note couldn't be read then", async () => {
    hub.mute = true;
    const box = await openNote();
    hub.write({ body: "Peas, by someone else." });
    type(box, "Mine");
    hub.failGets = true;
    save();
    await screen.findByText(/This note changed since you opened it/);
    const keep = await screen.findByRole("button", { name: "Keep mine" });
    expect(screen.queryByRole("button", { name: "Use theirs" })).toBeNull();
    hub.failGets = false;
    fireEvent.click(keep);
    await screen.findByText("The note");
    expect(hub.patches.at(-1)).toMatchObject({ body: "Mine", if_updated_at: at(2), if_body_rev: revOf("Peas, by someone else.") });
  });

  it.each([[false, "is the person's own change"], [true, "with a field changed meanwhile is still a change since"]])("a file attached (%s) %s", async (meanwhile) => {
    const box = await openNote();
    if (meanwhile) hub.onAttach = () => { hub.row.fields = { status: "stopped" }; };
    const bytes = new Uint8Array([1, 2, 3]), file = new File([bytes], "one.txt", { type: "text/plain" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer.slice(0) });
    pick(file);
    await screen.findByText("Attached.");
    type(box, "Beans, after the file.");
    save();
    if (meanwhile) { await screen.findByText(/This note changed since you opened it/); expect(hub.row.body).toBe("Beans first."); }
    else { await screen.findByText("The note"); expect(hub.row.body).toBe("Beans, after the file."); }
  });

  it("a field that can't be what was typed stops the save and says so; nothing is sent", async () => {
    hub.row.fields = { servings: 4, authors: ["Smith, Alice", "Bob"] };
    await openNote();
    type(await screen.findByLabelText("servings"), "a few");
    save();
    expect((await screen.findByRole("alert")).textContent).toBe("servings needs a number.");
    expect(hub.patches).toEqual([]);
    type(screen.getByLabelText("servings"), "6");
    expect(screen.queryByRole("alert")).toBeNull();
    save();
    await screen.findByText("The note");
    expect(hub.row.fields).toEqual({ servings: 6, authors: ["Smith, Alice", "Bob"] });
  });
});

describe("a new note", () => {
  const second = () => { const r = saveVault({ ...REC, vault: "work", url: "https://hub.example/vault/work", scope: "vault:work:read vault:work:write" }); setWhose(r, "mine"); return r; };
  const words = () => screen.getByLabelText("The new note") as HTMLTextAreaElement;
  const kept = () => Array.from({ length: localStorage.length }, (_, n) => localStorage.key(n)!).filter((k) => k.startsWith("parachute.editor-draft.v1:"));

  it("a file that can't go with a note queued offline stays, says which note it is for, and goes onto that note", async () => {
    const away = offline(true);
    hub.down = true;
    const bytes = new Uint8Array([1, 2, 3]), file = new File([bytes], "notes.txt", { type: "text/plain" });
    let readable = false;
    Object.defineProperty(file, "arrayBuffer", { value: async () => (readable ? bytes.buffer.slice(0) : new ArrayBuffer(0)) });
    go("/v/journal/new");
    type(words(), "Written on the train");
    pick(file);
    await screen.findByText(/^notes\.txt/);
    save();
    const said = await screen.findByText(/couldn't be attached/);
    expect(said.textContent).toBe("“Written on the train” is kept on this device, but notes.txt couldn't be attached to it: notes.txt is empty.");
    expect(document.body.textContent).not.toMatch(/Attach again here/);
    const note = store.all().find((i) => i.kind === "create")!;
    // the next note begun here doesn't take it
    type(words(), "Another note");
    save();
    await waitFor(() => expect(store.all().filter((i) => i.kind === "create")).toHaveLength(2));
    expect(store.all().filter((i) => i.kind === "attach")).toEqual([]);
    readable = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/couldn't be attached/)).toBeNull());
    expect(store.all().find((i) => i.kind === "attach")).toMatchObject({ record: note.record, after: [note.id] });
    away.mockRestore();
  });

  it("a file left over from a note queued offline outlives the next note, saved online", async () => {
    const away = offline(true);
    hub.down = true;
    const file = new File([], "notes.txt", { type: "text/plain" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(0) });
    go("/v/journal/new");
    type(words(), "Written on the train");
    pick(file);
    await screen.findByText(/^notes\.txt/);
    save();
    await screen.findByText(/couldn't be attached/);
    away.mockRestore(); hub.down = false;
    type(words(), "Another note");
    save();
    await screen.findByText("“Another note” is saved.");
    expect(words().value).toBe("");
    expect(screen.getByText(/“Written on the train” is kept on this device/)).toBeTruthy();
  });

  it("leaving the page asks first while files are picked, and not once they are gone", async () => {
    const leave = () => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    go("/v/journal/new");
    expect(leave()).toBe(false);
    pick(new File(["x"], "a.txt"));
    await screen.findByText(/^a\.txt/);
    expect(leave()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove a.txt" }));
    expect(leave()).toBe(false);
  });

  it("where saving asks the person's Parachute first, it says the files won't be kept", async () => {
    saveVault({ ...REC, scope: "vault:journal:read" });
    go("/v/journal/new");
    pick(new File(["x"], "a.txt"));
    expect(await screen.findByText(/Files aren't kept while your Parachute asks you/)).toBeTruthy();
  });

  it("its words are kept with the vault it goes into, found again where they were begun, and go when that vault is signed out", async () => {
    const work = second();
    go("/v/journal/new");
    type(words(), "For work");
    fireEvent.change(screen.getByLabelText("In"), { target: { value: work.key } });
    expect(await draftsFor(work.key)).toMatchObject([{ what: "A new note", text: "For work" }]);
    expect(await draftsFor("journal")).toEqual([]);
    cleanup();
    go("/v/journal/new");
    expect(words().value).toBe("For work");
    expect((screen.getByLabelText("In") as HTMLSelectElement).value).toBe(work.key);
    // work's own New has its own words, neither over the other's
    cleanup();
    go(`/v/${work.key}/new`);
    expect(words().value).toBe("");
    type(words(), "Work's own");
    cleanup();
    go("/v/journal/new");
    expect(words().value).toBe("For work");
    cleanup();
    await forgetDrafts(work.key);
    expect(kept()).toEqual([]);
  });

  it("moved to another vault when storage refuses the new copy: the words are still kept where they were", async () => {
    const work = second();
    go("/v/journal/new");
    type(words(), "For work");
    const put = localStorage.setItem.bind(localStorage);
    const refuse = vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k.includes(work.key)) throw new DOMException("full", "QuotaExceededError");
      put(k, v);
    });
    try {
      fireEvent.change(screen.getByLabelText("In"), { target: { value: work.key } });
      expect(refuse).toHaveBeenCalled();
      type(words(), "For work, more");
      cleanup();
      go("/v/journal/new");
      expect(words().value).toBe("For work, more");
      // (saved, nothing of it is left to come back as a draft)
      type(words(), "For work, saved");
      save();
      await screen.findByText("The note");
    } finally { refuse.mockRestore(); }
    expect(kept()).toEqual([]);
  });

  it("moved to another vault when storage refuses the new copy, then back from the write ask: saved, nothing comes back as a draft", async () => {
    const work = second();
    go("/v/journal/new");
    type(words(), "For work");
    const put = localStorage.setItem.bind(localStorage);
    const refuse = vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k.includes(work.key)) throw new DOMException("full", "QuotaExceededError");
      put(k, v);
    });
    try {
      fireEvent.change(screen.getByLabelText("In"), { target: { value: work.key } });
      // (gone to the hub for write, and back)
      sessionStorage.setItem(DRAFT_RETURN, `${RETURN_DRAFT_PREFIX}journal:new`);
      cleanup();
    } finally { refuse.mockRestore(); }
    go("/v/journal/new");
    expect(words().value).toBe("For work");
    save();
    await screen.findByText("The note");
    expect(kept()).toEqual([]);
  });

  it("words an older build kept under the vault they were begun on are moved, not lost", async () => {
    const work = second();
    localStorage.setItem("parachute.editor-draft.v1:journal:new:Garden", JSON.stringify({ text: "Old words", base: null, into: work.key }));
    go("/v/journal/new?folder=Garden");
    expect(words().value).toBe("Old words");
    expect(await draftsFor("journal")).toEqual([]);
    expect(await draftsFor(work.key)).toMatchObject([{ text: "Old words" }]);
  });
});
