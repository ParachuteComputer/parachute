// @vitest-environment jsdom
// Choice (T-476 coherence): a radio group a keyboard can use. The arrow keys move the choice and the focus with it;
// a value among none of the options still leaves one place for Tab to land.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Choice, Said } from "./parts";

afterEach(cleanup);
const OPTIONS = [{ value: "flowing", label: "Flowing", says: "Things move." }, { value: "still", label: "Still", says: "Nothing moves." }, { value: "slow", label: "Slow" }] as const;
function Motion({ start = "flowing" }: { start?: string }) {
  const [v, setV] = useState(start);
  return <Choice label="Motion" options={OPTIONS} value={v as never} onChange={setV} />;
}

describe("Choice", () => {
  it("says what the chosen one does, and the arrows move the choice and the focus", () => {
    render(<Motion />);
    const flowing = screen.getByRole("radio", { name: "Flowing" });
    expect(flowing.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Things move.")).toBeTruthy();
    flowing.focus();
    act(() => { fireEvent.keyDown(flowing, { key: "ArrowRight" }); });
    const still = screen.getByRole("radio", { name: "Still" });
    expect(still.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(still);
    expect(screen.getByText("Nothing moves.")).toBeTruthy();
    act(() => { fireEvent.keyDown(still, { key: "End" }); });
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Slow" }));
    act(() => { fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" }); });
    expect(document.activeElement).toBe(flowing);
  });
  it("a value among none of the options: the first is where Tab lands", () => {
    render(<Motion start="gone" />);
    expect(screen.getAllByRole("radio").map((b) => b.getAttribute("tabindex"))).toEqual(["0", "-1", "-1"]);
  });
});

describe("Said", () => {
  it("is on the page empty, and says the line with what follows when there is one", () => {
    const { rerender } = render(<Said />);
    expect(screen.getByRole("status").textContent).toBe("");
    rerender(<Said then="It shows in Vault.">Saved to Inbox.</Said>);
    expect(screen.getByRole("status").textContent).toBe("Saved to Inbox. It shows in Vault.");
  });
});
