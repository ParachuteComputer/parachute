// Morning Dashboard's vault: today's events, tasks (two late), and a few captures waiting in the inbox.
import { at, until, ymd, type Scenario } from "../scenario.ts";

const scenario: Scenario = {
  seed: (now) => [
    ...[
      { t: "Run with Ines", d: 0, h: 7, m: 30, len: 45, where: "River path" },
      { t: "Standup", d: 0, h: 9, m: 30, len: 15, where: "Studio call" },
      { t: "Review the seed swap poster", d: 0, h: 11, m: 0, len: 60, where: "Studio" },
      { t: "Lunch with Sam", d: 0, h: 12, m: 30, len: 60, where: "Fernhill cafe" },
      { t: "Dentist", d: 0, h: 15, m: 0, len: 30, where: "Elm St clinic" },
      { t: "Choir", d: 0, h: 18, m: 30, len: 90, where: "Library hall" },
      { t: "Plumber comes", d: 1, h: 8, m: 0, len: 120, where: "Home" },
      { t: "Garden co-op meeting", d: 1, h: 17, m: 0, len: 60, where: "Co-op shed" },
    ].map((e) => ({ path: `Calendar/${ymd(now, e.d)} ${e.t}`, types: ["event"], fields: { title: e.t, start: at(now, e.d, e.h, e.m), end: at(now, e.d, e.h, e.m + e.len), where: e.where } })),
    ...[
      { t: "Pay the water bill", due: -2, done: false },
      { t: "Send Ines the spring quote", due: -1, done: false },
      { t: "Pick up the print proofs", due: 0, done: false },
      { t: "Call the plumber about the tap", due: 0, done: true },
      { t: "Order rye seed", due: 0, done: false },
      { t: "Return the library books", due: 2, done: false },
      { t: "Book the van for Saturday", due: 4, done: false },
    ].map((x) => ({ path: `Tasks/${x.t}`, types: ["task"], fields: { title: x.t, due: ymd(now, x.due), done: x.done } })),
    { path: `Inbox/${ymd(now, -1)} idea`, types: ["note"], tags: ["capture"], fields: { title: "Idea" }, body: "A swap shelf by the library door for seeds and cuttings." },
    { path: `Inbox/${ymd(now, 0)} call back`, types: ["note"], tags: ["capture"], fields: { title: "Call back Kofi" }, body: "Kofi called about the van, call back after lunch." },
    { path: `Inbox/${ymd(now, 0)} words`, types: ["note"], tags: ["capture"], fields: { title: "Words for the poster" }, body: "Bring what you grew, take what you need." },
  ],
  // Quick add makes Tasks/<title> (due today, not done); ticking a task sets done: true on it (an update that names
  // the version it read, if_updated_at).
  save: async ({ frame, vault, now }) => {
    const said: string[] = [];
    const title = "Water the seedlings";
    await frame.getByRole("textbox", { name: "Add a task for today" }).fill(title);
    await frame.getByRole("button", { name: "Add", exact: true }).click();
    const made = await until(async () => {
      const r = await vault.get(`Tasks/${title}`);
      if (!r) throw new Error("no record yet");
      if (r.fields.done !== false || r.fields.due !== ymd(now) || r.fields.title !== title) throw new Error(`fields are ${JSON.stringify(r.fields)}`);
      if (!r.types.includes("task")) throw new Error(`types are ${JSON.stringify(r.types)}`);
      return r;
    }, "quick add didn't make the task");
    await frame.getByRole("checkbox", { name: new RegExp(`^${title}`) }).or(frame.getByRole("button", { name: new RegExp(`^${title}`) })).first().waitFor();
    said.push(`quick add created ${made.path} (task, due ${made.fields.due}, not done)`);

    const path = "Tasks/Order rye seed";
    const before = await vault.get(path);
    if (!before || before.fields.done !== false) throw new Error(`${path} should start not done: ${JSON.stringify(before?.fields)}`);
    await frame.getByRole("checkbox", { name: /^Order rye seed/ }).or(frame.getByRole("button", { name: /^Order rye seed/ })).first().click();
    const after = await until(async () => {
      const r = await vault.get(path);
      if (!r || r.fields.done !== true) throw new Error(`done is ${JSON.stringify(r?.fields.done)}`);
      if (r.updatedAt === before.updatedAt) throw new Error("updatedAt didn't move");
      if (r.fields.title !== "Order rye seed" || r.fields.due !== before.fields.due) throw new Error(`other fields changed: ${JSON.stringify(r.fields)}`);
      return r;
    }, "ticking didn't set done");
    said.push(`ticking ${path} set done: true (updatedAt ${before.updatedAt} → ${after.updatedAt}, other fields kept)`);
    return said;
  },
};
export default scenario;
