// Kit v2.5 (level 24, T-1256): the new parts and the newer props of older ones. What these prove: an applet written
// before level 24 draws exactly as it did (the markup of today's props, pinned below as 701935c0 drew it), each new part
// says what it shows to a screen reader, and nothing in a chart is told by colour alone (a bar past its limit is hatched
// and says "over"; the ring's done part is thicker than its track; in Daylight every mark is ink).
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Card, Choice, Empty, List } from "./parts";
import { Figure, Meter } from "./parts-figures";
import { ChipGroup } from "./parts-v2";
import { Callout, Facts, Lead, Section } from "./parts-compose";
import { Bars, Ring, Spark } from "./parts-charts";

afterEach(cleanup);
const css = readFileSync(join(process.cwd(), "src/kit/parts.css"), "utf8");

describe("an applet written before level 24 draws as it did (the markup of 701935c0)", () => {
  it.each([
    ["Card with a title", <Card title="Seed order"><p>Rye and kale.</p></Card>, "<section class=\"pa-card\"><h3 class=\"pa-card-title\">Seed order</h3><p>Rye and kale.</p></section>"],
    ["Card with no title", <Card><p>Only words.</p></Card>, "<section class=\"pa-card\"><p>Only words.</p></section>"],
    ["Empty", <Empty>No books yet.</Empty>, "<div class=\"pa-empty\"><svg class=\"pa-sprig\" viewBox=\"0 0 168 64\" aria-hidden=\"true\"><path class=\"pa-sprig-hill\" d=\"M4 56C40 46 70 44 96 50S146 60 164 52\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"></path><path d=\"M70 22 84 46M78 22 84.5 46M98 22 85.5 46M90 22 85 46\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1\"></path><path class=\"pa-sprig-canopy\" d=\"M68 22C68 13 75 8 84 8s16 5 16 14Q96.8 25 93.6 22 90.4 25 87.2 22 84 25 80.8 22 77.6 25 74.4 22 71.2 25 68 22Z\"></path><rect x=\"81\" y=\"45\" width=\"7\" height=\"6\" rx=\"1.2\" fill=\"currentColor\"></rect></svg><p>No books yet.</p></div>"],
    ["Empty with an icon", <Empty icon="book-open">No books yet.</Empty>, "<div class=\"pa-empty\"><span class=\"pa-empty-icon\" aria-hidden=\"true\"><svg class=\"pa-icon\" width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M2.5 5.5A2.5 2.5 0 0 1 5 3h4.5A3.5 3.5 0 0 1 12 6.5V20a2.5 2.5 0 0 0-2.5-2.5H4A1.5 1.5 0 0 1 2.5 16V5.5z\"></path><path d=\"M21.5 5.5A2.5 2.5 0 0 0 19 3h-4.5A3.5 3.5 0 0 0 12 6.5V20a2.5 2.5 0 0 1 2.5-2.5H20a1.5 1.5 0 0 0 1.5-1.5V5.5z\"></path></svg></span><p>No books yet.</p></div>"],
    ["Meter", <Meter value={3} of={5} label="Stretch: 3 of 5" />, "<div class=\"pa-meter\" role=\"progressbar\" aria-label=\"Stretch: 3 of 5\" aria-valuemin=\"0\" aria-valuemax=\"5\" aria-valuenow=\"3\"><span class=\"pa-meter-fill\" style=\"transform:scaleX(0.6)\"></span></div>"],
    ["Meter past its goal", <Meter value={7} of={5} label="Past it" />, "<div class=\"pa-meter\" role=\"progressbar\" aria-label=\"Past it\" aria-valuemin=\"0\" aria-valuemax=\"5\" aria-valuenow=\"5\"><span class=\"pa-meter-fill\" style=\"transform:scaleX(1)\"></span></div>"],
    ["Figure", <Figure label="Left" value="4,500" note="Q4" />, "<div class=\"pa-figure\" role=\"group\" aria-labelledby=\"_R_0_\"><span class=\"pa-figure-label\" id=\"_R_0_\">Left</span><span class=\"pa-figure-value\">4,500</span><span class=\"pa-figure-note\">Q4</span></div>"],
    ["List", <List label="Books" rows={[{ key: "1", title: "Dune", check: true, onPress: () => {} }, { key: "2", title: "Emma", meta: "Austen" }]} />, "<section class=\"pa-list pa-has-marks pa-has-label\" aria-label=\"Books\"><h3 class=\"pa-list-label\">Books</h3><ul><li><button type=\"button\" class=\"pa-row pa-has-mark\" aria-pressed=\"true\"><span class=\"pa-row-mark pa-check pa-on\" aria-hidden=\"true\"><span class=\"pa-check-box\"><svg viewBox=\"0 0 14 14\" width=\"13\" height=\"13\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2.5 7.3l3 3 6-6.3\"></path></svg></span></span><span class=\"pa-row-title\">Dune</span></button></li><li><div class=\"pa-row\"><span class=\"pa-row-title\">Emma</span><span class=\"pa-row-meta\">Austen</span></div></li></ul></section>"],
    ["Choice of two", <Choice label="Motion" value="a" onChange={() => {}} options={[{ value: "a", label: "A", says: "x" }, { value: "b", label: "B" }]} />, "<div class=\"pa-choice\"><span class=\"pa-choice-label\" id=\"_R_0_-l\">Motion</span><div class=\"pa-seg\" role=\"radiogroup\" aria-labelledby=\"_R_0_-l\" aria-describedby=\"_R_0_-s\"><button type=\"button\" role=\"radio\" aria-checked=\"true\" tabindex=\"0\">A</button><button type=\"button\" role=\"radio\" aria-checked=\"false\" tabindex=\"-1\">B</button></div><p class=\"pa-choice-says\" id=\"_R_0_-s\">x</p></div>"],
    ["ChipGroup", <ChipGroup label="Kind" value="a" onChange={() => {}} options={[{ value: "a", label: "A" }, { value: "b", label: "B", count: 2 }]} />, "<div class=\"pa-chips pa-chips-wrap\" role=\"radiogroup\" aria-label=\"Kind\"><button type=\"button\" class=\"pa-chip pa-chip-on\" role=\"radio\" aria-checked=\"true\" tabindex=\"0\"><span>A</span></button><button type=\"button\" class=\"pa-chip\" role=\"radio\" aria-checked=\"false\" tabindex=\"-1\"><span>B</span><span class=\"pa-chip-count\">2</span></button></div>"],
  ])("%s", (_name, el, was) => expect(renderToStaticMarkup(el)).toBe(was));

  it("Card's and Empty's own rules in the kit's sheet are as they were", () => {
    for (const rule of [
      ".pa-card { margin: 0 0 var(--gap); padding: var(--pad); background: var(--surface); border: var(--border-w) solid var(--card-border);\n  border-radius: var(--radius-card); box-shadow: var(--shadow-card); }",
      ".pa-card-title { margin: 0 0 4px; font: 600 var(--fs-lead)/1.3 var(--sans); letter-spacing: -.01em; color: var(--ink); }",
      ".pa-card > :last-child { margin-bottom: 0; }",
      ".pa-card p { margin: 0 0 6px; color: var(--ink-muted); }",
      ".pa-empty { display: grid; justify-items: center; gap: 8px; padding: var(--gap) 0; color: var(--ink-muted); font: var(--fs-body)/1.45 var(--sans); text-align: center; }",
      ".pa-empty p { margin: 0; }",
    ]) expect(css).toContain(rule);
  });
});

describe("Card's and Empty's newer props", () => {
  it("onPress makes the whole card one button, named by its title, with a ›; a button in its aside stays its own", () => {
    const open = vi.fn(), star = vi.fn();
    const { container, getByRole } = render(<Card title="The Overstory" kicker="Richard Powers" aside={<button type="button" onClick={star}>Star</button>} footer="Page 212" onPress={open}><p>Reading</p></Card>);
    const card = container.querySelector("section.pa-card.pa-card-press")!;
    expect(card).toBeTruthy();
    const hit = getByRole("button", { name: "The Overstory" });
    expect(hit.className).toBe("pa-card-hit");
    expect(card.querySelectorAll("button.pa-card-hit")).toHaveLength(1);
    fireEvent.click(hit);
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.click(getByRole("button", { name: "Star" }));
    expect(star).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(card.querySelector(".pa-card-kicker")?.textContent).toBe("Richard Powers");
    // a title that says nothing still leaves the button a name
    const { getAllByRole } = render(<><Card title="" onPress={open}>x</Card><Card title="  " onPress={open}>y</Card></>);
    expect(getAllByRole("button", { name: "Open" })).toHaveLength(2);
    // an accent Lead's kicker is in the accent's text; a toned one's in ink
    expect(css).not.toContain(".pa-lead:not(.pa-lead-accent)");
    expect(card.querySelector(".pa-card-foot")?.textContent).toBe("Page 212");
    expect(card.querySelector(".pa-card-go")?.getAttribute("aria-hidden")).toBe("true");
  });
  it("level and tone are classes on the card; a tone's edge is ink in Daylight", () => {
    const { container } = render(<><Card title="A" level="sunken" /><Card title="B" level="flat" tone="danger" /><Card title="C" level="raised" /></>);
    const [a, b, c] = [...container.querySelectorAll("section")];
    expect(a.className).toBe("pa-card pa-card-sunken");
    expect(b.className).toBe("pa-card pa-card-flat pa-card-tone pa-card-tone-danger");
    expect(c.className).toBe("pa-card");
    expect(css).toMatch(/:root\[data-daylight="true"\] \.pa-card\.pa-card-tone \{ --pa-edge: var\(--ink\); \}/);
  });
  it("a picture of its own is drawn only from a data: or blob: address (the frame's policy refuses the web), at its size", () => {
    const { container } = render(<><Card title="A" media={{ src: "data:image/png;base64,iVBORw0KGgo=", alt: "Bed", width: 4, height: 3 }} /><Card title="B" media={{ src: "https://example.com/x.png", alt: "X", width: 4, height: 3 }} /></>);
    const [a, b] = [...container.querySelectorAll(".pa-card-media img")];
    expect(a.getAttribute("src")).toMatch(/^data:image\/png/);
    expect([a.getAttribute("width"), a.getAttribute("height"), a.getAttribute("alt")]).toEqual(["4", "3", "Bed"]);
    expect(b.getAttribute("src")).toBeNull();
  });
  it("Empty says what this will become, and its one action starts it", () => {
    const add = vi.fn();
    const { container, getByRole } = render(<Empty icon="book-open" title="Your shelf" action={{ label: "Add a book", onPress: add }}>Books you read.</Empty>);
    expect(container.querySelector(".pa-empty-title")?.textContent).toBe("Your shelf");
    const b = getByRole("button", { name: "Add a book" });
    expect(b.className).toContain("pa-primary");
    fireEvent.click(b);
    expect(add).toHaveBeenCalledTimes(1);
  });
});

describe("the newer props of List, Meter, Figure, Choice and ChipGroup", () => {
  it("a done row is struck through and quiet", () => {
    const { container } = render(<List rows={[{ key: "1", title: "Stretch", check: true, done: true }, { key: "2", title: "Walk", check: false }]} />);
    const rows = container.querySelectorAll(".pa-row");
    expect(rows[0].className).toContain("pa-row-done");
    expect(rows[1].className).not.toContain("pa-row-done");
    expect(css).toMatch(/\.pa-row\.pa-row-done \.pa-row-title \{[^}]*text-decoration: line-through/);
  });
  it("a Meter past its limit is over: the fill stops at the limit, what is past is drawn apart, and the limit is marked", () => {
    const { container } = render(<Meter value={450} of={600} limit={380} label="Groceries: 450 of a 380 budget" />);
    const m = container.querySelector(".pa-meter")!;
    expect(m.className).toBe("pa-meter pa-meter-marked pa-meter-over");
    expect((m.querySelector(".pa-meter-fill") as HTMLElement).style.transform).toBe(`scaleX(${380 / 600})`);
    // from the start of the line, as the fill grows (right to left as well)
    expect((m.querySelector(".pa-meter-past") as HTMLElement).getAttribute("style")).toContain(`inset-inline-start: ${(380 / 600) * 100}%`);
    expect(m.getAttribute("data-past")).toBe("part");
    // sized, not scaled: its hatch keeps its stripes however little is over
    expect(parseFloat((m.querySelector(".pa-meter-past") as HTMLElement).style.width)).toBeCloseTo(((450 - 380) / 600) * 100, 3);
    expect((m.querySelector(".pa-meter-past") as HTMLElement).style.transform).toBe("");
    expect(m.querySelector(".pa-meter-limit")).toBeTruthy();
    expect(m.getAttribute("aria-valuenow")).toBe("450");
    // under the limit: not over, the limit still marked
    const { container: c2 } = render(<Meter value={200} of={600} limit={380} tone="success" label="Fine" />);
    expect(c2.querySelector(".pa-meter")!.className).toBe("pa-meter pa-meter-success pa-meter-marked");
    expect(c2.querySelector(".pa-meter-past")).toBeNull();
  });
  it("a Meter over with no limit inside the bar draws its whole fill as over, in colour and in Daylight", () => {
    for (const m of [<Meter value={7} of={5} over label="Over" />, <Meter value={700} of={600} limit={600} label="Over" />]) {
      const { container } = render(m);
      const el = container.querySelector(".pa-meter")!;
      expect(el.className).toContain("pa-meter-over");
      expect(el.getAttribute("data-past")).toBe("all");
      expect(el.querySelector(".pa-meter-past")).toBeNull();
      expect((el.querySelector(".pa-meter-fill") as HTMLElement).style.transform).toBe("none");
    }
    const { container: little } = render(<Meter value={1} of={10} over label="Over" />);
    expect((little.querySelector(".pa-meter-fill") as HTMLElement).style.width).toBe("10%");
    expect(css).toMatch(/\.pa-meter-over\[data-past="all"\] \.pa-meter-fill \{ background: repeating-linear-gradient/);
    expect(css).toMatch(/:root\[data-daylight="true"\] \.pa-meter-over\[data-past="all"\] \.pa-meter-fill,/);
  });
  it("a plain Figure has no box of its own", () => {
    const { container } = render(<Figure plain label="This week" value="18 h" />);
    expect(container.querySelector(".pa-figure")!.className).toBe("pa-figure pa-figure-plain");
  });
  it("Choice takes five to seven, wrapping; four or fewer are drawn as before", () => {
    const opts = ["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: v }));
    const { container } = render(<Choice label="Energy" value="3" onChange={() => {}} options={opts} />);
    expect(container.querySelector(".pa-seg")!.hasAttribute("data-many")).toBe(true);
    expect(container.querySelectorAll('[role="radio"]')).toHaveLength(5);
    const { container: c4 } = render(<Choice label="Four" value="1" onChange={() => {}} options={opts.slice(0, 4)} />);
    expect(c4.querySelector(".pa-seg")!.hasAttribute("data-many")).toBe(false);
  });
  it("ChipGroup `labelled` shows its label and names the group by it", () => {
    const { container, getByRole } = render(<ChipGroup labelled label="Shelf" value="a" onChange={() => {}} options={[{ value: "a", label: "Reading" }]} />);
    expect(container.querySelector(".pa-chips-label")?.textContent).toBe("Shelf");
    expect(getByRole("radiogroup", { name: "Shelf" })).toBeTruthy();
  });
});

describe("Section, Lead, Callout, Facts", () => {
  it("a Section is a region named by its <h2>, its aside beside it", () => {
    const { getByRole } = render(<Section title="This week" note="3 of 5" aside={<button type="button">Add</button>}><p>x</p></Section>);
    const region = getByRole("region", { name: "This week" });
    expect(region.querySelector("h2.pa-section-title")?.textContent).toBe("This week");
    expect(region.querySelector(".pa-section-note")?.textContent).toBe("3 of 5");
    expect(region.querySelector(".pa-section-aside button")?.textContent).toBe("Add");
  });
  it("a Lead is the screen's focal region: its title an <h2>, its value in the display face; in Daylight paper with a 2px rule", () => {
    const { getByRole, container } = render(<Lead kicker="December" title="Spent so far" value="$1,204" note="12 days to go" tone="warning" actions={<button type="button">Add</button>} />);
    const region = getByRole("region", { name: "Spent so far" });
    expect(region.className).toBe("pa-lead pa-lead-warning");
    expect(container.querySelector(".pa-lead-value")?.textContent).toBe("$1,204");
    expect(css).toMatch(/\.pa-lead \.pa-lead-value \{[^}]*var\(--fs-display\)[^}]*var\(--display/);
    expect(css).toMatch(/:root\[data-daylight="true"\] \.pa-lead \{ background: var\(--surface\); border: 2px solid var\(--ink\); \}/);
    // plain: no surface; any tone, the accent's too, is an edge at its start
    cleanup();
    const { container: plain } = render(<Lead plain tone="accent" title="Done" value="4 of 7" />);
    expect(plain.querySelector("section")!.className).toBe("pa-lead pa-lead-accent pa-lead-plain");
    // every tone a part draws by class has a rule of its own (one starting a line, not only Daylight's), neutral and a
    // plain Lead's accent too (none falls back unseen)
    for (const t of ["neutral", "success", "warning", "danger", "info"]) for (const base of ["pa-spark", "pa-bar", "pa-ring", "pa-meter", "pa-timeline", "pa-month"])
      expect(css, `.${base}-${t}`).toMatch(new RegExp(String.raw`^\.${base}-${t}[\s{,.:]`, "m"));
    for (const t of ["neutral", "success", "warning", "danger", "info"]) expect(css, `.pa-trend-${t}`).toContain(`.pa-trend-s.pa-trend-${t} {`);
    expect(css).toContain(".pa-lead-plain.pa-lead-accent {");
  });
  it("a Callout is a note with its tone's icon, and one action", () => {
    const go = vi.fn();
    const { getByRole, container } = render(<Callout tone="warning" title="Two bills are late" action={{ label: "See them", onPress: go }}>Due Friday.</Callout>);
    const note = getByRole("note");
    expect(note.className).toBe("pa-callout pa-callout-warning");
    expect(container.querySelector(".pa-callout-icon svg")).toBeTruthy();
    fireEvent.click(getByRole("button", { name: "See them" }));
    expect(go).toHaveBeenCalledTimes(1);
    expect(css).toMatch(/:root\[data-daylight="true"\] \.pa-callout \{ --pa-edge: var\(--ink\); --pa-wash: var\(--surface\);/);
  });
  it("Facts is a <dl> of label and value, two across by default; an empty value is a dash", () => {
    const { container } = render(<Facts items={[{ label: "Author", value: "Powers" }, { label: "Lent to", value: "" }]} />);
    const dl = container.querySelector("dl.pa-facts")!;
    expect(dl.getAttribute("data-cols")).toBe("2");
    expect([...dl.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Author", "Lent to"]);
    expect([...dl.querySelectorAll("dd")].map((d) => d.textContent)).toEqual(["Powers", "—"]);
  });
});

describe("the charts say what they show, and never by colour alone", () => {
  it("Spark is one image named by its finding; its line holds every value and its last one is dotted", () => {
    const { getByRole, container } = render(<Spark values={[1, 3, 2, 5]} label="Up from 1 to 5" />);
    const img = getByRole("img", { name: "Up from 1 to 5" });
    expect(img.querySelector("polyline")!.getAttribute("points")!.split(" ")).toHaveLength(4);
    expect(container.querySelector(".pa-spark-end")).toBeTruthy();
    // one value: a dot, no line
    const { container: one } = render(<Spark values={[4]} label="Just one" />);
    expect(one.querySelector("polyline")).toBeNull();
    expect(one.querySelector(".pa-spark-end")).toBeTruthy();
  });
  it("Bars: the drawing is one image named by its finding; its figures are a table beside it, not inside it", () => {
    const { getByRole, container } = render(<Bars table label="Groceries over budget" format={(n) => `$${n}`}
      items={[{ label: "Groceries", value: 412, limit: 380 }, { label: "Transport", value: 96, limit: 150 }]} target={{ value: 300, label: "Goal $300" }} />);
    const img = getByRole("img", { name: "Groceries over budget" });
    const table = getByRole("table", { name: "Groceries over budget" });
    expect(img.contains(table)).toBe(false);
    expect(img.getAttribute("aria-describedby")).toBe(table.id);
    expect(table.parentElement!.className, "clipped in a box of its own, so a wide table never widens the page").toBe("pa-unseen");
    expect([...table.querySelectorAll("tbody tr")].map((r) => r.textContent)).toEqual(["Groceries$412 of $380", "Transport$96 of $150"]);
    expect(table.querySelector("tfoot")?.textContent).toBe("Goal $300$300");
    // the one past its limit is hatched and says over, in words; the other isn't
    const bars = container.querySelectorAll(".pa-bar");
    expect(bars[0].className).toContain("pa-bar-over");
    expect(bars[0].querySelector(".pa-bar-past")).toBeTruthy();
    expect(bars[0].querySelector(".pa-bar-value")?.textContent).toBe("$412 over");
    expect(bars[1].className).not.toContain("pa-bar-over");
    expect(bars[1].querySelector(".pa-bar-past")).toBeNull();
    // the target is drawn through each bar and named once under them
    expect(container.querySelectorAll(".pa-bar-target")).toHaveLength(2);
    expect(container.querySelector(".pa-bars-key")?.textContent).toBe("Goal $300");
    expect(css).toMatch(/\.pa-bar-past \{[^}]*repeating-linear-gradient/);
  });
  it("Bars: without `table`, no table; the full length is the largest value, limit or target unless `max` says", () => {
    const { container } = render(<Bars label="Hours" items={[{ label: "M", value: 2 }, { label: "T", value: 4 }]} />);
    expect(container.querySelector("table")).toBeNull();
    const v = [...container.querySelectorAll<HTMLElement>(".pa-bar")].map((b) => b.style.getPropertyValue("--v"));
    expect(v).toEqual(["0.5", "1"]);
    const { container: c2 } = render(<Bars label="Hours" max={8} items={[{ label: "M", value: 2 }]} />);
    expect(c2.querySelector<HTMLElement>(".pa-bar")!.style.getPropertyValue("--v")).toBe("0.25");
  });
  it("Bars across: every track one length, so the bars compare: the figures' column fits the longest, its 'over' too", () => {
    const { container } = render(<Bars across label="Spent" format={(n) => `$${n.toFixed(2)}`}
      items={[{ label: "Groceries", value: 412, limit: 380 }, { label: "Transport", value: 96, limit: 150 }]} />);
    // "$412.00" and " over"
    expect(container.querySelector<HTMLElement>(".pa-bars-plot")!.style.getPropertyValue("--pa-bars-figures")).toBe("12");
    expect(css).toContain(".pa-bars-across .pa-bar { display: grid; grid-template-columns: minmax(4em, 32%) minmax(0, 1fr) calc(var(--pa-bars-figures, 6) * 1ch + 1ch);");
  });
  it("Ring is one image named by its label: its done part in proportion, full past its goal, none at zero", () => {
    const C = 2 * Math.PI * 42;
    const dash = (el: Element) => Number(el.querySelector(".pa-ring-done")?.getAttribute("stroke-dasharray")?.split(" ")[0]);
    const { getByRole, container } = render(<Ring value={5} of={8} label="Water: 5 of 8"><span>5</span></Ring>);
    expect(getByRole("img", { name: "Water: 5 of 8" })).toBeTruthy();
    expect(dash(container)).toBeCloseTo((5 / 8) * C, 1);
    expect(container.querySelector(".pa-ring-middle")?.textContent).toBe("5");
    const { container: past } = render(<Ring value={12} of={8} label="Past" />);
    expect(dash(past)).toBeCloseTo(C, 1);
    const { container: none } = render(<Ring value={0} of={8} label="None" />);
    expect(none.querySelector(".pa-ring-done")).toBeNull();
  });
  it("in Daylight every chart's mark is ink, told apart by shape: hatching, an outline, a thinner track", () => {
    for (const rule of [
      /:root\[data-daylight="true"\] \.pa-spark \{ color: var\(--ink\); \}/,
      /:root\[data-daylight="true"\] \.pa-bar \{ --pa-mark: var\(--ink\); \}/,
      /:root\[data-daylight="true"\] \.pa-bar-info \.pa-bar-fill \{ background: var\(--surface\); box-shadow: inset 0 0 0 2px var\(--ink\); \}/,
      /:root\[data-daylight="true"\] \.pa-bar-warning \.pa-bar-fill \{ background: repeating-linear-gradient\(-45deg, var\(--ink\)/,
      /:root\[data-daylight="true"\] \.pa-bar-danger \.pa-bar-fill, :root\[data-daylight="true"\] \.pa-bar-past \{ background: repeating-linear-gradient\(45deg, var\(--ink\)/,
      /:root\[data-daylight="true"\] \.pa-ring \{ color: var\(--ink\); \}/,
      /:root\[data-daylight="true"\] \.pa-ring-track \{ stroke: var\(--ink\); stroke-width: 1\.5; \}/,
    ]) expect(css).toMatch(rule);
    // and the ring's done part is thicker than its track in every look
    const width = (sel: string) => Number(new RegExp(`\\${sel} \\{[^}]*stroke-width: ([\\d.]+)`).exec(css)?.[1]);
    expect(width(".pa-ring-done")).toBeGreaterThan(width(".pa-ring-track"));
  });
  it("nothing in the new parts moves but by transform and opacity (no transition or animation of their own)", () => {
    const block = css.slice(css.indexOf("Kit v2.5 (level 24)"));
    expect(block).not.toMatch(/\b(?:transition|animation)\s*:/);
  });
});
