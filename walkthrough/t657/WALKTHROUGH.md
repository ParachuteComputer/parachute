# Walkthrough: shared vaults without working rules, one word "vault" (T-657)

**What's being judged:** a shared vault shows notes, people and what an AI may do, and nothing about working rules; every
screen says "vault", never "notebook".

**Run it:** `npm ci`, a parachute-core on `PARACHUTE_CORE` (0.8.0 from npm will do), then
`T641_SHOTS=walkthrough/t657-shots npx playwright test e2e/sharing.spec.ts --project signs-in --no-deps -g "T-641 A2"`.
The fake Cloud door in that spec has a member with changed rules and an owner with two people.

1. **Member, Sharing** (`phone/t657-01-member-sharing.png`). *"Someone shared novel with you. You can take a copy, and
   one button takes you to what your AI may do here. Nothing about rules."*
2. **Member, Vaults list** (`phone/t657-02-member-vaults-list.png`). *"The rules changed on Cloud, but the list stays
   plain: no Read cue on the row."*
3. **Owner, People** (`desktop/t657-03-owner-people.png`). *"The owner sees who is in and what they can do. No rules
   count, no line per person about rules."*
4. **Owner, Invite** (`phone/t657-04-owner-invite-main-vault.png`). *"Inviting warns that this is your main vault, and
   offers Make a private vault."*
5. **Owner, a note** (`phone/t657-05-owner-note.png`). *"A note has Move as before. Use as working rules is gone."*

The screens are all still in the code: `SHOW_WORKING_RULES_UI` in `applets/vault/helpers.tsx` turns them back on.
