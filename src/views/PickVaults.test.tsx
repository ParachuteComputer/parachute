import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import AddParachute from "./AddParachute";
import PickVaults from "./PickVaults";
import type { VaultPick } from "../vault/signInFlow";

afterEach(() => { cleanup(); localStorage.clear(); });

describe("plain-words explanation wherever ownership is asked (T-617)", () => {
  it("AddParachute explains what Mine vs Someone else's means under Whose Parachute is this?", () => {
    render(<MemoryRouter><AddParachute /></MemoryRouter>);
    expect(screen.getByText("Whose Parachute is this?")).toBeTruthy();
    expect(screen.getByText(/setup and applets as your main vault/i)).toBeTruthy();
    expect(screen.getByText(/keeps its applets apart/i)).toBeTruthy();
  });

  it("PickVaults explains what marking vaults as yours vs someone else's means", () => {
    const pick: VaultPick = {
      hub: "https://self.example",
      vaults: ["aaron", "kim"],
      askMine: true,
      mine: ["aaron", "kim"],
      first: "aaron",
      home: true,
      go: async () => "https://self.example/oauth/authorize",
    };
    render(<PickVaults pick={pick} onCancel={() => {}} onError={() => {}} />);
    expect(screen.getByText("Which vaults on self.example are yours?")).toBeTruthy();
    expect(screen.getByText(/setup and applets as your main vault/i)).toBeTruthy();
    expect(screen.getByText(/applets are kept apart/i)).toBeTruthy();
  });
});
