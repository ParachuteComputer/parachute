// Applets/Reading: the main record. It is the applet (tagged `applet`, with the manifest); the files beside it in
// Applets/Reading/ are its own, imported by path.
import { useState } from "react";
import { Empty, Field, Loading, Page, Problem, Tabs, toast, vault } from "parachute";
import { useBooks, SHELVES, type Book } from "./books";
import { Shelf } from "./shelf";
import { BookDrawer } from "./book-drawer";
import "./styles.css";

export default function Reading() {
  const { books, error, load } = useBooks();
  const [shelf, setShelf] = useState("reading");
  const [open, setOpen] = useState<Book | null>(null);
  const add = async (title: string) => {
    if (!title.trim()) return;
    try { await vault.createRecord({ path: `Books/${title.trim()}`, body: "", fields: { status: "want" } }); toast("Added to Want to read"); }
    catch { toast("Not added: is there one by that name?", { error: true }); }
    await load();
  };
  return (
    <Page title="Reading" onRefresh={load}>
      <Field label="Add a book" placeholder="A title" action="Add" onAction={add} />
      <Tabs label="Shelves" current={shelf} onChange={setShelf}
        tabs={SHELVES.map((s) => ({ key: s.key, label: s.label, count: books?.filter((b) => b.fields?.status === s.key).length }))} />
      {error ? <Problem error={error} onRetry={load}>Couldn't read your books.</Problem>
        : books === null ? <Loading />
        : books.length === 0 ? <Empty>No books yet. Add one above.</Empty>
        : <Shelf books={books.filter((b) => b.fields?.status === shelf)} onOpen={setOpen} />}
      <BookDrawer book={open} onClose={() => setOpen(null)} onSaved={load} />
    </Page>
  );
}
