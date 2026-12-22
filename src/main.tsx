import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import App from "./shell/App";
import { applyToDocument } from "./theme/store";
import { registerServiceWorker } from "./services/swRegister";
import { inShell } from "./vault/oauth";
import { openTokens } from "./vault/store";

// the person's look (the copy kept of their theme record, else the built-in one) before anything is drawn
applyToDocument();

// web-only app-shell & push service worker (no-ops inside Tauri native webviews and Vite dev; never blocks startup)
void registerServiceWorker();

const draw = () => createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
// on a device the vaults' sign-ins come from its key store first. A keyring that asks the person to unlock it can take
// as long as they do: the app opens then, and its calls wait for the tokens (vault/store.ts)
if (inShell()) void Promise.race([openTokens(), new Promise((r) => setTimeout(r, 1500))]).then(draw, draw);
else draw();
