# One Parachute vocabulary, and Sign in again that works (T-592)

**What is judged:** everyday screens say "your Parachute", never "hub", "scope" or "sandbox", and never a raw OAuth
code. When a vault's sign-in ends, every screen says it in the same words and offers **Sign in again**, which lands on
that vault's own row in Settings → Vaults with its Sign in again ready. Look at the alert's words and link, then the
Settings row it opens.

## Run it

```sh
PARACHUTE_CORE=<parachute-core binary> npx playwright test e2e/webkit.spec.ts
```

The same steps as `webkit.spec.ts`'s last test (a 401 routed in that page only), run at Pixel 7 size against the test
hub; the shots come from a one-off copy of those steps, not committed.

## Steps

1. **Sign-in ended** (`walkthrough/t592/01-sign-in-ended.png`). "A vault's sign-in has ended. Capture says so plainly,
   in the same words every screen now uses, with Sign in again under it."
2. **Straight to that vault** (`02-settings-row.png`). "Sign in again opens Settings, Vaults, with this vault's row open
   and its own Sign in again ready. One tap signs in to this vault alone."
3. **Said no** (`03-said-no.png`). "Say no on your Parachute's page, and the app says just that. No hub, no error code."
4. **Add a Parachute** (`04-add-parachute.png`). "Adding a Parachute talks about your Parachute's address, not a hub."
5. (No shot.) "A test now reads every screen's words and fails if hub, scope or sandbox come back."
