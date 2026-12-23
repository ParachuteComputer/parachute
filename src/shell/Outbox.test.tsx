// The outbox as the person sees it (shell/Outbox.tsx): a quiet line only while something waits or needs them, its
// words, and the ask before signing out of a vault with unsent work. The real store, in memory.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "../vault/outbox/store";
import type { OutboxItem } from "../vault/outbox/types";
import { ulid } from "../vault/outbox/ulid";
import { OutboxLine, useSignOutGuard } from "./Outbox";
import { saveVault, type VaultRecord } from "../vault/store";

let store: OutboxStore;
const item = (state: OutboxItem["state"], key = "kitchen", path = "Notes/Walk"): OutboxItem => { const id = ulid(); return { id, record: id, kind: "create", vault: { origin: "http://hub", name: key, key, account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: { path, body: "words" }, state, tries: 0, ...(state === "rejected" ? { last: "Your vault refused it: no." } : {}) }; };

beforeEach(async () => { store = createOutboxStore(memoryBackend()); await store.ready(); setDeviceOutbox(store); });
afterEach(() => { cleanup(); setDeviceOutbox(null); document.documentElement.classList.remove("outbox-showing"); });

describe("the foot line", () => {
  it("says nothing while nothing waits, then counts quietly; a tap opens the sheet", async () => {
    render(<MemoryRouter><OutboxLine /></MemoryRouter>);
    expect(screen.queryByRole("complementary", { name: "Waiting to send" })).toBeNull();
    await act(async () => { await store.put(item("waiting")); await store.put(item("waiting")); await store.put(item("rejected", "kitchen", "Notes/Bad")); });
    const line = screen.getByRole("button", { name: "2 waiting to send · 1 needs you" });
    expect(document.documentElement.classList.contains("outbox-showing")).toBe(true);
    fireEvent.click(line);
    const sheet = screen.getByRole("dialog", { name: "Waiting to send" });
    expect(sheet.textContent).toContain("Your vault refused it: no.");
    // (Save as plain note too, when the vault is signed in here)
    expect(screen.getByRole("button", { name: "Save as file" })).toBeTruthy();
    // Discard asks once more before anything goes
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(store.all()).toHaveLength(3);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Discard" })); });
    await act(async () => {});
    expect(store.all()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "2 waiting to send" })).toBeTruthy();
  });
});

describe("the sheet's first line (T-700 R2)", () => {
  const open = async (...states: OutboxItem["state"][]) => {
    await store.put(item(states[0]!));
    for (const st of states.slice(1)) await store.put(item(st));
    render(<MemoryRouter><OutboxLine /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /waiting to send|need/ }));
    return screen.getByRole("dialog", { name: "Waiting to send" }).querySelector("p.quiet")!.textContent;
  };
  it("only waiting: it goes when the vault can be reached", async () => {
    expect(await open("waiting")).toBe("Kept on this device. It goes to your vault when it can be reached.");
  });
  it("held for a sign-in that ended (a 401): no promise it goes by itself", async () => {
    const line = await open("needs-sign-in");
    expect(line).toBe("Kept on this device. It goes once you sign in again with write access.");
    expect(line).not.toContain("when it can be reached");
  });
  it("both: each said as it is", async () => {
    expect(await open("waiting", "needs-sign-in")).toBe("Kept on this device. What waits goes when your vault can be reached; what needs a sign-in goes once you sign in again with write access.");
  });
  it("all three: none left unsaid", async () => {
    expect(await open("waiting", "needs-sign-in", "conflict")).toBe("Kept on this device. What waits goes when your vault can be reached; what needs a sign-in goes once you sign in again with write access; what needs you goes only once you choose what to do with it.");
  });
  it("refused: it waits on the person's choice", async () => {
    expect(await open("rejected")).toBe("Kept on this device. What needs you goes only once you choose what to do with it.");
  });
});

function Guarded({ v, out }: { v: VaultRecord; out: (v: VaultRecord) => void }) {
  const g = useSignOutGuard(out);
  return <>{g.sheet}<button type="button" onClick={() => g.ask(v)}>Sign out</button></>;
}

describe("signing out", () => {
  const v = { key: "kitchen", vault: "kitchen" } as VaultRecord;
  it("with nothing unsent: at once", async () => {
    const out = vi.fn();
    render(<Guarded v={v} out={out} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    expect(out).toHaveBeenCalledOnce();
  });
  it("with unsent work: asks first, and only Sign out anyway signs out and drops it", async () => {
    await store.put(item("waiting"));
    await store.put(item("waiting", "letters"));
    const out = vi.fn();
    render(<Guarded v={v} out={out} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out" })); });
    expect(out).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Sign out of kitchen" }).textContent).toContain("1 thing hasn't reached kitchen yet");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out anyway" })); });
    await act(async () => {});
    expect(out).toHaveBeenCalledOnce();
    expect(store.all().map((i) => i.vault.key)).toEqual(["letters"]);
  });
});

describe("signing out of a whole Parachute", () => {
  it("asks when any of its vaults has unsent work, and signs out of every one", async () => {
    await store.put(item("waiting", "letters"));
    const out = vi.fn();
    function All() { const g = useSignOutGuard(out); return <>{g.sheet}<button type="button" onClick={() => g.ask([{ key: "kitchen", vault: "kitchen" } as VaultRecord, { key: "letters", vault: "letters" } as VaultRecord], "Home")}>Sign out of Home</button></>; }
    render(<All />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out of Home" })); });
    expect(out).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Sign out of Home" }).textContent).toContain("1 thing hasn't reached Home yet");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sign out anyway" })); });
    await act(async () => {});
    expect(out.mock.calls.map((c) => (c[0] as VaultRecord).key)).toEqual(["kitchen", "letters"]);
    expect(store.all()).toHaveLength(0);
  });
});

describe("waiting for a sign-in that may not come", () => {
  it("can be saved as a file or discarded", async () => {
    await act(async () => { await store.put({ ...item("needs-sign-in"), last: "Sign in to kitchen again to send this." }); });
    render(<MemoryRouter><OutboxLine /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    expect(screen.getByRole("button", { name: "Save as file" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Discard" })); });
    await act(async () => {});
    expect(store.all()).toHaveLength(0);
  });
});

describe("a write the vault refused alone (403)", () => {
  const token = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
  const open = async (account: string | null) => {
    saveVault({ issuer: "http://hub", vault: "kitchen", tokenEndpoint: "http://hub/oauth/token", clientId: "c", accessToken: token("me"), refreshToken: "r", scope: "vault:kitchen:write", addedAt: "" });
    const no = item("needs-sign-in"), later = { ...item("waiting"), record: no.record, kind: "change" as const };
    await store.put({ ...no, vault: { ...no.vault, account }, refused: "this-one", last: "Your vault didn't allow this one: tag." });
    await store.put(later);
    await store.put({ ...item("waiting", "kitchen", "Notes/After"), after: [later.id] });
    await store.put(item("waiting", "kitchen", "Notes/Else"));
    render(<MemoryRouter><OutboxLine /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "3 waiting to send · 1 needs you" }));
    return screen.getByRole("dialog", { name: "Waiting to send" });
  };
  afterEach(() => { localStorage.clear(); });
  it("asks for a choice, not a sign-in; what is held behind it, each in turn, says so; Try again is there", async () => {
    const sheet = await open("me");
    expect(sheet.querySelector("p.quiet")!.textContent).toBe("Kept on this device. What waits goes when your vault can be reached; what needs you goes only once you choose what to do with it.");
    const rows = [...sheet.querySelectorAll('[aria-label="Waiting"] li')].map((l) => l.textContent!.includes("goes after one that needs you"));
    expect(rows).toEqual([true, true, false]);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
  it("written under another account than the one signed in now: no Try again that would do nothing", async () => {
    await open("someone-else");
    expect(screen.getByRole("button", { name: "Sign in to kitchen" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save as file" })).toBeTruthy();
  });
});

describe("an applet's grant, when its item goes", () => {
  it("sends under the scope it was queued with, and not after the grant changed", async () => {
    const { allowedNow } = await import("../vault/outbox");
    const { deviceGrants } = await import("../applet/grants");
    const subject = "kitchen\u0000sha256:probe";
    deviceGrants().grant(subject, "Notes/:create", "<html>");
    const it = { ...item("waiting"), subject: { kind: "applet" as const, subject, name: "Probe", create: ["Notes/"], update: [], scope: "Notes/:create" } };
    expect(allowedNow(it, "Notes/Walk")).toBeNull();
    deviceGrants().grant(subject, "Notes/:create Letters/:create", "<html>");
    expect(allowedNow(it, "Notes/Walk")).toContain("allowed differently now");
    deviceGrants().revoke(subject);
    expect(allowedNow(it, "Notes/Walk")).toContain("no longer allowed");
  });
});

describe("queued attachments in the Outbox sheet (T-684)", () => {
  it("shows the queued attachment filename, MIME type, and target note", async () => {
    const id = ulid();
    await store.put({
      id,
      record: "note-1",
      kind: "attach",
      vault: { origin: "http://hub", name: "kitchen", key: "kitchen", account: null },
      subject: { kind: "applet", subject: "kitchen\u0000app", name: "Notes", create: ["Recipes/"], update: ["Recipes/"] },
      madeAt: new Date().toISOString(),
      payload: { path: "Recipes/Soup" },
      blobs: [{ key: "file", type: "image/png", size: 4096, name: "bowl.png", width: 800, height: 600 }],
      state: "waiting",
      tries: 0,
    });
    render(<MemoryRouter><OutboxLine /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "1 waiting to send" }));
    const sheet = screen.getByRole("dialog", { name: "Waiting to send" });
    expect(sheet.textContent).toContain("bowl.png");
    expect(sheet.textContent).toContain("image/png");
    expect(sheet.textContent).toContain("on Soup");
  });
});

describe("user-facing outbox pill count (T-601)", () => {
  it("counts 2 offline captures as '2 waiting to send' even with follow-up attach, change, follow-up kind, and housekeeping items", async () => {
    const cap1 = item("waiting", "personal", "Inbox/First capture");
    const cap2 = item("waiting", "personal", "Inbox/Voice note 2026-12-15 10-00");
    // follow-up attach & field change on cap2's queued create
    const cap2Attach: OutboxItem = {
      id: ulid(), record: cap2.record, kind: "attach",
      vault: cap2.vault, subject: cap2.subject, madeAt: cap2.madeAt,
      payload: { path: cap2.payload.path }, after: [cap2.id],
      blobs: [{ key: "file", type: "audio/ogg", size: 2048, name: "voice.ogg" }],
      state: "waiting", tries: 0,
    };
    const cap2Seconds: OutboxItem = {
      id: ulid(), record: cap2.record, kind: "change",
      vault: cap2.vault, subject: cap2.subject, madeAt: cap2.madeAt,
      payload: { path: cap2.payload.path, fields: { seconds: 12 } }, after: [cap2.id],
      state: "waiting", tries: 0,
    };
    // internal bookkeeping: housekeeping settings record and follow-up item
    const housekeeping = item("waiting", "personal", "Parachute/Settings/Capture");
    const followUp: OutboxItem = { ...item("waiting", "personal", "Inbox/Internal"), kind: "follow-up" };
    for (const x of [cap1, cap2, cap2Attach, cap2Seconds, housekeeping, followUp]) await store.put(x);

    render(<MemoryRouter><OutboxLine /></MemoryRouter>);
    const pill = screen.getByRole("button", { name: "2 waiting to send" });
    expect(pill).toBeTruthy();
    fireEvent.click(pill);
    const sheet = screen.getByRole("dialog", { name: "Waiting to send" });
    const rows = sheet.querySelectorAll("section[aria-label='Waiting'] li");
    expect(rows).toHaveLength(2);
  });

  it("collapses duplicate queued edits on the same existing note and hides pill for housekeeping-only items", async () => {
    await store.put(item("waiting", "personal", "Parachute/Settings/Capture"));
    render(<MemoryRouter><OutboxLine /></MemoryRouter>);
    expect(screen.queryByRole("complementary", { name: "Waiting to send" })).toBeNull();

    const recId = ulid();
    const edit1: OutboxItem = { ...item("waiting", "personal", "Notes/Plan"), record: recId, kind: "change" };
    const edit2: OutboxItem = { ...item("waiting", "personal", "Notes/Plan"), record: recId, kind: "change" };
    await act(async () => { await store.put(edit1); await store.put(edit2); });
    expect(screen.getByRole("button", { name: "1 waiting to send" })).toBeTruthy();
  });
});

describe("OutboxSheet modal focus trap and Escape handling (NEW-3)", () => {
  it("marks background iframe inert, traps Tab inside the dialog, and closes on Escape restoring trigger focus", async () => {
    await store.put(item("waiting"));
    const { container } = render(
      <MemoryRouter>
        <div>
          <iframe title="Applet frame" />
          <OutboxLine />
        </div>
      </MemoryRouter>,
    );
    const trigger = screen.getByRole("button", { name: "1 waiting to send" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Waiting to send" });
    const iframe = container.querySelector("iframe")!;
    expect(iframe.hasAttribute("inert")).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);

    const sendBtn = screen.getByRole("button", { name: "Send now" });
    const closeBtn = screen.getByRole("button", { name: "Close" });
    // Tab wraps from last button back to first inside dialog (never escaping to iframe)
    closeBtn.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(sendBtn);
    // Shift+Tab wraps from first back to last
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(closeBtn);

    // Escape closes sheet, clears inert, and restores focus to trigger
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Waiting to send" })).toBeNull();
    expect(iframe.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});
