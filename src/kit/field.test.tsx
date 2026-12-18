// @vitest-environment jsdom
// Field (T-584): masked credential/token input with `secret`, calm Show/Hide toggle, reset on action clear, and untouched
// default behaviour when `secret` is omitted.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Field } from "./parts";

afterEach(cleanup);

describe("Field", () => {
  it("keeps default input behaviour untouched when secret is omitted", async () => {
    const onAction = vi.fn();
    const { container } = render(<Field label="Add a book" placeholder="A title" action="Add" onAction={onAction} />);
    const input = screen.getByLabelText("Add a book", { selector: "input" }) as HTMLInputElement;
    expect(input.getAttribute("type")).toBeNull();
    expect(input.getAttribute("autocomplete")).toBeNull();
    expect(input.getAttribute("spellcheck")).toBeNull();
    expect(input.getAttribute("autocapitalize")).toBeNull();
    expect(container.querySelector(".pa-field-box")).toBeNull();
    expect(container.querySelector(".pa-field-toggle")).toBeNull();
    expect(screen.queryByRole("button", { name: /show|hide/i })).toBeNull();

    fireEvent.change(input, { target: { value: "The Overstory" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });
    expect(onAction).toHaveBeenCalledWith("The Overstory");
    expect(input.value).toBe("");
  });

  it("masks input by default when secret is true and sets autocomplete/spellcheck/autocapitalize off", () => {
    render(<Field label="API token" placeholder="Paste a token" secret />);
    const input = screen.getByLabelText("API token", { selector: "input" }) as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("autocapitalize")).toBe("off");

    const toggle = screen.getByRole("button", { name: /^Show\b/ });
    expect(toggle.getAttribute("type")).toBe("button");
    expect(toggle.hasAttribute("aria-pressed")).toBe(false); // its words say the state: Show, then Hide
    expect(toggle.getAttribute("aria-controls")).toBe(input.id);
  });

  it("toggles between masked and revealed text without leaking the secret into DOM attributes or text", () => {
    const SECRET = "tok_live_987654321_very_secret";
    const { container } = render(<Field label="Passcode" secret />);
    const input = screen.getByLabelText("Passcode", { selector: "input" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: SECRET } });

    const assertNoLeak = () => {
      for (const el of container.querySelectorAll("*")) {
        for (const attr of Array.from(el.attributes)) {
          if (el === input && attr.name === "value") continue;
          expect(attr.value, `${el.tagName}[${attr.name}]`).not.toContain(SECRET);
        }
      }
      expect(container.textContent).not.toContain(SECRET);
    };

    assertNoLeak();
    fireEvent.click(screen.getByRole("button", { name: /^Show\b/ }));
    expect(input.type).toBe("text");
    const hide = screen.getByRole("button", { name: /^Hide\b/ });
    assertNoLeak();

    fireEvent.click(hide);
    expect(input.type).toBe("password");
    expect(screen.getByRole("button", { name: /^Show\b/ })).toBeTruthy();
    assertNoLeak();
  });

  it("resets back to hidden after onAction clears the field (click and Enter)", async () => {
    const onAction = vi.fn().mockResolvedValue(undefined);
    render(<Field label="API token" secret action="Save" onAction={onAction} />);
    const input = screen.getByLabelText("API token", { selector: "input" }) as HTMLInputElement;

    // Submit via button click while revealed
    fireEvent.change(input, { target: { value: "  secret-one  " } });
    fireEvent.click(screen.getByRole("button", { name: /^Show\b/ }));
    expect(input.type).toBe("text");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    await waitFor(() => expect(input.value).toBe(""));
    expect(onAction).toHaveBeenCalledWith("secret-one");
    expect(input.type).toBe("password");
    expect(screen.getByRole("button", { name: /^Show\b/ })).toBeTruthy();

    // Submit via Enter key while revealed
    fireEvent.change(input, { target: { value: "secret-two" } });
    fireEvent.click(screen.getByRole("button", { name: /^Show\b/ }));
    expect(input.type).toBe("text");
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    await waitFor(() => expect(input.value).toBe(""));
    expect(onAction).toHaveBeenCalledWith("secret-two");
    expect(input.type).toBe("password");
    expect(screen.getByRole("button", { name: /^Show\b/ })).toBeTruthy();
  });

  it("resets controlled secret field to hidden when onAction clears it, and preserves state on rejection or clearOnAction=false", async () => {
    const onAction = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("bad token"));
    function Controlled({ clearOnAction = true }: { clearOnAction?: boolean }) {
      const [v, setV] = useState("tok_abc");
      return <Field label="Token" value={v} onChange={setV} secret action="Save" onAction={onAction} clearOnAction={clearOnAction} />;
    }

    const { rerender } = render(<Controlled />);
    const input = screen.getByLabelText("Token", { selector: "input" }) as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: /^Show\b/ }));
    expect(input.type).toBe("text");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    await waitFor(() => expect(input.value).toBe(""));
    expect(input.type).toBe("password");

    // Rejection keeps value and revealed state so the person can correct a typo
    fireEvent.change(input, { target: { value: "tok_typo" } });
    fireEvent.click(screen.getByRole("button", { name: /^Show\b/ }));
    expect(input.type).toBe("text");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(input.value).toBe("tok_typo");
    expect(input.type).toBe("text");

    // clearOnAction=false leaves value and revealed state intact
    onAction.mockResolvedValueOnce(undefined);
    rerender(<Controlled clearOnAction={false} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(input.value).toBe("tok_typo");
    expect(input.type).toBe("text");
  });

  it("hides again when whoever holds the value empties it, not only after its own action", () => {
    function Held() {
      const [v, setV] = useState("");
      return <><Field label="Token" value={v} onChange={setV} secret /><button type="button" onClick={() => setV("")}>Cancel</button></>;
    }
    render(<Held />);
    const input = screen.getByLabelText("Token", { selector: "input" }) as HTMLInputElement;
    // Show before typing stays shown
    fireEvent.click(screen.getByRole("button", { name: /^Show\b/ }));
    expect(input.type).toBe("text");
    fireEvent.change(input, { target: { value: "tok_one" } });
    expect(input.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(input.value).toBe("");
    expect(input.type).toBe("password");
  });

  it("names its toggle after the field, and the label still names only the line", () => {
    render(<><Field label="Token" secret /><Field label="Passcode" secret /></>);
    expect(screen.getByRole("button", { name: "Show Token" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show Passcode" })).toBeTruthy();
    expect(screen.getByLabelText("Token").tagName).toBe("INPUT");
  });

  it("stays shown while the person types, even with a holder that trims what it keeps", () => {
    function Trims() {
      const [v, setV] = useState("");
      return <Field label="Token" value={v} onChange={(t) => setV(t.trim())} secret />;
    }
    render(<Trims />);
    const input = screen.getByLabelText("Token") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Show Token" }));
    for (const t of ["ab", "ab ", "abc"]) { fireEvent.change(input, { target: { value: t } }); expect(input.type).toBe("text"); }
  });

  it("a label that isn't words still tells its toggle apart, as the toggle's description", () => {
    render(<Field label={<>API <em>token</em></>} secret />);
    const toggle = screen.getByRole("button", { name: "Show" });
    expect(document.getElementById(toggle.getAttribute("aria-describedby") ?? "")?.textContent).toBe("API token");
  });
});
