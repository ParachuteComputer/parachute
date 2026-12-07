import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import Workbench from "./Workbench";

describe("/workbench interactive prototype", () => {
  it("renders Split Before/After on Comms and switches screens & live taste toggles", () => {
    render(
      <MemoryRouter initialEntries={["/workbench?screen=comms&view=split&frame=phone"]}>
        <Workbench />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("workbench-root")).toBeTruthy();
    expect(screen.getByLabelText("Before — today's kit")).toBeTruthy();
    expect(screen.getByLabelText("After — proposed design system")).toBeTruthy();

    const screenGroup = screen.getByRole("group", { name: "Screen" });

    // Switch to Vault and open the long prose note
    fireEvent.click(within(screenGroup).getByRole("button", { name: "Vault" }));
    const noteButtons = screen.getAllByText("Field Notes on Quiet Software");
    expect(noteButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(noteButtons[0]);
    expect(screen.getAllByText(/Three voices, never five/).length).toBeGreaterThanOrEqual(2);

    // Switch to Settings -> Look and toggle Daylight live
    fireEvent.click(within(screenGroup).getByRole("button", { name: "Settings → Look" }));
    const daylightSwitch = screen.getByRole("switch");
    expect(daylightSwitch.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(daylightSwitch);
    expect(daylightSwitch.getAttribute("aria-checked")).toBe("true");
  });
});
