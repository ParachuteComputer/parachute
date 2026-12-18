// useSaved (src/kit/parts.tsx): a set is kept on the device at once, even from a view already closed (a save that
// finished after Back), and a `(was) => …` from a closed view starts from what is kept, which a newer view may have
// set; an open view goes on from its own value, so a kit that can't keep it (storage full or off) loses nothing.
// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSaved } from "./parts";

const store = new Map<string, unknown>();
let full = false;
beforeEach(() => {
  store.clear(); full = false;
  (globalThis as unknown as { parachute: unknown }).parachute = { saved: {
    get: (k: string) => store.get(k),
    set: (k: string, v: unknown) => { if (full) return; if (v == null) store.delete(k); else store.set(k, v); },
  } };
});
afterEach(() => { cleanup(); delete (globalThis as unknown as { parachute?: unknown }).parachute; });

type Set = (next: string[] | ((was: string[]) => string[])) => void;
function View({ on }: { on: (s: Set, v: string[]) => void }) {
  const [v, set] = useSaved<string[]>("list", []);
  on(set, v);
  return <p>{v.join(",")}</p>;
}

describe("useSaved", () => {
  it("a set from a view already closed is kept, and its (was) => … starts from what a newer view kept", () => {
    let a!: Set, b!: Set;
    const first = render(<View on={(s) => { a = s; }} />);
    act(() => { a(["A"]); });
    first.unmount();
    render(<View on={(s) => { b = s; }} />);
    act(() => { b(["B"]); });
    a((was) => (was.includes("A") ? [] : was));
    expect(store.get("list")).toEqual(["B"]);
    a((was) => was.filter((x) => x !== "B"));
    expect(store.has("list")).toBe(false);
  });

  it("a kit that can't keep it (storage full or off): an open view holds every change for this visit", () => {
    full = true;
    let a!: Set, shown: string[] = [];
    const { container } = render(<View on={(s, v) => { a = s; shown = v; }} />);
    act(() => { a((was) => [...was, "A"]); });
    act(() => { a((was) => [...was, "B"]); });
    expect(shown).toEqual(["A", "B"]);
    expect(container.textContent).toBe("A,B");
  });
});
