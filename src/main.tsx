import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import App from "./shell/App";
import { applyToDocument } from "./theme/store";
import { registerServiceWorker } from "./services/swRegister";

// the person's look (the copy kept of their theme record, else the built-in one) before anything is drawn
applyToDocument();

// web-only app-shell & push service worker (no-ops inside Tauri native webviews and Vite dev; never blocks startup)
void registerServiceWorker();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
