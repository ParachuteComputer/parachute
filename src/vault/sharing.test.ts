// An invite link, as the hub makes it (core share-invites.ts): `<hub>/invite#<code>`. The app takes the hub and the code
// from it and nothing else; anything else isn't an invite.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptWithCode, accountName, copyOf, downloadVault, endAccess, inviteFrom, inviteLevel, inviteTo, leaveVault, nameProblem, parseInviteLink, saveAccountName, sharesByEmail, signInHubFor, takeBackInvite, vaultPeople } from "./sharing";
import { setWhose } from "./whose";
import { findVault, removeVault, saveVault } from "./store";
import { progressWords } from "../shell/device";

const code = "A".repeat(43);
describe("an invite link", () => {
  it("gives the hub and the code", () => {
    expect(parseInviteLink(`https://hub.example/invite#${code}`)).toEqual({ hub: "https://hub.example", code });
    expect(parseInviteLink(`  https://hub.example:8443/invite/#${code}\n`)).toEqual({ hub: "https://hub.example:8443", code });
    expect(parseInviteLink(`http://127.0.0.1:1939/invite#${code}`)).toEqual({ hub: "http://127.0.0.1:1939", code });
  });
  it("refuses another path, plain http off this machine, a short or odd code, or no link at all", () => {
    for (const bad of [`https://hub.example/account/setup#${code}`, `http://hub.example/invite#${code}`, "https://hub.example/invite#short",
      `https://hub.example/invite#${code}/x`, `https://hub.example/invite?code=${code}`, `javascript:alert(1)//invite#${code}`, "Bo", ""]) {
      expect(parseInviteLink(bad), bad).toBeNull();
    }
  });
});

// Parachute Cloud's invite page is on my.parachute.computer; its sign-in (the issuer) is cloud.parachute.computer. The
// code is accepted, and the vault signed in to, where the person signs in (T-476): else the session lands on the
// wrong host and Cloud asks for a second code.
describe("where an invite's person signs in", () => {
  it("the hub the page's host names, for an invite on this page's own origin; else the invite's own", () => {
    expect(signInHubFor("https://my.parachute.computer", "https://cloud.parachute.computer", "https://my.parachute.computer")).toBe("https://cloud.parachute.computer");
    // staging: one origin for both
    expect(signInHubFor("https://id.example", "https://id.example", "https://id.example")).toBe("https://id.example");
    // a pasted link to another Parachute, or no host here: the invite's own hub
    expect(signInHubFor("https://box.example", "https://cloud.parachute.computer", "https://my.parachute.computer")).toBe("https://box.example");
    expect(signInHubFor("https://my.parachute.computer", null, "tauri://localhost")).toBe("https://my.parachute.computer");
  });
});

// Inviting on Parachute Cloud (T-476 sims): the door's answer, in plain words, whatever happened to the sign-in.
describe("an invite by email, as Cloud answers it", () => {
  const rec = { key: "shared", issuer: "https://cloud.example", vault: "shared", tokenEndpoint: "https://cloud.example/oauth/token", clientId: "c",
    accessToken: "old", refreshToken: "r1", scope: "vault:shared:read vault:shared:write", addedAt: "", door: "cloud" as const };
  const made = { id: "abcdefghijklmnop", name: "Priya", email: "priya@example.com", can: "write", expires_at: "2026-12-07T00:00:00.000Z", sent: true };
  /** Cloud: its token endpoint gives `new` for r1 (or refuses, `refuses`); the invites door takes only `new`, or answers `invites`. */
  function cloud(opts: { refuses?: boolean; stalls?: Promise<Response>; invites?: (auth: string) => Response } = {}) {
    const seen: string[] = [];
    vi.stubGlobal("fetch", (async (u: unknown, init?: RequestInit) => {
      const url = String(u), auth = new Headers(init?.headers).get("Authorization") ?? "";
      seen.push(`${init?.method ?? "GET"} ${new URL(url).pathname} ${auth}`);
      if (url.endsWith("/oauth/token")) return opts.stalls ?? (opts.refuses ? new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }) : new Response(JSON.stringify({ access_token: "new", refresh_token: "r2", expires_in: 3600 })));
      if (opts.invites) return opts.invites(auth);
      return auth === "Bearer new" ? new Response(JSON.stringify(made), { status: 201 }) : new Response(null, { status: 401 });
    }) as typeof fetch);
    return seen;
  }
  beforeEach(() => { localStorage.clear(); saveVault(rec); });
  afterEach(() => vi.unstubAllGlobals());

  it("half an hour signed in (the token past its time): the sign-in is renewed and the invite goes, once", async () => {
    const seen = cloud();
    await expect(inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" })).resolves.toMatchObject({ id: made.id, email: made.email });
    expect(seen.filter((s) => s.startsWith("POST /account/vaults/shared/invites"))).toEqual(["POST /account/vaults/shared/invites Bearer old", "POST /account/vaults/shared/invites Bearer new"]);
    expect(findVault("shared")?.accessToken).toBe("new");
  });
  // Settings › Your account › Download (T-476): the vault's own export, asked with this device's sign-in
  it("a vault's export half an hour signed in: the sign-in is renewed and the export asked again, once", async () => {
    const seen = cloud({ invites: (auth) => (auth === "Bearer new" ? new Response("tar bytes") : new Response(null, { status: 401 })) });
    const b = await copyOf(findVault("shared")!, "download");
    expect(b.size).toBe("tar bytes".length);
    expect(seen.filter((s) => s.includes("/api/export"))).toEqual(["GET /vault/shared/api/export Bearer old", "GET /vault/shared/api/export Bearer new"]);
  });
  it("an export Cloud refuses is said in the words of what was asked: a download, or a copy; a sign-in it won't renew, as everywhere", async () => {
    cloud({ invites: () => new Response(null, { status: 500 }) });
    await expect(copyOf(findVault("shared")!, "download")).rejects.toThrow("The download couldn't be made (500).");
    await expect(copyOf(findVault("shared")!)).rejects.toThrow("The copy couldn't be made (500).");
    // a 404 from Cloud is no old Parachute: said as it is (the update words are for a hub of one's own, CI #396)
    cloud({ invites: () => new Response(null, { status: 404 }) });
    await expect(copyOf(findVault("shared")!, "download")).rejects.toThrow("The download couldn't be made (404).");
    setWhose(rec, "mine");
    cloud({ refuses: true });
    await expect(copyOf(findVault("shared")!, "download")).rejects.toThrow("Parachute's sign-in to shared has ended.");
  });
  it("a renewal that couldn't be asked for is \"try again\", not an ended sign-in; a fetch that throws is said plainly", async () => {
    // the token endpoint is down (not a no): nothing has ended
    setWhose(rec, "mine");
    vi.stubGlobal("fetch", (async (u: unknown) => (String(u).endsWith("/oauth/token") ? new Response(null, { status: 503 }) : new Response(null, { status: 401 }))) as typeof fetch);
    await expect(copyOf(findVault("shared")!, "download")).rejects.toThrow("Parachute couldn't renew its sign-in to shared just now. Try again.");
    vi.stubGlobal("fetch", (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch);
    await expect(copyOf(findVault("shared")!, "download")).rejects.toThrow("Couldn't reach shared. Check your connection and try again.");
  });
  // T-700 PR 1E: Download of any size. A browser reads the export and saves the Blob itself; the installed app never
  // holds it: its own side (src-tauri/src/files.rs download_export, faked here as the bridge answers) streams it to disk
  it("in a browser: the export read and handed to the browser's own download, under the name given", async () => {
    cloud({ invites: (auth) => (auth === "Bearer old" ? new Response("tar bytes") : new Response(null, { status: 401 })) });
    const made: Blob[] = [];
    const was = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: (b: Blob) => { made.push(b); return "blob:x"; }, revokeObjectURL: () => {} });
    try { await expect(downloadVault(findVault("shared")!, "download", "shared-export.tar")).resolves.toBe("shared-export.tar"); }
    finally { Object.assign(URL, { createObjectURL: was.create, revokeObjectURL: was.revoke }); }
    expect(made.map((b) => b.size)).toEqual(["tar bytes".length]);
  });
  describe("in the installed app", () => {
    const calls: { cmd: string; args: Record<string, unknown> }[] = [];
    let answer: (args: Record<string, unknown>, channel: { onmessage?: (p: unknown) => void }) => unknown = () => ({ kind: "saved", name: "x" });
    beforeEach(() => {
      calls.length = 0;
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
      vi.doMock("@tauri-apps/api/core", () => ({
        Channel: class { onmessage?: (p: unknown) => void; },
        invoke: async (cmd: string, args: Record<string, unknown>) => {
          calls.push({ cmd, args });
          return answer(args, args.onProgress as { onmessage?: (p: unknown) => void });
        },
      }));
      // the page itself never reads the export
      vi.stubGlobal("fetch", (async (u: unknown) => {
        if (String(u).endsWith("/oauth/token")) return new Response(JSON.stringify({ access_token: "new", refresh_token: "r2", expires_in: 3600 }));
        throw new Error(`the page fetched ${String(u)}`);
      }) as typeof fetch);
    });
    afterEach(() => { delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; vi.doUnmock("@tauri-apps/api/core"); });

    it("a 40 MB vault: the app's own side streams it, with how far it is, and says the name it was saved as", async () => {
      answer = (_args, channel) => {
        for (const written of [0, 10, 20, 40]) channel.onmessage?.({ written: written * 1024 * 1024, total: 40 * 1024 * 1024 });
        return { kind: "saved", name: "shared-export (2).tar" };
      };
      const seen: string[] = [];
      const name = await downloadVault(findVault("shared")!, "download", "shared-export.tar", (p) => seen.push(progressWords(p)));
      expect(name).toBe("shared-export (2).tar");
      expect(calls.map((c) => [c.cmd, c.args.url, c.args.token, c.args.name])).toEqual([["download_export", "https://cloud.example/vault/shared/api/export", "old", "shared-export.tar"]]);
      expect(seen).toEqual(["0 MB of 40 MB", "10 MB of 40 MB", "20 MB of 40 MB", "40 MB of 40 MB"]);
    });
    it("a sign-in past its time: renewed once and the download asked again with the new one; a refusal said in words", async () => {
      answer = (args) => (args.token === "new" ? { kind: "saved", name: "shared.tar" } : { kind: "answered", status: 401 });
      await expect(downloadVault(findVault("shared")!, "copy", "shared.tar")).resolves.toBe("shared.tar");
      // (the renewed sign-in also goes to the device's key store: store.native.test.ts)
      expect(calls.filter((c) => c.cmd !== "vault_tokens_put").map((c) => c.args.token)).toEqual(["old", "new"]);
      answer = () => ({ kind: "answered", status: 403 });
      await expect(downloadVault(findVault("shared")!, "copy", "shared.tar")).rejects.toThrow("This vault doesn't let you take a copy.");
      answer = () => ({ kind: "answered", status: 500 });
      await expect(downloadVault(findVault("shared")!, "download", "shared.tar")).rejects.toThrow("The download couldn't be made (500).");
    });
    it("a vault signed out of meanwhile: a screen still holding it sends its token nowhere", async () => {
      const held = findVault("shared")!;
      removeVault(held.key);
      calls.length = 0;
      await expect(downloadVault(held, "download", "shared.tar")).rejects.toThrow("shared isn't on this device any more.");
      expect(calls.filter((c) => c.cmd === "download_export")).toEqual([]);
    });
    it("what the app's own side refuses (a full disk, a broken connection) is said in its words", async () => {
      answer = () => { throw "The download broke off. Try again."; };
      await expect(downloadVault(findVault("shared")!, "download", "shared.tar")).rejects.toThrow("The download broke off. Try again.");
    });
  });
  it("a sign-in Cloud won't renew says so in plain words, not a bare 401", async () => {
    setWhose(rec, "mine");
    cloud({ refuses: true });
    await expect(inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" })).rejects.toThrow("Parachute's sign-in to shared has ended.");
  });
  it("a guest whose access was ended (Leave after End): no longer reached, not \"sign in again\"", async () => {
    setWhose(rec, "theirs");
    cloud({ refuses: true });
    await expect(leaveVault(findVault("shared")!)).rejects.toThrow("You no longer reach shared. Its owner may have ended your access.");
  });
  it("a renewal Cloud never answers: Send stops at the call's own limit, in the words for no answer", async () => {
    let answer: (r: Response) => void = () => {};
    cloud({ stalls: new Promise<Response>((r) => { answer = r; }) });
    vi.useFakeTimers();
    try {
      const sent = inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" });
      const said = expect(sent).rejects.toThrow("Parachute Cloud didn't answer in time. Try again.");
      await vi.advanceTimersByTimeAsync(20_000);
      await said;
    } finally {
      vi.useRealTimers();
      answer(new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })); // the renewal ends, for the next test
    }
  });
  it("a personal door's refusal names the person's own Parachute, not Parachute Cloud", async () => {
    saveVault({ ...rec, door: "personal" });
    cloud({ invites: () => new Response(null, { status: 403 }) });
    await expect(inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" })).rejects.toThrow("Your Parachute answered 403.");
  });
  it("a personal door is the person's own even where a tab still takes it for Cloud", async () => {
    localStorage.clear();
    saveVault({ ...rec, issuer: "https://cloud.parachute.computer", tokenEndpoint: "https://cloud.parachute.computer/oauth/token", door: "personal" });
    cloud({ invites: () => new Response(null, { status: 403 }) });
    await expect(inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" })).rejects.toThrow("Your Parachute answered 403.");
  });
  it("someone already in the vault: by the name you gave them", async () => {
    cloud({ invites: () => new Response(JSON.stringify({ error: "already_member", message: "priya@example.com is on shared already." }), { status: 409 }) });
    await expect(inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" })).rejects.toThrow("Priya is in shared already.");
  });

  it("preserves can on pending Cloud invites and returns false on 404 for takeBackInvite / endAccess (P1-5)", async () => {
    cloud({
      invites: () => new Response(JSON.stringify({
        people: [],
        invites: [
          { id: "inv-r", name: "Bo", email: "bo@example.com", can: "read", expires_at: "2026-12-14T00:00:00Z" },
          { id: "inv-w", name: "Priya", email: "priya@example.com", can: "write", expires_at: "2026-12-14T00:00:00Z" },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } }),
    });
    const p = await vaultPeople(findVault("shared")!);
    expect(p.people).toEqual([]);
    expect(p.invites).toEqual([
      { id: "inv-r", name: "Bo", email: "bo@example.com", can: "read", expires_at: "2026-12-14T00:00:00Z" },
      { id: "inv-w", name: "Priya", email: "priya@example.com", can: "write", expires_at: "2026-12-14T00:00:00Z" },
    ]);

    cloud({ invites: () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } }) });
    await expect(takeBackInvite(findVault("shared")!, "inv-r")).resolves.toBe(false);
    await expect(endAccess(findVault("shared")!, "u-1")).resolves.toBe(false);
  });

  it("parses optional working_rules on Cloud people rows and omits it cleanly on older doors (T-641 A2)", async () => {
    cloud({
      invites: () => new Response(JSON.stringify({
        people: [
          { id: "u-1", name: "Cousin", email: "cousin@example.com", can: "write", signs_in: "email",
            working_rules: { state: "using", label: "uses them", at: "2026-12-09T18:40:00Z" } },
          { id: "u-2", name: "Priya", email: "priya@example.com", can: "read", signs_in: "key",
            working_rules: { state: "changed", label: "waiting for them to read your change" } },
          { id: "u-3", name: "Bo", email: "bo@example.com", can: "write", signs_in: "email" },
        ],
        invites: [],
      }), { status: 200, headers: { "content-type": "application/json" } }),
    });
    const p = await vaultPeople(findVault("shared")!);
    expect(p.people).toEqual([
      { key: "u-1", name: "Cousin", role: "member", email: "cousin@example.com", signsIn: "email",
        workingRules: { state: "using", label: "uses them", at: "2026-12-09T18:40:00Z" } },
      { key: "u-2", name: "Priya", role: "read", email: "priya@example.com", signsIn: "key",
        workingRules: { state: "changed", label: "waiting for them to read your change" } },
      { key: "u-3", name: "Bo", role: "member", email: "bo@example.com", signsIn: "email" },
    ]);
  });
});

// Your name, as the people you share with see it (T-641): Parachute Cloud's account keeps it once Cloud has it (C2:
// GET /account/summary `display_name`, PUT /account/display-name); before that, and on a box, the device keeps it and
// every invite carries it (`from`).
describe("your display name (T-641)", () => {
  const rec = { key: "shared", issuer: "https://cloud.example", vault: "shared", tokenEndpoint: "https://cloud.example/oauth/token", clientId: "c",
    accessToken: "tok", refreshToken: "r1", scope: "vault:shared:read vault:shared:write", addedAt: "", door: "cloud" as const };
  const invited = { id: "abcdefghijklmnop", name: "Priya", email: "priya@example.com", can: "write", expires_at: "2026-12-07T00:00:00.000Z", sent: true };
  /** Cloud: `/account/summary` and `/account/display-name` as `account` answers them (null: a door before C2, 404); every call seen, with its body. */
  function cloud(account: ((method: string, path: string, body: unknown) => Response) | null, issuer = rec.issuer) {
    const seen: { call: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", (async (u: unknown, init?: RequestInit) => {
      const url = new URL(String(u)), method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) : undefined;
      seen.push({ call: `${method} ${url.origin === issuer ? "" : url.origin}${url.pathname}`, body });
      if (url.pathname === "/account/summary" || url.pathname === "/account/display-name") return account ? account(method, url.pathname, body) : new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
      if (url.pathname.endsWith("/invites")) return new Response(JSON.stringify(invited), { status: 201 });
      if (url.pathname.endsWith("/people")) return new Response(JSON.stringify({ people: [], invites: [] }));
      return new Response(null, { status: 404 });
    }) as typeof fetch);
    return seen;
  }
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => vi.unstubAllGlobals());

  it("Cloud before its account name (404): the device's name stands, is kept on Save, and the invite still carries it; /account/summary is asked once", async () => {
    saveVault({ ...rec, issuer: "https://pre.example", tokenEndpoint: "https://pre.example/oauth/token" });
    const seen = cloud(null, "https://pre.example");
    expect(await accountName(findVault("shared")!)).toEqual({ supported: false, name: null });
    await inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" });
    expect(seen.find((s) => s.call === "POST /account/vaults/shared/invites")?.body).toMatchObject({ from: "Mara" });
    expect(localStorage.getItem("parachute.sharing.from")).toBe("Mara");
    await inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" });
    expect(await saveAccountName(findVault("shared")!, "Mara B")).toBeNull();
    // the door said it keeps no name: never asked again
    expect(seen.filter((s) => s.call.includes("/account/summary") || s.call.includes("/account/display-name"))).toEqual([{ call: "GET /account/summary", body: undefined }]);
    expect(localStorage.getItem("parachute.sharing.from")).toBe("Mara B");
  });
  it("older Cloud whose GET /account/summary omits display_name: reports unsupported cleanly and does not call PUT /account/display-name", async () => {
    saveVault({ ...rec, issuer: "https://older.example", tokenEndpoint: "https://older.example/oauth/token" });
    const seen = cloud((method, path) => {
      if (method === "GET" && path === "/account/summary") return new Response(JSON.stringify({ email: "mara@example.com", handle: "mara", plan: "free" }));
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    }, "https://older.example");
    expect(await accountName(findVault("shared")!)).toEqual({ supported: false, name: null });
    await inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" });
    expect(await saveAccountName(findVault("shared")!, "Mara B")).toBeNull();
    expect(seen.filter((s) => s.call.includes("/account/summary") || s.call.includes("/account/display-name"))).toEqual([{ call: "GET /account/summary", body: undefined }]);
    expect(localStorage.getItem("parachute.sharing.from")).toBe("Mara B");
  });
  it("Cloud with its account name: read from GET /account/summary, kept with PUT /account/display-name, and Sharing's people say it", async () => {
    saveVault({ ...rec, issuer: "https://c2.example", tokenEndpoint: "https://c2.example/oauth/token" });
    let kept: string | null = null;
    const seen = cloud((method, path, body) => {
      if (method === "PUT" && path === "/account/display-name") { kept = (body as { display_name: string }).display_name; return new Response(JSON.stringify({ display_name: kept })); }
      if (method === "GET" && path === "/account/summary") return new Response(JSON.stringify({ email: "mara@example.com", handle: "mara", display_name: kept, plan: "free" }));
      return new Response(null, { status: 404 });
    }, "https://c2.example");
    expect(await accountName(findVault("shared")!)).toEqual({ supported: true, name: null });
    expect(await saveAccountName(findVault("shared")!, "  Mara  ")).toBe("Mara");
    expect(seen.find((s) => s.call === "PUT /account/display-name")?.body).toEqual({ display_name: "Mara" });
    expect(await accountName(findVault("shared")!)).toEqual({ supported: true, name: "Mara" });
    expect(await vaultPeople(findVault("shared")!)).toMatchObject({ from: "Mara", byEmail: true });
    // an invite under the name the account has asks nothing more of /account/display-name
    const before = seen.filter((s) => s.call === "PUT /account/display-name").length;
    await inviteTo(findVault("shared")!, "Priya", "Mara", { email: "priya@example.com", can: "write" });
    expect(seen.filter((s) => s.call === "PUT /account/display-name").length).toBe(before);
    // a name the hubs refuse isn't sent
    await expect(saveAccountName(findVault("shared")!, "you")).rejects.toThrow(/1 to 40 characters/);
    expect(nameProblem("Mara")).toBeNull();
  });
  it("PUT /account/display-name: the name as Cloud cleaned it is kept; a 2xx that doesn't echo it still counts as kept", async () => {
    saveVault({ ...rec, issuer: "https://clean.example", tokenEndpoint: "https://clean.example/oauth/token" });
    let echo = true;
    cloud((method, path) => {
      if (method === "PUT" && path === "/account/display-name") return echo ? new Response(JSON.stringify({ display_name: "Dee Dee" })) : new Response(null, { status: 204 });
      return new Response(JSON.stringify({ display_name: null }));
    }, "https://clean.example");
    expect(await saveAccountName(findVault("shared")!, "Dee   Dee")).toBe("Dee Dee");
    expect(localStorage.getItem("parachute.sharing.from")).toBe("Dee Dee");
    expect(await accountName(findVault("shared")!)).toEqual({ supported: true, name: "Dee Dee" });
    echo = false;
    expect(await saveAccountName(findVault("shared")!, "Mara")).toBe("Mara");
    expect(await accountName(findVault("shared")!)).toEqual({ supported: true, name: "Mara" });
  });
  it("an invite under the name as typed, which Cloud keeps folded, asks no PUT again; a PUT refused after the summary said it keeps one doesn't hide it", async () => {
    saveVault({ ...rec, issuer: "https://fold.example", tokenEndpoint: "https://fold.example/oauth/token" });
    let refuse = false;
    const seen = cloud((method, path, body) => {
      if (method === "PUT" && path === "/account/display-name") return refuse ? new Response(null, { status: 404 }) : new Response(JSON.stringify({ display_name: (body as { display_name: string }).display_name.replace(/ +/g, " ") }));
      return new Response(JSON.stringify({ display_name: "Dee Dee" }));
    }, "https://fold.example");
    expect(await accountName(findVault("shared")!)).toEqual({ supported: true, name: "Dee Dee" });
    await inviteTo(findVault("shared")!, "Priya", "Dee   Dee", { email: "priya@example.com", can: "write" });
    expect(seen.filter((s) => s.call === "PUT /account/display-name")).toHaveLength(0);
    expect(localStorage.getItem("parachute.sharing.from")).toBe("Dee Dee");
    refuse = true;
    await expect(saveAccountName(findVault("shared")!, "Mara")).rejects.toThrow(/didn't take your name/);
    expect(await accountName(findVault("shared")!)).toEqual({ supported: true, name: "Dee Dee" });
  });
  it("direct PUT /account/display-name returning 404 marks the door unsupported cleanly and keeps the name on this device", async () => {
    saveVault({ ...rec, issuer: "https://put404.example", tokenEndpoint: "https://put404.example/oauth/token" });
    const seen = cloud(null, "https://put404.example");
    expect(await saveAccountName(findVault("shared")!, "Mara")).toBeNull();
    expect(await accountName(findVault("shared")!)).toEqual({ supported: false, name: "Mara" });
    expect(seen.filter((s) => s.call.includes("/account/summary") || s.call.includes("/account/display-name"))).toEqual([{ call: "PUT /account/display-name", body: { display_name: "Mara" } }]);
    expect(localStorage.getItem("parachute.sharing.from")).toBe("Mara");
  });
  it("a box keeps no account name: the device's, and nothing is asked", async () => {
    saveVault({ ...rec, issuer: "https://box.example", tokenEndpoint: "https://box.example/oauth/token", door: undefined } as never);
    const seen = cloud(null, "https://box.example");
    localStorage.setItem("parachute.sharing.from", "Aaron");
    expect(await accountName(findVault("shared")!)).toEqual({ supported: false, name: "Aaron" });
    expect(await saveAccountName(findVault("shared")!, "Aaron")).toBeNull();
    expect(seen).toEqual([]);
  });

});

describe("an invite preview as the hub reads it (inviteFrom)", () => {
  it("needs a vault named as text; the rest defaults (a level it doesn't say stays unsaid, which reads as read)", () => {
    for (const vault of ["", 7, null, { x: 1 }]) expect(inviteFrom({ vault, name: "Ann" }), String(vault)).toBeNull();
    expect(inviteFrom({ vault: "recipes", name: "Ann" })).toMatchObject({ vault: "recipes", can: "", from: null });
    expect(inviteLevel(inviteFrom({ vault: "recipes", name: "Ann" })!.can)).toBe("read");
  });
  it("a personal door shares through Cloud's sharing door, as it did when it said \"cloud\" (T-1137); a box doesn't", () => {
    const at = (door?: "cloud" | "personal") => ({ key: "k", issuer: "https://me.example", vault: "v", tokenEndpoint: "", clientId: "", accessToken: "", scope: "", addedAt: "", ...(door ? { door } : {}) });
    expect([sharesByEmail(at("cloud")), sharesByEmail(at("personal")), sharesByEmail(at())]).toEqual([true, true, false]);
  });
  it("each level core 0.9.2 says of an invite's role (read, member, write) reads as what it lets you do", () => {
    expect(["read only", "read and write", "read, write and manage"].map((can) => inviteLevel(inviteFrom({ vault: "v", name: "Ann", can })!.can))).toEqual(["read", "write", "write"]);
  });
  it("is Cloud's mailed invite only with the address it mails to", () => {
    expect(inviteFrom({ vault: "v", name: "Ann", join: "email", email: "ann@example.com" })).toMatchObject({ join: "email", email: "ann@example.com" });
    for (const email of [undefined, "", 7]) expect(inviteFrom({ vault: "v", name: "Ann", join: "email", email })).not.toHaveProperty("join");
  });
});

describe("acceptWithCode: a code the door took is accepted, whatever it names", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answering = (body: unknown, status = 200) => vi.stubGlobal("fetch", (async () => new Response(body === null ? null : JSON.stringify(body), { status })) as typeof fetch);
  it("an answer with no vault in it is still a yes (the code is spent): the invite's own vault opens", async () => {
    answering({ can: "write", signed_in: true });
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).resolves.toEqual({ can: "write", signed_in: true });
  });
  it("a vault named in a way that isn't a vault's name is left out", async () => {
    answering({ vault: "a vault:b:write", can: "read", signed_in: false });
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).resolves.toEqual({ can: "read", signed_in: false });
  });
  it("a level it says is read as an invite's is (a box's \"read and write\"; one it doesn't know is read), and one it doesn't say is left to the invite's", async () => {
    answering({ vault: "shared", can: "admin", signed_in: true });
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).resolves.toEqual({ vault: "shared", can: "read", signed_in: true });
    answering({ vault: "shared", can: "read and write", signed_in: true });
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).resolves.toEqual({ vault: "shared", can: "write", signed_in: true });
    answering({ vault: "shared", signed_in: true });
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).resolves.toEqual({ vault: "shared", signed_in: true });
  });
  it("a page some host answers in its place (not the door's JSON) is no answer: the code isn't taken as spent", async () => {
    vi.stubGlobal("fetch", (async () => new Response("<!doctype html><p>app</p>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch);
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).rejects.toThrow("That Parachute's answer about the invite couldn't be read.");
  });
  it("a host's own error page is no answer either, in the same words", async () => {
    vi.stubGlobal("fetch", (async () => new Response("<!doctype html><p>405</p>", { status: 405, headers: { "content-type": "text/html" } })) as typeof fetch);
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).rejects.toThrow("That Parachute's answer about the invite couldn't be read.");
  });
  it.each([400, 403, 404])("an HTML %i (a host's page or a firewall's) is no answer: the door answers JSON", async (status) => {
    vi.stubGlobal("fetch", (async () => new Response("<!doctype html>", { status, headers: { "content-type": "text/html" } })) as typeof fetch);
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).rejects.toMatchObject({ code: "not_the_door" });
  });
  it.each([429, 500])("a CDN's HTML %i keeps its status", async (status) => {
    vi.stubGlobal("fetch", (async () => new Response("<!doctype html>", { status, headers: { "content-type": "text/html" } })) as typeof fetch);
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).rejects.toMatchObject({ code: String(status) });
  });
  it("a CDN's error page in front of the door keeps its status (the code may have gone through)", async () => {
    vi.stubGlobal("fetch", (async () => new Response("<!doctype html><p>timeout</p>", { status: 524, headers: { "content-type": "text/html" } })) as typeof fetch);
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).rejects.toMatchObject({ message: "That Parachute didn't answer (524).", code: "524" });
  });
  it("a yes with no body it could read (empty, cut off) is still a yes", async () => {
    answering(null, 204);
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).resolves.toEqual({ signed_in: false });
  });
  it("a refusal is a no, with the door's own code", async () => {
    answering({ error: "bad_code", message: "That code didn't work." }, 400);
    await expect(acceptWithCode("https://cloud.example", "C".repeat(43), "123456")).rejects.toMatchObject({ message: "That code didn't work.", code: "bad_code" });
  });
});
