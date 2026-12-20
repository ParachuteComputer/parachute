// Kit v2.5, level 25 (T-1256 Slice 1b): Trend, Board, Timeline, Month and the domain icons. What these prove: each
// says what it shows to a screen reader (a chart its finding and, asked, its figures as a table); a Board's card moves
// by keyboard and by its "Move to…" drawer, and keeps the focus where it lands; a Month is walked with the arrow keys,
// into the next month too; nothing in a Trend is told by hue alone; and the icons of level 23 draw exactly as they did.
// How they look in each look, and that they pass the bench's contrast, 44px and stillness gates, is the bench's.
// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Trend } from "./parts-charts";
import { Board, Month, Timeline, type BoardColumn } from "./parts-compose";
import { Icon, ICON_NAMES } from "./icons";
import { when } from "./when";

afterEach(() => { cleanup(); vi.useRealTimers(); });
const css = readFileSync(join(process.cwd(), "src/kit/parts.css"), "utf8");

describe("Trend", () => {
  const two = [
    { name: "This week", points: [{ x: "Mon", y: 6.5 }, { x: "Tue", y: 7 }, { x: "Wed", y: 8 }] },
    { name: "Last week", points: [{ x: "Mon", y: 6 }, { x: "Tue", y: 6.5 }, { x: "Wed", y: 6 }] },
  ];
  it("is one image named by its finding; asked, its figures are a table beside it, a column a series and a row an x", () => {
    const { container } = render(<Trend label="Sleep is up this week" table format={(n) => `${n} h`} series={two} />);
    const img = screen.getByRole("img", { name: "Sleep is up this week" });
    const table = container.querySelector("table")!;
    expect(img.contains(table), "an image's insides are hidden from a screen reader").toBe(false);
    expect(img.getAttribute("aria-describedby")).toBe(table.id);
    expect(table.querySelector("caption")!.textContent).toBe("Sleep is up this week");
    // hidden by a box that clips it, not by its own class: a table is never narrower than its words, so a wide one placed
    // off the page's edge made a phone's page scroll sideways (the bench, 651px in 390px)
    expect(table.parentElement!.className).toBe("pa-unseen");
    expect(table.className).toBe("");
    expect([...table.querySelectorAll("thead th")].map((t) => t.textContent)).toEqual(["This week", "Last week"]);
    expect([...table.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ["Mon", "6.5 h", "6 h"], ["Tue", "7 h", "6.5 h"], ["Wed", "8 h", "6 h"],
    ]);
  });
  it("without `table`, no table", () => {
    const { container } = render(<Trend label="Sleep" series={two} />);
    expect(container.querySelector("table")).toBeNull();
    expect(screen.getByRole("img", { name: "Sleep" }).hasAttribute("aria-describedby")).toBe(false);
  });
  it("names the first and last x and the lowest and highest y, and each series at its end", () => {
    const { container } = render(<Trend label="Sleep" format={(n) => `${n} h`} series={two} />);
    expect([...container.querySelectorAll(".pa-trend-x [data-end]")].map((s) => s.textContent)).toEqual(["Mon", "Wed"]);
    expect(container.querySelector(".pa-trend-hi")!.textContent).toBe("8 h");
    expect(container.querySelector(".pa-trend-lo")!.textContent).toBe("6 h");
    expect([...container.querySelectorAll(".pa-trend-name")].map((n) => n.textContent)).toEqual(["This week", "Last week"]);
  });
  it("tells its series apart by more than hue: each its own dash, end mark and key, up to four", () => {
    const four = ["A", "B", "C", "D", "E"].map((name, i) => ({ name, points: [{ x: 1, y: i }, { x: 2, y: i + 1 }] }));
    const { container } = render(<Trend label="Five asked, four drawn" series={four} />);
    const dashes = [...container.querySelectorAll(".pa-trend-line")].map((l) => l.getAttribute("stroke-dasharray"));
    expect(dashes).toHaveLength(4);
    expect(new Set(dashes).size, "four lines, four line styles").toBe(4);
    const shape = (el: Element) => [...el.classList].find((c) => /^pa-trend-(circle|square|diamond|triangle)$/.test(c));
    const ends = [...container.querySelectorAll(".pa-trend-end")].map(shape);
    expect(new Set(ends).size, "four end marks, four shapes").toBe(4);
    // each name sits at its own line's end, beside that line's mark, so it carries no second one
    expect(container.querySelectorAll(".pa-trend-name .pa-trend-key")).toHaveLength(0);
    expect(container.textContent).not.toContain("E");
  });
  it("names at the line's end are moved apart when two lines end at the same height", () => {
    const { container } = render(<Trend label="Tied" series={[{ name: "A", points: [{ x: 1, y: 1 }, { x: 2, y: 5 }] }, { name: "B", points: [{ x: 1, y: 2 }, { x: 2, y: 5 }] }]} />);
    const tops = [...container.querySelectorAll<HTMLElement>(".pa-trend-name")].map((n) => parseFloat(n.style.top));
    expect(Math.abs(tops[0] - tops[1])).toBeGreaterThanOrEqual(12);
    for (const t of tops) { expect(t).toBeGreaterThanOrEqual(0); expect(t).toBeLessThanOrEqual(100); }
    // a name moved off its line's end carries its line's mark, so it is matched to its line by shape, not hue
    const keys = [...container.querySelectorAll(".pa-trend-name")].map((n) => n.querySelector(".pa-trend-key")?.className ?? null);
    expect(keys.filter(Boolean)).toHaveLength(1);
    expect(keys.find(Boolean)).toMatch(/pa-trend-(circle|square)/);
  });
  it("is safe empty, with one point, and with numbers that aren't: never a NaN in what it draws", () => {
    const { container: none } = render(<Trend label="Nothing yet" series={[]} />);
    expect(screen.getByRole("img", { name: "Nothing yet" })).toBeTruthy();
    expect(none.querySelector("polyline")).toBeNull();
    expect(none.textContent).toContain("Nothing to show yet");
    cleanup();
    const { container: one } = render(<Trend label="One" table series={[{ name: "Only", points: [{ x: "Mon", y: 3 }, { x: "Tue", y: Number.NaN }] }]} />);
    expect(one.querySelector("polyline"), "one point is a mark, not a line").toBeNull();
    expect(one.querySelectorAll(".pa-trend-end")).toHaveLength(1);
    expect(one.innerHTML).not.toMatch(/NaN|Infinity/);
    expect([...one.querySelectorAll("tbody tr")].map((r) => r.textContent)).toEqual(["Mon3"]);
  });
  it("writes a few x under the plot, evenly spaced, the ends always: `formatX`'s words, a date as its month and day, the middle ones marked to go on a phone", () => {
    const days = Array.from({ length: 31 }, (_, i) => ({ x: `2026-10-${String(i + 1).padStart(2, "0")}`, y: i % 7 }));
    const { container } = render(<Trend label="Steps in October" table series={[{ name: "Steps", points: days }]} />);
    const ticks = [...container.querySelectorAll<HTMLElement>(".pa-trend-x .pa-trend-tick")];
    expect(ticks.map((t) => t.textContent)).toEqual(["2026-10-01", "2026-10-08", "2026-10-16", "2026-10-23", "2026-10-31"].map((d) => when.md(d)));
    expect(ticks.map((t) => Math.round(parseFloat(t.style.left)))).toEqual([0, 23, 50, 73, 100]);
    expect(ticks.map((t) => t.classList.contains("pa-trend-tick-mid"))).toEqual([false, true, false, true, false]);
    expect(ticks.map((t) => t.dataset.end ?? "")).toEqual(["first", "", "", "", "last"]);
    // the table keeps the dates as given, every one
    expect(container.querySelectorAll("tbody th")).toHaveLength(31);
    cleanup();
    const { container: told } = render(<Trend label="Steps" formatX={(x) => `Day ${String(x).slice(8)}`} series={[{ name: "Steps", points: days.slice(0, 3) }]} />);
    expect([...told.querySelectorAll(".pa-trend-tick")].map((t) => t.textContent)).toEqual(["Day 01", "Day 02", "Day 03"]);
    expect(told.querySelectorAll(".pa-trend-tick-mid")).toHaveLength(0);
  });

  it("draws a series of tone neutral in the muted ink, as every part does, not its place's colour", () => {
    const { container } = render(<Trend label="Steps" series={[{ name: "This year", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }, { name: "Last year", tone: "neutral", points: [{ x: 1, y: 2 }, { x: 2, y: 1 }] }]} />);
    expect(container.querySelectorAll(".pa-trend-series")[1].classList.contains("pa-trend-neutral")).toBe(true);
    expect(container.querySelectorAll(".pa-trend-series")[0].classList.contains("pa-trend-neutral")).toBe(false);
  });

  it("writes the year under a line of dates over more than one year; one x alone is centred on its point", () => {
    const { container } = render(<Trend label="Two years" series={[{ name: "Rain", points: [{ x: "2024-01-01", y: 1 }, { x: "2025-01-01", y: 2 }, { x: "2026-01-01", y: 3 }] }]} />);
    const ticks = [...container.querySelectorAll(".pa-trend-tick")].map((t) => t.textContent);
    expect(ticks).toHaveLength(3);
    expect(ticks[0]).toMatch(/2024/);
    expect(ticks[2]).toMatch(/2026/);
    cleanup();
    const { container: one } = render(<Trend label="One" series={[{ name: "A", points: [{ x: "Mon", y: 1 }] }]} />);
    expect(one.querySelector<HTMLElement>(".pa-trend-tick")!.dataset.end).toBeUndefined();
    cleanup();
    // x unevenly spaced: a tick that would land on another's spot is left out; the ends stay
    const { container: bunched } = render(<Trend label="Bunched" series={[{ name: "A", points: ["2026-01-01", "2026-01-02", "2026-01-03", "2026-12-31"].map((x, i) => ({ x, y: i })) }]} />);
    const at = [...bunched.querySelectorAll<HTMLElement>(".pa-trend-tick")].map((t) => parseFloat(t.style.left));
    expect(at[0]).toBe(0);
    expect(at[at.length - 1]).toBe(100);
    for (let k = 1; k < at.length; k++) expect(at[k] - at[k - 1]).toBeGreaterThanOrEqual(12.5);
    // each label's room is half the way to its neighbours as they really are, so no two can meet
    // (on a desktop, and among the ones a phone keeps)
    cleanup();
    const { container: uneven } = render(<Trend label="Uneven" series={[{ name: "A", points: ["2026-01-01", "2026-01-20", "2026-02-01", "2026-03-01", "2026-06-01", "2026-12-31"].map((x, i) => ({ x, y: i })) }]} />);
    const all = [...uneven.querySelectorAll<HTMLElement>(".pa-trend-tick")];
    for (const [els, prop] of [[all, "--pa-tick-room"], [all.filter((t) => !t.classList.contains("pa-trend-tick-mid")), "--pa-tick-room-phone"]] as const) {
      expect(els.length).toBeGreaterThan(2);
      const pos = els.map((t) => parseFloat(t.style.left)), room = els.map((t) => Number(t.style.getPropertyValue(prop)));
      for (let k = 1; k < els.length; k++) {
        const right = k - 1 === 0 ? room[k - 1] : room[k - 1] / 2, left = k === els.length - 1 ? room[k] : room[k] / 2;
        expect(right + left).toBeLessThanOrEqual(pos[k] - pos[k - 1] + 1e-9);
      }
    }
  });

  it("puts numbers on a scale: x in order whatever order the points came in", () => {
    const { container } = render(<Trend label="By year" series={[{ name: "Rain", points: [{ x: 2025, y: 3 }, { x: 2023, y: 1 }, { x: 2024, y: 2 }] }]} />);
    expect([...container.querySelectorAll(".pa-trend-x [data-end]")].map((s) => s.textContent)).toEqual(["2023", "2025"]);
    const xs = container.querySelector(".pa-trend-line")!.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0]));
    expect(xs).toEqual([0, 50, 100]);
  });
  it("a line's name and end mark sit where the line stops, not at the point given last", () => {
    // given last is x 2 at the middle height; the line stops at x 3, at the top
    const { container } = render(<Trend label="Out of order" series={[{ name: "Rain", points: [{ x: 3, y: 10 }, { x: 1, y: 0 }, { x: 2, y: 5 }] }]} />);
    const end = container.querySelector<HTMLElement>(".pa-trend-end")!;
    const name = container.querySelector<HTMLElement>(".pa-trend-name")!;
    expect(end.style.left).toBe("100%");
    expect(parseFloat(end.style.top)).toBe(4);
    expect(parseFloat(name.style.top), "the name beside the line's end").toBe(4);
    expect(name.querySelector(".pa-trend-key"), "at its line's end, so no second mark").toBeNull();
  });
  it("words on x: a series that starts later lines up with the others, and the table's rows keep that order", () => {
    const { container } = render(<Trend label="Steps" table series={[
      { name: "Me", points: [{ x: "Wed", y: 3 }, { x: "Thu", y: 4 }, { x: "Fri", y: 5 }] },
      { name: "You", points: [{ x: "Mon", y: 1 }, { x: "Tue", y: 2 }, { x: "Wed", y: 3 }, { x: "Thu", y: 2 }, { x: "Fri", y: 1 }] },
    ]} />);
    expect([...container.querySelectorAll(".pa-trend-x [data-end]")].map((s) => s.textContent)).toEqual(["Mon", "Fri"]);
    const first = container.querySelector(".pa-trend-line")!.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0]));
    expect(first, "Me starts halfway, at Wed").toEqual([50, 75, 100]);
    expect([...container.querySelectorAll("tbody th")].map((th) => th.textContent)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
  });
  it("words on x: a series that fills another's gap puts its x in the gap", () => {
    const { container } = render(<Trend label="Steps" table series={[
      { name: "Me", points: [{ x: "Mon", y: 3 }, { x: "Wed", y: 4 }] },
      { name: "You", points: [{ x: "Tue", y: 1 }, { x: "Wed", y: 3 }] },
    ]} />);
    expect([...container.querySelectorAll("tbody th")].map((th) => th.textContent)).toEqual(["Mon", "Tue", "Wed"]);
    expect([...container.querySelectorAll(".pa-trend-x [data-end]")].map((s) => s.textContent)).toEqual(["Mon", "Wed"]);
  });
  it("words on x the series can't order (one has Tue, another Mon) take `order`; series that disagree still draw", () => {
    const series = [
      { name: "Me", points: [{ x: "Tue", y: 3 }, { x: "Wed", y: 4 }, { x: "Thu", y: 4 }] },
      { name: "You", points: [{ x: "Mon", y: 1 }, { x: "Wed", y: 3 }] },
    ];
    const rows = (c: HTMLElement) => [...c.querySelectorAll("tbody th")].map((th) => th.textContent);
    const { container: guess } = render(<Trend label="Steps" table series={series} />);
    expect(rows(guess), "every series' own order kept; the rest, as met").toEqual(["Tue", "Mon", "Wed", "Thu"]);
    cleanup();
    const { container: told } = render(<Trend label="Steps" table series={series} order={["Mon", "Tue", "Wed", "Thu", "Fri"]} />);
    expect(rows(told), "the author's order; a word with no point is left out").toEqual(["Mon", "Tue", "Wed", "Thu"]);
    expect(told.querySelector(".pa-trend-line")!.getAttribute("points")!.split(" ").map((p) => Math.round(Number(p.split(",")[0])))).toEqual([33, 67, 100]);
    cleanup();
    const { container: round } = render(<Trend label="Steps" table series={[
      { name: "A", points: [{ x: "Mon", y: 1 }, { x: "Tue", y: 2 }] }, { name: "B", points: [{ x: "Tue", y: 1 }, { x: "Mon", y: 2 }] },
    ]} />);
    expect(rows(round)).toEqual(["Mon", "Tue"]);
    cleanup();
    // an `order` of some words only orders those; it pulls none ahead of what the series already order
    const { container: some } = render(<Trend label="Steps" table order={["Wed"]} series={[
      { name: "A", points: [{ x: "Mon", y: 1 }, { x: "Tue", y: 2 }] }, { name: "B", points: [{ x: "Wed", y: 1 }, { x: "Thu", y: 2 }] },
    ]} />);
    expect(rows(some)).toEqual(["Mon", "Tue", "Wed", "Thu"]);
    cleanup();
    // series that disagree: `order` settles them; without it, the earlier series wins
    const { container: settled } = render(<Trend label="Steps" table order={["Mon", "Tue"]} series={[
      { name: "A", points: [{ x: "Tue", y: 1 }, { x: "Mon", y: 2 }] }, { name: "B", points: [{ x: "Mon", y: 1 }, { x: "Tue", y: 2 }] },
    ]} />);
    expect(rows(settled)).toEqual(["Mon", "Tue"]);
    cleanup();
    const { container: between } = render(<Trend label="Steps" table order={["Mon", "Tue", "Mon"]} series={[{ name: "A", points: [{ x: "Tue", y: 1 }, { x: "Wed", y: 2 }, { x: "Mon", y: 3 }] }]} />);
    expect(rows(between), "`order` wins with a word between, and a word given twice counts once").toEqual(["Mon", "Tue", "Wed"]);
    cleanup();
    const { container: circle } = render(<Trend label="Steps" table series={[
      { name: "A", points: [{ x: "Fri", y: 1 }] }, { name: "B", points: [{ x: "Mon", y: 1 }, { x: "Tue", y: 2 }, { x: "Fri", y: 3 }] }, { name: "C", points: [{ x: "Tue", y: 1 }, { x: "Mon", y: 2 }] },
    ]} />);
    expect(rows(circle), "the earlier series wins; Fri stays last").toEqual(["Mon", "Tue", "Fri"]);
  });
  it("dates on x are on a time line: in order, spaced by the days between, whatever order the series give them", () => {
    const { container } = render(<Trend label="Weight" table series={[
      { name: "A", points: [{ x: "2026-12-10", y: 1 }, { x: "2026-12-01", y: 2 }] },
      { name: "B", points: [{ x: "2026-12-02", y: 1 }, { x: "2026-12-11", y: 2 }] },
    ]} />);
    expect([...container.querySelectorAll("tbody th")].map((th) => th.textContent)).toEqual(["2026-12-01", "2026-12-02", "2026-12-10", "2026-12-11"]);
    const first = container.querySelector(".pa-trend-line")!.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0]));
    expect(first, "Dec 1 at the start, Dec 10 nine tenths along").toEqual([0, 90]);
    cleanup();
    // the years 0 to 99 are those years, not 1900 to 1999
    const { container: old } = render(<Trend label="Long ago" table series={[{ name: "A", points: [{ x: "1950-01-02", y: 2 }, { x: "1950-01-01", y: 3 }, { x: "0050-01-01", y: 1 }] }]} />);
    expect([...old.querySelectorAll("tbody th")].map((th) => th.textContent)).toEqual(["0050-01-01", "1950-01-01", "1950-01-02"]);
    const xs = old.querySelector(".pa-trend-line")!.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0]));
    expect(xs[0]).toBe(0);
    expect(xs[1], "1950-01-01, far along from the year 50").toBeGreaterThan(99);
  });
  it("a target is a dashed line across, named under it, and in the table's foot", () => {
    const { container } = render(<Trend label="Sleep" table target={{ value: 8, label: "Goal: 8 hours" }} series={two} />);
    expect(container.querySelector(".pa-trend-target")).toBeTruthy();
    expect(container.querySelector(".pa-bars-key")!.textContent).toBe("Goal: 8 hours");
    expect(container.querySelector("tfoot")!.textContent).toBe("Goal: 8 hours8");
  });
});

describe("Board", () => {
  const start: BoardColumn[] = [
    { key: "todo", title: "To do", items: [{ key: "rye", title: "Order rye", meta: "From the co-op", tags: ["Garden"] }, { key: "kale", title: "Sow kale" }] },
    { key: "doing", title: "Doing", tone: "info", items: [] },
    { key: "done", title: "Done", tone: "success", items: [{ key: "beans", title: "Save the beans" }] },
  ];
  /** A board whose moves land, as an applet's state would. */
  function Live({ onMove }: { onMove?: (item: string, to: string) => void }) {
    const [cols, setCols] = useState(start);
    return <Board label="Garden jobs" columns={cols} onMove={(item, to) => {
      onMove?.(item, to);
      setCols((cs) => { const it = cs.flatMap((c) => c.items).find((i) => i.key === item)!; return cs.map((c) => ({ ...c, items: c.key === to ? [...c.items, it] : c.items.filter((i) => i.key !== item) })); });
    }} />;
  }
  const columnOf = (title: string) => screen.getByRole("heading", { name: title }).closest("section")!;

  it("draws each column under its heading with its count; an empty one says so; a card's tags are Tags", () => {
    render(<Board label="Garden jobs" columns={start} />);
    expect(screen.getByRole("region", { name: "Garden jobs" })).toBeTruthy();
    expect(within(columnOf("To do")).getAllByRole("listitem")).toHaveLength(2);
    expect(columnOf("To do").querySelector(".pa-board-count")!.textContent).toBe("2");
    expect(columnOf("Doing").textContent).toContain("Nothing here");
    expect(columnOf("To do").querySelector(".pa-board-tags .pa-tag")!.textContent).toBe("Garden");
    expect(columnOf("Done").classList.contains("pa-board-col-success")).toBe(true);
    // with no onMove, no Move buttons
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
  it("Shift and an arrow move the focused card a column over; it keeps the focus there, and a screen reader hears where it went", () => {
    const onMove = vi.fn();
    const { container } = render(<Live onMove={onMove} />);
    const move = screen.getByRole("button", { name: "Move Order rye" });
    move.focus();
    fireEvent.keyDown(move, { key: "ArrowRight", shiftKey: true });
    expect(onMove).toHaveBeenCalledWith("rye", "doing");
    expect(within(columnOf("Doing")).getByText("Order rye")).toBeTruthy();
    expect(document.activeElement, "the focus moved with the card").toBe(screen.getByRole("button", { name: "Move Order rye" }));
    expect(columnOf("Doing").contains(document.activeElement)).toBe(true);
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toBe("Moved Order rye to Doing.");
    // again, and once more past the last column: there is none, and it says so
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight", shiftKey: true });
    expect(within(columnOf("Done")).getByText("Order rye")).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight", shiftKey: true });
    expect(onMove).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toBe("Order rye is in the last column.");
    // an arrow alone is the page's, not a move
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(onMove).toHaveBeenCalledTimes(2);
  });
  it("its Move button opens a drawer of the columns, the card's own marked; a pick moves it there", async () => {
    const onMove = vi.fn();
    render(<Live onMove={onMove} />);
    fireEvent.click(screen.getByRole("button", { name: "Move Sow kale" }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("Move to…")).toBeTruthy();
    // the column it is in is no button: it says Here
    expect(within(drawer).getByText("To do").closest("button")).toBeNull();
    expect(within(drawer).getByText("Here")).toBeTruthy();
    fireEvent.click(within(drawer).getByText("Done").closest("button")!);
    expect(onMove).toHaveBeenCalledWith("kale", "done");
    expect(within(columnOf("Done")).getByText("Sow kale")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move Sow kale" }));
  });
  it("a move its applet makes later still takes the focus with the card; one that never lands takes nothing", async () => {
    let land: () => void = () => {};
    function Later() {
      const [cols, setCols] = useState(start);
      return <><Board label="Garden jobs" columns={cols} onMove={(item, to) => {
        // the applet saves first, and moves the card when the save is done
        land = () => setCols((cs) => { const it = cs.flatMap((c) => c.items).find((i) => i.key === item)!; return cs.map((c) => ({ ...c, items: c.key === to ? [...c.items, it] : c.items.filter((i) => i.key !== item) })); });
      }} /><button type="button">Elsewhere</button></>;
    }
    render(<Later />);
    const move = screen.getByRole("button", { name: "Move Order rye" });
    act(() => move.focus());
    act(() => { fireEvent.keyDown(move, { key: "ArrowRight", shiftKey: true }); });
    // drawn again, still in its old column: the focus waits on it
    expect(document.activeElement).toBe(move);
    await act(async () => { land(); });
    expect(within(columnOf("Doing")).getByText("Order rye")).toBeTruthy();
    expect(document.activeElement, "the focus followed the card when it landed").toBe(screen.getByRole("button", { name: "Move Order rye" }));
    // a move that is slow to land, while the person has gone on to something else: the focus stays where they put it
    act(() => { fireEvent.keyDown(document.activeElement!, { key: "ArrowRight", shiftKey: true }); });
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    act(() => elsewhere.focus());
    await act(async () => { land(); });
    expect(within(columnOf("Done")).getByText("Order rye")).toBeTruthy();
    expect(document.activeElement).toBe(elsewhere);
  });
  it("a move the applet turns down leaves nothing waiting once the focus has left the card", async () => {
    let land: () => void = () => {};
    function Refuses() {
      const [cols, setCols] = useState(start);
      // (it says no to the move; later another device moves the card anyway)
      land = () => setCols((cs) => { const it = cs.flatMap((c) => c.items).find((i) => i.key === "rye")!; return cs.map((c) => ({ ...c, items: c.key === "done" ? [...c.items, it] : c.items.filter((i) => i.key !== "rye") })); });
      return <><Board label="Garden jobs" columns={cols} onMove={() => {}} /><button type="button">Elsewhere</button></>;
    }
    render(<Refuses />);
    const move = screen.getByRole("button", { name: "Move Order rye" });
    act(() => move.focus());
    act(() => { fireEvent.keyDown(move, { key: "ArrowRight", shiftKey: true }); });
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    act(() => elsewhere.focus());
    act(() => elsewhere.blur());
    await act(async () => { land(); });
    expect(within(columnOf("Done")).getByText("Order rye")).toBeTruthy();
    expect(document.activeElement, "no focus pulled to a card the person didn't move").toBe(document.body);
  });
  it("a waiting move is let go when the person clicks anywhere, even words; one the applet puts in another column still takes the focus", async () => {
    let land: (col?: string) => void = () => {};
    function Later() {
      const [cols, setCols] = useState(start);
      return <Board label="Garden jobs" columns={cols} onMove={(item, to) => {
        land = (col = to) => setCols((cs) => { const it = cs.flatMap((c) => c.items).find((i) => i.key === item)!; return cs.map((c) => ({ ...c, items: c.key === col ? [...c.items, it] : c.items.filter((i) => i.key !== item) })); });
      }} />;
    }
    render(<Later />);
    let move = screen.getByRole("button", { name: "Move Order rye" });
    act(() => move.focus());
    act(() => { fireEvent.keyDown(move, { key: "ArrowRight", shiftKey: true }); });
    // a click on the page's words: no focus event, the focus goes to the page
    act(() => { fireEvent.pointerDown(document.body); move.blur(); });
    await act(async () => { land(); });
    expect(within(columnOf("Doing")).getByText("Order rye")).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
    // asked for Done, the applet puts it back in To do: the focus follows it there
    move = screen.getByRole("button", { name: "Move Order rye" });
    act(() => move.focus());
    act(() => { fireEvent.keyDown(move, { key: "ArrowRight", shiftKey: true }); });
    await act(async () => { land("todo"); });
    expect(within(columnOf("To do")).getByText("Order rye")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move Order rye" }));
  });
  it("the same words twice are told twice", () => {
    const { container } = render(<Live />);
    const move = screen.getByRole("button", { name: "Move Order rye" });
    move.focus();
    fireEvent.keyDown(move, { key: "ArrowLeft", shiftKey: true });
    const live = container.querySelector('[aria-live="polite"]')!;
    const once = live.textContent;
    expect(once).toBe("Order rye is in the first column.");
    fireEvent.keyDown(move, { key: "ArrowLeft", shiftKey: true });
    expect(live.textContent!.trim()).toBe(once);
    expect(live.textContent, "changed, so the live region speaks again").not.toBe(once);
  });
  it("a card with onPress is one button named by its title, the Move button apart from it", () => {
    const open = vi.fn();
    render(<Board label="Jobs" onMove={() => {}} columns={[{ key: "a", title: "A", items: [{ key: "x", title: "Hall signage", onPress: open }] }, { key: "b", title: "B", items: [] }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Hall signage" }));
    expect(open).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Hall signage" }).getAttribute("aria-keyshortcuts")).toBe("Shift+ArrowLeft Shift+ArrowRight");
  });
  it("has no box round a column, only its title over a rule (ink in Daylight); a card is the one box, and a card's tone is an edge", () => {
    expect(css).toMatch(/\.pa-board-col \{[^}]*--pa-edge: var\(--line-strong\)[^}]*\}/);
    expect(css).not.toMatch(/\.pa-board-col \{[^}]*background/);
    expect(css).toMatch(/\.pa-board-head \{[^}]*border-bottom: 2px solid var\(--pa-edge\)/);
    expect(css).toMatch(/:root\[data-daylight="true"\] \.pa-board-col \{ --pa-edge: var\(--ink\); \}/);
    expect(css).not.toMatch(/\.pa-board-col \+ \.pa-board-col/);
    const { container } = render(<Board label="Jobs" columns={[{ key: "a", title: "A", items: [
      { key: "x", title: "Late one", tone: "danger" }, { key: "y", title: "Quiet one", tone: "neutral" }, { key: "z", title: "Plain one" },
    ] }]} />);
    const cards = [...container.querySelectorAll(".pa-board-card")];
    expect(cards.map((c) => c.className)).toEqual(["pa-board-card pa-board-card-tone pa-board-card-danger", "pa-board-card", "pa-board-card"]);
  });
});

describe("Timeline", () => {
  it("groups the items under a heading a day, in the order given, each with its time; a date alone has none", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 15, 0));
    render(<Timeline label="The garden" items={[
      { key: "3", at: new Date(2026, 11, 19, 9, 30), title: "Watered the beds", icon: "droplet" },
      { key: "2", at: new Date(2026, 11, 18, 18, 0), title: "Frost overnight", tone: "warning", meta: "Covered the kale" },
      { key: "1", at: "2026-12-18", title: "Garlic day" },
      { key: "0", at: "not a date", title: "Some time" },
    ]} />);
    const region = screen.getByRole("region", { name: "The garden" });
    expect(within(region).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Today", "Yesterday", "No date"]);
    const lists = within(region).getAllByRole("list");
    expect(within(lists[0]).getAllByRole("listitem").map((li) => li.querySelector(".pa-timeline-title")!.textContent)).toEqual(["Watered the beds"]);
    expect(within(lists[1]).getAllByRole("listitem").map((li) => li.querySelector(".pa-timeline-title")!.textContent)).toEqual(["Frost overnight", "Garlic day"]);
    expect(lists[0].querySelector("time")!.textContent).toMatch(/9:30/);
    expect(within(lists[1]).getAllByRole("listitem")[1].querySelector("time"), "a date alone has no time").toBeNull();
    expect(lists[0].querySelector(".pa-timeline-mark svg.pa-icon")).toBeTruthy();
    expect(within(lists[1]).getAllByRole("listitem")[0].classList.contains("pa-timeline-warning")).toBe(true);
  });
  it("an item with onPress is one button named by its title", () => {
    const open = vi.fn();
    render(<Timeline label="Log" items={[{ key: "a", at: Date.now(), title: "Fixed the gate", onPress: open }, { key: "b", at: Date.now(), title: "Read" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Fixed the gate" }));
    expect(open).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Read" })).toBeNull();
  });
  it("a day given twice, apart, is two headings: the items are never moved out of the order given", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 15, 0));
    render(<Timeline label="Mixed" items={[
      { key: "a", at: new Date(2026, 11, 19, 9), title: "One" },
      { key: "b", at: new Date(2026, 11, 18, 9), title: "Two" },
      { key: "c", at: new Date(2026, 11, 19, 8), title: "Three" },
    ]} />);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Today", "Yesterday", "Today"]);
    expect([...document.querySelectorAll(".pa-timeline-title")].map((t) => t.textContent)).toEqual(["One", "Two", "Three"]);
  });
  it("an item with no date is never today's", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 15, 0));
    render(<Timeline label="Log" items={[
      { key: "a", at: new Date(2026, 11, 19, 9), title: "Watered" },
      { key: "b", at: undefined as unknown as string, title: "Gate" },
    ]} />);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Today", "No date"]);
  });
  it("a new day at the top, past midnight, redraws no other: a focused item keeps its focus", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 23, 50));
    const older = { key: "b", at: new Date(2026, 11, 19, 23, 0), title: "Fixed the gate", onPress: () => {} };
    const { rerender } = render(<Timeline label="Log" items={[older]} />);
    expect(screen.getByRole("heading").textContent).toBe("Today");
    const button = screen.getByRole("button", { name: "Fixed the gate" });
    act(() => button.focus());
    vi.setSystemTime(new Date(2026, 11, 20, 0, 10));
    rerender(<Timeline label="Log" items={[{ key: "a", at: new Date(2026, 11, 20, 0, 5), title: "Watered" }, older]} />);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Today", "Yesterday"]);
    expect(document.activeElement).toBe(button);
  });
});

describe("Month", () => {
  // December 2026 starts on a Tuesday: one blank before it, in a week that starts on Monday, as Days does
  function Live({ onSelect, start = "2026-12-19" }: { onSelect?: (d: string) => void; start?: string }) {
    const [month, setMonth] = useState(start.slice(0, 7));
    const [day, setDay] = useState(start);
    return <Month label="Plans" month={month} onMonth={setMonth} selected={day} onSelect={(d) => { onSelect?.(d); setDay(d); }} counts={{ "2026-12-19": 3 }} marks={{ "2026-12-21": "danger" }} />;
  }
  const focused = () => (document.activeElement as HTMLElement).dataset.day;
  const key = (k: string) => act(() => { fireEvent.keyDown(document.activeElement!, { key: k }); });
  const focusOn = (el: Element | null) => act(() => { (el as HTMLElement).focus(); });

  it("is a grid of the month's days under the weekdays from Monday; a day's count is a dot and its figure, today is the date", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 19, 12));
    const { container } = render(<Live />);
    const grid = screen.getByRole("grid");
    expect(within(grid).getAllByRole("columnheader").map((h) => h.getAttribute("aria-label"))).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    const cells = within(grid).getAllByRole("gridcell");
    expect(cells[0].textContent, "Monday Nov 30 is blank").toBe("");
    expect(cells[1].textContent).toBe("1");
    expect(container.querySelectorAll("[data-day]")).toHaveLength(31);
    const today = container.querySelector('[data-day="2026-12-19"]')!;
    expect(today.getAttribute("aria-current")).toBe("date");
    expect(today.getAttribute("aria-label")).toMatch(/December 19, 3$/);
    expect(today.querySelector(".pa-month-count .pa-month-dot")).toBeTruthy();
    expect(container.querySelector('[data-day="2026-12-21"]')!.getAttribute("aria-label")).toMatch(/, marked$/);
    expect(today.closest('[role="gridcell"]')!.getAttribute("aria-selected")).toBe("true");
    // one day takes Tab: the picked one
    expect(container.querySelectorAll('[data-day][tabindex="0"]')).toHaveLength(1);
    expect((container.querySelector('[data-day][tabindex="0"]') as HTMLElement).dataset.day).toBe("2026-12-19");
  });
  it("the arrow keys walk the days and weeks, Home and End the week's ends; Enter and Space pick", () => {
    const onSelect = vi.fn();
    const { container } = render(<Live onSelect={onSelect} />);
    focusOn(container.querySelector('[data-day="2026-12-19"]'));
    key("ArrowRight"); expect(focused()).toBe("2026-12-20");
    key("ArrowDown"); expect(focused()).toBe("2026-12-27");
    key("ArrowLeft"); expect(focused()).toBe("2026-12-26");
    key("ArrowUp"); expect(focused()).toBe("2026-12-19");
    key("Home"); expect(focused(), "the Monday of that week").toBe("2026-12-14");
    key("End"); expect(focused(), "its Sunday").toBe("2026-12-20");
    expect(container.querySelectorAll('[data-day][tabindex="0"]')).toHaveLength(1);
    key("Enter"); expect(onSelect).toHaveBeenLastCalledWith("2026-12-20");
    key("ArrowLeft"); key(" "); expect(onSelect).toHaveBeenLastCalledWith("2026-12-19");
    expect(container.querySelector('[data-day="2026-12-19"]')!.closest('[role="gridcell"]')!.getAttribute("aria-selected")).toBe("true");
  });
  it("walks on into the next and the last month, where onMonth lets it, keeping the focus on the day it walked to", () => {
    const { container } = render(<Live />);
    focusOn(container.querySelector('[data-day="2026-12-31"]'));
    key("ArrowRight");
    expect(screen.getByRole("heading").textContent).toMatch(/January/);
    expect(focused()).toBe("2027-01-01");
    key("ArrowLeft");
    expect(focused()).toBe("2026-12-31");
    key("PageUp");
    expect(focused(), "the same day a month back, or that month's last").toBe("2026-11-30");
    key("Home"); key("ArrowUp"); key("ArrowUp");
    expect(focused()).toBe("2026-11-16");
  });
  it("without onMonth the keys stop at the month's edge", () => {
    const { container } = render(<Month label="Plans" month="2026-12" onSelect={() => {}} />);
    focusOn(container.querySelector('[data-day="2026-12-01"]'));
    key("ArrowLeft"); key("ArrowUp");
    expect(focused()).toBe("2026-12-01");
    expect(screen.queryByRole("button", { name: "Previous month" })).toBeNull();
  });
  it("its month buttons ask for the month before and after, across a year", () => {
    const onMonth = vi.fn();
    render(<Month label="Plans" month="2026-12" onMonth={onMonth} />);
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(onMonth.mock.calls).toEqual([["2027-01"], ["2026-11"]]);
  });
  it("a month its applet draws later takes the focus to the day walked to; one it never draws leaves no focus waiting", () => {
    const onMonth = vi.fn();
    const { container, rerender } = render(<Month label="Plans" month="2026-12" onMonth={onMonth} onSelect={() => {}} />);
    focusOn(container.querySelector('[data-day="2026-12-31"]'));
    key("ArrowRight");
    expect(onMonth).toHaveBeenLastCalledWith("2027-01");
    expect(focused(), "still December until the applet draws January").toBe("2026-12-31");
    act(() => rerender(<Month label="Plans" month="2027-01" onMonth={onMonth} onSelect={() => {}} />));
    expect(focused()).toBe("2027-01-01");
    // asked again, never drawn; then the person turns the month with its button: the focus stays on the button
    key("ArrowLeft");
    expect(onMonth).toHaveBeenLastCalledWith("2026-12");
    const back = screen.getByRole("button", { name: "Previous month" });
    act(() => back.focus());
    fireEvent.click(back);
    act(() => rerender(<Month label="Plans" month="2026-12" onMonth={onMonth} onSelect={() => {}} />));
    expect(document.activeElement).toBe(back);
  });
  it("a walk into a month drawn later is let go when the focus leaves the grid, or a month button is pressed", () => {
    const onMonth = vi.fn();
    const { container, rerender } = render(<><Month label="Plans" month="2026-12" onMonth={onMonth} onSelect={() => {}} /><button type="button">Elsewhere</button></>);
    const at = (month: string) => rerender(<><Month label="Plans" month={month} onMonth={onMonth} onSelect={() => {}} /><button type="button">Elsewhere</button></>);
    focusOn(container.querySelector('[data-day="2026-12-31"]'));
    key("ArrowRight");
    // the person goes elsewhere, and that goes too: the focus is on the page when January is drawn
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    act(() => elsewhere.focus());
    act(() => elsewhere.blur());
    act(() => at("2027-01"));
    expect(document.activeElement).toBe(document.body);
    // a walk back to December, then a month button pressed with no pointer (a screen reader's click)
    focusOn(container.querySelector('[data-day="2027-01-01"]'));
    key("ArrowLeft");
    act(() => { screen.getByRole("button", { name: "Next month" }).click(); });
    act(() => at("2026-12"));
    expect(focused(), "December's 31st is not pulled into focus").not.toBe("2026-12-31");
    // a walk into February, then another day focused some other way (a screen reader's cursor) before it is drawn
    act(() => at("2027-01"));
    focusOn(container.querySelector('[data-day="2027-01-31"]'));
    key("ArrowRight");
    focusOn(container.querySelector('[data-day="2027-01-10"]'));
    act(() => at("2027-02"));
    expect(focused(), "February 1st is not pulled into focus").not.toBe("2027-02-01");
    // a walk into March, and the window left and come back, twice, before it is drawn: the walk still lands
    const feb28 = container.querySelector<HTMLElement>('[data-day="2027-02-28"]')!;
    focusOn(feb28);
    key("ArrowRight");
    for (let k = 0; k < 2; k++) { act(() => { fireEvent.blur(window); feb28.blur(); }); focusOn(feb28); }
    act(() => at("2027-03"));
    expect(focused()).toBe("2027-03-01");
    // the window gone before a walk starts doesn't count for it: the day it left, focused again, lets it go
    act(() => { fireEvent.blur(window); });
    const mar1st = container.querySelector<HTMLElement>('[data-day="2027-03-01"]')!;
    key("ArrowLeft");
    act(() => mar1st.blur()); focusOn(mar1st);
    act(() => at("2027-02"));
    expect(focused()).not.toBe("2027-02-28");
    act(() => at("2027-03"));
    focusOn(container.querySelector('[data-day="2027-03-01"]'));
    // but the day it left focused again with the window never gone (a screen reader's cursor) lets the walk go
    key("ArrowLeft");
    const mar1 = container.querySelector<HTMLElement>('[data-day="2027-03-01"]')!;
    act(() => mar1.blur()); focusOn(mar1);
    act(() => at("2027-02"));
    expect(focused()).not.toBe("2027-02-28");
  });
  it("while a walk waits for the next month, Tab comes back to the day it left", () => {
    const { container } = render(<><Month label="Plans" month="2026-12" onMonth={() => {}} onSelect={() => {}} /><button type="button">Elsewhere</button></>);
    focusOn(container.querySelector('[data-day="2026-12-31"]'));
    key("ArrowRight");
    expect(container.querySelector<HTMLElement>('[data-day][tabindex="0"]')!.dataset.day).toBe("2026-12-31");
  });
  it("once the month is drawn, the walk's day is the tab stop, even drawn in the button that had the focus", () => {
    // February and March 2027 both start on a Monday: the 10th is the same cell in each
    const draw = (month: string) => <Month label="Plans" month={month} onMonth={() => {}} onSelect={() => {}} />;
    const { container, rerender } = render(draw("2027-02"));
    focusOn(container.querySelector('[data-day="2027-02-10"]'));
    key("PageDown");
    act(() => rerender(draw("2027-03")));
    expect(focused()).toBe("2027-03-10");
    expect(container.querySelector<HTMLElement>('[data-day][tabindex="0"]')!.dataset.day).toBe("2027-03-10");
  });
  it("a key that goes nowhere (Home on a Monday) leaves nothing waiting: the next day clicked keeps the focus", () => {
    const { container } = render(<Live />);
    focusOn(container.querySelector('[data-day="2026-12-14"]'));
    key("Home");
    expect(focused()).toBe("2026-12-14");
    focusOn(container.querySelector('[data-day="2026-12-17"]'));
    expect(focused()).toBe("2026-12-17");
  });
  it("without onSelect a day is no button, and a month it can't read is this one", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 1, 3, 12));
    const { container } = render(<Month label="Feb" month="2026-13" />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(container.querySelectorAll("[data-day]")).toHaveLength(28);
    expect(container.querySelector("[data-day]")!.getAttribute("data-day")).toBe("2026-02-01");
  });
});

describe("the icons", () => {
  it("the 63 of level 23 draw exactly as they did at 1839b6bf, in the same order", () => {
    const old = ICON_NAMES.slice(0, 63);
    const hash = createHash("sha256").update(old.map((n) => `${n}=${renderToStaticMarkup(<Icon name={n} />)}`).join("\n")).digest("hex");
    expect(hash).toBe("1b287c90477e9941337d8f621050fdc3b5e81964682f2e61553d6348df2982ca");
    expect(old.slice(0, 3)).toEqual(["plus", "search", "chevron-right"]);
    expect(old[62]).toBe("info");
  });
  it("85 more by domain, each a 24px-grid drawing with something in it, every name once", () => {
    expect(ICON_NAMES).toHaveLength(148);
    expect(new Set(ICON_NAMES).size).toBe(148);
    for (const n of ["wallet", "footprints", "droplet", "moon", "flame", "heart", "utensils", "plane", "sun", "cloud-rain", "book", "music", "user", "briefcase", "kanban", "sofa", "paw", "star-filled"]) expect(ICON_NAMES, n).toContain(n);
    for (const n of ICON_NAMES.slice(63)) {
      const { container } = render(<Icon name={n} size={20} label={n} />);
      const svg = container.querySelector("svg")!;
      expect(svg.getAttribute("viewBox"), n).toBe("0 0 24 24");
      expect(svg.getAttribute("role"), n).toBe("img");
      expect(svg.children.length, `${n} draws nothing`).toBeGreaterThan(0);
      for (const d of [...svg.querySelectorAll("path")].map((p) => p.getAttribute("d")!)) expect(d, n).toMatch(/^M[-\d.\s,MmLlHhVvCcSsQqTtAaZz]+$/);
      cleanup();
    }
  });
  it("applets' types name every icon the kit draws, and no other", () => {
    const dts = readFileSync(join(process.cwd(), "applets/parachute.d.ts"), "utf8");
    const union = /export type IconName =([\s\S]*?);/.exec(dts)![1];
    // (table, layers, list, code and panel-left were drawn from level 23 but missing here until 1b)
    expect([...union.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]).sort()).toEqual([...ICON_NAMES].sort());
  });
});
