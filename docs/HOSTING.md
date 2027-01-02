# Parachute in a browser: the web build as a hosted page

The same app as on a phone or a Mac, built for the web (`npm run build`, `dist/`), served by a Parachute at its own
address: Parachute Cloud at my.parachute.computer, a door on your own Cloudflare, later a hub's front page. Many
applets, opening on Vault. (Aaron, 11-27: "the browser app could be a product of its own … basically like the full
Tauri app".) Until 11-27 the web build was only what the tests drove.

## What differs from the app on a device

A browser tab holds no key. So in a browser there is no sign-in with your key, no approving Uni's cards, no Rooms, Mail,
Calendar or Matrix (they sign with the key), no unlock. Notifications while closed come from a person's own Parachute
by Web Push once they turn them on in Settings › Notifications (docs/design/SERVICES.md "Browser and Home Screen"). Vault, Capture (its long recording
while its tab is in front), the Connect screen, applets your AI writes, Changes and Sharing all work. Sign-in is the hub's own page (on Cloud, an emailed
link), and the sign-in is kept in the browser's storage for that address.

## What a host does

1. **Serve `dist/` at the root** of an origin. The build is root-based: it can't live under a path.
2. **Answer every address it doesn't keep for itself with the app's page** (`index.html`), for a GET: the app's own
   screens (listed in `dist/hosted.json` under `spa`), a note's address (`/v/<vault>/n/<id>`) and an applet's. The
   sign-in comes back to **`/oauth/callback`**: that address must reach the app, whatever else under `/oauth/` is the
   host's.
3. **Send the policy in `dist/hosted.json`** (`csp`) as `Content-Security-Policy` with the page. It is the app's own
   policy (`src-tauri/tauri.conf.json`) without the shell's sources, plus `frame-ancestors`, `base-uri`, `form-action`
   and `object-src` (`src/shell/hostedPolicy.ts`). Two lines matter: applets run in srcdoc frames that inherit the
   page's policy before their own narrows it, so `script-src` keeps `'unsafe-inline'` (a build told of a sandbox origin
   has no srcdoc frame, and drops it); and `frame-src about:` keeps a
   frame from being sent anywhere (a build told of a sandbox origin names that one too, below). A host should refuse a build whose policy it hasn't read (Cloud's build does).
4. **Say which Parachute it is**, on the same origin: `/.well-known/parachute-account`, as a hub answers it (JSON with
   its `issuer`). The app reads it once a tab (`src/vault/hosted.ts`) and then:
   - starts at that Parachute: on Cloud (`door: "cloud"`, which a door on your own Cloudflare says too for now) a first screen with one button, **Sign in**; on any other (a
     door that says `"personal"` too), its address filled in on the usual first screen;
   - sends its vaults' tokens only to the issuer, or to an origin the descriptor lists in `bound_origins` now. A host that
     keeps its vaults or account on another origin must list it there; serving the page adds nothing. Any other address
     is dropped for `<issuer>/vault/{name}` or `<issuer>/account/mcp`, as is a vault address without `{name}` once, in
     its path. Hosted Cloud lists none: its domain, and its staging's second host, are known to every build;
   - on Cloud, or a door that runs Cloud's code, signs in under the name **Parachute**, which it keeps for return addresses of its own.
5. **Keep `/vault` and `/mcp` if it serves vaults there** (Cloud does, a hub does). `/vault` is also an older way in to
   Vault inside the app; nothing in the app leads to it by a page load, and it is not in `spa`.

`dist/sw.js` is the web app's service worker (registered in a browser only, never in the app on a device), so a host
must serve it at `/sw.js`. It keeps the app's own page (the one carrying `<meta name="parachute-shell">`, never another
page the host serves) and the build's files, so the app opens with no network; a new build replaces the old one's
files. It never keeps anything under `/api/`, `/vault`, `/oauth/`, `/account/`, `/mcp`, a request with a sign-in, or
another origin's. It shows Web Push notifications and opens their taps on this origin only. When it finds the older
hosted app's caches (`parachute-app`, whose worker answered every page load from its own copy), it drops them and
loads those tabs again from the network. `dist/manifest.webmanifest` and `dist/icons/` make the page a Home Screen app
(on an iPhone the only way Safari offers notifications).

**What the policy leans on.** With `'unsafe-inline'` on the page, an injected script would run (a build told of a
sandbox origin refuses it). So the page itself
draws no HTML from a vault or a hub (everything such is drawn inside a sealed frame), and every frame is
`sandbox="allow-scripts"` alone. `src/shell/pageSeal.test.ts` holds both over the source.

`dist/.parachute/info` says which build it is (`name`, `version`, `commit`), for a host's own checks.

## A sandbox origin (optional; off unless the build is told of one)

The app can run its frames on an origin of their own, as it does on a device (docs/design/APPLET-ORIGIN.md, Option C):
each document goes by `postMessage` to a small page there, `sandbox.html`, and runs inside it, so it no longer inherits
the app page's policy. **No host serves this yet.** Without it every frame is srcdoc and nothing below applies.

**A build told of one needs it.** Its page may frame that origin, so it draws no srcdoc frame at all: a srcdoc frame could
go there with what it read in the address. At every page load the self-test runs there first (a second or two, more where the origin is slow to answer), and until
it passes the applets, the embeds and the app's own screens in the frame (the vault, the list of applets) say they are
being checked. If the origin doesn't answer, or the self-test fails, they stay off and say why, and Settings › Applets has
*Check again*. That includes offline: the origin has no offline copy yet.

Deploy the origin first, then the build that names it.

1. **An origin that holds nothing else**: https, with no cookies, sign-ins or other pages, and never the app's own
   (the app ignores that). Best is a domain apart from the app's, so no parent-domain cookie reaches it.
2. **Two files on it**, at the root: `sandbox/sandbox.html` and `sandbox/sandbox.js` from this repo, at the commit the build is
   from. They are not in `dist/` on purpose: the app's own origin must not serve them. Serve them byte for byte (no
   analytics, script or banner added by the host), 404 for every other address, and GET only.
3. **Their headers.** On both:

   ```
   Cache-Control: no-store
   Referrer-Policy: no-referrer
   X-Content-Type-Options: nosniff
   ```

   On `/sandbox.html` (`Content-Type: text/html; charset=utf-8`):

   ```
   Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src about:; form-action 'none'; base-uri 'none'; frame-ancestors https://<the app's origin>
   ```

   On `/sandbox.js` (`Content-Type: text/javascript; charset=utf-8`) and the 404:

   ```
   Content-Security-Policy: default-src 'none'; connect-src 'none'; frame-ancestors https://<the app's origin>
   ```

   No `X-Frame-Options`: the app's page must be able to frame it. `sandboxHeaders` (`src/applet/sandboxOrigin.ts`) gives
   the same headers.
4. **Build with it**: `PARACHUTE_SANDBOX_ORIGIN=https://<the sandbox origin> npm run build` (the origin alone, no path; the build
   stops on anything else). `dist/hosted.json` then has it as `sandbox`, and in the `csp`'s `frame-src`; and the
   `csp`'s `script-src` is `'self'` alone, so the page runs no inline script: a host must add none to it (analytics, a
   banner). A host that checks the policy must be told to accept both.
5. **Check it**: sign in, wait for the self-test, open an applet: its iframe's `src` is on the sandbox origin.

To turn it off, build without the variable: every frame is srcdoc again, and the page's `script-src` has
`'unsafe-inline'` back (docs/design/PR4-UNSAFE-INLINE.md).

On this machine the dev and preview servers serve the proxy themselves when the origin is `http://127.0.0.1:<port>`:
`PARACHUTE_SANDBOX_ORIGIN=http://127.0.0.1:1421 npm run dev`. A preview never reads the variable: `vite preview` takes the
origin and the policy from the build's `hosted.json`, and adds only that the page may reach a hub on this machine. It reads
that file once, as it starts, and doesn't start without a usable one: **after a rebuild, start the preview again**. It refuses a `hosted.json` that is a link; the build folder itself is trusted, and on Windows (no `O_NOFOLLOW`) a link swapped in between the check and the open isn't caught, so preview only builds you trust. The dev server's policy keeps `'unsafe-inline'`
for scripts, because `@vitejs/plugin-react` puts an inline script in its page.
Never deploy a build made with a `127.0.0.1` origin.

## Links a host may send people to

| Address | What it does |
|---|---|
| `/` | The home: Vault, opening on the vault's notes (the starting layout, which everyone gets until they choose another) |
| `/?add=<a vault's address>` | Signs in for that vault alone, one ask on the hub, and opens it; held already, just opens it. An address that isn't one of the host's vaults does nothing |
| `/?add=<…>&redirect=/new` | The same, then a new note, ready to type in |
| `/?add=<…>&redirect=/import` | The same, then the vault's types and tables, where **From ChatGPT or Claude** and **Import from Notion** are |
| `/connect` | Connect an AI (Settings → Your AI) |
| `/v/<vault>/n/<id>` | A note |
| `/v/<vault>/a/<applet's record id>` | An applet: its card the first time, then one **Open** tap |
| `/v/<vault>/a/<applet's record id>?note=<id>` | A record opened in that applet |

The last three are what a hub hands an AI as a record's or an applet's `link` (NAVIGATION.md, "Addresses that stay").
A host tells its vaults where the app is: Cloud's vault worker knows; a box has `server.app_origin`.

## The test

`e2e/hosted.spec.ts` serves the built `dist/` from a small server that stands in for Cloud's identity worker (the
page for unknown addresses, the policy from `hosted.json`, `/vault` and `/mcp` kept, the descriptor on its own origin)
and walks: first screen with nothing to type, sign-in back to `/oauth/callback`, Vault running under the policy with
no refusal in the console, a reload on an applet's and a note's address, and the `?add=` links. What only real Cloud
shows (its consent page naming Parachute, vaults on a host apart from the sign-in) is walked on Cloud's staging.

The sandbox origin: `playwright.sandbox.config.ts` runs applets through it on a built app and on the dev server, with it
not answering (no frame is drawn), and on a build not told of one, and puts an inline script into each page (refused only
on the built app told of an origin); `e2e/hostile.spec.ts` runs a hostile frame both ways, the second on a stand-in host with a sandbox origin
beside it.

## Not yet

- **A hosted sandbox origin** (above): no host serves one, and it has no offline copy of its own, so a build told of one
  draws no frame offline.
- **Offline in a browser** the app opens (above), but a note typed while offline isn't kept.
- **A hub's front page.** Core serves `@openparachute/app` (the older hosted app) at `/`, refuses `/oauth/…` there, and
  can't fetch this build as a package. Three things in parachute-core, none started here.
- **A door on your own Cloudflare** sends no mail and a browser has no key, so the web build signs in there only after
  a session link opened by hand (`deploy/personal/README.md` in parachute-cloud).
- **A door on your own Cloudflare under its own name** (`PUBLIC_DOMAIN`, its issuer on another origin): the app takes
  that name only when the descriptor there and the issuer's own both list it in `bound_origins`; it signs in on the
  issuer and keeps the name beside it (`src/vault/parachute.ts describe`, T-1137).
