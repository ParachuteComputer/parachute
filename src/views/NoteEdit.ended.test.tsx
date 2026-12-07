// A guest whose sharing was ended (T-476 sims): the owner pressed End, the guest's open note asked again, and the editor
// said "Vault rejected the token (401: token has been revoked)". The vault refusing this device's sign-in, and the hub
// refusing to renew it, is what End does to a vault someone shared with you: the editor says so in plain words. Only the
// network is faked (the vault's door and the hub's token endpoint); the editor, the vault client and the store are real.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import NoteEdit from "./NoteEdit";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";

const rec = { issuer: "https://cloud.example", vault: "shared", url: "https://shared.cloud.example", tokenEndpoint: "https://cloud.example/oauth/token", clientId: "c",
  accessToken: "revoked", refreshToken: "r1", scope: "vault:shared:read vault:shared:write", addedAt: "", door: "cloud" as const };

/** The vault refuses the token; the hub answers the renewal with `token` (a refusal: End revoked it, or no answer at all). */
function door(token: "refused" | "unreachable") {
  vi.stubGlobal("fetch", (async (u: unknown) => {
    const url = String(u instanceof Request ? u.url : u);
    if (url.endsWith("/oauth/token")) {
      if (token === "unreachable") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ error: "invalid_grant", error_description: "token has been revoked" }), { status: 400 });
    }
    return new Response(JSON.stringify({ error: "unauthorized", message: "token has been revoked" }), { status: 401, headers: { "content-type": "application/json" } });
  }) as typeof fetch);
}
const open = () => render(<MemoryRouter initialEntries={["/v/shared/n/01M8R3VP7P9XW17EQQFZ6BS05B/edit"]}><Routes><Route path="/v/:vault/n/:id/edit" element={<NoteEdit />} /></Routes></MemoryRouter>);

describe("the editor, on a vault whose sign-in was refused and can't be renewed", () => {
  beforeEach(() => { localStorage.clear(); saveVault(rec); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("someone else's vault (shared with you): its owner may have ended your access, with working Sign in again and Settings links", async () => {
    setWhose(rec, "theirs");
    door("refused");
    open();
    const said = await screen.findByRole("alert");
    expect(said.textContent).toContain("You no longer reach shared. Its owner may have ended your access.");
    expect(screen.getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe("/add?hub=https%3A%2F%2Fcloud.example");
    expect(screen.getByRole("link", { name: "Remove in Settings" }).getAttribute("href")).toBe("/settings/vaults");
  });
  it("your own vault: Parachute's sign-in there has ended, with a working Sign in again link", async () => {
    setWhose(rec, "mine");
    door("refused");
    open();
    const said = await screen.findByRole("alert");
    expect(said.textContent).toContain("Parachute's sign-in to shared has ended.");
    expect(screen.getByRole("link", { name: "Sign in again" }).getAttribute("href")).toBe("/add?hub=https%3A%2F%2Fcloud.example");
  });
  it("a hub that doesn't answer the renewal: no guess about an ending", async () => {
    setWhose(rec, "theirs");
    door("unreachable");
    open();
    expect((await screen.findByRole("alert")).textContent).not.toMatch(/no longer reach|ended/);
  });
});
