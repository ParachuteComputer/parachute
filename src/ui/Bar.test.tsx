// @vitest-environment jsdom
// Top Bar craft (T-685 PR1): renders `<Glyph />` as SVG (no raw Unicode string interpolation),
// supports visually suppressing duplicate root `<Page title>` headings without breaking back/menu/a11y,
// and validates `page.title` reporting in `createPageModule`.
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Bar } from "./Bar";
import { createPageModule, parseRefreshable, parseTitle } from "../applet/modules/page";

afterEach(cleanup);

describe("Bar top navigation craft (T-685 PR1)", () => {
  it("renders known applet glyphs via <Glyph /> SVG instead of raw Unicode text interpolation", () => {
    const { container } = render(
      <MemoryRouter>
        <Bar title="Capture" glyph="◉" named="Capture" back={true} onMenu={() => {}} />
      </MemoryRouter>,
    );
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.querySelector("svg.glyph")).toBeTruthy();
    expect(heading.querySelector(".bar-title-text")?.textContent).toBe("Capture");
    expect(heading.textContent).toBe("Capture");
    expect(container.querySelector(".bar-title-quiet")).toBeNull();
  });

  it("marks redundant applet titles with .bar-title-quiet while keeping accessible text, back, and menu intact", () => {
    const onMenu = vi.fn();
    render(
      <MemoryRouter>
        <Bar title="Capture" glyph="◉" quietTitle={true} named="Capture" back={true} onMenu={onMenu} />
      </MemoryRouter>,
    );
    const heading = screen.getByRole("heading", { level: 1, name: "Capture" });
    expect(heading.className).toContain("bar-title-quiet");
    expect(screen.getByRole("button", { name: /^Back/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Menu" })).toBeTruthy();
  });

  it("validates and forwards page.title calls in createPageModule", async () => {
    expect(parseTitle({ title: "  Capture  " })).toEqual({ ok: true, value: "Capture" });
    expect(parseTitle({ title: "" })).toEqual({ ok: true, value: null });
    expect(parseTitle({ title: null })).toEqual({ ok: true, value: null });
    expect(parseTitle({ title: 42 })).toEqual({ ok: false });
    expect(parseTitle({ title: "a".repeat(121) })).toEqual({ ok: false });

    const seen: Array<string | null> = [];
    const seenRefresh: boolean[] = [];
    const mod = createPageModule(null, undefined, (t) => seen.push(t), (c) => seenRefresh.push(c));
    expect(mod.methods.layout).toBeUndefined();
    expect(mod.methods.title).toBeDefined();
    expect(mod.methods.refreshable).toBeDefined();
    await mod.methods.title.run("Capture", {} as never, {} as never);
    await mod.methods.title.run(null, {} as never, {} as never);
    expect(seen).toEqual(["Capture", null]);

    expect(parseRefreshable({ canRefresh: true })).toEqual({ ok: true, value: true });
    expect(parseRefreshable({ canRefresh: false })).toEqual({ ok: true, value: false });
    expect(parseRefreshable({ canRefresh: "yes" })).toEqual({ ok: false });
    await mod.methods.refreshable.run(true, {} as never, {} as never);
    await mod.methods.refreshable.run(false, {} as never, {} as never);
    expect(seenRefresh).toEqual([true, false]);
  });
});
