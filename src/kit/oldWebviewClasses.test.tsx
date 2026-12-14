// Explicit layout classes emitted by the React kit so Chromium <105 (Daylight DC-1) never needs :has().
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { List } from "./parts";
import { Page } from "./screen";

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("pa-has-page");
});

describe("old-WebView explicit kit classes", () => {
  it("List marks text-only lists cleanly, expands marked/mixed lists, and tracks visible labels and disclosure chevrons", () => {
    const { container, rerender } = render(
      <List label="Notes" hideLabel rows={[{ key: "1", title: "Plain row", aside: "Today" }]} />,
    );
    const section = container.querySelector("section.pa-list")!;
    expect(section.classList.contains("pa-has-marks")).toBe(false);
    expect(section.classList.contains("pa-has-label")).toBe(false);
    const row = container.querySelector(".pa-row")!;
    expect(row.classList.contains("pa-has-mark")).toBe(false);
    expect(row.classList.contains("pa-has-go")).toBe(false);

    rerender(
      <List
        label="Habits"
        rows={[
          { key: "1", title: "Water", check: true, go: true, onPress: () => {} },
          { key: "2", title: "No mark row" },
          { key: "3", title: "Glyph row", glyph: "❧" },
        ]}
      />,
    );
    expect(section.classList.contains("pa-has-marks")).toBe(true);
    expect(section.classList.contains("pa-has-label")).toBe(true);
    const rows = container.querySelectorAll(".pa-row");
    expect(rows[0].classList.contains("pa-has-mark")).toBe(true);
    expect(rows[0].classList.contains("pa-has-go")).toBe(true);
    expect(rows[1].classList.contains("pa-has-mark")).toBe(false);
    expect(rows[1].classList.contains("pa-has-go")).toBe(false);
    expect(rows[2].classList.contains("pa-has-mark")).toBe(true);
  });

  it("Page toggles pa-has-page on <html> across mount and unmount (ref-counted)", () => {
    expect(document.documentElement.classList.contains("pa-has-page")).toBe(false);
    const a = render(<Page title="First"><p>One</p></Page>);
    expect(document.documentElement.classList.contains("pa-has-page")).toBe(true);
    const b = render(<Page title="Second"><p>Two</p></Page>);
    expect(document.documentElement.classList.contains("pa-has-page")).toBe(true);
    a.unmount();
    expect(document.documentElement.classList.contains("pa-has-page")).toBe(true);
    b.unmount();
    expect(document.documentElement.classList.contains("pa-has-page")).toBe(false);
  });
});
