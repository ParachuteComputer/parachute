// A record and its files for e2e/attachments.spec.ts (T-700): <Attachments record={rec.id} add /> picks many at once.
import { useEffect, useState } from "react";
import { Attachments, Loading, Page, vault, type AppletRecord } from "parachute";

export default function AttachMany() {
  const [rec, setRec] = useState<AppletRecord | null>(null);
  const load = async () => {
    const rows = await vault.queryRecords({ pathPrefix: "Attached/" });
    setRec(rows[0] ?? null);
  };
  useEffect(() => { void load(); }, []);
  return (
    <Page title="Attach many" onRefresh={load}>
      {!rec ? <Loading>Loading…</Loading> : <Attachments record={rec.id} add />}
    </Page>
  );
}
