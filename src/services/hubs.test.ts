// The hubs no applet reaches as a service (services/hubs.ts): a personal door's public name is its issuer's hub too.
import { afterEach, expect, it } from "vitest";
import { saveVault } from "../vault/store";
import { hubCheck, knownHubs } from "./hubs";

afterEach(() => localStorage.clear());

it("lists a personal door by its issuer and its public name, once each", () => {
  const issuer = "https://me.workers.example", pub = "https://parachute.me.example";
  for (const vault of ["home", "work"]) saveVault({ issuer, vault, tokenEndpoint: `${issuer}/oauth/token`, clientId: "c", accessToken: "t", scope: "", addedAt: "", door: "personal", publicOrigin: pub });
  saveVault({ issuer: "https://box.example", vault: "notes", tokenEndpoint: "https://box.example/oauth/token", clientId: "c", accessToken: "t", scope: "", addedAt: "" });
  expect(knownHubs().sort()).toEqual([issuer, "https://box.example", pub].sort());
  const known = hubCheck();
  expect(known("https://PARACHUTE.me.example")).toBe(true);
  expect(known("https://other.example")).toBe(false);
  // where a vault's token goes is the hub's too, confirmed as its public name here or not
  saveVault({ issuer: "https://id.next.example", vault: "team", tokenEndpoint: "https://id.next.example/t", clientId: "c", accessToken: "t", scope: "", addedAt: "", url: "https://notes.next.example/vault/team" });
  expect(hubCheck()("https://notes.next.example")).toBe(true);
});
