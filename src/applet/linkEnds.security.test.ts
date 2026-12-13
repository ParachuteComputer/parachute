// A link's far end is judged as a record is (T-655 A5, DESIGN-LINKS-AND-RELATIONSHIPS §2.3): the `vaults` module
// (Vault, and any applet granted `vaults`) never hands on the path, title or id of a record at the other end of a link
// that it may not read itself (`canVaultsReadRecord`: Tier 0/1 paths, the trust types). The sealed `vault` module drops
// such a link already (modules/vault.ts linksIn); `recOf` didn't. Every reader of a record goes through `recOf`.
import { describe, expect, it } from "vitest";
import { recOf } from "./modules/vaults";

const here = { id: "a", path: "Notes/A", body: "x", types: [], tags: [], fields: {} };
/** A link to a far end, in schema 34's hydrated shape. */
const linkTo = (id: string, end: Record<string, unknown> | null, rel = "wikilink") => ({ sourceId: "a", targetId: id, relationship: rel, ...(end ? { targetNote: { id, ...end } } : {}) });
const linkFrom = (id: string, end: Record<string, unknown>, rel = "wikilink") => ({ sourceId: id, targetId: "a", relationship: rel, sourceNote: { id, ...end } });

describe("recOf drops a link whose far end the caller may not read (A5)", () => {
  it("hydrated (schema 34 and before): a trust record by its path or its type, a Tier 0 path, an end not described", () => {
    const r = recOf({ ...here, links: [
      linkTo("b", { path: "People/Ada", tags: [] }),
      linkTo("appr", { path: "Parachute/Approvals/abc", tags: ["parachute-approval"] }),
      linkTo("keys", { path: "Somewhere/Keys", types: ["parachute/keys"], tags: [] }),
      linkTo("dot", { path: ".parachute/state", tags: [] }),
      linkFrom("allow", { path: "Elsewhere/allow", types: ["parachute/allowed"], tags: ["parachute-allowed"] }),
      linkTo("blind", null),
      linkFrom("c", { path: "Books/C", tags: ["book"] }, "author"),
    ] })!;
    expect(r.links!.map((l) => l.id)).toEqual(["b", "c"]);
    expect(JSON.stringify(r)).not.toMatch(/Approvals|Keys|\.parachute|allow|blind/);
  });
  it("schema 35 groups: the same, and the group's count leaves the dropped ones out", () => {
    const r = recOf({ ...here, links_shape: "v35", links: {
      out: [{ relationship: "wikilink", via: "body", count: 3, items: [
        { id: "b", path: "People/Ada", title: "Ada Lovelace", types: ["person"] },
        { id: "appr", path: "Parachute/Approvals/abc", title: "Approval of Reading", types: [] },
        { id: "keys", path: "Somewhere/Keys", types: ["parachute/keys"] },
        // no types said: the engine sends `types` only when the far end has some in the reader's view (T-700 R2), so it
        // is a plain note, judged on its path: kept in an ordinary folder, left out in Parachute's own
        { id: "plain", path: "Recipes/a", title: "Plain note" },
        { id: "plainappr", path: "Parachute/Approvals/def", title: "Untyped Approval" },
        // no path: not judged, so left out
        { id: "pathless", types: [], title: "Pathless Secret" },
      ] }],
      in: [],
    } })!;
    expect(r.links!.map((l) => l.id)).toEqual(["b", "plain"]);
    expect(JSON.stringify(r)).not.toMatch(/Approval|Keys|Secret|plainappr|pathless/);
    expect(r.linkGroups).toEqual([{ dir: "out", relationship: "wikilink", via: "body", count: 2, more: false, shown: 2 }]);
  });
});
