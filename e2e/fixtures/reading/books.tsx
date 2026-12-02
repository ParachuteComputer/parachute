// Applets/Reading/books: the data. What a book is, the shelves, and the one read every screen shares.
import { useEffect, useState } from "react";
import { ready, vault } from "parachute";

export type Book = { id: string; path: string; updatedAt: string; fields?: { author?: string; status?: string } };
export const SHELVES = [{ key: "reading", label: "Reading" }, { key: "want", label: "Want to read" }, { key: "finished", label: "Finished" }];
export const titleOf = (b: Book) => b.path.replace("Books/", "");

export function useBooks() {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const load = () => vault.queryRecords({ pathPrefix: "Books/", includeFields: true }).then((found: Book[]) => { setBooks(found); setError(null); }, setError);
  useEffect(() => { ready().then(load); }, []);
  return { books, error, load };
}
