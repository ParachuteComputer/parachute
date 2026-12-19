// Reading Shelf's vault: books on three shelves, with pages read, when each was finished and a rating.
import { until, ymd, type Scenario } from "../scenario.ts";

const scenario: Scenario = {
  seed: (now) => {
    const y = now.getFullYear();
    // a day this year, never after yesterday (run in February, the books "finished" later are finished yesterday)
    const inMonth = (m: number, d: number) => { const day = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; return day < ymd(now) ? day : ymd(now, -1); };
    const books = [
      { title: "The Overstory", author: "Richard Powers", shelf: "reading", pages: 502, page: 212, started: ymd(now, -20), genre: "Fiction" },
      { title: "Piranesi", author: "Susanna Clarke", shelf: "reading", pages: 272, page: 40, started: ymd(now, -4), genre: "Fiction" },
      { title: "Braiding Sweetgrass", author: "Robin Wall Kimmerer", shelf: "want", pages: 408, page: 0, genre: "Nature" },
      { title: "The Dispossessed", author: "Ursula K. Le Guin", shelf: "want", pages: 387, page: 0, genre: "Fiction" },
      { title: "Entangled Life", author: "Merlin Sheldrake", shelf: "want", pages: 368, page: 0, genre: "Nature" },
      { title: "A Psalm for the Wild-Built", author: "Becky Chambers", shelf: "read", pages: 160, page: 160, finished: inMonth(1, 14), rating: 5, genre: "Fiction" },
      { title: "The Light Eaters", author: "Zoë Schlanger", shelf: "read", pages: 304, page: 304, finished: inMonth(3, 2), rating: 4, genre: "Nature" },
      { title: "Gilead", author: "Marilynne Robinson", shelf: "read", pages: 247, page: 247, finished: inMonth(4, 20), rating: 5, genre: "Fiction" },
      { title: "Four Thousand Weeks", author: "Oliver Burkeman", shelf: "read", pages: 288, page: 288, finished: inMonth(6, 9), rating: 3, genre: "Ideas" },
      { title: "Tomorrow, and Tomorrow, and Tomorrow", author: "Gabrielle Zevin", shelf: "read", pages: 416, page: 416, finished: inMonth(7, 30), rating: 4, genre: "Fiction" },
      { title: "The Hidden Life of Trees", author: "Peter Wohlleben", shelf: "read", pages: 272, page: 272, finished: inMonth(9, 3), rating: 4, genre: "Nature" },
      { title: "Klara and the Sun", author: "Kazuo Ishiguro", shelf: "read", pages: 303, page: 303, finished: inMonth(10, 18), rating: 4, genre: "Fiction" },
      { title: "How to Do Nothing", author: "Jenny Odell", shelf: "read", pages: 232, page: 232, finished: inMonth(11, 22), rating: 3, genre: "Ideas" },
    ];
    return books.map((b) => ({ path: `Books/${b.title}`, types: ["book"], fields: b, body: "" }));
  },
  // Add a book through the Add drawer (a create), then on a book being read log a page and finish it (two updates, each
  // against the version read: if_updated_at), reading the vault back after each.
  save: async ({ frame, vault, now }) => {
    const said: string[] = [];
    await frame.getByRole("button", { name: "Add a book" }).first().click();
    await frame.getByRole("textbox", { name: "Title" }).fill("The Left Hand of Darkness");
    await frame.getByRole("textbox", { name: "Author" }).fill("Ursula K. Le Guin");
    await frame.getByRole("textbox", { name: "Pages" }).fill("304");
    const drawer = frame.getByRole("dialog", { name: "Add a book" });
    // a chip is a radio drawn hidden under its words: tap the words, as a person does
    await drawer.getByRole("radiogroup", { name: "Put it on" }).getByText("Up next", { exact: true }).click();
    await frame.getByRole("button", { name: "Add to shelf" }).click();
    const made = await until(async () => {
      const r = await vault.get("Books/The Left Hand of Darkness");
      if (!r) throw new Error("no record at Books/The Left Hand of Darkness");
      if (r.fields.author !== "Ursula K. Le Guin" || r.fields.pages !== 304 || r.fields.shelf !== "want") throw new Error(`fields: ${JSON.stringify(r.fields)}`);
      if (!r.types.includes("book")) throw new Error(`types: ${r.types.join(", ")}`);
      return r;
    }, "adding a book");
    said.push(`create: Books/${made.fields.title} (want, ${made.fields.pages} pages, typed book)`);

    const before = await vault.get("Books/Piranesi");
    if (!before) throw new Error("Books/Piranesi wasn't seeded");
    // adding showed the Up next shelf; back to Reading, and open Piranesi
    await frame.getByRole("radiogroup", { name: "Shelf" }).getByText("Reading", { exact: true }).click();
    await frame.getByRole("button", { name: /Piranesi/ }).first().click();
    await frame.getByRole("textbox", { name: "Page you're on" }).fill("120");
    await frame.getByRole("button", { name: "Save page" }).click();
    const logged = await until(async () => {
      const r = await vault.get("Books/Piranesi");
      if (r?.fields.page !== 120) throw new Error(`page is ${r?.fields.page}`);
      if (r.updatedAt === before.updatedAt) throw new Error("updatedAt didn't move");
      return r;
    }, "logging a page");
    said.push(`update: Books/Piranesi page 40 → ${logged.fields.page}`);

    await frame.getByRole("button", { name: "Finished it" }).click();
    await until(async () => {
      const r = await vault.get("Books/Piranesi");
      if (r?.fields.shelf !== "read" || r.fields.finished !== ymd(now) || r.fields.page !== 272) throw new Error(`fields: ${JSON.stringify(r?.fields)}`);
      if (r.updatedAt === logged.updatedAt) throw new Error("updatedAt didn't move");
    }, "finishing a book");
    said.push(`update (against the version the page log left, if_updated_at): Books/Piranesi moved to read, finished ${ymd(now)}`);
    return said;
  },
};
export default scenario;
