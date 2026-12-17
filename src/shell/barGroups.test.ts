// The bar's groups as drawn (T-734, Option A): `bar` stays the flat ordered list of everything pinned, and `groups`
// only names which places share a spot. Pure: bundles.ts spotsOf, adjacent, barNames, and the setup's folders.
import { describe, expect, it } from "vitest";
import { adjacent, barNames, bundleOf, entryKey, recordOf, spotsOf, type BarEntry, type BarGroup } from "./bundles";

const p = (applet: string): BarEntry => ({ vault: "home", applet: `Applets/${applet}` });
const name = (e: BarEntry) => ("applet" in e ? e.applet.slice(8) : "shipped" in e ? e.shipped : e.screen);
const drawn = (bar: BarEntry[], groups: BarGroup[]) => spotsOf(bar, groups, entryKey).map((s) => (s.kind === "one" ? name(s.entry) : `${s.group.name}(${s.members.map(name).join(",")})`));

describe("spotsOf: where a group is drawn", () => {
  const bar = [{ screen: "home" } as const, p("People"), p("Mail"), { shipped: "capture" } as const, p("Calendar"), p("Reading")];
  it("where its first member is, its members in the bar's order, the rest of the bar as it is", () => {
    expect(drawn(bar, [{ name: "People", places: [p("Calendar"), p("People"), p("Mail")] }])).toEqual(["home", "People(People,Mail,Calendar)", "capture", "Reading"]);
  });
  it("the app's own places group too (Vault as the home, Capture)", () => {
    expect(drawn(bar, [{ name: "Write", places: [{ shipped: "capture" }, { screen: "home" }] }])).toEqual(["Write(home,capture)", "People", "Mail", "Calendar", "Reading"]);
  });
  it("a place it names that isn't on the bar is left out; with one left it is that place; with none it isn't drawn", () => {
    expect(drawn(bar, [{ name: "G", places: [p("Gone"), p("Reading"), p("Mail")] }])).toEqual(["home", "People", "G(Mail,Reading)", "capture", "Calendar"]);
    expect(drawn(bar, [{ name: "G", places: [p("Gone"), p("Reading")] }])).toEqual(["home", "People", "Mail", "capture", "Calendar", "Reading"]);
    expect(drawn(bar, [{ name: "G", places: [p("Gone")] }])).toEqual(["home", "People", "Mail", "capture", "Calendar", "Reading"]);
  });
  it("a place in two groups is the first's", () => {
    expect(drawn(bar, [{ name: "A", places: [p("People"), p("Mail")] }, { name: "B", places: [p("Mail"), p("Reading"), p("Calendar")] }])).toEqual(["home", "A(People,Mail)", "capture", "B(Calendar,Reading)"]);
  });
  it("matches by the key it is given (a device keys an applet by what it opens, however its place is written)", () => {
    const byId = spotsOf([p("People"), p("Mail")], [{ name: "G", places: [{ vault: "home", applet: "01PEOPLE" }, { vault: "home", hub: "https://hub.example", applet: "Applets/Mail" }] }],
      (e) => name(e), (g) => ("applet" in g ? (g.applet === "01PEOPLE" ? "People" : g.applet.slice(8)) : null));
    expect(byId.map((s) => s.kind)).toEqual(["group"]);
  });
});

describe("adjacent: a group's members kept together after its first", () => {
  it("pulls each later member up to follow the first, keeping every other place's order", () => {
    const bar = [p("A"), p("B"), p("C"), p("D"), p("E")];
    expect(adjacent(bar, [{ name: "G", places: [p("A"), p("D")] }], entryKey).map(name)).toEqual(["A", "D", "B", "C", "E"]);
    expect(adjacent(bar, [{ name: "G", places: [p("E"), p("B")] }, { name: "H", places: [p("C"), p("A")] }], entryKey).map(name)).toEqual(["A", "C", "B", "E", "D"]);
    // already together: unchanged
    expect(adjacent(bar, [{ name: "G", places: [p("B"), p("C")] }], entryKey)).toEqual(bar);
  });
});

describe("the setup record's folders and what it writes", () => {
  it("is read at Parachute/Setups/<id>, Parachute/Bundles/<id> or Parachute/Apps/<id>, nowhere else", () => {
    const r = { contract: 1, id: "work", name: "Work" };
    for (const path of ["Parachute/Setups/work", "Parachute/Setups/work.md", "Parachute/Bundles/work", "Parachute/Apps/work"]) expect(bundleOf(r, path, "n")?.id).toBe("work");
    for (const path of ["Parachute/Setups/other", "Parachute/Setup/work", "Setups/work", "Parachute/Setups/x/work"]) expect(bundleOf(r, path, "n")).toBeNull();
  });
  it("writes its groups back as it read them (recordOf), and none when it has none", () => {
    const groups = [{ name: "People", glyph: "☺", places: [p("People"), { shipped: "capture" as const }] }];
    const b = bundleOf({ contract: 1, id: "work", name: "Work", bar: [p("People"), { shipped: "capture" }], groups }, "Parachute/Setups/work", "n")!;
    expect(recordOf(b).groups).toEqual(groups);
    expect("groups" in recordOf({ ...b, groups: [] })).toBe(false);
  });
  it("says its bar in a line, a group as its name and then its members'", () => {
    const b = bundleOf({ contract: 1, id: "work", name: "Work", look: "notes", publishers: [{ url: "https://parachute.computer/applets/" }],
      bar: [{ screen: "home" }, { shipped: "capture" }, p("People"), p("Mail"), p("Reading")], groups: [{ name: "People", places: [p("People"), p("Mail")] }] }, "Parachute/Setups/work", "n")!;
    expect(barNames(b).join(", ")).toBe("Vault, Capture, People (People, Mail), Reading");
  });
  it("supports multi-vault groups with >12 unpinned applets without breaking bar rendering (T-777)", () => {
    const manyPlaces: BarEntry[] = [
      ...Array.from({ length: 8 }, (_, i) => ({ vault: "home", applet: `Applets/Home${i}` })),
      ...Array.from({ length: 7 }, (_, i) => ({ vault: "studio", hub: "https://studio.example", applet: `Applets/Studio${i}` })),
    ];
    const b = bundleOf({ contract: 1, id: "work", name: "Work", bar: [manyPlaces[0], manyPlaces[8]], groups: [{ name: "Everything", places: manyPlaces }] }, "Parachute/Bundles/work", "n")!;
    expect(b.groups).toHaveLength(1);
    expect(b.groups[0].places).toHaveLength(15);
    expect(recordOf(b).groups).toEqual([{ name: "Everything", places: manyPlaces }]);
    // on the bar, only the 2 pinned places draw as the group
    const spots = spotsOf(b.bar!, b.groups, entryKey);
    expect(spots).toHaveLength(1);
    expect(spots[0].kind === "group" && spots[0].members).toEqual([manyPlaces[0], manyPlaces[8]]);
  });
});
