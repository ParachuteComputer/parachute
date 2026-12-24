// Signing out never discards unsent work unasked, and leaves no draft behind once it goes (T-700 PR 0D). The real
// outbox (in memory), the real saved store and localStorage, the real signOutVault; only the hub (its revoke) is faked.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "../vault/outbox/store";
import type { OutboxItem } from "../vault/outbox/types";
import { ulid } from "../vault/outbox/ulid";
import { useSignOutGuard } from "./Outbox";
import { listVaults, saveVault, type VaultRecord } from "../vault/store";
import { signOutVault } from "../vault/signOut";
import { deviceSaved } from "./saved";
import { subjectOf } from "../applet/grants";
import { draftsFor, EDITOR_DRAFT_PREFIX, leaveRefusal, RETURN_DRAFT_PREFIX } from "../vault/drafts";
import { setRecorderBackend, type Rec, type RecorderBackend } from "./recorder/index";
import { CAPTURE_RECORDINGS } from "./recorder/forApplet";

const HUB = "https://hub.example";
const rec = (vault: string): VaultRecord => saveVault({ issuer: HUB, vault, tokenEndpoint: `${HUB}/oauth/token`, clientId: "c", accessToken: "t", refreshToken: "r", scope: `vault:${vault}:read vault:${vault}:write`, addedAt: "2026-12-01T00:00:00Z" });
const waiting = (key: string, path = "Notes/Walk"): OutboxItem => { const id = ulid(); return { id, record: id, kind: "create", vault: { origin: HUB, name: key, key, account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: { path, body: "the walk by the river" }, state: "waiting", tries: 0 }; };

let store: OutboxStore;
let kitchen: VaultRecord;
const saved = () => deviceSaved();
const vaultApplet = (key: string) => subjectOf(key, "parachute:vault");

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear();
  store = createOutboxStore(memoryBackend()); await store.ready(); setDeviceOutbox(store);
  kitchen = rec("kitchen"); rec("letters");
  // (the device's saved store lives for the run: each test starts from none)
  for (const k of ["kitchen", "letters"]) { await saved().clear(vaultApplet(k)); await saved().clear(subjectOf(k, "parachute:capture")); }
  vi.stubGlobal("fetch", (async () => new Response("", { status: 200 })) as typeof fetch);
  // what this device holds of kitchen, not yet there:
  await store.put(waiting("kitchen"));
  // the editor's new note, and its copy while a sign-in step was away at the hub
  localStorage.setItem(`${EDITOR_DRAFT_PREFIX}kitchen:new`, JSON.stringify({ text: "Secret recipe: two eggs", base: null, baseRev: null, into: "kitchen" }));
  sessionStorage.setItem(`${RETURN_DRAFT_PREFIX}kitchen:new`, JSON.stringify({ text: "Secret recipe: two eggs" }));
  // Capture's half-typed note in kitchen
  await saved().put(subjectOf("kitchen", "parachute:capture"), { draft: "Call the plumber" });
  // Vault, running in letters, with a new note for kitchen begun and a change to one of kitchen's notes
  await saved().put(vaultApplet("letters"), { "draft:kitchen:new": "Private: kitchen budget", "draft:kitchen:n1": { text: "edited words", at: null }, "open:kitchen": ["n1"], "puts:kitchen": ["n1"], "draft:letters:new": "Dear Sam", at: { vault: "kitchen", type: null, record: "n1" } });
  // letters' own drafts stay
  localStorage.setItem(`${EDITOR_DRAFT_PREFIX}letters:new`, JSON.stringify({ text: "Dear Sam" }));
  await store.put(waiting("letters"));
});
afterEach(() => { cleanup(); setDeviceOutbox(null); setRecorderBackend(null); vi.unstubAllGlobals(); });

function SignOut({ v }: { v: VaultRecord }) {
  const g = useSignOutGuard(signOutVault);
  return <>{g.sheet}<button type="button" onClick={() => void g.ask(v)}>Sign out</button></>;
}

describe("signing out with work this device hasn't sent", () => {
  it("names what hasn't been sent or saved, and Cancel leaves all of it, and the vault, as they were", async () => {
    render(<SignOut v={kitchen} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    const ask = screen.getByRole("dialog", { name: "Sign out of kitchen" });
    expect(ask.querySelector("h2")?.textContent).toBe("5 things haven't reached kitchen yet");
    const said = ask.textContent ?? "";
    for (const words of ["Walk · waiting to send", "A new note · “Secret recipe: two eggs” · not saved", "Capture · “Call the plumber” · not saved",
      "A new note · “Private: kitchen budget” · not saved", "A change to a note · “edited words” · not saved"]) expect(said).toContain(words);
    expect(said).not.toContain("Dear Sam");
    expect(screen.getByRole("button", { name: "Sign out anyway" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(listVaults().map((v) => v.key)).toEqual(["kitchen", "letters"]);
    expect(store.all().map((i) => i.vault.key).sort()).toEqual(["kitchen", "letters"]);
    expect((await draftsFor("kitchen")).map((d) => d.words).sort()).toEqual(["Call the plumber", "Private: kitchen budget", "Secret recipe: two eggs", "edited words"]);
  });

  it("a new note's words Vault moved out of a newer one's way (draft:<vault>:new:<n>) are named too, and go with the vault", async () => {
    await saved().put(vaultApplet("letters"), { "draft:kitchen:new:1": "Moved: roof quote" });
    render(<SignOut v={kitchen} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    expect(screen.getByRole("dialog", { name: "Sign out of kitchen" }).textContent).toContain("A new note · “Moved: roof quote” · not saved");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out anyway" })); });
    await vi.waitFor(async () => expect(await saved().read(vaultApplet("letters"))).toEqual({ "draft:letters:new": "Dear Sam" }));
  });

  it("Sign out anyway: the vault goes, and with it what waited for it and every draft of it, wherever it was kept", async () => {
    render(<SignOut v={kitchen} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out anyway" })); });
    await vi.waitFor(async () => {
      expect(listVaults().map((v) => v.key)).toEqual(["letters"]);
      expect(store.all().map((i) => i.vault.key)).toEqual(["letters"]);
      expect(localStorage.getItem(`${EDITOR_DRAFT_PREFIX}kitchen:new`)).toBeNull();
      expect(sessionStorage.getItem(`${RETURN_DRAFT_PREFIX}kitchen:new`)).toBeNull();
      expect(await saved().read(subjectOf("kitchen", "parachute:capture"))).toEqual({});
      // what Vault, in letters, kept of kitchen is gone; its own of letters stays
      expect(await saved().read(vaultApplet("letters"))).toEqual({ "draft:letters:new": "Dear Sam" });
    });
    expect(await draftsFor("kitchen")).toEqual([]);
    // not a word of kitchen's drafts anywhere this device keeps things for the page
    const everything = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    for (const secret of ["Secret recipe", "Call the plumber", "kitchen budget", "edited words"]) expect(everything).not.toContain(secret);
    expect(localStorage.getItem(`${EDITOR_DRAFT_PREFIX}letters:new`)).not.toBeNull();
  });

  it("with only an unsaved draft (nothing in the outbox) it still asks; with nothing at all it signs out at once", async () => {
    for (const i of store.all()) await store.drop(i.id);
    localStorage.removeItem(`${EDITOR_DRAFT_PREFIX}kitchen:new`); sessionStorage.clear();
    await saved().clear(subjectOf("kitchen", "parachute:capture"));
    await saved().put(vaultApplet("letters"), { "draft:kitchen:new": "Only this", "draft:kitchen:n1": null });
    render(<SignOut v={kitchen} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    expect(screen.getByRole("dialog", { name: "Sign out of kitchen" }).querySelector("h2")?.textContent).toBe("1 thing hasn't reached kitchen yet");
    expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
    await saved().put(vaultApplet("letters"), { "draft:kitchen:new": null });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    expect(screen.queryByRole("dialog")).toBeNull();
    await vi.waitFor(() => expect(listVaults().map((v) => v.key)).toEqual(["letters"]));
  });
});

describe("which drafts are a vault's", () => {
  it("a vault whose key only begins with another's (a port) keeps its own drafts when the other goes", async () => {
    const at = (issuer: string) => saveVault({ issuer, vault: "notes", tokenEndpoint: `${issuer}/oauth/token`, clientId: "c", accessToken: "t", scope: "vault:notes:read", addedAt: "" });
    at("https://first.example");
    // (a second and third hub's "notes" are keyed notes@<host>, and the host may carry a port)
    const plain = at("https://hub.example"), port = at("https://hub.example:8443");
    expect([plain.key, port.key]).toEqual(["notes@hub.example", "notes@hub.example:8443"]);
    localStorage.setItem(`${EDITOR_DRAFT_PREFIX}${port.key}:new`, JSON.stringify({ text: "the port's own" }));
    await saved().put(vaultApplet("letters"), { [`draft:${port.key}:new`]: "the port's in Vault" });
    expect(await draftsFor(plain.key)).toEqual([]);
    expect((await draftsFor(port.key)).map((d) => d.words).sort()).toEqual(["the port's in Vault", "the port's own"]);
    signOutVault(plain);
    await vi.waitFor(() => expect(listVaults().map((v) => v.key)).not.toContain(plain.key));
    await new Promise((r) => setTimeout(r, 20));
    expect((await draftsFor(port.key)).map((d) => d.words).sort()).toEqual(["the port's in Vault", "the port's own"]);
  });

  it("signing out of the vault Vault runs in names the drafts it kept of other vaults, which go with its store", async () => {
    // Vault, running in kitchen, with a change begun to a note of letters
    await saved().put(vaultApplet("kitchen"), { "draft:letters:n9": { text: "Letter to the landlord", at: null } });
    const words = (await draftsFor("kitchen")).map((d) => `${d.what}: ${d.words}`);
    expect(words).toContain("A change to a note in letters: Letter to the landlord");
  });

  it("signing out of two vaults at once names a draft one kept of the other once", async () => {
    function Both() { const g = useSignOutGuard(signOutVault); return <>{g.sheet}<button type="button" onClick={() => void g.ask([kitchen, listVaults().find((v) => v.key === "letters")!], "Home")}>Sign out of Home</button></>; }
    render(<Both />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out of Home" })); });
    const said = screen.getByRole("dialog", { name: "Sign out of Home" }).textContent ?? "";
    expect(said.split("Private: kitchen budget").length - 1).toBe(1);
    // kitchen: 1 waiting, 4 drafts; letters: 1 waiting, its 2 drafts (the editor's and Vault's "Dear Sam")
    expect(screen.getByRole("dialog", { name: "Sign out of Home" }).querySelector("h2")?.textContent).toBe("8 things haven't reached Home yet");
  });

  it("what Leave counts: a draft kept only in the leaving vault's own Vault store, and one of another vault kept there; never one of a vault gone", async () => {
    localStorage.removeItem(`${EDITOR_DRAFT_PREFIX}letters:new`);
    await saved().put(vaultApplet("letters"), { "draft:kitchen:new": null, "draft:kitchen:n1": null, "draft:gone:new": "of a vault signed out long ago" });
    expect((await draftsFor("letters", { known: true })).map((d) => `${d.what}: ${d.words}`)).toEqual(["A new note: Dear Sam"]);
    await saved().put(vaultApplet("letters"), { "draft:kitchen:new": "Private: kitchen budget" });
    expect((await draftsFor("letters", { known: true })).map((d) => `${d.what}: ${d.words}`).sort()).toEqual(["A new note in kitchen: Private: kitchen budget", "A new note: Dear Sam"]);
    // signing out names even the one nothing can open now (it goes with the store)
    expect((await draftsFor("letters")).map((d) => d.words)).toContain("of a vault signed out long ago");
  });

  it("Leave's refusal: an applet is told how many and of what, never what they say; Settings shows the words", async () => {
    const ds = await draftsFor("kitchen", { known: true });
    const toApplet = leaveRefusal("kitchen", ds);
    expect(toApplet).toBe("4 notes kept with kitchen aren't saved yet: a new note; capture; a new note; a change to a note. Save or discard them, then leave.");
    for (const secret of ["Secret recipe", "Call the plumber", "kitchen budget", "edited words"]) expect(toApplet).not.toContain(secret);
    expect(leaveRefusal("kitchen", ds, true)).toContain("a new note (“Secret recipe: two eggs”)");
  });
});

describe("long recordings honesty on sign-out (T-751 Step 2)", () => {
  function fakeRecorder(initial: Record<string, Rec[]>): RecorderBackend & { snapshot(): Record<string, Rec[]> } {
    const map = new Map<string, Rec[]>(Object.entries(initial).map(([k, v]) => [k, [...v]]));
    return {
      background: false,
      start: async () => { throw new Error("unused"); },
      pause: async () => {},
      resume: async () => {},
      stop: async () => null,
      status: async () => null,
      list: async (subject) => [...(map.get(subject) ?? [])],
      part: async () => ({ bytes: new ArrayBuffer(0), type: "audio/webm" }),
      whole: async () => null,
      rename: async () => {},
      note: async () => {},
      remove: async (subject, id) => { map.set(subject, (map.get(subject) ?? []).filter((r) => r.id !== id)); },
      snapshot: () => Object.fromEntries([...map.entries()].filter(([, v]) => v.length)),
    };
  }

  const sampleRec = (id: string, vault?: string): Rec => ({
    id, name: "Morning walk", started: 1, seconds: 65, parts: 1, bytes: 1024, type: "audio/webm", state: "done",
    ...(vault ? { sent: { vault, note: "n1", parts: ["a.webm"], transcribe: true, done: true } } : {}),
  });

  it("opens the sign-out sheet when only long recordings exist, keeps them by default, and removes them when asked", async () => {
    for (const i of store.all()) await store.drop(i.id);
    localStorage.removeItem(`${EDITOR_DRAFT_PREFIX}kitchen:new`);
    sessionStorage.clear();
    await saved().clear(subjectOf("kitchen", "parachute:capture"));
    await saved().put(vaultApplet("letters"), { "draft:kitchen:new": null, "draft:kitchen:n1": null });

    const recBackend = fakeRecorder({ [CAPTURE_RECORDINGS]: [sampleRec("r100001", "kitchen")] });
    setRecorderBackend(recBackend);
    await saved().put(CAPTURE_RECORDINGS, { names: { r100001: "Morning walk" } });

    render(<SignOut v={kitchen} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    const dialog = screen.getByRole("dialog", { name: "Sign out of kitchen" });
    expect(dialog.textContent).toContain("1 long recording stays on this device");
    expect(screen.getByRole("button", { name: "Sign out and remove recordings" })).toBeTruthy();

    // Default "Sign out" keeps the recording on the device
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" })); });
    await vi.waitFor(() => expect(listVaults().map((v) => v.key)).toEqual(["letters"]));
    expect(recBackend.snapshot()[CAPTURE_RECORDINGS]).toHaveLength(1);
    expect(await saved().read(CAPTURE_RECORDINGS)).toEqual({ names: { r100001: "Morning walk" } });

    // Re-add kitchen and choose "Sign out and remove recordings"
    cleanup();
    const kitchen2 = rec("kitchen");
    render(<SignOut v={kitchen2} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out and remove recordings" })); });
    await vi.waitFor(() => expect(listVaults().map((v) => v.key)).toEqual(["letters"]));
    expect(recBackend.snapshot()[CAPTURE_RECORDINGS]).toBeUndefined();
    expect(await saved().read(CAPTURE_RECORDINGS)).toEqual({});
  });
});
