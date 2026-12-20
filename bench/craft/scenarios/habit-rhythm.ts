// Habit & Energy Rhythm's vault: four habits, each with the days it was done (the last eight weeks), and an energy
// level (1 to 5) for most days of the last four weeks.
import { until, ymd, type Scenario } from "../scenario.ts";

const scenario: Scenario = {
  seed: (now) => {
    // a fixed pattern a habit: 1 = done that day, today last; today is left for the person
    const pattern = (bits: string) => [...bits].map((b, i) => (b === "1" ? ymd(now, i - bits.length + 1) : null)).filter((d): d is string => !!d);
    const habits = [
      { title: "Stretch", icon: "footprints", per_week: 7, days: pattern("1101111011111101111110111011111101111101111111011111110") },
      { title: "Eight glasses of water", icon: "droplet", per_week: 7, days: pattern("0110110101101110111011010111011101101101110111010111010") },
      { title: "Read 20 pages", icon: "book-open", per_week: 5, days: pattern("1010110100110101101011010010110101101011010110100101100") },
      { title: "Lights out by 11", icon: "moon", per_week: 5, days: pattern("1100110011101100110111001101110011011100111011001101110") },
    ];
    const energy = [3, 4, 4, 2, 3, 5, 4, 3, 3, 2, 2, 3, 4, 4, 5, 4, 3, 3, 4, 2, 3, 4, 4, 5, 4, 4, 3];
    return [
      ...habits.map((h) => ({ path: `Rhythm/Habits/${h.title}`, types: ["habit"], fields: h, body: "" })),
      ...energy.map((level, i) => ({ path: `Rhythm/Energy/${ymd(now, i - energy.length)}`, types: ["energy"], fields: { day: ymd(now, i - energy.length), level }, body: "" })),
    ];
  },
  // Tick "Read 20 pages" (an update of its record, on the version read), then log today's energy as 4 (a new record)
  save: async ({ frame, vault, now }) => {
    const today = ymd(now);
    const before = await vault.get("Rhythm/Habits/Read 20 pages");
    if (!before) throw new Error("the seeded habit Read 20 pages isn't in the vault");
    if ((before.fields.days as string[]).includes(today)) throw new Error("Read 20 pages was already done today before the tap");
    await frame.getByRole("button", { name: /Read 20 pages/ }).first().click();
    const after = await until(async () => {
      const r = await vault.get("Rhythm/Habits/Read 20 pages");
      const days = (r?.fields.days ?? []) as string[];
      if (!days.includes(today)) throw new Error(`its days don't hold ${today}`);
      return { r: r!, days };
    }, "ticking Read 20 pages didn't add today to its days");
    if (after.r.updatedAt === before.updatedAt) throw new Error("Read 20 pages wasn't updated");
    if (after.days.length !== (before.fields.days as string[]).length + 1) throw new Error("the tick changed more than today in its days");

    if (await vault.get(`Rhythm/Energy/${today}`)) throw new Error("today's energy was there before the tap");
    await frame.getByRole("radio", { name: "4" }).or(frame.getByRole("button", { name: "4", exact: true })).first().click();
    const made = await until(async () => {
      const r = await vault.get(`Rhythm/Energy/${today}`);
      if (!r) throw new Error("not there");
      if (r.fields.level !== 4 || r.fields.day !== today) throw new Error(`it holds ${JSON.stringify(r.fields)}`);
      return r;
    }, `logging energy didn't create Rhythm/Energy/${today}`);
    return [
      `ticking Read 20 pages added ${today} to its days (${after.days.length} days now, updated on the version read)`,
      `logging energy 4 created ${made.path} with level 4 (types ${made.types.join(", ")})`,
    ];
  },
};
export default scenario;
