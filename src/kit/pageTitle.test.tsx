// @vitest-environment jsdom
// A Page tells the shell its title (page.title, src/kit/screen.tsx) so the shell's bar need not repeat it (T-685).
// With more than one Page mounted, the shell hears the outer one's, and an inner one leaving doesn't clear it.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Page } from "./screen";

const sent: unknown[] = [];
beforeEach(() => {
  sent.length = 0;
  (globalThis as unknown as { parachute: unknown }).parachute = {
    call: async (ns: string, method: string, params: { title: string | null }) => { if (ns === "page" && method === "title") sent.push(params.title); return null; },
  };
});
afterEach(() => { cleanup(); delete (globalThis as unknown as { parachute?: unknown }).parachute; });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("Page reports its title to the shell", () => {
  it("reports the outer Page's title, keeps it while an inner Page comes and goes, and clears it when the page goes", async () => {
    const view = (inner: boolean) => <Page title="Recipe box">{inner && <Page title="Soup">soup</Page>}</Page>;
    const { rerender, unmount } = render(view(false));
    await settle();
    expect(sent.at(-1)).toBe("Recipe box");
    rerender(view(true));
    await settle();
    expect(sent.at(-1)).toBe("Recipe box");
    rerender(view(false));
    await settle();
    expect(sent.at(-1)).toBe("Recipe box");
    unmount();
    await settle();
    expect(sent.at(-1)).toBe(null);
  });

  it("tries again after the shell refused a report", async () => {
    let refuse = true;
    (globalThis as unknown as { parachute: unknown }).parachute = {
      call: async (_ns: string, _m: string, params: { title: string | null }) => { if (refuse) throw new Error("rate_limited"); sent.push(params.title); return null; },
    };
    const { rerender } = render(<Page title="Notes">a</Page>);
    await settle();
    expect(sent).toEqual([]);
    refuse = false;
    rerender(<Page title="Notes"><Page>b</Page></Page>);
    await settle();
    expect(sent.at(-1)).toBe("Notes");
  });
});
