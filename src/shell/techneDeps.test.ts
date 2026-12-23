// The shell's Techne on Techne's own sign-in page (no key on the device): what goes to Rust (techne_oauth.rs, answered
// here at the native boundary), when the screen is asked to offer Sign in, and the first write signing in once more
// with that write added before it is held.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { techneDeps } from "./techneDeps";
import { setTechneInvoke, takeTechneReturn } from "../services/techneOauth";
import { PARACHUTE_CLIENT_ID, type Techne } from "../applet/techne";

const T: Techne = { at: "https://techne.computer/", can: ["read", "follow"] };
type Asked = { cmd: string; args: Record<string, unknown> };
let asked: Asked[];
let answer: (cmd: string, args: Record<string, unknown>) => unknown;
beforeEach(() => {
  localStorage.clear();
  // in the app: Techne's own page is only there
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  asked = [];
  setTechneInvoke(async <R,>(cmd: string, args?: Record<string, unknown>) => { asked.push({ cmd, args: args ?? {} }); const a = answer(cmd, args ?? {}); if (a instanceof Error) throw { code: a.name, message: a.message }; return a as R; });
});
afterEach(() => { setTechneInvoke(null); delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; });

const shell = (over: { needsSignIn?: () => void } = {}) => techneDeps({
  techne: T, name: "Garden", subject: "s1",
  now: () => ({ grantKey: "g1", code: "c", asks: "a", approval: { hub: "https://hub.example", vault: "v", record: "r", applet: "x" }, under: null, circles: [] }),
  confirm: async () => "yes", shell: () => { throw new Error("no sheet in this test"); },
  hasKey: async () => false, ...over,
});
const refused = (code: string) => Object.assign(new Error("Sign in to Techne first."), { name: code });
const scopes = (a: Asked) => (a.args.services as { scope: string }[]).map((s) => s.scope).join(" ");

describe("Techne on its own sign-in page", () => {
  it("a read goes to Rust on the read service, as Parachute's client at pds.techne.town; never the key's broker", async () => {
    answer = () => ({ status: 200, body: { handle: "maya" } });
    const d = shell();
    expect(await d.route()).toBe("page");
    const r = await d.send("GET", "social.scenius.getProfile", { actor: "did:plc:x" }, undefined);
    expect(r).toEqual({ status: 200, body: { handle: "maya" } });
    expect(asked).toHaveLength(1);
    const a = asked[0];
    expect(a.cmd).toBe("techne_oauth_call");
    expect(a.args).toMatchObject({ subject: "s1", xrpc: "https://pds.techne.town/xrpc/", method: "GET", path: "social.scenius.getProfile?actor=did%3Aplc%3Ax", body: null });
    expect(a.args.service).toMatchObject({ client: PARACHUTE_CLIENT_ID, proxy: "did:web:techne.computer#atproto_appview" });
    expect((a.args.service as { scope: string }).scope).toContain("rpc:social.scenius.getProfile?aud=did:web:techne.computer%23atproto_appview");
  });

  it("with no sign-in kept, the screen is asked to offer Sign in, and nothing opens by itself", async () => {
    answer = () => refused("needs_sign_in");
    let offered = 0;
    const d = shell({ needsSignIn: () => { offered++; } });
    const r = await d.send("GET", "social.scenius.getProfile", {}, undefined);
    expect(r.status).toBe(401);
    expect(offered).toBe(1);
    expect(asked.map((a) => a.cmd)).toEqual(["techne_oauth_call"]);
    await expect(d.me()).rejects.toThrow("Sign in to Techne first.");
  });

  it("Sign in asks for reading only, until a write is held", async () => {
    answer = (cmd) => (cmd === "techne_oauth_begin" ? "state-1" : null);
    const d = shell();
    const p = d.signIn();
    await new Promise((r) => setTimeout(r, 0));
    const begin = asked.find((a) => a.cmd === "techne_oauth_begin")!;
    expect(scopes(begin)).toContain("getProfile");
    expect(scopes(begin)).not.toContain("offerConnection");
    answer = () => ({ state: "state-1", ok: true, code: null, message: null, signed: { subject: "s1", sub: "did:plc:maya", handle: "maya.techne.town", scope: "atproto" } });
    await takeTechneReturn("computer.parachute:/techne/callback?state=state-1");
    await expect(p).resolves.toMatchObject({ sub: "did:plc:maya" });
  });

  it("the first write signs in once more with following added, and is held only once that came back", async () => {
    answer = (cmd) => (cmd === "techne_oauth_begin" ? "state-2" : null);
    const d = shell();
    expect((await d.held()).has("follow")).toBe(false);
    const granting = d.grant("follow");
    await new Promise((r) => setTimeout(r, 0));
    const begin = asked.find((a) => a.cmd === "techne_oauth_begin")!;
    expect(scopes(begin)).toContain("rpc:social.scenius.offerConnection");
    expect(scopes(begin)).toContain("rpc:social.scenius.getProfile");
    expect((await d.held()).has("follow")).toBe(false);
    // the person cancels on Techne's page: nothing is held
    answer = () => ({ state: "state-2", ok: false, code: "cancelled", message: "You didn't allow it on Techne's page.", signed: null });
    await takeTechneReturn("computer.parachute:/techne/callback?state=state-2");
    await expect(granting).rejects.toThrow("You didn't allow it");
    expect((await d.held()).has("follow")).toBe(false);
    // again, and this time it comes back: held
    answer = (cmd) => (cmd === "techne_oauth_begin" ? "state-3" : null);
    const again = d.grant("follow");
    await new Promise((r) => setTimeout(r, 0));
    answer = () => ({ state: "state-3", ok: true, code: null, message: null, signed: { subject: "s1", sub: "did:plc:maya", handle: null, scope: "atproto" } });
    await takeTechneReturn("computer.parachute:/techne/callback?state=state-3");
    await again;
    expect((await d.held()).has("follow")).toBe(true);
  });
  it("outside the app (a browser tab, the test build's signer) it stays on the key's broker, never Rust's page route", async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    answer = () => { throw new Error("no native side here"); };
    const d = shell();
    expect(await d.route()).toBe("key");
    await expect(d.send("GET", "social.scenius.getProfile", {}, undefined)).rejects.toThrow("Techne needs the Parachute app");
    expect(asked).toEqual([]);
  });
});
