// The four parts of call a (parts-figures.tsx): what they say to a screen reader and how far a Meter fills are the part's
// promise; a wrong one reads a wrong number aloud or draws a bar past its box.
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Figure, Meter, Row, Tag } from "./parts-figures";

afterEach(cleanup);
const fill = () => (document.querySelector(".pa-meter-fill") as HTMLElement).style.transform;

describe("Meter", () => {
  it("fills by its share, and says its value to a screen reader", () => {
    render(<Meter value={3} of={5} label="Stretch: 3 of 5" />);
    const bar = screen.getByRole("progressbar", { name: "Stretch: 3 of 5" });
    expect(bar.getAttribute("aria-valuenow")).toBe("3");
    expect(bar.getAttribute("aria-valuemax")).toBe("5");
    expect(fill()).toBe("scaleX(0.6)");
  });
  it("never draws past its box or below nothing, and an empty goal is an empty bar", () => {
    render(<Meter value={9} of={5} label="over" />);
    expect(fill()).toBe("scaleX(1)");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("5");
    cleanup();
    render(<Meter value={-2} of={5} label="under" />);
    expect(fill()).toBe("scaleX(0)");
    cleanup();
    render(<Meter value={3} of={0} label="no goal" />);
    expect(fill()).toBe("scaleX(0)");
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false);
    cleanup();
    render(<Meter value={NaN} of={NaN} label="nothing yet" />);
    expect(fill()).toBe("scaleX(0)");
  });
});

describe("Figure, Tag, Row", () => {
  it("a figure is named by its label, and draws a note only when there is one", () => {
    render(<Figure label="Overdue" value={1} />);
    expect(screen.getByRole("group", { name: "Overdue" }).textContent).toBe("Overdue1");
    cleanup();
    // a label that isn't a string still names it
    render(<Figure label={<em>Due this week</em>} value={4} />);
    expect(screen.getByRole("group", { name: "Due this week" })).toBeTruthy();
    expect(document.querySelector(".pa-figure-note")).toBeNull();
  });
  it("a tag is its word; the one that wants the person is marked, never by colour alone", () => {
    render(<><Tag>Active</Tag><Tag wants>Overdue</Tag></>);
    expect(screen.getByText("Active").className).toBe("pa-tag");
    expect(screen.getByText("Overdue").className).toBe("pa-tag pa-tag-wants");
  });
  it("a quiet row is drawn in the quiet line's class", () => {
    render(<Row quiet><span>a</span><span>b</span></Row>);
    expect(document.querySelector(".pa-spread.pa-spread-quiet")?.childElementCount).toBe(2);
  });
});
