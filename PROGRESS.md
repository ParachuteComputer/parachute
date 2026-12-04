# T-568 progress (Settings record pattern + configurable Capture, no AI)

Brief: `BRIEF-T568-settings-and-capture.md`. Attempt ca0lhkuu.

## Design (decided)
- **Kit `settings(name, defaults, {explain?, store?})` + `useSettings`** (src/kit/settings.ts, level 14). The
  record is `Settings/<Name>`: `fields` hold the choices, `body` says in plain words what they mean. Nothing is written
  until `save`; updates pass `if_updated_at`. Default store: the folder-scoped `vault.*`; `settings.vaults(key)` is the
  store for an applet working through `vaults` on a picked vault; any `{get, create, update}` works.
- **An access rule may name one settings record**: `{ path: "Settings/<Name>", verbs: [...] }` (no trailing slash,
  one name under `Settings/`): just that record, never a folder (contract.ts `inScope` exact for such a rule; query
  and watch prefixes only under folder rules). Level 14.
- **Capture** keeps `Inbox/` (default saves and voice attach, unchanged) and adds `Settings/Capture` to `access`,
  plus `app: ["open", "vaults"]`, `pick: "one"`, `needs: 14` for the rest: a capture typed, tagged or put elsewhere
  is made with `vaults.create` in the vault it works in (`vaults.list()` marks it `here`); Move to… is `vaults.move`
  (now open to any `vaults` applet within its vault, with a new name; across vaults stays Vault's, during a tap);
  Make it a… is `vaults.update` types.
- Voice: made in `Inbox/` (its recording attaches there), typed at once, moved to the default folder after Send.

## Done
- (nothing yet)

## Next
- Red tests: src/kit/settings.test.ts, src/applet/captureApplet.test.tsx; then implement; e2e/capture.spec.ts.

## Open
- (none yet)
