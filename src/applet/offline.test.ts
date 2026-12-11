// @vitest-environment node
// Manifest `offline.keep` parsing, discovery, check-applet, grantKey, and approval card wording tests.

import { describe, expect, it } from "vitest";
import { parseManifest } from "./manifest";
import { parseOffline, offlineLines } from "./offline";
import { readApplet } from "./discovery";
import { grantKey, grantLines, grantOf } from "./grant";
import { faceOf, faceTexts } from "./face";
import { checkAppletRecord, type AppletRecordInput } from "./check";

const manifest = (() => {
  const p = parseManifest({
    contract: 2,
    id: "library",
    name: "Library",
    access: [{ vault: "here", allow: [{ path: "Books/", verbs: ["read"] }] }],
  });
  if (!p.ok) throw new Error(p.error);
  return p.manifest;
})();

describe("parseOffline", () => {
  it("parses valid offline.keep entries with files all/none/default", () => {
    const r = parseOffline({ keep: [{ folder: "Books/", files: "all" }, { folder: "Books/Notes/" }] }, manifest);
    expect(r).toEqual({
      ok: true,
      offline: [
        { folder: "Books/", files: "all" },
        { folder: "Books/Notes/", files: "none" },
      ],
    });
  });

  it("refuses folders outside the applet's read grants, reserved folders, duplicates, and bad files mode", () => {
    expect(parseOffline({ keep: [{ folder: "Private/" }] }, manifest).ok).toBe(false);
    expect(parseOffline({ keep: [{ folder: "Parachute/" }] }, manifest).ok).toBe(false);
    expect(parseOffline({ keep: [{ folder: "Books/", files: "some" }] }, manifest).ok).toBe(false);
    expect(parseOffline({ keep: [{ folder: "Books/" }, { folder: "Books/" }] }, manifest).ok).toBe(false);
    expect(parseOffline({ keep: [{ folder: "Books" }] }, manifest).ok).toBe(false);
  });
});

describe("discovery, checkAppletRecord, grantKey, and approval card", () => {
  it("reads fields.offline in both schema-34 and legacy records and shows 'Keeps Books/ on this device' on the card", async () => {
    const baseKey = await grantKey(grantOf(manifest, "home", []), "Applets/Library");
    const withOffline = grantOf(manifest, "home", [], [], [], [], null, null, false, [{ folder: "Books/", files: "all" }]);
    const offlineKey = await grantKey(withOffline, "Applets/Library");
    expect(offlineKey).not.toBe(baseKey);

    expect(offlineLines([{ folder: "Books/", files: "none" }])[0].text).toBe("Keeps Books/ on this device");
    expect(grantLines(withOffline, "Applets/").map((l) => l.text)).toContain("Keeps Books/ on this device (with its files)");
    expect(faceTexts(faceOf(withOffline, "Applets/")).join("\n")).toContain("Keeps Books/ on this device");

    const rec: AppletRecordInput = {
      path: "Parachute/Applets/Library",
      extension: "tsx",
      types: ["parachute/applet"],
      fields: {
        contract: 2,
        slug: "library",
        name: "Library",
        access: [{ vault: "here", allow: [{ path: "Books/", verbs: ["read"] }] }],
        offline: { keep: [{ folder: "Books/", files: "all" }] },
      },
      body: `import { Page, Empty } from "parachute";\nexport default function Library() { return <Page title="Library"><Empty>No books.</Empty></Page>; }\n`,
    };
    const checked = await checkAppletRecord(rec);
    expect(checked.ok, checked.errors.join("; ")).toBe(true);
    expect(checked.entry?.offline).toEqual([{ folder: "Books/", files: "all" }]);

    // Bad offline declaration is caught by checkAppletRecord (and scripts/check-applet.ts)
    const badChecked = await checkAppletRecord({
      ...rec,
      fields: { ...rec.fields, offline: { keep: [{ folder: "Secrets/" }] } },
    });
    expect(badChecked.ok).toBe(false);
    expect(badChecked.errors.some((e) => e.includes("fields.offline"))).toBe(true);

    // Legacy record shape works identically
    const legacy = readApplet({
      id: "n1",
      path: "Applets/Library",
      tags: ["applet"],
      metadata: {
        applet: { contract: 2, id: "library", name: "Library", access: [{ vault: "here", allow: [{ path: "Books/", verbs: ["read"] }] }] },
        offline: { keep: [{ folder: "Books/" }] },
      },
    }, "home");
    expect(legacy.ok).toBe(true);
    if (legacy.ok) expect(legacy.entry.offline).toEqual([{ folder: "Books/", files: "none" }]);
  });
});
