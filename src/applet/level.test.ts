// @vitest-environment node
// An older app opening a record set written for a newer one (docs/design/VERSIONS.md): Aaron's own records, as
// scripts/install-applets.ts writes them, then made newer the three ways a newer app writes: `needs` past this app's
// level, a manifest key it doesn't know, a bundle record for a later level. Nothing of them is read further or allowed;
// each is listed by its name, so its screen can say "Update Parachute to open …".
import { describe, expect, it } from "vitest";
import { appletRecord } from "../../applets/record";
import { discoverApplets, readApplet } from "./discovery";
import { APP_LEVEL } from "./level";
import { bundleOf, followed, newerBundle, placeOf } from "../shell/bundles";
import { componentNewer, readComponent } from "./component";

const FIXTURES: Record<string, { path: string; extension: string; tags: string[]; fields: Record<string, unknown> }> = {
  today: {
    path: "Applets/Home", extension: "tsx", tags: ["applet"],
    fields: { applet: { contract: 2, id: "home", name: "Home", glyph: "⌂", access: [{ vault: "here", allow: [{ path: "Journal/", verbs: ["read", "create"] }] }] }, services: [{ id: "rooms", kind: "nostr-relay", url: "wss://relay.example" }] },
  },
  rooms: {
    path: "Applets/Rooms", extension: "tsx", tags: ["applet"],
    fields: { applet: { contract: 2, id: "rooms", name: "Rooms", glyph: "◈", access: [] }, services: [{ id: "rooms", kind: "nostr-relay", url: "wss://relay.example", publish: [9], notify: { mentions: true, gateway: "https://push.example/up/" } }],
      signals: [{ id: "for-you", name: "mentions and messages", from: { service: "rooms" } }] },
  },
  mail: {
    path: "Applets/Mail", extension: "tsx", tags: ["applet"],
    fields: { applet: { contract: 2, id: "mail", name: "Mail", glyph: "✉", access: [] }, services: [{ id: "mail", kind: "http", url: "https://mail.example/mail/", auth: "nip98" }],
      signals: [{ id: "unread", name: "unread mail", from: { service: "mail", feed: "unread" }, via: "https://push.example/up/" }] },
  },
  accounts: {
    path: "Applets/Claude accounts", extension: "tsx", tags: ["applet"],
    fields: { applet: { contract: 2, id: "accounts", name: "Claude accounts", glyph: "◐", access: [{ vault: "here", allow: [{ path: "System/", verbs: ["read"] }] }] } },
  },
  journal: {
    path: "Applets/Journal", extension: "tsx", tags: ["applet"],
    fields: { applet: { contract: 2, id: "journal", name: "Journal", glyph: "✎", access: [{ vault: "here", allow: [{ path: "Journal/", verbs: ["read", "create", "update"] }] }], reach: ["voice"] }, app: ["open"], opens: [{ type: "journal", path: "Journal/" }] },
  },
  room: {
    path: "Components/Room", extension: "tsx", tags: ["component"],
    fields: { component: { contract: 1, id: "room", name: "Room", glyph: "◈", access: [] } },
  },
};
const row = (name: string, i: number, change: (f: Record<string, unknown>) => Record<string, unknown> = (f) => f) => {
  const r = FIXTURES[name] ?? appletRecord(name, {});
  return { id: `01NOTE${i}`, path: r.path, tags: r.tags, metadata: change(r.fields) };
};
const names = ["today", "rooms", "mail", "journal", "accounts"];

describe("an older app opening a newer record set", () => {
  it("today's records run here as they are", () => {
    const found = discoverApplets(names.map((n, i) => row(n, i)), "home");
    expect(found.skipped).toBe(0);
    expect(found.entries.map((e) => [e.manifest.name, !!e.newer])).toEqual([["Claude accounts", false], ["Home", false], ["Journal", false], ["Mail", false], ["Rooms", false]]);
    // the signals the next test sees dropped are read here
    expect(found.entries.map((e) => [e.manifest.name, e.signals.length, e.signalsError ?? ""]).filter((x) => x[0] === "Mail" || x[0] === "Rooms")).toEqual([["Mail", 1, ""], ["Rooms", 1, ""]]);
  });

  it("records that need a later app are listed by name, with nothing asked, allowed or run", () => {
    const later = { needs: APP_LEVEL + 1 };
    const found = discoverApplets(names.map((n, i) => row(n, i, (f) => ({ ...f, ...later }))), "home");
    expect(found.skipped).toBe(0);
    for (const e of found.entries) {
      expect(e.newer, e.manifest.name).toBe(true);
      expect({ allow: e.manifest.allow, services: e.services, signals: e.signals, app: e.app, opens: e.opens, search: e.manifest.search, reach: e.manifest.reach }, e.manifest.name)
        .toEqual({ allow: [], services: [], signals: [], app: [], opens: [], search: [], reach: undefined });
    }
    const home = found.entries.find((e) => e.path === "Applets/Home")!;
    expect([home.manifest.name, home.manifest.glyph, home.manifest.id]).toEqual(["Home", "⌂", "home"]);
    expect(home.newerWhy).toBe(`it needs Parachute level ${APP_LEVEL + 1}; this one is level ${APP_LEVEL}`);
    // the same record on an app at that level reads as it is
    const there = readApplet(row("today", 0, (f) => ({ ...f, ...later })), "home", false, () => false, APP_LEVEL + 1);
    expect(there.ok && !there.entry.newer && there.entry.services.length).toBe(1);
  });

  it("a manifest key or contract this app doesn't know reads as newer, not as broken", () => {
    const key = readApplet(row("today", 0, (f) => ({ ...f, applet: { ...(f.applet as object), later: { anything: true } } })), "home");
    expect(key.ok && key.entry.newer && key.entry.manifest.name).toBe("Home");
    // the key is named, so an author can tell a typo from something newer
    expect(key.ok && key.entry.newerWhy).toBe("its manifest: applet has a key contract 2 doesn't know («later»)");
    const contract = readApplet(row("mail", 1, (f) => ({ ...f, applet: { ...(f.applet as object), contract: 3 } })), "home");
    expect(contract.ok && contract.entry.newer && contract.entry.manifest.name).toBe("Mail");
    // a mistake is still a mistake: a known key with a wrong value is refused, and says why
    const wrong = readApplet(row("mail", 1, (f) => ({ ...f, applet: { ...(f.applet as object), glyph: "two" } })), "home");
    expect(wrong).toEqual({ ok: false, error: "its manifest is invalid: glyph must be one visible character" });
    // a name that isn't a short line isn't shown; the path's last part is
    const odd = readApplet({ ...row("rooms", 2, (f) => ({ ...f, needs: 99, applet: { ...(f.applet as object), name: "x\n".repeat(50) } })) }, "home");
    expect(odd.ok && odd.entry.manifest.name).toBe("Rooms");
    // nor may it take the app's own id
    const own = readApplet(row("rooms", 2, (f) => ({ ...f, needs: 99, applet: { ...(f.applet as object), id: "vault" } })), "home");
    expect(own.ok && own.entry.manifest.id).not.toBe("vault");
  });

  it("a bundle record for a later app isn't read here; a place with a key this app doesn't know keeps its place", () => {
    const app = { contract: 1, id: "uni", name: "Uni", look: "launcher", sources: [{ vault: "uni", applet: "*" }], bar: [{ vault: "uni", applet: "Applets/Home" }], start: { vault: "uni", applet: "Applets/Home" } };
    expect(bundleOf(app, "Parachute/Bundles/uni", "n1")?.bar).toEqual([{ vault: "uni", applet: "Applets/Home" }]);
    expect(bundleOf({ ...app, needs: APP_LEVEL + 1 }, "Parachute/Bundles/uni", "n1")).toBeNull();
    expect(newerBundle({ ...app, needs: APP_LEVEL + 1 })).toBe(true);
    expect(newerBundle({ ...app, contract: 2 })).toBe(true);
    expect(newerBundle(app)).toBe(false);
    expect(bundleOf({ ...app, bar: [{ vault: "uni", applet: "Applets/Home", screen: "today" }] }, "Parachute/Bundles/uni", "n1")?.bar).toEqual([{ vault: "uni", applet: "Applets/Home" }]);
    expect(placeOf({ vault: "uni", applet: "Applets/Rooms", later: 1 })).toEqual({ vault: "uni", applet: "Applets/Rooms" });
  });

  it("a component made for a newer app is found by its id, takes nothing and reaches nothing, and says why", () => {
    const room = FIXTURES.room;
    const rowOf = (fields: Record<string, unknown>) => ({ id: "01ROOM", path: room.path, tags: room.tags, extension: room.extension, metadata: fields });
    expect(componentNewer(room.fields)).toBeNull();
    const now = readComponent(rowOf(room.fields), "home");
    expect(now.ok && !now.entry.newer).toBe(true);
    const laters: Record<string, unknown>[] = [{ ...room.fields, needs: APP_LEVEL + 1 }, { ...room.fields, component: { ...(room.fields.component as object), later: 1 } }, { ...room.fields, component: { ...(room.fields.component as object), contract: 2 } }];
    for (const later of laters) {
      const c = readComponent(rowOf(later), "home");
      expect(c.ok, JSON.stringify(later.component)).toBe(true);
      if (!c.ok) continue;
      expect(c.entry.newer).toBeTruthy();
      expect([c.entry.component.id, c.entry.component.allow, c.entry.component.props]).toEqual([(room.fields.component as { id: string }).id, [], {}]);
    }
    // a mistake in a component is still refused
    expect(readComponent(rowOf({ ...room.fields, component: { ...(room.fields.component as object), glyph: "two" } }), "home").ok).toBe(false);
  });

  it("an org's app followed live keeps its later contract, so it reads as newer here", () => {
    const own = bundleOf({ contract: 1, id: "techne", name: "Techne", live: { hub: "https://org.example", vault: "techne", path: "Parachute/Bundles/techne" } }, "Parachute/Bundles/techne", "n2")!;
    const theirs = followed(own, { contract: 1, id: "techne" }, { contract: 2, id: "techne", name: "Techne", bar: [] });
    expect(newerBundle(theirs)).toBe(true);
    expect(bundleOf(theirs, "Parachute/Bundles/techne", "n2")).toBeNull();
    expect(newerBundle(followed(own, { contract: 1, id: "techne" }, { contract: 1, id: "techne", name: "Techne" }))).toBe(false);
  });
});
