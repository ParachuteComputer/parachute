// The start on a device whose key store holds the sign-ins: nothing of the app runs before they are read, and a key
// store that can't be opened is said, with a way on.
import { useEffect, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OpenSignIns } from "./OpenSignIns";
import { _restartTokensForTest, listVaults, VAULTS_KEY } from "../vault/store";

let answer: () => Promise<unknown>;
let problemAnswer: () => Promise<string | null> = () => Promise.resolve(null);
beforeEach(() => {
  _restartTokensForTest();
  problemAnswer = () => Promise.resolve(null);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
    invoke: (cmd: string) => (cmd === "vault_tokens_get" ? answer() : cmd === "vault_tokens_problem" ? problemAnswer() : Promise.resolve(null)),
  };
  localStorage.setItem(VAULTS_KEY, JSON.stringify([{ key: "home", issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", scope: "", addedAt: "", inKeyStore: true }]));
});
afterEach(() => { cleanup(); localStorage.clear(); delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; vi.restoreAllMocks(); });

const App = () => <p>token: {listVaults()[0]!.accessToken || "none"}</p>;
const kept = { "https://hub.example home": { accessToken: "a", refreshToken: "r" } };

it("draws the app only once the sign-ins are read, and says what it waits for when that is slow", async () => {
  let unlock = (_: unknown) => {};
  answer = () => new Promise((r) => { unlock = r; });
  render(<OpenSignIns><App /></OpenSignIns>);
  expect(document.body.textContent).toBe("");
  await screen.findByText(/^Waiting for this device's key store/, {}, { timeout: 5000 });
  expect(screen.queryByText(/^token:/)).toBeNull();
  // a prompt that never shows doesn't keep the person out
  screen.getByRole("button", { name: "Open without them" });
  unlock(kept);
  await screen.findByText("token: a");
});

it("keeps the app open once the person opened it without them, when the key store then refuses", async () => {
  let refuse = (_: unknown) => {};
  answer = () => new Promise((_, no) => { refuse = no; });
  render(<OpenSignIns><App /></OpenSignIns>);
  fireEvent.click(await screen.findByRole("button", { name: "Open without them" }, { timeout: 5000 }));
  refuse("locked");
  await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 20));
  screen.getByText("token: none");
});

it("says a key store that can't be opened, tries again, or opens without the sign-ins", async () => {
  answer = () => Promise.reject("locked");
  render(<OpenSignIns><App /></OpenSignIns>);
  await screen.findByText(/couldn't be opened/);
  answer = () => Promise.resolve(kept);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("token: a");

  cleanup(); _restartTokensForTest();
  answer = () => Promise.reject("locked");
  render(<OpenSignIns><App /></OpenSignIns>);
  fireEvent.click(await screen.findByRole("button", { name: "Open without them" }));
  await screen.findByText("token: none");
});

it("surfaces corrupt or unreadable vault tokens without bricking startup and dismissing keeps App mounted", async () => {
  answer = () => Promise.resolve({});
  problemAnswer = () => Promise.resolve("The sign-ins kept in this device's key store couldn't be read. Sign in again to restore them.");
  let mounts = 0;
  function StatefulApp() {
    const [draft, setDraft] = useState("");
    useEffect(() => { mounts++; }, []);
    return (
      <>
        <p>token: {listVaults()[0]!.accessToken || "none"}</p>
        <input aria-label="draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
      </>
    );
  }
  render(<OpenSignIns><StatefulApp /></OpenSignIns>);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/couldn't be read\. Sign in again/);
  // App still mounts with the missing sign-in treated as absent so the user can sign in again.
  screen.getByText("token: none");
  expect(console.warn).toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("draft"), { target: { value: "keep me" } });
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
  screen.getByText("token: none");
  expect((screen.getByLabelText("draft") as HTMLInputElement).value).toBe("keep me");
  expect(mounts).toBe(1);
});
