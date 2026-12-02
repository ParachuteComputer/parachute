// Applets/Reading/book-drawer: a book's detail, a part of this applet's own.
import { Drawer, Fields, toast, vault } from "parachute";
import { SHELVES, titleOf, type Book } from "./books";

export function BookDrawer({ book, onClose, onSaved }: { book: Book | null; onClose: () => void; onSaved: () => unknown }) {
  const save = async (field: string, value: unknown) => {
    if (!book) return;
    try { await vault.updateRecord(book.id, { if_updated_at: book.updatedAt, fields: { [field]: value } }); toast("Saved"); onClose(); }
    catch { toast("Not saved: it changed somewhere else", { error: true }); }
    await onSaved();
  };
  return (
    <Drawer open={!!book} onClose={onClose} title={book ? titleOf(book) : undefined}>
      {book && <>
        <p className="rd-byline">{book.fields?.author ?? "No author yet"}</p>
        <Fields label="This book" onSave={save} fields={[
          { name: "status", label: "Shelf", kind: "choice", choices: SHELVES.map((s) => s.key), value: book.fields?.status ?? "want" },
          { name: "author", label: "Author", kind: "text", value: book.fields?.author ?? "" },
        ]} />
      </>}
    </Drawer>
  );
}
