import { useCallback, useEffect, useState } from "react";
import { Button, Page, services } from "parachute";

type Ev = { id: string; kind: number; pubkey: string; content: string; tags: string[][]; created_at: number };
type Row = { rid: string; action: string; credential: string; class: string; scope: string; ttl_s: number; uses: number; reach?: string | null; read_key?: string | null; answer?: { decision: string; until?: number | null } | null };
type View = { refused: string | null; trust?: string; rows: Row[] };

export default function ApprovalsProbe() {
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [room, setRoom] = useState<string | null>(null);
  const [evs, setEvs] = useState<Ev[]>([]);
  const [views, setViews] = useState<Record<string, View>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Record<string, string>>({});
  const [cmdDone, setCmdDone] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const r = services.relay("rooms");
    return r.subscribe([{ kinds: [39000] }], (got: unknown[]) => {
      const list = got as Ev[];
      setRooms((prev) => {
        const m = new Map(prev.map((x) => [x.id, x]));
        for (const e of list) {
          const id = e.tags.find((t) => t[0] === "d")?.[1];
          const name = e.tags.find((t) => t[0] === "name")?.[1] ?? id;
          if (id) m.set(id, { id, name: name ?? id });
        }
        return [...m.values()];
      });
    });
  }, []);

  const refreshCards = useCallback((list: Ev[]) => {
    for (const e of list) {
      if (e.content.includes("uni-sealed-approval")) {
        void services.card("rooms", e).then(
          (v) => setViews((p) => ({ ...p, [e.id]: v as View })),
          // the shell refuses an applet without the approvals grant by code: said here as Rooms said it
          (err) => setViews((p) => ({ ...p, [e.id]: { refused: (err as { code?: string })?.code === "not_granted" ? "This applet isn't allowed to answer approvals." : String((err as Error)?.message ?? err), rows: [] } })),
        );
      }
    }
  }, []);

  useEffect(() => {
    if (!room) return;
    setEvs([]);
    const r = services.relay("rooms");
    return r.subscribe([{ kinds: [9], "#h": [room] }], (got: unknown[]) => {
      const list = got as Ev[];
      setEvs((prev) => {
        const m = new Map(prev.map((x) => [x.id, x]));
        for (const e of list) m.set(e.id, e);
        const all = [...m.values()].sort((a, b) => a.created_at - b.created_at);
        refreshCards(all);
        return all;
      });
    });
  }, [room, refreshCards]);

  const answer = async (e: Ev, rid: string) => {
    setErrs((p) => ({ ...p, [e.id]: "" }));
    try {
      const r = await services.answer("rooms", e, "approve", [rid]) as { also?: { card: string; view: View }[] };
      setDone((p) => ({ ...p, [e.id]: "Approved · open until now" }));
      // "Approve all" on Parachute's sheet answered these too: drawn answered as the Room applet draws them
      for (const a of r.also ?? []) {
        setViews((p) => ({ ...p, [a.card]: a.view }));
        setDone((p) => ({ ...p, [a.card]: "Approved · open until now" }));
      }
    } catch (err) {
      setErrs((p) => ({ ...p, [e.id]: String((err as Error)?.message ?? err) }));
    }
  };

  const giveSecret = async (e: Ev) => {
    try {
      await services.secret("rooms", e);
      setDone((p) => ({ ...p, [e.id]: "Sent sealed. Only Uni can open it." }));
    } catch (err) {
      setErrs((p) => ({ ...p, [e.id]: String((err as Error)?.message ?? err) }));
    }
  };

  const trust = async (e: Ev) => {
    try {
      await services.trust("rooms", e);
      refreshCards(evs);
    } catch (err) {
      setErrs((p) => ({ ...p, [e.id]: String((err as Error)?.message ?? err) }));
    }
  };

  const approveCmd = async (e: Ev) => {
    if (!room) return;
    try {
      await services.relay("rooms").publish({ kind: 9, content: "/approve", tags: [["h", room]] });
      setCmdDone((p) => ({ ...p, [e.id]: true }));
    } catch (err) {
      setErrs((p) => ({ ...p, [e.id]: String((err as Error)?.message ?? err) }));
    }
  };

  if (!room) {
    return (
      <Page title="Rooms">
        <section role="region" aria-label="Your rooms">
          {rooms.map((r) => <Button key={r.id} onClick={() => setRoom(r.id)}>{r.name}</Button>)}
        </section>
      </Page>
    );
  }

  return (
    <Page title="Room">
      <div role="log">
        {evs.map((e) => {
          if (e.content.includes("uni-sealed-approval")) {
            const v = views[e.id];
            if (!v) return null;
            if (v.refused) {
              return (
                <div key={e.id} role="group" aria-label="Uni's card">
                  <p>{v.refused}</p>
                  {v.trust && <Button onClick={() => void trust(e)}>Trust Uni's key…</Button>}
                </div>
              );
            }
            const r = v.rows[0];
            if (!r) return null;
            const lines = r.scope.split(/\r?\n/).filter(Boolean);
            const lead = r.reach ?? lines[0] ?? r.scope;
            const rest = lines.filter((l) => l !== lead && l !== r.read_key).join("\n");
            return (
              <div key={e.id} role="group" aria-label="Uni asks to use a credential">
                <p className="what">{lead}</p>
                {r.read_key && <p>{r.read_key}</p>}
                {rest && <p className="scope">{rest}</p>}
                <p>{`${r.credential} · ${r.action}, ${Math.round(r.ttl_s / 60)} min, ${r.uses === 1 ? "once" : `${r.uses}x`} · asked`}</p>
                <details><summary>Details</summary><p>{`Job ${r.rid.slice(0, 4)} ${r.rid.slice(4, 8)}`}</p></details>
                {errs[e.id] && <p role="alert">{errs[e.id]}</p>}
                {done[e.id] ? <p>{done[e.id]}</p> : <Button onClick={() => void answer(e, r.rid)}>Approve</Button>}
              </div>
            );
          }
          if (e.content.includes("uni-secret-request")) {
            return (
              <div key={e.id} role="group" aria-label="Uni asks for a secret">
                <p>{e.content}</p>
                {errs[e.id] && <p role="alert">{errs[e.id]}</p>}
                {done[e.id] ? <p>{done[e.id]}</p> : <Button onClick={() => void giveSecret(e)}>Give it…</Button>}
              </div>
            );
          }
          if (e.content.includes("Hermes wants to run a command")) {
            return (
              <div key={e.id} role="group" aria-label="Hermes asks to run a command">
                <p>{e.content}</p>
                {cmdDone[e.id] ? <p>You said /approve</p> : <Button onClick={() => void approveCmd(e)}>Approve once</Button>}
              </div>
            );
          }
          return <article key={e.id}>{e.content}</article>;
        })}
      </div>
    </Page>
  );
}
