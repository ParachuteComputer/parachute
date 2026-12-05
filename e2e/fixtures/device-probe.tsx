import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { app, Button, Linked, Page, services, storage, voice } from "parachute";

type Ev = { id: string; kind: number; pubkey: string; content: string; tags: string[][]; created_at: number };

export default function DeviceProbe() {
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [room, setRoom] = useState<{ id: string; name: string } | null>(null);
  const [evs, setEvs] = useState<Ev[]>([]);
  const [me, setMe] = useState("");
  const [draft, setDraft] = useState("");
  const [attached, setAttached] = useState<{ name: string; type: string; bytes: ArrayBuffer } | null>(null);
  const [media, setMedia] = useState<Record<string, string>>({});
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  // as a chat does: the newest message in view when one arrives, and kept there while the log is at its foot and the
  // frame gets shorter (the shell's recorder opening); a finger that scrolls up unsticks it
  useLayoutEffect(() => { const el = log.current; if (el && stuck.current) el.scrollTop = el.scrollHeight; }, [evs, media]);
  useEffect(() => {
    // another room opens at its newest
    stuck.current = true;
    const el = log.current;
    if (!el) return;
    const onScroll = () => { stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8; };
    const ro = new ResizeObserver(() => { if (stuck.current) el.scrollTop = el.scrollHeight; });
    el.addEventListener("scroll", onScroll);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", onScroll); ro.disconnect(); };
  }, [room]);

  useEffect(() => {
    void services.me().then((m) => setMe(m.pubkey));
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

  useEffect(() => {
    if (!room) return;
    setEvs([]);
    void storage.get(`draft:${room.id}`).then((v) => { if (typeof v === "string") setDraft(v); });
    const r = services.relay("rooms");
    return r.subscribe([{ kinds: [9], "#h": [room.id] }], (got: unknown[]) => {
      const list = got as Ev[];
      setEvs((prev) => {
        const m = new Map(prev.map((x) => [x.id, x]));
        for (const e of list) m.set(e.id, e);
        return [...m.values()].sort((a, b) => a.created_at - b.created_at);
      });
    });
  }, [room]);

  useEffect(() => {
    for (const e of evs) {
      const im = e.tags.find((t) => t[0] === "imeta");
      if (!im || media[e.id]) continue;
      const x = im.find((p) => p.startsWith("x "))?.slice(2);
      const mt = im.find((p) => p.startsWith("m "))?.slice(2) ?? "";
      const ext = mt.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
      if (x && (mt.startsWith("image/") || mt.startsWith("audio/"))) {
        void services.media("rooms", x, ext).then((m) => {
          setMedia((p) => ({ ...p, [e.id]: URL.createObjectURL(new Blob([m.bytes], { type: m.type })) }));
        });
      }
    }
  }, [evs, media]);

  const setDraftAndSave = (v: string) => {
    setDraft(v);
    if (room) void storage.set(`draft:${room.id}`, v);
  };

  const saveFile = async (e: Ev, name: string) => {
    const im = e.tags.find((t) => t[0] === "imeta");
    const x = im?.find((p) => p.startsWith("x "))?.slice(2) ?? "";
    const mt = im?.find((p) => p.startsWith("m "))?.slice(2) ?? "application/octet-stream";
    const ext = mt.split("/")[1] ?? "bin";
    const m = await services.media("rooms", x, ext);
    const r = await app.save(name, m.bytes, mt);
    setStatus(`Saved to Downloads as ${r.saved}`);
  };

  const pick = async () => {
    const fs = await app.pick({ multiple: true });
    if (fs[0]) setAttached(fs[0]);
  };

  const send = async () => {
    if (!room) return;
    const tags: string[][] = [["h", room.id]];
    if (attached) {
      const up = (await services.upload("rooms", attached.bytes, attached.type)) as { url: string; sha256: string; size: number; type: string };
      tags.push(["imeta", `url ${up.url}`, `m ${up.type}`, `x ${up.sha256}`, `size ${up.size}`, `filename ${attached.name}`]);
      setAttached(null);
    }
    await services.relay("rooms").publish({ kind: 9, content: draft, tags });
    setDraftAndSave("");
  };

  const recordVoice = async () => {
    if (!room || recording) return;
    setRecording(true);
    try {
      const rec = await voice.record();
      if (rec) {
        const up = (await services.upload("rooms", rec.bytes, rec.type)) as { url: string; sha256: string; size: number; type: string };
        await services.relay("rooms").publish({ kind: 9, content: "", tags: [["h", room.id], ["imeta", `url ${up.url}`, `m ${up.type}`, `x ${up.sha256}`, `size ${up.size}`, "filename voice.webm"]] });
      }
    } finally {
      setRecording(false);
    }
  };

  if (!room) {
    return (
      <Page title="Rooms">
        <section role="region" aria-label="Your rooms">
          {rooms.map((r) => <Button key={r.id} onClick={() => setRoom(r)}>{r.name}</Button>)}
        </section>
      </Page>
    );
  }

  return (
    <div className="room" style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column" }}>
      <style>{`.room .scroll { flex: 1; min-height: 0; overflow-y: auto; }`}</style>
      {status && <p role="status">{status}</p>}
      <div className="scroll" role="log" ref={log}>
        {evs.map((e) => {
          const im = e.tags.find((t) => t[0] === "imeta");
          const fname = im?.find((p) => p.startsWith("filename "))?.slice(9) ?? "file";
          const mt = im?.find((p) => p.startsWith("m "))?.slice(2) ?? "";
          return (
            <article key={e.id} className={e.pubkey === me ? "mine" : ""}>
              {e.content && <p><Linked text={e.content} web /></p>}
              {mt.startsWith("image/") && media[e.id] && <img src={media[e.id]} alt={fname} width={48} height={48} />}
              {mt.startsWith("audio/") && media[e.id] && <audio controls aria-label={`Voice note ${fname}`} src={media[e.id]} />}
              {im && !mt.startsWith("image/") && !mt.startsWith("audio/") && <Button onClick={() => void saveFile(e, fname)}>{`Save ${fname}`}</Button>}
            </article>
          );
        })}
      </div>
      <div>
        <button type="button" aria-label="Choose files to attach" onClick={() => void pick()}>Attach</button>
        <button type="button" aria-label="Record a voice note" aria-pressed={recording} onClick={() => void recordVoice()}>Mic</button>
        <input aria-label={`Message ${room.name}`} value={draft} onChange={(e) => setDraftAndSave(e.target.value)} />
        <button type="button" aria-label="Send message" onClick={() => void send()}>Send</button>
      </div>
    </div>
  );
}
