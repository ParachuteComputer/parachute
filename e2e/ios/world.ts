// What the iPhone drive signs in to (scripts/ios-drive.sh): the e2e hubs (e2e/hub.ts: a person's Parachute on loopback,
// their throwaway key linked to its owner), the fake Buzz relay (e2e/services/servers.ts) holding one room the person
// is in, and the Rooms applet in the home vault, pointed at that relay, as it is installed for real. Writes the hub's
// address, the key and the room's name to the file named first, then keeps the servers up until it is stopped.
//   npx vite-node e2e/ios/world.ts <out.json>
import { writeFileSync } from "node:fs";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import globalSetup, { globalTeardown, hubState, record } from "../hub";
import { pubOf } from "../keys";
import { startRelay } from "../services/servers";

const ROOMS_FIXTURE = `import { useEffect, useState } from "react";
import { Page, services } from "parachute";
export default function Rooms() {
  const [rooms, setRooms] = useState<string[]>([]);
  const [msgs, setMsgs] = useState<string[]>([]);
  useEffect(() => {
    const r = services.relay("rooms");
    return r.subscribe([{ kinds: [39000] }, { kinds: [9] }], (evs) => {
      for (const e of evs) {
        if (e.kind === 39000) { const n = e.tags?.find((t: string[]) => t[0] === "name")?.[1]; if (n) setRooms((p) => (p.includes(n) ? p : [...p, n])); }
        if (e.kind === 9 && e.content) setMsgs((p) => (p.includes(e.content) ? p : [...p, e.content]));
      }
    });
  }, []);
  return <Page title="Rooms">{rooms.map((n) => <h2 key={n}>{n}</h2>)}{msgs.map((m) => <p key={m}>{m}</p>)}</Page>;
}
`;

const out = process.argv[2];
if (!out) throw new Error("usage: world.ts <out.json>");
await globalSetup();
const state = hubState();
const relay = await startRelay();
const host = generateSecretKey(), mira = generateSecretKey(), now = Math.floor(Date.now() / 1000);
const id = crypto.randomUUID(), room = "Garden";
relay.events.push(finalizeEvent({ kind: 0, created_at: now - 9000, content: JSON.stringify({ name: "Mira" }), tags: [] }, mira));
relay.events.push(finalizeEvent({ kind: 39002, created_at: now - 8000, content: "", tags: [["d", id], ["p", pubOf(state.key)], ["p", getPublicKey(mira)]] }, host));
relay.events.push(finalizeEvent({ kind: 39000, created_at: now - 8000, content: "", tags: [["d", id], ["name", room]] }, host));
relay.events.push(finalizeEvent({ kind: 9, created_at: now - 3000, content: "The beans are up along the fence.", tags: [["h", id]] }, mira));
await record(state, "create", {
  path: "Applets/Rooms", extension: "tsx", tags: ["applet"], body: ROOMS_FIXTURE,
  fields: { applet: { contract: 2, id: "rooms", name: "Rooms", glyph: "◈", note: "your rooms on a Buzz relay", access: [] }, services: [{ id: "rooms", kind: "nostr-relay", url: relay.url, publish: [9] }] },
});
writeFileSync(out, JSON.stringify({ hub: state.origin, key: state.key, room, relay: relay.url }), { mode: 0o600 });
console.log(`world: hub ${state.origin}, relay ${relay.url}, room ${room}`);
const stop = async () => { await relay.close().catch(() => {}); await globalTeardown(); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
