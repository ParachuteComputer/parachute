// The own files of Parachute's own applets that are folders (applets/<name>/, src/applet/imports.ts), built into the app
// with them (parachuteSource.ts BUNDLED). One import per file, so the app's bundle and the e2e's node bundle read them
// the same way; officialFiles.test.ts checks this list is exactly what each folder holds.
import vaultChanges from "../../applets/vault/changes.tsx?raw";
import vaultHelpers from "../../applets/vault/helpers.tsx?raw";
import vaultPacks from "../../applets/vault/packs.tsx?raw";
import vaultReading from "../../applets/vault/reading.tsx?raw";
import vaultSharing from "../../applets/vault/sharing.tsx?raw";
import vaultStructured from "../../applets/vault/structured.tsx?raw";
import vaultStyles from "../../applets/vault/styles.css?raw";
import captureModes from "../../applets/capture/modes.tsx?raw";
import captureRecordings from "../../applets/capture/recordings.tsx?raw";
import type { OfficialFile } from "./parachuteSource";

export const OFFICIAL_FILES: Partial<Record<string, OfficialFile[]>> = {
  capture: [
    { name: "modes", extension: "tsx", body: captureModes },
    { name: "recordings", extension: "tsx", body: captureRecordings },
  ],
  vault: [
    { name: "changes", extension: "tsx", body: vaultChanges },
    { name: "helpers", extension: "tsx", body: vaultHelpers },
    { name: "packs", extension: "tsx", body: vaultPacks },
    { name: "reading", extension: "tsx", body: vaultReading },
    { name: "sharing", extension: "tsx", body: vaultSharing },
    { name: "structured", extension: "tsx", body: vaultStructured },
    { name: "styles", extension: "css", body: vaultStyles },
  ],
};
