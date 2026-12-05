// A small applet for e2e/uploads.spec.ts: a file picked in the shell's own picker (a handle, never its bytes) is carried
// onto a record in parts by the app (vault.upload), and an unfinished one goes on when the same file is picked again.
import { useCallback, useEffect, useState } from "react";
import { app, Button, Page, vault, type PickedFile } from "parachute";

type Rec = { id: string; path: string; updatedAt: string | null; fields?: Record<string, unknown> };

export default function Uploads() {
  const [recs, setRecs] = useState<Rec[]>([]);
  const [sending, setSending] = useState<{ sent: number; size: number } | null>(null);
  const load = useCallback(async () => setRecs((await vault.queryRecords({ pathPrefix: "Uploads/", includeFields: true })) as Rec[]), []);
  useEffect(() => { void load(); }, [load]);

  const send = async (rec: Rec, f: PickedFile) => {
    setSending({ sent: 0, size: f.size });
    try {
      await vault.upload!(rec.id, f, { onProgress: (p) => setSending({ sent: p.sent, size: p.size }) });
      const fresh = (await vault.getRecord(rec.id)) as Rec | null;
      // (no version to change from: left "uploading", as a failed send is)
      if (!fresh?.updatedAt) throw new Error("its record has no version to change from");
      await vault.updateRecord(rec.id, { if_updated_at: fresh.updatedAt, fields: { status: "waiting" } });
    } catch { /* left "uploading": Pick it again goes on */ }
    setSending(null);
    await load();
  };
  const add = async () => {
    const [f] = await app.pick({ bytes: false });
    if (!f) return;
    // a record of that name left from before (an earlier run, a send never finished) is the one it goes on
    const path = `Uploads/${f.name}`;
    const rec = ((await vault.createRecord({ path, body: "", fields: { status: "uploading" } }).catch(async (e: unknown) => {
      const was = await vault.getRecord(path);
      if (!was) throw e;
      return was;
    })) as Rec);
    await load();
    await send(rec, f);
  };
  const again = async (rec: Rec) => {
    const [f] = await app.pick({ bytes: false });
    if (f) await send(rec, f);
  };

  return (
    <Page title="Uploads">
      <Button onClick={() => void add()}>Add a file</Button>
      <section aria-label="Being added">
        {sending && <progress max={sending.size || 1} value={sending.sent} />}
        {recs.map((r) => (
          <p key={r.id}>
            {r.path.slice("Uploads/".length)}: {r.fields?.status === "waiting" ? "Uploaded" : "Not finished"}
            {r.fields?.status === "uploading" && !sending && <Button small onClick={() => void again(r)}>Pick it again</Button>}
          </p>
        ))}
      </section>
    </Page>
  );
}
