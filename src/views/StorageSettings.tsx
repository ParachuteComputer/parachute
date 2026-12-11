// Settings → Storage (§5.1, T-679 Phase 2 Slice 1):
// Per-vault and per-folder offline storage usage (item count, byte size, syncedAt, skipped >100 MB / cap files,
// cap indicator & adjustable per-vault limit) with "Remove from this device" per folder and per vault.

import { useEffect, useSyncExternalStore } from "react";
import { useVaults } from "../vault/hooks";
import { deviceKept, formatBytes, keptBytes, keptSync, stopKeptWatch, type KeptFolder } from "../vault/kept";

const MB = 1024 * 1024;
const GB = 1024 * MB;

const CAP_OPTIONS: { label: string; bytes: number }[] = [
  { label: "50 MB", bytes: 50 * MB },
  { label: "100 MB", bytes: 100 * MB },
  { label: "200 MB", bytes: 200 * MB },
  { label: "500 MB", bytes: 500 * MB },
  { label: "1 GB", bytes: 1 * GB },
  { label: "2 GB", bytes: 2 * GB },
  { label: "5 GB", bytes: 5 * GB },
];

export function formatSyncedAt(ms: number | null, now = Date.now()): string {
  if (!ms) return "Not synced yet";
  const diff = Math.max(0, now - ms);
  if (diff < 60_000) return "Synced just now";
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `Synced ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Synced ${hrs} hr ago`;
  return `Synced ${new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

export function folderSummaryLine(f: Pick<KeptFolder, "pathPrefix" | "itemCount" | "byteSize">): string {
  const items = f.itemCount === 1 ? "1 item" : `${f.itemCount} items`;
  return `${f.pathPrefix} · ${items} · ${formatBytes(f.byteSize)}`;
}

function stateLabel(state: KeptFolder["state"]): string | null {
  if (state === "syncing") return "Syncing…";
  if (state === "paused_cap") return "Paused — storage limit reached";
  if (state === "locked") return "Locked — sign in again";
  return null;
}

const fileNameOf = (p: string) => p.split("/").pop() || p;

export default function StorageSettings() {
  const store = deviceKept();
  const vaults = useVaults();
  useSyncExternalStore(store.subscribe, store.version);

  useEffect(() => {
    void store.ready();
  }, [store]);

  const allFolders = store.allFolders();
  const vaultKeys = [...new Set([...vaults.map((v) => v.key), ...allFolders.map((f) => f.vault)])];
  const vaultNameOf = (key: string) => vaults.find((v) => v.key === key)?.vault ?? key;

  if (!vaultKeys.length) {
    return (
      <section className="card" aria-labelledby="s-storage">
        <h3 id="s-storage" className="sr-only">Offline storage</h3>
        <p className="quiet">No vaults on this device yet.</p>
      </section>
    );
  }

  return (
    <section className="card" aria-labelledby="s-storage">
      <h3 id="s-storage" className="sr-only">Offline storage</h3>
      <p className="settings-lead small quiet">
        Folders kept on this device stay available offline. Files over 100 MB are skipped and listed below. Kept folders are never silently removed when a limit is reached.
      </p>
      {vaultKeys.map((key) => {
        const name = vaultNameOf(key);
        const folders = store.foldersForVault(key);
        const used = keptBytes(folders);
        const cap = store.getCap(key);
        const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
        const capChoices = CAP_OPTIONS.some((o) => o.bytes === cap)
          ? CAP_OPTIONS
          : [...CAP_OPTIONS, { label: formatBytes(cap), bytes: cap }].sort((a, b) => a.bytes - b.bytes);

        return (
          <section key={key} className="storage-vault" aria-label={`Storage for ${name}`}>
            <div className="storage-vault-head">
              <div>
                <h4>{name}</h4>
                <p className="small quiet">
                  {formatBytes(used)} of {formatBytes(cap)} used ({pct}%)
                </p>
              </div>
              <div className="storage-vault-acts">
                <label className="small storage-cap-label">
                  <span>Limit</span>{" "}
                  <select
                    aria-label={`Storage limit for ${name}`}
                    value={String(cap)}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      // a higher limit: what waited for room is read now
                      if (Number.isFinite(next) && next > 0) void store.setCap(key, next).then(() => keptSync().syncAll(key));
                    }}
                  >
                    {capChoices.map((opt) => (
                      <option key={opt.bytes} value={String(opt.bytes)}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                {folders.length > 0 && (
                  <button
                    type="button"
                    className="quiet-button"
                    aria-label={`Remove all kept folders for ${name} from this device`}
                    onClick={() => { for (const f of folders) stopKeptWatch(f.vault, f.pathPrefix); void store.removeVaultFromDevice(key); }}
                  >
                    Remove from this device
                  </button>
                )}
              </div>
            </div>
            <div className="storage-meter" role="progressbar" aria-label={`${name} storage usage`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="storage-meter-fill" style={{ width: `${pct}%` }} />
            </div>
            {folders.length === 0 ? (
              <p className="small quiet">Nothing kept offline yet.</p>
            ) : (
              <ul className="plain storage-folders" aria-label={`Kept folders in ${name}`}>
                {folders.map((f) => {
                  const st = stateLabel(f.state);
                  return (
                    <li key={f.pathPrefix} className="line storage-folder-row">
                      <div className="storage-folder-info">
                        <strong>{folderSummaryLine(f)}</strong>
                        <p className="small quiet">
                          {formatSyncedAt(f.syncedAt)} · {f.filesMode === "all" ? "with files" : "notes only"}
                          {st ? ` · ${st}` : ""}
                        </p>
                        {f.lastError && <p className="small quiet">Couldn't sync: {f.lastError}</p>}
                        {f.skippedFiles.length > 0 && (
                          <ul className="plain storage-skipped small" aria-label={`Skipped files in ${f.pathPrefix}`}>
                            {f.skippedFiles.map((s) => (
                              <li key={`${s.recordId}:${s.path}`}>
                                Skipped {fileNameOf(s.path)} ({formatBytes(s.size)}):{" "}
                                {s.reason === "over_file_cap" ? "over 100 MB file limit" : "storage limit reached"}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="storage-folder-acts">
                        {f.state !== "locked" && (
                          <button
                            type="button"
                            className="quiet-button"
                            aria-label={`Sync ${f.pathPrefix} now`}
                            onClick={() => void keptSync().syncFolder(f.vault, f.pathPrefix)}
                          >
                            Sync
                          </button>
                        )}
                        <button
                          type="button"
                          className="quiet-button"
                          aria-label={`Remove ${f.pathPrefix} from this device`}
                          onClick={() => { stopKeptWatch(f.vault, f.pathPrefix); void store.removeFolderFromDevice(f.vault, f.pathPrefix); }}
                        >
                          Remove from this device
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}
