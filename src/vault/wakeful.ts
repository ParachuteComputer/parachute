// A live query that is made again when the app wakes (T-1720). A phone that slept leaves a socket that looks open and
// says nothing; the client finds out by its next ping (up to 40 s) or its backoff (up to 30 s). Coming back after a
// while away, or back online, the query is made again at once, and its snapshot says what changed meanwhile.
// Here, in the shell, and not in the frame's kit: whoever watches keeps what it was shown (modules/vault.ts,
// shell/vaultsDeps.ts), so what was changed or removed during the sleep is said too. A frame that watched again from
// the start would be told only what is there now.

/** Away this long, a socket may be dead. As long as the client's own ping: made again sooner, every glance at another
 *  app would read the vault's whole list of records again. (What a page shows is read again after 10 s: kit/screen.tsx.) */
export const AWAY_MS = 30_000;

/** `open` starts the live query and returns what ends it; so does this. */
export function wakeful(open: () => () => void): () => void {
  let stop = open();
  if (typeof document === "undefined") return stop;
  let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
  const again = () => {
    stop();
    // (the vault is no longer held: nothing to watch)
    try { stop = open(); } catch { stop = () => {}; }
  };
  const seen = () => {
    if (document.visibilityState === "hidden") { hiddenAt ??= Date.now(); return; }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (away >= AWAY_MS) again();
  };
  document.addEventListener("visibilitychange", seen);
  window.addEventListener("online", again);
  return () => {
    document.removeEventListener("visibilitychange", seen);
    window.removeEventListener("online", again);
    stop();
  };
}
