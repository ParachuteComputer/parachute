// Make it mine writes new applet copies to Parachute/Applets/ (T-625) without auto-moving legacy Applets/* copies.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultRecord } from "../vault/store";

const created: { path: string; tags?: string[] }[] = [];
const existingPaths = new Set<string>();
let existingEntries: { noteId: string; path: string; copiedFrom?: { applet: string }; shipped?: boolean }[] = [];

const home: VaultRecord = {
  key: "home",
  issuer: "https://hub.example",
  vault: "home",
  tokenEndpoint: "https://hub.example/token",
  clientId: "cid",
  accessToken: "tok",
  scope: "vault:home:write",
  addedAt: "2026-12-01T00:00:00Z",
};

vi.mock("./frameSource", () => ({ homeVault: () => home }));
vi.mock("../vault/whose", () => ({ isMine: () => true }));
vi.mock("../applet/useApplets", () => ({
  refreshApplets: vi.fn(async () => true),
  appletsNow: () => ({ state: "ok", found: { entries: existingEntries } }),
}));
vi.mock("../vault/client", () => ({
  clientFor: () => ({
    queryNotes: vi.fn(async (q: { pathPrefix?: string }) =>
      [...existingPaths].filter((p) => !q.pathPrefix || p.startsWith(q.pathPrefix)).map((path, i) => ({ id: `e${i}`, path })),
    ),
    createNote: vi.fn(async (note: { path: string; tags?: string[] }) => {
      created.push({ path: note.path, tags: note.tags });
      return { id: `new-${created.length}`, path: note.path };
    }),
    deleteNote: vi.fn(async () => {}),
  }),
}));
vi.mock("./homeSettings", () => ({
  NEW_PERSON_WRITES: "readonly",
  newPersonView: () => false,
  openBundleNow: () => ({ id: "start", look: "notes", parachute: true, own: null, live: undefined }),
  placeFor: (rec: VaultRecord, applet: string) => ({ vault: rec.vault, applet }),
  swapOnBar: vi.fn(async () => true),
  find: () => null,
}));
vi.mock("./start", () => ({ chooseStart: vi.fn(), forgetStart: vi.fn() }));

import { makeMine } from "./makeMine";

describe("makeMine namespace (T-625)", () => {
  beforeEach(() => {
    created.length = 0;
    existingPaths.clear();
    existingEntries = [];
  });

  it("writes a new copy under Parachute/Applets/ (not legacy Applets/)", async () => {
    await makeMine("vault");
    const main = created.at(-1)!;
    expect(main.path).toBe("Parachute/Applets/Vault");
    expect(created.every((c) => c.path.startsWith("Parachute/Applets/Vault"))).toBe(true);
  });

  it("picks the next free path under Parachute/Applets/ when one is already taken", async () => {
    existingPaths.add("Parachute/Applets/Vault.tsx");
    await makeMine("vault");
    expect(created.at(-1)!.path).toBe("Parachute/Applets/Vault 2");
  });

  it("reuses an untouched legacy Applets/Vault copy without moving or recreating it", async () => {
    existingEntries = [{ noteId: "legacy-1", path: "Applets/Vault", copiedFrom: { applet: "vault" }, shipped: true }];
    const res = await makeMine("vault");
    expect(res.noteId).toBe("legacy-1");
    expect(created).toEqual([]);
  });
});
