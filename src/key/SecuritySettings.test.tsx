import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SecuritySettings from "./SecuritySettings";
import { DEFAULTS, type LevelsStatus } from "../shell/levelRules";
import type { Native } from "../services/native";

let status: LevelsStatus = { levels: { ...DEFAULTS }, passcode: false, locked: false, left_ms: null };

vi.mock("../services/native", () => ({
  nativeNow: vi.fn(async () => ({ levelsStatus: vi.fn(async () => status) }) as unknown as Native),
}));
vi.mock("../shell/homeSettings", () => ({
  useSettings: () => ({ bundle: { id: "start", name: "Parachute's own", live: undefined } }),
  changeSecurity: vi.fn(async () => {}),
}));

afterEach(() => { cleanup(); status = { levels: { ...DEFAULTS }, passcode: false, locked: false, left_ms: null }; });

const joinRow = () => screen.queryByRole("group", { name: "Joining a network" });

describe("the Joining a network row (T-616)", () => {
  it("is hidden when no applet asks to join a network and it is at its default", async () => {
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(screen.getByRole("group", { name: "Approval cards" })).toBeTruthy());
    expect(joinRow()).toBeNull();
  });

  it("shows when an applet asks to join a network", async () => {
    render(<SecuritySettings join />);
    await waitFor(() => expect(joinRow()).toBeTruthy());
  });

  it("shows, as set, when it was set away from its default", async () => {
    status = { ...status, levels: { ...DEFAULTS, join: "unlock" } };
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(joinRow()).toBeTruthy());
    expect(joinRow()!.querySelector('button[aria-pressed="true"]')?.textContent).toBe("Unlock");
  });
});
