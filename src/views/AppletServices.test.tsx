// AppletServices must read the token file (tokenHas / oauthStatus) before asking tokensProblem(),
// so corruption discovered on that first read is surfaced rather than returning null.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppletEntry } from "../applet/discovery";
import type { Native } from "../services/native";

const fakeRef = { current: null as Native | null };
vi.mock("../services/native", async () => {
  const actual = await vi.importActual<typeof import("../services/native")>("../services/native");
  return { ...actual, nativeNow: () => Promise.resolve(fakeRef.current) };
});

import AppletServices from "./AppletServices";

afterEach(() => { cleanup(); fakeRef.current = null; vi.restoreAllMocks(); });

const baseEntry = (services: AppletEntry["services"]): AppletEntry => ({
  noteId: "app-1",
  path: "Applets/Test",
  manifest: { contract: 2, id: "test", name: "Test", access: [] },
  services,
} as unknown as AppletEntry);

describe("AppletServices corruption notice ordering", () => {
  it("awaits tokenHas before calling tokensProblem and surfaces a notice discovered on read", async () => {
    const order: string[] = [];
    let problem: string | null = null;
    fakeRef.current = {
      tokenHas: async () => {
        order.push("tokenHas");
        await new Promise((r) => setTimeout(r, 15));
        problem = "Saved service sign-ins couldn't be read.";
        return false;
      },
      tokensProblem: async () => {
        order.push("tokensProblem");
        return problem;
      },
    } as unknown as Native;

    render(
      <AppletServices
        subject="home | app-1"
        allowed
        entry={baseEntry([{ id: "api", kind: "http", url: "https://api.example/", auth: "token" }])}
      />,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Saved service sign-ins couldn't be read.");
    expect(order).toEqual(["tokenHas", "tokensProblem"]);
  });

  it("awaits oauthStatus before calling tokensProblem and surfaces a notice discovered on read", async () => {
    const order: string[] = [];
    let problem: string | null = null;
    fakeRef.current = {
      oauthStatus: async () => {
        order.push("oauthStatus");
        await new Promise((r) => setTimeout(r, 15));
        problem = "Saved service sign-ins couldn't be read.";
        return false;
      },
      tokensProblem: async () => {
        order.push("tokensProblem");
        return problem;
      },
    } as unknown as Native;

    render(
      <AppletServices
        subject="home | app-1"
        allowed
        entry={baseEntry([{ id: "svc", kind: "http", url: "https://svc.example/api/", auth: "oauth2", oauth: { issuer: "https://svc.example", scope: ["read"] } }])}
      />,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Saved service sign-ins couldn't be read.");
    expect(order).toEqual(["oauthStatus", "tokensProblem"]);
  });

  it("does not show a stale corruption notice when the service's own token or sign-in is present", async () => {
    const tokensProblem = vi.fn(async () => "1 saved service sign-in couldn't be read.");
    fakeRef.current = {
      tokenHas: async () => true,
      oauthStatus: async () => true,
      tokensProblem,
    } as unknown as Native;

    render(
      <AppletServices
        subject="home | app-1"
        allowed
        entry={baseEntry([
          { id: "api", kind: "http", url: "https://api.example/", auth: "token" },
          { id: "svc", kind: "http", url: "https://svc.example/api/", auth: "oauth2", oauth: { issuer: "https://svc.example", scope: ["read"] } },
        ])}
      />,
    );

    await screen.findByText(/A token for api\.example is kept here\./);
    await screen.findByText(/Signed in to svc\.example\./);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tokensProblem).not.toHaveBeenCalled();
  });
});
