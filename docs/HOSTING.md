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
   page's policy before their own narrows it, so `script-src` keeps `'unsafe-inline'`; and `frame-src about:` keeps a
   frame from being sent anywhere. A host should refuse a build whose policy it hasn't read (Cloud's build does).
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

**What the policy leans on.** With `'unsafe-inline'` on the page, an injected script would run. So the page itself
draws no HTML from a vault or a hub (everything such is drawn inside a sealed frame), and every frame is
`sandbox="allow-scripts"` alone. `src/shell/pageSeal.test.ts` holds both over the source.

`dist/.parachute/info` says which build it is (`name`, `version`, `commit`), for a host's own checks.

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

## Not yet

- **Offline in a browser** the app opens (above), but a note typed while offline isn't kept.
- **A hub's front page.** Core serves `@openparachute/app` (the older hosted app) at `/`, refuses `/oauth/…` there, and
  can't fetch this build as a package. Three things in parachute-core, none started here.
- **A door on your own Cloudflare** sends no mail and a browser has no key, so the web build signs in there only after
  a session link opened by hand (`deploy/personal/README.md` in parachute-cloud).
- **A door on your own Cloudflare under its own name** (`PUBLIC_DOMAIN`, its issuer on another origin): the app takes
  that name only when the descriptor there and the issuer's own both list it in `bound_origins`; it signs in on the
  issuer and keeps the name beside it (`src/vault/parachute.ts describe`, T-1137).
