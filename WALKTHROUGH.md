# Wave 1: personal applets leave the repo (T-582)

**What is judged:** the repo now holds the platform and the 7 official applets only. Almost nothing changes on
screen. The one visible difference: Vault's **Add a pack** offers three starter packs (Core types, Clients and sessions,
Reading list), not five. Library and Languages are gone. Look at that list.

## Run it

```sh
PARACHUTE_CORE=<parachute-core 0.9 binary> WALKTHROUGH_DIR=$PWD/walkthrough/t582 \
  npx playwright test --project=setup --project=packs --no-deps "auth\.setup|packs\.spec"
```

## Steps

1. **Vault → Packs** (`walkthrough/t582/01-add-a-pack.png`). "These are the packs Parachute ships with. Three general
   ones; the Library and Languages packs went with their applets, which now live in a vault."
2. **The drawer is unchanged.** "Home, Notes, Journal, Capture, Recorder, Vault and Connect stay. Rooms, Mail, Today and
   the other personal applets are no longer in this repo. Aaron's copies live in his vault."
