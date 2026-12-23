// NoteEdit on the Outbox (T-679 Phase 1B):
// - Durable unsaved draft survives Back / unmount / reload until saved or explicitly discarded.
// - Offline body & field edits queue a `'change'` outbox item carrying base `updatedAt` and `bodyRev`.
// - Conflict copy notice renders on the note with a working Compare link.
// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import NoteEdit from "./NoteEdit";
import { dropClient } from "../vault/client";
import { forgetDoors } from "../vault/records";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "../vault/outbox/store";
import { stopOutbox } from "../vault/outbox";
import { ulid } from "../vault/outbox/ulid";
import { clearWriteAsk, pendingWriteAsk } from "../vault/writeAsk";

const bodyRev = (body: string) => createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);

const REC = {
  issuer: "https://hub.example",
  vault: "journal",
  url: "https://hub.example/vault/journal",
  tokenEndpoint: "https://hub.example/oauth/token",
  clientId: "c",
  accessToken: "tok",
  refreshToken: "ref",
  scope: "vault:journal:read vault:journal:write",
  addedAt: "2026-12-01T00:00:00.000Z",
};

const NOTE_ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const INITIAL_AT = "2026-12-01T10:00:00.000Z";

let store: OutboxStore;
let backend: ReturnType<typeof memoryBackend>;

function stubHub(opts: { patchOffline?: boolean; body?: string } = {}) {
  const row = {
    id: NOTE_ID,
    path: "Garden/Plan",
    body: opts.body ?? "Beans first.",
    fields: { status: "open" },
    tags: [],
    types: ["plan"],
    createdAt: INITIAL_AT,
    updatedAt: INITIAL_AT,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("limit") === "1") return json(200, []);
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("id") === NOTE_ID) return json(200, [row]);
    if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "GET") return json(200, row);
    if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "PATCH") {
      if (opts.patchOffline) throw new TypeError("Failed to fetch");
      return json(200, row);
    }
    return json(404, { error: "not_found" });
  }) as typeof fetch);
}

const openEditor = () =>
  render(
    <MemoryRouter initialEntries={[`/v/journal/n/${NOTE_ID}/edit`]}>
      <Routes>
        <Route path="/v/:vault/n/:id/edit" element={<NoteEdit />} />
        <Route path="/v/:vault/n/:id" element={<p>The note</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe("NoteEdit durable drafts & offline outbox queuing", () => {
  beforeEach(async () => {
    stopOutbox();
    localStorage.clear();
    sessionStorage.clear();
    forgetDoors();
    backend = memoryBackend();
    store = createOutboxStore(backend);
    await store.ready();
    setDeviceOutbox(store);
    const saved = saveVault(REC);
    dropClient(saved.key);
    setWhose(saved, "mine");
  });
  afterEach(() => {
    stopOutbox();
    cleanup();
    setDeviceOutbox(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    forgetDoors();
  });

  it("keeps an unsaved draft durably across Back/unmount and reload until explicitly discarded", async () => {
    stubHub();
    const first = openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.value).toBe("Beans first.");

    fireEvent.change(box, { target: { value: "Beans first.\nNever drop these words." } });
    // simulate tapping Back / reloading the page without saving
    first.unmount();

    openEditor();
    const restoredBox = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(restoredBox.value).toBe("Beans first.\nNever drop these words.");
    expect(screen.getByText(/Restored unsaved draft/)).toBeTruthy();

    // explicit Discard draft restores the note's original text and drops the draft
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(restoredBox.value).toBe("Beans first.");
    expect(screen.queryByText(/Restored unsaved draft/)).toBeNull();
  });

  it("queues a 'change' outbox item with base updatedAt and bodyRev when saving offline", async () => {
    stubHub({ patchOffline: true });
    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    const statusField = (await screen.findByLabelText("status")) as HTMLInputElement;

    fireEvent.change(box, { target: { value: "Beans first, edited offline." } });
    fireEvent.change(statusField, { target: { value: "done" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // kept, and back to the note as a save that reached the vault goes: staying would write the next words over the
    // version this edit was written on
    await screen.findByText("The note");
    const queued = store.all();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      kind: "change",
      record: NOTE_ID,
      state: "waiting",
      payload: {
        path: "Garden/Plan",
        body: "Beans first, edited offline.",
        fields: { status: "done" },
        base: { updatedAt: INITIAL_AT, bodyRev: bodyRev("Beans first.") },
      },
    });
  });

  it("a vault this device may only read asks for write: the save is neither queued nor left, and the words stay", async () => {
    stubHub();
    const ro = saveVault({ ...REC, scope: "vault:journal:read" });
    dropClient(ro.key);
    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Beans first.\nAsked for, not queued." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/can only read/);
    expect(store.all()).toHaveLength(0);
    expect(((await screen.findByLabelText("The note's words")) as HTMLTextAreaElement).value).toBe("Beans first.\nAsked for, not queued.");
  });

  it("offline too, a vault this device may only read asks for write and queues nothing", async () => {
    stubHub();
    const ro = saveVault({ ...REC, scope: "vault:journal:read" });
    dropClient(ro.key);
    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    clearWriteAsk();
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      fireEvent.change(box, { target: { value: "Beans first.\nOffline, asked for." } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await screen.findByText(/can only read/);
      expect(store.all()).toHaveLength(0);
      expect(pendingWriteAsk()).toBe(ro.key);
    } finally { offline.mockRestore(); }
  });

  it("opened again after a restart, still offline, starts from the words queued for it, not the vault's older ones", async () => {
    stubHub();
    // what an earlier offline save queued is on the disk; this copy of the app hasn't read it yet (a restart)
    const backend = memoryBackend();
    const id = ulid();
    backend.items.set(id, {
      id, kind: "change", record: NOTE_ID, madeAt: "2026-12-02T09:00:00.000Z", state: "waiting", tries: 0,
      vault: { origin: "https://hub.example", name: "journal", key: store.all()[0]?.vault.key ?? saveVault(REC).key, account: null },
      subject: { kind: "shell", name: "Parachute" },
      payload: { path: "Garden/Plan", body: "Beans first.\nLine A, written offline.", base: { updatedAt: INITIAL_AT, bodyRev: bodyRev("Beans first.") } },
    });
    const fresh = createOutboxStore(backend);
    setDeviceOutbox(fresh);
    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.value).toBe("Beans first.\nLine A, written offline.");
  });

  it("surfaces the conflict copy notice with a Compare link on the original note", async () => {
    stubHub();
    const cid = ulid();
    await store.put({
      id: cid,
      record: NOTE_ID,
      kind: "change",
      vault: { origin: "https://hub.example", name: "journal", key: "journal", account: null },
      subject: { kind: "shell", name: "Parachute" },
      madeAt: INITIAL_AT,
      payload: { path: "Garden/Plan", body: "Offline version" },
      state: "conflict",
      tries: 1,
      copy: { id: "01M8R3VP7P9XW17EQQFZ6BS05C", path: "Garden/Plan (offline copy 12-01 10-05)", of: NOTE_ID },
    });
    openEditor();
    await screen.findByText(/Your offline edit was saved as a copy, because this note changed meanwhile\./);
    const link = screen.getByRole("link", { name: "Compare" });
    expect(link.getAttribute("href")).toBe(`/v/journal/compare/${cid}`);
  });

  it("shows truthful needs-sign-in wording when a queued edit is held after 403/needs-sign-in, and offline wording when waiting (T-700 R3 P2-4)", async () => {
    stubHub();
    const wid = ulid();
    await store.put({
      id: wid,
      record: NOTE_ID,
      kind: "change",
      vault: { origin: "https://hub.example", name: "journal", key: "journal", account: null },
      subject: { kind: "shell", name: "Parachute" },
      madeAt: INITIAL_AT,
      payload: { path: "Garden/Plan", body: "Edited offline" },
      state: "waiting",
      tries: 0,
    });
    const view = openEditor();
    await screen.findByLabelText("The note's words");
    const waitingBanner = await screen.findByRole("status");
    expect(waitingBanner.textContent).toBe("Waiting to send · Kept on this device. It goes to your vault when it can be reached.");

    // Transition the queued item to needs-sign-in (e.g. 403 read-only key)
    await store.put({
      ...store.get(wid)!,
      state: "needs-sign-in",
      last: "This device may only read this vault now: sign in again with write to send it.",
    });
    view.unmount();
    openEditor();
    await screen.findByLabelText("The note's words");
    const signInBanner = await screen.findByRole("status");
    expect(signInBanner.textContent).toBe("Sign in again · Kept on this device. It goes once you sign in again with write access.");
    expect(signInBanner.textContent).not.toContain("when it can be reached");

    // refused for a reason of its own, and edited again since: the later edit waits behind it, so its reason is said
    await act(async () => {
      await store.put({ ...store.get(wid)!, refused: "this-one", last: "Your vault didn't allow this one: tag." });
      await store.put({ ...store.get(wid)!, id: ulid(), state: "waiting", refused: undefined, last: undefined });
    });
    expect((await screen.findByRole("status")).textContent).toBe("Needs you · Kept on this device. Your vault didn't allow this one: tag.");
    // the note's own create refused, with nothing written since: said too
    await act(async () => {
      for (const i of store.all()) if (i.id !== wid) await store.drop(i.id);
      await store.put({ ...store.get(wid)!, kind: "create", state: "rejected", refused: undefined, last: "Your vault refused it: no." });
    });
    expect((await screen.findByRole("status")).textContent).toBe("Needs you · Kept on this device. Your vault refused it: no.");
  });

  it("a new note queued offline says so until it leaves the outbox: discarded in the sheet, nothing is said of it any more", async () => {
    stubHub();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(
      <MemoryRouter initialEntries={["/v/journal/new"]}>
        <Routes><Route path="/v/:vault/new" element={<NoteEdit />} /></Routes>
      </MemoryRouter>,
    );
    const box = (await screen.findByLabelText("The new note")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Written on the train" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const said = await screen.findByText(/Waiting to send · Kept on this device/);
    expect(said).toBeTruthy();
    await waitFor(() => expect(store.all()).toHaveLength(1));
    // the person discards it in the Waiting to send sheet
    await act(async () => { await store.drop(store.all()[0]!.id); });
    await waitFor(() => expect(screen.queryByText(/Waiting to send · Kept on this device/)).toBeNull());
  });

  it("exposes an Attach button on NoteEdit that queues photo/file attachments offline for new and existing notes", async () => {
    stubHub();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    // a whole 1×1 PNG (a photo is cleaned before it goes: one that can't be read is refused)
    const pngBytes = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    const file = new File([pngBytes], "sketch.png", { type: "image/png" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => pngBytes.buffer.slice(0) });

    // 1. New note offline with an attachment queues create + attach (after: [create.id])
    const view = render(
      <MemoryRouter initialEntries={["/v/journal/new"]}>
        <Routes><Route path="/v/:vault/new" element={<NoteEdit />} /></Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Attach photo or file" })).toBeTruthy();
    const input = screen.getByLabelText("Choose photo or file to attach") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText(/sketch\.png/)).toBeTruthy();
    // Save is enabled with pending attachment even when textarea is empty
    const saveBtn = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);
    await waitFor(() => expect(store.all()).toHaveLength(2));
    const created = store.all().find((i) => i.kind === "create")!;
    const att = store.all().find((i) => i.kind === "attach")!;
    expect(att.record).toBe(created.record);
    expect(att.after).toEqual([created.id]);
    expect(att.blobs?.[0]).toMatchObject({ key: "file", name: "sketch.png", type: "image/png" });
    view.unmount();

    // 2. Existing note offline: Attach immediately queues attach and renders Waiting to send
    openEditor();
    await screen.findByLabelText("The note's words");
    const editInput = screen.getByLabelText("Choose photo or file to attach") as HTMLInputElement;
    fireEvent.change(editInput, { target: { files: [file] } });
    await waitFor(() => expect(store.all().filter((i) => i.kind === "attach" && i.record === NOTE_ID)).toHaveLength(1));
    expect(await screen.findByText(/sketch\.png.*Waiting to send/)).toBeTruthy();
  });

  it("a new note whose file can't be attached is made once, and its editor says the file didn't go", async () => {
    stubHub();
    const posts: string[] = [];
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const hub = globalThis.fetch;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      if ((init?.method ?? "GET").toUpperCase() === "POST" && /\/api\/(records|notes)$/.test(url.pathname)) {
        posts.push(url.pathname);
        return json(201, { id: NOTE_ID, path: "Empty", body: "Words", fields: {}, tags: [], types: [], createdAt: INITIAL_AT, updatedAt: INITIAL_AT });
      }
      return hub(input, init);
    }) as typeof fetch);
    const empty = new File([], "blank.png", { type: "image/png" });
    // (each address its own editor, as in shell/App.tsx)
    const App = () => {
      const { key } = useLocation();
      return (
        <Routes>
          <Route path="/v/:vault/new" element={<NoteEdit key={key} />} />
          <Route path="/v/:vault/n/:id/edit" element={<NoteEdit key={key} />} />
          <Route path="/v/:vault/n/:id" element={<p>The note</p>} />
        </Routes>
      );
    };
    render(<MemoryRouter initialEntries={["/v/journal/new"]}><App /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("The new note"), { target: { value: "Words" } });
    fireEvent.change(screen.getByLabelText("Choose photo or file to attach"), { target: { files: [empty] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/The note is saved, but a file couldn't be attached \(blank\.png/)).toBeTruthy();
    expect(posts).toHaveLength(1);
  });

  it("a photo attached in the editor is kept without where and when it was taken (T-765)", async () => {
    stubHub();
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    // (this jsdom's Blob has no arrayBuffer; a browser's does: the cleaned photo is a new File)
    const had = Object.getOwnPropertyDescriptor(Blob.prototype, "arrayBuffer");
    if (!had) Object.defineProperty(Blob.prototype, "arrayBuffer", { configurable: true, value(this: Blob) {
      return new Promise<ArrayBuffer>((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.readAsArrayBuffer(this); });
    } });
    const fixture = new Uint8Array(readFileSync(join(__dirname, "../../e2e/fixtures/exif-photo.jpg")));
    const photo = new File([fixture], "lake.jpg", { type: "image/jpeg" });
    Object.defineProperty(photo, "arrayBuffer", { value: async () => fixture.slice().buffer });
    openEditor();
    await screen.findByLabelText("The note's words");
    fireEvent.change(screen.getByLabelText("Choose photo or file to attach"), { target: { files: [photo] } });
    await waitFor(() => expect(store.all().filter((i) => i.kind === "attach")).toHaveLength(1));
    await waitFor(() => expect(backend.blobs.size).toBe(1));
    const kept = Buffer.from([...backend.blobs.values()][0]!);
    expect(Buffer.from(fixture).includes("Made-up Phone")).toBe(true);
    expect(kept.includes("Made-up Phone")).toBe(false);
    expect(kept.length).toBeLessThan(fixture.length);
    online.mockRestore();
    if (!had) delete (Blob.prototype as { arrayBuffer?: unknown }).arrayBuffer;
  });

  it("shows a calm plain-English message on HTTP 500 save failure with no raw HTTP path or status code (NEW-6)", async () => {
    const row = {
      id: NOTE_ID,
      path: "Garden/Plan",
      body: "Beans first.",
      fields: { status: "open" },
      tags: [],
      types: ["plan"],
      createdAt: INITIAL_AT,
      updatedAt: INITIAL_AT,
    };
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.pathname.endsWith("/api/records") && url.searchParams.get("limit") === "1") return json(200, []);
      if (url.pathname.endsWith("/api/records") && url.searchParams.get("id") === NOTE_ID) return json(200, [row]);
      if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "GET") return json(200, row);
      if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "PATCH") return json(500, { error: "internal_error" });
      return json(404, { error: "not_found" });
    }) as typeof fetch);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Beans first, second attempt." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("couldn't save this note right now");
    expect(alert.textContent).toContain("Your words are still here");
    expect(alert.textContent).not.toMatch(/PATCH|\/api\/|500/);
    expect(box.value).toBe("Beans first, second attempt.");
    online.mockRestore();
  });
});
