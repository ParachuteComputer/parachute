// The bundle record (docs/design/APP-RECORD.md): what an app offers is what its sources name, less what it hides; a record
// that would widen what is offered is read narrowly; the device's choice wins over the settings note's.
import { describe, expect, it } from "vitest";
import { barNames, homeFace, bundleOf, bundlesFrom, DEFAULT_BUNDLES, defaultBundles, offered, offeredBundles, offersIn, offersOwn, oldChoiceOver, openBundle, recordOf } from "./bundles";
const def = (id: string) => defaultBundles().find((b) => b.id === id)!;

const HOME = "https://uni.example";
const v = (vault: string, hub = HOME) => ({ hub, vault });
const a = (noteId: string, path: string) => ({ noteId, path });
const uni = bundleOf({ contract: 1, id: "uni", name: "Uni", sources: [
  { vault: "home", applet: "*" },
  { vault: "garden", applet: "Applets/SeedLog" },
  { hub: "https://techne.example", vault: "techne", applet: "Applets/Events" },
], hide: [{ vault: "home", applet: "Applets/Scratch" }], bar: [{ vault: "home", applet: "Applets/Journal" }], keep: 4 }, "Parachute/Bundles/uni", "01UNI")!;

describe("the bundle record", () => {
  it("offers what its sources name, one applet, a whole vault or a whole hub, less what it hides", () => {
    expect(offered(uni, v("home"), a("01J", "Applets/Journal.tsx"), HOME)).toBe(true);
    expect(offered(uni, v("home"), a("01S", "Applets/Scratch.tsx"), HOME)).toBe(false);
    expect(offered(uni, v("garden"), a("01G", "Applets/SeedLog.tsx"), HOME)).toBe(true);
    expect(offered(uni, v("garden"), a("01O", "Applets/Other.tsx"), HOME)).toBe(false);
    expect(offered(uni, v("techne", "https://techne.example"), a("01E", "Applets/Events.html"), HOME)).toBe(true);
    // the same vault name on another hub is another vault
    expect(offered(uni, v("home", "https://elsewhere.example"), a("01J", "Applets/Journal.tsx"), HOME)).toBe(false);
    expect(offersIn(uni, v("playground"), HOME)).toBe(false);
    const hub = bundleOf({ contract: 1, id: "lab", name: "Lab", sources: [{ hub: HOME, vault: "*", applet: "*" }] }, "Parachute/Bundles/lab", "x")!;
    expect(offered(hub, v("playground"), a("01I", "Applets/Ideas.tsx"), HOME)).toBe(true);
  });
  it("refuses what would widen it: every hub, a star inside a name, a hub with a star, a pin; an id that isn't its path", () => {
    const bad = bundleOf({ contract: 1, id: "x", name: "X", sources: [{ vault: "*", applet: "*" }, { vault: "home", applet: "Applets/*" }, { hub: "https://*.example", vault: "home", applet: "*" }, { vault: "home", applet: "Applets/A", code: "sha256:1" }, { vault: "home", applet: "*" }] }, "Parachute/Bundles/x", "n")!;
    expect(bad.sources).toEqual([{ vault: "home", applet: "*" }]);
    expect(bundleOf({ contract: 1, id: "uni", name: "Uni", sources: [] }, "Parachute/Bundles/other", "n")).toBeNull();
  });
  it("no bundle is special: any record may say every vault everywhere (listing runs nothing), and the defaults are records read the same way", () => {
    expect(bundleOf({ contract: 1, id: "mine", name: "Mine", everywhere: true }, "Parachute/Bundles/mine", "n")!.sources).toEqual([{ hub: "*", vault: "*", applet: "*" }]);
    for (const raw of DEFAULT_BUNDLES) expect(bundleOf(raw, null, null), String(raw.id)).not.toBeNull();
    // what makes Simple Simple is its record: Notes as home, Capture and Connect on its bar, every applet offered
    expect(def("simple")).toMatchObject({ look: "notes", sources: [{ hub: "*", vault: "*", applet: "*" }], bar: null, base: [{ screen: "home" }, { shipped: "capture" }, { screen: "connect" }] });
    expect(def("everything")).toMatchObject({ look: "launcher", base: [] });
  });
  it("an older build's Simplified record (sources: [], no everywhere) still offers every applet, as its Notes look did", () => {
    const old = bundleOf({ contract: 1, id: "simple", name: "Simple", look: "notes", sources: [], security: { idle: 5 } }, "Parachute/Apps/simple", "01S")!;
    expect(offersIn(old, { hub: HOME, vault: "home" }, HOME)).toBe(true);
    // a bundle of any other id that says no sources offers nothing
    expect(bundleOf({ contract: 1, id: "lab", name: "Lab", sources: [] }, "Parachute/Bundles/lab", "n")!.sources).toEqual([]);
  });
  it("a person's record of a default's id says only what it changes: the rest is the default's", () => {
    const mine = bundleOf({ contract: 1, id: "simple", bar: [{ screen: "home" }, { vault: "home", applet: "Applets/Journal" }] }, "Parachute/Bundles/simple", "01S")!;
    expect(mine).toMatchObject({ name: "Vault and Capture", look: "notes", sources: [{ hub: "*", vault: "*", applet: "*" }], bar: [{ screen: "home" }, { vault: "home", applet: "Applets/Journal" }] });
    // a record of any other id names itself
    expect(bundleOf({ contract: 1, id: "lab" }, "Parachute/Bundles/lab", "n")).toBeNull();
    // an app place it doesn't know (a newer app's) is left out, not the bar
    expect(bundleOf({ contract: 1, id: "lab", name: "Lab", bar: [{ screen: "later" }, { screen: "connect" }] }, "Parachute/Bundles/lab", "n")!.bar).toEqual([{ screen: "connect" }]);
  });
  it("the defaults are always there; a record changes them; the device's choice wins, then the settings note's, then the fallback", () => {
    const apps = bundlesFrom([uni, bundleOf({ contract: 1, id: "simple", name: "Parachute Simplified", look: "notes", sources: [{ vault: "home", applet: "Applets/Capture" }] }, "Parachute/Bundles/simple", "01S")!]);
    expect(apps.map((x) => x.id).sort()).toEqual(["everything", "simple", "start", "uni"]);
    expect(apps.find((x) => x.id === "simple")!.noteId).toBe("01S");
    expect(openBundle(apps, "uni", "simple").id).toBe("uni");
    expect(openBundle(apps, null, "simple").id).toBe("simple");
    expect(openBundle(apps, "gone", null).id).toBe("start");
    expect(offered(def("everything"), v("anything", "https://any.example"), a("1", "A"), HOME)).toBe(true);
  });
  it("what the app writes for a bundle reads back as it", () => {
    const e = { ...def("everything"), bar: [{ vault: "home", applet: "Applets/Rooms" }, { screen: "connect" as const }] };
    const back = bundleOf(recordOf(e), "Parachute/Bundles/everything", "n")!;
    expect(back.sources).toEqual(e.sources);
    expect(back.bar).toEqual(e.bar);
    expect(bundleOf(recordOf(uni), "Parachute/Bundles/uni", "n")).toEqual({ ...uni, noteId: "n" });
  });
});

describe("the bar and home an app gives", async () => {
  const { effective, barOwnIds } = await import("./homeSettings");
  const S = { bar: [{ vault: "home", applet: "Applets/Mail" }], start: { vault: "home", applet: "Applets/Rooms" }, hubs: [], services: [], bundle: null as string | null };
  it("no record: the default's start of a bar, then the settings note's pins and home (read until 2026-12-20)", () => {
    // nothing chosen: Parachute's own starting layout, Vault (its home), then the pins
    expect(effective(S, bundlesFrom([]))).toMatchObject({ bar: [{ screen: "home" }, ...S.bar], start: S.start });
    expect(effective({ ...S, bundle: "simple" }, bundlesFrom([]))).toMatchObject({ bar: [{ screen: "home" }, { shipped: "capture" }, { screen: "connect" }, ...S.bar], start: S.start });
    // Simplified's home is Vault now (T-476): a bar written when it was Notes names Vault beside the home, and shows it once
    const older = bundleOf({ contract: 1, id: "simple", bar: [{ screen: "home" }, { shipped: "capture" }, { shipped: "vault" }, { screen: "connect" }] }, "Parachute/Bundles/simple", "01S")!;
    expect(effective({ ...S, bundle: "simple" }, bundlesFrom([older])).bar).toEqual([{ screen: "home" }, { shipped: "capture" }, { screen: "connect" }]);
    // a bar that names Vault and no home: Vault's place is the home's (the bar adds a home to any bar without one, and
    // that home is Vault: it showed twice)
    const noHome = bundleOf({ contract: 1, id: "simple", bar: [{ shipped: "capture" }, { shipped: "vault" }] }, "Parachute/Bundles/simple", "01S")!;
    expect(effective({ ...S, bundle: "simple" }, bundlesFrom([noHome])).bar).toEqual([{ shipped: "capture" }, { screen: "home" }]);
    expect(barNames(noHome)).toEqual(["Capture", "Vault"]);
    // a Simplified bundle that leaves Vault out of what it takes from Parachute: its home is the frame's Notes, and
    // Vault named on its bar is a place of its own
    const without = bundleOf({ contract: 1, id: "plain", name: "Plain", look: "notes", publishers: [{ url: "https://parachute.computer/applets/", applets: ["capture"] }], bar: [{ screen: "home" }, { shipped: "vault" }] }, "Parachute/Bundles/plain", "01P")!;
    expect(homeFace(without)).toEqual({ glyph: "¶", name: "Notes", vault: false });
    expect(effective({ ...S, bundle: "plain" }, bundlesFrom([without])).bar).toEqual([{ screen: "home" }, { shipped: "vault" }]);
    expect(barNames(without)).toEqual(["Notes", "Vault"]);
    expect(barOwnIds([{ screen: "home" }], without)).toEqual([]);
    expect(barOwnIds([{ screen: "home" }], def("simple"))).toEqual(["parachute:vault"]);
    // so does a bundle that isn't Simplified's look
    const list = bundleOf({ contract: 1, id: "everything", bar: [{ screen: "home" }, { shipped: "vault" }] }, "Parachute/Bundles/everything", "01E")!;
    expect(effective({ ...S, bundle: "everything" }, bundlesFrom([list])).bar).toEqual([{ screen: "home" }, { shipped: "vault" }]);
  });
  it("a record's own bar, and the settings note's home when it says none; an explicit null home is none", () => {
    const only = bundleOf({ contract: 1, id: "lab", name: "Lab", sources: [], bar: [{ vault: "home", applet: "Applets/Ideas" }] }, "Parachute/Bundles/lab", "1")!;
    expect(effective({ ...S, bundle: "lab" }, bundlesFrom([only]))).toMatchObject({ bar: only.bar, start: S.start });
    const none = bundleOf({ contract: 1, id: "lab", name: "Lab", sources: [], start: null }, "Parachute/Bundles/lab", "1")!;
    expect(effective({ ...S, bundle: "lab" }, bundlesFrom([none]))).toMatchObject({ bar: S.bar, start: null });
  });
  it("a followed bundle with no bar of its own leaves the person's own pins on their own Parachute", () => {
    const live = { ...bundleOf({ contract: 1, id: "techne", name: "Techne", sources: [] }, "Parachute/Bundles/techne", "1")!, hubOf: "https://techne.example" };
    expect(effective({ ...S, bundle: "techne" }, bundlesFrom([live])).bar).toEqual(S.bar);
  });
  it("a live app's places that name no hub are on its Parachute", () => {
    const live = { ...bundleOf({ contract: 1, id: "techne", name: "Techne", sources: [], bar: [{ vault: "techne", applet: "Applets/Events" }] }, "Parachute/Bundles/techne", "1")!, hubOf: "https://techne.example" };
    expect(effective({ ...S, bundle: "techne" }, bundlesFrom([live])).bar).toEqual([{ vault: "techne", applet: "Applets/Events", hub: "https://techne.example" }]);
  });
});

describe("what a bundle puts on the bar", () => {
  it("names its places in order, its home screen where it names none, Settings never", () => {
    expect(barNames(def("simple"))).toEqual(["Vault", "Capture", "Connect"]);
    expect(barNames(def("everything"))).toEqual(["Applets"]);
    expect(barNames(uni)).toEqual(["Journal", "Applets"]);
    const pinned = bundleOf({ contract: 1, id: "desk", name: "Desk", look: "notes", bar: [{ shipped: "capture" }, { vault: "home", applet: "Applets/Rooms.tsx" }, { screen: "home" }] }, "Parachute/Bundles/desk", "d")!;
    // (it takes nothing from Parachute, so its home is the frame's Notes)
    expect(barNames(pinned)).toEqual(["Capture", "Rooms", "Notes"]);
    expect(barNames({ ...pinned, parachute: true })).toEqual(["Capture", "Rooms", "Vault"]);
  });
  it("a bundle with no bar of its own: its default's places, then the person's pins, by the name they are listed with", () => {
    const pins = [{ vault: "letters", applet: "Applets/Post.html" }, { vault: "home", applet: "Applets/Rooms" }];
    const named = (p: { applet: string }) => (p.applet === "Applets/Post.html" ? "Letters" : null);
    expect(barNames(def("everything"), pins, named)).toEqual(["Letters", "Rooms", "Applets"]);
    expect(barNames(def("simple"), pins)).toEqual(["Vault", "Capture", "Connect", "Post", "Rooms"]);
    // a bar of its own: the pins aren't on it
    expect(barNames(uni, pins)).toEqual(["Journal", "Applets"]);
  });
});

describe("Parachute's own starting layout (T-476, Aaron 11-30)", () => {
  const JAN_31 = Date.parse("2027-01-31T23:59:00Z"), FEB_1 = Date.parse("2027-02-01T00:00:01Z");
  it("nothing chosen: Vault alone on the bar, every applet of every vault listed, Parachute's own offered to pin", () => {
    const b = openBundle(bundlesFrom([]), null, null);
    expect(b.id).toBe("start");
    expect(b.base).toEqual([{ screen: "home" }]);
    expect(homeFace(b)).toMatchObject({ name: "Vault", vault: true });
    expect(barNames(b)).toEqual(["Vault"]);
    expect(offered(b, v("anything", "https://any.example"), a("1", "A"), HOME)).toBe(true);
    for (const n of ["capture", "vault"] as const) expect(offersOwn(b, n)).toBe(true);
  });
  it("a person's first pin writes their record of it: their bar, the rest Parachute's", () => {
    const mine = bundleOf({ contract: 1, id: "start", bar: [{ screen: "home" }, { vault: "home", applet: "parachute:capture" }] }, "Parachute/Bundles/start", "01T")!;
    expect(openBundle(bundlesFrom([mine]), null, null)).toMatchObject({ id: "start", noteId: "01T", look: "notes", bar: [{ screen: "home" }, { vault: "home", applet: "parachute:capture" }] });
  });
  it("a bar saved before T-582 that names a retired one of Parachute's own: Connect is the app's screen, Recorder is Capture, the rest are left out", () => {
    const old = bundleOf({ contract: 1, id: "simple", bar: [{ screen: "home" }, { shipped: "journal" }, { shipped: "recorder" }, { shipped: "notes" }, { shipped: "home" }, { shipped: "connect" }, { shipped: "later" }] }, "Parachute/Bundles/simple", "01S")!;
    expect(old.bar).toEqual([{ screen: "home" }, { shipped: "capture" }, { screen: "connect" }]);
    expect(barNames(old)).toEqual(["Vault", "Capture", "Connect"]);
  });
  it("the old ids are read for the people on them until 2027-01-31, then the starting layout opens", () => {
    expect(openBundle(bundlesFrom([]), null, "simple", JAN_31).id).toBe("simple");
    expect(openBundle(bundlesFrom([]), "everything", null, JAN_31).id).toBe("everything");
    expect(openBundle(bundlesFrom([]), null, "simple", FEB_1).id).toBe("start");
    expect(openBundle(bundlesFrom([]), "everything", "simple", FEB_1).id).toBe("start");
    // a record of the person's own under an old id is theirs, and stays
    const theirs = bundleOf({ contract: 1, id: "simple", bar: [{ screen: "home" }] }, "Parachute/Bundles/simple", "01S")!;
    expect(openBundle(bundlesFrom([theirs]), null, "simple", FEB_1)).toMatchObject({ id: "simple", noteId: "01S" });
  });
  it("an old id past its date is no choice at all: no line says a bundle didn't load", () => {
    expect(oldChoiceOver(bundlesFrom([]), "simple", JAN_31)).toBe(false);
    expect(oldChoiceOver(bundlesFrom([]), "simple", FEB_1)).toBe(true);
    expect(oldChoiceOver(bundlesFrom([]), "uni", FEB_1)).toBe(false);
    const theirs = bundleOf({ contract: 1, id: "everything", bar: [] }, "Parachute/Bundles/everything", "01E")!;
    expect(oldChoiceOver(bundlesFrom([theirs]), "everything", FEB_1)).toBe(false);
  });
  it("nothing chosen, with a record of Everything (a pin before 11-30): that record and its pins, until the starting layout has one", () => {
    const theirs = bundleOf({ contract: 1, id: "everything", name: "Everything", bar: [{ vault: "home", applet: "Applets/Journal" }] }, "Parachute/Apps/everything", "01E")!;
    expect(openBundle(bundlesFrom([theirs]), null, null)).toMatchObject({ id: "everything", noteId: "01E" });
    const start = bundleOf({ contract: 1, id: "start", bar: [{ screen: "home" }] }, "Parachute/Bundles/start", "01T")!;
    expect(openBundle(bundlesFrom([theirs, start]), null, null).id).toBe("start");
    // past the date too: it is the person's own record
    expect(openBundle(bundlesFrom([theirs]), null, null, FEB_1).id).toBe("everything");
  });
  it("the chooser offers the old ids to nobody new: only the person on one, or with a record of one, sees it", () => {
    const all = bundlesFrom([]);
    expect(offeredBundles(all, openBundle(all, null, null)).map((b) => b.id)).toEqual(["start"]);
    expect(offeredBundles(all, openBundle(all, null, "simple")).map((b) => b.id)).toEqual(["start", "simple"]);
    expect(offeredBundles(bundlesFrom([uni]), openBundle(all, null, null)).map((b) => b.id).sort()).toEqual(["start", "uni"]);
  });
  it("no name of the old ones is shown: Parachute Simplified is retired on screen", () => {
    expect(DEFAULT_BUNDLES.map((r) => r.name)).not.toContain("Parachute Simplified");
    expect(DEFAULT_BUNDLES.map((r) => r.name)).not.toContain("Everything");
  });
});
