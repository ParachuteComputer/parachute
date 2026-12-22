// The editor's typed fields (vault/fields.ts): what is shown, typed back, is what the record held.
import { describe, expect, it } from "vitest";
import { fieldChanges, fieldInputs, fieldProblem, type FieldSpec } from "./fields";

const edit = (held: Record<string, unknown>, typed: Record<string, string>, declared: Record<string, FieldSpec> = {}) => fieldChanges(fieldInputs(held, declared), typed);
const shown = (held: Record<string, unknown>, name: string, declared: Record<string, FieldSpec> = {}) => fieldInputs(held, declared).find((f) => f.name === name)!;

describe("a list field", () => {
  it("of plain words is typed with commas", () => {
    expect(shown({ people: ["Ana", "Bo"] }, "people")).toMatchObject({ kind: "list", value: "Ana, Bo" });
    expect(edit({ people: ["Ana", "Bo"] }, { people: "Ana, Bo, Cy" })).toEqual({ people: ["Ana", "Bo", "Cy"] });
  });
  it("that commas can't say (a comma in an item, numbers, yes/no, mixed, blank) is typed as JSON, each item as it was", () => {
    for (const list of [["Smith, Alice", "Bob"], [1, 2], [true, false], ["1", 1, null], ["", "a"], [" a"], ["two\nlines"]]) {
      const f = shown({ x: list }, "x");
      expect(f.kind, f.value).toBe("json");
      expect(edit({ x: list }, { x: `${f.value.slice(0, -1)}, "more"]` })).toEqual({ x: [...list, "more"] });
      expect(edit({ x: list }, {})).toEqual({});
    }
  });
  it("typed as JSON that isn't a list is refused, in words, and nothing is sent", () => {
    for (const bad of ["Smith, Alice, Bob", "[1,", "{}", "3"]) {
      expect(edit({ nums: [1, 2] }, { nums: bad })).toEqual({});
      expect(fieldProblem(fieldInputs({ nums: [1, 2] }, {}), { nums: bad })).toMatch(/nums needs a list/);
    }
  });
  it("stays a list whatever its type says of its items", () => {
    const declared = { tone: { type: "array", enum: ["warm", "dry"] } };
    expect(shown({ tone: ["warm", "dry"] }, "tone", declared)).toMatchObject({ kind: "list", value: "warm, dry" });
    expect(edit({}, { tone: "warm" }, declared)).toEqual({ tone: ["warm"] });
  });
});

it("a list field holding blank text is an empty list to type in", () => {
  const f = fieldInputs({ people: "" }, { people: { type: "array" } });
  expect(f).toMatchObject([{ kind: "list", value: "" }]);
  expect(fieldChanges(f, { people: "Ana, Bo" })).toEqual({ people: ["Ana", "Bo"] });
});

describe("a number, a choice and a yes/no", () => {
  it("words that aren't a number are never written, and said", () => {
    const f = fieldInputs({ servings: 4 }, {});
    for (const bad of ["abc", "4 or 5", "Infinity"]) { expect(fieldChanges(f, { servings: bad })).toEqual({}); expect(fieldProblem(f, { servings: bad })).toBe("servings needs a number."); }
    // (a comma may be a decimal's or thousands': never guessed)
    expect(fieldChanges(f, { servings: "1,5" })).toEqual({});
    expect(fieldProblem(f, { servings: "1,5" })).toBe("servings needs a number, like 1.5.");
    expect(fieldChanges(f, { servings: "-6.5" })).toEqual({ servings: -6.5 });
    expect(fieldProblem(f, { servings: "" })).toBeNull();
    expect(fieldChanges(f, { servings: "" })).toEqual({ servings: null });
  });
  it("a choice of numbers or yes/no is offered, and written as the type has it", () => {
    const declared = { stars: { type: "integer", enum: [1, 2, 3] }, state: { enum: ["open", 0, false] } };
    expect(shown({ stars: 2 }, "stars", declared)).toMatchObject({ kind: "choice", choices: ["1", "2", "3"], value: "2" });
    expect(edit({ stars: 2 }, { stars: "3", state: "false" }, declared)).toEqual({ stars: 3, state: false });
    expect(edit({}, { state: "0" }, declared)).toEqual({ state: 0 });
  });
  it("a yes/no kept as words shows what it says; one that says neither is shown as it is", () => {
    const declared = { paid: { type: "boolean" } };
    expect(shown({ paid: "yes" }, "paid", declared)).toMatchObject({ kind: "yesno", value: "true" });
    expect(shown({ paid: "No" }, "paid", declared)).toMatchObject({ kind: "yesno", value: "false" });
    expect(shown({ paid: "half" }, "paid", declared)).toMatchObject({ kind: "text", value: "half" });
    expect(edit({ paid: "yes" }, {}, declared)).toEqual({});
    expect(edit({ paid: "yes" }, { paid: "false" }, declared)).toEqual({ paid: false });
  });
});
