import { describe, expect, it } from "vitest";
import { cleanFolder } from "./folder";

describe("cleanFolder", () => {
  it("keeps a plain folder, and folders in it", () => {
    expect(cleanFolder(" Recipes ")).toBe("Recipes");
    expect(cleanFolder("House/Kitchen")).toBe("House/Kitchen");
  });
  it("refuses dots, the app's own folders and nothing", () => {
    for (const x of ["", "  ", "..", "../x", "a/../b", ".hidden", "Applets", "parachute/x"]) expect(cleanFolder(x)).toBeNull();
  });
  it("makes what a path can't hold plain", () => { expect(cleanFolder("A:B*C")).toBe("A B C"); });
});
