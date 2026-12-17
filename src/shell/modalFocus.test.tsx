// @vitest-environment jsdom
// Two sheets open at once (a pick sheet over the outbox): only the newest hears Escape and Tab (NEW-3).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useModalFocus } from "./modalFocus";

function Sheet({ label, onClose }: { label: string; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useModalFocus(ref, onClose);
  return (
    <div className="sheet-scrim">
      <section ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <button type="button">{label} one</button>
        <button type="button">{label} two</button>
      </section>
    </div>
  );
}

afterEach(cleanup);

describe("useModalFocus with two sheets open", () => {
  it("Escape closes only the newest; Tab stays in it; closing it gives the older one back its keys", () => {
    const outer = vi.fn(), inner = vi.fn();
    // the pick sheet opens over the outbox, a moment later
    const { rerender } = render(<div><Sheet label="Outbox" onClose={outer} /></div>);
    rerender(<div><Sheet label="Outbox" onClose={outer} /><Sheet label="Pick" onClose={inner} /></div>);
    const pickTwo = screen.getByRole("button", { name: "Pick two" });
    pickTwo.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pick one" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();

    rerender(<div><Sheet label="Outbox" onClose={outer} /></div>);
    expect(screen.getByRole("dialog", { name: "Outbox" }).closest("[inert]")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(outer).toHaveBeenCalledTimes(1);
  });
});
