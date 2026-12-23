// The broker for one applet's session (docs/design/SERVICES.md): what the frame's `services` calls do. It holds the
// policy (which service, which call; the checks in applet/services.ts), the relay connections and the queue of events
// back to the frame; every signature and every signed request is the native side's (native.ts), which checks again.
import { PIN_CANCELLED, withPin } from "../shell/pin";
import { checkFilters, checkPublish, isCommandApproval, METHODS, ROOM_ADMIN_KINDS, REQUEST_HEADERS, requestUrl, LIMITS, originOf, type HttpService, type RelayService, type Service } from "../applet/services";
import type { CardView, Native, SecretView, SignedEvent } from "./native";
import { RelayConn, type Status } from "./relay";
import { verifyEvent } from "nostr-tools/pure";
import * as nip19 from "nostr-tools/nip19";

export class BrokerError extends Error {
  constructor(public code: "not_granted" | "out_of_scope" | "bad_params" | "too_large" | "failed", message?: string) { super(message ?? code); }
}

export const toB64 = (b: Uint8Array): string => {
  const parts: string[] = [];
  for (let i = 0; i < b.length; i += 0x8000) parts.push(String.fromCharCode(...b.subarray(i, i + 0x8000)));
  return btoa(parts.join(""));
};
export const fromB64 = (s: string): Uint8Array => {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

/** What goes back to the frame on its own: relay events (batched) and connection status. */
export type Emit = (event: "services.events" | "services.status", data: unknown) => void;
type Pending = { events: SignedEvent[]; eose: boolean };

const BATCH_MS = 50, BATCH_MAX = 200, IN_FLIGHT_MAX = 250 * 1024 * 1024;

/** Which of a tap's two allowances a call takes: an approve (a card, a held send, a join, a bot's message, trust, a
 *  secret), or a card's deny. One tap pays for one of each, so a deny is never held up by an approve a moment ago. */
export type Allowance = "approve" | "deny";
/** What the shell's own approval sheet says (views/ShellSheets.tsx), never the applet's words: `lead` and `what` are
 *  Rust's summary of a checked card, or the host and the op of a held send; `quote` a bot's message, shown as the
 *  applet's. `queue`: other cards from this applet still open ("1 of N"), and the routine ones "Approve all" takes. */
export type ApprovalAsk = { applet: string; act: "Approve" | "Deny"; lead?: string; what: string; quote?: string; queue?: Queue };
/** "1 of `of`"; `all`: the routine cards "Approve all" answers, this one first, in Rust's words (empty: not offered). */
export type Queue = { of: number; all: { title: string; reason: string }[] };
/** What the shell around the frame gives the broker for approvals (docs/design/KEYRING.md): a tap in this applet's
 *  frame, used up by the call that takes it ("spent": there is one, but it paid for a call a moment ago, so the shell's
 *  own sheet asks: `approve`; "again": the same just after the person said no, when nothing asks again); its own sheet
 *  for a secret (null: the person cancelled); its own line over the applet. */
export type Shell = { tap: (allowance?: Allowance) => boolean | "spent" | "again"; secret: (v: SecretView) => Promise<string | null>; say: (text: string) => void;
  /** The shell's own approval sheet: "yes" is the person's press on Approve (which pays), "all" on Approve all (only
   *  with a queue that offers it), "no" their Cancel, "busy" when another sheet is open or the applet's screen isn't in
   *  front (nothing was asked). */
  approve: (v: ApprovalAsk) => Promise<"yes" | "all" | "no" | "busy">;
  /** A device unlock was cancelled: nothing asks again for the tap's few seconds (as after a Cancel on a sheet). */
  cancelled: () => void;
  /** The shell's own sheet: whether to trust `key` (npub) for approvals, and the name the person gives it; null for no. */
  trust: (v: { applet: string; key: string }) => Promise<string | null>;
  /** The shell's own sheet for this device's Parachute PIN, when what is asked needs it (src-tauri/src/levels.rs, pin.rs):
   *  `what` in the shell's words, `wrong` the last try's refusal. null: cancelled. The applet never sees it. */
  passcode: (v: { what: string; wrong: string | null }) => Promise<string | null> };
/** A second call on one tap just after the person said no (a Cancel on the shell's sheet, a cancelled unlock: nothing
 *  was approved, and the same request may also be inside Rust's cooldown). Said plainly, not "needs your tap". */
export const TAP_AGAIN = "Tap again in a moment: one tap pays for one approval.";
/** `sign` refuses a bot's approval: it is signed and sent together, at its tap (publish). */
export const APPROVAL_GOES_AT_ONCE = "an approval is signed only as it is sent, at your tap";
/** Cancel on the shell's own approval sheet. */
export const NOT_APPROVED = "Cancelled: nothing was sent.";
/** Another approval was asked while a shell sheet was open (one at a time). */
export const ONE_AT_A_TIME = "Answer the question on screen first: one approval at a time.";
/** Rust's refusal of an approval that would pass with nothing on screen (level none, or inside a grace) without a
 *  press on the shell's sheet (src-tauri/src/levels.rs NEEDS_PRESS). The shell opens its sheet and asks again. */
export const NEEDS_PRESS = "needs_press";
/** A bot's message the shell's sheet can show whole and as it is: short, with nothing unseen in it (no control or
 *  format characters: zero-width, direction marks) but line breaks. Another can't be asked about truthfully. */
const showsWhole = (text: string) => text.length <= 280 && !/[\p{Cf}\p{Zl}\p{Zp}]|(?!\n)\p{Cc}/u.test(text);
const NO_SHELL: Shell = { tap: () => false, secret: async () => null, say: () => {}, trust: async () => null, passcode: async () => null, approve: async () => "busy", cancelled: () => {} };
/** One card's answer as the applet hears it: the card as it reads now, the rows the relay took, and why it stopped. */
export type CardAnswer = { view: CardView; sent: string[]; failed?: string };
const codeOf = (e: unknown) => (e && typeof e === "object" && "code" in e ? (e as { code: unknown }).code : null);
/** The cards an applet handed the shell this session that are kept for its queue (the newest): with the one being
 *  answered, at most the 50 Rust reads at once (cards.rs QUEUE_MAX). */
const QUEUE_KEEP = 49;
/** At most this many cards in one Approve all (Rust takes at most 20: approvals BATCH_MAX). */
const APPROVE_ALL_MAX = 20;

/** A native call that may ask this device's Parachute PIN: tried without, then with what the person types on the
 *  shell's sheet, until it passes, they cancel, or five tries (Rust then makes them wait). shell/pin.tsx `withPin`. */
export async function withPasscode<T>(shell: Pick<Shell, "passcode">, what: string, call: (passcode: string | null) => Promise<T>): Promise<T> {
  return withPin(shell.passcode, what, call).catch((e: unknown) => { throw codeOf(e) === PIN_CANCELLED ? new BrokerError("failed", "Cancelled: nothing was sent.") : e; });
}

export function createBroker(opts: { native: Native; session: string; applet: { name: string; subject: string }; services: Service[]; hubs: string[]; emit: Emit; socket?: (url: string) => WebSocket; shell?: Shell;
  /** An `oauth2` service has no sign-in that holds: the shell offers one beside the applet (services/oauth.ts). */
  needsSignIn?: (service: HttpService) => void }) {
  const shell = opts.shell ?? NO_SHELL;
  /** The shell's approval sheet: the person's press on it, or a refusal in the shell's words. */
  const asked = async (v: Omit<ApprovalAsk, "applet">): Promise<"yes" | "all"> => {
    const said = await shell.approve({ applet: opts.applet.name, ...v });
    if (said === "yes" || said === "all") return said;
    throw new BrokerError("not_granted", said === "busy" ? ONE_AT_A_TIME : NOT_APPROVED);
  };
  /** A tap in the applet pays for this call, or it is refused (`words`: there is no tap). A tap that paid for a call a
   *  moment ago: the shell asks on its own sheet (`ask`: what it shows, read only when needed), and the person's press
   *  there pays; `ask` null when the call's next step is a shell sheet of its own (trust, a secret). Just after a no
   *  (the sheet's Cancel, a cancelled unlock), TAP_AGAIN. Whether the sheet was pressed (Rust is told: `pressedOr`). */
  const paid = async (words: string, ask: (() => Promise<Omit<ApprovalAsk, "applet">>) | null, allowance: Allowance = "approve"): Promise<boolean> => {
    const tapped = shell.tap(allowance);
    if (tapped === true) return false;
    if (tapped !== "spent") throw new BrokerError("not_granted", tapped === "again" ? TAP_AGAIN : words);
    if (!ask) return false;
    await asked(await ask());
    return true;
  };
  /** A gated native call (levels.rs `gate`): tried as the tap left it (`pressed`: the sheet was pressed already). When
   *  Rust would pass it with nothing on screen (level none, or inside a grace) it refuses NEEDS_PRESS: the shell's sheet
   *  asks (`ask`), and the press there is passed on once. Nothing here predicts what Rust will do. */
  const pressedOr = async <T>(pressed: boolean, ask: () => Promise<Omit<ApprovalAsk, "applet">>, call: (pressed: boolean) => Promise<T>): Promise<T> => {
    try { return await call(pressed); } catch (e) {
      if (pressed || codeOf(e) !== NEEDS_PRESS) throw e;
    }
    await asked(await ask());
    return call(true);
  };
  /** A native call behind the device unlock: a cancelled one is told to the shell (nothing asks again for a moment). */
  const unlocked = async <T>(call: Promise<T>): Promise<T> => {
    try { return await call; } catch (e) {
      if (e && typeof e === "object" && (e as { code?: unknown }).code === "unlock") shell.cancelled();
      throw e;
    }
  };
  const { native, session, emit } = opts;
  const byId = new Map(opts.services.map((s) => [s.id, s]));
  const conns = new Map<string, RelayConn>();
  const pending = new Map<string, Pending>(); // `${service}\u0000${sub}`
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let inFlight = 0;
  const opened = native.open(session, opts.applet, opts.services, opts.hubs);
  // a failed open is said once per call that needed it, never an unhandled rejection
  opened.catch(() => {});

  const service = (id: unknown): Service => {
    const s = typeof id === "string" ? byId.get(id) : undefined;
    if (!s) throw new BrokerError("not_granted", "it didn't declare that service");
    return s;
  };
  const relayOf = (id: unknown): RelayService => { const s = service(id); if (s.kind !== "nostr-relay") throw new BrokerError("bad_params", "that service isn't a relay"); return s; };
  const httpOf = (id: unknown): HttpService => { const s = service(id); if (s.kind !== "http") throw new BrokerError("bad_params", "that service isn't http"); return s; };
  const approverOf = (id: unknown): RelayService => { const s = relayOf(id); if (!s.approvals) throw new BrokerError("not_granted", "it may not answer approvals there"); return s; };
  /** A card is a signed kind 9 in one of its rooms (when it has rooms): Rust checks the rest. */
  const cardEvent = (s: RelayService, raw: unknown): SignedEvent => {
    const e = raw as SignedEvent;
    if (!e || typeof e !== "object" || e.kind !== 9 || !verifyEvent(e as Parameters<typeof verifyEvent>[0])) throw new BrokerError("bad_params", "a card is a signed message");
    const room = e.tags.find((t) => t[0] === "h")?.[1];
    if (s.rooms?.length && !(room && s.rooms.some((r) => r.id === room))) throw new BrokerError("out_of_scope", "that card isn't in its rooms");
    return { id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content, sig: e.sig };
  };

  /** The cards it handed over this session with rows still open, newest last (`card`): its queue. */
  const seen = new Map<string, { service: string; ev: SignedEvent }>();
  /** The wraps of one card's answer to its relay, each marked sent as the relay takes it; then the card as it reads now. */
  async function sent(s: RelayService, ev: SignedEvent, r: { wraps: { rid: string; wrap: SignedEvent }[]; graced?: boolean; summary?: string }): Promise<CardAnswer> {
    const done: string[] = [];
    let failed: string | null = null;
    for (const w of r.wraps) {
      const res = await conn(s).publish(w.wrap);
      if (res.ok) { done.push(w.rid); await native.cardSent(session, s.id, ev.id, w.rid).catch(() => {}); } else { failed = res.message || "the relay refused it"; break; }
    }
    if (r.graced && r.summary) shell.say(r.summary);
    const view = await native.cardView(session, s.id, ev);
    return { view, sent: done, ...(failed ? { failed } : {}) };
  }
  /** "Approve all" pressed on the sheet: this card's chosen rows and every open row of the other routine cards, under
   *  one gate in Rust (cards.rs `svc_card_answer_all`, which checks each again and refuses a powerful one). The others
   *  come back in `also`, so the applet can draw them answered. */
  async function answerAll(s: RelayService, ev: SignedEvent, rids: string[], rest: { ev: SignedEvent; rids: string[] }[]) {
    const cards = [{ event: ev, rids }, ...rest.map((q) => ({ event: q.ev, rids: q.rids }))];
    const r = await unlocked(withPasscode(shell, `Approve ${cards.length} of your agent's cards`, (code) => native.cardAnswerAll(session, s.id, cards, code, true)));
    const results: (CardAnswer & { card: string })[] = [];
    for (const c of cards) {
      seen.delete(c.event.id);
      const got = r.cards.find((x) => x.card === c.event.id);
      const one = await sent(s, c.event, { wraps: got?.wraps ?? [] });
      results.push({ card: c.event.id, ...one, ...(got?.failed && !one.failed ? { failed: got.failed } : {}) });
    }
    if (r.graced && r.summary) shell.say(r.summary);
    const [first, ...also] = results;
    return { view: first.view, sent: first.sent, ...(first.failed ? { failed: first.failed } : {}), also };
  }

  function flush() {
    flushTimer = null;
    for (const [k, p] of pending) {
      const [svc, sub] = k.split("\u0000");
      while (p.events.length || p.eose) {
        const events = p.events.splice(0, BATCH_MAX);
        const eose = p.eose && !p.events.length;
        if (eose) p.eose = false;
        emit("services.events", { service: svc, sub, events, eose });
        if (!events.length) break;
      }
    }
    pending.clear();
  }
  const later = () => { if (!flushTimer && !closed) flushTimer = setTimeout(flush, BATCH_MS); };

  function conn(s: RelayService): RelayConn {
    // a call that was on its way when the frame closed makes no new connection (it would sign in and reconnect for ever)
    if (closed) throw new BrokerError("failed", "the applet closed");
    let c = conns.get(s.id);
    if (!c) {
      const status = (st: Status) => { if (!closed) emit("services.status", { service: s.id, ...st }); };
      c = new RelayConn(s.url, async (challenge) => { await opened; return native.relayAuth(session, s.id, challenge); }, status, opts.socket);
      conns.set(s.id, c);
    }
    return c;
  }

  /** One read until EOSE. A person (or a post) waits on it, so it goes ahead of live subscriptions still waiting to
   *  go out: a room opened while a rooms applet is subscribing to all of them shows at once. */
  async function queryOnce(s: RelayService, filters: Record<string, unknown>[], max = LIMITS.history * LIMITS.filters): Promise<SignedEvent[]> {
    const c = conn(s);
    const id = `q${Math.random().toString(36).slice(2, 10)}`;
    return new Promise((resolve) => {
      const got: SignedEvent[] = [];
      const done = () => { clearTimeout(t); c.unsubscribe(id); resolve(got); };
      const t = setTimeout(done, 15_000);
      c.subscribe(id, filters, (e) => { if (got.length < max) got.push(e); }, done, () => { clearTimeout(t); resolve(got); }, true);
    });
  }

  /** What a post may be, before it is signed or sent: a kind it may publish there, its rooms, a bot's approval only
   *  with the grant and a tap (each time it is sent), a reaction, edit or deletion only of events in its rooms, a
   *  deletion only of the person's own. */
  async function checked(s: RelayService, raw: unknown) {
    const t = checkPublish(s, raw);
    if (!t.ok) throw new BrokerError("out_of_scope", t.error);
    // any kind: a bot may read whatever it is shown in a room (services.rs checks the same)
    if (isCommandApproval(t.value.content)) {
      // a bot's approval (Hermes's /approve) is an approval: the grant, and a tap
      if (!s.approvals) throw new BrokerError("not_granted", "answering a bot's approval needs the approvals grant");
      // on a spent tap the sheet shows the message itself: one it can't show whole waits for a tap of its own
      await paid("an approval needs your tap in the applet", async () => {
        if (!showsWhole(t.value.content)) throw new BrokerError("not_granted", TAP_AGAIN);
        return { act: "Approve", what: `Send this message to ${new URL(s.url).host}, where a bot may take it as your approval:`, quote: t.value.content };
      });
    }
    const me = (await opened).pubkey;
    if (s.rooms?.length && [7, 40003, 5].includes(t.value.kind)) {
      // a reaction, edit or deletion acts on an event: it must be in one of its rooms (read from the relay, as signed)
      const ids = t.value.tags.filter((x) => x[0] === "e").map((x) => x[1]);
      const found = ids.length ? await queryOnce(s, [{ ids }], ids.length) : [];
      for (const id of ids) {
        const e = found.find((x) => x.id === id);
        const room = e?.tags.find((x) => x[0] === "h")?.[1];
        if (!e || !verifyEvent(e as Parameters<typeof verifyEvent>[0]) || !room || !s.rooms.some((r) => r.id === room)) throw new BrokerError("out_of_scope", "it may act only on events in its rooms");
      }
    }
    if (t.value.kind === 5) {
      // a deletion only of the person's own events, of a kind this applet may publish, read from the relay first
      const ids = t.value.tags.filter((x) => x[0] === "e").map((x) => x[1]);
      const found = await queryOnce(s, [{ ids }], ids.length);
      for (const id of ids) {
        const e = found.find((x) => x.id === id);
        // checked as signed (a relay could hand back anything), the person's, of a kind this applet may publish
        // never room admin (NIP-29): a room, its members and settings are undone by another admin event, not deleted
        if (!e || !verifyEvent(e as Parameters<typeof verifyEvent>[0]) || e.pubkey !== me || !s.publish.includes(e.kind) || e.kind === 5 || ROOM_ADMIN_KINDS.includes(e.kind)) throw new BrokerError("out_of_scope", "it may delete only your own posts of its kinds");
      }
    }
    return t.value;
  }
  /** A post signed before, sent again as it is: whole, signed by the person, and one it may publish there now. */
  async function resent(s: RelayService, raw: object): Promise<SignedEvent> {
    const e = raw as Record<string, unknown>;
    const keys = ["id", "pubkey", "created_at", "kind", "content", "tags", "sig"];
    if (Object.keys(e).length !== keys.length || !keys.every((k) => k in e) || typeof e.id !== "string" || typeof e.sig !== "string" || typeof e.pubkey !== "string" || !Number.isInteger(e.created_at)) throw new BrokerError("bad_params", "a signed event is {id, pubkey, created_at, kind, content, tags, sig}");
    await checked(s, { kind: e.kind, content: e.content, tags: e.tags });
    const ev = { id: e.id, pubkey: e.pubkey, created_at: e.created_at as number, kind: e.kind as number, content: e.content as string, tags: (e.tags as string[][]).map((t) => [...t]), sig: e.sig };
    if (ev.pubkey !== (await opened).pubkey || !verifyEvent({ ...ev } as Parameters<typeof verifyEvent>[0])) throw new BrokerError("out_of_scope", "only a post you signed, as it was signed");
    return ev;
  }

  const bytesIn = (n: number, max = LIMITS.bytes) => {
    if (n > max) throw new BrokerError("too_large", `at most ${Math.round(max / (1024 * 1024))} MB`);
    if (inFlight + n > IN_FLIGHT_MAX) throw new BrokerError("failed", "too much is on its way");
    inFlight += n;
    return () => { inFlight -= n; };
  };

  return {
    async me() { if (!opts.services.some((s) => s.kind === "nostr-relay" || s.auth === "nip98")) throw new BrokerError("not_granted"); return { pubkey: (await opened).pubkey }; },

    async fetch(p: { service: string; path: string; method?: string; headers?: Record<string, string>; body?: string | ArrayBuffer; as?: "text" | "json" | "bytes" }) {
      const s = httpOf(p.service);
      const method = (p.method ?? "GET").toUpperCase();
      if (!METHODS.includes(method)) throw new BrokerError("bad_params", "that method isn't one a service takes");
      // narrowed by its declaration (`methods`, docs/design/SERVICES.md): services.rs refuses the same
      if (s.methods && !s.methods.includes(method)) throw new BrokerError("out_of_scope", `it may send only ${s.methods.join(", ")} requests there`);
      const url = requestUrl(s, p.path);
      if (!url.ok) throw new BrokerError("out_of_scope", url.error);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(p.headers ?? {})) if (REQUEST_HEADERS.includes(k.toLowerCase()) && typeof v === "string" && v.length <= 1000) headers[k.toLowerCase()] = v;
      const bytes = p.body === undefined ? null : typeof p.body === "string" ? new TextEncoder().encode(p.body) : new Uint8Array(p.body);
      // an approve op (KEYRING.md) is an approval, and a join op asks to join a network: a tap pays for either; which key
      // signs it, and what it asks first, is Rust's to work out again
      let held: string | null = null;
      for (const line of [s.approve, s.join]) {
        if (!line || !bytes) continue;
        let op: unknown;
        try { const j = JSON.parse(new TextDecoder().decode(bytes)); op = j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>)[line.field] : undefined; } catch { op = undefined; }
        if (typeof op === "string" && line.ops.includes(op)) held = op;
      }
      // what the shell knows of it, for its own sheets: the op as the applet named it, and the host (services.rs `approve_reason`)
      const heldWhat = held === null ? "" : s.join?.ops.includes(held) ? `Join a network: ${held} at ${new URL(s.url).host}` : `Approve ${held} at ${new URL(s.url).host}`;
      const heldAsk = async () => ({ act: "Approve" as const, what: `${heldWhat}, signed with your ${s.join?.ops.includes(held!) ? "key" : "approval key"}.` });
      const pressed = held !== null && await paid(s.join?.ops.includes(held) ? "joining a network needs your tap in the applet" : "an approval needs your tap in the applet", heldAsk);
      const release = bytesIn(bytes?.length ?? 0);
      try {
        await opened;
        const req = { method, path: p.path, headers, ...(bytes ? { body: toB64(bytes) } : {}) };
        const res = held === null ? await native.http(session, s.id, req).catch((e: unknown) => { if (codeOf(e) === "needs_sign_in") opts.needsSignIn?.(s); throw e; })
          : await unlocked(pressedOr(pressed, heldAsk, (p) => withPasscode(shell, heldWhat, (code) => native.http(session, s.id, req, code, p))));
        if (res.graced) shell.say("Approved with your key: your unlock a moment ago covered it.");
        const body = fromB64(res.body);
        const as = p.as ?? "text";
        const out = as === "bytes" ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : new TextDecoder().decode(body);
        if (as === "json") { try { return { status: res.status, headers: res.headers, body: JSON.parse(out as string) }; } catch { return { status: res.status, headers: res.headers, body: null }; } }
        return { status: res.status, headers: res.headers, body: out };
      } finally { release(); }
    },

    /** One subscription, or several in one request (`subs`): a rooms applet holds one a room. */
    subscribe(p: { service: string; sub?: string; filters?: unknown; subs?: { sub: string; filters: unknown }[] }) {
      const s = relayOf(p.service);
      const list = p.subs ?? [{ sub: p.sub!, filters: p.filters }];
      const checked = list.map((x) => { const f = checkFilters(x.filters, s.rooms); if (!f.ok) throw new BrokerError("bad_params", f.error); return { sub: x.sub, filters: f.value }; });
      const c = conn(s);
      // one sent again (the kit retries a request that timed out) replaces itself: only new ones count
      if (c.subscriptions + checked.filter((x) => !c.has(`a:${x.sub}`)).length > LIMITS.subs) throw new BrokerError("failed", `at most ${LIMITS.subs} subscriptions`);
      for (const { sub, filters } of checked) {
        const key = `${s.id}\u0000${sub}`;
        c.subscribe(`a:${sub}`, filters, (e) => {
          if (closed) return;
          const q = pending.get(key) ?? { events: [], eose: false };
          q.events.push(e); pending.set(key, q);
          // to the frame in batches: a full one at once, else within BATCH_MS
          if (q.events.length >= BATCH_MAX) flush(); else later();
        }, () => { const q = pending.get(key) ?? { events: [], eose: false }; q.eose = true; pending.set(key, q); later(); },
        // a relay that wants a sign-in first, had an error, or asks to slow down, is worth asking again (`retry`, after
        // the wait it names); another refusal stands
        (why) => {
          if (closed) return;
          const after = /retry in (\d+)/i.exec(why);
          emit("services.status", { service: s.id, status: "closed", sub, why: `the relay closed it: ${why}`, retry: /^(auth-required|error|rate-limited)/.test(why), ...(after ? { after: Math.min(300, Number(after[1])) } : {}) });
        });
      }
      return true;
    },

    /** One subscription, or several in one request (`subs`): stopping a rooms applet's 90 takes a few. */
    unsubscribe(p: { service: string; sub?: string; subs?: string[] }) {
      const s = relayOf(p.service);
      for (const sub of p.subs ?? [p.sub!]) conns.get(s.id)?.unsubscribe(`a:${sub}`);
      return true;
    },

    async query(p: { service: string; filters: unknown }) {
      const s = relayOf(p.service);
      const f = checkFilters(p.filters, s.rooms);
      if (!f.ok) throw new BrokerError(s.rooms?.length ? "out_of_scope" : "bad_params", f.error);
      return queryOnce(s, f.value);
    },

    /** Sign a post without sending it (an applet that keeps what it sends until it goes: a retry is the same event, so
     *  a relay that already has it answers "duplicate", never a second copy). The same checks as a publish. */
    async sign(p: { service: string; event: unknown }) {
      const s = relayOf(p.service);
      // a bot's approval is signed only as it goes, at its tap: held, it could be sent minutes later, untapped
      if (p.event && typeof p.event === "object" && isCommandApproval(String((p.event as { content?: unknown }).content ?? ""))) throw new BrokerError("not_granted", APPROVAL_GOES_AT_ONCE);
      return native.signEvent(session, s.id, await checked(s, p.event));
    },

    /** Sign and send a post; or send one signed before (by `sign` or an earlier publish), as it is: checked again, it
     *  must be the person's, in its kinds and rooms. */
    async publish(p: { service: string; event: unknown }) {
      const s = relayOf(p.service);
      let ev: SignedEvent;
      if (p.event && typeof p.event === "object" && "sig" in p.event) {
        ev = await resent(s, p.event);
      } else ev = await native.signEvent(session, s.id, await checked(s, p.event));
      const r = await conn(s).publish(ev); // conn() refuses once closed
      return { ...r, id: ev.id, event: ev };
    },

    async loadPrivate(p: { service: string; d: string }) {
      const s = relayOf(p.service);
      const entry = s.private.find((e) => e.d === p.d);
      if (!entry) throw new BrokerError("not_granted", "it didn't declare those private notes");
      const me = (await opened).pubkey;
      const events = await queryOnce(s, [{ kinds: [entry.kind], authors: [me], "#t": [entry.t], limit: LIMITS.history }], LIMITS.history);
      const out: { d: string; text: string; created_at: number }[] = [];
      for (const e of events) {
        const d = e.tags.find((x) => x[0] === "d")?.[1] ?? "";
        if (e.pubkey !== me || !d.startsWith(entry.d)) continue;
        try { out.push({ d, text: await native.privateOpen(session, s.id, e), created_at: e.created_at }); } catch { /* not one it can open */ }
      }
      return out;
    },

    async savePrivate(p: { service: string; d: string; text: string }) {
      const s = relayOf(p.service);
      if (typeof p.d !== "string" || p.d.length > 128 || !s.private.some((e) => p.d.startsWith(e.d))) throw new BrokerError("out_of_scope", "not one of its private notes");
      if (typeof p.text !== "string" || p.text.length > 32 * 1024) throw new BrokerError("bad_params", "at most 32 KiB");
      await opened;
      const ev = await native.privateSave(session, s.id, p.d, p.text);
      return conn(s).publish(ev);
    },

    /** The bytes as given. `fit`: ask the server first and shrink a picture only as far as it says (services.rs). */
    async upload(p: { service: string; bytes: ArrayBuffer; type: string; fit?: boolean }) {
      const s = relayOf(p.service);
      if (!s.media) throw new BrokerError("not_granted", "it didn't declare media there");
      if (typeof p.type !== "string" || !/^[a-z]+\/[a-z0-9.+-]{1,80}$/i.test(p.type)) throw new BrokerError("bad_params", "a type is like image/png");
      const release = bytesIn(p.bytes.byteLength, LIMITS.mediaBytes);
      try { await opened; return await native.upload(session, s.id, toB64(new Uint8Array(p.bytes)), p.type, p.fit === true); } finally { release(); }
    },

    /** A picture or recording without its hidden metadata, for an applet about to share it: its own choice (media.rs). */
    async cleanImage(p: { bytes: ArrayBuffer }) {
      const release = bytesIn(p.bytes.byteLength, LIMITS.mediaBytes);
      try {
        const b = fromB64(await native.cleanImage(toB64(new Uint8Array(p.bytes))));
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
      } finally { release(); }
    },

    async media(p: { service: string; sha256: string; ext: string }) {
      const s = relayOf(p.service);
      if (!s.media) throw new BrokerError("not_granted", "it didn't declare media there");
      if (!/^[0-9a-f]{64}$/.test(p.sha256) || !/^[a-z0-9]{1,8}$/.test(p.ext)) throw new BrokerError("bad_params", "a file is its sha256 and extension");
      await opened;
      const r = await native.media(session, s.id, p.sha256, p.ext);
      const b = fromB64(r.body);
      return { type: r.type, bytes: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    },

    // ── approvals (docs/design/KEYRING.md) ──

    /** Uni's card in a room message, as Rust checked it. One with rows still to answer is kept for this session (the
     *  applet's queue: "1 of N" and "Approve all" on the shell's sheet); one answered or refused is let go. */
    async card(p: { service: string; event: unknown }) {
      const s = approverOf(p.service);
      const ev = cardEvent(s, p.event);
      await opened;
      const v = await native.cardView(session, s.id, ev);
      seen.delete(ev.id);
      if (!v.refused && v.rows.some((r) => !r.answer)) {
        seen.set(ev.id, { service: s.id, ev });
        for (const k of seen.keys()) { if (seen.size <= QUEUE_KEEP) break; seen.delete(k); }
      }
      return v;
    },

    /** Trust the card's author for approvals on this device (a key the grant names, not yet on the list). Needs a tap;
     *  then the shell's own sheet (the full key, and a name the person gives it: never the applet's word), then Rust's
     *  device unlock. Returns the card as it now reads. */
    async trust(p: { service: string; event: unknown }) {
      const s = approverOf(p.service);
      const ev = cardEvent(s, p.event);
      // a spent tap goes straight to the shell's trust sheet: the press on it is the person's
      await paid("this needs your tap in the applet", null);
      await opened;
      const before = await native.cardView(session, s.id, ev);
      if (before.trust !== ev.pubkey) return before;
      const name = await shell.trust({ applet: opts.applet.name, key: nip19.npubEncode(ev.pubkey) });
      if (name !== null) await unlocked(withPasscode(shell, `Trust ${name}'s key for approvals`, (code) => native.cardTrust(session, s.id, ev, name, code)));
      return native.cardView(session, s.id, ev);
    },

    /** Answer rows of a card. Needs a tap in this applet; the unlock is Rust's. The wraps go to the relay from here and
     *  never reach the frame. An approve while other cards from this applet are open shows them on the shell's sheet
     *  ("1 of N"), and "Approve all" there answers the routine ones under one unlock: they come back in `also`. */
    async answer(p: { service: string; event: unknown; decision: unknown; rids: unknown }): Promise<CardAnswer & { also?: (CardAnswer & { card: string })[] }> {
      const s = approverOf(p.service);
      const ev = cardEvent(s, p.event);
      if (p.decision !== "approve" && p.decision !== "deny") throw new BrokerError("bad_params", "a decision is approve or deny");
      if (!Array.isArray(p.rids) || !p.rids.length || p.rids.length > 20 || !p.rids.every((r) => typeof r === "string" && /^[0-9a-f]{32}$/.test(r))) throw new BrokerError("bad_params", "rids are the card's request ids");
      const decision = p.decision, rids = p.rids as string[];
      // what the sheet says of this card: Rust's own summary of the checked card (read only: cards.rs `svc_card_summary`)
      const summary = async () => { await opened; return native.cardSummary(session, s.id, ev, decision, rids); };
      if (decision === "deny") {
        // a deny has its own allowance: it neither uses up the tap's approve nor waits on one, and asks no unlock
        await paid("an answer needs your tap in the applet", async () => { const sum = await summary(); return { act: "Deny", lead: sum.title, what: sum.reason }; }, "deny");
        await opened;
        seen.delete(ev.id);
        return sent(s, ev, await native.cardAnswer(session, s.id, ev, decision, rids));
      }
      const tapped = shell.tap("approve");
      if (tapped !== true && tapped !== "spent") throw new BrokerError("not_granted", tapped === "again" ? TAP_AGAIN : "an answer needs your tap in the applet");
      await opened;
      // the other cards it handed over this session that Rust reads as open now (the rest are let go)
      const others = [...seen.values()].filter((c) => c.service === s.id && c.ev.id !== ev.id);
      const open = others.length ? await native.cardQueue(session, s.id, [ev, ...others.map((c) => c.ev)]).catch(() => null) : null;
      if (open) for (const c of others) if (!open.some((q) => q.card === c.ev.id)) seen.delete(c.ev.id);
      const self = open?.find((q) => q.card === ev.id);
      const rest = (open ?? []).filter((q) => q.card !== ev.id);
      // "Approve all": this card and the other routine ones, never a powerful one (Rust refuses it too)
      // (at most what Rust takes in one batch; each with its event as it was handed over, read now: the sheet may stay
      // open while the applet hands cards over again)
      const evOf = new Map(others.map((c) => [c.ev.id, c.ev]));
      const all = (self?.routine ? rest.filter((q) => q.routine && evOf.has(q.card)) : []).slice(0, APPROVE_ALL_MAX - 1);
      const queueOf = async (): Promise<Omit<ApprovalAsk, "applet">> => {
        const sum = await summary();
        const queue: Queue | undefined = rest.length ? { of: rest.length + 1, all: all.length ? [sum, ...all.map((q) => ({ title: q.title, reason: q.reason }))] : [] } : undefined;
        return { act: "Approve", lead: sum.title, what: sum.reason, ...(queue ? { queue } : {}) };
      };
      // the sheet first on a spent tap (its press pays), or when there is an "Approve all" to offer; else Rust decides
      let pressed = false;
      if (tapped === "spent" || all.length) {
        if ((await asked(await queueOf())) === "all") return answerAll(s, ev, rids, all.map((q) => ({ ev: evOf.get(q.card)!, rids: q.rids })));
        pressed = true;
      }
      const r = await unlocked(pressedOr(pressed, queueOf, (pr) => withPasscode(shell, "Approve your agent's card", (code) => native.cardAnswer(session, s.id, ev, decision, rids, code, pr))));
      seen.delete(ev.id);
      return sent(s, ev, r);
    },

    /** A secret request: the shell's own sheet takes the value; the applet hears only whether it went. */
    async secret(p: { service: string; event: unknown }) {
      const s = approverOf(p.service);
      const ev = cardEvent(s, p.event);
      // a spent tap goes straight to the shell's secret sheet: the press on it is the person's
      await paid("a secret needs your tap in the applet", null);
      await opened;
      const v = await native.secretView(session, s.id, ev);
      const value = await shell.secret(v);
      if (value === null) return { sent: false };
      const wrap = await native.secretSend(session, s.id, ev, value);
      const res = await conn(s).publish(wrap);
      return { sent: res.ok, ...(res.ok ? {} : { failed: res.message || "the relay refused it" }) };
    },

    /** Ask the requester to forget what it kept for this request. */
    async forgetSecret(p: { service: string; event: unknown }) {
      const s = approverOf(p.service);
      const ev = cardEvent(s, p.event);
      await paid("this needs your tap in the applet", async () => ({ act: "Approve", what: "Ask the requester to forget the secret it kept for this request." }));
      await opened;
      const wrap = await native.secretForget(session, s.id, ev);
      const res = await conn(s).publish(wrap);
      return { sent: res.ok };
    },

    /** The origins it may reach, for the applet's settings page. */
    origins: () => opts.services.map(originOf),

    close() {
      if (closed) return;
      closed = true;
      if (flushTimer) clearTimeout(flushTimer);
      for (const c of conns.values()) c.close();
      conns.clear();
      void native.close(session).catch(() => {});
    },
  };
}
export type Broker = ReturnType<typeof createBroker>;
