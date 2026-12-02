// Unit tests for People applet pure logic (applets/people.tsx): vCard v3 & v4 import (folded lines, quoted-printable,
// photos, multiple numbers, Apple labels, yearless birthdays), deduplicating match priority (email → phone → name),
// additive merges preserving existing fields, vCard export round-trip, upcoming birthdays, reconnect list, and filters.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transform } from "sucrase";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const src = readFileSync(`${process.cwd()}/applets/people.tsx`, "utf8");
const start = src.indexOf("// ── pure helpers (tested in src/applet/peopleApplet.test.ts) ──");
const end = src.indexOf("// ── end pure helpers ──");
if (start < 0 || end < 0 || end <= start) throw new Error("could not locate pure helpers block in applets/people.tsx");
const block = src.slice(start, end);
const code = transform(block, { transforms: ["typescript"] }).code;

type VCardPhoto = { mimeType: string; bytes: Uint8Array };
type VCardContact = {
  name: string;
  phones: string[];
  emails: string[];
  address: string;
  birthday: string;
  links: string[];
  groups: string[];
  tags: string[];
  summary: string;
  note: string;
  photo: VCardPhoto | null;
};
type PersonRecord = {
  id: string;
  path: string;
  createdAt?: string | null;
  updatedAt: string | null;
  fields?: Record<string, unknown>;
  body?: string;
  links?: {
    sourceId: string;
    targetId: string;
    relationship: string | null;
    createdAt?: string | null;
    sourceNote?: { id: string; path: string | null; updatedAt?: string | null; createdAt?: string | null; fields?: Record<string, unknown> };
    targetNote?: { id: string; path: string | null; updatedAt?: string | null; createdAt?: string | null; fields?: Record<string, unknown> };
  }[];
};

const api = new Function(
  `${code}; return { parseVCard, exportVCard, mergeVCardIntoPerson, fieldsForNewVCard, upcomingBirthdays, reconnectList, filterPeople, lastConnection, keepInTouch, timelineOf, talksOf, withTalk, withoutTalk, cadenceDays, normalizePhoneKey, initialsOf, letterOf, readPersonFields, peopleIndex, withBodiesForCards, readFolder, importVCardContacts };`,
)() as {
  parseVCard: (text: string) => VCardContact[];
  exportVCard: (people: readonly PersonRecord[], photos?: Map<string, VCardPhoto>) => string;
  mergeVCardIntoPerson: (existing: PersonRecord, card: VCardContact) => { changed: boolean; fieldsPatch: Record<string, unknown>; nextBody?: string; attachPhoto: VCardPhoto | null };
  fieldsForNewVCard: (card: VCardContact) => Record<string, unknown>;
  upcomingBirthdays: (people: readonly PersonRecord[], todayYmd: string, windowDays?: number) => { name: string; nextDate: string; daysUntil: number; turning: number | null }[];
  reconnectList: (people: readonly PersonRecord[], todayYmd: string, opts?: { staleDays?: number; includePast?: boolean }) => {
    stale: { name: string; daysSince: number | null; lastTitle: string | null }[];
    unlinked: { name: string }[];
  };
  filterPeople: (people: readonly PersonRecord[], opts: { query: string; relation: string; group: string; tag: string; since?: string; sort?: "name" | "recent"; todayYmd?: string }) => PersonRecord[];
  lastConnection: (person: PersonRecord, todayYmd?: string) => { date: string; title: string; kind: string; id: string | null } | null;
  keepInTouch: (people: readonly PersonRecord[], todayYmd: string, soonDays?: number) => {
    due: { name: string; cadence: number; dueYmd: string | null; daysLeft: number | null }[];
    soon: { name: string; cadence: number; dueYmd: string | null; daysLeft: number | null }[];
  };
  timelineOf: (person: PersonRecord) => { key: string; date: string | null; title: string; kind: string; id: string | null }[];
  talksOf: (fields?: Record<string, unknown>) => { date: string; what: string }[];
  withTalk: (fields: Record<string, unknown> | undefined, date: string, what: string, replacing?: string) => unknown[];
  withoutTalk: (fields: Record<string, unknown> | undefined, entry: string) => unknown[];
  cadenceDays: (v: unknown) => number | null;
  normalizePhoneKey: (raw: string) => string;
  initialsOf: (name: string) => string;
  letterOf: (name: string) => string;
  readPersonFields: (fields?: Record<string, unknown>) => Record<string, unknown>;
  peopleIndex: (people: readonly PersonRecord[]) => {
    match: (card: VCardContact) => { person: PersonRecord; by: "email" | "phone" | "name" } | null;
    put: (person: PersonRecord) => void;
  };
  withBodiesForCards: (
    cards: readonly VCardContact[],
    people: readonly PersonRecord[],
    readOne: (id: string) => Promise<PersonRecord | null>,
    readAll: () => Promise<PersonRecord[]>,
  ) => Promise<PersonRecord[]>;
  readFolder: (query: (q: Record<string, unknown>) => Promise<PersonRecord[]>, base: Record<string, unknown>) => Promise<{ rows: PersonRecord[]; capped: boolean }>;
  importVCardContacts: (
    cards: readonly VCardContact[],
    existingPeople: readonly PersonRecord[],
    v: {
      getRecord: (id: string) => Promise<PersonRecord | null>;
      createRecord: (rec: { path: string; body: string; fields: Record<string, unknown> }) => Promise<PersonRecord>;
      createRecords?: (recs: { path: string; body: string; fields: Record<string, unknown> }[]) => Promise<PersonRecord[]>;
      updateRecord: (id: string, patch: { if_updated_at: string; if_body_rev?: string; fields?: Record<string, unknown>; body?: string }) => Promise<PersonRecord>;
      attach: (id: string, bytes: ArrayBuffer, mimeType: string) => Promise<{ path: string }>;
    },
  ) => Promise<{ createdCount: number; mergedCount: number; skippedCount: number; failedCount: number }>;
};

/** How the import matches a card: through the index it builds over the people. */
const matchVCardContact = (card: VCardContact, people: readonly PersonRecord[]) => api.peopleIndex(people).match(card);

// Tiny valid 1x1 PNG bytes encoded as base64 (made-up fixture photo)
const TINY_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const TINY_JPG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const TINY_JPG_B64 = Buffer.from(TINY_JPG_BYTES).toString("base64");

describe("People vCard parser (v3 and v4, photos, several numbers)", () => {
  it("parses a vCard 3.0 export with folded lines, multiple numbers, Apple labels, quoted-printable and base64 photo", () => {
    const vcf = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Lin;Maya;;;",
      "FN:Maya Lin",
      "ORG:Pine Street Studio;Ceramics",
      "TITLE:Lead Ceramicist",
      "TEL;TYPE=CELL,VOICE:+1 (303) 555-0142",
      "TEL;TYPE=WORK,VOICE:+1 303-555-0198",
      "item1.TEL:+1 303-555-0177",
      "item1.X-ABLabel:_$!<Studio>!$_",
      "EMAIL;TYPE=INTERNET,PREF:Maya@Example.Test",
      "EMAIL;TYPE=WORK:maya.studio@example.test",
      "ADR;TYPE=HOME:;;412 Pine St;Boulder;CO;80302;USA",
      "BDAY:19911202",
      "URL:https://mayastudio.example",
      "CATEGORIES:Close friends,Climbing",
      "NOTE;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:Met at the pottery=20",
      " open house=0ALikes oolong tea\\, especially roasted.",
      `PHOTO;ENCODING=b;TYPE=PNG:${TINY_PNG_B64.slice(0, 40)}`,
      ` ${TINY_PNG_B64.slice(40)}`,
      "END:VCARD",
    ].join("\r\n");

    const parsed = api.parseVCard(vcf);
    expect(parsed).toHaveLength(1);
    const c = parsed[0];
    expect(c.name).toBe("Maya Lin");
    expect(c.summary).toBe("Lead Ceramicist, Pine Street Studio · Ceramics");
    expect(c.phones).toEqual([
      "mobile: +1 (303) 555-0142",
      "work: +1 303-555-0198",
      "studio: +1 303-555-0177",
    ]);
    expect(c.emails).toEqual(["maya@example.test", "maya.studio@example.test"]);
    expect(c.address).toBe("412 Pine St\nBoulder, CO 80302\nUSA");
    expect(c.birthday).toBe("1991-12-02");
    expect(c.links).toEqual(["https://mayastudio.example"]);
    expect(c.groups).toEqual(["Close friends", "Climbing"]);
    expect(c.note).toBe("Met at the pottery open house\nLikes oolong tea, especially roasted.");
    expect(c.photo).not.toBeNull();
    expect(c.photo!.mimeType).toBe("image/png");
    expect(c.photo!.bytes.length).toBeGreaterThan(20);
  });

  it("parses a vCard 4.0 export with data URI photo, tel: URI, yearless birthday, and multiple cards", () => {
    const vcf = [
      "BEGIN:VCARD",
      "VERSION:4.0",
      "FN:Devon Park",
      "TEL;VALUE=uri;TYPE=\"work,voice\":tel:+1-415-555-0123",
      "TEL;TYPE=home:+1-415-555-0199",
      "TEL;TYPE=cell:415-555-0123", // duplicate of first number (10 vs 11 digits) -> deduplicated
      "EMAIL:devon@example.test",
      "BDAY:--0314",
      `PHOTO:data:image/jpeg;base64,${TINY_JPG_B64}`,
      "CATEGORIES:Collaborators,Sound",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:4.0",
      "N:Okafor;Nadia;;;",
      "BDAY;X-APPLE-OMIT-YEAR=1604:1604-07-19",
      "TEL:+44 20 7946 0958",
      "PHOTO:https://remote.example/avatar.jpg", // remote URLs ignored safely (no network)
      "END:VCARD",
    ].join("\n");

    const parsed = api.parseVCard(vcf);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].name).toBe("Devon Park");
    expect(parsed[0].phones).toEqual(["work: +1-415-555-0123", "home: +1-415-555-0199"]);
    expect(parsed[0].birthday).toBe("--03-14");
    expect(parsed[0].photo?.mimeType).toBe("image/jpeg");
    expect(Array.from(parsed[0].photo!.bytes)).toEqual(Array.from(TINY_JPG_BYTES));

    expect(parsed[1].name).toBe("Nadia Okafor");
    expect(parsed[1].birthday).toBe("--07-19");
    expect(parsed[1].phones).toEqual(["+44 20 7946 0958"]);
    expect(parsed[1].photo).toBeNull();
  });
});

describe("People vCard matching & additive merge (email → phone → name, never duplicating)", () => {
  const existing: PersonRecord[] = [
    {
      id: "p1",
      path: "People/Maya Lin",
      updatedAt: "2026-11-20T10:00:00Z",
      fields: {
        relation: "friend",
        status: "active",
        summary: "Ceramicist in Boulder",
        email: "maya@example.test",
        phones: ["mobile: +1 303-555-0142"],
        tags: ["boulder"],
        groups: ["Close friends"],
        ways_of_working: ["Voice notes"],
        source: "Pottery studio",
      },
      body: "## Memories and moments\n\nHiked Green Mountain.\n",
    },
    {
      id: "p2",
      path: "People/Sam Rivera",
      updatedAt: "2026-11-18T10:00:00Z",
      fields: {
        relation: "collaborator",
        status: "active",
        email: "sam@example.test",
        emails: ["sam.alt@example.test"],
        phones: ["work: +1 (415) 555-0188"],
      },
      body: "",
    },
  ];

  it("matches by email first (including secondary emails), then phone (normalized digits), then name", () => {
    // Email match beats a different name and phone
    const byEmail = matchVCardContact(
      { name: "Sam R.", emails: ["SAM.ALT@example.test"], phones: ["+1 999-555-0000"], address: "", birthday: "", links: [], groups: [], tags: [], summary: "", note: "", photo: null },
      existing,
    );
    expect(byEmail?.person.id).toBe("p2");
    expect(byEmail?.by).toBe("email");

    // Phone match works across formatting and leading US country code (1)
    const byPhone = matchVCardContact(
      { name: "M. Lin", emails: ["new@example.test"], phones: ["303.555.0142"], address: "", birthday: "", links: [], groups: [], tags: [], summary: "", note: "", photo: null },
      existing,
    );
    expect(byPhone?.person.id).toBe("p1");
    expect(byPhone?.by).toBe("phone");

    // Name match (case & whitespace insensitive) when email and phone don't match
    const byName = matchVCardContact(
      { name: "  maya   lin ", emails: [], phones: [], address: "", birthday: "", links: [], groups: [], tags: [], summary: "", note: "", photo: null },
      existing,
    );
    expect(byName?.person.id).toBe("p1");
    expect(byName?.by).toBe("name");

    // Unmatched contact returns null
    const none = matchVCardContact(
      { name: "Tessa Cho", emails: ["tessa@example.test"], phones: ["+1 212-555-0100"], address: "", birthday: "", links: [], groups: [], tags: [], summary: "", note: "", photo: null },
      existing,
    );
    expect(none).toBeNull();
  });

  it("merges additively without dropping or overwriting existing person fields", () => {
    const incoming: VCardContact = {
      name: "Maya Lin",
      emails: ["maya@example.test", "maya.work@example.test"],
      phones: ["mobile: 303-555-0142", "work: +1 303-555-0198"],
      address: "412 Pine St\nBoulder, CO",
      birthday: "1991-12-02",
      links: ["https://mayastudio.example"],
      groups: ["Close friends", "Climbing"],
      tags: ["ceramics"],
      summary: "Should not overwrite existing summary",
      note: "Prefers morning coffee.",
      photo: { mimeType: "image/jpeg", bytes: TINY_JPG_BYTES },
    };

    const merged = api.mergeVCardIntoPerson(existing[0], incoming);
    expect(merged.changed).toBe(true);
    // Existing primary email, summary, relation, status, ways_of_working, source are untouched
    expect(merged.fieldsPatch.email).toBeUndefined();
    expect(merged.fieldsPatch.summary).toBeUndefined();
    expect(merged.fieldsPatch.relation).toBeUndefined();
    // New secondary email & phone added without duplicating existing ones
    expect(merged.fieldsPatch.emails).toEqual(["maya.work@example.test"]);
    expect(merged.fieldsPatch.phones).toEqual(["mobile: +1 303-555-0142", "work: +1 303-555-0198"]);
    expect(merged.fieldsPatch.address).toBe("412 Pine St\nBoulder, CO");
    expect(merged.fieldsPatch.birthday).toBe("1991-12-02");
    expect(merged.fieldsPatch.links).toEqual(["https://mayastudio.example"]);
    expect(merged.fieldsPatch.groups).toEqual(["Close friends", "Climbing"]);
    expect(merged.fieldsPatch.tags).toEqual(["boulder", "ceramics"]);
    expect(merged.nextBody).toContain("Hiked Green Mountain.");
    expect(merged.nextBody).toContain("Prefers morning coffee.");
    expect(merged.attachPhoto?.mimeType).toBe("image/jpeg");

    // Re-importing the exact same data produces changed: false
    const alreadyMerged: PersonRecord = {
      ...existing[0],
      fields: { ...existing[0].fields, ...merged.fieldsPatch, photo: "2026-11-23/maya.jpg" },
      body: merged.nextBody,
    };
    const second = api.mergeVCardIntoPerson(alreadyMerged, incoming);
    expect(second.changed).toBe(false);
  });
});

describe("People vCard export round-trip", () => {
  it("exports people with multiple numbers, emails, address, birthday, groups, tags and photo, and parses back cleanly", () => {
    const people: PersonRecord[] = [
      {
        id: "p1",
        path: "People/Maya Lin",
        updatedAt: "2026-11-23T09:00:00Z",
        fields: {
          relation: "friend",
          summary: "Ceramicist and trail runner",
          email: "maya@example.test",
          emails: ["studio@example.test"],
          phones: ["mobile: +1 303-555-0142", "work: +1 303-555-0198"],
          address: "412 Pine St\nBoulder, CO 80302",
          birthday: "1991-12-02",
          links: ["https://mayastudio.example"],
          groups: ["Close friends", "Climbing"],
          tags: ["boulder", "ceramics"],
          favorite: true,
        },
      },
    ];
    const photos = new Map<string, VCardPhoto>([["p1", { mimeType: "image/jpeg", bytes: TINY_JPG_BYTES }]]);
    const vcf = api.exportVCard(people, photos);

    expect(vcf).toContain("BEGIN:VCARD\r\nVERSION:4.0\r\n");
    expect(vcf).toContain("FN:Maya Lin\r\n");
    expect(vcf).toContain("N:Lin;Maya;;;\r\n");
    expect(vcf).toContain("TEL;TYPE=cell:+1 303-555-0142\r\n");
    expect(vcf).toContain("TEL;TYPE=work:+1 303-555-0198\r\n");
    expect(vcf).toContain("BDAY:19911202\r\n");
    expect(vcf).toContain("CATEGORIES:Close friends,Climbing\r\n");
    expect(vcf).toContain("X-PARACHUTE-TAGS:boulder,ceramics\r\n");
    expect(vcf).toContain(`PHOTO:data:image/jpeg;base64,${TINY_JPG_B64}`);

    const roundTripped = api.parseVCard(vcf);
    expect(roundTripped).toHaveLength(1);
    expect(roundTripped[0].name).toBe("Maya Lin");
    expect(roundTripped[0].emails).toEqual(["maya@example.test", "studio@example.test"]);
    expect(roundTripped[0].phones).toEqual(["mobile: +1 303-555-0142", "work: +1 303-555-0198"]);
    expect(roundTripped[0].birthday).toBe("1991-12-02");
    expect(roundTripped[0].groups).toEqual(["Close friends", "Climbing"]);
    expect(roundTripped[0].tags).toEqual(["boulder", "ceramics"]);
    expect(roundTripped[0].links).toEqual(["https://mayastudio.example"]);
    expect(Array.from(roundTripped[0].photo!.bytes)).toEqual(Array.from(TINY_JPG_BYTES));
  });
});

describe("Birthdays coming up, Reconnect, and Search/Filter", () => {
  const people: PersonRecord[] = [
    {
      id: "p1",
      path: "People/Maya Lin",
      updatedAt: "2026-11-20T00:00:00Z",
      fields: { relation: "friend", status: "active", birthday: "1991-11-25", groups: ["Close friends"], tags: ["boulder"], phones: ["+1 303-555-0142"] },
      links: [{ sourceId: "m1", targetId: "p1", relationship: "mentions", sourceNote: { id: "m1", path: "Meetings/2026-11-18 Coffee", updatedAt: "2026-11-18T15:00:00Z" } }],
    },
    {
      id: "p2",
      path: "People/Devon Park",
      updatedAt: "2026-10-01T00:00:00Z",
      fields: { relation: "collaborator", status: "active", birthday: "--01-03", groups: ["Techne"], tags: ["audio"] },
      links: [{ sourceId: "j1", targetId: "p2", relationship: "mentions", sourceNote: { id: "j1", path: "Journal/2026/08-10/09-00", updatedAt: "2026-08-10T09:00:00Z" } }],
    },
    {
      id: "p3",
      path: "People/Nadia Okafor",
      updatedAt: "2026-09-01T00:00:00Z",
      fields: { relation: "family", status: "past", birthday: "1988-02-29" },
      links: [],
    },
    {
      id: "p4",
      path: "People/Leo Vance",
      updatedAt: "2026-09-01T00:00:00Z",
      fields: { relation: "influence", status: "active" },
      links: [],
    },
  ];

  it("computes upcoming birthdays across year boundaries and leap days", () => {
    const soon = api.upcomingBirthdays(people, "2026-11-23", 60);
    expect(soon.map((b) => [b.name, b.daysUntil, b.nextDate, b.turning])).toEqual([
      ["Maya Lin", 2, "2026-11-25", 35],
      ["Devon Park", 41, "2027-01-03", null],
    ]);

    // Leap-day birthday (1988-02-29) falls on 2027-02-28 in a non-leap year
    const feb = api.upcomingBirthdays(people, "2027-02-20", 15);
    expect(feb).toEqual([
      expect.objectContaining({ name: "Nadia Okafor", nextDate: "2027-02-28", daysUntil: 8, turning: 39 }),
    ]);
  });

  it("identifies people you haven't talked with in a while from newest linked note", () => {
    const rec = api.reconnectList(people, "2026-11-23", { staleDays: 30, includePast: false });
    // Maya had a meeting 5 days ago -> not stale; Nadia is status=past -> excluded by default
    expect(rec.stale.map((x) => x.name)).toEqual(["Devon Park"]);
    expect(rec.stale[0].daysSince).toBeGreaterThan(100);
    expect(rec.stale[0].lastTitle).toBe("2026 / 08-10 / 09-00");
    expect(rec.unlinked.map((x) => x.name)).toEqual(["Leo Vance"]);

    const withPast = api.reconnectList(people, "2026-11-23", { staleDays: 30, includePast: true });
    expect(withPast.unlinked.map((x) => x.name)).toEqual(["Leo Vance", "Nadia Okafor"]);
  });

  it("filters by search query (including phone digits), relation, group, and tag", () => {
    expect(api.filterPeople(people, { query: "5550142", relation: "", group: "", tag: "" }).map((p) => p.id)).toEqual(["p1"]);
    expect(api.filterPeople(people, { query: "", relation: "collaborator", group: "", tag: "" }).map((p) => p.id)).toEqual(["p2"]);
    expect(api.filterPeople(people, { query: "", relation: "", group: "Techne", tag: "" }).map((p) => p.id)).toEqual(["p2"]);
    expect(api.filterPeople(people, { query: "", relation: "", group: "", tag: "boulder" }).map((p) => p.id)).toEqual(["p1"]);
    expect(api.initialsOf("Maya Lin")).toBe("ML");
    expect(api.letterOf("Maya Lin")).toBe("M");
    expect(api.letterOf("123 Club")).toBe("#");
  });

  it("applets/people.tsx type-checks cleanly against applets/parachute.d.ts", () => {
    const root = process.cwd();
    const program = ts.createProgram(
      [join(root, "applets", "parachute.d.ts"), join(root, "applets", "people.tsx")],
      {
        strict: true, noEmit: true, skipLibCheck: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
        types: [], typeRoots: [join(root, "node_modules", "@types")],
      },
    );
    const said = ts.getPreEmitDiagnostics(program).map((d) => `${d.file?.fileName.replace(root, "") ?? ""}:${d.start ?? 0}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
    expect(said).toEqual([]);
  }, 30_000);
});

describe("People vCard edge cases from review", () => {
  it("joins vCard 2.1 quoted-printable soft line breaks and keeps emoji whole", () => {
    const vcf = [
      "BEGIN:VCARD",
      "VERSION:2.1",
      "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ortega;Ana =F0=9F=8C=BB;;;",
      "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ana Ortega =",
      "=F0=9F=8C=BB",
      "TEL;CELL:+1 720-555-0110",
      "NOTE;ENCODING=QUOTED-PRINTABLE:Met at the =",
      "pottery open house: brought figs",
      "END:VCARD",
    ].join("\r\n");
    const [card] = api.parseVCard(vcf);
    expect(card.name).toBe("Ana Ortega 🌻");
    expect(card.note).toBe("Met at the pottery open house: brought figs");
    expect(card.phones).toEqual(["mobile: +1 720-555-0110"]);

    // a raw (unencoded) emoji inside a quoted-printable value survives too
    const [raw] = api.parseVCard("BEGIN:VCARD\r\nVERSION:2.1\r\nFN;ENCODING=QUOTED-PRINTABLE:Bo 🌻 Reyes\r\nEND:VCARD\r\n");
    expect(raw.name).toBe("Bo 🌻 Reyes");
  });

  it("export then re-import changes nothing: the summary written as NOTE comes back as the summary", () => {
    const person: PersonRecord = {
      id: "p9", path: "People/Rosa Lind", updatedAt: "2026-11-01T00:00:00Z",
      fields: { summary: "Beekeeper on the north side", email: "rosa@example.test", phones: ["mobile: +1 720-555-0123"] },
      body: "## Memories and moments\n\nShared a honey harvest.\n",
    };
    const [card] = api.parseVCard(api.exportVCard([person]));
    const merged = api.mergeVCardIntoPerson(person, card);
    expect(merged.nextBody).toBeUndefined();
    expect(merged.changed).toBe(false);
    // into an empty vault, it becomes the summary, not body text
    expect(api.fieldsForNewVCard(card).summary).toBe("Beekeeper on the north side");
  });

  it("plans no body change for a list record, which comes without its body", () => {
    const listed: PersonRecord = { id: "p8", path: "People/Kai Moss", updatedAt: null, fields: { email: "kai@example.test" } };
    const [card] = api.parseVCard("BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Kai Moss\r\nEMAIL:kai@example.test\r\nNOTE:Climbs on Tuesdays\r\nEND:VCARD\r\n");
    expect(api.mergeVCardIntoPerson(listed, card).changed).toBe(false);
    expect(api.mergeVCardIntoPerson({ ...listed, body: "## Memories and moments\n\nClimbs on Tuesdays\n" }, card).changed).toBe(false);
    expect(api.mergeVCardIntoPerson({ ...listed, body: "" }, card).nextBody).toContain("Climbs on Tuesdays");
  });
});

describe("People second review round", () => {
  it("decodes quoted-printable in the card's CHARSET (Latin-1 from older phones)", () => {
    const [card] = api.parseVCard("BEGIN:VCARD\r\nVERSION:2.1\r\nFN;CHARSET=ISO-8859-1;ENCODING=QUOTED-PRINTABLE:J=F6rg M=FCller\r\nEND:VCARD\r\n");
    expect(card.name).toBe("Jörg Müller");
  });

  it("finds phones by digits only when the search is a number", () => {
    const people: PersonRecord[] = [
      { id: "a", path: "People/Ada Fox", updatedAt: null, fields: { phones: ["mobile: +1 303-555-0101"] } },
      { id: "b", path: "People/Bo Lee", updatedAt: null, fields: { address: "Suite 101, Pearl St" } },
    ];
    const names = (q: string) => api.filterPeople(people, { query: q, relation: "", group: "", tag: "" }).map((p) => p.path);
    expect(names("303 555")).toEqual(["People/Ada Fox"]);
    expect(names("Suite 101")).toEqual(["People/Bo Lee"]);
  });

  it("drops impossible birthdays instead of rolling them into the next month", () => {
    const people: PersonRecord[] = [
      { id: "a", path: "People/Ada Fox", updatedAt: null, fields: { birthday: "1990-02-30" } },
      { id: "b", path: "People/Bo Lee", updatedAt: null, fields: { birthday: "--02-29" } },
    ];
    expect(api.upcomingBirthdays(people, "2026-11-23", 366).map((b) => b.name)).toEqual(["Bo Lee"]);
  });
});

// Thousands of people (T-476 land): made-up records, a hub that pages and orders as Parachute's does
// (created_at or updated_at, ties by id; 50 at most a page), and records that change while the list reads.
describe("People at thousands of people", () => {
  const stamp = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString();
  const many = (n: number): PersonRecord[] => Array.from({ length: n }, (_, i) => ({
    id: `p${String(i).padStart(5, "0")}`,
    path: `People/Person ${i}`,
    createdAt: stamp(i),
    updatedAt: stamp(i),
    fields: { email: `person${i}@example.test`, phones: [`mobile: +1 303-555-${String(i).padStart(4, "0")}`] },
    body: `## Memories and moments\n\nMet person ${i}.\n`,
  }));
  const blank = (over: Partial<VCardContact>): VCardContact => ({
    name: "", phones: [], emails: [], address: "", birthday: "", links: [], groups: [], tags: [], summary: "", note: "", photo: null, ...over,
  });

  /** A hub over `rows`; `between(page)` runs after each page is handed back (an edit, a delete, a new record). */
  function hub(rows: PersonRecord[], between: (page: number) => void = () => {}, oldHub = false) {
    let pages = 0;
    const query = async (q: Record<string, unknown>) => {
      if (oldHub && q.orderBy === "created_at") throw Object.assign(new Error("bad_params"), { status: 400 });
      const key = q.orderBy === "created_at" ? "createdAt" : "updatedAt";
      const dir = q.orderBy === undefined ? "desc" : q.sort;
      const sorted = [...rows].sort((a, b) => {
        const c = String(a[key] ?? "").localeCompare(String(b[key] ?? "")) || a.id.localeCompare(b.id);
        return dir === "desc" ? -c : c;
      });
      const offset = Number(q.offset ?? 0);
      // the app pages no further than an offset of 5,000
      if (offset > 5000) throw Object.assign(new Error("bad_params"), { status: 400 });
      const page = sorted.slice(offset, offset + Math.min(Number(q.limit ?? 50), 50)).map((r) => ({ ...r }));
      between(pages++);
      return page;
    };
    return { query, pages: () => pages };
  }

  it("lists everyone once, in their newest version, while records change and arrive during the read", async () => {
    const rows = many(3000);
    let clock = 10_000;
    const { query } = hub(rows, (page) => {
      if (page === 3) {
        // already read, then changed; and one not read yet, changed
        rows[10] = { ...rows[10], updatedAt: stamp(clock++), fields: { ...rows[10].fields, summary: "changed" } };
        rows[2500] = { ...rows[2500], updatedAt: stamp(clock++) };
      }
      if (page === 7) rows.push({ id: "znew", path: "People/New Person", createdAt: stamp(clock), updatedAt: stamp(clock++) });
    });
    const { rows: got, capped } = await api.readFolder(query, { pathPrefix: "People/", includeFields: true });
    expect(capped).toBe(false);
    const ids = got.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    // every record there now, none missed by one that changed while it read (a delete behind it: the app's to go on
    // past, src/applet/vault.test.ts)
    expect(new Set(ids)).toEqual(new Set(rows.map((r) => r.id)));
    expect(got.find((r) => r.id === "p00010")?.fields?.summary).toBe("changed");
  });

  it("reads a hub that can't order by when a record was made newest-changed first, and one changed meanwhile comes in", async () => {
    const rows = many(120);
    // the oldest-changed, not read yet, changed while it reads: it jumps ahead of where the read is
    const { query } = hub(rows, (page) => { if (page === 1) rows[0] = { ...rows[0], updatedAt: stamp(99_999) }; }, true);
    const { rows: got } = await api.readFolder(query, { pathPrefix: "People/" });
    expect(got.map((r) => r.id).sort()).toEqual(rows.map((r) => r.id).sort());
  });

  it("past the furthest offset the app pages to, lists what it has and says there are more", async () => {
    const { query } = hub(many(5100));
    const { rows, capped } = await api.readFolder(query, { pathPrefix: "People/" });
    expect(capped).toBe(true);
    expect(rows.length).toBeGreaterThanOrEqual(5050);
    expect((await api.readFolder(hub(many(5049)).query, { pathPrefix: "People/" })).capped).toBe(false);
  });

  it("reads bodies only for the people a card's note merges into", async () => {
    const people = many(3000).map(({ body: _b, ...p }) => p);
    let one = 0, all = 0;
    const full = many(3000);
    const readOne = async (id: string) => { one++; return full.find((p) => p.id === id) ?? null; };
    const readAll = async () => { all++; return full; };
    const cards = [
      blank({ name: "Person 7", emails: ["person7@example.test"], note: "Plays cello" }),
      blank({ name: "Person 2999", phones: ["+1 303 555 2999"], note: "Met person 2999." }),
      blank({ name: "Someone New", note: "New" }),
      blank({ name: "Person 12", emails: ["person12@example.test"] }),
    ];
    const got = await api.withBodiesForCards(cards, people, readOne, readAll);
    expect([one, all]).toEqual([2, 0]);
    expect(got.find((p) => p.id === "p00007")?.body).toContain("Met person 7.");
    expect(got.find((p) => p.id === "p00012")?.body).toBeUndefined();
    // the preview's answer is then true: the note already there is "Same"; the other merges
    const index = api.peopleIndex(got);
    expect(api.mergeVCardIntoPerson(index.match(cards[1])!.person, cards[1]).changed).toBe(false);
    expect(api.mergeVCardIntoPerson(index.match(cards[0])!.person, cards[0]).changed).toBe(true);

    // a phone's whole address book, every card with a note: the folder in pages, not one read each
    one = 0; all = 0;
    const every = people.map((_, i) => blank({ name: `Person ${i}`, emails: [`person${i}@example.test`], note: "x" }));
    await api.withBodiesForCards(every, people, readOne, readAll);
    expect([one, all]).toEqual([0, 1]);

    // no card brings a note: nothing is read
    one = 0; all = 0;
    await api.withBodiesForCards([cards[3]], people, readOne, readAll);
    expect([one, all]).toEqual([0, 0]);
  });

  it("a merge adds to a list as the record holds it: numbers, labelled objects and near-duplicates an AI wrote stay", () => {
    const phones = [3035550142, "home: +1 303-555-0199", "work: 303 555 0199", { type: "cell", number: "303-555-0100", ext: "7" }];
    const person: PersonRecord = { id: "p", path: "People/Ann Lee", updatedAt: null, fields: { phones, groups: ["Book club", "book club"], email: "ann@example.test" } };
    const merged = api.mergeVCardIntoPerson(person, blank({ name: "Ann Lee", phones: ["+1 720 555 0111", "(303) 555-0142"], groups: ["Climbing"], emails: ["ann.lee@example.test"] }));
    expect(merged.fieldsPatch.phones).toEqual([...phones, "+1 720 555 0111"]);
    expect(merged.fieldsPatch.groups).toEqual(["Book club", "book club", "Climbing"]);
    expect(merged.fieldsPatch.emails).toEqual(["ann.lee@example.test"]);
    // and the number written as a number is read as one: matched, shown
    expect(api.readPersonFields(person.fields).phones).toContain("3035550142");
  });

  it("a merge never replaces a single value the record holds in a shape People can't read", () => {
    const fields = { address: { street: "412 Pine St", city: "Boulder" }, birthday: { month: 3, day: 14 }, email: ["ann@example.test", "ann@work.example"] };
    const merged = api.mergeVCardIntoPerson({ id: "p", path: "People/Ann Lee", updatedAt: null, fields }, blank({ name: "Ann Lee", address: "1 Elm St", birthday: "1990-03-14", emails: ["ann.lee@example.test"] }));
    expect(merged.fieldsPatch.address).toBeUndefined();
    expect(merged.fieldsPatch.birthday).toBeUndefined();
    expect(merged.fieldsPatch.email).toBeUndefined();
    expect(merged.fieldsPatch.emails).toEqual(["ann.lee@example.test"]);
    // an empty one is filled
    expect(api.mergeVCardIntoPerson({ id: "q", path: "People/Bo Lee", updatedAt: null, fields: { address: "" } }, blank({ name: "Bo Lee", address: "1 Elm St" })).fieldsPatch.address).toBe("1 Elm St");
  });

  it("never lets a link carry a second card: one with a newline is dropped on import and on export", () => {
    const [card] = api.parseVCard("BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ann Lee\r\nURL:https://ann.example\\nEND:VCARD\\nBEGIN:VCARD\\nFN:Mallory\r\nURL:https://ann.example/ok\r\nEND:VCARD\r\n");
    expect(card.links).toEqual(["https://ann.example/ok"]);
    // written by an AI straight into the field
    const out = api.exportVCard([{ id: "a", path: "People/Ann Lee", updatedAt: null, fields: { links: ["https://ann.example\nEND:VCARD\nBEGIN:VCARD\nFN:Mallory", "https://ann.example/ok"] } }]);
    expect(api.parseVCard(out).map((c) => c.name)).toEqual(["Ann Lee"]);
    expect(out).toContain("URL:https://ann.example/ok");
  });

  it("a person gone since the list was read leaves the preview standing", async () => {
    const people = many(100).map(({ body: _b, ...p }) => p);
    const got = await api.withBodiesForCards([blank({ emails: ["person3@example.test"], note: "x" })], people, async () => { throw new Error("gone"); }, async () => []);
    expect(got).toHaveLength(100);
  });

  it("matches as a scan of the list would: email, then phone, then name, the first person holding the key", () => {
    const people: PersonRecord[] = [
      { id: "a", path: "People/Ada Fox", updatedAt: null, fields: { phones: ["+1 303-555-0101"] } },
      { id: "b", path: "People/Bo Lee", updatedAt: null, fields: { email: "shared@example.test", phones: ["+1 303-555-0101"] } },
      { id: "c", path: "People/Ada Fox", updatedAt: null, fields: { emails: ["shared@example.test"] } },
    ];
    const index = api.peopleIndex(people);
    expect(index.match(blank({ name: "Ada Fox", phones: ["303 555 0101"], emails: ["shared@example.test"] }))).toMatchObject({ person: { id: "b" }, by: "email" });
    expect(index.match(blank({ name: "Ada Fox", phones: ["(303) 555-0101"] }))).toMatchObject({ person: { id: "a" }, by: "phone" });
    expect(index.match(blank({ name: "ada fox" }))).toMatchObject({ person: { id: "a" }, by: "name" });
    // a merge adds a key to an earlier person: it is theirs now, as a scan would find it
    index.put({ ...people[0], fields: { ...people[0].fields, email: "shared@example.test" } });
    expect(index.match(blank({ emails: ["shared@example.test"] }))?.person.id).toBe("a");
    // a new person from the same file is found by the next card, never made twice
    index.put({ id: "pending:0", path: "People/Cy Moss", updatedAt: null, fields: { email: "cy@example.test" } });
    expect(index.match(blank({ name: "Cy M", emails: ["CY@example.test"] }))?.person.id).toBe("pending:0");
  });
});

describe("People round 2: last connection, keep in touch, timeline (T-476)", () => {
  const meeting = (id: string, path: string, extra: Record<string, unknown> = {}) => ({ id, path, ...extra });
  const linkFrom = (personId: string, note: { id: string; path: string; [k: string]: unknown }, relationship = "mentions") =>
    ({ sourceId: note.id, targetId: personId, relationship, sourceNote: note as never });

  const rosa: PersonRecord = {
    id: "r1",
    path: "People/Rosa Quintero",
    createdAt: "2025-01-05T10:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    fields: { keep_in_touch: "every month", how_we_met: "Lyons clay fair", met: "2024-05-18", talked: ["2026-10-02: call about the bylaws"] },
    links: [
      // a meeting long ago, tidied last week: its day is its own date, not the edit
      linkFrom("r1", meeting("m1", "Meetings/Kiln open studio", { fields: { date: "2026-03-01" }, updatedAt: "2026-11-20T09:00:00Z", createdAt: "2026-03-04T18:00:00Z" })),
      // a note with no day of its own: the day it was made, not its last edit
      linkFrom("r1", meeting("n1", "Notes/Glaze recipes", { createdAt: "2026-02-01T12:00:00Z", updatedAt: "2026-11-22T12:00:00Z" })),
      linkFrom("r1", meeting("j1", "Journal/2026-09-14", { createdAt: "2026-09-14T21:00:00Z", updatedAt: "2026-11-21T09:00:00Z" })),
      // another person's card that links her is not contact
      linkFrom("r1", meeting("p9", "People/Sam Hale", { createdAt: "2026-11-22T00:00:00Z", updatedAt: "2026-11-22T00:00:00Z" }), "spouse"),
    ],
  };

  it("dates a linked note by its own day, never by its last edit, and ignores other people's cards", () => {
    const noTalks: PersonRecord = { ...rosa, fields: {} };
    expect(api.lastConnection(noTalks)).toEqual({ date: "2026-09-14", title: "2026-09-14", kind: "Journal", id: "j1" });
    // a talk newer than every note wins
    expect(api.lastConnection(rosa)).toEqual(expect.objectContaining({ date: "2026-10-02", kind: "Talked", title: "call about the bylaws" }));
    expect(api.lastConnection({ id: "x", path: "People/X", updatedAt: null, fields: {}, links: [] })).toBeNull();
  });

  it("keeps a talked log newest first, once each, skipping entries with no real day", () => {
    const next = api.withTalk({ talked: ["2026-10-02: call", "2026-11-31", "not a day"] }, "2026-11-20", "  coffee   at the Kiln ");
    expect(next[0]).toBe("2026-11-20: coffee at the Kiln");
    expect(api.withTalk({ talked: next }, "2026-11-20", "coffee at the Kiln")).toEqual(next);
    expect(api.talksOf({ talked: next }).map((t) => [t.date, t.what])).toEqual([["2026-11-20", "coffee at the Kiln"], ["2026-10-02", "call"]]);
    expect(api.withTalk({}, "2026-11-20", "")).toEqual(["2026-11-20"]);
  });

  it("reads a cadence as written: the picker's words, common words, or a number of days", () => {
    expect(api.cadenceDays("every month")).toBe(30);
    expect(api.cadenceDays("Quarterly")).toBe(91);
    expect(api.cadenceDays(45)).toBe(45);
    expect(api.cadenceDays("10 days")).toBe(10);
    expect([api.cadenceDays(""), api.cadenceDays("sometimes"), api.cadenceDays(0), api.cadenceDays(null)]).toEqual([null, null, null, null]);
  });

  it("lists who is due (never in touch counts as due) and who is coming up, earliest first; past people rest", () => {
    const p = (id: string, fields: Record<string, unknown>): PersonRecord => ({ id, path: `People/${id}`, updatedAt: null, fields, links: [] });
    const people = [
      rosa, // last 2026-10-02 + 30 → due 2026-11-01: 22 days over on 11-23
      p("Ben", { keep_in_touch: "every week", talked: ["2026-11-18"] }), // due 11-25: in 2 days
      p("Cleo", { keep_in_touch: "every 2 weeks" }), // never: due
      p("Dara", { keep_in_touch: "every year", talked: ["2026-06-01"] }), // not for months
      p("Eli", { keep_in_touch: "every week", status: "past" }), // past: not listed
      p("Fay", { talked: ["2025-01-01"] }), // no cadence: not here
      p("Gus", { keep_in_touch: "every week", talked: ["2026-11-16"] }), // due exactly today
    ];
    const k = api.keepInTouch(people, "2026-11-23");
    expect(k.due.map((x) => [x.name, x.daysLeft])).toEqual([["Cleo", null], ["Rosa Quintero", -22], ["Gus", 0]]);
    expect(k.soon.map((x) => [x.name, x.daysLeft])).toEqual([["Ben", 2]]);
    // the rest-of-everyone list leaves out those with a cadence: they are above
    const rest = api.reconnectList(people, "2026-11-23", { staleDays: 30 });
    expect([...rest.stale, ...rest.unlinked].map((x) => x.name)).toEqual(["Fay"]);
  });

  it("filters by when you were last in touch and sorts the most recent first, no connection last", () => {
    const p = (id: string, talked?: string): PersonRecord => ({ id, path: `People/${id}`, updatedAt: null, fields: talked ? { talked: [talked] } : {}, links: [] });
    const people = [p("Ana", "2026-06-01"), p("Bo"), p("Cy", "2026-11-22"), p("Di", "2026-11-01"), p("Ed")];
    const opts = { query: "", relation: "", group: "", tag: "", todayYmd: "2026-11-23" };
    expect(api.filterPeople(people, { ...opts, sort: "recent" }).map((x) => x.id)).toEqual(["Cy", "Di", "Ana", "Bo", "Ed"]);
    expect(api.filterPeople(people, { ...opts, since: "week" }).map((x) => x.id)).toEqual(["Cy"]);
    expect(api.filterPeople(people, { ...opts, since: "month" }).map((x) => x.id)).toEqual(["Cy", "Di"]);
    expect(api.filterPeople(people, { ...opts, since: "older" }).map((x) => x.id)).toEqual(["Ana"]);
    expect(api.filterPeople(people, { ...opts, since: "never" }).map((x) => x.id)).toEqual(["Bo", "Ed"]);
    expect(api.filterPeople(people, opts).map((x) => x.id)).toEqual(["Ana", "Bo", "Cy", "Di", "Ed"]);
  });

  it("draws a timeline newest first: talks, meetings, journal entries and notes, how you met; not when the card was made", () => {
    const t = api.timelineOf(rosa);
    expect(t.map((m) => [m.date, m.kind, m.title])).toEqual([
      ["2026-10-02", "Talked", "call about the bylaws"],
      ["2026-09-14", "Journal", "2026-09-14"],
      ["2026-03-01", "Meeting", "Kiln open studio"],
      ["2026-02-01", "Note", "Glaze recipes"],
      ["2024-05-18", "Met", "Lyons clay fair"],
    ]);
    expect(t.some((m) => m.title.includes("Sam Hale") || m.kind === "Added")).toBe(false);
  });
});

describe("People round 2, review fixes (T-476)", () => {
  const P = (id: string, fields: Record<string, unknown>, links: PersonRecord["links"] = []): PersonRecord => ({ id, path: `People/${id}`, updatedAt: null, fields, links });
  const from = (personId: string, id: string, path: string, extra: Record<string, unknown> = {}) =>
    ({ sourceId: id, targetId: personId, relationship: "mentions", sourceNote: { id, path, ...extra } as never });

  it("a note or talk dated after today isn't contact yet: the last one up to today counts", () => {
    const rosa = P("Rosa", { keep_in_touch: "every month", talked: ["2026-12-25: planned dinner", "2026-10-01"] }, [
      from("Rosa", "m9", "Meetings/2026-12-01 Next week's studio day"),
      from("Rosa", "m1", "Meetings/2026-10-15 Studio day"),
    ]);
    expect(api.lastConnection(rosa, "2026-11-23")).toEqual(expect.objectContaining({ date: "2026-10-15", kind: "Meeting" }));
    expect(api.keepInTouch([rosa], "2026-11-23").due.map((x) => x.daysLeft)).toEqual([-9]);
  });

  it("only meetings, journal entries, notes and talks are contact: an organization's card that lists them isn't", () => {
    const ben = P("Ben", {}, [from("Ben", "o1", "Organizations/Kiln Collective", { createdAt: "2026-11-23T10:00:00Z" })]);
    expect(api.lastConnection(ben, "2026-11-23")).toBeNull();
    // it still shows on the timeline
    expect(api.timelineOf(ben).map((m) => m.kind)).toEqual(["Organization"]);
  });

  it("a date field holding a UTC time is read as the day it was here, through the kit", () => {
    const cleo = P("Cleo", {}, [from("Cleo", "m2", "Meetings/Evening call", { fields: { start: "2026-11-11T01:00:00Z" } })]);
    // without the kit the helpers read the time's own (UTC) day
    expect(api.lastConnection(cleo, "2026-11-23")?.date).toBe("2026-11-11");
    // with the kit's clock in Denver (UTC-7), 01:00 UTC on the 11th was the evening of the 10th
    const denver = { stamp: (ms: number) => new Date(ms - 7 * 3_600_000).toISOString().replace("T", " ").slice(0, 16) };
    const there = new Function("when", `${code}; return { lastConnection };`)(denver) as { lastConnection: typeof api.lastConnection };
    expect(there.lastConnection(cleo, "2026-11-23")?.date).toBe("2026-11-10");
    expect(api.lastConnection(P("Dee", {}, [from("Dee", "m3", "Meetings/x", { fields: { date: "2026-11-02" } })]), "2026-11-23")?.date).toBe("2026-11-02");
  });

  it("past people with a cadence show with Include past instead of vanishing from both lists", () => {
    const eli = P("Eli", { keep_in_touch: "every week", status: "past" });
    expect(api.keepInTouch([eli], "2026-11-23").due).toEqual([]);
    expect(api.reconnectList([eli], "2026-11-23", { includePast: true }).unlinked.map((x) => x.name)).toEqual(["Eli"]);
  });

  it("someone you keep in touch with weekly isn't 'coming up' the day after you talk", () => {
    const ben = P("Ben", { keep_in_touch: "every week", talked: ["2026-11-22"] });
    expect(api.keepInTouch([ben], "2026-11-23").soon).toEqual([]);
    expect(api.keepInTouch([ben], "2026-11-26").soon.map((x) => x.daysLeft)).toEqual([3]);
  });

  it("a talk can be corrected or removed: the entry replaced, the rest kept", () => {
    const held = { talked: ["2026-11-20: tea", "2026-10-02: call, about the bylaws"] };
    expect(api.withTalk(held, "2026-11-19", "tea at the studio", "2026-11-20: tea")).toEqual(["2026-11-19: tea at the studio", "2026-10-02: call, about the bylaws"]);
    expect(api.withoutTalk(held, "2026-10-02: call, about the bylaws")).toEqual(["2026-11-20: tea"]);
  });
});

describe("People round 2, second review (T-476)", () => {
  it("reads when you met written as a bare year number (YAML `met: 2019`)", () => {
    const t = api.timelineOf({ id: "a", path: "People/A", updatedAt: null, fields: { met: 2019, how_we_met: "Climbing gym" }, links: [] });
    expect(t.map((m) => [m.date, m.kind, m.title])).toEqual([["2019", "Met", "Climbing gym"]]);
    expect(api.timelineOf({ id: "b", path: "People/B", updatedAt: null, fields: { met: 20.5 }, links: [] })).toEqual([]);
  });

  it("the last-in-touch filters don't overlap: 30 days ago is past 'this month', 91 is 'longer ago'", () => {
    const p = (id: string, talked: string): PersonRecord => ({ id, path: `People/${id}`, updatedAt: null, fields: { talked: [talked] }, links: [] });
    const people = [p("D30", "2026-10-24"), p("D29", "2026-10-25"), p("D91", "2026-08-24"), p("D6", "2026-11-17"), p("D7", "2026-11-16")];
    const opts = { query: "", relation: "", group: "", tag: "", todayYmd: "2026-11-23" };
    expect(api.filterPeople(people, { ...opts, since: "week" }).map((x) => x.id)).toEqual(["D6"]);
    expect(api.filterPeople(people, { ...opts, since: "month" }).map((x) => x.id)).toEqual(["D29", "D6", "D7"]);
    expect(api.filterPeople(people, { ...opts, since: "older" }).map((x) => x.id)).toEqual(["D91"]);
  });
});

describe("People round 2, third review (T-476)", () => {
  it("adding, correcting or removing a talk keeps entries People can't read, as they were written", () => {
    const held = { talked: [{ date: "2026-10-01", note: "coffee" }, "2026-09-01: lunch", "last spring", 7] };
    expect(api.withTalk(held, "2026-11-20", "call")).toEqual(["2026-11-20: call", "2026-09-01: lunch", { date: "2026-10-01", note: "coffee" }, "last spring", 7]);
    expect(api.withoutTalk(held, "2026-09-01: lunch")).toEqual([{ date: "2026-10-01", note: "coffee" }, "last spring", 7]);
    expect(api.withTalk(held, "2026-09-02", "lunch", "2026-09-01: lunch")).toEqual(["2026-09-02: lunch", { date: "2026-10-01", note: "coffee" }, "last spring", 7]);
  });
});

describe("People and the phone (T-476)", () => {
  it("reads an address whose lines an Android export sends as a list in the street part", () => {
    const vcf = ["BEGIN:VCARD", "VERSION:3.0", "FN:Maya Lin", "N:Lin;Maya;;;", "ADR;TYPE=home:;;412 Pine St,Boulder\\, CO 80302;;;;", "END:VCARD", ""].join("\r\n");
    expect(api.parseVCard(vcf)[0].address).toBe("412 Pine St\nBoulder, CO 80302");
  });
});

describe("People batch vCard import (T-566)", () => {
  const card = (over: Partial<VCardContact> & { name: string }): VCardContact => ({
    phones: [],
    emails: [],
    address: "",
    birthday: "",
    links: [],
    groups: [],
    tags: [],
    summary: "",
    note: "",
    photo: null,
    ...over,
  });

  function fakeVault(
    initial: PersonRecord[] = [],
    opts: { hasCreateRecords?: boolean; failPath?: string; failAttach?: boolean; oneByOneBatch?: boolean } = {},
  ) {
    const byId = new Map<string, PersonRecord>();
    const byPath = new Map<string, PersonRecord>();
    for (const p of initial) {
      const copy = { ...p, fields: p.fields ? { ...p.fields } : {} };
      byId.set(copy.id, copy);
      byPath.set(copy.path.toLowerCase(), copy);
    }
    let nextId = 1;
    let ver = 1;
    const calls = {
      createRecord: [] as { path: string; body: string; fields: Record<string, unknown> }[],
      createRecords: [] as { path: string; body: string; fields: Record<string, unknown> }[][],
      updateRecord: [] as { id: string; patch: Record<string, unknown> }[],
      attach: [] as { id: string; mimeType: string; bytesLen: number }[],
      queryRecords: [] as Record<string, unknown>[],
    };
    const makeRec = (rec: { path: string; body: string; fields: Record<string, unknown> }): PersonRecord => {
      if (opts.failPath && rec.path === opts.failPath) throw new Error(`bad record: ${rec.path}`);
      if (byPath.has(rec.path.toLowerCase())) throw Object.assign(new Error(`path conflict: ${rec.path}`), { status: 409 });
      const made: PersonRecord = {
        id: `new-${nextId++}`,
        path: rec.path,
        updatedAt: `2026-12-02T00:00:${String(ver++).padStart(2, "0")}Z`,
        fields: { ...rec.fields },
        body: rec.body,
      };
      byId.set(made.id, made);
      byPath.set(made.path.toLowerCase(), made);
      return { ...made, fields: { ...made.fields } };
    };
    const v = {
      getRecord: async (id: string) => {
        const r = byId.get(id);
        return r ? { ...r, fields: { ...(r.fields ?? {}) } } : null;
      },
      createRecord: async (rec: { path: string; body: string; fields: Record<string, unknown> }) => {
        calls.createRecord.push(rec);
        return makeRec(rec);
      },
      ...(opts.hasCreateRecords !== false
        ? {
            createRecords: async (recs: { path: string; body: string; fields: Record<string, unknown> }[]) => {
              calls.createRecords.push(recs);
              // an older hub without batch POST: the shell writes them one by one, so a failure leaves the ones before it
              if (opts.oneByOneBatch) return recs.map((r) => makeRec(r));
              // All-or-none like core's batch POST: validate all before writing any
              const seen = new Set<string>();
              for (const r of recs) {
                if (opts.failPath && r.path === opts.failPath) throw new Error(`batch failed at ${r.path}`);
                const k = r.path.toLowerCase();
                if (byPath.has(k) || seen.has(k)) throw Object.assign(new Error(`path conflict: ${r.path}`), { status: 409 });
                seen.add(k);
              }
              return recs.map((r) => makeRec(r));
            },
          }
        : {}),
      updateRecord: async (id: string, patch: { if_updated_at: string; if_body_rev?: string; fields?: Record<string, unknown>; body?: string }) => {
        calls.updateRecord.push({ id, patch });
        const cur = byId.get(id);
        if (!cur) throw new Error("not found");
        const next: PersonRecord = {
          ...cur,
          updatedAt: `2026-12-02T00:00:${String(ver++).padStart(2, "0")}Z`,
          fields: { ...(cur.fields ?? {}), ...(patch.fields ?? {}) },
          body: patch.body ?? cur.body,
        };
        byId.set(id, next);
        byPath.set(next.path.toLowerCase(), next);
        return { ...next, fields: { ...next.fields } };
      },
      queryRecords: async (q: Record<string, unknown>) => {
        calls.queryRecords.push(q);
        const all = [...byPath.values()].filter((r) => r.path.startsWith(String(q.pathPrefix ?? "")));
        const offset = Number(q.offset ?? 0), limit = Number(q.limit ?? 50);
        return all.slice(offset, offset + limit).map((r) => ({ ...r, body: undefined, fields: { ...(r.fields ?? {}) } }));
      },
      attach: async (id: string, bytes: ArrayBuffer, mimeType: string) => {
        calls.attach.push({ id, mimeType, bytesLen: bytes.byteLength });
        if (opts.failAttach) throw new Error("upload failed");
        return { path: `/api/storage/2026-12-02/${id}.jpg` };
      },
    };
    return { v, byId, byPath, calls };
  }

  it("imports 65 new contacts using vault.createRecords in 1 batch call (and chunks >500 into batches of 500)", async () => {
    const cards65 = Array.from({ length: 65 }, (_, i) =>
      card({ name: `Contact ${String(i + 1).padStart(3, "0")}`, emails: [`c${i + 1}@example.test`] }),
    );
    const h65 = fakeVault();
    const res65 = await api.importVCardContacts(cards65, [], h65.v);
    expect(res65).toEqual({ createdCount: 65, mergedCount: 0, skippedCount: 0, failedCount: 0 });
    expect(h65.calls.createRecords).toHaveLength(1);
    expect(h65.calls.createRecords[0]).toHaveLength(65);
    expect(h65.calls.createRecord).toHaveLength(0);
    expect(h65.byId.size).toBe(65);

    const cards620 = Array.from({ length: 620 }, (_, i) =>
      card({ name: `Bulk ${String(i + 1).padStart(4, "0")}`, emails: [`b${i + 1}@example.test`] }),
    );
    const h620 = fakeVault();
    const res620 = await api.importVCardContacts(cards620, [], h620.v);
    expect(res620).toEqual({ createdCount: 620, mergedCount: 0, skippedCount: 0, failedCount: 0 });
    expect(h620.calls.createRecords.map((c) => c.length)).toEqual([500, 120]);
    expect(h620.calls.createRecord).toHaveLength(0);
  });

  it("merges intra-file duplicates cleanly into one record and preserves counts", async () => {
    const cards = [
      card({ name: "Alice Chen", emails: ["alice@example.test"], phones: ["mobile: +1 303-555-0101"] }),
      // Matches Alice by email, adds a second phone + group + photo
      card({ name: "Alice C.", emails: ["ALICE@example.test"], phones: ["work: +1 303-555-0102"], groups: ["Design"], photo: { mimeType: "image/jpeg", bytes: TINY_JPG_BYTES } }),
      // Transitive match by the phone added in entry 2, adds a note
      card({ name: "A. Chen", phones: ["303.555.0102"], note: "Met at the design workshop." }),
      // Exact duplicate of entry 1 (nothing new -> skipped)
      card({ name: "Alice Chen", emails: ["alice@example.test"] }),
      // Distinct new contact
      card({ name: "Bob Diaz", emails: ["bob@example.test"] }),
    ];
    const h = fakeVault();
    const res = await api.importVCardContacts(cards, [], h.v);
    expect(res).toEqual({ createdCount: 2, mergedCount: 2, skippedCount: 1, failedCount: 0 });
    expect(h.calls.createRecords).toHaveLength(1);
    expect(h.calls.createRecords[0]).toHaveLength(2);
    const alice = h.byPath.get("people/alice chen")!;
    expect(alice).toBeTruthy();
    expect(alice.fields?.phones).toEqual(["mobile: +1 303-555-0101", "work: +1 303-555-0102"]);
    expect(alice.fields?.groups).toEqual(["Design"]);
    expect(alice.body).toContain("Met at the design workshop.");
    expect(h.calls.attach).toHaveLength(1);
    expect(alice.fields?.photo).toMatch(/^\/api\/storage\//);
  });

  it("avoids path collisions across a batch (Name, Name 2, Name 3) for distinct contacts sharing a sanitized path", async () => {
    // Existing People/Sam.md has personName "Sam" (does not match card named "Sam.md" by name, but occupies path "People/Sam.md")
    const existing: PersonRecord[] = [
      { id: "e1", path: "People/Sam.md", updatedAt: "2026-11-01T00:00:00Z", fields: { email: "sam0@example.test" }, body: "" },
    ];
    // Card 1 ("Sam.md") collides with People/Sam.md -> gets "People/Sam.md 2"
    // Card 2 ("Sam.md", different email) doesn't match "Sam.md 2" by name and collides with both -> gets "People/Sam.md 3"
    const cards = [
      card({ name: "Sam.md", emails: ["sam1@example.test"] }),
      card({ name: "Sam.md", emails: ["sam2@example.test"] }),
    ];
    const h = fakeVault(existing);
    const res = await api.importVCardContacts(cards, existing, h.v);
    expect(res).toEqual({ createdCount: 2, mergedCount: 0, skippedCount: 0, failedCount: 0 });
    expect(h.calls.createRecords).toHaveLength(1);
    expect(h.calls.createRecords[0].map((r) => r.path)).toEqual(["People/Sam.md 2", "People/Sam.md 3"]);
  });

  it("attaches embedded photos best-effort and falls back to createRecord on older shells without createRecords", async () => {
    const cards = [
      card({ name: "Nadia Okafor", emails: ["nadia@example.test"], photo: { mimeType: "image/jpeg", bytes: TINY_JPG_BYTES } }),
      card({ name: "Omar Patel", emails: ["omar@example.test"] }),
    ];
    // Older shell: no createRecords
    const hOld = fakeVault([], { hasCreateRecords: false });
    const resOld = await api.importVCardContacts(cards, [], hOld.v);
    expect(resOld).toEqual({ createdCount: 2, mergedCount: 0, skippedCount: 0, failedCount: 0 });
    expect(hOld.calls.createRecord).toHaveLength(2);
    expect(hOld.calls.attach).toHaveLength(1);
    expect(hOld.byPath.get("people/nadia okafor")!.fields?.photo).toMatch(/^\/api\/storage\//);

    // Failing photo attach still keeps the created contact
    const hFailPhoto = fakeVault([], { failAttach: true });
    const resFailPhoto = await api.importVCardContacts(cards, [], hFailPhoto.v);
    expect(resFailPhoto).toEqual({ createdCount: 2, mergedCount: 0, skippedCount: 0, failedCount: 0 });
    expect(hFailPhoto.byId.size).toBe(2);
  });

  it("a refused batch goes again in halves, so one bad entry among many costs a few calls and drops nothing else", async () => {
    const cards = Array.from({ length: 300 }, (_, i) => card({ name: `Person ${String(i).padStart(3, "0")}`, emails: [`p${i}@example.test`] }));
    const h = fakeVault([], { failPath: "People/Person 137" });
    const res = await api.importVCardContacts(cards, [], h.v);
    expect(res).toEqual({ createdCount: 299, mergedCount: 0, skippedCount: 0, failedCount: 1 });
    expect(h.calls.createRecord).toHaveLength(0);
    // 1 whole batch, then two halves per level down to the bad one: well under the frame's 60 calls
    expect(h.calls.createRecords.length).toBeLessThanOrEqual(1 + 2 * Math.ceil(Math.log2(300)));
    expect(h.byPath.has("people/person 137")).toBe(false);
    expect(h.byPath.has("people/person 299")).toBe(true);
  });

  it("when a batch fails partway on an older hub, the contacts that landed count as made and get their photos", async () => {
    const photo = { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" };
    const cards = [
      card({ name: "Ann", emails: ["ann@example.test"], photo }),
      card({ name: "Ben", emails: ["ben@example.test"] }),
      card({ name: "Bad Entry", emails: ["bad@example.test"] }),
      card({ name: "Cleo", emails: ["cleo@example.test"] }),
    ];
    const h = fakeVault([], { failPath: "People/Bad Entry", oneByOneBatch: true });
    const res = await api.importVCardContacts(cards, [], h.v);
    expect(res).toEqual({ createdCount: 3, mergedCount: 0, skippedCount: 0, failedCount: 1 });
    expect([...h.byPath.keys()].sort()).toEqual(["people/ann", "people/ben", "people/cleo"]);
    expect(h.calls.queryRecords.length).toBeGreaterThan(0);
    expect(h.calls.attach).toHaveLength(1);
    expect(h.byPath.get("people/ann")!.fields!.photo).toMatch(/\.jpg$/);
  });

  it("on an older hub, a later batch that lands partway is listed again instead of split down to every contact", async () => {
    // 600 contacts: two batches; the first refused at its first contact (a path taken elsewhere), the second, on a hub
    // that writes one by one, refused at its 300th after 299 landed
    const theirs: PersonRecord = { id: "other", path: "People/Person 000", updatedAt: "2026-11-01T00:00:00Z", fields: { email: "x@example.test" }, body: "" };
    const cards = Array.from({ length: 600 }, (_, i) => card({ name: `Person ${String(i).padStart(3, "0")}`, emails: [`p${i}@example.test`] }));
    const h = fakeVault([theirs], { failPath: "People/Person 599", oneByOneBatch: true });
    const res = await api.importVCardContacts(cards, [], h.v);
    expect(res).toEqual({ createdCount: 599, mergedCount: 0, skippedCount: 0, failedCount: 1 });
    expect(h.byPath.get("people/person 000")!.id).toBe("other");
    expect(h.byPath.has("people/person 000 2")).toBe(true);
    // well under the frame's 60 calls a burst
    expect(h.calls.createRecords.length + h.calls.queryRecords.length).toBeLessThan(40);
  });

  it("a path someone else took since People was read: the new contact goes to Name 2, theirs is untouched and gets no photo", async () => {
    const photo = { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" };
    const theirs: PersonRecord = { id: "other", path: "People/Ann", updatedAt: "2026-11-01T00:00:00Z", fields: { email: "other-ann@example.test" }, body: "theirs" };
    const cards = [
      card({ name: "Ann", emails: ["ann@example.test"], photo }),
      ...Array.from({ length: 40 }, (_, i) => card({ name: `Person ${i}`, emails: [`p${i}@example.test`] })),
    ];
    // People as the import saw it doesn't have Ann (read before another device added her)
    const h = fakeVault([theirs]);
    const res = await api.importVCardContacts(cards, [], h.v);
    expect(res).toEqual({ createdCount: 41, mergedCount: 0, skippedCount: 0, failedCount: 0 });
    expect(h.byId.get("other")).toMatchObject({ fields: { email: "other-ann@example.test" }, body: "theirs" });
    expect(h.byPath.get("people/ann 2")!.fields).toMatchObject({ email: "ann@example.test", photo: expect.stringMatching(/\.jpg$/) });
    expect(h.calls.attach.map((a) => a.id)).not.toContain("other");
    // the whole batch, one listing, the batch again
    expect(h.calls.createRecords).toHaveLength(2);
    expect(h.calls.queryRecords.length).toBe(2);
  });

  it("handles mixed existing merges, unchanged skips, and batched new contacts together", async () => {
    const existing: PersonRecord[] = [
      { id: "e1", path: "People/Devon Park", updatedAt: "2026-11-01T00:00:00Z", fields: { email: "devon@example.test", relation: "collaborator" }, body: "## Memories and moments\n\n" },
      { id: "e2", path: "People/Tessa Cho", updatedAt: "2026-11-01T00:00:00Z", fields: { email: "tessa@example.test" }, body: "## Memories and moments\n\n" },
    ];
    const cards = [
      // Merges into existing Devon
      card({ name: "Devon P.", emails: ["devon@example.test"], phones: ["mobile: +1 415-555-0199"] }),
      // Unchanged existing Tessa
      card({ name: "Tessa Cho", emails: ["tessa@example.test"] }),
      // Two brand new contacts (should go in 1 createRecords batch)
      card({ name: "Nadia Okafor", emails: ["nadia@example.test"] }),
      card({ name: "Rowan Vale", emails: ["rowan@example.test"] }),
      // Follow-up card matching Devon by the phone just merged in card 1
      card({ name: "Devon", phones: ["415.555.0199"], groups: ["Sound"] }),
    ];
    const h = fakeVault(existing);
    const res = await api.importVCardContacts(cards, existing, h.v);
    expect(res).toEqual({ createdCount: 2, mergedCount: 2, skippedCount: 1, failedCount: 0 });
    expect(h.calls.createRecords).toHaveLength(1);
    expect(h.calls.createRecords[0].map((r) => r.path)).toEqual(["People/Nadia Okafor", "People/Rowan Vale"]);
    expect(h.calls.createRecord).toHaveLength(0);
    expect(h.byId.get("e1")!.fields?.phones).toEqual(["mobile: +1 415-555-0199"]);
    expect(h.byId.get("e1")!.fields?.groups).toEqual(["Sound"]);
  });
});
