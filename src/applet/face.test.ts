// @vitest-environment node
import { describe, expect, it } from "vitest";
import { appletRecord } from "../../applets/record";
import { readApplet } from "./discovery";
import { grantLines, grantOf, type Grant } from "./grant";
import { changeOf, faceOf, faceText, faceTexts, othersOf } from "./face";
import type { Imported } from "./resolveImports";
import { importLines } from "./resolveImports";
import type { LineOptions } from "./services";

const UNI = "a".repeat(64);
const trusted: LineOptions = { approverName: (h) => (h === UNI ? "Uni" : null) };

const FIXTURES: Record<string, { path: string; tags: string[]; fields: Record<string, unknown> }> = {
  journal: {
    path: "Applets/Journal", tags: ["applet"],
    fields: { applet: { contract: 2, id: "journal", name: "Journal", glyph: "✎", access: [{ vault: "here", allow: [{ path: "Journal/", verbs: ["read", "create", "update"] }] }], reach: ["voice"] }, app: ["open"], opens: [{ type: "journal", path: "Journal/" }] },
  },
  rooms: {
    path: "Applets/Rooms", tags: ["applet"],
    fields: {
      applet: { contract: 2, id: "rooms", name: "Rooms", glyph: "◈", access: [], reach: ["voice"] },
      app: ["links", "open", "save", "attach", "storage"],
      services: [{
        id: "rooms", kind: "nostr-relay", url: "wss://buzz.example.org",
        publish: [9, 7, 5, 40003, 20002], media: true,
        private: [{ kind: 30078, d: "read-state:", t: "read-state" }],
        approvals: { from: [UNI] },
        notify: { mentions: true, from: [UNI], gateway: "https://push.example.org/" },
      }],
    },
  },
  mail: {
    path: "Applets/Mail", tags: ["applet"],
    fields: {
      applet: { contract: 2, id: "mail", name: "Mail", glyph: "✉", access: [] },
      app: ["links", "save", "storage", "pictures"],
      services: [{ id: "mail", kind: "http", url: "https://mail.example.org/mail/", auth: "nip98", approve: { field: "op", ops: ["send.approve"] } }],
    },
  },
  accounts: {
    path: "Applets/Claude accounts", tags: ["applet"],
    fields: {
      applet: { contract: 2, id: "accounts", name: "Claude accounts", glyph: "◐", access: [{ vault: "here", allow: [{ path: "System/", verbs: ["read"] }] }] },
    },
  },
};

function grantFor(name: string, change: (f: Record<string, unknown>) => Record<string, unknown> = (f) => f): { g: Grant; folder: string | null } {
  const r = FIXTURES[name] ?? appletRecord(name, {});
  const a = readApplet({ id: "n1", path: r.path, tags: r.tags, metadata: change(r.fields) }, "v");
  if (!a.ok) throw new Error(a.error);
  const e = a.entry;
  return { g: grantOf(e.manifest, "v", e.opens, e.app, e.services), folder: e.path.includes("/") ? `${e.path.split("/").slice(0, -1).join("/")}/` : null };
}

/** What in a stressed line changes the risk: hosts, folders, keys named, quoted names, and the words that say how. */
const facts = (line: string): string[] => [
  ...(line.match(/npub1[a-z0-9]+/g) ?? []),
  ...(line.match(/«[^»]+»(?: \([^)]+\))?/g) ?? []),
  ...(line.match(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?: on this device)?/gi) ?? []).filter((h) => !/^e\.g$/.test(h)),
  ...(line.match(/\b[A-Z][\w ]*\//g) ?? []),
  ...(line.match(/\bkind \d+(?:(?:, | and )\d+)* events/g) ?? []),
  ...["everyday key", "approval key", "High risk", "device unlock", "public key", "where to reach this phone", "web addresses", "every vault", "named by the applet", "only in", "anywhere", "delete", "files", "signed as you", "token"].filter((w) => line.toLowerCase().includes(w.toLowerCase())).map((w) => w.toLowerCase()),
];

/** Every line the details stress has its facts on the face. */
function holds(g: Grant, folder: string | null, opts: LineOptions = {}, imports: Imported[] = []) {
  const face = faceOf(g, folder, opts, imports);
  const text = faceTexts(face).join("\n").toLowerCase();
  const stressed = [...grantLines(g, folder, opts), ...importLines(imports)].filter((l) => l.stress);
  for (const l of stressed) for (const f of facts(l.text)) expect(text, `«${f}» from «${l.text}»`).toContain(f.toLowerCase());
  // every server: what it reads can go there, on the face
  for (const s of g.services ?? []) expect(text).toMatch(new RegExp(`${new URL(s.url).host.replace(/\./g, "\\.")}[^\\n]*what it reads can go there`));
  if (stressed.length) expect(face.lines.some((l) => l.risky)).toBe(true);
  return face;
}

describe("the face keeps every stressed line's facts", () => {
  it("Aaron's four applets, Uni trusted", () => {
    for (const n of ["rooms", "mail", "journal", "accounts"]) { const { g, folder } = grantFor(n); holds(g, folder, trusted); }
  });
  it("Mail's approval op says which key signs its requests, never doubling the verb", () => {
    const { g, folder } = grantFor("mail");
    const t = faceTexts(holds(g, folder, trusted)).join(" ");
    expect(t).toMatch(/High risk, with your key: signs its send\.approve requests to .+ with your approval key\./);
    expect(t).not.toContain("sends send.approve");
  });
  it("an approver this device doesn't trust is named by its whole key", () => {
    const { g, folder } = grantFor("rooms");
    const face = holds(g, folder, {});
    expect(faceTexts(face).join(" ")).toContain("a key you haven't trusted on this device (npub1");
  });
  it("rooms the applet names, a token, a plain server, every vault, links, someone else's page and code", () => {
    const { g, folder } = grantFor("rooms", (f) => ({ ...f, app: ["links", "recent"], services: [{ id: "r", kind: "nostr-relay", url: "wss://xn--bcher-kva.example/", publish: [9, 5], media: false, rooms: [{ id: "abcdef0123456789", name: "Garden" }] },
      { id: "t", kind: "http", url: "https://matrix.example.org/", auth: "token" }, { id: "n", kind: "http", url: "https://plain.example.org/", auth: "none" },
      { id: "o", kind: "http", url: "https://api.example.org/v3/", auth: "oauth2", methods: ["GET"], oauth: { issuer: "https://login.example.org", scope: ["urn:matrix:client:api:*"] } }] }));
    const imports: Imported[] = [{ id: "chart", name: "Chart", vault: "techne", host: "techne.example", own: false, whose: "trusted", kind: "tsx", source: "", hash: "" }];
    const face = holds({ ...g, embedsFrom: ["techne at techne.example"] }, folder, trusted, imports);
    const t = faceTexts(face).join("\n");
    expect(t).toContain("bücher.example (xn--bcher-kva.example)");
    expect(t).toContain("Signs in to api.example.org, at login.example.org, as you on its own page. That sign-in covers your whole account there. Parachute holds this applet to GET requests to api.example.org, under /v3/. What it reads can go there.");
    expect(t).toContain("only in «Garden» (abcdef01…), named by the applet");
  });
  it("names every kind it posts: messages and reactions in words, any other by its number", () => {
    const { g, folder } = grantFor("rooms", (f) => ({ ...f, services: [{ id: "r", kind: "nostr-relay", url: "wss://buzz.example.org", publish: [9, 7, 40003, 5, 20002, 1, 30023] }] }));
    const t = faceTexts(holds(g, folder, trusted));
    expect(t).toContain("As you on buzz.example.org (your everyday key): posts messages, reactions, edits and typing in your rooms, posts articles (it can replace yours) and kind 1 events anywhere, and deletes what you posted. What it reads can go there.");
    // with rooms named, only the room kinds stay in them
    const garden = grantFor("rooms", (f) => ({ ...f, services: [{ id: "r", kind: "nostr-relay", url: "wss://buzz.example.org", publish: [9, 1], rooms: [{ id: "garden", name: "Garden" }] }] }));
    expect(faceTexts(holds(garden.g, garden.folder, trusted))).toContain("As you on buzz.example.org (your everyday key): posts messages only in «Garden» (garden), named by the applet, and posts kind 1 events anywhere. What it reads can go there.");
    const one = grantFor("rooms", (f) => ({ ...f, services: [{ id: "r", kind: "nostr-relay", url: "wss://buzz.example.org", publish: [1] }] }));
    expect(faceTexts(holds(one.g, one.folder, trusted))[0]).toBe("As you on buzz.example.org (your everyday key): posts kind 1 events anywhere. What it reads can go there.");
  });
  it("says room admin (NIP-29) on a line of its own, with the host, the key and the rooms it names", () => {
    const { g, folder } = grantFor("rooms", (f) => ({ ...f, services: [{ id: "r", kind: "nostr-relay", url: "wss://buzz.example.org", publish: [9, 7, 5, 40003, 20002, 9007, 9000, 9002] }] }));
    const t = faceTexts(holds(g, folder, trusted));
    expect(t).toContain("As you on buzz.example.org (your everyday key): posts messages, reactions, edits and typing in your rooms, and deletes what you posted. What it reads can go there.");
    expect(t).toContain("Manages rooms as you on buzz.example.org (your everyday key): makes rooms; adds people and sets or takes away their roles, admin included; and changes a room's name, who can see and join it, or whether it is archived.");
    expect(faceOf(g, folder, trusted).lines.find((l) => l.lead.startsWith("Manages rooms"))?.risky).toBe(true);
    const garden = grantFor("rooms", (f) => ({ ...f, services: [{ id: "r", kind: "nostr-relay", url: "wss://buzz.example.org", publish: [9000, 9002], rooms: [{ id: "garden", name: "Garden" }] }] }));
    const gt = faceTexts(holds(garden.g, garden.folder, trusted));
    expect(gt).toContain("As you on buzz.example.org (your everyday key): signs in. What it reads can go there.");
    expect(gt).toContain("Manages rooms as you on buzz.example.org (your everyday key), only in «Garden» (garden), named by the applet: adds people and sets or takes away their roles, admin included; changes a room's name, who can see and join it, or whether it is archived.");
    // an applet without room admin: the face as it was
    const plain = grantFor("rooms", (f) => ({ ...f, services: [{ id: "r", kind: "nostr-relay", url: "wss://buzz.example.org", publish: [9, 7, 5] }] }));
    expect(faceTexts(holds(plain.g, plain.folder, trusted)).join("\n")).not.toContain("Manages rooms");
  });
  it("Vault: every vault, and what reaches each, said on the face", () => {
    const { g, folder } = grantFor("vault");
    const t = faceTexts(holds(g, folder, trusted)).join("\n");
    expect(t).toContain("Sees and changes records in the vaults you give it");
    expect(t).toContain("Sees what reaches each vault");
  });
  it("two relays: each approval line names its own server, so a second one reads apart from the first", () => {
    const { g, folder } = grantFor("rooms");
    const two = { ...g, services: [...g.services!, { ...g.services![0], id: "other", url: "wss://other.example.org/" }] };
    const t = faceTexts(holds(two, folder, trusted));
    expect(t.filter((l) => l.startsWith("High risk")).map((l) => l.includes("on buzz.example.org") || l.includes("on other.example.org"))).toEqual([true, true]);
  });
  it("Rooms says in a few lines what the details say in fifteen", () => {
    const { g, folder } = grantFor("rooms");
    const face = faceOf(g, folder, trusted);
    expect(grantLines(g, folder, trusted).length).toBeGreaterThanOrEqual(14);
    expect(face.lines.length).toBe(4);
    expect(face.also).toEqual(["the microphone when you press record", "photos and files you pick", "saving to Downloads", "drafts and unsent files"]);
    // notes and applets ride on the web addresses' line, so the card is no longer for them; without links they are an Also
    expect(face.lines.map(faceText)).toContain("Opens web addresses, notes and applets: what it reads could leave that way.");
    expect(faceOf({ ...g, app: ["open"] }, folder, trusted).also).toEqual(["the microphone when you press record", "takes you to notes and applets you tap"]);
  });
  it("an applet with pictures says on its face that it reaches the web, and what could leave (final review, T-476)", () => {
    const { g, folder } = grantFor("rooms");
    const face = faceOf({ ...g, app: ["pictures"], services: [] }, folder, trusted);
    expect(face.lines.filter((l) => l.risky).map(faceText)).toContain("Loads pictures from the web without a tap: the sites see when, and from where, and what it reads could leave in a picture's address.");
  });
});

describe("why it asks again", () => {
  const now = (o: Partial<Parameters<typeof changeOf>[1]> = {}) => ({ scope: "s1", code: "c2", status: "updated" as const, runs: "approved-code" as const, face: ["A", "B"], others: [], ...o });
  const was = (o: Partial<NonNullable<Parameters<typeof changeOf>[0]>> = {}) => ({ scope: "s1", code: "c1", grantedUnder: "approved-code" as const, asked: { face: ["A", "B"], others: [] }, ...o });
  it("never allowed: first", () => expect(changeOf(null, now({ status: "none" })).kind).toBe("first"));
  it("same asks, other code: nothing new", () => {
    const c = changeOf(was(), now());
    expect(c).toMatchObject({ kind: "code", nothingNew: true, codeMoved: true });
    expect(c.fresh?.size).toBe(0);
  });
  it("same asks, but a new import from someone else's vault: not nothing new", () => {
    expect(changeOf(was(), now({ others: ["x@techne"] })).nothingNew).toBe(false);
  });
  it("same key, but a line reads otherwise (an approver no longer trusted): not nothing new, and it is marked", () => {
    const c = changeOf(was(), now({ face: ["A", "B from a key you haven't trusted"] }));
    expect(c.nothingNew).toBe(false);
    expect([...c.fresh!]).toEqual(["B from a key you haven't trusted"]);
  });
  it("a grant from before this kept nothing: never 'nothing new', and nothing marked", () => {
    expect(changeOf(was({ asked: null }), now())).toMatchObject({ kind: "code", nothingNew: false, fresh: null });
  });
  it("other asks: what is new is marked", () => {
    const c = changeOf(was({ scope: "s0", asked: { face: ["A", "C"], others: [] } }), now({ status: "none" }));
    expect(c).toMatchObject({ kind: "asks", nothingNew: false });
    expect([...c.fresh!]).toEqual(["B"]);
  });
  it("the same asks, its year run out: expired, and whether its code moved too", () => {
    expect(changeOf(was({ code: "c2" }), now({ status: "none" }))).toMatchObject({ kind: "expired", codeMoved: false });
    expect(changeOf(was(), now({ status: "none" }))).toMatchObject({ kind: "expired", codeMoved: true });
  });
  it("the same asks and code, allowed under sealed frames, the device now approved code only: mode", () => {
    expect(changeOf(was({ code: "c2", grantedUnder: "sealed" }), now({ status: "ok" }))).toMatchObject({ kind: "mode", nothingNew: false });
  });
  it("allowed as it is (a stopped page's Review): nothing to say", () => {
    expect(changeOf(was({ code: "c2" }), now({ status: "ok" })).kind).toBe("same");
    expect(changeOf(was({ code: "c2", grantedUnder: "sealed" }), now({ status: "ok", runs: "sealed" })).kind).toBe("same");
  });
  it("changed code or a year run out on a device that moved to approved code only: the move is kept, never 'nothing new'", () => {
    expect(changeOf(was({ grantedUnder: "sealed" }), now())).toMatchObject({ kind: "code", modeMoved: true, nothingNew: false });
    expect(changeOf(was({ grantedUnder: "sealed" }), now({ status: "none" }))).toMatchObject({ kind: "expired", modeMoved: true, nothingNew: false });
  });
  it("imports kept by vault and host", () => expect(othersOf([{ id: "c", name: "C", vault: "t", host: "h", own: false, whose: "trusted", kind: "tsx", source: "", hash: "" }])).toEqual(["c@t@h:trusted"]));
});
