// A bench fixture (docs/BENCH.md): the smallest well-behaved applet, for the CLI's own check that a clean applet passes.
import { useEffect, useState } from "react";
import { Empty, List, Page, vault } from "parachute";

type Row = { id: string; path: string };

export default function Plain() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { vault.queryRecords({ pathPrefix: "Notes/", limit: 20 }).then((r: Row[]) => setRows(r), (e: unknown) => setError(String(e))); }, []);
  return (
    <Page title="Plain">
      {error ? <p role="alert">Couldn't read your notes: {error}</p>
        : rows === null ? <p>Reading…</p>
        : rows.length === 0 ? <Empty>No notes yet.</Empty>
        : <List label="Notes" rows={rows.map((r) => ({ key: r.id, title: r.path.replace(/^Notes\//, "") }))} />}
    </Page>
  );
}
