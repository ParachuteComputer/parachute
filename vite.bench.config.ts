// The applet bench's page (bench/, docs/BENCH.md): the app's own kit plugins and content policy, so the frame it runs
// is the app's frame. `vite build -c vite.bench.config.ts` → dist-bench/; `vite preview -c vite.bench.config.ts` serves it
// (the matrix, playwright.bench.config.ts, and the agent CLI, scripts/applet-bench.ts).
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { appConfig } from "./vite.config";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// its frames are srcdoc: no sandbox origin
const app = appConfig(null);
// every plugin of the app's but the web host's manifest, and the sandbox proxy with the preview that goes by that manifest (the react plugin, the frame's kits)
const plugins = (app.plugins ?? []).flat().filter((p): p is Plugin => !!p && typeof p === "object" && "name" in p && !["parachute-hosted", "parachute-sandbox"].includes(p.name));
const headers = app.server?.headers;

export default defineConfig({
  root: here("./bench"),
  base: "./",
  plugins,
  resolve: app.resolve,
  define: app.define,
  clearScreen: false,
  logLevel: "warn",
  server: { port: 4183, strictPort: true, headers },
  preview: { port: 4183, strictPort: true, headers },
  build: { outDir: here("./dist-bench"), emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 10_000 },
});
