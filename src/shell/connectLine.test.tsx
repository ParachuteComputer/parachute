// "Your AI isn't connected yet" at the top of Vault (newApplets.ts useConnectLine). It goes once an AI has written in the
// home vault, as the vault's writers say. Before, the writers were read once a session, so the line stayed after the AI
// was connected and had written notes, until a reload (T-476 walk, dev 22-vault-after-ai). Only the hub is faked here.
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";
import { dropAllKept, keptFetch } from "../vault/readCache";
import { hideConnectLine, useConnectLine } from "./newApplets";

afterEach(() => { vi.unstubAllGlobals(); dropAllKept(); localStorage.clear(); });

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/** A hub whose list of writers is the person alone until `aiWrites()`: then an AI's key is on it too. */
function hub() {
  let ai = false, asked = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const u = String(input instanceof Request ? input.url : input);
    if (/\/api\/writers/.test(u)) {
      asked++;
      return json({ writers: [{ via: "key:phone", name: "Parachute", kind: "person" }, ...(ai ? [{ via: "key:claude", name: "Claude", kind: "app" }] : [])] });
    }
    return json([]);
  });
  return { aiWrites: () => { ai = true; }, asked: () => asked };
}

const home = (vault: string) => {
  const rec = saveVault({ issuer: "https://hub.example", vault, tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", refreshToken: "r", scope: `vault:${vault}:write`, addedAt: "2026-11-30T00:00:00Z" });
  setWhose(rec, "mine");
  return rec;
};

describe("Vault's Connect line", () => {
  it("goes when the person comes back to the app after their AI wrote in the vault, with no reload", async () => {
    const h = hub();
    const rec = home("line-back");
    const { result } = renderHook(() => useConnectLine(rec));
    await waitFor(() => expect(result.current).toBe(true));
    // the person connects their AI in another app; it writes; they come back
    h.aiWrites();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(result.current).toBe(false));
  });

  it("goes when a read of the vault comes back changed (the AI's notes arriving), with no reload", async () => {
    const h = hub();
    const rec = home("line-fresh");
    const { result } = renderHook(() => useConnectLine(rec));
    await waitFor(() => expect(result.current).toBe(true));
    const before = h.asked();
    h.aiWrites();
    // the vault's list, read twice through the copies kept of reads: the second answer differs (the AI's notes)
    let notes = 0;
    const read = keptFetch(rec.key, "https://hub.example", async () => json([{ id: `n${++notes}` }]), async () => "alive");
    await read("https://hub.example/vault/line-fresh/api/notes?limit=50", { cache: "reload" });
    await act(async () => { await read("https://hub.example/vault/line-fresh/api/notes?limit=50", { cache: "reload" }); });
    await waitFor(() => expect(result.current).toBe(false));
    expect(h.asked()).toBeGreaterThan(before);
  });

  it("stays while the vault's writers are the person alone, and asks the hub nothing more while nothing happens", async () => {
    const h = hub();
    const rec = home("line-stays");
    const { result } = renderHook(() => useConnectLine(rec));
    await waitFor(() => expect(result.current).toBe(true));
    const after = h.asked();
    await new Promise((r) => setTimeout(r, 50));
    expect(h.asked()).toBe(after);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(h.asked()).toBe(after + 1));
    expect(result.current).toBe(true);
  });

  it("asks the hub nothing when the person comes back while the line isn't showing (hidden, or someone else's vault)", async () => {
    const h = hub();
    const rec = home("line-hidden");
    const { result } = renderHook(() => useConnectLine(rec));
    await waitFor(() => expect(result.current).toBe(true));
    act(() => { hideConnectLine(rec.key); });
    expect(result.current).toBe(false);
    const theirs = home("line-theirs");
    setWhose(theirs, "theirs");
    renderHook(() => useConnectLine(theirs));
    await new Promise((r) => setTimeout(r, 20));
    const after = h.asked();
    act(() => { dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    await new Promise((r) => setTimeout(r, 50));
    expect(h.asked()).toBe(after);
  });
});
