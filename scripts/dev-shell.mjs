// Vite's dev server for the shell (`tauri dev`, tauri.conf.json `beforeDevCommand`): `npm run dev` told of a sandbox
// origin, so the shell's frames run through the proxy in dev as they do in the built app. The origin is
// PARACHUTE_SANDBOX_ORIGIN, else the one in src-tauri/dev-sandbox-origin.txt; the shell reads the same two (src-tauri/src/lib.rs
// `dev_sandbox_origin`). Takes Vite's own arguments.
import { readFileSync } from "node:fs";

process.env.PARACHUTE_SANDBOX_ORIGIN ||= readFileSync(new URL("../src-tauri/dev-sandbox-origin.txt", import.meta.url), "utf8").trim();
await import("../node_modules/vite/bin/vite.js");
