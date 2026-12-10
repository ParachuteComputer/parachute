# A friend you share a vault with lands somewhere honest (T-629)

**What is judged:** what a brand-new invitee sees on Parachute Cloud, with no vault of their own: the invite, the
vault they land in, and Settings. Look at the words on each screen and which buttons are there (and which aren't).
Every shot is the real web build in a phone-sized browser, with Parachute Cloud faked on this machine.

**Run it:** `npm run build && npx vite preview --port 47391`, then
`node scripts/walkthrough-t629/drive.mjs http://localhost:47391 <dir>` and
`node scripts/walkthrough-t629/settings.mjs http://localhost:47391 <dir>` (they seed a guest holding only
`recipes`, read only, and answer Cloud's calls locally).

1. **The invite** (`walkthrough/t629/02-invite-code.png`). Show the invite page after Join, reloaded.
   "The invite says Parachute Cloud now, not a server name. If you switch to your mail app for the code and come
   back, the code box is still there."
2. **A used invite** (`walkthrough/t629/03-invite-used.png`). Show `/invite#<used code>`.
   "An invite that's already used says so, and offers Already joined? Open Parachute."
3. **The shared vault** (`walkthrough/t629/01-guest-vault.png`). Open `/vault?vault=recipes`.
   "With no vault of their own, Vault now opens the one shared with them, not 'Sign in to a vault of yours first'.
   It says Shared with you · you can read it, links to Leave or take a copy, and has no New note."
4. **Settings → Vaults** (`walkthrough/t629/04-settings-leave.png`). Open `/settings/vaults?again=recipes`.
   "Their row has Take a copy and Leave, and Sign out is ready when their access has ended."

Not shown (unit-tested only): the installed app's browser handoff for Cloud sharing, the owner opening their own
invite in the same browser, New vault's Cloud name rules and Go back with the form kept, and Send again on a
pending invite.
