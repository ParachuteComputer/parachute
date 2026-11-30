import { describe, expect, it } from "vitest";
import { madeByOwnAi, writersFrom } from "./newApplets";

const ME = "acct-1", SELF = "client-here";
const made = (via: string | null, by: string | null = ME) => ({ via, by, at: "2026-11-29T10:00:00Z" });

describe("madeByOwnAi: which applets the bar shows as New", () => {
  it("an AI's named key, for the person's own account", () => {
    expect(madeByOwnAi(made("key:claude"), SELF, ME, null)).toBe(true);
  });
  it("never this device's Parachute (its key, or a numbered one of it)", () => {
    expect(madeByOwnAi(made(`key:${SELF}`), SELF, ME, null)).toBe(false);
    expect(madeByOwnAi(made(`key:${SELF}-2`), SELF, ME, null)).toBe(false);
  });
  it("never a write by a channel or no key (the person's own token, a hub's own), nor an unstamped record", () => {
    for (const via of ["api", "mcp", "token:abc", "nostr:ab12", null, "key:"]) expect(madeByOwnAi(made(via), SELF, ME, null)).toBe(false);
    expect(madeByOwnAi(undefined, SELF, ME, null)).toBe(false);
  });
  it("never one written for someone else's account; with the account unknown here, only a writer the hub calls an app or an agent", () => {
    expect(madeByOwnAi(made("key:claude", "acct-2"), SELF, ME, null)).toBe(false);
    expect(madeByOwnAi(made("key:claude", "acct-2"), SELF, null, null)).toBe(false);
    const writers = writersFrom({ writers: [{ via: "key:claude", kind: "agent" }, { via: "key:script", kind: "app" }, { via: "key:phone", kind: "person" }] });
    expect(madeByOwnAi(made("key:claude", "acct-2"), SELF, null, writers)).toBe(true);
    expect(madeByOwnAi(made("key:script", "acct-2"), SELF, null, writers)).toBe(true);
    expect(madeByOwnAi(made("key:phone", "acct-2"), SELF, null, writers)).toBe(false);
    expect(madeByOwnAi(made("key:other", "acct-2"), SELF, null, writers)).toBe(false);
  });
  it("with the hub's list of writers: a key of kind person is the person's own Parachute on another device", () => {
    const writers = writersFrom({ writers: [{ via: "key:phone", name: "Parachute on a phone", kind: "person" }, { via: "key:claude", name: "Claude", kind: "agent" }] });
    expect(madeByOwnAi(made("key:phone"), SELF, ME, writers)).toBe(false);
    expect(madeByOwnAi(made("key:claude"), SELF, ME, writers)).toBe(true);
    // a key the list doesn't name: the rule alone
    expect(madeByOwnAi(made("key:other"), SELF, ME, writers)).toBe(true);
  });
});

describe("writersFrom: the hub's list, read as data", () => {
  it("keeps each writer's via, a plain name and a known kind; drops the rest", () => {
    const w = writersFrom({ writers: [{ via: "key:claude", name: "Claude", kind: "agent", seen_at: "x" }, { via: "key:odd", name: "a\nb", kind: "robot" }, { name: "no via" }, null, "x"] });
    expect([...w.entries()]).toEqual([["key:claude", { name: "Claude", kind: "agent" }], ["key:odd", { name: null, kind: null }]]);
    expect(writersFrom(null).size).toBe(0);
    expect(writersFrom({ writers: "no" }).size).toBe(0);
  });
});
