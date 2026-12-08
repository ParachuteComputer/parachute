// Canonical 4-tier vault path access policy (T-625): one classifier shared across
// manifest parsing (manifest.ts), contract helpers (contract.ts), sealed applet
// runtime (modules/vault.ts), cross-vault runtime (modules/vaults.ts), and
// housekeeping classification (vault/notes.ts). Pure: zero imports.
//
//   Tier 0 — Vault Engine:      `.parachute/**`
//                               Hard refused everywhere (read & write, manifest & runtime).
//   Tier 1 — Sealed Trust:      `Parachute/Approvals/**`, `Parachute/Allowed/**`,
//                               `Parachute/Keys` (and `Parachute/Keys/**`), `Parachute/Approved/**`
//                               Shell-only; never readable or writable by any applet (including Vault).
//   Tier 2 — Shell Config/Code: `Parachute/Settings` (exact shell record), `Parachute/Theme`,
//                               `Parachute/Bundles/**`, `Parachute/Apps/**`, `Parachute/Frame`,
//                               `Parachute/Applets/**`, `Parachute/Components/**`,
//                               `Parachute/From/**`, `Parachute/Receipts/**`, any other `Parachute/**`
//                               outside Tier 1/3, plus legacy `Applets/**` and `Components/**`.
//                               Shell-managed; ordinary sealed applets cannot request or read/write
//                               these. Vault keeps its documented browse exceptions (never Tier 0/1).
//   Tier 3 — Applet Data/Views: `Parachute/Settings/<Name>` (and legacy alias `Settings/<Name>`)
//                               scoped strictly to ONE named settings record (never folder-wide
//                               `Settings/` or `Parachute/Settings/`), plus `Parachute/Views/<type>/**`.
//                               A manifest may name only its own `Parachute/Settings/<Name>`; a legacy
//                               `Settings/<Other>` stays allowed (stressed on the card), as in 0.9.0.
//                               Folders inside `Settings/` (`Settings/Home/`) are the person's own.
//   User   — Everything else:   Normal user folders and records.

export const APPLETS_FOLDER = "Parachute/Applets/";
export const COMPONENTS_FOLDER = "Parachute/Components/";
export const APPLET_SETTINGS_FOLDER = "Parachute/Settings/";
export const LEGACY_SETTINGS_FOLDER = "Settings/";
export const VIEWS_FOLDER = "Parachute/Views/";

/** Known record extensions stripped when comparing paths or showing titles (T-625). */
export const KNOWN_EXT_RE = /\.(md|html?|tsx|jsx|yaml|yml|json|csv|txt)$/i;
export const stripKnownExt = (path: string): string => path.replace(KNOWN_EXT_RE, "");

/** Safe non-code extensions allowed for generic applet creation (`vaults.create`). */
export const SAFE_CREATE_EXTENSIONS = ["md", "yaml", "yml", "json", "csv", "txt"] as const;
export type SafeCreateExtension = (typeof SAFE_CREATE_EXTENSIONS)[number];


export type Tier = 0 | 1 | 2 | 3 | "user";

export type PathClass =
  | { tier: 0; kind: "engine" }
  | { tier: 1; kind: "trust" }
  | { tier: 2; kind: "shell" | "settings-folder" }
  | { tier: 3; kind: "applet-settings"; name: string; legacy: boolean }
  | { tier: 3; kind: "view" }
  | { tier: "user"; kind: "user" };

/** True when `name` is one plain record segment valid as an applet settings name. */
function validSettingsName(name: string): boolean {
  return !!name && name.length <= 80 && name === name.trim()
    && !/[/\u0000-\u001f\\%]/.test(name) && name !== "." && name !== "..";
}

/**
 * Validate a single applet settings record path in a manifest rule:
 * canonical `Parachute/Settings/<Name>` or legacy alias `Settings/<Name>`.
 * Never matches folder-wide `Parachute/Settings/`, `Settings/`, or shell `Parachute/Settings`.
 */
export function settingsRecordPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.startsWith(APPLET_SETTINGS_FOLDER)) {
    const name = raw.slice(APPLET_SETTINGS_FOLDER.length);
    return validSettingsName(name) ? raw : null;
  }
  if (raw.startsWith(LEGACY_SETTINGS_FOLDER)) {
    const name = raw.slice(LEGACY_SETTINGS_FOLDER.length);
    return validSettingsName(name) ? raw : null;
  }
  return null;
}

/** True when `path` is this applet's own Tier 3 settings record (canonical or legacy alias). */
export function isOwnSettingsRecord(path: string, appletName: string, appletId?: string): boolean {
  const valid = settingsRecordPath(path);
  if (!valid) return false;
  const rawName = valid.startsWith(APPLET_SETTINGS_FOLDER)
    ? valid.slice(APPLET_SETTINGS_FOLDER.length)
    : valid.slice(LEGACY_SETTINGS_FOLDER.length);
  const name = stripKnownExt(rawName).toLowerCase();
  if (name === appletName.trim().toLowerCase()) return true;
  if (appletId && name === appletId.trim().toLowerCase()) return true;
  return false;
}

/** Canonical 4-tier path classifier (case-insensitive on reserved prefixes). */
export function classifyPath(raw: string | null | undefined): PathClass {
  if (typeof raw !== "string" || !raw) return { tier: "user", kind: "user" };
  const lo = raw.toLowerCase();
  const loNoExt = stripKnownExt(raw).toLowerCase();

  // Tier 0: Vault Engine (.parachute/**)
  if (lo === ".parachute" || lo.startsWith(".parachute/")) return { tier: 0, kind: "engine" };

  // Tier 1: Sealed Trust (Approvals, Allowed, Keys, Approved)
  if (
    loNoExt === "parachute/approvals" || lo.startsWith("parachute/approvals/")
    || loNoExt === "parachute/allowed" || lo.startsWith("parachute/allowed/")
    || loNoExt === "parachute/keys" || lo.startsWith("parachute/keys/")
    || loNoExt === "parachute/approved" || lo.startsWith("parachute/approved/")
  ) {
    return { tier: 1, kind: "trust" };
  }

  // Tier 3: Saved views (Parachute/Views/**)
  if (lo === "parachute/views" || lo.startsWith("parachute/views/")) return { tier: 3, kind: "view" };

  // Shell Parachute/Settings (exact record) vs Parachute/Settings/<Name> (Tier 3) vs folder-wide Parachute/Settings/
  if (loNoExt === "parachute/settings") return { tier: 2, kind: "shell" };
  if (lo === "parachute/settings/") return { tier: 2, kind: "settings-folder" };
  if (lo.startsWith("parachute/settings/")) {
    const rest = raw.slice(APPLET_SETTINGS_FOLDER.length);
    if (validSettingsName(rest)) return { tier: 3, kind: "applet-settings", name: stripKnownExt(rest), legacy: false };
    return { tier: 2, kind: "settings-folder" };
  }

  // Legacy Settings/<Name> (Tier 3) vs folder-wide Settings/
  // (a note of the person's named `Settings`, at the vault's top, is theirs)
  if (lo === "settings/") return { tier: 2, kind: "settings-folder" };
  if (lo.startsWith("settings/")) {
    const rest = raw.slice(LEGACY_SETTINGS_FOLDER.length);
    if (validSettingsName(rest)) return { tier: 3, kind: "applet-settings", name: stripKnownExt(rest), legacy: true };
    // a folder of the person's own inside Settings/ (`Settings/Home/Wifi`): no applet's settings record is in it
    // (those are one plain name, `Settings/<Name>`), so it is theirs, as it was before T-625
    if (rest.includes("/") && !rest.startsWith("/")) return { tier: "user", kind: "user" };
    return { tier: 2, kind: "settings-folder" };
  }

  // Tier 2: All other Parachute/** (Settings, Theme, Bundles, Apps, Frame, Applets, Components, From, Receipts, unknown)
  // plus legacy top-level Applets/** and Components/**
  if (
    lo === "parachute" || lo.startsWith("parachute/")
    || lo === "applets" || lo.startsWith("applets/")
    || lo === "components" || lo.startsWith("components/")
  ) {
    return { tier: 2, kind: "shell" };
  }

  return { tier: "user", kind: "user" };
}

/**
 * Check whether an ordinary sealed applet's manifest `allow` rule may request `path`.
 * Returns a refusal message when blocked, or `null` when allowed.
 */
export function manifestRuleError(path: string, own?: { name: string; id?: string }): string | null {
  const c = classifyPath(path);
  if (c.tier === 0) return "a rule can't reach .parachute/, where the app keeps its own settings";
  if (c.tier === 1) return "a rule can't reach Parachute/ trust records (approvals, keys, or allows)";
  if (c.tier === 2) {
    if (c.kind === "settings-folder") return "a rule can't request folder-wide Settings/ or Parachute/Settings/: name only this applet's settings record, Parachute/Settings/<Name>";
    return "a rule can't reach Parachute/, Applets/, or Components/, which are managed by the app";
  }
  if (c.tier === 3) {
    if (c.kind === "view") return "a rule can't reach Parachute/Views/, which is reserved for Vault's saved views";
    // the canonical record is the applet's own only; a legacy `Settings/<Other>` (allowed in 0.9.0, said on the card
    // as another note it reads and changes, stressed) keeps working, so applets already allowed don't stop loading
    if (own && !c.legacy && !isOwnSettingsRecord(path, own.name, own.id)) {
      return "an applet can only request its own settings record (Parachute/Settings/<Name>), not another applet's";
    }
    return null;
  }
  return null;
}

/** Reserved folders an applet may never open notes in (`opens.ts`) or request in a manifest. */
export const RESERVED_FOLDERS = [".parachute/", "Parachute/", "Applets/", "Components/", "Settings/"] as const;
export const isReservedFolder = (path: string): boolean => classifyPath(path).tier !== "user";

/** Sealed applet runtime read gate (`modules/vault.ts`): allows User and single Tier 3 applet-settings records only. */
export function canSealedAppletRead(path: string | null | undefined): boolean {
  if (!path) return false;
  const c = classifyPath(path);
  return c.tier === "user" || (c.tier === 3 && c.kind === "applet-settings");
}

/** Sealed applet runtime write gate (`modules/vault.ts`): allows User and single Tier 3 applet-settings records only. */
export function canSealedAppletWrite(path: string | null | undefined): boolean {
  return canSealedAppletRead(path);
}

/** Cross-vault / Vault applet read gate (`modules/vaults.ts`): hard-refuses Tier 0 and Tier 1 everywhere. */
export function canVaultsRead(path: string | null | undefined): boolean {
  if (!path) return false;
  const c = classifyPath(path);
  return c.tier !== 0 && c.tier !== 1;
}

/**
 * Cross-vault / Vault applet write gate (`modules/vaults.ts` create/update):
 * allows User, a legacy `Settings/<Name>` record (the person's folder, as before T-625), and Tier 3 saved views
 * (`Parachute/Views/<type>/<name>`). Refuses Tier 0, Tier 1, Tier 2 and `Parachute/Settings/<Name>`: `vaults` doesn't
 * know which applet calls, so it can't tell an applet's own settings from another's (`settings.vaults` keeps a
 * record there at legacy `Settings/<Name>`).
 */
export function canVaultsWrite(path: string | null | undefined): boolean {
  if (!path) return false;
  const c = classifyPath(path);
  if (c.tier === "user") return true;
  if (c.tier === 3 && c.kind === "applet-settings") return c.legacy;
  if (c.tier === 3 && c.kind === "view") return path.startsWith(VIEWS_FOLDER) && path.split("/").length >= 3;
  return false;
}

/**
 * True for shell-managed folders (`Parachute/`, `.parachute/`, `Applets/`, `Components/`)
 * excluding saved views (`Parachute/Views/`), used for Vault folder listing and move/restore/remove/publish guards.
 */
export function isShellPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const c = classifyPath(path);
  return c.tier === 0 || c.tier === 1 || (c.tier === 2 && c.kind === "shell");
}

/** True for any path inside `Parachute/` or `.parachute/` except user-authored notes in `Parachute/From/**`. */
export function isHousekeepingPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const c = classifyPath(path);
  if (c.tier === 0 || c.tier === 1) return true;
  const lo = path.toLowerCase();
  return (lo === "parachute" || lo.startsWith("parachute/")) && !lo.startsWith("parachute/from/");
}
