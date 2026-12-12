// The host side of one frame (copied from the Uni app): takes decoded message data, enforces the limits
// and routes validated calls through the router under this frame's grant.
// The frame component owns the iframe and checks `event.source` before `handle`.

import { ContractError, ERROR_CODES, LIMITS, parseEnvelope, RateLimiter, TAP_CALLS, type ErrorCode, type HostMessage } from "./contract.ts";
import { errorToFrameFetchReply, toFrameFetchReply, type FetchResult } from "./modules/frameFetch.ts";
import type { Resolved } from "./needs.ts";
import type { Router } from "./router.ts";
import { isCommandApproval } from "./services.ts";

export type SessionOptions = { post: (m: HostMessage) => void; router: Router; grant: Resolved; now?: () => number };

const codeOf = (e: unknown): ErrorCode => (e instanceof ContractError ? e.code : ERROR_CODES.failed);
/** What the frame is told: the code, and the app's own words when a module gave some (never anything else's). */
const wordsOf = (e: unknown): string | undefined => (e instanceof ContractError && e.message !== e.code ? e.message.slice(0, 300) : undefined);

export function createSession(opts: SessionOptions) {
  const now = opts.now ?? Date.now;
  // Two buckets: one hit per message, and one token per underlying vault read. Spent reads never silence requests.
  const requests = new RateLimiter();
  const reads = new RateLimiter();
  const taps = new RateLimiter(LIMITS.maxTapRequests, LIMITS.rateWindowMs);
  const device = new RateLimiter(LIMITS.maxDeviceRequests, LIMITS.rateWindowMs);
  const kit = new RateLimiter(LIMITS.maxKitRequests, LIMITS.rateWindowMs);
  let pending = 0;
  let closed = false;
  const ctx = { charge(n: number) { if (!reads.take(now(), n)) throw new ContractError(ERROR_CODES.rateLimited); }, closed: () => closed };
  const post = (m: HostMessage) => { if (!closed) opts.post(m); };
  return {
    /** Stop for good: in-flight calls get no reply and later messages are ignored. */
    close() { closed = true; },
    sendEvent(event: string, data: unknown) { post({ uni: 1, event, data }); },
    /** A host-initiated event the frame did not ask for: it costs one request token, and is dropped when the bucket is empty. */
    push(event: string, data: unknown): boolean {
      if (closed || !requests.take(now())) return false;
      opts.post({ uni: 1, event, data });
      return true;
    },
    /**
     * Handle one message from the frame. Every message, valid or not, counts
     * against the request bucket; over it, a message with a usable id still
     * gets `rate_limited` (never silence). Unanswerable junk (no usable id) is dropped.
     */
    handle(data: unknown): void {
      if (closed) return;
      const raw = data && typeof data === "object" ? data as { ns?: unknown; method?: unknown } : {};
      // a typed /approve is paid by a tap too (broker.ts `paid`): refused at once without one. Read only once the 60 are
      // spent, and only within a request's size
      const tapCall = () => {
        const content = (raw as { params?: { event?: { content?: unknown } } }).params?.event?.content;
        return typeof raw.ns === "string" && typeof raw.method === "string" && (TAP_CALLS.has(`${raw.ns}.${raw.method}`)
          || (raw.ns === "services" && raw.method === "publish" && typeof content === "string" && content.length <= LIMITS.maxRequestBytes && isCommandApproval(content)));
      };
      const onDevice = "uni" in raw && raw.ns === "storage";
      // the kit's own bookkeeping about its screen (LIMITS.maxKitRequests): its own 60, not the applet's
      const kitOwn = "uni" in raw && (raw.ns === "back" || raw.ns === "editing");
      const limited = onDevice ? !device.take(now()) : kitOwn ? !kit.take(now()) : !requests.take(now()) && !(tapCall() && taps.take(now()));
      const env = parseEnvelope(data);
      const isPfr = !!data && typeof data === "object" && "pfr" in (data as object);
      const errorReply = (id: string, code: ErrorCode, words?: string) => post(isPfr || env.kind === "pfr"
        ? errorToFrameFetchReply({ id, channel: "vault" }, code)
        : { uni: 1, id, error: { code, message: words ?? code } });
      if (limited) console.warn("T684LIMITED " + String(raw.ns) + "." + String(raw.method));
      if (pending >= LIMITS.maxPending) console.warn("T684FULL " + String(raw.ns) + "." + String(raw.method));
      if (limited) { if (env.id) errorReply(env.id, ERROR_CODES.rateLimited); return; }
      if (env.kind === "bad") { if (env.id) errorReply(env.id, env.error); return; }
      if (pending >= LIMITS.maxPending) { errorReply(env.id, ERROR_CODES.tooManyPending); return; }
      pending++; const T684t = Date.now(); console.warn("T684+ " + String(env.id).slice(-6) + " " + String(raw.ns) + "." + String(raw.method) + " " + JSON.stringify((raw as { params?: unknown }).params ?? null).slice(0, 160));
      const call = env.kind === "pfr"
        ? opts.router.call("vault", "fetch", { method: env.method, path: env.path, headers: env.headers, body: env.body }, opts.grant, ctx)
          .then((r: FetchResult) => post(toFrameFetchReply(env, r)))
        : opts.router.call(env.ns, env.method, env.params, opts.grant, ctx).then((result) => post({ uni: 1, id: env.id, result: result ?? null }));
      call.catch((e) => errorReply(env.id, codeOf(e), wordsOf(e))).finally(() => { pending--; console.warn("T684- " + String(env.id).slice(-6) + " " + String(raw.ns) + "." + String(raw.method) + " " + (Date.now() - T684t) + "ms"); });
    },
  };
}
export type Session = ReturnType<typeof createSession>;
