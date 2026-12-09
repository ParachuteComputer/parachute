# Walkthrough: working rules in shared notebooks (T-641 A2)

**What's being judged:** whether the member's prompt to read changed rules and the owner's "Use as working rules" flow read plainly and are safe.

**Run it:** build parachute-core `next` (8ed99b88), then
`T641_SHOTS=$PWD/walkthrough/t641-a2 PARACHUTE_CORE=<core>/packages/cli/bin/parachute-core npx playwright test e2e/sharing.spec.ts --project=signs-in --no-deps -g "working"`.
It runs the real app against a local mock Cloud door; screenshots go to `walkthrough/t641-a2/phone` and `…/desktop`.

1. **The member's Vaults list** (`a2-02-member-rules-changed-read.png`)
   *"The owner changed novel's working rules. On my list, novel says Rules changed · Read. One tap opens Cloud's page to read them."*
2. **The member's Sharing** (`a2-01-member-your-ai-here.png`)
   *"Your AI here opens the same page. Under it: the rules changed, read them before your AI uses them again."*
3. **The owner's Sharing** (`a2-03-owner-member-status.png`)
   *"The owner sees how many working rules there are, and one quiet line per person: Cousin's AI uses them, Priya hasn't read the change yet."*
4. **Inviting** (`a2-04-owner-invite-visibility.png`)
   *"Inviting says plainly that everything in novel becomes visible to them, and warns when it's your main notebook."*
5. **Use as working rules** (`a2-05-owner-review-panel.png`, then `a2-07-owner-promoted.png`)
   *"On a note, the owner reads the full text, sees that Cousin changed it last, adds one line on when to use it, and confirms admin on their Parachute. One write, and it's in use."*
6. **When something changed meanwhile** (`a2-06-owner-409-refusal.png`)
   *"If other rules changed while they read, nothing is saved. It says so, and Refresh shows the latest."*
