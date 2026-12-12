// A real 2-line photo-journal screen for e2e/attachments.spec.ts (T-684 Phase 1 Slice 2):
// <Note id={rec.id} body={rec.body} /> + <Attachments record={rec.id} add />
import { useEffect, useState } from "react";
import { Attachments, Loading, Note, Page, vault, type AppletRecord } from "parachute";

export default function PhotoJournal() {
  const [rec, setRec] = useState<AppletRecord | null>(null);
  const load = async () => {
    const rows = await vault.queryRecords({ pathPrefix: "PhotoJournal/", includeBody: true });
    setRec(rows[0] ?? null);
  };
  useEffect(() => { void load(); }, []);
  return (
    <Page title="Photo Journal" onRefresh={load}>
      {!rec ? <Loading>Loading entry…</Loading> : (
        <>
          <Note id={rec.id} body={rec.body ?? ""} path={rec.path} />
          <Attachments record={rec.id} add />
        </>
      )}
    </Page>
  );
}
