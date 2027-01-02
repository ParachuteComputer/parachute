// Vite's dev server for the shell (`tauri dev`, tauri.conf.json `beforeDevCommand`): `npm run dev` told of a sandbox
// origin, so the shell's frames run through the proxy in dev as they do in the built app. The origin is
// PARACHUTE_SANDBOX_ORIGIN, else the one in src-tauri/dev-sandbox-origin.txt; the shell reads the same two (src-tauri/src/lib.rs
// `dev_sandbox_origin`). Only one on this machine: the shell's frames fall back to srcdoc, and a srcdoc frame on a page that
// may frame a remote origin could go there with what it read. Takes Vite's own arguments.
import { readFileSync } from "node:fs";

process.env.PARACHUTE_SANDBOX_ORIGIN ||= readFileSync(new URL("../src-tauri/dev-sandbox-origin.txt", import.meta.url), "utf8").trim();
if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(process.env.PARACHUTE_SANDBOX_ORIGIN)) {
  console.error(`tauri dev needs PARACHUTE_SANDBOX_ORIGIN at http://127.0.0.1:<port>, not ${JSON.stringify(process.env.PARACHUTE_SANDBOX_ORIGIN)} (unset, it is the one in src-tauri/dev-sandbox-origin.txt)`);
  process.exit(1);
}
await import("../node_modules/vite/bin/vite.js");
