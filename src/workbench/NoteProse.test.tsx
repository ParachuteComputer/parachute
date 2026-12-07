import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NoteProse } from "./NoteProse";

describe("NoteProse", () => {
  it("reads a line that starts with # but is no heading as words (it used to hang the tab)", () => {
    const { container } = render(<NoteProse markdown={"#idea\n#### Sub\n#\n## Real heading"} />);
    expect(container.querySelector("h2")?.textContent).toBe("Real heading");
    expect(container.querySelector("p")?.textContent).toContain("#idea");
  });
});
