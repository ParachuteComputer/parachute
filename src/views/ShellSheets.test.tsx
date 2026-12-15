// @vitest-environment jsdom
// The shell's taps and its own sheet for another approval (T-765, docs/design/KEYRING.md "Approving inside an applet"):
// the real hook over a real frame element, with the browser's activation flag and the clock the test's.
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShellSheets, useTaps } from "./ShellSheets";

let frame: HTMLIFrameElement;
let now = 0;
const activation = (isActive: boolean) => Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive } });
const tapped = () => { activation(true); frame.focus(); };

beforeEach(() => {
  now = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  frame = document.createElement("iframe");
  document.body.append(frame);
  // jsdom lays nothing out: the frame is on screen
  frame.getClientRects = () => [{}] as unknown as DOMRectList;
  tapped();
});
afterEach(() => { cleanup(); frame.remove(); vi.restoreAllMocks(); });

describe("a tap in the applet", () => {
  const taps = () => renderHook(() => useTaps(() => frame)).result.current;

  it("is fresh once, then spent for its 5 seconds: the shell's sheet may ask, nothing is refused", () => {
    const t = taps();
    expect(t.tap()).toBe(true);
    expect(t.tap()).toBe("spent");
    now += 4999;
    expect(t.tap()).toBe("spent");
    now += 1;
    expect(t.tap()).toBe(true);
  });

  it("pays for one approve and one deny, each on its own", () => {
    const t = taps();
    expect(t.tap("approve")).toBe(true);
    expect(t.tap("deny")).toBe(true);
    expect(t.tap("deny")).toBe("spent");
    expect(t.tap("approve")).toBe("spent");
  });

  it("a press on a shell sheet is no fresh tap in the applet: both allowances start their 5 seconds again", () => {
    const t = taps();
    expect(t.tap()).toBe(true);
    now += 4000;
    t.pressed(false);
    now += 2000; // 6 s after the tap, 2 s after the press
    expect(t.tap()).toBe("spent");
    expect(t.tap("deny")).toBe("spent");
    now += 3000;
    expect(t.tap()).toBe(true);
  });

  it("after a no (a Cancel, a cancelled unlock) the sheet is shut for 5 seconds: again, not spent", () => {
    const t = taps();
    expect(t.tap()).toBe(true);
    t.pressed(true);
    expect(t.tap()).toBe("again");
    expect(t.tap("deny")).toBe("again");
    now += 4999;
    expect(t.tap()).toBe("again");
    now += 1;
    expect(t.tap()).toBe(true);
  });

  it("is none without live activation, without the focus in its frame, or with its frame off screen", () => {
    const t = taps();
    activation(false);
    expect(t.tap()).toBe(false);
    activation(true);
    (document.activeElement as HTMLElement).blur();
    expect(t.tap()).toBe(false);
    frame.focus();
    frame.getClientRects = () => [] as unknown as DOMRectList;
    expect(t.tap()).toBe(false);
  });
});

describe("the shell's sheet for another approval", () => {
  function Host({ got }: { got: (s: ReturnType<typeof useShellSheets>) => void }) {
    const s = useShellSheets(() => frame);
    got(s);
    return s.ui;
  }
  const mount = () => {
    let s!: ReturnType<typeof useShellSheets>;
    render(<Host got={(x) => { s = x; }} />);
    return () => s;
  };
  const ask = { applet: "Rooms", act: "Approve" as const, lead: "Approve a powerful credential", what: "Uni: dns-zone · dns.edit, 10 min, 1 use." };

  it("says whose it is and what it is in the shell's words, starts on Cancel, and Cancel shuts it for 5 seconds", async () => {
    const s = mount();
    expect(s().shell.tap()).toBe(true);
    let said: Promise<string> = Promise.resolve("");
    act(() => { said = s().shell.another(ask); });
    const sheet = screen.getByRole("dialog", { name: "Another approval from Rooms" });
    expect(sheet.textContent).toContain("Approve a powerful credential");
    expect(sheet.textContent).toContain("Uni: dns-zone · dns.edit, 10 min, 1 use.");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    // one sheet at a time: a second ask is answered at once, and the first stays
    await expect(s().shell.another(ask)).resolves.toBe("busy");
    await expect(s().shell.secret({ requester: "Uni", rid: "r", name: "n", label: "l", purpose: "", store: "s", keep_days: 1, expires: 0 })).resolves.toBeNull();
    // Approve waits out the settle (ui/press.ts, 0.7 s): a tap that was on its way doesn't answer it
    expect(screen.getByRole("button", { name: "Approve" }).getAttribute("aria-disabled")).toBe("true");
    act(() => { screen.getByRole("button", { name: "Cancel" }).click(); });
    await expect(said).resolves.toBe("no");
    expect(screen.queryByRole("dialog")).toBeNull();
    tapped();
    expect(s().shell.tap()).toBe("again");
    now += 5000;
    expect(s().shell.tap()).toBe(true);
  });

  it("a deny's sheet says denial and Deny; a cancelled unlock shuts the sheets as a Cancel does", () => {
    const s = mount();
    act(() => { void s().shell.another({ ...ask, act: "Deny", lead: "Deny a powerful credential" }); });
    expect(screen.getByRole("dialog", { name: "Another denial from Rooms" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deny" })).toBeTruthy();
    act(() => { s().cancel(); });
    now += 6000;
    tapped();
    expect(s().shell.tap()).toBe(true);
    s().shell.cancelled();
    expect(s().shell.tap()).toBe("again");
  });

  it("a press on the secret, trust or passcode sheet is no fresh tap either, and a Cancel on one shuts the sheets", async () => {
    const s = mount();
    const view = { requester: "Uni", rid: "r", name: "n", label: "l", purpose: "", store: "s", keep_days: 1, expires: 0 };
    const cancelOn = async (open: () => Promise<unknown>) => {
      now += 6000; tapped();
      expect(s().shell.tap()).toBe(true);
      now += 4000;
      let said: Promise<unknown> = Promise.resolve();
      act(() => { said = open(); });
      act(() => { screen.getByRole("button", { name: "Cancel" }).click(); });
      await expect(said).resolves.toBeNull();
      now += 2000; tapped(); // 6 s after the tap, 2 s after the Cancel
      expect(s().shell.tap()).toBe("again");
    };
    await cancelOn(() => s().shell.secret(view));
    await cancelOn(() => s().shell.trust({ applet: "Rooms", key: "npub1x" }));
    await cancelOn(() => s().shell.passcode({ what: "Approve", wrong: null }));
    // and a yes on one (a secret sent) starts the 5 seconds again without shutting them
    now += 6000; tapped();
    expect(s().shell.tap()).toBe(true);
    now += 4000;
    let sent: Promise<unknown> = Promise.resolve();
    act(() => { sent = s().shell.secret(view); });
    fireEvent.change(screen.getByPlaceholderText("Paste or type it here"), { target: { value: "soil" } });
    act(() => { screen.getByRole("button", { name: "Send sealed" }).click(); });
    await expect(sent).resolves.toBe("soil");
    now += 2000; tapped();
    expect(s().shell.tap()).toBe("spent");
  });

  it("asks nothing while the applet's screen is hidden", async () => {
    const s = mount();
    frame.getClientRects = () => [] as unknown as DOMRectList;
    await expect(s().shell.another(ask)).resolves.toBe("busy");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
