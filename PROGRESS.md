# T-568 progress (Settings record pattern + configurable Capture, no AI)

Brief: `BRIEF-T568-settings-and-capture.md`. Attempt ca0lhkuu.

## Design (decided)
- **Kit `settings(name, defaults, {explain?, store?})` + `useSettings`** (src/kit/settings.ts, level 14). The
  record is `Settings/<Name>`: `fields` hold the choices, `body` says in plain words what they mean. Nothing is written
  until `save`; updates pass `if_updated_at`. Default store: the folder-scoped `vault.*`; `settings.vaults(key)` is the
  store for an applet working through `vaults`; any `{get, create, update}` works. `useSettings` reads again on onFresh.
- **An access rule may name one settings record**: `{ path: "Settings/<Name>", verbs: [...] }` (no trailing slash):
  just that record (contract.ts `inScope` exact; query/watch/search/opens/signals prefixes only under folder rules).
- **Capture** keeps `Inbox/` (default saves and voice attach, unchanged), adds `Settings/Capture` to `access`, and
  `app: ["open", "vaults"]`, `pick: "one"`, `needs: 14` for the rest: typed/tagged/elsewhere captures via
  `vaults.create` in the vault it runs in (`vaults.list()` marks it `here`); Move to… is `vaults.move` (now open to any
  `vaults` applet within its vault, with a new name; across vaults stays Vault's, during a tap); Make it a… is
  `vaults.update` types. Voice: made in `Inbox/` (its recording attaches there), typed at once, moved after Send.

## Done
- Red tests first (66bbc9d2), kit + contract (b0f0b6c7), Capture (fd135d62), docs (b7fc3c7e), onFresh fix + e2e
  (f97956ce), label + ACCESS.md (2783477b). Walkthrough screenshots in walkthrough/capture/ (390 px and 1600 Daylight).
- Checks: tsc clean; vitest 2375 passed; check-applet strict clean; catalogue fresh; e2e capture.spec 6/6 on core
  0.9.0 and 0.8.0; parachute/pin/mine/homeapplet/allowcard/applets (32), simple, vaultpick (9) on 0.9.0.

## Next
- PR to next, independent review, CI, squash-merge.

## Open
- Site's "how it fits together" page (other repo): one line on the Settings record (#parachute).
