// The start on a device whose key store holds the sign-ins: nothing of the app runs before they are read, and a key
// store that can't be opened is said, with a way on.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OpenSignIns } from "./OpenSignIns";
import { _restartTokensForTest, listVaults, VAULTS_KEY } from "../vault/store";

let answer: () => Promise<unknown>;
beforeEach(() => {
  _restartTokensForTest();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: (cmd: string) => (cmd === "vault_tokens_get" ? answer() : Promise.resolve(null)) };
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
