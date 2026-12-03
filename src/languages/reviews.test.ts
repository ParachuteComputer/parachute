// Languages card review history in fields (T-566): field-only card listings (500/page, no bodies), lazy backfill of
// legacy reviewed cards via updateRecords without clobbering body, zero body fetches for unreviewed new cards,
// body-preserving answer writes, and card detail Reviews rendering without upfront bodies.
import { describe, expect, it } from "vitest";
import { L } from "./applet";

type Rec = {
  id: string;
  path: string;
  createdAt?: string | null;
  updatedAt: string | null;
  body_rev?: string | null;
  types?: string[];
  tags?: string[];
  fields?: Record<string, unknown>;
  body?: string;
};

const TODAY = "2026-11-29";
const SM2_LINES = [
  "- 2026-11-25 19-19 · Again · new → learning · ease 2.50 · due 2026-11-25",
  "- 2026-11-25 19-20 · Good · learning → 1d · ease 2.50 · due 2026-11-26",
  "- 2026-11-27 08-15 · Good · 1d → 4d · ease 2.50 · due 2026-12-01",
];

function makeFakeVault(initial: Rec[], opts: { hasUpdateRecords?: boolean } = {}) {
  const store = new Map<string, Rec>();
  const order: string[] = [];
  for (const r of initial) {
    store.set(r.id, { ...r, fields: r.fields ? { ...r.fields } : undefined });
    order.push(r.id);
  }
  const calls = {
    query: [] as Record<string, unknown>[],
    get: [] as string[],
    update: [] as { id: string; patch: Record<string, unknown> }[],
    updateBatch: [] as { id: string; [k: string]: unknown }[][],
  };
  let ver = 100;

  const applyPatch = (id: string, patch: Record<string, unknown>): Rec => {
    const cur = store.get(id);
    if (!cur) throw Object.assign(new Error("not found"), { status: 404 });
    if (patch.if_updated_at !== undefined && patch.if_updated_at !== cur.updatedAt) {
      throw Object.assign(new Error("conflict"), { status: 409 });
    }
    if (patch.if_body_rev !== undefined && cur.body_rev && patch.if_body_rev !== cur.body_rev) {
      throw Object.assign(new Error("body conflict"), { status: 409 });
    }
    const nextFields: Record<string, unknown> = { ...(cur.fields ?? {}) };
    if (patch.fields && typeof patch.fields === "object") {
      for (const [k, v] of Object.entries(patch.fields as Record<string, unknown>)) {
        if (v === null) delete nextFields[k];
        else nextFields[k] = v;
      }
    }
    const nextBody = patch.body !== undefined ? String(patch.body) : cur.body;
    const nextUpdatedAt = `2026-11-29T12:00:${String(++ver).padStart(2, "0")}Z`;
    const nextBodyRev = patch.body !== undefined ? `rev-${ver}` : cur.body_rev;
    const next: Rec = { ...cur, fields: nextFields, body: nextBody, updatedAt: nextUpdatedAt, body_rev: nextBodyRev };
    store.set(id, next);
    return { ...next, fields: { ...nextFields } };
  };

  const v = {
    queryRecords: async (q: Record<string, unknown>) => {
      calls.query.push({ ...q });
      const prefix = String(q.pathPrefix ?? "");
      const includeBody = q.includeBody === true;
      const maxCap = includeBody ? 50 : 500;
      const limit = Math.min(Number(q.limit ?? maxCap), maxCap);
      const offset = Number(q.offset ?? 0);
      const matching = order.map((id) => store.get(id)!).filter((r) => r.path.startsWith(prefix));
      return matching.slice(offset, offset + limit).map((r) => {
        const out: Rec = { id: r.id, path: r.path, createdAt: r.createdAt, updatedAt: r.updatedAt, body_rev: r.body_rev, types: r.types, fields: r.fields ? { ...r.fields } : undefined };
        if (includeBody) out.body = r.body ?? "";
        return out;
      });
    },
    getRecord: async (id: string) => {
      calls.get.push(id);
      const r = store.get(id);
      if (!r) throw Object.assign(new Error("not found"), { status: 404 });
      return { ...r, fields: r.fields ? { ...r.fields } : undefined, body: r.body ?? "" };
    },
    updateRecord: async (id: string, patch: Record<string, unknown>) => {
      calls.update.push({ id, patch });
      return applyPatch(id, patch);
    },
    ...(opts.hasUpdateRecords !== false
      ? {
          updateRecords: async (changes: { id: string; [k: string]: unknown }[]) => {
            calls.updateBatch.push(changes);
            return changes.map((c) => applyPatch(c.id, c));
          },
        }
      : {}),
  };

  return { v, store, calls };
}

describe("Languages card reads in fields (T-566)", () => {
  it("loads 1,500 cards with includeBody: false in <= 4 list calls and 0 body fetches when cards are new or have fields.reviews", async () => {
    const recs: Rec[] = Array.from({ length: 1500 }, (_, i) => {
      const reviewed = i < 200;
      return {
        id: `c${i}`,
        path: `Cards/Spanish/word${i} picture-to-word`,
        createdAt: `2026-11-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
        updatedAt: "2026-11-27T10:00:00Z",
        body_rev: `r${i}`,
        types: ["card"],
        fields: reviewed
          ? {
              word: `Words/Spanish/word${i}`,
              ask: "picture-to-word",
              language: "spanish",
              state: "review",
              due: "2026-12-01",
              interval: 4,
              stability: 5.5,
              difficulty: 5.1,
              reps: 3,
              lapses: 0,
              last_reviewed: "2026-11-27T08:15:00Z",
              reviews: SM2_LINES,
            }
          : {
              word: `Words/Spanish/word${i}`,
              ask: "picture-to-word",
              language: "spanish",
              state: "new",
              due: TODAY,
              interval: 0,
              reps: 0,
              lapses: 0,
            },
        body: reviewed ? `${SM2_LINES.join("\n")}\n` : "",
      };
    });
    const { v, calls } = makeFakeVault(recs);
    const loaded = await L.loadCards(v as never);
    expect(loaded.rows).toHaveLength(1500);
    expect(loaded.whole).toBe(true);
    expect(calls.query.length).toBeLessThanOrEqual(4);
    expect(calls.query.every((q) => q.includeBody === false && q.limit === 500)).toBe(true);
    expect(calls.get).toHaveLength(0);
    expect(calls.update).toHaveLength(0);
    expect(calls.updateBatch).toHaveLength(0);
    // Bodies were not fetched
    expect(loaded.rows[0].body).toBeUndefined();
  });

  it("computes schedFromCard, weeklyProgress/replay, and card detail Reviews rows from fields.reviews with body: undefined", () => {
    const fields = {
      word: "Words/Spanish/el agua",
      ask: "picture-to-word",
      language: "spanish",
      state: "review",
      due: "2026-12-01",
      interval: 4,
      ease: 2.5,
      reps: 3,
      lapses: 0,
      last_reviewed: "2026-11-27T08:15:00Z",
      reviews: SM2_LINES,
    };
    const fromField = L.schedFromCard(fields, undefined, TODAY);
    const fromBody = L.schedFromCard({ ...fields, reviews: undefined }, `${SM2_LINES.join("\n")}\n`, TODAY);
    expect(fromField).toEqual(fromBody);
    expect(fromField.reps).toBe(3);

    const lines = L.parseReviewLines(L.reviewLineStrings(fields, undefined));
    expect(lines).toHaveLength(3);
    expect(L.replay(lines, "2026-11-26")).not.toBeNull();

    const weeks = L.weeklyProgress(
      [{ id: "c1", word: "Words/Spanish/el agua", language: "spanish", ask: "picture-to-word", sched: fromField, lines }],
      [{ path: "Words/Spanish/el agua", language: "spanish", word: "el agua" }],
      { language: "spanish", today: TODAY, list: L.SPANISH_TOP, weeks: 2 },
    );
    expect(weeks[0].minutes).toBeGreaterThan(0);
    expect(weeks[0].covered).toBe(1);

    // Card detail Reviews list renders newest first without needing body
    const rows = L.reviewListRows(fields, undefined);
    expect(rows.map((r: { title: string }) => r.title)).toEqual([
      SM2_LINES[2].slice(2),
      SM2_LINES[1].slice(2),
      SM2_LINES[0].slice(2),
    ]);
  });

  it("recovers review lines from legacy reviewed cards and backfills fields.reviews via updateRecords without overwriting body", async () => {
    const legacyBody = `A personal note on this card.\n${SM2_LINES.join("\n")}\n`;
    const recs: Rec[] = [
      // Legacy SM-2 reviewed card (no fields.reviews, has reps + last_reviewed + ease)
      {
        id: "legacy-1",
        path: "Cards/Spanish/el pan picture-to-word",
        updatedAt: "2026-11-27T10:00:00Z",
        body_rev: "rev-1",
        types: ["card"],
        fields: {
          word: "Words/Spanish/el pan",
          ask: "picture-to-word",
          language: "spanish",
          state: "review",
          due: "2026-12-01",
          interval: 4,
          ease: 2.5,
          reps: 3,
          lapses: 0,
          last_reviewed: "2026-11-27T08:15:00Z",
        },
        body: legacyBody,
      },
      // Legacy FSRS reviewed card (no ease, no fields.reviews, has reps > 0 + last_reviewed)
      {
        id: "legacy-2",
        path: "Cards/Spanish/la casa word-to-meaning",
        updatedAt: "2026-11-27T10:01:00Z",
        body_rev: "rev-2",
        types: ["card"],
        fields: {
          word: "Words/Spanish/la casa",
          ask: "word-to-meaning",
          language: "spanish",
          state: "review",
          due: "2026-12-02",
          interval: 2,
          stability: 2.3065,
          difficulty: 5.2,
          reps: 1,
          lapses: 0,
          last_reviewed: "2026-11-28T09:00:00Z",
        },
        body: "- 2026-11-28 09-00 · Good · new → 2d · due 2026-11-30\n",
      },
      // Unreviewed new card (must NOT be fetched or backfilled)
      {
        id: "new-1",
        path: "Cards/Spanish/el sol script",
        updatedAt: "2026-11-20T00:00:00Z",
        body_rev: "rev-3",
        types: ["card"],
        fields: {
          word: "Words/Spanish/el sol",
          ask: "script",
          language: "spanish",
          state: "new",
          due: TODAY,
          interval: 0,
          reps: 0,
          lapses: 0,
        },
        body: "",
      },
    ];
    const { v, store, calls } = makeFakeVault(recs);
    const first = await L.loadCards(v as never);
    expect(first.stale).toBe(false);
    // Backfilled via updateRecords (1 batch call, 0 single updateRecord calls)
    expect(calls.updateBatch).toHaveLength(1);
    expect(calls.update).toHaveLength(0);
    expect(calls.updateBatch[0]).toHaveLength(2);
    // Must write ONLY fields: { reviews }, NEVER body
    for (const change of calls.updateBatch[0]) {
      expect(change).not.toHaveProperty("body");
      expect(change).not.toHaveProperty("if_body_rev");
      expect(Object.keys(change.fields as Record<string, unknown>)).toEqual(["reviews"]);
    }
    // Stored records kept their original body intact and gained fields.reviews
    expect(store.get("legacy-1")!.body).toBe(legacyBody);
    expect(store.get("legacy-1")!.fields?.reviews).toEqual(SM2_LINES);
    expect(store.get("legacy-2")!.fields?.reviews).toEqual(["- 2026-11-28 09-00 · Good · new → 2d · due 2026-11-30"]);
    // Unreviewed new card was untouched
    expect(store.get("new-1")!.fields).not.toHaveProperty("reviews");
    expect(calls.get).not.toContain("new-1");

    // Second load: zero body fetches, zero writes!
    calls.query.length = 0;
    calls.get.length = 0;
    calls.updateBatch.length = 0;
    calls.update.length = 0;
    const second = await L.loadCards(v as never);
    expect(second.rows).toHaveLength(3);
    expect(calls.query).toHaveLength(1);
    expect(calls.query[0].includeBody).toBe(false);
    expect(calls.get).toHaveLength(0);
    expect(calls.updateBatch).toHaveLength(0);
    expect(calls.update).toHaveLength(0);
  });

  it("falls back to updateRecord when updateRecords is unavailable, and pages body listing when many cards need backfill", async () => {
    const recs: Rec[] = Array.from({ length: 120 }, (_, i) => ({
      id: `sm2-${i}`,
      path: `Cards/Spanish/w${i} picture-to-word`,
      updatedAt: "2026-11-27T10:00:00Z",
      body_rev: `r${i}`,
      types: ["card"],
      fields: {
        word: `Words/Spanish/w${i}`,
        ask: "picture-to-word",
        language: "spanish",
        state: i < 5 ? "review" : "new",
        due: TODAY,
        interval: i < 5 ? 4 : 0,
        ease: 2.5,
        reps: i < 5 ? 2 : 0,
        lapses: 0,
      },
      body: i < 5 ? `${SM2_LINES.slice(0, 2).join("\n")}\n` : "",
    }));
    const { v, calls, store } = makeFakeVault(recs, { hasUpdateRecords: false });
    await L.loadCards(v as never);
    // 120 cards needing backfill > Math.ceil(120/50)=3, so it uses body-list paging (3 calls) instead of 120 getRecord calls!
    expect(calls.get).toHaveLength(0);
    const bodyQueries = calls.query.filter((q) => q.includeBody === true);
    expect(bodyQueries.length).toBeLessThanOrEqual(4);
    expect(calls.update).toHaveLength(120);
    expect(store.get("sm2-0")!.fields?.reviews).toEqual(SM2_LINES.slice(0, 2));
    expect(store.get("sm2-10")!.fields?.reviews).toEqual([]);
  });

  it("unreviewed new cards trigger zero body fetches and zero writes", async () => {
    const recs: Rec[] = Array.from({ length: 50 }, (_, i) => ({
      id: `n${i}`,
      path: `Cards/Sanskrit/w${i} script`,
      updatedAt: "2026-11-20T00:00:00Z",
      types: ["card"],
      fields: { word: `Words/Sanskrit/w${i}`, ask: "script", language: "sanskrit", state: "new", due: TODAY, interval: 0, reps: 0, lapses: 0 },
      body: "",
    }));
    const { v, calls } = makeFakeVault(recs);
    const loaded = await L.loadCards(v as never);
    expect(loaded.rows).toHaveLength(50);
    expect(calls.get).toHaveLength(0);
    expect(calls.query.every((q) => q.includeBody === false)).toBe(true);
    expect(calls.update).toHaveLength(0);
    expect(calls.updateBatch).toHaveLength(0);
  });

  it("a reviewed card whose body comes back null even when read whole gets reviews: [] once, then no more reads", async () => {
    const recs: Rec[] = [{
      id: "c1", path: "Cards/Spanish/agua script", updatedAt: "2026-11-20T00:00:00Z", types: ["card"],
      fields: { word: "Words/Spanish/agua", ask: "script", language: "spanish", state: "review", due: TODAY, interval: 3, reps: 2, lapses: 0 },
    }];
    const { v, calls } = makeFakeVault(recs);
    const get = v.getRecord;
    v.getRecord = (async (id: string) => ({ ...(await get(id)), body: null })) as unknown as typeof v.getRecord;
    const first = await L.loadCards(v as never);
    // the row keeps the body unread, so an answer reads the card whole before it writes the body
    expect(first.rows[0].body ?? null).toBeNull();
    expect(calls.get).toHaveLength(1);
    expect(calls.updateBatch.flat()).toEqual([expect.objectContaining({ id: "c1", fields: { reviews: [] } })]);
    await L.loadCards(v as never);
    expect(calls.get).toHaveLength(1);
  });

  it("answering a field-only-loaded card fetches its existing body before appending, preserving prior markdown and updating both fields.reviews and body", async () => {
    const priorBody = "Personal note: remember the river.\n- 2026-11-25 09-00 · Good · new → 2d · due 2026-11-27\n";
    const fullRec: Rec = {
      id: "c1",
      path: "Cards/Sanskrit/चित्त picture-to-word",
      updatedAt: "2026-11-25T09:00:00Z",
      body_rev: "brev-1",
      types: ["card"],
      fields: {
        word: "Words/Sanskrit/चित्त",
        ask: "picture-to-word",
        language: "sanskrit",
        state: "review",
        due: "2026-11-27",
        interval: 2,
        stability: 2.3065,
        difficulty: 5.2,
        reps: 1,
        lapses: 0,
        last_reviewed: "2026-11-25T09:00:00Z",
        reviews: ["- 2026-11-25 09-00 · Good · new → 2d · due 2026-11-27"],
      },
      body: priorBody,
    };
    const { v, store, calls } = makeFakeVault([fullRec]);
    // Simulate field-only loaded record (no body property)
    const fieldOnly: Rec = { ...fullRec, body: undefined };
    const result = await L.answerCard(
      fieldOnly as never,
      "good",
      { today: TODAY, at: "2026-11-29T10:15:00.000Z", stamp: "2026-11-29 10-15", peeked: false },
      v as never,
    );
    expect(result.kind).toBe("saved");
    // Must have fetched the full record before writing
    expect(calls.get).toEqual(["c1"]);
    expect(calls.update).toHaveLength(1);
    expect(calls.update[0].patch.if_updated_at).toBe("2026-11-25T09:00:00Z");
    expect(calls.update[0].patch.if_body_rev).toBe("brev-1");

    const saved = store.get("c1")!;
    // Prior markdown note AND prior review line are preserved, plus the new review line
    expect(saved.body).toContain("Personal note: remember the river.");
    expect(saved.body).toContain("- 2026-11-25 09-00 · Good · new → 2d · due 2026-11-27");
    expect(saved.body).toMatch(/- 2026-11-29 10-15 · Good · 2d → \d+d · recall \d+% · due \d{4}-\d{2}-\d{2}/);
    // fields.reviews also has both lines
    const reviews = saved.fields?.reviews as string[];
    expect(reviews).toHaveLength(2);
    expect(reviews[0]).toBe("- 2026-11-25 09-00 · Good · new → 2d · due 2026-11-27");
    expect(reviews[1]).toMatch(/^- 2026-11-29 10-15 · Good · 2d → \d+d · recall \d+% · due \d{4}-\d{2}-\d{2}$/);
  });

  it("answering a field-only-loaded card detects when another device already answered it", async () => {
    const serverRec: Rec = {
      id: "c1",
      path: "Cards/Sanskrit/चित्त picture-to-word",
      updatedAt: "2026-11-29T08:00:00Z",
      body_rev: "brev-2",
      types: ["card"],
      fields: {
        state: "review",
        due: "2026-12-10",
        interval: 11,
        stability: 11,
        difficulty: 5.0,
        reps: 2,
        lapses: 0,
        last_reviewed: "2026-11-29T08:00:00Z",
        reviews: [
          "- 2026-11-25 09-00 · Good · new → 2d · due 2026-11-27",
          "- 2026-11-29 08-00 · Good · 2d → 11d · recall 80% · due 2026-12-10",
        ],
      },
      body: "- 2026-11-25 09-00 · Good · new → 2d · due 2026-11-27\n- 2026-11-29 08-00 · Good · 2d → 11d · recall 80% · due 2026-12-10\n",
    };
    const { v, calls } = makeFakeVault([serverRec]);
    const staleFieldOnly: Rec = {
      ...serverRec,
      updatedAt: "2026-11-25T09:00:00Z",
      fields: { ...serverRec.fields, last_reviewed: "2026-11-25T09:00:00Z", reps: 1 },
      body: undefined,
    };
    const result = await L.answerCard(
      staleFieldOnly as never,
      "good",
      { today: TODAY, at: "2026-11-29T10:15:00.000Z", stamp: "2026-11-29 10-15", peeked: false },
      v as never,
    );
    expect(result.kind).toBe("answeredElsewhere");
    expect(calls.update).toHaveLength(0);
  });
});
