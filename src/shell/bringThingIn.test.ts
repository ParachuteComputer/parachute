// External-vault applet bringIn (T-721): bringing in an applet from someone else's vault must pin its full resolved
// code hash (including `./...` files and component imports), never a plain hash computed while imports couldn't be read.
import { afterEach, describe, expect, it, vi } from "vitest";
import { appletNote, type FakeNote } from "../applet/fakeHub.testlib";
import { codeHash } from "../applet/code";
import { compositeHash } from "../applet/imports";
import { forgetApplets, refreshApplets } from "../applet/useApplets";
import { forgetComponents } from "../applet/useComponents";
import { dropAllKept } from "../vault/readCache";
import { listVaults, saveVault, type VaultRecord } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";
import { bringThingIn } from "./frameDeps";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tagged = (n: FakeNote, tag: string) => n.tags.some((t) => t === tag || t.startsWith(`${tag}/`));

function setupVaults(
  initial: Record<string, FakeNote[]>,
  opts: { failPrefix?: (vault: string, prefix: string) => boolean; offline?: () => boolean } = {},
) {
  const vaults: Record<string, FakeNote[]> = { home: [], ...initial };
  const created: { vault: string; body: Record<string, unknown> }[] = [];
  let seq = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (opts.offline?.()) throw new TypeError("Failed to fetch");
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const listMatch = /^\/vault\/([^/]+)\/api\/notes$/.exec(url.pathname);
    if (listMatch) {
      const v = decodeURIComponent(listMatch[1]);
      const notes = vaults[v];
      if (!notes) return json({ error: "not_found" }, 404);
      if (method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        created.push({ vault: v, body });
        const saved: FakeNote = {
          id: `N-${++seq}`,
          path: String(body.path ?? ""),
          content: String(body.content ?? ""),
          tags: Array.isArray(body.tags) ? (body.tags as string[]) : [],
          metadata: (body.metadata as Record<string, unknown>) ?? {},
        };
        notes.push(saved);
        return json({ createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", ...saved }, 201);
      }
      const q = url.searchParams;
      const prefix = q.get("path_prefix");
      if (prefix && opts.failPrefix?.(v, prefix)) throw new TypeError("Failed to fetch");
      let out = notes.filter((n) => (!q.get("id") || n.id === q.get("id")) && (!q.get("tag") || tagged(n, q.get("tag")!))
        && (!prefix || n.path.toLowerCase().startsWith(prefix.toLowerCase())));
      const limit = Number(q.get("limit") ?? 0);
      if (limit) out = out.slice(0, limit);
      return json(out.map((n) => ({ createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", metadata: {}, ...n })));
    }
    const oneMatch = /^\/vault\/([^/]+)\/api\/notes\/([^/]+)$/.exec(url.pathname);
    if (oneMatch) {
      const v = decodeURIComponent(oneMatch[1]);
      const id = decodeURIComponent(oneMatch[2]);
      const n = vaults[v]?.find((x) => x.id === id);
      if (!n) return json({ error: "not_found" }, 404);
      return json({ createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", metadata: {}, ...n });
    }
    return json({ error: "not_found" }, 404);
  });

  const recs: Record<string, VaultRecord> = {};
  for (const name of Object.keys(vaults)) {
    recs[name] = saveVault({
      issuer: "https://hub.example",
      vault: name,
      tokenEndpoint: "https://hub.example/oauth/token",
      clientId: "c",
      accessToken: "t",
      refreshToken: "r",
      scope: name === "home" ? "vault:read vault:write" : "vault:read",
      addedAt: name === "home" ? "2026-12-01T00:00:00.000Z" : "2026-12-02T00:00:00.000Z",
    });
  }
  setWhose(recs.home, "mine");
  for (const [name, rec] of Object.entries(recs)) if (name !== "home") setWhose(rec, "theirs");
  return { recs, vaults, created };
}

afterEach(() => {
  for (const v of listVaults()) { forgetApplets(v.key); forgetComponents(v.key); }
  vi.unstubAllGlobals();
  dropAllKept();
  localStorage.clear();
  forgetWhoseCache();
});

const MAIN_SRC = `import { helper } from "./helper";\nexport default function Shared() { return <div>{helper()}</div>; }\n`;
const HELPER_SRC = `export const helper = () => "ok";\n`;
const SIMPLE_SRC = `export default function Plain() { return <div>hi</div>; }\n`;

describe("bringThingIn for external-vault applets", () => {
  it("pins the full composite hash when `./...` imports resolve", async () => {
    const { recs, created } = setupVaults({
      friends: [
        appletNote("shared", "Applets/Shared", MAIN_SRC),
        { id: "F-helper", path: "Applets/Shared/helper", extension: "tsx", content: HELPER_SRC, tags: [] },
      ],
    });
    await bringThingIn(recs.friends.key, "A-shared");
    expect(created).toHaveLength(1);
    const pointer = (created[0].body.metadata as { pointer: { code: string; kind: string; id: string } }).pointer;
    const expected = await compositeHash("tsx", MAIN_SRC, [{ id: "./helper", hash: await codeHash("tsx", HELPER_SRC) }]);
    const plain = await codeHash("tsx", MAIN_SRC);
    expect(pointer.kind).toBe("applet");
    expect(pointer.id).toBe("shared");
    expect(pointer.code).toBe(expected);
    expect(pointer.code).not.toBe(plain);
  });

  it("refuses cleanly instead of pinning a plain hash when `./...` imports cannot be read", async () => {
    const { recs, created } = setupVaults(
      { friends: [appletNote("shared", "Applets/Shared", MAIN_SRC)] },
      { failPrefix: (v, p) => v === "friends" && p === "Applets/Shared/" },
    );
    await expect(bringThingIn(recs.friends.key, "A-shared")).rejects.toThrow(/can't be brought in.*what it imports couldn't be read/i);
    expect(created).toHaveLength(0);
  });

  it("refuses cleanly when an imported `./...` file is missing from the external vault", async () => {
    const { recs, created } = setupVaults({
      friends: [appletNote("shared", "Applets/Shared", MAIN_SRC)],
    });
    await expect(bringThingIn(recs.friends.key, "A-shared")).rejects.toThrow(/can't be brought in.*no Applets\/Shared\/helper in friends/i);
    expect(created).toHaveLength(0);
  });

  it("resolves imports freshly on bringIn even if earlier discovery saw them unresolved", async () => {
    let failFiles = true;
    const { recs, created } = setupVaults(
      {
        friends: [
          appletNote("shared", "Applets/Shared", MAIN_SRC),
          { id: "F-helper", path: "Applets/Shared/helper", extension: "tsx", content: HELPER_SRC, tags: [] },
        ],
      },
      { failPrefix: () => failFiles },
    );
    // Initial discovery while folder read fails: leaves importsError and plain hash
    expect(await refreshApplets(recs.friends, false)).toBe(true);
    // Still failing -> bringThingIn refuses
    await expect(bringThingIn(recs.friends.key, "A-shared")).rejects.toThrow(/can't be brought in/i);
    expect(created).toHaveLength(0);
    // Imports become readable -> bringThingIn resolves freshly and pins the composite hash
    failFiles = false;
    await bringThingIn(recs.friends.key, "A-shared");
    expect(created).toHaveLength(1);
    const pointer = (created[0].body.metadata as { pointer: { code: string } }).pointer;
    const expected = await compositeHash("tsx", MAIN_SRC, [{ id: "./helper", hash: await codeHash("tsx", HELPER_SRC) }]);
    expect(pointer.code).toBe(expected);
  });

  it("pins the plain hash for an external applet with no imports, and refuses if the vault is unreachable", async () => {
    let offline = false;
    const { recs, created } = setupVaults(
      { friends: [appletNote("plain", "Applets/Plain", SIMPLE_SRC)] },
      { offline: () => offline },
    );
    await bringThingIn(recs.friends.key, "A-plain");
    expect(created).toHaveLength(1);
    expect((created[0].body.metadata as { pointer: { code: string } }).pointer.code).toBe(await codeHash("tsx", SIMPLE_SRC));

    // When offline, refuses instead of reusing stale cache
    offline = true;
    await expect(bringThingIn(recs.friends.key, "A-plain")).rejects.toThrow(/friends can't be reached right now/i);
  });

  it("says the vault can't be reached, in plain words, for a component brought in while it's offline", async () => {
    const { recs, created } = setupVaults({ friends: [] }, { offline: () => true });
    await expect(bringThingIn(recs.friends.key, "C-card")).rejects.toThrow(/^friends can't be reached right now, so this can't be brought in\.$/);
    expect(created).toHaveLength(0);
  });
});
