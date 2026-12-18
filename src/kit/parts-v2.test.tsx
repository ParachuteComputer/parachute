// @vitest-environment jsdom
// Kit v2 primitives & Kit v1 fixes (T-888 PR 2): Icon, StatGrid, Switch, ChipGroup, Split, Mark,
// plus List icons/checkboxes/mixed-marks, Fields continuous rows & Switch, Search icon/clear,
// Tag semantic tones, and Days 7-column weekly tile heatmap.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Icon, ICON_NAMES } from "./icons";
import { Days, Empty, List } from "./parts";
import { Fields } from "./parts-data";
import { Tag } from "./parts-figures";
import { ChipGroup, Mark, Split, StatGrid, Switch } from "./parts-v2";
import { Button, Search, Tabs } from "./screen";

afterEach(cleanup);

describe("Icon", () => {
  it("ships the full brief icon vocabulary (~50-60 crisp stroke SVGs)", () => {
    expect(ICON_NAMES.length).toBeGreaterThanOrEqual(50);
    const required = [
      // navigation
      "plus", "search", "chevron-right", "chevron-down", "arrow-left", "more-horizontal", "x", "check", "sliders", "settings",
      // content
      "file-text", "folder", "folder-open", "book-open", "calendar", "clock", "tag", "hash", "link", "paperclip",
      "image", "mic", "mic-off", "play", "pause", "sparkles", "star", "flame", "heart",
      "table", "layers", "list", "code", "panel-left",
      // actions
      "edit", "trash", "share", "copy", "download", "upload", "pin", "refresh", "filter", "sort", "eye", "lock", "users", "bot", "radio",
    ] as const;
    for (const name of required) expect(ICON_NAMES, name).toContain(name);
  });

  it("renders decorative by default and accessible when given a label", () => {
    const { container, rerender } = render(<Icon name="sparkles" size={20} />);
    const svg = container.querySelector("svg.pa-icon")!;
    expect(svg).toBeTruthy();
    expect(svg.getAttribute("width")).toBe("20");
    expect(svg.getAttribute("height")).toBe("20");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("role")).toBeNull();

    rerender(<Icon name="lock" size={16} label="Encrypted" />);
    const labelled = screen.getByRole("img", { name: "Encrypted" });
    expect(labelled.tagName.toLowerCase()).toBe("svg");
    expect(labelled.getAttribute("aria-hidden")).toBeNull();
  });

  it("strokeWidth wins over the sheet's stroke (a presentation attribute would lose to .pa-icon's rule)", () => {
    const { container } = render(<Icon name="plus" strokeWidth={2.5} />);
    const svg = container.querySelector("svg.pa-icon") as SVGElement;
    expect(svg.style.getPropertyValue("--pa-icon-stroke")).toBe("2.5");
  });

  it("wires optional icon prop into Button, List rows, Tabs, and Empty", () => {
    const { container } = render(
      <>
        <Button icon="plus" kind="primary">New note</Button>
        <Tabs label="Views" current="notes" onChange={() => {}} tabs={[{ key: "notes", label: "Notes", icon: "file-text" }, { key: "folders", label: "Folders", icon: "folder" }]} />
        <List label="Items" rows={[{ key: "1", title: "Garden plan", icon: "book-open", onPress: () => {} }]} />
        <Empty icon="inbox">All caught up.</Empty>
      </>,
    );
    expect(screen.getByRole("button", { name: "New note" }).querySelector("svg.pa-icon")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Notes" }).querySelector("svg.pa-icon")).toBeTruthy();
    expect(container.querySelector(".pa-row-mark svg.pa-icon")).toBeTruthy();
    expect(container.querySelector(".pa-empty .pa-empty-icon svg.pa-icon")).toBeTruthy();
    expect(container.querySelector(".pa-empty .pa-sprig")).toBeNull();
  });
});

describe("Kit v1 fixes: List, Fields, Search, Tag, Days", () => {
  it("List renders a compact checkbox indicator inside its mark slot and clean check state", () => {
    const { container } = render(
      <List label="Habits" rows={[
        { key: "1", title: "Walk", check: true, onPress: () => {} },
        { key: "2", title: "Read", check: false, onPress: () => {} },
      ]} />,
    );
    const checks = container.querySelectorAll(".pa-row-mark.pa-check");
    expect(checks).toHaveLength(2);
    expect(checks[0].classList.contains("pa-on")).toBe(true);
    expect(checks[0].querySelector(".pa-check-box svg")).toBeTruthy();
    expect(checks[1].classList.contains("pa-on")).toBe(false);
    expect(checks[1].querySelector(".pa-check-box")).toBeTruthy();
  });

  it("Fields wraps each row in a single container and uses a Switch for yesno fields", async () => {
    const onSave = vi.fn();
    const { container } = render(
      <Fields label="Details" onSave={onSave} fields={[
        { name: "pages", label: "Pages", kind: "number", value: 320 },
        { name: "lent", label: "Lent out", kind: "yesno", value: false },
      ]} />,
    );
    expect(container.querySelectorAll(".pa-fields-row")).toHaveLength(2);
    const sw = screen.getByRole("switch", { name: "Lent out" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await act(async () => { fireEvent.click(sw); });
    expect(onSave).toHaveBeenCalledWith("lent", true);
    expect(sw.getAttribute("aria-checked")).toBe("true");
  });

  it("Search renders leading search icon and themed clear button that clears and re-searches", () => {
    const onSearch = vi.fn();
    const { container } = render(<Search label="Search notes" onSearch={onSearch} />);
    expect(container.querySelector(".pa-search .pa-search-icon")).toBeTruthy();
    const input = screen.getByRole("searchbox", { name: "Search notes" }) as HTMLInputElement;
    expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();

    fireEvent.change(input, { target: { value: "garden" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSearch).toHaveBeenCalledWith("garden");

    const clear = screen.getByRole("button", { name: "Clear Search notes" });
    fireEvent.click(clear);
    expect(input.value).toBe("");
    expect(onSearch).toHaveBeenLastCalledWith("");
    expect(screen.queryByRole("button", { name: /clear/i })).toBeNull();
  });

  it("Tag supports semantic tones while preserving legacy default and wants classes", () => {
    render(
      <>
        <Tag>Plain</Tag>
        <Tag wants>Overdue</Tag>
        <Tag tone="success">Active</Tag>
        <Tag tone="warning">Pending</Tag>
        <Tag tone="danger">Blocked</Tag>
        <Tag tone="info">Draft</Tag>
        <Tag tone="accent">Featured</Tag>
      </>,
    );
    expect(screen.getByText("Plain").className).toBe("pa-tag");
    expect(screen.getByText("Overdue").className).toBe("pa-tag pa-tag-wants");
    expect(screen.getByText("Active").className).toContain("pa-tag-success");
    expect(screen.getByText("Pending").className).toContain("pa-tag-warning");
    expect(screen.getByText("Blocked").className).toContain("pa-tag-danger");
    expect(screen.getByText("Draft").className).toContain("pa-tag-info");
    expect(screen.getByText("Featured").className).toContain("pa-tag-accent");
  });

  it("Days renders a 7-column weekly tile heatmap with M T W T F S S labels and intensity levels", () => {
    const counts = [0, 1, 2, 4, 0, 1, 3, 2, 0, 0, 1, 4, 2, 1];
    const { container } = render(<Days counts={counts} label="Writing" />);
    const fig = screen.getByRole("img", { name: "Writing: 21 in 14 days" });
    expect(fig.tagName).toBe("FIGURE");
    const weekdayLabels = Array.from(container.querySelectorAll(".pa-days-dow")).map((el) => el.textContent);
    expect(weekdayLabels).toEqual(["M", "T", "W", "T", "F", "S", "S"]);
    const tiles = container.querySelectorAll(".pa-days-tile");
    expect(tiles).toHaveLength(14);
    expect(container.querySelector(".pa-days-tile.pa-days-today")).toBeTruthy();
    expect(container.querySelector('[data-level="0"]')).toBeTruthy();
    expect(container.querySelector('[data-level="3"]')).toBeTruthy();
  });
});

describe("StatGrid", () => {
  it("renders compact KPI items with optional icon, delta, and semantic tone", () => {
    const { container } = render(
      <StatGrid
        label="Summary"
        items={[
          { key: "streak", label: "Streak", value: "12d", delta: "+3 this week", icon: "flame", tone: "success" },
          { key: "done", label: "Today", value: "4 / 5", icon: "check" },
          { key: "overdue", label: "Overdue", value: 1, tone: "danger" },
        ]}
      />,
    );
    const grid = screen.getByRole("group", { name: "Summary" });
    expect(grid.getAttribute("data-cols")).toBe("3");
    expect(container.querySelectorAll(".pa-stat")).toHaveLength(3);
    expect(screen.getByText("12d")).toBeTruthy();
    expect(screen.getByText("+3 this week")).toBeTruthy();
    expect(container.querySelector(".pa-stat-success .pa-icon")).toBeTruthy();
    expect(container.querySelector(".pa-stat-danger")).toBeTruthy();
  });
});

describe("Switch", () => {
  it("renders accessible role=switch, toggles on click, and respects disabled", () => {
    function Demo() {
      const [on, setOn] = useState(false);
      return <Switch checked={on} onChange={setOn} label="Identify speakers" says="Separates voices in recordings." />;
    }
    render(<Demo />);
    const sw = screen.getByRole("switch", { name: /Identify speakers/ });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Separates voices in recordings.")).toBeTruthy();
    fireEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("false");

    const spy = vi.fn();
    render(<Switch checked={false} onChange={spy} label="Locked" disabled />);
    fireEvent.click(screen.getByRole("switch", { name: "Locked" }));
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("ChipGroup", () => {
  it("supports single-select and multi-select with icons and counts", () => {
    function Single() {
      const [v, setV] = useState<"all" | "book" | "journal">("all");
      return (
        <ChipGroup
          label="Note type"
          value={v}
          onChange={setV}
          options={[
            { value: "all", label: "All", count: 12 },
            { value: "book", label: "Book", icon: "book-open", count: 4 },
            { value: "journal", label: "Journal", icon: "calendar" },
          ]}
        />
      );
    }
    render(<Single />);
    const group = screen.getByRole("radiogroup", { name: "Note type" });
    const book = screen.getByRole("radio", { name: /Book/ });
    const all = screen.getByRole("radio", { name: /All/ });
    expect(all.getAttribute("aria-checked")).toBe("true");
    expect(book.getAttribute("aria-checked")).toBe("false");
    expect(book.querySelector("svg.pa-icon")).toBeTruthy();
    fireEvent.click(book);
    expect(book.getAttribute("aria-checked")).toBe("true");
    expect(all.getAttribute("aria-checked")).toBe("false");
    // the arrow keys move the choice, as in Choice; only the chosen chip is a Tab stop
    fireEvent.keyDown(group, { key: "ArrowRight" });
    const journal = screen.getByRole("radio", { name: /Journal/ });
    expect(journal.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(journal);
    expect([all, book, journal].map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
    fireEvent.keyDown(group, { key: "Home" });
    expect(all.getAttribute("aria-checked")).toBe("true");

    cleanup();
    function Multi() {
      const [vals, setVals] = useState<string[]>(["focus"]);
      return (
        <ChipGroup
          label="Tags"
          multiple
          value={vals}
          onChange={setVals}
          options={[
            { value: "focus", label: "Focus" },
            { value: "reading", label: "Reading" },
            { value: "movement", label: "Movement" },
          ]}
        />
      );
    }
    render(<Multi />);
    fireEvent.click(screen.getByRole("button", { name: "Reading" }));
    expect(screen.getByRole("button", { name: "Focus" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Reading" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Focus" }));
    expect(screen.getByRole("button", { name: "Focus" }).getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Split", () => {
  it("tracks open state, renders empty placeholder when closed, and invokes onBack when open", () => {
    const onBack = vi.fn();
    const { container, rerender } = render(
      <Split list={<div>Item list</div>} detail={<div>Item detail</div>} open={false} onBack={onBack} empty={<div>Select an item</div>} />,
    );
    const root = container.querySelector(".pa-split")!;
    expect(root.classList.contains("pa-split-open")).toBe(false);
    expect(screen.getByText("Select an item")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();

    rerender(
      <Split list={<div>Item list</div>} detail={<div>Item detail</div>} open onBack={onBack} backLabel="All notes" empty={<div>Select an item</div>} />,
    );
    expect(root.classList.contains("pa-split-open")).toBe(true);
    expect(screen.getByText("Item detail")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All notes" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe("Mark", () => {
  it("renders a tinted monogram or icon badge with accessible label support", () => {
    const { container } = render(
      <>
        <Mark text="Personal" tone="accent" size="md" />
        <Mark icon="folder" tone="success" size="lg" label="Garden vault" />
      </>,
    );
    const mono = container.querySelector(".pa-mark-badge.pa-mark-accent.pa-mark-md")!;
    expect(mono.textContent).toBe("Pe");
    expect(mono.getAttribute("aria-hidden")).toBe("true");

    const badge = screen.getByRole("img", { name: "Garden vault" });
    expect(badge.classList.contains("pa-mark-success")).toBe(true);
    expect(badge.classList.contains("pa-mark-lg")).toBe(true);
    expect(badge.querySelector("svg.pa-icon")).toBeTruthy();
  });
});
