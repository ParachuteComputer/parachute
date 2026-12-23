// Sign-ins under way in the system browser: each waits here by its `state` until its return link comes back
// (src/links/LinksIn.tsx) and Rust has checked it. Techne's own page (techneOauth.ts) and an applet's server
// (oauth.ts) both wait this way. A sign-in lasts as long as its `state` does in Rust: ten minutes.
const TTL_MS = 10 * 60 * 1000;

export function signInWait<T>(fail: (code: string, message: string) => Error) {
  const waiting = new Map<string, { resolve: (v: T) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const take = (state: string | null) => {
    const w = state ? waiting.get(state) : undefined;
    if (w && state) { waiting.delete(state); clearTimeout(w.timer); }
    return w;
  };
  return {
    until: (state: string) => new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { waiting.delete(state); reject(fail("expired", "The sign-in wasn't finished within ten minutes. Start it again.")); }, TTL_MS);
      waiting.set(state, { resolve, reject, timer });
    }),
    take,
    /** Stop waiting for all of them (Stop waiting). Answers with their `state`s; Rust's own still ends on time. */
    stop() { const all = [...waiting.keys()]; for (const s of all) take(s)?.reject(fail("cancelled", "The sign-in was stopped.")); return all; },
  };
}
