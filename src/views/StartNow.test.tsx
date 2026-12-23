// Start now (/v/<vault>/start-now): copy the question, paste what an old AI wrote, keys gone before anything is kept,
// fixed by hand, saved as an ordinary note at the record door, never over a note that is there. The real client and
// record door run; only the hub is faked, and it refuses a taken path as parachute-core does (409).
// @vitest-environment jsdom
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StartNow, { ASK } from "./StartNow";
import { saveVault, type VaultRecord } from "../vault/store";
import { dropClient } from "../vault/client";
import { forgetDoors } from "../vault/records";
import { draftsFor } from "../vault/drafts";
import { forgetWhoseCache, setWhose } from "../vault/whose";

// (a busy machine is slow, not wrong)
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 60_000 });

const HUB = "https://hub.example";
const KEY = `ghp_${"aB3dE5gH7j".repeat(4).slice(0, 36)}`;
type Row = { id: string; path: string; body: string };
let rows: Row[], calls: string[], posted: Record<string, unknown>[], door: boolean, copied: string[], failNext: "down" | "lost" | null, readsFail: boolean, hold: Promise<void> | null;
let rec: VaultRecord;

function stubHub() {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase(), kind = /\/api\/(records|notes)$/.exec(url.pathname)?.[1];
    if (!kind || (kind === "records" && !door)) return json(404, { error: "not_found" });
    calls.push(`${method} ${kind}`);
    if (method === "GET") {
      const id = url.searchParams.get("id");
      if (!id) return json(200, []);
      if (readsFail) throw new TypeError("Failed to fetch");
      const r = rows.find((x) => x.id === id || x.path === id);
      return r ? json(200, { ...r, tags: [], types: [], fields: {} }) : json(404, { error: "not_found" });
    }
    if (failNext === "down") { failNext = null; throw new TypeError("Failed to fetch"); }
    const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
    posted.push(b);
    if (hold) await hold;
    const path = String(b.path), body = String(b[kind === "records" ? "body" : "content"]);
    if (rows.some((r) => r.path.toLowerCase() === path.toLowerCase())) return json(409, { error: "path_conflict", message: "taken" });
    const r = { id: `r${rows.length + 1}`, path, body };
    rows.push(r);
    if (failNext === "lost") { failNext = null; throw new TypeError("Failed to fetch"); }
    return json(201, { ...r, tags: [], types: [], fields: {} });
  }) as typeof fetch);
}

const seed = (scope = "vault:home:read vault:home:write") => {
  rec = saveVault({ issuer: HUB, vault: "home", tokenEndpoint: `${HUB}/oauth/token`, clientId: "c1", accessToken: "t1", scope, addedAt: "2026-12-07T00:00:00Z" });
  dropClient(rec.key); setWhose(rec, "mine");
};
let at = "", back = () => {}, go = (_to: string) => {};
function Where() { const nav = useNavigate(); at = useLocation().pathname; back = () => void nav(-1); go = (to) => void nav(to); return null; }
const open = () => render(
  <MemoryRouter initialEntries={[`/v/${encodeURIComponent(rec.key)}/start-now`]}>
    <Where />
    <Routes>
      <Route path="/v/:vault/start-now" element={<StartNow />} />
      <Route path="/v/:vault/n/:id" element={<p>The note</p>} />
      <Route path="/connect" element={<p>Connect screen</p>} />
    </Routes>
  </MemoryRouter>);
const box = () => screen.getByLabelText("Its answer") as HTMLTextAreaElement;
const paste = (value: string) => fireEvent.change(box(), { target: { value } });
const pick = (ai: string) => fireEvent.click(screen.getByRole("radio", { name: ai }));
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); forgetDoors(); forgetWhoseCache();
  rows = []; calls = []; posted = []; copied = []; door = true; failNext = null; readsFail = false; hold = null;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 10) });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  stubHub(); seed();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, "clipboard"); forgetDoors(); forgetWhoseCache(); });

describe("Start now", () => {
  it("copy the question, paste, fix, save: an ordinary note at the record door, then a line for the new AI", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Copy what to ask" }));
    await screen.findByRole("button", { name: "Copied what to ask" });
    expect(copied).toEqual([ASK]);
    expect(ASK).toBe("Write what you know about me: who I am, what I'm working on, what I've decided, how I like answers. Mark what you're unsure of.");

    paste("You are a potter in Leith.\nYou like long answers.");
    pick("ChatGPT");
    // the note as it will be, before it is saved
    expect(screen.getByText("About me (from ChatGPT)")).toBeTruthy();
    expect(screen.getByText("Written by ChatGPT on 22 December, checked by me.")).toBeTruthy();
    paste("You are a potter in Leith.\nYou like short answers.");
    save();

    await screen.findByText("Copy this for your new AI");
    expect(screen.getByRole("status").textContent).toBe("About me (from ChatGPT) is in home.");
    expect(posted).toEqual([{ path: "About me (from ChatGPT)", body: "Written by ChatGPT on 22 December, checked by me.\n\nYou are a potter in Leith.\nYou like short answers." }]);
    expect(calls.filter((c) => c.endsWith("notes"))).toEqual([]);
    expect(await draftsFor(rec.key)).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Copy the line for your new AI" }));
    await waitFor(() => expect(copied[1]).toBe("Read About me (from ChatGPT) in my Parachute first."));
    // to Connect an AI and back: the line is still here
    fireEvent.click(screen.getByRole("link", { name: "Connect an AI" }));
    await screen.findByText("Connect screen");
    act(() => back());
    await screen.findByText("Read About me (from ChatGPT) in my Parachute first.");
    fireEvent.click(screen.getByRole("link", { name: "Open the note" }));
    await screen.findByText("The note");
    expect(at).toMatch(/\/n\/r1$/);
  });

  it("a key goes as it is pasted, from the box, the draft and the note; what may be private is counted, shown and left", async () => {
    open(); pick("Claude");
    paste(`My token is ${KEY}.\npassword: hunter22\nCard 4111 1111 1111 1111.`);
    expect(box().value).toBe("My token is [key removed].\npassword: hunter22\nCard 4111 1111 1111 1111.");
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
    const said = screen.getByRole("status");
    expect(said.textContent).toContain("1 thing looks like a key and was replaced with [key removed]. A key that was ever pasted into a chat should be changed.");
    expect(said.textContent).toContain("2 things may be private.");
    // Show takes the person to it
    fireEvent.click(within(screen.getByRole("list", { name: "May be private" })).getByRole("button", { name: "Show 2: A card number" }));
    expect(box().value.slice(box().selectionStart, box().selectionEnd)).toBe("4111 1111 1111 1111");
    // another answer pasted over it: its own count
    paste("password: hunter22\nNo keys."); expect(said.textContent).not.toContain("like a key");
    paste(`My token is ${KEY}.\npassword: hunter22\nCard 4111 1111 1111 1111.`);
    // a second key pasted later adds to the count; what the person takes out leaves it
    paste(`${box().value.replace("password: hunter22\n", "")}\nAlso ${KEY}`);
    expect(said.textContent).toContain("2 things look like keys and were replaced");
    expect(said.textContent).toContain("1 thing may be private.");
    save();
    await screen.findByText("Read About me (from Claude) in my Parachute first.");
    expect(rows[0].body).toBe("Written by Claude on 22 December, checked by me.\n\nMy token is [key removed].\nCard 4111 1111 1111 1111.\nAlso [key removed]");
  });

  it("a note with that name stays as it is: this one gets a number, and the line to copy names it", async () => {
    rows = [{ id: "old", path: "About me (from Gemini)", body: "Mine." }];
    open(); pick("Gemini"); paste("New words."); save();
    await screen.findByText("Read About me (from Gemini) 2 in my Parachute first.");
    expect(screen.getByRole("status").textContent).toContain("You already had a note called About me (from Gemini). It is as it was.");
    expect(rows.map((r) => [r.path, r.body])).toEqual([["About me (from Gemini)", "Mine."], ["About me (from Gemini) 2", "Written by Gemini on 22 December, checked by me.\n\nNew words."]]);
  });

  it("a save whose answer was lost, then Save again: one note, not two", async () => {
    failNext = "lost";
    open(); pick("ChatGPT"); paste("Words."); save();
    await screen.findByRole("alert");
    expect(box().value).toBe("Words.");
    save();
    await screen.findByText("Read About me (from ChatGPT) in my Parachute first.");
    expect(rows).toHaveLength(1);
  });

  it("the same after midnight; and with no answer to whether it is this note, no second one is made", async () => {
    failNext = "lost";
    open(); pick("ChatGPT"); paste("Words."); save();
    await screen.findByRole("alert");
    vi.setSystemTime(new Date(2026, 11, 23, 0, 5));
    readsFail = true; save();
    await waitFor(() => expect(posted).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false));
    expect(rows).toHaveLength(1);
    readsFail = false; save();
    await screen.findByText("Read About me (from ChatGPT) in my Parachute first.");
    expect(rows).toHaveLength(1);
  });

  it("gone elsewhere while it saves: they stay there, and nothing is left waiting", async () => {
    let answer = () => {};
    hold = new Promise<void>((r) => { answer = r; });
    open(); pick("ChatGPT"); paste("Words."); save();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(screen.getByRole("radio", { name: "Claude" }).matches(":disabled")).toBe(true);
    act(() => go("/connect"));
    answer();
    await waitFor(async () => expect(await draftsFor(rec.key)).toEqual([]));
    await new Promise((r) => setTimeout(r, 50));
    expect(at).toBe("/connect");
  });

  it("other words begun while the first save was still going stay on this device", async () => {
    let answer = () => {};
    hold = new Promise<void>((r) => { answer = r; });
    open(); pick("ChatGPT"); paste("Words."); save();
    await waitFor(() => expect(posted).toHaveLength(1));
    act(() => go("/connect")); act(() => back());
    paste("Other words.");
    answer();
    await waitFor(() => expect(rows).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(await draftsFor(rec.key)).toMatchObject([{ text: "Other words." }]);
  });

  it("no save without which AI wrote it; another AI by its name", async () => {
    open(); paste("Words."); save();
    expect((await screen.findByRole("alert")).textContent).toBe("Say which AI wrote it.");
    pick("Other");
    expect(screen.getByText("About me (from another AI)")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Its name"), { target: { value: " Le Chat/Mistral " } });
    save();
    await screen.findByText("Read About me (from Le Chat Mistral) in my Parachute first.");
    expect(rows[0].body).toMatch(/^Written by Le Chat\/Mistral on 22 December, checked by me\.\n\n/);
  });

  it("the words wait on this device when the vault can't be reached, and are asked about at sign-out", async () => {
    failNext = "down";
    const { unmount } = open(); pick("Claude"); paste("Words to keep."); save();
    await screen.findByRole("alert");
    expect(rows).toEqual([]);
    unmount();
    expect(await draftsFor(rec.key)).toMatchObject([{ what: "About me, from another AI", text: "Words to keep." }]);
    open();
    expect(box().value).toBe("Words to keep.");
    expect((screen.getByRole("radio", { name: "Claude" }) as HTMLInputElement).checked).toBe(true);
  });

  it("a vault this device only reads: nothing is sent, the words stay", async () => {
    seed("vault:home:read");
    open(); pick("Claude"); paste("Words."); save();
    expect((await screen.findByRole("alert")).textContent).toContain("Parachute can only read home.");
    expect(posted).toEqual([]);
    expect(box().value).toBe("Words.");
  });

  it("someone else's vault: not here", () => {
    setWhose(rec, "theirs");
    open();
    expect(screen.queryByLabelText("Its answer")).toBeNull();
    expect(screen.getByText(/goes in a vault of your own/)).toBeTruthy();
  });

  it("a 0.8 server, with no record door, still gets it", async () => {
    door = false;
    open(); pick("ChatGPT"); paste("Words."); save();
    await screen.findByText("Read About me (from ChatGPT) in my Parachute first.");
    expect(rows[0].path).toBe("About me (from ChatGPT)");
    expect(calls).toContain("POST notes");
  });
});
