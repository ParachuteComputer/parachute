// The Parachute that serves this page (vault/hosted.ts): read from the page's own origin, believed only about itself.
import { afterEach, describe as group, expect, it } from "vitest";
import { forgetHosted, hostedFrom, hostedNow, readHosted, servedBy } from "./hosted";
import { onCloud } from "./onCloud";
import { describe } from "./parachute";
import { vaultNamed } from "./signInFlow";

const json = (body: unknown, type = "application/json") => (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": type } })) as unknown as typeof fetch;
const answering = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
afterEach(forgetHosted);

group("hostedFrom", () => {
  it("takes the hub a descriptor names, and whether it is Parachute Cloud or personal", () => {
    expect(hostedFrom({ issuer: "https://cloud.parachute.computer", door: "cloud" })).toEqual({ hub: "https://cloud.parachute.computer", cloud: true });
    // a personal door (T-1137) is no hosted Cloud: no Cloud first screen, no Cloud naming
    expect(hostedFrom({ issuer: "https://id.me.example", door: "personal" })).toEqual({ hub: "https://id.me.example", cloud: false });
    expect(hostedFrom({ issuer: "https://hub.example/", door: "unknown" })).toEqual({ hub: "https://hub.example", cloud: false });
    expect(hostedFrom({ issuer: "https://hub.example/" })).toEqual({ hub: "https://hub.example", cloud: false });
    expect(hostedFrom({ issuer: "http://127.0.0.1:1939" })).toEqual({ hub: "http://127.0.0.1:1939", cloud: false });
  });
  it("is nothing for anything that isn't a hub's plain address", () => {
    for (const bad of [null, "x", [], {}, { issuer: 7 }, { issuer: "http://hub.example" }, { issuer: "https://u:p@hub.example" }, { issuer: "javascript:alert(1)" }, { issuer: "x".repeat(400) }]) expect(hostedFrom(bad)).toBeNull();
  });
});

group("readHosted", () => {
  it("a host with no answer this time (the network, a 503, a 429) isn't kept as no host: the next ask asks again", async () => {
    let n = 0;
    const flaky = (async () => {
      n++;
      if (n === 1) throw new TypeError("network");
      if (n === 2) return new Response("busy", { status: 503 });
      if (n === 3) return new Response("slow down", { status: 429 });
      return new Response(JSON.stringify({ issuer: "https://cloud.parachute.computer", door: "cloud" }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    expect(await readHosted(flaky)).toBeNull();
    expect(await readHosted(flaky)).toBeNull();
    expect(await readHosted(flaky)).toBeNull();
    expect(hostedNow()).toBeNull();
    expect(await readHosted(flaky)).toEqual({ hub: "https://cloud.parachute.computer", cloud: true });
    expect(n).toBe(4);
    // a definite answer is kept: no fifth ask
    expect(await readHosted(flaky)).toEqual({ hub: "https://cloud.parachute.computer", cloud: true });
    expect(n).toBe(4);
  });
  it("asks the page's own origin once, and keeps the answer for the tab", async () => {
    let asked = 0;
    const f = (async (input: RequestInfo | URL) => { asked++; expect(String(input)).toBe(`${location.origin}/.well-known/parachute-account`); return new Response(JSON.stringify({ issuer: "https://stage.example", door: "cloud" }), { headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch;
    expect(hostedNow()).toBeNull();
    expect(await readHosted(f)).toEqual({ hub: "https://stage.example", cloud: true });
    expect(await readHosted(f)).toEqual({ hub: "https://stage.example", cloud: true });
    expect(asked).toBe(1);
    expect(servedBy("https://stage.example")).toBe(true);
    expect(servedBy("https://other.example")).toBe(false);
  });
  it("keeps door: 'personal' out of onCloud even when the personal hub serves the page", async () => {
    const personal = "https://id.me.example";
    expect(await readHosted(json({ issuer: personal, door: "personal" }))).toEqual({ hub: personal, cloud: false });
    expect(onCloud({ issuer: personal, door: "personal" })).toBe(false);
    expect(servedBy(personal)).toBe(true);
  });
  it("a plain file host answers its own page to any address: that is no Parachute", async () => {
    expect(await readHosted(json("<!doctype html><div id=root></div>", "text/html"))).toBeNull();
    expect(hostedNow()).toBeNull();
  });
  it("a host that doesn't answer is none, and nothing throws", async () => {
    expect(await readHosted((async () => { throw new TypeError("no network"); }) as unknown as typeof fetch)).toBeNull();
  });
});

group("what a hub says of itself, on the page it serves", () => {
  const hub = "https://identity.hub.example", vaults = "https://vaults.hub.example/vault/{name}";
  const d = { issuer: hub, door: "cloud", account_mcp_endpoint: `${hub}/account/mcp`, vault_url_template: vaults };
  it("serving this page moves no token: its vaults are on another host only when it lists that host", async () => {
    await readHosted(json({ issuer: hub, door: "cloud" }));
    expect((await describe(hub, answering(d))).vaultTemplate).toBe(`${hub}/vault/{name}`);
    expect((await describe(hub, answering({ ...d, bound_origins: [hub, "https://vaults.hub.example"] }))).vaultTemplate).toBe(vaults);
    // and never in the clear
    expect((await describe(hub, answering({ ...d, bound_origins: [hub, "http://vaults.hub.example"], vault_url_template: "http://vaults.hub.example/vault/{name}" }))).vaultTemplate).toBe(`${hub}/vault/{name}`);
  });
  it("Parachute Cloud's staging, which lists none, keeps its vaults on its own second host and no other", async () => {
    const at = (x: string) => `https://parachute-${x}-staging.parachute-staging.workers.dev`;
    const says = (t: string) => describe(at("identity"), answering({ issuer: at("identity"), door: "cloud", vault_url_template: t }));
    expect((await says(`${at("vault-do")}/vault/{name}`)).vaultTemplate).toBe(`${at("vault-do")}/vault/{name}`);
    expect((await says(`${at("other")}/vault/{name}`)).vaultTemplate).toBe(`${at("identity")}/vault/{name}`);
  });
});

group("vaultNamed", () => {
  it("reads a vault's name from the address its Parachute writes for it, and nothing from any other address", () => {
    const t = "https://my.parachute.computer/vault/{name}";
    expect(vaultNamed(t, "https://my.parachute.computer/vault/home")).toBe("home");
    expect(vaultNamed(t, "https://my.parachute.computer/vault/home/")).toBe("home");
    expect(vaultNamed("https://{name}.vaults.example", "https://garden.vaults.example")).toBe("garden");
    for (const bad of ["https://evil.example/vault/home", "https://my.parachute.computer/vault/", "https://my.parachute.computer/vault/a/b", "https://my.parachute.computer/vault/..", "https://my.parachute.computer/vault/%ZZ", "https://my.parachute.computer/vault/Home Vault"]) expect(vaultNamed(t, bad), bad).toBeNull();
    expect(vaultNamed("https://my.parachute.computer/vault", "https://my.parachute.computer/vault")).toBeNull();
  });
});
