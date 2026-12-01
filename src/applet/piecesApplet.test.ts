// @vitest-environment node
// Unit tests for the Pieces applet (applets/pieces.json + pieces.tsx, docs/design/PIECES.md): the record shapes it
// writes (a work piece never gets a `stage`, so unforced.org never publishes it; a response is its own record, one
// writer), the kind-9 message it sends (the ◆ line, the link, and exactly the tags the room reads), round folding,
// where Uni's artifacts sit (beside the paragraph they are `on`, or on the round when that doesn't resolve), what wants
// the reader; then the record as the app reads it (check-applet --strict), and a strict type-check against
// applets/parachute.d.ts. The helpers are read out of the applet's own source, as libraryApplet.test.ts does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transform } from "sucrase";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { checkAppletRecord } from "./check";
import { appletRecord } from "../../applets/record";

const src = readFileSync(`${process.cwd()}/applets/pieces.tsx`, "utf8");
const start = src.indexOf("// ── pure helpers (tested in src/applet/piecesApplet.test.ts) ──");
const end = src.indexOf("// ── end pure helpers ──");
if (start < 0 || end < 0 || end <= start) throw new Error("could not locate the pure helpers block in applets/pieces.tsx");
const code = transform(src.slice(start, end), { transforms: ["typescript"] }).code;

type Rec = { id: string; path: string; createdAt?: string | null; updatedAt: string | null; tags?: string[]; fields?: Record<string, unknown>; body?: string };
type Receipt = { round: number; room: string; name: string; at: string; event: string };
type Chapter = { n: number; sent: Receipt | null; answeredAt: string | null; artifacts: Rec[]; folded: boolean; state: "writing" | "with-uni" | "answered" };

const api = new Function(`${code}; return {
  FOLDER, nameOf, cleanName, isPiece, isArtifact, artifactPath, nextArtifactPath, newPieceFields, paragraphs, placeArtifacts,
  parseQuestion, receiptsOf, addReceipt, message, messageTags, chapters, responseFor, openQuestions, wantsYou, parseIn, inLabel,
  uniKeyOf, responseFields, withTranscript,
};`)() as {
  FOLDER: string;
  nameOf: (path: string) => string;
  cleanName: (text: string) => string;
  isPiece: (r: Rec) => boolean;
  isArtifact: (r: Rec) => boolean;
  artifactPath: (piece: string, round: number, kind: string, n: number) => string;
  nextArtifactPath: (piece: string, round: number, kind: string, taken: readonly string[]) => string;
  newPieceFields: () => Record<string, unknown>;
  paragraphs: (body: string) => string[];
  placeArtifacts: (count: number, artifacts: readonly Rec[]) => { beside: Map<number, Rec[]>; onPiece: Rec[] };
  parseQuestion: (body: string) => { text: string; options: { v: string; label: string; small: string; suggested: boolean }[] };
  receiptsOf: (fields: Record<string, unknown> | undefined) => Receipt[];
  addReceipt: (fields: Record<string, unknown> | undefined, r: Receipt) => string[];
  message: (o: { title: string; round: number; link: string }) => string;
  messageTags: (o: { room: string; uni: string; piece: { id: string; path: string }; round: number }) => string[][];
  chapters: (piece: Rec, artifacts: readonly Rec[]) => Chapter[];
  responseFor: (question: Rec, artifacts: readonly Rec[]) => Rec | null;
  openQuestions: (artifacts: readonly Rec[]) => Rec[];
  wantsYou: (piece: Rec, artifacts: readonly Rec[], seen: string | null) => { count: number; why: string } | null;
  parseIn: (v: unknown) => { kind: "room" | "area" | "project"; id: string } | null;
  inLabel: (fields: Record<string, unknown> | undefined) => string;
  uniKeyOf: (services: readonly Record<string, unknown>[]) => string;
  responseFields: (o: { piece: Rec; question: Rec; choice?: string }) => Record<string, unknown>;
  withTranscript: (mine: string, base: string, now: string, marker: string) => string | null;
};

const piece = (over: Partial<Rec> = {}): Rec => ({ id: "01PIECE", path: "Pieces/Tide-pool survey", updatedAt: "2026-12-01T09:00:00Z", tags: ["piece"], fields: { kind: "work", round: 0 }, body: "", ...over });
const art = (round: number, kind: string, n: number, over: Partial<Rec> & { by?: string; on?: string } = {}): Rec => {
  const { by = "uni", on, fields, ...rest } = over;
  return { id: `A-${round}-${kind}-${n}`, path: `Pieces/Tide-pool survey/${round}-${kind}-${n}`, createdAt: `2026-12-01T09:2${n}:00Z`, updatedAt: `2026-12-01T09:2${n}:00Z`, tags: ["artifact"],
    fields: { piece: "01PIECE", round, by, kind, ...(on ? { on } : {}), ...fields }, body: "", ...rest };
};

describe("record shapes", () => {
  it("a work piece lives in Pieces/, is kind work, round 0, and never carries a stage (unforced.org publishes by stage)", () => {
    const f = api.newPieceFields();
    expect(f).toEqual({ kind: "work", round: 0 });
    expect("stage" in f).toBe(false);
    expect(api.FOLDER).toBe("Pieces/");
  });

  it("names: a piece's name is its path inside Pieces/, cleaned of what a path can't hold", () => {
    expect(api.nameOf("Pieces/Tide-pool survey")).toBe("Tide-pool survey");
    expect(api.cleanName("  Counts / photos\tand  more ")).toBe("Counts - photos and more");
    expect(api.cleanName("..hidden")).toBe("hidden");
    expect(api.cleanName("Rent | budget")).toBe("Rent - budget"); // `|` parts an opened artifact's id from its piece's path
    expect(api.cleanName("x".repeat(300)).length).toBe(120);
    expect(api.cleanName("   ")).toBe("");
  });

  it("tells a piece from an artifact by its place (one level under Pieces/), whatever tags the app gave it", () => {
    expect(api.isPiece(piece())).toBe(true);
    // the app gives a record added under Pieces/ every type it opens there (docs/design/pieces/CORE-ASKS.md): an artifact may carry `piece` too
    const resp = art(1, "response", 1, { by: "person", tags: ["piece", "artifact"] });
    expect(api.isPiece(resp)).toBe(false);
    expect(api.isArtifact(resp)).toBe(true);
    expect(api.isArtifact(piece())).toBe(false);
    expect(api.isPiece(piece({ path: "Writing/Pieces/Essay" }))).toBe(false);
  });

  it("artifact paths: Pieces/<piece>/<round>-<kind>-<n>, the next free n", () => {
    expect(api.artifactPath("Tide-pool survey", 2, "response", 1)).toBe("Pieces/Tide-pool survey/2-response-1");
    expect(api.nextArtifactPath("Tide-pool survey", 1, "response", ["Pieces/Tide-pool survey/1-response-1", "Pieces/Tide-pool survey/1-response-3", "Pieces/Tide-pool survey/2-response-7", "Pieces/Tide-pool survey/1-question-9"]))
      .toBe("Pieces/Tide-pool survey/1-response-4");
    expect(api.nextArtifactPath("Tide-pool survey", 1, "response", [])).toBe("Pieces/Tide-pool survey/1-response-1");
  });

  it("a response is the reader's own record: piece, round, by person, kind response, on and to its question, the choice", () => {
    const q = art(1, "question", 2, { on: "p3" });
    expect(api.responseFields({ piece: piece(), question: q, choice: "queue" }))
      .toEqual({ piece: "01PIECE", round: 1, by: "person", kind: "response", on: "p3", to: q.id, choice: "queue" });
    // written words: no choice; a question on the whole piece: no `on`
    expect(api.responseFields({ piece: piece(), question: art(1, "question", 1) }))
      .toEqual({ piece: "01PIECE", round: 1, by: "person", kind: "response", to: "A-1-question-1" });
  });

  it("in: a room, an area or a project, or loose", () => {
    expect(api.parseIn("room:abc-123")).toEqual({ kind: "room", id: "abc-123" });
    expect(api.parseIn("project:Tidewater")).toEqual({ kind: "project", id: "Tidewater" });
    expect(api.parseIn("")).toBeNull();
    expect(api.parseIn("garden")).toBeNull();
    expect(api.inLabel({})).toBe("Loose");
    expect(api.inLabel({ in: "room:abc", in_name: "volunteering" })).toBe("#volunteering");
    expect(api.inLabel({ in: "area:Garden" })).toBe("Garden");
  });

  it("Uni's key comes from the card's relay service (notify, else approvals), never the code", () => {
    expect(api.uniKeyOf([{ id: "rooms", kind: "nostr-relay", notify: { from: ["aa".repeat(32)] } }])).toBe("aa".repeat(32));
    expect(api.uniKeyOf([{ id: "rooms", approvals: { from: ["bb".repeat(32)] } }])).toBe("bb".repeat(32));
    expect(api.uniKeyOf([{ id: "mail" }])).toBe("");
  });
});

describe("the message", () => {
  it("the ◆ line names the piece and round, then the link that opens it", () => {
    expect(api.message({ title: "Tide-pool survey", round: 1, link: "https://hub.example/vault/home/view/01PIECE" }))
      .toBe("◆ New on «Tide-pool survey» · round 1\nhttps://hub.example/vault/home/view/01PIECE");
  });

  it("tags: the room (h), Uni (p, which wakes the room), the piece (id and path) and the round; nothing auth-shaped", () => {
    const tags = api.messageTags({ room: "room-1", uni: "cc".repeat(32), piece: { id: "01PIECE", path: "Pieces/Tide-pool survey" }, round: 2 });
    expect(tags).toEqual([["h", "room-1"], ["p", "cc".repeat(32)], ["piece", "01PIECE", "Pieces/Tide-pool survey"], ["round", "2"]]);
    for (const t of tags) expect(["u", "method", "payload", "challenge", "relay", "server", "expiration"]).not.toContain(t[0]);
  });

  it("receipts: one JSON line per round sent, read back in round order, a bad line skipped", () => {
    const r1: Receipt = { round: 1, room: "room-1", name: "volunteering", at: "2026-12-01T09:14:00Z", event: "e1" };
    const sent = api.addReceipt({}, r1);
    expect(sent).toHaveLength(1);
    const both = api.addReceipt({ sent: [...sent, "not json"] }, { ...r1, round: 2, event: "e2" });
    expect(api.receiptsOf({ sent: both }).map((r) => r.round)).toEqual([1, 2]);
    expect(api.receiptsOf({ sent: [both[2], both[0]] }).map((r) => r.event)).toEqual(["e1", "e2"]);
    expect(api.receiptsOf(undefined)).toEqual([]);
  });
});

describe("paragraphs and placement", () => {
  it("paragraphs are blocks between blank lines, numbered from p1", () => {
    expect(api.paragraphs("One.\n\nTwo,\nstill two.\n\n\n  \nThree.")).toEqual(["One.", "Two,\nstill two.", "Three."]);
    expect(api.paragraphs("")).toEqual([]);
  });

  it("an artifact sits beside the paragraph it is on; one whose `on` doesn't resolve is shown on the piece, not dropped", () => {
    const a = art(1, "strand", 1, { on: "p2" }), b = art(1, "question", 2, { on: "p2" }), c = art(1, "strand", 3, { on: "p9" }), d = art(1, "question", 4), e = art(1, "strand", 5, { on: "claim 4" });
    const { beside, onPiece } = api.placeArtifacts(3, [a, b, c, d, e]);
    expect(beside.get(2)?.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(beside.get(1)).toBeUndefined();
    expect(onPiece.map((x) => x.id)).toEqual([c.id, d.id, e.id]);
  });

  it("a question's options are decision lines: ? the question, * the suggested, - the others, | the cost", () => {
    const q = api.parseQuestion("? Who can name a species?\n* suggest: Volunteers suggest; the lead confirms | The report counts only what the lead saw.\n- anyone: Anyone names it | Faster; the report carries guesses.\n");
    expect(q.text).toBe("Who can name a species?");
    expect(q.options).toEqual([
      { v: "suggest", label: "Volunteers suggest; the lead confirms", small: "The report counts only what the lead saw.", suggested: true },
      { v: "anyone", label: "Anyone names it", small: "Faster; the report carries guesses.", suggested: false },
    ]);
    // a question with no options is still a question: written answers only
    expect(api.parseQuestion("What season is the report for?")).toEqual({ text: "What season is the report for?", options: [] });
  });
});

describe("dictation while typing", () => {
  const M = "(words on their way)";
  it("the hub's words go where the marker is in the reader's newer text; nothing of either is lost", () => {
    const base = `One.\n\n${M}`;
    expect(api.withTranscript(`One, more.\n\n${M}\n\nThree.`, base, "One.\n\nSaid aloud.", M)).toBe("One, more.\n\nSaid aloud.\n\nThree.");
  });
  it("any other change elsewhere isn't taken for a transcript", () => {
    expect(api.withTranscript(`One.\n\n${M}`, `One.\n\n${M}`, "Changed on a laptop.", M)).toBeNull();
    expect(api.withTranscript("No marker here.", "No marker here.", "Something else.", M)).toBeNull();
    expect(api.withTranscript(`One.\n\n${M}`, `One.\n\n${M}`, `One.\n\n${M}`, M)).toBeNull();
  });
});

describe("rounds", () => {
  const r = (round: number, at: string): Receipt => ({ round, room: "room-1", name: "volunteering", at, event: `e${round}` });

  it("a new piece is one open round being written", () => {
    expect(api.chapters(piece(), [])).toEqual([{ n: 1, sent: null, answeredAt: null, artifacts: [], folded: false, state: "writing" }]);
  });

  it("sent and waiting, then answered when Uni's first artifact lands; the next round opens for writing", () => {
    const sentOnly = piece({ fields: { kind: "work", round: 1, sent: api.addReceipt({}, r(1, "2026-12-01T09:14:00Z")) } });
    expect(api.chapters(sentOnly, []).map((c) => [c.n, c.state, c.folded])).toEqual([[1, "with-uni", false], [2, "writing", false]]);
    const arts = [art(1, "strand", 2, { on: "p1" }), art(1, "question", 1, { on: "p2" })];
    const ch = api.chapters(sentOnly, arts);
    expect(ch[0].state).toBe("answered");
    expect(ch[0].answeredAt).toBe("2026-12-01T09:21:00Z");
    expect(ch[0].artifacts.map((a) => a.id)).toEqual(["A-1-question-1", "A-1-strand-2"]);
  });

  it("older rounds fold to one line once a later round is sent; the newest stays open", () => {
    const p = piece({ fields: { kind: "work", round: 2, sent: [...api.addReceipt({}, r(1, "2026-12-01T09:14:00Z")), ...api.addReceipt({}, r(2, "2026-12-02T10:00:00Z"))] } });
    const ch = api.chapters(p, [art(1, "strand", 1), art(2, "question", 1)]);
    expect(ch.map((c) => [c.n, c.folded, c.state])).toEqual([[1, true, "answered"], [2, false, "answered"], [3, false, "writing"]]);
    // a round with a question still open stays open, so it can be answered
    const asked = api.chapters(p, [art(1, "question", 1), art(2, "strand", 1)]);
    expect(asked.map((c) => [c.n, c.folded])).toEqual([[1, false], [2, false], [3, false]]);
    expect(api.chapters(p, [art(1, "question", 1), art(1, "response", 2, { by: "person", fields: { to: "A-1-question-1" } })])[0].folded).toBe(true);
    // the reader's own responses belong to the round they answer, never answer it themselves
    const own = api.chapters(piece({ fields: { kind: "work", round: 1, sent: api.addReceipt({}, r(1, "2026-12-01T09:14:00Z")) } }), [art(1, "response", 1, { by: "person" })]);
    expect(own[0].state).toBe("with-uni");
  });
});

describe("what wants the reader", () => {
  it("an open question is Uni's with no response of the reader's to it", () => {
    const q1 = art(1, "question", 1), q2 = art(1, "question", 2);
    const resp = art(1, "response", 3, { by: "person", fields: { to: q1.id } });
    expect(api.openQuestions([q1, q2, resp]).map((q) => q.id)).toEqual([q2.id]);
    expect(api.responseFor(q1, [q1, q2, resp])?.id).toBe(resp.id);
    expect(api.responseFor(q2, [q1, q2, resp])).toBeNull();
  });

  it("a piece wants you for its open questions, or for a round answered since you last looked", () => {
    const p = piece({ fields: { kind: "work", round: 1, sent: api.addReceipt({}, { round: 1, room: "r", name: "v", at: "2026-12-01T09:14:00Z", event: "e" }) } });
    expect(api.wantsYou(p, [], null)).toBeNull();
    const strand = art(1, "strand", 1);
    expect(api.wantsYou(p, [strand], null)).toEqual({ count: 1, why: "Uni answered round 1" });
    expect(api.wantsYou(p, [strand], "2026-12-01T10:00:00Z")).toBeNull();
    const q = art(1, "question", 2);
    expect(api.wantsYou(p, [strand, q], "2026-12-01T10:00:00Z")).toEqual({ count: 1, why: "1 question to answer" });
    expect(api.wantsYou(p, [strand, q, art(1, "question", 3)], "2026-12-01T10:00:00Z")).toEqual({ count: 2, why: "2 questions to answer" });
  });
});

describe("the record as the app reads it", () => {
  it("passes check-applet --strict: no errors, no warnings, no kit conformance findings", async () => {
    // with the values the installer fills in (`--set relay=… --set uni=…`), as check-applet.ts takes them
    const res = await checkAppletRecord(appletRecord("pieces", { relay: "wss://relay.example", uni: "ab".repeat(32) }));
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.conformance).toEqual([]);
    expect(res.ok).toBe(true);
  });

  it("declares the Buzz relay for messages only (kind 9), no room list, Uni from the card; opens pieces and artifacts in Pieces/", () => {
    const meta = JSON.parse(readFileSync(join(process.cwd(), "applets", "pieces.json"), "utf8"));
    const [svc] = meta.fields.services;
    expect(svc).toMatchObject({ id: "rooms", kind: "nostr-relay", publish: [9] });
    expect(svc.rooms).toBeUndefined();
    expect(svc.notify.from).toEqual(["{{uni}}"]);
    expect(meta.fields.applet.access).toEqual([{ vault: "here", allow: [{ path: "Pieces/", verbs: ["read", "create", "update"] }] }]);
    expect(meta.fields.opens).toEqual([{ type: "piece", path: "Pieces/" }, { type: "artifact", path: "Pieces/" }]);
  });

  it("type-checks cleanly against applets/parachute.d.ts", () => {
    const root = process.cwd();
    const program = ts.createProgram([join(root, "applets", "parachute.d.ts"), join(root, "applets", "pieces.tsx")], {
      strict: true, noEmit: true, skipLibCheck: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"], types: [], typeRoots: [join(root, "node_modules", "@types")],
    });
    const diags = ts.getPreEmitDiagnostics(program).map((d) => `${d.file?.fileName.replace(root, "") ?? ""}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
    expect(diags).toEqual([]);
  }, 30_000);
});
