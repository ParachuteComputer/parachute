// Skipped/unreadable applets: broken manifests and duplicate ids are surfaced with their concrete reason
// instead of vanishing silently, without letting invalid records enter the runnable entries list.
import { describe, expect, it } from "vitest";
import { discoverApplets } from "./discovery";
import { RECIPES } from "./fixtures";

describe("discoverApplets unreadable reporting", () => {
  it("surfaces invalid manifests and duplicate ids in unreadable with concrete reasons", () => {
    const rows = [
      { id: "01GOOD", path: "Parachute/Applets/Recipes", tags: ["applet"], metadata: { applet: RECIPES } },
      { id: "01BAD", path: "Parachute/Applets/Broken", tags: ["applet"], metadata: { applet: { contract: 2, id: "BAD ID", name: "Broken" } } },
      { id: "01DUP", path: "Parachute/Applets/Recipes copy", tags: ["applet"], metadata: { applet: { ...RECIPES, name: "Recipes copy" } } },
      // Official namespace ids and non-applet records are not surfaced as unreadable user applets
      { id: "parachute:capture", path: "Parachute/Applets/Capture", tags: ["applet"], metadata: { applet: RECIPES } },
      { id: "01NOTAPPLET", path: "Notes/Hello", tags: ["note"], metadata: {} },
    ];
    const found = discoverApplets(rows, "home");
    expect(found.entries.map((e) => e.noteId)).toEqual(["01GOOD"]);
    expect(found.skipped).toBe(4);
    expect(found.unreadable).toEqual([
      { noteId: "01BAD", path: "Parachute/Applets/Broken", name: "Broken", reason: expect.stringContaining("kebab-case") },
      { noteId: "01DUP", path: "Parachute/Applets/Recipes copy", name: "Recipes copy", reason: "another applet already uses the id recipes", duplicate: true },
    ]);
  });

  it("falls back to the file name when a broken manifest has no usable name", () => {
    const rows = [
      { id: "01EMPTY", path: "Parachute/Applets/Draft.tsx", tags: ["applet"], metadata: {} },
    ];
    const found = discoverApplets(rows, "home");
    expect(found.entries).toEqual([]);
    expect(found.skipped).toBe(1);
    expect(found.unreadable).toEqual([
      { noteId: "01EMPTY", path: "Parachute/Applets/Draft.tsx", name: "Draft", reason: expect.stringContaining("manifest") },
    ]);
  });
});
