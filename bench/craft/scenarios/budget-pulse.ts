// Budget Pulse's vault: the month's plan (a budget and a limit per category) and every spend of this month and last.
import { until, ymd, type Scenario } from "../scenario.ts";

const scenario: Scenario = {
  seed: (now) => {
    const day = now.getDate();
    // [days before today, amount, category, what]
    const thisMonth: [number, number, string, string][] = [
      [0, 18.4, "Eating out", "Coffee and a bun"], [1, 64.2, "Groceries", "Co-op shop"], [2, 45, "Bills", "Phone"], [3, 12, "Transport", "Bus pass top-up"],
      [4, 88.5, "Groceries", "Market and co-op"], [5, 32, "Eating out", "Dinner with Sam"], [6, 120, "Home", "Gate hinges and paint"], [7, 9.5, "Transport", "Parking"],
      [8, 71.3, "Groceries", "Co-op shop"], [9, 26, "Fun", "Cinema"], [10, 640, "Bills", "Rent share"], [11, 54.9, "Groceries", "Market"],
      [12, 22, "Eating out", "Lunch"], [13, 140, "Home", "Seed order and compost"], [14, 60, "Transport", "Train to the city"], [15, 93.1, "Groceries", "Big shop"],
      [16, 38, "Fun", "Records"], [17, 44, "Eating out", "Pizza night"],
    ];
    const lastMonth: [number, number, string][] = [
      [2, 70, "Groceries"], [4, 640, "Bills"], [5, 45, "Bills"], [6, 55, "Eating out"], [8, 82, "Groceries"], [10, 30, "Transport"], [12, 210, "Home"],
      [14, 66, "Groceries"], [15, 40, "Fun"], [17, 28, "Eating out"], [19, 91, "Groceries"], [21, 75, "Home"], [23, 36, "Fun"], [25, 64, "Groceries"],
      [27, 48, "Eating out"], [28, 22, "Transport"],
    ];
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevDay = (d: number) => `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return [
      { path: "Budget/Plan", types: ["budget"], body: "", fields: { currency: "USD", month: 2400, limits: [
        { category: "Bills", limit: 700 }, { category: "Groceries", limit: 380 }, { category: "Home", limit: 300 },
        { category: "Eating out", limit: 150 }, { category: "Transport", limit: 120 }, { category: "Fun", limit: 100 },
      ] } },
      ...thisMonth.filter(([ago]) => ago < day).map(([ago, amount, category, what], i) => ({ path: `Budget/Spends/${ymd(now, -ago)} ${i + 1}`, types: ["spend"], body: "", fields: { date: ymd(now, -ago), amount, category, what } })),
      ...lastMonth.map(([d, amount, category], i) => ({ path: `Budget/Spends/${prevDay(d)} p${i + 1}`, types: ["spend"], body: "", fields: { date: prevDay(d), amount, category, what: category } })),
    ];
  },
  save: async ({ frame, vault }) => {
    const said: string[] = [];
    // add a spend: the Lead's button, the drawer's fields, a category chip, its Add
    await frame.getByRole("button", { name: "Add a spend" }).first().click();
    const add = frame.getByRole("dialog", { name: "Add a spend" });
    await add.getByLabel("Amount (USD)").fill("23.75");
    await add.getByLabel("What for").fill("Bakery run");
    await add.getByRole("radio", { name: "Groceries" }).or(add.getByRole("button", { name: "Groceries" })).or(add.getByRole("checkbox", { name: "Groceries" })).first().click();
    await add.getByRole("button", { name: "Add the spend" }).click();
    const made = await until(async () => {
      const r = (await vault.list("Budget/Spends/")).find((x) => x.fields.what === "Bakery run");
      if (!r) throw new Error("no spend named Bakery run under Budget/Spends/");
      if (r.fields.amount !== 23.75 || r.fields.category !== "Groceries" || r.fields.date !== ymd(new Date())) throw new Error(`its fields are ${JSON.stringify(r.fields)}`);
      return r;
    }, "the new spend");
    // the same spend again in the same minute: a second record, not "Not added" (its name is taken)
    await frame.getByRole("button", { name: "Add a spend" }).first().click();
    await add.getByLabel("Amount (USD)").fill("23.75");
    await add.getByLabel("What for").fill("Bakery run");
    await add.getByRole("radio", { name: "Groceries" }).or(add.getByRole("button", { name: "Groceries" })).or(add.getByRole("checkbox", { name: "Groceries" })).first().click();
    await add.getByRole("button", { name: "Add the spend" }).click();
    const twice = await until(async () => {
      const rs = (await vault.list("Budget/Spends/")).filter((x) => x.fields.what === "Bakery run");
      if (rs.length !== 2) throw new Error(`${rs.length} spends named Bakery run, not 2`);
      return rs;
    }, "the same spend again");
    said.push(`created ${made.path} (23.75, Groceries, today)`);
    said.push(`created it again in the same minute: ${twice.map((r) => r.path).join(", ")}`);

    // change the month's budget, then a category's limit, in the plan's drawer
    const before = await vault.get("Budget/Plan");
    if (!before) throw new Error("Budget/Plan isn't there");
    await frame.getByRole("button", { name: "Change the budget" }).click();
    const plan = frame.getByRole("dialog", { name: "The month's budget" });
    const month = plan.getByLabel("Month budget");
    await month.fill("2600");
    await month.press("Enter");
    const afterMonth = await until(async () => {
      const r = await vault.get("Budget/Plan");
      if (r?.fields.month !== 2600) throw new Error(`month is ${JSON.stringify(r?.fields.month)}`);
      if (r.updatedAt === before.updatedAt) throw new Error("updatedAt didn't move");
      return r;
    }, "the month's budget");
    said.push(`updated Budget/Plan: month 2400 → 2600`);
    const fun = plan.getByLabel("Fun limit");
    await fun.fill("140");
    await fun.press("Enter");
    await until(async () => {
      const r = await vault.get("Budget/Plan");
      const limits = r?.fields.limits as { category: string; limit: number }[] | undefined;
      const f = limits?.find((l) => l.category === "Fun");
      if (f?.limit !== 140) throw new Error(`Fun's limit is ${JSON.stringify(f)}`);
      if (limits?.length !== 6 || r?.fields.month !== 2600) throw new Error(`the rest of the plan changed: ${JSON.stringify(r?.fields)}`);
      if (r?.updatedAt === afterMonth.updatedAt) throw new Error("updatedAt didn't move");
      return r;
    }, "Fun's limit");
    said.push("updated Budget/Plan again on the version just saved (if_updated_at): Fun's limit 100 → 140, the other five kept");
    return said;
  },
};
export default scenario;
