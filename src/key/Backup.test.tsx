// Back up your key (DESIGN-t570.md B): the recovery key shows only when asked, after what the device asks (its
// Parachute PIN, when that is what confirms here; a PIN kept on a device that confirms with its unlock isn't asked); it goes from the screen after two minutes; a copy leaves the clipboard after one, and
// only if it is still the key there; it never reaches storage. The device's native side is faked here (the Tauri
// bridge): its own gate has Rust tests (key.rs).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { generateSecretKey } from "nostr-tools/pure";
import { nsecEncode } from "nostr-tools/nip19";
import { BackUp, CLIPBOARD_MS, SHOWN_MS } from "./Backup";

const SECRET = nsecEncode(generateSecretKey());
// the PIN confirms here (Confirm with the PIN); `pinKept`: one kept on a device that confirms with its unlock
let passcodeKept = false;
let pinKept = false;
const asked: { cmd: string; args: unknown }[] = [];
const fake = async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
  asked.push({ cmd, args });
  if (cmd === "screen_private") return undefined;
  if (cmd === "levels_status") return { levels: {}, passcode: passcodeKept || pinKept, confirm: passcodeKept ? "pin" : "unlock", locked: false, left_ms: null };
  if (cmd === "key_backup") {
    if (passcodeKept && args?.passcode !== "2468") throw { code: "passcode", message: "That passcode isn't it." };
    return SECRET;
  }
  throw new Error(`not faked: ${cmd}`);
};
const invoke = vi.fn(fake);
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

let clip = "";
beforeEach(() => {
  (window as unknown as { __TAURI_INTERNALS__: object }).__TAURI_INTERNALS__ = {};
  passcodeKept = false; pinKept = false; asked.length = 0; clip = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { clip = t; }, readText: async () => clip } });
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__; });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); for (let i = 0; i < 20; i++) await Promise.resolve(); });
const shown = () => screen.queryByLabelText("Your recovery key");
/** What the shell was last told about keeping the screen private (Android's FLAG_SECURE), or undefined if never. */
const isPrivate = () => (asked.filter((a) => a.cmd === "screen_private").at(-1)?.args as { on: boolean } | undefined)?.on;
const reveal = async () => { fireEvent.click(screen.getByRole("button", { name: /Show (my recovery key|it again)/ })); await flush(); };
const setVisibility = async (state: "hidden" | "visible") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await flush();
};

describe("Back up your key", () => {
  it("shows nothing until asked, then the key; hides it after two minutes; never stores it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BackUp />);
    await flush();
    expect(shown()).toBeNull();
    expect(document.body.textContent).not.toContain(SECRET);
    fireEvent.click(screen.getByRole("button", { name: "Show my recovery key" }));
    await flush();
    expect(shown()?.textContent).toBe(SECRET);
    // Settings' Back up is never the step after Make your key: the shell asks the unlock
    expect(asked.find((a) => a.cmd === "key_backup")?.args).toEqual({ passcode: null, step: false });
    const stored = [localStorage, sessionStorage].flatMap((s) => Array.from({ length: s.length }, (_, i) => s.getItem(s.key(i)!) ?? ""));
    expect(stored.join("\n")).not.toContain(SECRET);
    await act(async () => { vi.advanceTimersByTime(SHOWN_MS); });
    expect(shown()).toBeNull();
    expect(document.body.textContent).not.toContain(SECRET);
  });

  it("clears the clipboard a minute after Copy, only when the key is still there", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BackUp />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Show my recovery key" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await flush();
    expect(clip).toBe(SECRET);
    await act(async () => { vi.advanceTimersByTime(CLIPBOARD_MS); });
    await flush();
    expect(clip).toBe("");
    // someone's own copy after it is left alone
    fireEvent.click(screen.getByRole("button", { name: /^Cop/ }));
    await flush();
    clip = "a shopping list";
    await act(async () => { vi.advanceTimersByTime(CLIPBOARD_MS); });
    await flush();
    expect(clip).toBe("a shopping list");
  });

  it("a PIN kept on a device that confirms with its unlock isn't asked: the unlock alone (T-765)", async () => {
    pinKept = true;
    render(<BackUp />);
    await flush();
    expect(screen.queryByLabelText("Your Parachute PIN")).toBeNull();
    const button = screen.getByRole("button", { name: "Show my recovery key" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await flush();
    expect(asked.find((a) => a.cmd === "key_backup")?.args).toEqual({ passcode: null, step: false });
    expect(shown()?.textContent).toBe(SECRET);
  });

  it("asks this device's PIN when it confirms with it, and says when it's wrong", async () => {
    passcodeKept = true;
    render(<BackUp />);
    await flush();
    const button = screen.getByRole("button", { name: "Show my recovery key" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Your Parachute PIN"), { target: { value: "1111" } });
    fireEvent.click(button);
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("That passcode isn't it.");
    expect(shown()).toBeNull();
    fireEvent.change(screen.getByLabelText("Your Parachute PIN"), { target: { value: "2468" } });
    fireEvent.click(button);
    await flush();
    expect(shown()?.textContent).toBe(SECRET);
    expect((screen.queryByLabelText("Your Parachute PIN") as HTMLInputElement | null)).toBeNull();
  });

  it("right after Make your key: I saved it once shown, and a quick check of its last characters", async () => {
    const done = vi.fn();
    render(<BackUp fresh onDone={done} />);
    await flush();
    expect(screen.getByText("Later is in Settings → You → Your key.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "I saved it" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show my recovery key" }));
    await flush();
    expect(asked.find((a) => a.cmd === "key_backup")?.args).toEqual({ passcode: null, step: true });
    const check = screen.getByLabelText("Check you have it: type its last 6 characters");
    fireEvent.change(check, { target: { value: "zzzzzz" } });
    expect(screen.getByRole("status").textContent).toBe("Not quite. Look again.");
    fireEvent.change(check, { target: { value: SECRET.slice(-6) } });
    expect(screen.getByRole("status").textContent).toBe("That's it.");
    fireEvent.click(screen.getByRole("button", { name: "I saved it" }));
    expect(done).toHaveBeenCalledWith(true);
    expect(shown()).toBeNull();
  });
});

describe("the step after Make your key, once its 10 minutes are over", () => {
  it("asks the passcode when the shell says it's needed, and shows the key with it", async () => {
    passcodeKept = true;
    render(<BackUp fresh onDone={() => {}} />);
    await flush();
    expect(screen.queryByLabelText("Your Parachute PIN")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show my recovery key" }));
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("That passcode isn't it.");
    fireEvent.change(screen.getByLabelText("Your Parachute PIN"), { target: { value: "2468" } });
    fireEvent.click(screen.getByRole("button", { name: "Show my recovery key" }));
    await flush();
    expect(shown()?.textContent).toBe(SECRET);
  });
});

// F2(b): Android keeps the window out of screenshots, recording and the recent-apps picture (FLAG_SECURE) only while the
// recovery key is on screen, and always lets it go once the key is gone.
describe("the screen kept private while the recovery key shows", () => {
  afterEach(() => { delete (document as unknown as { visibilityState?: string }).visibilityState; });

  it("goes private before the key is asked for, and stays capturable until then", async () => {
    render(<BackUp />);
    await flush();
    expect(isPrivate()).toBeUndefined();
    await reveal();
    const order = asked.map((a) => a.cmd).filter((c) => c === "screen_private" || c === "key_backup");
    expect(order.slice(0, 2)).toEqual(["screen_private", "key_backup"]);
    expect(asked.find((x) => x.cmd === "screen_private")?.args).toEqual({ on: true });
    expect(isPrivate()).toBe(true);
  });

  it("lets go on Hide", async () => {
    render(<BackUp />);
    await flush();
    await reveal();
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    await flush();
    expect(shown()).toBeNull();
    expect(isPrivate()).toBe(false);
  });

  it("lets go when the key hides itself after two minutes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BackUp />);
    await flush();
    await reveal();
    expect(isPrivate()).toBe(true);
    await act(async () => { vi.advanceTimersByTime(SHOWN_MS); });
    await flush();
    expect(shown()).toBeNull();
    expect(isPrivate()).toBe(false);
  });

  it("lets go when the screen goes (Done, leaving Settings)", async () => {
    const { unmount } = render(<BackUp />);
    await flush();
    await reveal();
    unmount();
    await flush();
    expect(isPrivate()).toBe(false);
  });

  it("lets go when the key was refused (a wrong passcode)", async () => {
    passcodeKept = true;
    render(<BackUp />);
    await flush();
    fireEvent.change(screen.getByLabelText("Your Parachute PIN"), { target: { value: "1111" } });
    await reveal();
    expect(shown()).toBeNull();
    expect(asked.some((a) => a.cmd === "screen_private" && (a.args as { on: boolean }).on)).toBe(true);
    expect(isPrivate()).toBe(false);
  });

  it("lets go on I saved it", async () => {
    render(<BackUp fresh onDone={() => {}} />);
    await flush();
    await reveal();
    fireEvent.click(screen.getByRole("button", { name: "I saved it" }));
    await flush();
    expect(isPrivate()).toBe(false);
  });

  it("leaving the app hides the key, private until the app is back (the recent-apps picture never holds it)", async () => {
    render(<BackUp />);
    await flush();
    await reveal();
    await setVisibility("hidden");
    expect(shown()).toBeNull();
    expect(document.body.textContent).not.toContain(SECRET);
    expect(isPrivate()).toBe(true);
    await setVisibility("visible");
    expect(isPrivate()).toBe(false);
  });

  it("lets go when the screen goes while the key is still being asked for", async () => {
    let answer: (s: string) => void = () => {};
    const { unmount } = render(<BackUp />);
    await flush();
    invoke.mockImplementation(async (cmd, args) => {
      asked.push({ cmd, args });
      if (cmd === "key_backup") return new Promise<string>((r) => { answer = r; });
      return undefined;
    });
    try {
      await reveal();
      expect(isPrivate()).toBe(true);
      unmount();
      await act(async () => { answer(SECRET); });
      await flush();
      expect(isPrivate()).toBe(false);
      expect(document.body.textContent).not.toContain(SECRET);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  // Android 10 and older (and some phones' PIN screen): the device unlock is its own activity, so the page is hidden
  // while the key is asked for, and the answer can come back before the page is visible again
  const pendingKey = () => {
    const box = { answer: (_: string) => {} };
    invoke.mockImplementation(async (cmd, args) => {
      asked.push({ cmd, args });
      if (cmd === "key_backup") return new Promise<string>((r) => { box.answer = r; });
      return undefined;
    });
    return box;
  };

  it("a key that comes back while the app is hidden waits, undrawn and private, and shows once the app is back", async () => {
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await setVisibility("hidden"); // the unlock's screen
      await act(async () => { box.answer(SECRET); });
      await flush();
      expect(document.body.textContent).not.toContain(SECRET);
      expect(isPrivate()).toBe(true);
      await setVisibility("visible");
      expect(shown()?.textContent).toBe(SECRET);
      expect(isPrivate()).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Hide" }));
      await flush();
      expect(isPrivate()).toBe(false);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("a waiting key's two minutes run from when it came: past them it's dropped, never drawn", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await setVisibility("hidden");
      await act(async () => { box.answer(SECRET); });
      await flush();
      await act(async () => { vi.advanceTimersByTime(SHOWN_MS + 1_000); });
      await flush();
      expect(isPrivate()).toBe(true); // away: private until the app is back
      await setVisibility("visible");
      expect(shown()).toBeNull();
      expect(document.body.textContent).not.toContain(SECRET);
      expect(isPrivate()).toBe(false);
      expect(screen.getByRole("alert").textContent).toBe("Two minutes passed, so it wasn't shown.");
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("past its two minutes a waiting key is never drawn, even when timers were paused in the background", async () => {
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await setVisibility("hidden");
      await act(async () => { box.answer(SECRET); });
      await flush();
      vi.useFakeTimers({ toFake: ["Date"] }); // the clock moves on; the hide timer never ran (a paused webview)
      vi.setSystemTime(Date.now() + SHOWN_MS + 1_000);
      await setVisibility("visible");
      expect(shown()).toBeNull();
      expect(document.body.textContent).not.toContain(SECRET);
      expect(screen.getByRole("alert").textContent).toBe("Two minutes passed, so it wasn't shown.");
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("an expired waiting key dropped on a return before anything was drawn still lets the window go", async () => {
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await setVisibility("hidden");
      vi.useFakeTimers({ toFake: ["Date"] });
      await act(async () => {
        box.answer(SECRET);
        for (let i = 0; i < 20; i++) await Promise.resolve(); // the key waits; React hasn't drawn `away` yet
        vi.setSystemTime(Date.now() + SHOWN_MS + 1_000);
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flush();
      expect(shown()).toBeNull();
      expect(isPrivate()).toBe(false);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("leaving and coming back before a just-arrived key is drawn hides it and lets the window go", async () => {
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await act(async () => {
        box.answer(SECRET);
        for (let i = 0; i < 20; i++) await Promise.resolve(); // the key is set, not yet drawn
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flush();
      expect(shown()).toBeNull();
      expect(isPrivate()).toBe(false);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("a waiting key shown within its two minutes stays only for what is left of them", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await setVisibility("hidden");
      await act(async () => { box.answer(SECRET); });
      await flush();
      await act(async () => { vi.advanceTimersByTime(SHOWN_MS - 30_000); });
      await setVisibility("visible");
      expect(shown()?.textContent).toBe(SECRET);
      expect(isPrivate()).toBe(true);
      await act(async () => { vi.advanceTimersByTime(31_000); });
      await flush();
      expect(shown()).toBeNull();
      expect(isPrivate()).toBe(false);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("a key that lands hidden, with the app back before anything is drawn, shows private", async () => {
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await act(async () => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        box.answer(SECRET);
        for (let i = 0; i < 20; i++) await Promise.resolve();
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flush();
      expect(shown()?.textContent).toBe(SECRET);
      expect(isPrivate()).toBe(true);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("leaving the app in the same moment the key lands still hides it", async () => {
    render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await act(async () => {
        box.answer(SECRET);
        for (let i = 0; i < 20; i++) await Promise.resolve(); // the key is set, not yet drawn
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flush();
      expect(shown()).toBeNull();
      expect(isPrivate()).toBe(true);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("the screen going in the same moment a key lands hidden still lets the window go", async () => {
    const { unmount } = render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await setVisibility("hidden");
      await act(async () => {
        box.answer(SECRET);
        for (let i = 0; i < 20; i++) await Promise.resolve();
        unmount();
      });
      await flush();
      expect(isPrivate()).toBe(false);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("a waiting key goes with the screen, never drawn, and the window lets go", async () => {
    const { unmount } = render(<BackUp />);
    await flush();
    const box = pendingKey();
    try {
      await reveal();
      await setVisibility("hidden");
      await act(async () => { box.answer(SECRET); });
      await flush();
      unmount();
      await flush();
      expect(isPrivate()).toBe(false);
      expect(document.body.textContent).not.toContain(SECRET);
    } finally { invoke.mockReset(); invoke.mockImplementation(fake); }
  });

  it("leaving and coming back quickly with the key showing hides it and lets go", async () => {
    render(<BackUp />);
    await flush();
    await reveal();
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(shown()).toBeNull();
    expect(isPrivate()).toBe(false);
  });

  it("each load of the app starts capturable (a reload while the key showed runs no cleanup)", async () => {
    vi.resetModules();
    await import("./key");
    await flush();
    expect(asked.filter((a) => a.cmd === "screen_private").map((a) => a.args)).toEqual([{ on: false }]);
  });

  it("leaving the app with no key showing changes nothing", async () => {
    render(<BackUp />);
    await flush();
    await setVisibility("hidden");
    await setVisibility("visible");
    expect(isPrivate()).toBeUndefined();
  });
});
