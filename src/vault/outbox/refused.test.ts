// A write the hub doesn't allow (403), through the app's own client and sign-in store: only the network is stood in for.
// Sent once, never on a loop of its own (a refresh made for a 403 would bring a new token, which sends what waited).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setRecorderBackend } from "../../shell/recorder";
import type { RecorderBackend } from "../../shell/recorder/types";
import { findVault, saveVault } from "../store";
import { startOutbox, stopOutbox } from "./index";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "./store";
import type { OutboxItem } from "./types";
import { ulid } from "./ulid";

let store: OutboxStore, links: number, refreshes: number, allowed: boolean;
beforeEach(async () => {
  localStorage.clear();
  links = 0; refreshes = 0; allowed = false;
  store = createOutboxStore(memoryBackend());
  await store.ready();
  setDeviceOutbox(store);
  saveVault({ issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t0", refreshToken: "r0", scope: "vault:kitchen:read vault:kitchen:write", addedAt: "" });
  vi.stubGlobal("fetch", vi.fn(async (u: unknown, init?: RequestInit) => {
    // (answered on a later tick, as a network does)
    await new Promise((r) => setTimeout(r, 0));
    const url = new URL(u instanceof Request ? u.url : String(u)), method = init?.method ?? "GET";
    if (url.pathname === "/oauth/token") { refreshes++; return Response.json({ access_token: `t${refreshes}`, refresh_token: `r${refreshes}` }); }
    if (method === "POST" && url.pathname.endsWith("/attachments")) {
      links++;
      // (a loop would never end the test)
      if (links > 10) return new Response("{}", { status: 422 });
      return allowed ? Response.json({ id: "a1" }, { status: 201 }) : Response.json({ error: "Forbidden", error_type: "insufficient_scope", message: "This endpoint requires the 'vault:write' scope.", required_scope: "vault:write" }, { status: 403 });
    }
    return Response.json([]);
  }));
});
afterEach(() => { stopOutbox(); setDeviceOutbox(null); vi.unstubAllGlobals(); });

it("a file whose link is refused is sent once and kept, in plain words; a new token sends it again", async () => {
  const f = startOutbox(store);
  // (in the vault's storage already, on an earlier try: only the link is left)
  const file = async (record: string) => {
    const id = ulid(), v = findVault("kitchen")!;
    await store.backend.blobPut(id, "file", new Uint8Array([1, 2, 3]).buffer);
    const item: OutboxItem = { id, kind: "attach", record, vault: { origin: "https://hub.example", name: v.vault, key: v.key, account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: { path: "Notes/N" }, blobs: [{ key: "file", type: "image/png", size: 3, uploaded: [`2026-12-23/${record}.png`] }], state: "waiting", tries: 0 };
    await store.put(item);
    return item;
  };
  const a = await file("n1"), b = await file("n2");
  void f.kick();
  await vi.waitFor(() => expect([a, b].map((i) => store.get(i.id)?.state)).toEqual(["needs-sign-in", "needs-sign-in"]));
  await new Promise((r) => setTimeout(r, 200));
  await f.settled();
  expect({ links, refreshes }).toEqual({ links: 2, refreshes: 0 });
  expect(store.get(a.id)).toMatchObject({ refused: "read-only", last: "This device may only read this vault now: sign in again with write to send it." });
  allowed = true;
  saveVault({ ...findVault("kitchen")!, accessToken: "t-signed-in", refreshToken: "r-signed-in" });
  await vi.waitFor(() => expect([a, b].map((i) => store.get(i.id)?.state)).toEqual(["done", "done"]));
});

it("a look at a note's versions refused (403) renews nothing: a new token would send again what was refused", async () => {
  const { hubFor } = await import("./hub");
  vi.stubGlobal("fetch", vi.fn(async (u: unknown) => {
    if (String(u).includes("/oauth/token")) { refreshes++; return Response.json({ access_token: "t9", refresh_token: "r9" }); }
    return Response.json({ error: "Forbidden", error_type: "tag_scope_violation", message: "no" }, { status: 403 });
  }));
  expect(await hubFor(findVault("kitchen")!).versions("n1").catch(() => null)).toBeNull();
  expect(refreshes).toBe(0);
});

it("a file is uploaded with the sign-in's token of now, on the first request as after a renewal", async () => {
  const { hubFor } = await import("./hub");
  allowed = true;
  const sent: string[] = [];
  vi.stubGlobal("XMLHttpRequest", class {
    status = 0; responseText = ""; onload: (() => void) | null = null;
    open() {}
    setRequestHeader(k: string, v: string) { if (k === "Authorization") sent.push(v); }
    send() { this.status = 201; this.responseText = JSON.stringify({ path: "2026-12-23/a.png" }); setTimeout(() => this.onload?.(), 0); }
  });
  const hub = hubFor(findVault("kitchen")!), attach = () => hub.attach("n1", new Uint8Array([1]).buffer, "image/png");
  expect((await attach()).status).toBe(201);
  saveVault({ ...findVault("kitchen")!, accessToken: "t-renewed" });
  expect((await attach()).status).toBe(201);
  expect(sent).toEqual(["Bearer t0", "Bearer t-renewed"]);
});

it("a recording gone from the device is given up only on the vault's own answer: an expired sign-in or no answer is passed on", async () => {
  const { hubFor } = await import("./hub");
  setRecorderBackend({ list: async () => [] } as unknown as RecorderBackend);
  let answer: () => Response = () => Response.json({}, { status: 401 });
  vi.stubGlobal("fetch", vi.fn(async () => answer()));
  const send = async () => (await hubFor(findVault("kitchen")!).attachRecording!("n1", { recording: "r1gone" }, { subject: { kind: "applet", subject: "s" } } as OutboxItem)).status;
  try {
    expect(await send()).toBe(401);
    answer = () => { throw new TypeError("Failed to fetch"); };
    expect(await send()).toBe(0);
    answer = () => Response.json([{ id: "a", path: "x.ogg", mimeType: "audio/ogg" }]);
    expect(await send()).toBe(200);
    answer = () => Response.json([]);
    expect(await send()).toBe(410);
  } finally { setRecorderBackend(null); }
});
