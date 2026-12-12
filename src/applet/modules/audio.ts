// Applet audio playback module (`audio` namespace, T-684 Phase 1 Slice 2).
// Drives the app-owned shellAudio controller after enforcing vault/record scope & attachment membership.
// Audio bytes are fetched via the shell's media cache (removing the 1 MiB applet-byte cap for playback)
// and multi-part `segment_index` recordings play sequentially as one logical track.
import { ContractError, ERROR_CODES, hasOnly, inScope, plain } from "../contract.ts";
import { bareName, displayNameOfPath, fileKind, mediaType, storagePath } from "../files.ts";
import { canSealedAppletReadRecord, type RecordRef } from "../tiers.ts";
import type { CallCtx, UniModule } from "../router.ts";
import type { LocalVaultReads, VaultDeps, VaultNote } from "./vault.ts";
import { isOfflineFailure } from "./vault.ts";
import { audioSegmentPaths, playableAudioMagicType, type AudioActiveState, type AudioSegment, type ShellAudioController } from "../../shell/audioPlayer";
import type { MediaCache } from "../../vault/mediaCache";
import { MEDIA_MAX } from "../../shell/mediaViewerState";

/** Maximum bytes per audio segment fetched by the shell audio player (matches media cache cap, removing 1 MiB applet cap). */
export const SHELL_AUDIO_MAX = MEDIA_MAX;

export interface AppletAudioState {
  recordId: string;
  path: string;
  vault?: string;
  name: string;
  status: AudioActiveState["status"];
  currentTime: number;
  duration: number;
  segmentIndex: number;
  segmentCount: number;
  error?: string;
}

export interface AudioModuleDeps {
  vaultKey: string;
  subject?: string;
  player: ShellAudioController;
  mediaCache?: MediaCache;
  vaultDeps: Pick<VaultDeps, "getNote" | "attachments" | "file">;
  local?: LocalVaultReads;
  /** Optional cross-vault resolver for `vaults`-enabled applets (like built-in Vault). */
  vaultsResolve?: (vault: string, recordId: string, path: string, ctx: CallCtx) => Promise<{
    recordId: string;
    name: string;
    durationHint?: number;
    segments: readonly AudioSegment[];
  }>;
  /** Which cross-vault keys this applet is allowed to observe state for. */
  vaultsGiven?: (vault: string) => boolean;
  emit?: (event: string, data: unknown) => void;
}

const safeRef = (ref: string) => ref.length > 0 && ref.length <= 300 && !/[\u0000-\u001f\\]/.test(ref) && !ref.split("/").some((s) => s === ".." || s === ".");

const readable = (prefixes: readonly string[], n: RecordRef) => canSealedAppletReadRecord(n) && inScope(prefixes, n.path);

export function createAudioModule(deps: AudioModuleDeps): UniModule & { stop(): void } {
  // Track keys this applet has authorized or played, so it only receives state for its own scope
  const visibleKeys = new Set<string>();
  let lastPushAt = 0;
  let lastStatus: string | null = null;
  let lastKey: string | null = null;

  const sanitize = (active: AudioActiveState | null): AppletAudioState | null => {
    if (!active) return null;
    const sameOrigin = !!deps.subject && active.originSubject === deps.subject;
    const sameVault = active.vault === deps.vaultKey;
    const allowedCross = !!deps.vaultsGiven?.(active.vault);
    if (!sameOrigin && !visibleKeys.has(active.key) && !allowedCross) return null;
    if (!sameOrigin && !sameVault && !allowedCross) return null;
    return {
      recordId: active.recordId,
      path: active.path,
      ...(active.vault !== deps.vaultKey ? { vault: active.vault } : {}),
      name: active.name,
      status: active.status,
      currentTime: active.currentTime,
      duration: active.duration,
      segmentIndex: active.segmentIndex,
      segmentCount: active.segmentCount,
      ...(active.error ? { error: active.error } : {}),
    };
  };

  const unsub = deps.emit
    ? deps.player.subscribe(() => {
        const snap = deps.player.getSnapshot().active;
        const view = sanitize(snap);
        const now = Date.now();
        const key = view ? `${view.vault ?? ""}\0${view.recordId}\0${view.path}` : null;
        const status = view?.status ?? null;
        // nothing this applet may see, said once (not on every tick of another applet's sound)
        if (!view && lastPushAt > 0 && lastKey === null) return;
        // Throttle pure timeupdate ticks (~4Hz); emit immediately on track/status transitions
        if (key === lastKey && status === lastStatus && status === "playing" && now - lastPushAt < 240) return;
        lastKey = key;
        lastStatus = status;
        lastPushAt = now;
        deps.emit!("audio.state", view);
      })
    : () => {};

  const fetchVerifiedAudio = (
    vault: string,
    segPath: string,
    recordId: string,
    granted: readonly string[],
  ) => async (): Promise<{ type: string; bytes: ArrayBuffer }> => {
    const loadFromHub = async () => {
      if (!deps.vaultDeps.file) throw new ContractError(ERROR_CODES.notGranted, "this screen reads no files");
      const blob = await deps.vaultDeps.file(segPath);
      if (blob.size > SHELL_AUDIO_MAX) throw new ContractError(ERROR_CODES.tooLarge, "audio file is too large to play");
      const bytes = await blob.arrayBuffer();
      if (bytes.byteLength > SHELL_AUDIO_MAX) throw new ContractError(ERROR_CODES.tooLarge, "audio file is too large to play");
      const verified = playableAudioMagicType(bytes);
      if (!verified) throw new ContractError(ERROR_CODES.outOfScope, "not a playable audio file");
      return { type: verified, bytes };
    };
    const tryLocal = async () => {
      if (!deps.local) return null;
      const hit = await deps.local.file(recordId, segPath, granted);
      if (hit === "not_kept") return null;
      if (hit.bytes.byteLength > SHELL_AUDIO_MAX) throw new ContractError(ERROR_CODES.tooLarge, "audio file is too large to play");
      const verified = playableAudioMagicType(hit.bytes);
      if (!verified) throw new ContractError(ERROR_CODES.outOfScope, "not a playable audio file");
      return { type: verified, bytes: hit.bytes };
    };
    if (deps.local?.isOffline?.()) {
      const hit = await tryLocal();
      if (hit) return hit;
    }
    try {
      if (deps.mediaCache) {
        return await deps.mediaCache.resolve(vault, segPath, { isImage: false, kind: "audio-full" }, loadFromHub);
      }
      return await loadFromHub();
    } catch (e) {
      if (deps.local && isOfflineFailure(e)) {
        const hit = await tryLocal();
        if (hit) return hit;
      }
      throw e;
    }
  };

  return {
    namespace: "audio",
    stop: unsub,
    methods: {
      play: {
        cap: null,
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["id", "path", "vault"])) return { ok: false };
          if (typeof p.id !== "string" || !safeRef(p.id) || typeof p.path !== "string") return { ok: false };
          if (p.vault !== undefined && (typeof p.vault !== "string" || !p.vault || p.vault.length > 200)) return { ok: false };
          return { ok: true, value: { id: p.id, path: p.path, vault: p.vault as string | undefined } };
        },
        async run({ id, path, vault }: { id: string; path: string; vault?: string }, scopes, ctx) {
          ctx.charge(1);
          const want = storagePath(path);
          if (!want) throw new ContractError(ERROR_CODES.outOfScope, "only a sound attached to a record it reads");

          if (vault) {
            if (!deps.vaultsResolve) throw new ContractError(ERROR_CODES.notGranted, "this applet can't play files from other vaults");
            const resolved = await deps.vaultsResolve(vault, id, want, ctx);
            const key = `${vault}\u0000${resolved.recordId}\u0000${want}`;
            visibleKeys.add(key);
            void deps.player.play({
              key,
              vault,
              recordId: resolved.recordId,
              path: want,
              name: resolved.name,
              originSubject: deps.subject,
              durationHint: resolved.durationHint,
              segments: resolved.segments,
            });
            return sanitize(deps.player.getSnapshot().active);
          }

          const granted = scopes["vault.read"] ?? [];
          if (!granted.length) throw new ContractError(ERROR_CODES.notGranted);
          let note: VaultNote | null = null;
          let rawList: unknown[] | null = null;

          if (deps.local?.isOffline?.()) {
            note = await deps.local.getNote(id, granted);
            if (note && readable(granted, note)) {
              const loc = deps.local.attachments ? await deps.local.attachments(note.id, granted) : (Array.isArray(note.attachments) ? note.attachments : "not_kept");
              if (loc !== "not_kept") rawList = loc;
            }
          }
          if (!note || !rawList) {
            if (!deps.vaultDeps.attachments || !deps.vaultDeps.file) throw new ContractError(ERROR_CODES.notGranted, "this screen reads no attachments");
            try {
              note = await deps.vaultDeps.getNote(id);
            } catch (e) {
              if (deps.local && isOfflineFailure(e)) {
                const localNote = await deps.local.getNote(id, granted);
                if (localNote && readable(granted, localNote)) {
                  const loc = deps.local.attachments ? await deps.local.attachments(localNote.id, granted) : "not_kept";
                  if (loc !== "not_kept") { note = localNote; rawList = loc; }
                }
              }
              if (!note) throw new ContractError(ERROR_CODES.outOfScope, "only a sound attached to a record it reads");
            }
            if (!readable(granted, note)) throw new ContractError(ERROR_CODES.outOfScope, "only a sound attached to a record it reads");
            if (!rawList) {
              const raw = await deps.vaultDeps.attachments(note.id);
              rawList = Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.attachments) ? raw.attachments as unknown[] : [];
            }
          }

          const entry = rawList.find((a): a is Record<string, unknown> => plain(a) && a.path === want);
          if (!entry) throw new ContractError(ERROR_CODES.outOfScope, "not attached to this record");
          const mime = mediaType(entry.mimeType ?? entry.mime_type) ?? "";
          // a .webm is a sound or a video by what it holds: listed as a video (or with no type), its sound plays (the
          // Note draws an embedded .webm as a Player; its bytes are checked for a container below)
          const kind = fileKind({ mimeType: mime, path: want });
          if (kind !== "audio" && !(kind === "video" && /\.webm$/i.test(want))) {
            throw new ContractError(ERROR_CODES.outOfScope, "not an audio attachment");
          }
          const meta = plain(entry.metadata) ? entry.metadata : {};
          const rawName = typeof entry.filename === "string" && entry.filename.trim()
            ? entry.filename
            : typeof entry.name === "string" && entry.name.trim()
              ? entry.name
              : typeof meta.name === "string" && meta.name.trim()
                ? meta.name
                : null;
          const name = rawName ? bareName(rawName) : displayNameOfPath(want);
          const durationHint = typeof entry.seconds === "number" ? entry.seconds
            : typeof entry.duration === "number" ? entry.duration
              : typeof meta.seconds === "number" ? meta.seconds
                : typeof meta.duration === "number" ? meta.duration
                  : undefined;

          const segPaths = audioSegmentPaths(want, rawList);
          const segments: AudioSegment[] = segPaths.map((sp) => ({
            path: sp,
            fetchBytes: fetchVerifiedAudio(deps.vaultKey, sp, note!.id, granted),
          }));

          const key = `${deps.vaultKey}\u0000${note.id}\u0000${want}`;
          visibleKeys.add(key);
          // answered once the sound is on its way (loading): a long one on a slow line outlasts the frame's wait;
          // `audio.state` says when it plays, or why it can't
          void deps.player.play({
            key,
            vault: deps.vaultKey,
            recordId: note.id,
            path: want,
            name,
            originSubject: deps.subject,
            durationHint,
            segments,
          });
          return sanitize(deps.player.getSnapshot().active);
        },
      },
      pause: {
        cap: null,
        validate: (p: unknown) => (plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }),
        async run() {
          if (sanitize(deps.player.getSnapshot().active)) deps.player.pause();
          return sanitize(deps.player.getSnapshot().active);
        },
      },
      resume: {
        cap: null,
        validate: (p: unknown) => (plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }),
        async run() {
          if (sanitize(deps.player.getSnapshot().active)) await deps.player.resume();
          return sanitize(deps.player.getSnapshot().active);
        },
      },
      seek: {
        cap: null,
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["seconds"]) && typeof p.seconds === "number" && Number.isFinite(p.seconds) && p.seconds >= 0 && p.seconds <= 604800
          ? { ok: true, value: { seconds: p.seconds } } : { ok: false }),
        async run({ seconds }: { seconds: number }) {
          if (sanitize(deps.player.getSnapshot().active)) await deps.player.seek(seconds);
          return sanitize(deps.player.getSnapshot().active);
        },
      },
      stop: {
        cap: null,
        validate: (p: unknown) => (plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }),
        async run() {
          if (sanitize(deps.player.getSnapshot().active)) deps.player.stop();
          return null;
        },
      },
      state: {
        cap: null,
        validate: (p: unknown) => (plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }),
        async run() {
          return sanitize(deps.player.getSnapshot().active);
        },
      },
    },
  };
}
