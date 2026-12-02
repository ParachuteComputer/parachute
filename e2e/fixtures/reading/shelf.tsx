// Applets/Reading/shelf: one shelf, a part of this applet's own.
import { Empty, List } from "parachute";
import { titleOf, type Book } from "./books";

export function Shelf({ books, onOpen }: { books: Book[]; onOpen: (b: Book) => void }) {
  if (!books.length) return <Empty>Nothing on this shelf.</Empty>;
  return <List label="Books" hideLabel rows={books.map((b) => ({
    key: b.id, title: titleOf(b), meta: b.fields?.author, glyph: "❧", onPress: () => onOpen(b),
  }))} />;
}
