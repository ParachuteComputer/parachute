// TEST ONLY. The key store of the app on a device (src-tauri/src/key.rs), for the end-to-end tests of the web build: a
// test that sets `window.__parachuteE2EKeyStore = true` gets a device with a key store and no key, so it can walk
// Make your key, Back up and Use an existing key as a person does. The same commands as key.rs, with its rules: one
// key per device; the recovery key shows without the unlock only in the backup step within 10 minutes of the key being
// made here; otherwise what confirms here (e2eNative's levels): the device unlock alone (`window.__parachuteE2EUnlock = "pass"`), a PIN kept
// here never asked; with Confirm with the PIN, the PIN alone.
// Compiled in only when the build sets VITE_E2E_SIGNER=1 (key.ts), and CI checks the app's bundle has no trace of it
// (scripts/no-test-signer.sh).
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { decode, nsecEncode, npubEncode } from "nostr-tools/nip19";

/** levels.rs `PIN_GONE`: Confirm with the PIN, and none kept here (e2eNative uses it too). */
export const PIN_GONE = "This device confirms with your Parachute PIN, and none is kept here: set a new one with your recovery key in Settings → This device → Security.";
/** With Confirm with the PIN, the PIN alone, as levels.rs `pass` asks it: none kept is `passcode_unset`, never the unlock. */
function pinHere(lv: { confirm?: string; passcode: string | null }, typed: unknown): void {
  if (lv.confirm !== "pin") return;
  if (lv.passcode === null) throw no("passcode_unset", PIN_GONE);
  if (typed !== lv.passcode) throw no("passcode", typed == null ? "Your Parachute PIN is needed for this." : "That PIN isn't it.");
}

const KEPT = "parachute.e2e.keystore";
const FRESH_MS = 10 * 60_000;
type Kept = { hex: string; made: number | null };
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
const read = (): Kept | null => { try { return JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Kept | null; } catch { return null; } };
const write = (k: Kept | null) => { if (k) sessionStorage.setItem(KEPT, JSON.stringify(k)); else sessionStorage.removeItem(KEPT); };
const info = (k: Kept) => ({ npub: npubEncode(getPublicKey(bytes(k.hex))) });
const no = (code: string, message: string) => ({ code, message });

/** e2eNative's levels for this tab: the Parachute PIN kept, and what confirms here. */
const levelsKept = (): { passcode: string | null; confirm?: string } => { try { return (JSON.parse(sessionStorage.getItem("parachute.e2e.levels") ?? "null") as { passcode: string | null; confirm?: string } | null) ?? { passcode: null }; } catch { return { passcode: null }; } };

/** The test device's key (64 hex), for its signer (native.ts). */
export const storedKey = () => read()?.hex ?? null;

export async function e2eKeyCommand(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const k = read();
  const install = (hexKey: string, made: number | null) => {
    if (k) throw "This device already has a key. Remove it in Settings first.";
    const n = { hex: hexKey, made };
    write(n);
    return info(n);
  };
  switch (cmd) {
    case "key_status": return k ? info(k) : null;
    case "key_create": return install(hex(generateSecretKey()), Date.now());
    case "key_import": {
      const raw = String(args.secret ?? "").trim();
      if (raw.startsWith("npub1")) throw "That's your public key, which anyone may see. Paste your recovery key instead.";
      let h: string | null = /^[0-9a-f]{64}$/i.test(raw) ? raw.toLowerCase() : null;
      if (!h) { try { const d = decode(raw); if (d.type === "nsec") h = hex(d.data); } catch { /* not one */ } }
      if (!h) throw "That isn't a recovery key. Check you copied all of it.";
      return install(h, null);
    }
    // key.rs `key_forget`: what confirms here first (e2eNative's levels: the unlock alone, a PIN kept here never asked;
    // with Confirm with the PIN, the PIN alone)
    case "key_forget": {
      const lv = levelsKept();
      pinHere(lv, args.passcode);
      if (lv.confirm !== "pin") {
        const w = window as unknown as { __parachuteE2EUnlock?: string; __parachuteE2EUnlocks?: string[] };
        (w.__parachuteE2EUnlocks ??= []).push("remove key");
        if (w.__parachuteE2EUnlock !== "pass") throw no("unlock", "The device unlock was cancelled, so your key stays.");
      }
      write(null); return null;
    }
    case "key_backup": {
      if (!k) throw no("no_key", "This device has no key.");
      if (args.step !== true || k.made === null || Date.now() - k.made >= FRESH_MS) {
        const lv = levelsKept();
        pinHere(lv, args.passcode);
        if (lv.confirm !== "pin") {
          const w = window as unknown as { __parachuteE2EUnlock?: string; __parachuteE2EUnlocks?: string[] };
          (w.__parachuteE2EUnlocks ??= []).push("key backup");
          if (w.__parachuteE2EUnlock !== "pass") throw no("unlock", "The device unlock was cancelled, so nothing was shown.");
        }
      }
      return nsecEncode(bytes(k.hex));
    }
    default: throw `${cmd} isn't in the test build's key store`;
  }
}
