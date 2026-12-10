# @openparachute/push

Web Push for everything in Parachute that sends a push: doors (Comms, Mail), hubs, Workers and the push gateway
(`services/push-gateway`). One way to seal, shape and send, so every sender keeps the same promises.

TypeScript on Web Crypto (`crypto.subtle`), `TextEncoder`, `URL` and `fetch` only: no dependencies and no `node:`
imports, so it runs unchanged in Cloudflare Workers, Node (22.18+, which runs the `.ts` as it is), Bun and browsers.
Not on npm yet: the gateway takes it as `file:../../packages/push`. A build step comes with the first release.

## What it does

| Export | What |
|---|---|
| `seal(plaintext, keys, opts?)`, `open(sealed, receiver)` | RFC 8291 with RFC 8188's `aes128gcm`, one record. Padded by default to `RECORD` (1,536 bytes), so every push is exactly `SEALED_BYTES` = 86 + 1,536 + 16 = **1,638 bytes**, whatever it says. `pad: null` for none (RFC 8291's example). Never past `MAX_SEALED`, the 4,096 bytes a push service must take (RFC 8030 §7.2): a record of at most 3,994 bytes, 3,993 of plaintext unpadded. A message too long for the record is refused, never sealed to another size. |
| `keysOk(keys)` | A registration's `{p256dh, auth}`: a P-256 point on the curve and a 16-byte secret. Synchronous. |
| `shape(envelope, {detail})` | The v2 envelope (`v: 2`, `kind` notice, read, signal or test, `subject`, `to`, `thread`, `id`, `ts`, `at?`, `from?`, `title?`, `body?`, `signal?`, `count?`, `badge?`) held to its shape (`subject` and `to` are opaque ids, never words: they ride whatever the detail), with each device's `detail`: `none` sends no `from`, `title` or `body`; `sender` keeps `from` and `title`; `preview` adds `body` (title 80, body 200 characters). Words are cut to fit one record (1,535 bytes of JSON) by their UTF-8 bytes, body first, then title, then the sender's name, whole characters only: cut, never refused. |
| `shapeWebPush(envelope, {detail, frame, navigate, visibleOnly?})` | Declarative Web Push JSON for browsers (`web_push: 8030`): the frame (the app or applet) is the title, the writer's title the body's first line. With `visibleOnly`, a silent kind (read, signal) gives `null`: nothing is sent. |
| `vapid({endpoint, subject, keys})`, `verifyVapid(header)`, `newVapidKeys()` | RFC 8292: an ES256 JWT (`aud` the push service's origin, `exp` at most 24 hours ahead, 12 by default, `sub` mailto: or https:) and the `Authorization: vapid t=…, k=…` header. |
| `validateEndpoint(url, {allowLoopback?, guard?})`, `isPrivateIp(ip)` | The gateway's endpoint rules (`services/push-gateway/src/urls.ts`): https, at most 1,024 characters, no name, password or fragment, no private address written as the host; http only to this machine when asked. `guard` adds a caller's own rules (a trusted push server, a host never reached). A name still needs checking after DNS where the runtime allows it (the gateway does). |
| `postPush({endpoint, body, ttl?, urgency?, topic?, vapid?})` | POSTs with `Content-Encoding: aes128gcm`, `TTL`, `Urgency`, an opaque `Topic`, never following a redirect, and sorts the answer: `delivered`, `gone` (404, 410: unregister), `retryable` (429, 5xx, no answer), `rejected` (any other answer, or a redirect: `redirect: "manual"`, which Workers take, then refused with `error: "redirected"` and its 3xx status, or 0 for a browser's opaque redirect). |
| `conformance(impl?)` | The promises above as checks any sender runs against its own functions (`seal`, `shape`, `shapeWebPush`, `vapid`; the rest default to this package's): RFC 8291's example byte for byte; an empty read, a minimal notice and a worst-case CJK and emoji notice each 1,638 bytes sealed; `detail: "none"` carries no words; `visibleOnly` sends no silent push; the VAPID JWT verifies. `npm run conformance` runs it here. |

## Checks

```sh
npm test            # node --test: RFC 8291's vector, the 1,638 bytes, UTF-8 cuts, VAPID against node:crypto, delivery
npm run typecheck
npm run conformance
```
