// Project Board's vault: the cards of one project (a community seed swap), each with its stage, whose it is, a due day
// and its milestone.
import { until, ymd, type Scenario } from "../scenario.ts";

const scenario: Scenario = {
  seed: (now) => [
    { t: "Book the library hall", status: "done", owner: "Ines", due: -12, milestone: "Venue", note: "Confirmed for the 28th, 10 to 2." },
    { t: "Ask the co-op for tables", status: "done", owner: "Sam", due: -6, milestone: "Venue", note: "Six tables, they deliver." },
    { t: "Seed swap poster", status: "review", owner: "Noor", due: 1, milestone: "Word out", note: "Second proof is in, waiting on Ines." },
    { t: "Post on the neighbourhood list", status: "doing", owner: "Ines", due: 2, milestone: "Word out", note: "" },
    { t: "Print 40 posters", status: "backlog", owner: "Noor", due: 4, milestone: "Word out", note: "After the proof is approved." },
    { t: "Seed packet envelopes", status: "doing", owner: "Kofi", due: -1, milestone: "On the day", note: "Late: the glassine ones are out of stock." },
    { t: "Labels for each variety", status: "backlog", owner: "Kofi", due: 6, milestone: "On the day", note: "" },
    { t: "Sign-up sheet for growers", status: "doing", owner: "Sam", due: 3, milestone: "Word out", note: "" },
    { t: "Volunteer rota", status: "backlog", owner: "Ines", due: 7, milestone: "On the day", note: "Two at the door, two at the tables." },
    { t: "Float for the donations tin", status: "backlog", owner: "Sam", due: 8, milestone: "On the day", note: "" },
    { t: "Thank-you note to the library", status: "backlog", owner: "Noor", due: 12, milestone: "After", note: "" },
  ].map((c) => ({ path: `Projects/Seed swap/${c.t}`, types: ["card"], body: c.note, fields: { title: c.t, status: c.status, owner: c.owner, due: ymd(now, c.due), milestone: c.milestone } })),

  // Move a card to Doing by its Move button (a drawer of the columns), then add a card from the Add drawer.
  save: async ({ frame, vault }) => {
    const said: string[] = [];
    const path = "Projects/Seed swap/Print 40 posters";
    const before = await vault.get(path);
    if (!before) throw new Error(`${path} isn't in the vault`);
    await frame.getByRole("button", { name: "Move Print 40 posters" }).click();
    await frame.getByRole("dialog").getByRole("button", { name: /^Doing/ }).click();
    const moved = await until(async () => {
      const r = await vault.get(path);
      if (r?.fields.status !== "doing") throw new Error(`status is ${String(r?.fields.status)}, not doing`);
      return r;
    }, "moving Print 40 posters to Doing");
    if (moved.updatedAt === before.updatedAt) throw new Error("the move didn't change the record's updatedAt");
    if (moved.fields.owner !== "Noor" || moved.body !== before.body) throw new Error("the move changed more than the status");
    said.push("Move › Doing saved Print 40 posters' status as doing (update, if_updated_at)");

    await frame.getByRole("button", { name: "Add a card" }).click();
    const sheet = frame.getByRole("dialog");
    await sheet.getByRole("radio", { name: /^Kofi/ }).or(sheet.getByRole("button", { name: /^Kofi/ })).first().click();
    await sheet.getByRole("textbox", { name: "Title" }).fill("Water for the volunteers");
    await sheet.getByRole("button", { name: "Add card" }).click();
    const made = await until(async () => {
      const r = await vault.get("Projects/Seed swap/Water for the volunteers");
      if (!r) throw new Error("no record yet");
      return r;
    }, "adding Water for the volunteers");
    if (made.fields.status !== "backlog" || made.fields.owner !== "Kofi" || made.fields.title !== "Water for the volunteers") {
      throw new Error(`the new card's fields are ${JSON.stringify(made.fields)}`);
    }
    if (!made.types.includes("card")) throw new Error(`the new card's types are ${made.types.join(", ")}`);
    await frame.getByRole("button", { name: "Water for the volunteers", exact: true }).waitFor();
    said.push("Add a card made Projects/Seed swap/Water for the volunteers (create: card, backlog, Kofi), and it shows on the board");
    return said;
  },
};
export default scenario;
