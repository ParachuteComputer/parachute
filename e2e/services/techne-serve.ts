// The Techne stand-in (techne.ts) as its own process, for the native side's test (src-tauri/tests/techne_program.rs):
// the same server the web specs use, so the Rust sign-in is held to the same door. Run with bun (CI's shell job has it).
//   bun e2e/services/techne-serve.ts '<accounts as JSON: { pubkey: Account }>'
// It prints one line, {origin, did, clientId}, then answers one line per command on stdin:
//   rotate          the DPoP nonce moves on                        -> "ok"
//   end             every token ends, as after its hour           -> "ok"
//   off <pubkey>    that key's "Programs can sign in" goes off     -> "ok"
//   seen            every request so far                           -> [TechneSeen, …]
import { createInterface } from "node:readline";
import { startTechne, type Account } from "./techne.ts";

const accounts = JSON.parse(process.argv[2] ?? "{}") as Record<string, Account>;
const t = await startTechne(accounts);
const say = (x: unknown) => process.stdout.write(`${JSON.stringify(x)}\n`);
say({ origin: t.origin, did: t.did, clientId: t.clientId });
for await (const line of createInterface({ input: process.stdin })) {
  const [cmd, arg] = line.trim().split(/\s+/);
  if (cmd === "rotate") { t.rotate(); say("ok"); }
  else if (cmd === "end") { t.endTokens(); say("ok"); }
  else if (cmd === "off" && arg && accounts[arg]) { accounts[arg].programs = false; say("ok"); }
  else if (cmd === "seen") say(t.seen);
  else say({ error: `unknown command: ${line}` });
}
await t.close();
process.exit(0);
