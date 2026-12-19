// The first-vault step holds a sign-in token that can make vaults (T-476): it is ended however the person leaves.
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import FirstVault from "./FirstVault";
import type { FirstVault as First } from "../vault/signInFlow";
import { CLOUD } from "../vault/parachute";

afterEach(cleanup);
const step = (): First & { end: ReturnType<typeof vi.fn> } => ({ hub: "https://cloud.example", make: vi.fn(async () => "https://cloud.example/oauth/authorize"), end: vi.fn(async () => undefined) });
const tick = () => act(() => new Promise((r) => setTimeout(r, 5)));

describe("the first-vault screen ends its token when the person leaves", () => {
  it("leaving the screen (the bar's back) ends it once; StrictMode's second effect in development doesn't end it early", async () => {
    const f = step();
    const view = render(<StrictMode><FirstVault first={f} onError={() => {}} onCancel={() => {}} /></StrictMode>);
    await tick();
    expect(f.end).not.toHaveBeenCalled();
    view.unmount();
    await tick();
    expect(f.end).toHaveBeenCalled();
  });
  it("closing the app (the page hides) ends it", async () => {
    const f = step();
    render(<FirstVault first={f} onError={() => {}} onCancel={() => {}} />);
    window.dispatchEvent(new Event("pagehide"));
    expect(f.end).toHaveBeenCalledTimes(1);
  });
});

describe("first-vault naming affordance", () => {
  it("shows a warm placeholder, live slug preview, and submits the normalized name", async () => {
    const f = { ...step(), make: vi.fn(() => new Promise<string>(() => {})) };
    const { container } = render(<FirstVault first={f} onError={() => {}} onCancel={() => {}} />);
    const input = screen.getByLabelText("Its name") as HTMLInputElement;
    expect(input.placeholder).toBe("notes");

    fireEvent.change(input, { target: { value: "My Notes" } });
    expect(container.querySelector("#first-hint")!.textContent).toContain("It will be called my-notes.");

    fireEvent.submit(container.querySelector("form")!);
    await tick();
    expect(f.make).toHaveBeenCalledWith("my-notes");
  });

  it("shows live validation hints before submit and clears submit errors when edited", () => {
    const f = step();
    const { container } = render(<FirstVault first={f} onError={() => {}} onCancel={() => {}} />);
    const input = screen.getByLabelText("Its name") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "a" } });
    expect(screen.getByRole("status").textContent).toBe("Use at least 2 characters.");
    expect(container.querySelector("#first-hint")!.textContent).not.toContain("It will be called");

    fireEvent.submit(container.querySelector("form")!);
    expect(screen.getByRole("alert").textContent).toContain("at least 2");
    expect(f.make).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "!!!" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("plain letters");
  });

  it("keeps an underscore on a Parachute of one's own, and makes it a hyphen on Cloud (Cloud's names can't hold one)", async () => {
    for (const [hub, made] of [["https://box.example", "my_notes"], [CLOUD, "my-notes"]] as const) {
      const f = { ...step(), hub, make: vi.fn(() => new Promise<string>(() => {})) };
      const { container, unmount } = render(<FirstVault first={f} onError={() => {}} onCancel={() => {}} />);
      fireEvent.change(screen.getByLabelText("Its name"), { target: { value: "my_notes" } });
      fireEvent.submit(container.querySelector("form")!);
      await tick();
      expect(f.make, hub).toHaveBeenCalledWith(made);
      unmount();
    }
  });
});
