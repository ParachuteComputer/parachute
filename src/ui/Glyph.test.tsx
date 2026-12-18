import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Glyph } from "./Glyph";
import vault from "../../applets/vault.json";
import capture from "../../applets/capture.json";

describe("Glyph", () => {
  it("draws each of Simplified's own places, by the character its record names, and Settings", () => {
    for (const g of [vault.fields.glyph, capture.fields.glyph, "⌁", "⛭", "⁂"]) {
      const { container } = render(<Glyph g={g} />);
      expect(container.querySelector("svg[aria-hidden='true']"), g).not.toBeNull();
      expect(container.textContent, g).toBe("");
    }
  });
  it("takes the character with its text or emoji selector too, and draws Cook (♨) as a crisp line icon", () => {
    expect(render(<Glyph g={"▦︎"} />).container.querySelector("svg")).not.toBeNull();
    for (const cook of ["♨", "♨\uFE0E", "♨\uFE0F"]) {
      const { container } = render(<Glyph g={cook} />);
      expect(container.querySelector("svg[aria-hidden='true']"), cook).not.toBeNull();
      expect(container.textContent, cook).toBe("");
    }
  });
  it("shows any other applet's character as text, never an emoji", () => {
    const { container } = render(<Glyph g="◇" />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("◇︎");
  });
});
