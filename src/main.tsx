import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./theme/motion.css";
import "./theme/fonts.css";
import App from "./shell/App";
import { applyToDocument } from "./theme/store";
import { registerServiceWorker } from "./services/swRegister";
import { OpenSignIns } from "./shell/OpenSignIns";
import { openTokens, tokensToRead } from "./vault/store";

// the person's look (the copy kept of their theme record, else the built-in one) before anything is drawn
applyToDocument();

// web-only app-shell & push service worker (no-ops inside Tauri native webviews and Vite dev; never blocks startup)
void registerServiceWorker();

const root = createRoot(document.getElementById("root")!);
// on a device the vaults' sign-ins come from its key store first (vault/store.ts): nothing of the app runs without them
root.render(<StrictMode>{tokensToRead() ? <OpenSignIns><App /></OpenSignIns> : <App />}</StrictMode>);
if (!tokensToRead()) void openTokens();
