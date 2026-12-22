# Invites say who is asking, and the editor keeps your work

**Being judged:** does an invite tell the truth about where it's from and what it allows, and does the note editor keep what you wrote?

**Run it:** `npm ci && npm run dev`, then open the printed address. Steps 3 to 5 need a signed-in vault you can write to; use a throwaway one. Steps 1 and 2 need an invite link from a test Parachute.

| # | Show | Say |
|---|---|---|
| 1 | `01-email-invite-names-its-host.png`: an emailed invite from an address that isn't Parachute's own | An invite now names the address it really comes from, even when that address has "parachute" in it. |
| 2 | `02-read-only-invite.png`: a read-only invite | If an invite only lets you read, it says so. |
| 3 | `03-a-field-says-what-it-needs.png`: type "a few" into a number field, then Save | A field that needs a number says so. Nothing is sent until it's right. |
| 4 | `04-the-offline-edit-goes-on.png`: go offline, edit a note, save, open it again | Edit offline, come back, and you carry on from your own words. It goes out as one change. |
| 5 | `05-a-file-stays-with-its-note.png`: offline, save a new note with an empty file attached | If a file can't be attached, the note is still kept, and you choose: try again or leave it out. |
