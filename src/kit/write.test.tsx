// The kit's Write: Escape in the box calls `onEscape` (Vault leaves writing with it, T-593); without one, Escape does
// nothing of the box's own.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Write } from "./screen";

afterEach(cleanup);

describe("Write's Escape", () => {
  it("calls onEscape, and not onSend", () => {
    const esc = vi.fn(), send = vi.fn();
    render(<Write label="Words" value="Some words" onChange={() => {}} onSend={send} onEscape={esc} />);
    const box = screen.getByLabelText("Words");
    const e = fireEvent.keyDown(box, { key: "Escape" });
    expect(esc).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    // (the Escape is the box's: nothing under it closes too)
    expect(e).toBe(false);
  });
  it("not while an input method is composing, nor once the applet's own onKeyDown took the key", () => {
    const esc = vi.fn();
    const { rerender } = render(<Write label="Words" value="" onChange={() => {}} onEscape={esc} />);
    fireEvent.keyDown(screen.getByLabelText("Words"), { key: "Escape", isComposing: true });
    expect(esc).not.toHaveBeenCalled();
    rerender(<Write label="Words" value="" onChange={() => {}} onEscape={esc} onKeyDown={(e) => e.preventDefault()} />);
    fireEvent.keyDown(screen.getByLabelText("Words"), { key: "Escape" });
    expect(esc).not.toHaveBeenCalled();
  });
  it("with no onSend there is no button under the box (the applet's own Done can sit elsewhere)", () => {
    const { container } = render(<Write label="Words" value="x" onChange={() => {}} onEscape={() => {}} />);
    expect(container.querySelector(".pa-write-row")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
