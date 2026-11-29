import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Glyph } from "./Glyph";
import vault from "../../applets/vault.json";
import journal from "../../applets/journal.json";
import capture from "../../applets/capture.json";
import connect from "../../applets/connect.json";

describe("Glyph", () => {
  it("draws each of Simplified's own places, by the character its record names, and Settings", () => {
    for (const g of [vault.fields.applet.glyph, journal.fields.applet.glyph, capture.fields.applet.glyph, connect.fields.applet.glyph, "⛭", "⁂"]) {
      const { container } = render(<Glyph g={g} />);
      expect(container.querySelector("svg[aria-hidden='true']"), g).not.toBeNull();
      expect(container.textContent, g).toBe("");
    }
  });
  it("takes the character with its text selector too", () => {
    expect(render(<Glyph g={"▦︎"} />).container.querySelector("svg")).not.toBeNull();
  });
  it("shows any other applet's character as text, never an emoji", () => {
    const { container } = render(<Glyph g="◇" />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("◇︎");
  });
});
