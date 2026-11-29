# Jobs: work an applet leaves for a helper (T-476, 11-29)

An applet asks for work it can't do in its frame (a word's sound, a picture, a book's summary) by leaving a `job`
record. A helper the owner runs takes it within a second of the write and saves the result on the record. Built on
[UPLOADS.md](UPLOADS.md) §3 (Library's Add a book) and the design in Applets and AI (§5: jobs get the applet's reach,
any taker the owner runs, woken by the change feed).

**What we chose: an ordinary record and a small client, no new primitive in the vault.** Everything a job needs was
already in core: typed records, a write on the version read (`if_updated_at`, a 409 for the loser), the live query
(the change feed), keys scoped to types, and file upload and attach. So the vault stays without opinions. A job is
the `job` type (Library's pack), the kit has two calls to leave and watch one, and core ships the helper as a command
any box can run, `parachute jobs run` (core `docs/jobs/`).

## The record

`Jobs/<Applet>/<when> <name>`, type `job`. The fields:

| Field | Who writes it | Meaning |
|---|---|---|
| `kind` | applet | what to do, a word a helper matches on: `word-sound`, `word-picture`, `summarize-book`, `import-book` |
| `target` | applet | the record the result goes on (a reference). Called `target`, not `for`: core-types' `template` already has a string `for`, and a field name is one kind across a vault |
| `input` | applet | a plain value the helper needs beside the record, if any |
| `do` | applet | what it is, in words, for a person reading the vault. Never a prompt |
| `status` | both | `uploading` → `waiting` → `working` → `done` or `failed` |
| `by`, `taken` | helper | who took it, and when (its lease starts there) |
| `attempts`, `after` | helper | tries so far; not to be tried again before `after` |
| `result` | helper | the record it made or changed (a path) |
| `note` | helper | what happened: why it failed, or what was left out |

The brief's words map onto these: *state* is `status`, *error* is `note`, *the record it's for* is `target`.
Library's jobs keep their fields (`do`, `kind`, `status`, `upload`, `by`, `taken`, `result`, `note`), so nothing
migrates. `summarize-book` is spelled as `import-book` is, the way DESIGN §5 wrote it.

## Leaving one and watching it (the kit)

```ts
import { jobs, vault } from "parachute";
const job = await jobs.leave({ kind: "word-sound", target: word.id, name: "perro sound" });   // waiting, in Jobs/<its folder>/
const stop = jobs.watch(job, (j) => setStatus(j?.fields.status));                           // each change, as it lands
```

- `jobs.leave` writes the record in the first `Jobs/` folder its card lets it add to. The card must open `job` there
  (`opens: [{ type: "job", path: "Jobs/Languages/" }]`), so the person sees the folder when they allow it.
- `jobs.watch` rides on `vault.watch(folder, cb)`, new here: the vault's live query for one of its read folders,
  through the shell (the frame has no network). Every record is judged as a read is. A remove is said only for a
  record it was shown, so a delete elsewhere in the vault never reaches it. After a dropped connection, what changed
  meanwhile arrives as upserts and removes.
- **What the person sees:** "Waiting for a helper." while `waiting`; "Being made." while `working`; "Trying again
  soon." after a failed try; "Couldn't be made: <note>" when `failed`; then the result itself (the sound plays, the
  summary shows). Never who took it. When nothing takes a job for a while, the applet says so in its own words
  (Library: "Nothing here can read PDFs yet…").

## Taking one (`parachute jobs run`)

```sh
parachute jobs run --hub http://127.0.0.1:1939 --vault languages --token-file ~/.config/parachute/word-sound.key \
  --kind word-sound --folder Jobs/Languages/ --reach Words/ -- ~/bin/word-sound
```

- **Woken by the change feed.** Core's feed is the live query, a WebSocket at `/api/subscribe` (no SSE, no
  long-poll; the SSE transport was removed). The runner subscribes to `tag=job`, its folder, its kind and
  `status in (waiting, working)`. Each connect sends a snapshot, which is the catch-up after a restart. There is no
  timer except one for the soonest `after` or lease that hasn't come yet.
- **No double take.** It reads the job, then writes `status: working, by, taken, attempts+1` with `if_updated_at` of
  the version it read. The hub applies one write per version; the other runner gets 409 and leaves it.
- **The key.** The runner holds one key, minted for the types its jobs touch:
  `parachute auth mint-token --scope vault:<v>:write --permissions '{"scoped_tags":["job","word"]}'`. The hub refuses
  that key every other record, read or write (tested: a journal note is 404 to it, and creating outside its tags is
  403). Inside the key, `--folder` and `--reach` are the runner's bound: it takes only jobs in the folder, touches only
  the job's `target`, and only if it is inside `--reach`. It creates only inside `--reach`, never a job or an applet.
  The jobs' folder can't be in the reach. Reach comes from the owner who starts the runner, never from the job's
  fields.
- **The command never holds the key.** It gets `{job, target}` on stdin and an empty `$JOB_OUT`. It prints
  `{fields, files, create, note}`, and the runner writes it: files attached to the target (a sound with
  `transcribe: false`), each file's address set in its `field`, fields merged, at most one record created. Publishing
  fields are refused, as is a file outside `$JOB_OUT` or a type an applet can't play or draw. So the command can be a
  model's call with the owner's own provider key, and the worst it can do is write bad fields onto the record it was
  given.
- **Retries and dead jobs.** A nonzero exit, a timeout or refused output is a failed try: back to `waiting` with
  `after` (30 s, then ×4, an hour at most) and the reason in `note`. After `--attempts` (3) it is `failed` for good.
  A runner that dies mid-job leaves `working` and `taken`; past `--lease` (600 s, always longer than `--timeout`)
  any runner takes it again.
- **Typed code with its own key** (Library's importer, which writes many records) uses `--wake`: the runner only
  wakes it with the job's id, and the code claims and writes as it does today.

## Who takes jobs

The default is this runner with a small command per kind: the owner plugs in their own model. A custom agent or Uni
can take the same records the same way: claim on the version read, stay inside the applet's reach. Rule 2 of DESIGN §5
(the upload receipt) still holds for kinds whose input is an uploaded file. The app doesn't sign receipts yet, so a
taker of `import-book` checks that the file is the job's own attachment, as the importer does.

## Proof (11-29)

- core `contracts/suites/embedded/jobs.test.ts`, on a served box: a job left after the runner started is done in
  about 0.2–1 s, its sound attached and set. Two runners and ten jobs: each command ran once (5/5). A failing command
  is retried after `after`, then failed with why. A target outside `--reach` is failed without running the command. A
  lost runner's job is taken again past its lease. The command's stdin and environment never hold the key. Each was
  made red once by a mutant (feed cut, claim conflict ignored, reach check removed, lease ignored).
- app `e2e/jobs.spec.ts`, the web build against a real hub and runner: tap "Make its sound" → the 900 KB sound plays
  in about 1.4 s; tap "Summarize" → the summary shows in about 0.9 s. With `AUDIO_MAX` back at 512 KB it fails.

## Subtract

- Library's 3-minute `library-jobs.timer` on the box becomes a runner (`--wake`). The migration note is in the T-476
  jobs worktree. The timer goes when Uni switches; the owner is Uni.
- `vault.watch` is the one way an applet hears its folders change. `onFresh` stays for "a read I made is stale", and
  `vaults.watch` stays for Vault's whole-vault view.
