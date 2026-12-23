// TEST ONLY. The native side for the end-to-end tests of the web build, which has no key: the same calls, answered in
// JavaScript with a key the test puts on the page (window.__parachuteE2EKey). It signs what it is handed; the policy it
// sits under is the shipping web-side one (broker.ts, applet/services.ts), and the native side's own checks have their
// own tests (src-tauri/tests). It is compiled in only when the build sets VITE_E2E_SIGNER=1 (native.ts `nativeNow`),
// refuses to run in the app on a device, and CI checks the app's bundle has no trace of it (scripts/no-test-signer.sh).
import { finalizeEvent, getPublicKey, verifyEvent } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import * as nip19 from "nostr-tools/nip19";
import type { Native, LogLine, SignedEvent, CardView } from "./native";
import { checkCard, deliveryWrap, forgetWrap, replyWrap, secretRequest, sealPub } from "./e2eCards";
import { originOf, RESPONSE_HEADERS, type Service } from "../applet/services";
import { personName } from "../applet/modules/vaults";
import { fromB64, toB64 } from "./broker";
import { PIN_GONE } from "./e2eKeys";
import { programSession, ProgramRefused, type SignedProof } from "./programSignIn";
import { DEFAULTS, codeOf, floored, levelOf, parseCode, raise, type Level, type Levels, type LevelsStatus } from "../shell/levelRules";

export const E2E_SIGNER_MARK = "parachute-e2e-test-signer";

// the native side's two lines of a broker-worded scope (src-tauri/src/approvals/card.rs `reach_line`, `read_key_line`)
const BROKER_WORDED = ["job.cloudflare", "mint.cloudflare", "lookup.cloudflare", "github.ruleset.apply"];
const reachLine = (action: string, scope: string) => { const first = scope.split(/\r?\n/)[0].trim(); return BROKER_WORDED.includes(action) && ["🔴 ", "🟡 ", "🟢 "].some((d) => first.startsWith(d)) ? first : null; };
const readKeyLine = (action: string, scope: string) => {
  if (!BROKER_WORDED.includes(action)) return null;
  const lines = scope.split(/\r?\n/).map((l) => l.replace(/\r$/, ""));
  const said = lines.findIndex((l) => l.startsWith("Uni says:"));
  return (said < 0 ? lines : lines.slice(0, said)).find((l) => l.startsWith("Read key: ")) ?? null;
};

type Sess = { applet: { name: string; subject: string }; services: Map<string, Service> };

export function e2eNative(secretHex: string): Native {
  const sk = Uint8Array.from(secretHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const pubkey = getPublicKey(sk);
  const sessions = new Map<string, Sess>();
  const programs = new Map<string, ReturnType<typeof programSession>>();
  // kept for the tab (a test goes to Settings and back, which reloads the page)
  const KEPT = "parachute.e2e.tokens";
  const tokens = new Map<string, string>(Object.entries((() => { try { return JSON.parse(sessionStorage.getItem(KEPT) ?? "{}") as Record<string, string>; } catch { return {}; } })()));
  const keepTokens = () => { try { sessionStorage.setItem(KEPT, JSON.stringify(Object.fromEntries(tokens))); } catch { /* this page only */ } };
  const logs = new Map<string, LogLine[]>();
  const now = () => Math.floor(Date.now() / 1000);
  // the security levels and the idle lock (src-tauri/src/levels.rs), kept for the tab like the Parachute PIN and what
  // confirms here (pin.rs: `confirm`, "unlock" or "pin"). The PIN's wrong-try waits are Rust's alone (cargo's tests).
  const LEVELS_KEPT = "parachute.e2e.levels";
  type KeptLevels = { levels: Levels; since: number; passcode: string | null; confirm?: "unlock" | "pin"; last: number | null; locked: boolean };
  // levels kept by an earlier build (or a test seeding them) may say `passcode`: read as unlock, as levels.rs reads them
  const kept = (): KeptLevels => { try { const k = JSON.parse(sessionStorage.getItem(LEVELS_KEPT) ?? "null") as KeptLevels | null; if (k) return { ...k, levels: floored({ ...k.levels, approvals: levelOf(k.levels.approvals) ?? "unlock", code: levelOf(k.levels.code) ?? "unlock", join: levelOf(k.levels.join) ?? "unlock" }) }; } catch { /* fresh */ } return { levels: DEFAULTS, since: 0, passcode: null, last: Date.now(), locked: false }; };
  const confirmWith = () => kept().confirm ?? "unlock";
  const PIN_DIGITS = /^\d{6,32}$/;
  const PIN_TEXT_OK = /^(?!\s+$)[^\p{Cc}]{6,64}$/u;
  const PIN_OK = (s: string) => PIN_DIGITS.test(s) || PIN_TEXT_OK.test(s);
  // the PIN, as pin.rs checks it: none kept refuses a gate that needs one; a wrong one or none typed asks for it
  const checkPin = (typed: string | null | undefined, unset = "This asks your Parachute PIN, and this device has none yet: set one in Settings → This device → Security.") => {
    const passcode = pinNow();
    if (passcode === null) throw { code: "passcode_unset", message: unset };
    if (typed !== passcode) throw { code: "passcode", message: typed == null ? "Your Parachute PIN is needed for this." : "That PIN isn't it." };
  };
  const keep = (k: KeptLevels) => { try { sessionStorage.setItem(LEVELS_KEPT, JSON.stringify(k)); } catch { /* this page */ } };
  // the PIN as kept for the tab, read each time: two signers made at once for one page (native.ts) see the same one
  const pinNow = () => kept().passcode;
  const unlockHook = () => (window as unknown as { __parachuteE2EUnlock?: string }).__parachuteE2EUnlock;
  // after a cancelled unlock the same thing can't ask again for 5 seconds (keyring.rs `cooling`), keyed as Rust keys it:
  // `service:op` for an approve or join op, the card's id, "levels". (Trusting a key and the idle lock's own unlock
  // aren't kept here: levels.spec runs a paused clock.)
  const cancelled = new Map<string, number>();
  /** The gate (levels.rs `gate`): locked refuses; with Confirm with the PIN, the PIN alone (no unlock); else the unlock
   *  alone, a PIN kept here never asked (the test's hook, `window.__parachuteE2EUnlock = "pass"`, else cancelled).
   *  `pinFirst`: managing the PIN itself (levels.rs `pin_gate`): the PIN, then with the unlock the unlock.
   *  `what` goes on the test's list of unlocks asked; `key` is Rust's. */
  // level none shows nothing, so it passes only after a press on the shell's approval sheet (`pressed`), else the
  // typed refusal that opens it (levels.rs NEEDS_PRESS). No grace here (desktop has none)
  const gate = (level: Level | "pinFirst", typed: string | null | undefined, unlocks: string[] | null, what: string, key: string, pressed = false) => {
    if (idle(false).locked) throw { code: "locked", message: "Parachute is locked. Unlock it first." };
    if (level === "none") { if (!pressed) throw { code: "needs_press", message: "Press Approve on Parachute's sheet first." }; return; }
    if (confirmWith() === "pin") { checkPin(typed, PIN_GONE); return; }
    if (level === "pinFirst") checkPin(typed);
    if (Date.now() - (cancelled.get(key) ?? -Infinity) < 5000) throw { code: "refused", message: "That was just cancelled. Try again in a moment." };
    unlocks?.push(what);
    if (unlockHook() !== "pass") { cancelled.set(key, Date.now()); throw { code: "unlock", message: "The device unlock was cancelled or failed." }; }
  };
  const idle = (touched: boolean): LevelsStatus => {
    const k = kept(), t = Date.now(), min = k.levels.idle;
    const lapsed = (last: number | null) => min > 0 && (last === null || t < last || t - last >= min * 60_000);
    if (!k.locked && lapsed(k.last)) k.locked = true;
    else if (!k.locked && touched) k.last = t;
    keep(k);
    return { levels: k.levels, passcode: k.passcode !== null, confirm: k.confirm ?? "unlock", pin_short: k.passcode !== null && !PIN_OK(k.passcode), pin_numeric: k.passcode === null || PIN_DIGITS.test(k.passcode), locked: k.locked, left_ms: min > 0 && !k.locked && k.last !== null ? Math.max(0, k.last + min * 60_000 - t) : null };
  };
  const setLevels = (levels: Levels, since: number) => { const k = kept(); const turnedOn = k.levels.idle === 0 && levels.idle > 0; keep({ ...k, levels: floored(levels), since: Math.max(since, k.since), last: turnedOn ? Date.now() : k.last }); return floored(levels); };
  const sign = (kind: number, content: string, tags: string[][]): SignedEvent => finalizeEvent({ kind, content, tags, created_at: now() }, sk) as SignedEvent;
  const sess = (id: string) => { const s = sessions.get(id); if (!s) throw new Error("no session"); return s; };
  const svc = (id: string, service: string) => { const s = sess(id).services.get(service); if (!s) throw new Error("no service"); return s; };
  const log = (session: string, service: string, what: string, id?: string) => {
    const s = sess(session); const l = logs.get(s.applet.subject) ?? [];
    l.push({ at: Math.floor(Date.now() / 1000), applet: s.applet.name, service, what, id }); logs.set(s.applet.subject, l.slice(-500));
  };
  const relayOrigin = (s: Service) => originOf(s);
  const sha256 = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const authHeader = (ev: SignedEvent) => `Nostr ${btoa(JSON.stringify(ev))}`;
  const selfKey = () => nip44.getConversationKey(sk, pubkey);
  const tokenKey = (subject: string, s: Service) => `${subject}\u0000${s.id}\u0000${s.url}`;
  // an `oauth2` service (oauth2.rs, whose rules have their own tests: src-tauri/tests/oauth2.rs): the stand-in issuer's
  // token, kept as the tokens are. The test plays the person's browser: it reads __parachuteE2ESignIn, and hands the
  // return link to __parachuteE2EReturn, as the device's links would.
  const oauthPart = (subject: string) => `oauth\u0000${subject}\u0000`;
  const oauthKey = (subject: string, s: Service) => `${oauthPart(subject)}${s.kind === "http" ? JSON.stringify([s.id, s.url, s.methods, s.oauth]) : ""}`;
  const flows = new Map<string, { subject: string; service: Service }>();
  const issuerOf = (s: Service) => (s.kind === "http" && s.oauth ? s.oauth.issuer.replace(/\/$/, "") : "");
  const endOauth = async (key: string, s: Service) => {
    const held = tokens.get(key); tokens.delete(key); keepTokens();
    return !held || await fetch(`${issuerOf(s)}/revoke`, { method: "POST", body: new URLSearchParams({ token: nip44.decrypt(held, selfKey()) }) }).then((r) => r.ok, () => false);
  };
  const answered = new Map<string, { rid: string; decision: "approve" | "deny"; at: number; until: number | null; sent: boolean }[]>();
  const approvers = () => ((window as unknown as { __parachuteE2EApprovers?: { name: string; pubkey: string }[] }).__parachuteE2EApprovers ?? []);
  /** The keys whose cards it answers: the grant's `from` that the device also trusts. */
  const trusted = (session: string, service: string) => { const s = svc(session, service); return s.kind === "nostr-relay" ? (s.approvals?.from ?? []).filter((k) => approvers().some((a) => a.pubkey === k)) : []; };
  return {
    async open(session, applet, services) {
      const keep = services.map((s) => oauthKey(applet.subject, s));
      if (!services.some((s) => s.kind === "http" && s.auth === "program")) for (const k of [...tokens.keys()]) if (k.startsWith(oauthPart(applet.subject)) && !keep.includes(k)) { tokens.delete(k); keepTokens(); }
      sessions.set(session, { applet, services: new Map(services.map((s) => [s.id, s])) }); return { pubkey }; },
    async close(session) { sessions.delete(session); for (const k of [...programs.keys()]) if (k.startsWith(`${session}\n`)) programs.delete(k); },
    async relayAuth(session, service, challenge) { const s = svc(session, service); const ev = sign(22242, "", [["relay", s.url], ["challenge", challenge]]); log(session, service, "sign-in", ev.id); return ev; },
    async signEvent(session, service, t) { svc(session, service); const ev = sign(t.kind, t.content, t.tags); log(session, service, `kind ${t.kind}`, ev.id); return ev; },
    async http(session, service, req, typed, pressed) {
      const s = svc(session, service);
      const url = s.url + req.path.replace(/^\//, "");
      const body = req.body ? fromB64(req.body) : undefined;
      // an approve or join op passes this device's level first (services.rs `svc_http`)
      if (s.kind === "http" && body?.length && (s.approve || s.join)) {
        let j: Record<string, unknown> | null = null;
        try { j = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>; } catch { /* not JSON */ }
        const op = (f?: { field: string; ops: string[] }) => (f && j && typeof j[f.field] === "string" && f.ops.includes(j[f.field] as string) ? j[f.field] as string : null);
        const hook = window as unknown as { __parachuteE2EUnlocks?: string[] };
        if (op(s.approve)) gate(kept().levels.approvals, typed, (hook.__parachuteE2EUnlocks ??= []), `approve ${op(s.approve)}`, `${service}:${op(s.approve)}`, pressed === true);
        else if (op(s.join)) gate(kept().levels.join, typed, (hook.__parachuteE2EUnlocks ??= []), `join ${op(s.join)}`, `${service}:${op(s.join)}`, pressed === true);
      }
      const headers: Record<string, string> = { ...req.headers };
      if (s.kind === "http" && s.auth === "nip98") {
        const tags = [["u", url], ["method", req.method], ["nonce", crypto.randomUUID()]];
        if (body?.length) tags.push(["payload", await sha256(body)]);
        // an approve op's carries the approve mark, a join op's the join mark (services.rs APPROVE_MARK, JOIN_MARK): here
        // after the gate above, as Rust's; signed with the one test key, where Rust signs an approve op with the approval key
        for (const [line, mark] of [[s.approve, "approve"], [s.join, "join"]] as const) {
          if (line && body?.length) { try { const j = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>; const op = j[line.field]; if (typeof op === "string" && line.ops.includes(op)) tags.push(["parachute", mark, op]); } catch { /* not JSON */ } }
        }
        const ev = sign(27235, "", tags); headers.authorization = authHeader(ev); log(session, service, `${req.method} ${new URL(url).pathname}`, ev.id);
      } else if (s.kind === "http" && s.auth === "program" && s.program) {
        // Techne's program sign-in: a token for this applet and this scope, kept for the session, then the request
        // with it (services/programSignIn.ts). A platform method is sent on to the AppView by the PDS.
        const p = s.program, key = `${session}\n${s.id}`;
        let ps = programs.get(key);
        if (!ps) programs.set(key, ps = programSession({ pds: new URL(s.url).origin + "/", clientId: p.client, scope: p.scope, pubkey,
          sign: async (t) => { const ev = finalizeEvent(t, sk) as unknown as SignedProof; log(session, service, "sign-in to Techne", ev.id); return ev; },
          fetch: (u, init) => fetch(u, { ...init, body: init.body as BodyInit | undefined, redirect: "manual", credentials: "omit" }) }));
        if (!/^com\.atproto\./.test(req.path.replace(/^\//, ""))) headers["atproto-proxy"] = p.proxy;
        log(session, service, `${req.method} ${new URL(url).pathname}`);
        let res;
        try { res = await ps.request(req.method, url, headers, body); }
        catch (e) { if (e instanceof ProgramRefused) return { status: e.status === 200 ? 502 : e.status, headers: { "content-type": "application/json", "x-parachute-door": "program" }, body: toB64(new TextEncoder().encode(JSON.stringify({ error: e.code, message: e.detail }))) }; throw e; }
        const keep: Record<string, string> = {};
        for (const k of RESPONSE_HEADERS) { const v = res.headers.get(k); if (v) keep[k] = v; }
        return { status: res.status, headers: keep, body: toB64(new Uint8Array(await res.arrayBuffer())) };
      } else if (s.kind === "http" && s.auth === "token") {
        const sealed = tokens.get(tokenKey(sess(session).applet.subject, s));
        if (sealed) headers.authorization = `Bearer ${nip44.decrypt(sealed, selfKey())}`;
      } else if (s.kind === "http" && s.auth === "oauth2") {
        const sealed = tokens.get(oauthKey(sess(session).applet.subject, s));
        if (!sealed) throw { code: "needs_sign_in", message: `Sign in to ${new URL(issuerOf(s)).host} first.` };
        headers.authorization = `Bearer ${nip44.decrypt(sealed, selfKey())}`;
      }
      const res = await fetch(url, { method: req.method, headers, body: body as BodyInit | undefined, redirect: "manual", credentials: "omit" });
      const keep: Record<string, string> = {};
      for (const k of RESPONSE_HEADERS) { const v = res.headers.get(k); if (v) keep[k] = v; }
      return { status: res.status, headers: keep, body: toB64(new Uint8Array(await res.arrayBuffer())) };
    },
    // the picture as it is: the cleaning itself is Rust's (media.rs), with its own tests (src-tauri/tests/media_relay.rs)
    async cleanImage(b64) { return b64; },
    // `fit` isn't followed here: the relays these tests use answer no preflight (BUD-06), so the file goes as it is
    async upload(session, service, b64, type) {
      const s = svc(session, service); const bytes = fromB64(b64); const x = await sha256(bytes);
      const ev = sign(24242, "Upload", [["t", "upload"], ["x", x], ["server", new URL(relayOrigin(s)).host], ["expiration", String(now() + 300)]]);
      log(session, service, "upload", ev.id);
      for (const path of ["/upload", "/media/upload"]) {
        const res = await fetch(relayOrigin(s) + path, { method: "PUT", headers: { authorization: authHeader(ev), "x-sha-256": x, "content-type": type }, body: bytes as BodyInit });
        if (res.status === 404 || res.status === 405) continue;
        if (!res.ok) throw new Error(`upload refused: ${res.status} ${await res.text().catch(() => "")}`.slice(0, 300));
        return res.json();
      }
      throw new Error("no upload door");
    },
    async media(session, service, sha, ext) {
      const s = svc(session, service);
      const ev = sign(24242, "Get", [["t", "get"], ["x", sha], ["server", new URL(relayOrigin(s)).host], ["expiration", String(now() + 300)]]);
      log(session, service, "open a file", ev.id);
      const res = await fetch(`${relayOrigin(s)}/media/${sha}.${ext}`, { headers: { authorization: authHeader(ev) } });
      if (!res.ok) throw new Error(`file refused: ${res.status}`);
      return { type: res.headers.get("content-type") ?? "application/octet-stream", body: toB64(new Uint8Array(await res.arrayBuffer())) };
    },
    async privateOpen(session, service, ev) {
      svc(session, service);
      if (!verifyEvent(ev as Parameters<typeof verifyEvent>[0]) || ev.pubkey !== pubkey) throw new Error("not yours");
      return nip44.decrypt(ev.content, selfKey());
    },
    async privateSave(session, service, d, text) {
      const s = svc(session, service);
      const entry = s.kind === "nostr-relay" ? s.private.find((e) => d.startsWith(e.d)) : undefined;
      if (!entry) throw new Error("not declared");
      const ev = sign(30078, nip44.encrypt(text, selfKey()), [["d", d], ["t", entry.t]]); log(session, service, "private note", ev.id); return ev;
    },
    async tokenSet(subject, s, token) { if (token === null) tokens.delete(tokenKey(subject, s)); else tokens.set(tokenKey(subject, s), nip44.encrypt(token, selfKey())); keepTokens(); },
    async tokenHas(subject, s) { return tokens.has(tokenKey(subject, s)); },
    async oauthBegin(subject, service) {
      const state = crypto.randomUUID();
      flows.set(state, { subject, service });
      const w = window as unknown as { __parachuteE2ESignIn?: { state: string; issuer: string }; __parachuteE2EReturn?: (url: string) => Promise<unknown> };
      w.__parachuteE2ESignIn = { state, issuer: issuerOf(service) };
      w.__parachuteE2EReturn = async (url) => (await import("./oauth")).takeOauthReturn(url);
      return state;
    },
    async oauthFinish(url) {
      const q = new URL(url).searchParams, state = q.get("state"), f = state ? flows.get(state) : undefined;
      if (!state || !f) return { state, ok: false, code: "not_ours", message: "This sign-in wasn't started here, or it was used already. Start it again." };
      flows.delete(state);
      const r = await fetch(`${issuerOf(f.service)}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code") ?? "" }) });
      if (!r.ok) return { state, ok: false, code: "refused", message: `${new URL(issuerOf(f.service)).host} didn't finish the sign-in (${r.status}).` };
      tokens.set(oauthKey(f.subject, f.service), nip44.encrypt(((await r.json()) as { access_token: string }).access_token, selfKey())); keepTokens();
      return { state, ok: true, code: null, message: null };
    },
    async oauthStop(subject, s) { for (const [k, f] of [...flows]) if (oauthKey(f.subject, f.service) === oauthKey(subject, s)) flows.delete(k); },
    async oauthStatus(subject, s) { return s ? tokens.has(oauthKey(subject, s)) : [...tokens.keys()].some((k) => k.startsWith(oauthPart(subject))); },
    async oauthRevoke(subject, s) { const key = oauthKey(subject, s), held = tokens.has(key); return { held, remote: await endOauth(key, s), host: new URL(issuerOf(s)).host }; },
    async oauthForget(subject, keep) {
      const kept = keep.map((s) => oauthKey(subject, s));
      for (const k of [...tokens.keys()]) if (k.startsWith(oauthPart(subject)) && !kept.includes(k)) tokens.delete(k);
      keepTokens(); return [];
    },
    async log(subject) { return [...(logs.get(subject) ?? [])]; },
    // approvals (docs/design/KEYRING.md): the device's trusted list and the unlock are the test's (window hooks)
    async cardView(session, service, ev) {
      const answers = answered.get(ev.id);
      try {
        const c = checkCard(ev, trusted(session, service), sk);
        return { kind: "single", event_id: ev.id, refused: null, rows: c.rows.map((r) => ({ rid: r.f.rid as string, action: r.f.action as string, credential: r.f.credential as string, class: r.f.class as "routine" | "powerful",
          scope: r.f.scope as string, ttl_s: r.f.ttl_s as number, uses: r.f.uses as number, payload: r.f.payload, request_digest: r.digest, expires: r.f.expires as number,
          answer: answers?.find((a) => a.rid === r.f.rid) ?? null, always_unlock: r.f.class === "powerful", asked: ev.created_at,
          reach: reachLine(r.f.action as string, r.f.scope as string), read_key: readKeyLine(r.f.action as string, r.f.scope as string) })) } satisfies CardView;
      } catch (e) {
        const s = svc(session, service);
        const from = s.kind === "nostr-relay" ? s.approvals?.from ?? [] : [];
        if ((e as Error).message === "Not signed by Uni." && verifyEvent(ev as Parameters<typeof verifyEvent>[0]) && from.includes(ev.pubkey) && !approvers().some((a) => a.pubkey === ev.pubkey))
          return { kind: null, event_id: ev.id, refused: "This device doesn't trust the key that signed this card yet.", trust: ev.pubkey, rows: [] };
        return { kind: null, event_id: ev.id, refused: (e as Error).message, rows: [] };
      }
    },
    async cardTrust(session, service, ev, name, typed) {
      const s = svc(session, service);
      const from = s.kind === "nostr-relay" ? s.approvals?.from ?? [] : [];
      if (!from.includes(ev.pubkey) || approvers().some((a) => a.pubkey === ev.pubkey)) throw { code: "not_granted", message: "That key isn't one this applet names for approvals, or it is trusted already." };
      if (approvers().some((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase())) throw { code: "bad_params", message: "Another key already has that name." };
      const hook = window as unknown as { __parachuteE2EUnlock?: string; __parachuteE2EUnlocks?: string[]; __parachuteE2EApprovers?: { name: string; pubkey: string }[] };
      if (confirmWith() === "pin") checkPin(typed, PIN_GONE);
      else {
        (hook.__parachuteE2EUnlocks ??= []).push(`trust ${name}`);
        if (hook.__parachuteE2EUnlock !== "pass") throw { code: "unlock", message: "The device unlock was cancelled or failed." };
      }
      hook.__parachuteE2EApprovers = [...approvers(), { name, pubkey: ev.pubkey }];
      log(session, service, `trust ${name}'s key for approvals`, ev.id);
    },
    async cardAnswer(session, service, ev, decision, rids, typed, pressed) {
      const c = checkCard(ev, trusted(session, service), sk);
      if (answered.has(ev.id)) throw new Error("this card was already answered");
      const rows = c.rows.filter((r) => rids.includes(r.f.rid as string));
      if (decision === "approve") {
        const hook = window as unknown as { __parachuteE2EUnlocks?: string[] };
        // this device's level for approvals; a powerful row at least the unlock (cards.rs)
        const powerful = rows.some((r) => r.f.class === "powerful");
        const level = kept().levels.approvals;
        gate(powerful && level === "none" ? "unlock" : level, typed, (hook.__parachuteE2EUnlocks ??= []), rows.map((r) => `${r.f.class} ${r.f.credential}`).join(", "), ev.id, pressed === true);
      }
      answered.set(ev.id, rows.map((r) => ({ rid: r.f.rid as string, decision, at: now(), until: decision === "approve" ? now() + (r.f.ttl_s as number) : null, sent: false })));
      const wraps = rows.map((r) => ({ rid: r.f.rid as string, wrap: replyWrap(sk, ev, r, decision) }));
      for (const w of wraps) log(session, service, `answer ${decision} (approval key)`, w.wrap.id);
      return { wraps, graced: false, summary: "" };
    },
    // cards.rs `svc_card_summary` (card.rs `answer_summary`): the checked card's own words, nothing answered
    async cardSummary(session, service, ev, decision, rids) {
      const c = checkCard(ev, trusted(session, service), sk);
      if (answered.has(ev.id)) throw { code: "refused", message: "this card was already answered" };
      const rows = c.rows.filter((r) => rids.includes(r.f.rid as string));
      if (!rows.length || rows.length !== rids.length) throw { code: "refused", message: "that request isn't on this card" };
      const verb = decision === "approve" ? "Approve" : "Deny";
      const span = (t: number) => (t < 120 ? `${t} s` : t < 7200 ? `${Math.floor(t / 60)} min` : `${+(t / 3600).toFixed(1)} h`);
      const one = (r: (typeof rows)[number]) => `${r.f.credential} · ${r.f.action}, ${span(r.f.ttl_s as number)}, ${r.f.uses} use${r.f.uses === 1 ? "" : "s"}`;
      return rows.length === 1
        ? { title: `${verb} a ${rows[0].f.class === "powerful" ? "powerful " : ""}credential`, reason: `Uni: ${one(rows[0])}. ${reachLine(rows[0].f.action as string, rows[0].f.scope as string) ?? rows[0].f.scope}. Exact job ${rows[0].digest.slice(0, 4)} ${rows[0].digest.slice(4, 8)}.` }
        : { title: `${verb} ${rows.length} of Uni's morning grants`, reason: `${rows.map(one).join("; ")}.` };
    },
    // cards.rs `svc_card_queue`: which of these are open now, in the summary's words, routine or not
    async cardQueue(session, service, events) {
      const out: { card: string; rids: string[]; title: string; reason: string; routine: boolean }[] = [];
      for (const ev of events) {
        if (answered.has(ev.id) || out.some((q) => q.card === ev.id)) continue;
        let c: ReturnType<typeof checkCard>;
        try { c = checkCard(ev, trusted(session, service), sk); } catch { continue; }
        const rows = c.rows.filter((r) => (r.f.expires as number) > now());
        if (!rows.length) continue;
        const rids = rows.map((r) => r.f.rid as string);
        const sum = await this.cardSummary(session, service, ev, "approve", rids);
        out.push({ card: ev.id, rids, ...sum, routine: rows.every((r) => r.f.class !== "powerful") });
      }
      return out;
    },
    // cards.rs `svc_card_answer_all`: routine cards only, the whole batch refused first if one can't go, one gate
    async cardAnswerAll(session, service, cards, typed, pressed) {
      if (!cards.length || cards.length > 20) throw { code: "bad_params", message: "Approve all takes 1 to 20 cards." };
      const checked = cards.map(({ event, rids }) => {
        if (answered.has(event.id)) throw { code: "refused", message: "a request in it isn't open now" };
        const rows = checkCard(event, trusted(session, service), sk).rows.filter((r) => rids.includes(r.f.rid as string));
        if (!rows.length || rows.length !== rids.length) throw { code: "refused", message: "a request in it isn't open now" };
        if (rows.some((r) => r.f.class === "powerful")) throw { code: "refused", message: "a powerful request is approved by itself, with its own unlock" };
        return { event, rows };
      });
      if (new Set(cards.map((c) => c.event.id)).size !== cards.length) throw { code: "refused", message: "a card was named twice" };
      const hook = window as unknown as { __parachuteE2EUnlocks?: string[] };
      gate(kept().levels.approvals, typed, (hook.__parachuteE2EUnlocks ??= []), `all ${checked.flatMap((c) => c.rows.map((r) => `${r.f.class} ${r.f.credential}`)).join(", ")}`, `all:${cards.map((c) => c.event.id.slice(0, 16)).join(",")}`, pressed);
      return { graced: false, summary: "", cards: checked.map(({ event, rows }) => {
        answered.set(event.id, rows.map((r) => ({ rid: r.f.rid as string, decision: "approve" as const, at: now(), until: now() + (r.f.ttl_s as number), sent: false })));
        const wraps = rows.map((r) => ({ rid: r.f.rid as string, wrap: replyWrap(sk, event, r, "approve") }));
        for (const w of wraps) log(session, service, "answer approve all (approval key)", w.wrap.id);
        return { card: event.id, wraps };
      }) };
    },
    async cardSent(_s, _v, card, rid) { const a = answered.get(card)?.find((x) => x.rid === rid); if (a) a.sent = true; },
    async secretView(session, service, ev) {
      if (!trusted(session, service).includes(ev.pubkey) || !verifyEvent(ev as Parameters<typeof verifyEvent>[0])) throw { code: "not_granted", message: "this requester is not trusted for secrets" };
      const r = secretRequest(ev);
      return { requester: approvers().find((a) => a.pubkey === ev.pubkey)?.name ?? "?", rid: r.rid, name: r.name, label: r.label, purpose: r.purpose, store: r.store, keep_days: r.keep_days, expires: r.expires };
    },
    async secretSend(session, service, ev, value) { if (!trusted(session, service).includes(ev.pubkey)) throw new Error("untrusted"); const w = deliveryWrap(sk, ev, secretRequest(ev), value); log(session, service, "secret (approval key)", w.id); return w; },
    async secretForget(session, service, ev) { if (!trusted(session, service).includes(ev.pubkey)) throw new Error("untrusted"); return forgetWrap(sk, ev, secretRequest(ev)); },
    async keyring() { return { everyday: pubkey, approval: pubkey, same: true, seal_pub: sealPub(sk), approvers: approvers() }; },
    // approvals of code (src-tauri/src/approve.rs): the device unlock passes unless the test cancels it
    // (window.__parachuteE2EApprove = "cancel"); each prompt is kept in window.__parachuteE2EApprovals
    async approvalSign(content, d, name, code) {
      if (idle(false).locked) throw { code: "locked", message: "Parachute is locked. Unlock it first." };
      const hook = window as unknown as { __parachuteE2EApprove?: string; __parachuteE2EApprovals?: string[]; __parachuteE2EApprovalContents?: string[] };
      // Confirm with the PIN: the PIN alone, for approving and stopping alike; no unlock
      if (confirmWith() === "pin") checkPin(code, PIN_GONE);
      (hook.__parachuteE2EApprovals ??= []).push(name);
      (hook.__parachuteE2EApprovalContents ??= []).push(content);
      if (confirmWith() !== "pin" && hook.__parachuteE2EApprove === "cancel") throw { code: "unlock", message: "The device unlock was cancelled or failed." };
      const c = JSON.parse(content) as { subject?: { hub?: string; vault?: string; record?: string } };
      if (d !== `${c.subject?.hub}|${c.subject?.vault}|${c.subject?.record}`) throw { code: "bad_request", message: "The approval names another applet than it says." };
      return finalizeEvent({ kind: 30479, created_at: now(), tags: [["d", d]], content }, sk) as SignedEvent;
    },
    // pin.rs `passcode_set`: a new PIN is 6 to 32 digits; changing or removing one asks it (with Confirm with the unlock,
    // the unlock after it; the first one, the unlock alone); it can't be removed while it confirms
    async passcodeSet(old, next) {
      if (next !== null && !PIN_OK(next)) throw { code: "bad_request", message: "A Parachute PIN is 6 to 32 digits, or 6 to 64 characters." };
      if (next === null && confirmWith() === "pin") throw { code: "refused", message: "Actions here are confirmed with your Parachute PIN. Set Confirm with to this device's unlock first." };
      gate(pinNow() !== null ? "pinFirst" : "unlock", old, ((window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ??= []), "your Parachute PIN", "passcode");
      keep({ ...kept(), passcode: next });
    },
    // pin.rs pin_confirm_with
    async pinConfirmWith(to, code) {
      if (confirmWith() === to) return;
      const passcode = pinNow();
      if (to === "pin" && passcode === null) throw { code: "refused", message: "First set a Parachute PIN of 6 characters or more." };
      if (to === "pin" && !PIN_OK(passcode!)) throw { code: "refused", message: "Change your PIN to one of 6 characters or more first." };
      gate("pinFirst", code, ((window as unknown as { __parachuteE2EUnlocks?: string[] }).__parachuteE2EUnlocks ??= []), "confirm with", "confirm-with");
      keep({ ...kept(), confirm: to });
    },
    // pin.rs `pin_reset`: this device's recovery key (nsec1… or 64 hex) sets a new PIN; nothing else is asked
    async pinReset(recovery, next) {
      if (!PIN_OK(next)) throw { code: "bad_request", message: "A Parachute PIN is 6 to 32 digits, or 6 to 64 characters." };
      let h: string | null = /^[0-9a-f]{64}$/i.test(recovery.trim()) ? recovery.trim().toLowerCase() : null;
      if (!h) { try { const d = nip19.decode(recovery.trim()); if (d.type === "nsec") h = [...d.data].map((x) => x.toString(16).padStart(2, "0")).join(""); } catch { /* not one */ } }
      if (!h) throw { code: "bad_request", message: "That isn't a recovery key. Check you copied all of it." };
      if (h !== secretHex.toLowerCase()) throw { code: "refused", message: "That is a recovery key, but not the one for this device's key." };
      keep({ ...kept(), passcode: next });
    },
    async levelsStatus() { return idle(false); },
    async levelsRaise(asked) { const k = kept(); const next = raise(k.levels, asked); return codeOf(next) === codeOf(k.levels) ? k.levels : setLevels(next, now()); },
    async levelsLower(content, d, code) {
      const c = JSON.parse(content) as { subject?: { applet?: string }; code?: string };
      const next = parseCode(c.code ?? "");
      if (c.subject?.applet !== "security" || !next) throw { code: "bad_request", message: "That isn't a change of security levels." };
      const hook = window as unknown as { __parachuteE2EUnlocks?: string[] };
      // levels.rs LOWERING_LEVEL: what confirms here, a PIN kept on a device that confirms with its unlock never asked
      gate("unlock", code, (hook.__parachuteE2EUnlocks ??= []), "change your security", "levels");
      const ev = finalizeEvent({ kind: 30479, created_at: now(), tags: [["d", d]], content }, sk) as SignedEvent;
      setLevels(next, ev.created_at);
      return ev;
    },
    async levelsAdopt(ev) {
      const c = JSON.parse(ev.content) as { subject?: { applet?: string }; code?: string; approved?: boolean };
      const next = parseCode(c.code ?? "");
      if (ev.kind !== 30479 || ev.pubkey !== pubkey || !verifyEvent({ ...ev } as Parameters<typeof verifyEvent>[0]) || c.subject?.applet !== "security" || c.approved !== true || !next || ev.created_at <= kept().since)
        throw { code: "refused", message: "That change of security levels doesn't count here." };
      return setLevels(next, ev.created_at);
    },
    async idleTouch() { return idle(true); },
    async idleLockNow() {
      if (confirmWith() === "pin" && pinNow() === null) throw { code: "passcode_unset", message: "Set a Parachute PIN first: this device opens with it, and none is kept here." };
      keep({ ...kept(), locked: true });
      return idle(false);
    },
    async idleUnlock(code) {
      const hook = window as unknown as { __parachuteE2EUnlocks?: string[] };
      if (confirmWith() === "pin") checkPin(code, PIN_GONE);
      else {
        (hook.__parachuteE2EUnlocks ??= []).push("open Parachute");
        if (unlockHook() !== "pass") throw { code: "unlock", message: "The device unlock was cancelled or failed." };
      }
      keep({ ...kept(), locked: false, last: Date.now() });
      return idle(false);
    },
    // sharing a vault (src-tauri/src/door.rs `hub_sharing_tool`, `hub_accept_invite`): the same four tools and fields,
    // signed NIP-98 here
    async sharingTool(hub, tool, args) {
      const fields: Record<string, string[]> = { "list-access": ["vault"], "invite-to-vault": ["vault", "name", "from"], "take-back-invite": ["vault", "id"], "revoke-access": ["vault", "pubkey"], "create-vault": ["name"] };
      // the same checks as door.rs `sharing_tool_body`: the fields each tool takes, and each value's shape
      const vaultName = (v: string) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(v);
      const ok = (k: string, v: unknown) => typeof v === "string" && (k === "vault" || (k === "name" && tool === "create-vault") ? vaultName(v)
        : k === "name" || k === "from" ? personName(v)
        : /^[0-9a-f]{64}$/.test(v));
      if (!fields[tool] || !Object.entries(args).every(([k, v]) => fields[tool].includes(k) && ok(k, v)) || !(tool === "create-vault" ? args.name : args.vault)) throw { code: "refused", message: "Parachute doesn't sign that request." };
      const origin = new URL(hub).origin;
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } });
      const res = await signedPost(`${origin}/account/mcp`, body, { accept: "application/json, text/event-stream" });
      const text = await res.text();
      if (res.status === 401) throw { code: "unknown_key", message: "This Parachute doesn't take your key for that." };
      if (res.status !== 200) throw { code: "unreachable", message: `That Parachute didn't answer (${res.status}). Try again in a moment.` };
      const j = JSON.parse(text.trim().startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:")) ?? "data:{}").slice(5)) as { error?: { message?: string; data?: { error_type?: string } }; result?: { isError?: boolean; content?: { text?: string }[]; structuredContent?: { error_type?: string; message?: string } } };
      const t = j.result?.content?.[0]?.text ?? "";
      // the same reading as door.rs `tool_answer`: a hub from 0.9.1 refuses with structuredContent, an older one with a JSON-RPC error or bare text
      const codeOf = (ty?: string) => (ty === "grant_not_permitted" || ty === "key_required" || ty === "unknown_tool" ? "not_owner" : ty === "invalid_name" ? "invalid_name" : "refused");
      if (j.error) throw { code: codeOf(j.error.data?.error_type), message: j.error.message ?? "" };
      const sc = j.result?.isError ? j.result.structuredContent : undefined;
      if (sc?.error_type) throw { code: codeOf(sc.error_type), message: sc.message ?? "" };
      if (j.result?.isError) throw { code: t.startsWith("Unknown tool") ? "not_owner" : "refused", message: t };
      return JSON.parse(t) as unknown;
    },
    async acceptInvite(hub, code) {
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(code)) throw { code: "no_invite", message: "That isn't an invite link." };
      const res = await signedPost(`${new URL(hub).origin}/account/invites/accept`, JSON.stringify({ code }), {});
      if (res.status === 404) throw { code: "no_invite", message: "That invite isn't open: it may be used, taken back or past its date." };
      if (res.status !== 200) throw { code: "unreachable", message: `That Parachute didn't take it (${res.status}). Try again in a moment.` };
      return await res.json() as never;
    },
  };
  /** One POST signed NIP-98 with the test's key. */
  async function signedPost(url: string, body: string, headers: Record<string, string>): Promise<Response> {
    const bytes = new TextEncoder().encode(body);
    const ev = sign(27235, "", [["u", url], ["method", "POST"], ["nonce", crypto.randomUUID()], ["payload", await sha256(bytes)]]);
    return fetch(url, { method: "POST", headers: { ...headers, "content-type": "application/json", authorization: authHeader(ev) }, body, credentials: "omit" });
  }
}
