// The inbox's sheet (T-668 1.5): the real sheet, the real inbox book and its writes; only the hub (fetch) is stood in.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InboxSheet, { muteLine } from "./InboxSheet";
import { book, noticeOf, type Notice } from "../services/inbox";
import { saveVault } from "../vault/store";

const ME = "u-1";
const rec = saveVault({ issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t1", scope: "", addedAt: "" });
const n = (id: string, title: string, meta: Record<string, unknown> = {}, via = "key:reminders"): Notice => noticeOf({
  id, content: `${title}, in detail.`, createdAt: new Date(Date.now() - 120_000).toISOString(), createdVia: via, types: ["parachute/notification"],
  metadata: { title, for: ME, ...meta },
}, { key: rec.key, vault: "kitchen" }, ME)!;

let calls: { url: string; method: string; body: unknown }[] = [];
let answer: (url: string, method: string) => Response = () => new Response("{}", { status: 200 });
beforeEach(() => {
  calls = [];
  answer = () => new Response("{}", { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return answer(String(input), init?.method ?? "GET");
  }));
  book.snapshot(rec.key, [n("01A", "Water the plants", { target: "Garden/Ferns" }), n("01B", "Backup failed", {}, "key:nightly-backup"), n("01C", "Spoof", {}, "key:Parachute")]);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); book.drop(rec.key); });

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const show = (onClose = () => {}) => render(<MemoryRouter initialEntries={["/"]}><Routes><Route path="*" element={<><InboxSheet onClose={onClose} /><Where /></>} /></Routes></MemoryRouter>);
const patches = () => calls.filter((c) => c.method === "PATCH");

describe("the inbox sheet", () => {
  it("lists each unread one under the shell's frame line, which the writer can't set", () => {
    show();
    const list = screen.getByRole("list", { name: "Unread" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/^reminders · kitchen/)).toBeTruthy();
    expect(screen.getByText(/^nightly-backup · kitchen/)).toBeTruthy();
    expect(screen.getByText(/^an app calling itself "Parachute" · kitchen/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Inbox · 3 unread/ })).toBeTruthy();
  });
  it("a tap opens the target and marks it read (read_at alone); it leaves the list at once", async () => {
    const closed = vi.fn();
    show(closed);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Water the plants/ })); });
    expect(screen.getByTestId("where").textContent).toBe(`/v/${rec.key}/n/Garden%2FFerns`);
    expect(closed).toHaveBeenCalled();
    expect(patches()).toEqual([{ url: "https://hub.example/vault/kitchen/api/notes/01A", method: "PATCH", body: { metadata: { read_at: expect.any(String) }, force: true } }]);
    expect(book.unread().map((x) => x.id)).toEqual(["01C", "01B"].sort().reverse());
  });
  it("one with no target is read where it is: Mark read", async () => {
    show();
    const item = screen.getByRole("button", { name: /Backup failed/ }).closest("li")!;
    await act(async () => { fireEvent.click(within(item as HTMLElement).getByRole("button", { name: "Mark read" })); });
    expect(patches().map((c) => c.url)).toEqual(["https://hub.example/vault/kitchen/api/notes/01B"]);
    await waitFor(() => expect(screen.queryByText("Backup failed")).toBeNull());
  });
  it("Mark all read writes each one", async () => {
    show();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mark all read" })); });
    await waitFor(() => expect(patches()).toHaveLength(3));
    expect(screen.getByText("Nothing new.")).toBeTruthy();
  });
  it("Mute this source: the hub's mute for that source in that vault, and what came of it in plain words", async () => {
    answer = (_u, m) => (m === "PUT" ? new Response(JSON.stringify({ error: "shell_required", message: "x" }), { status: 403 }) : new Response("{}"));
    show();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mute nightly-backup" })); });
    expect(calls.find((c) => c.method === "PUT")).toEqual({ url: "https://hub.example/account/push/mutes", method: "PUT", body: { vault: "kitchen", source: "nightly-backup" } });
    expect((await screen.findByRole("status")).textContent).toBe("hub.example lets only Parachute's own app change mutes. Mute it from the app on your phone or computer.");
    // still listed: a mute stops pushes, not the inbox
    expect(screen.getByText("Backup failed")).toBeTruthy();
  });
  it("says each mute outcome plainly", () => {
    const x = n("01Z", "x");
    expect(muteLine({ status: "muted" }, x)).toBe("Muted reminders in kitchen. Its notifications still list here; none reach your devices.");
    expect(muteLine({ status: "unreachable" }, x)).toBe("hub.example couldn't be reached. Try again in a moment.");
    expect(muteLine({ status: "refused", reason: "vault: the vault's name" }, x)).toBe("hub.example refused: vault: the vault's name");
  });
});
