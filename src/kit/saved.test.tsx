// useSaved (src/kit/parts.tsx): a set is kept on the device at once, a (was) => … set starts from what is kept (two
// views of one key don't undo each other), and a kit that can't keep it (the web kit with storage full or off) still
// holds every change for this visit.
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
  it("two views of one key: each (was) => … starts from what is kept", () => {
    let a!: Set, b!: Set;
    render(<><View on={(s) => { a = s; }} /><View on={(s) => { b = s; }} /></>);
    act(() => { a((was) => [...was, "A"]); });
    act(() => { b((was) => [...was, "B"]); });
    expect(store.get("list")).toEqual(["A", "B"]);
  });

  it("a set from a view already closed is kept", () => {
    let a!: Set;
    render(<View on={(s) => { a = s; }} />);
    act(() => { a(["A"]); });
    cleanup();
    a((was) => was.filter((x) => x !== "A"));
    expect(store.has("list")).toBe(false);
  });

  it("a kit that can't keep it (storage full or off): every change holds for this visit", () => {
    full = true;
    let a!: Set, shown: string[] = [];
    const { container } = render(<View on={(s, v) => { a = s; shown = v; }} />);
    act(() => { a((was) => [...was, "A"]); });
    act(() => { a((was) => [...was, "B"]); });
    expect(shown).toEqual(["A", "B"]);
    expect(container.textContent).toBe("A,B");
  });
});
