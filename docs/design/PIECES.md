# Pieces

T-562, slice 1. One page per idea: the reader writes; when it feels complete they send it to a room with one tap, as
themselves; Uni answers by adding to the same page; the rounds go on. `applets/pieces.json` and `applets/pieces.tsx`;
tests in `src/applet/piecesApplet.test.ts` and `e2e/pieces.spec.ts`; screenshots in [pieces/](pieces/).

## What slice 1 does

- **Home.** Every work piece: what wants the reader first (a question of Uni's not answered, or a round Uni answered
  since they last looked), then the pieces by where they sit (Loose first, then each room, area or project). **New
  piece** asks for a name and opens it.
- **The page.** The reader's words, written in place (saved as they type) or dictated (the app's own recorder; the hub
  writes the words into the piece where the recording was, and words typed meanwhile are kept around them). The piece can stay loose or be attached to a room, an area
  or a project. Rounds are dated chapters under the words: each says where it was sent and when, then "Uni is
  reading" or "Uni answered". A round folds to one line once a later round is sent; a tap opens it again.
- **Uni's artifacts** sit beside the paragraph they are `on` (in a margin on a wide screen, under the paragraph on a
  phone). One whose `on` doesn't name a paragraph is shown on its round, never dropped. A question is answered inline:
  tap an option, or write an answer. The answer is a `response` record of the reader's own.
- **Send.** "Send round n" opens a sheet: the reader's rooms on the relay (read as Rooms reads them), the piece's own
  room chosen, and the exact message the room will see. "Send as you to #room" signs and publishes one kind-9 event
  through the card's relay service. Only once the relay has it are the round and its receipt written on the piece.
  The event is signed once and kept on the device until the piece holds its receipt: a refused send is sent again as
  that same event (a retry, never a second message), and a receipt that didn't save is saved on the next tap without
  sending again. A relay's "duplicate" answer to that retry counts as sent. The kept event carries the time it was
  signed: a relay that refuses old events would refuse a retry days later, and the reader would see "Not sent".
- **Arriving answers** come through the vault's live query (`vault.watch("Pieces/")`): no polling, no reload. An app
  before 11-29 has none; there, pull down to read again.

Not yet: plans and Respond (phase 2), hand-off (3), writing pieces and lessons (4); answering Uni's ask with a `q` tag
(see "Later"); a "wants you" badge while the applet is closed (`signals`).

## Where the records live

In the reader's own vault, the one the applet is installed in (the vault the Writing applet uses). Work pieces at
`Pieces/<name>`; their artifacts beside them at `Pieces/<name>/<round>-<kind>-<n>`. Writing pieces stay in
`Writing/Pieces/` as before; only `ready` and `published` ones are ever published, and a work piece never has `stage`.
The types are in the Writing pack, version 2 ([WRITING.md](../WRITING.md#writing-pack), [PACKS.md](../PACKS.md)).

### `piece` (one writer: the reader, through the applet)

| Field | Value |
|---|---|
| `kind` | `work` (here) or `writing` (Writing/Pieces/; a piece without `kind` is writing) |
| `in` | `room:<relay room id>`, `area:<name>` or `project:<name>`; absent or empty: loose |
| `in_name` | the room's name when `in` is a room |
| `round` | the last round sent; `0` before the first |
| `sent` | one receipt per round sent, each a JSON line: `{"round":1,"room":"<id>","name":"volunteering","at":"<ISO time>","event":"<event id>"}` |

The body is the reader's words. Paragraphs are the blocks between blank lines, numbered `p1`, `p2`, … from the top.

### `artifact` (one writer each)

Path `Pieces/<piece name>/<round>-<kind>-<n>`, `n` from 1, the next free one for that round and kind. Tagged `artifact`.

| Field | Value |
|---|---|
| `piece` | the piece's record id |
| `round` | the round it belongs to (a number) |
| `by` | `uni` for Uni's; `person` for the reader's (written by the applet) |
| `kind` | `strand`, `question` or `response` in slice 1 |
| `on` | `p1`, `p2`, …: the paragraph it belongs beside; empty or anything else: the round as a whole |
| `to` | on a response: the id of the question it answers |
| `choice` | on a response: the chosen option's value, when one was tapped |

The body carries the words:

- **strand**: one or two sentences: what Uni heard in that paragraph.
- **question**: decision lines, as in a plan (DESIGN.md Appendix B): `? the question`, then one line per option,
  `* value: label | what it costs` for the suggested one (exactly one) and `- value: label | what it costs` for the
  others. A question with no option lines is answered in words. An option's value can't hold `:` and its label
  can't hold `|`; the applet doesn't check that exactly one is suggested, so the writer must.
- **response**: the answer as the reader gave it (the option's label, or their words).

```
? Who can name a species?
* suggest: Volunteers suggest; the lead confirms | The report counts only what the lead saw.
- anyone: Anyone names it | Faster; the report carries guesses.
```

A round is **answered** once any artifact with `by: uni` and that round exists. The reader's own responses never answer
a round.

## The message

Kind 9, signed by the reader's key through the shell (the applet never holds it), in the room they chose:

```
content: ◆ New on «<piece name>» · round <n>
         <the piece's address on its hub: https://<hub>/vault/<vault>/view/<piece id>>
tags:    ["h", "<room id>"]
         ["p", "<Uni's key, hex>"]
         ["piece", "<piece record id>", "<piece path>"]
         ["round", "<n>"]
```

The `p` tag wakes the room. The `piece` tag names the record (id first, then its path), so the room reads the piece
without parsing the link. The link opens the piece in Pieces for the reader (its `opens` claims `piece` in `Pieces/`).
The content is built from that template and nothing else: the applet never sends free text.

## The grant

`fields.services`: one relay, `id: rooms`, `kind: nostr-relay`, `publish: [9]` (messages only: no reactions, edits,
deletions or typing), no `rooms:` list (any of the reader's rooms there; a list would ask again for every new project
room), and `notify: { from: [<Uni's key>], gateway: <push gateway, optional> }`. The applet reads Uni's key from this
line of its card (`ready().services`), not from its code. Installed with
`node scripts/install-applets.ts … --applet pieces --set relay=<wss://…> --set uni=<hex> [--set push=<https://…/>]`.
Its folder is `Pieces/` (read, add, change); it asks the app for `open` and `links`, and `reach: [voice]`.

## What Uni's room does to answer (the contract #systems builds on)

1. Wake on a kind-9 message in the room whose content starts `◆ New on «` and that carries `["p", <Uni>]`.
2. Read the piece by the `piece` tag's id (fall back to its path) in the reader's vault, and the round from `round`.
   Read its body (paragraphs as above) and its existing artifacts (`Pieces/<name>/`) for earlier rounds.
3. Write artifacts for that round, each its own record: path `Pieces/<name>/<round>-<kind>-<n>`, tag `artifact`,
   fields `piece` (the piece's id), `round`, `by: uni`, `kind`, and `on: p<n>` for one about a paragraph. A question
   carries exactly one `*` (suggested) option. Never edit the piece or a `by: person` record.
4. Post one line in the room saying what was added (an ask, as today). The reader's page shows the artifacts as they land.
5. The reader's answers come as `response` artifacts (`by: person`, `to` the question's id, `choice`, body the
   words). Read them when the next round arrives.

## Later

- **Phase 2, the plan.** A `plan` artifact in the block format (DESIGN.md Appendix B), drawn as a chapter; decisions and
  Respond (a `response` to the plan, sent as "◆ Response on «…» · plan draft n"); the plan lint.
- **Phase 3, hand-off.** "◆ Hand off «…» · plan draft n · steps": a task per step with a brief cut from the plan; step
  state from tasks and runs; a worker's question answered on its step; acceptance ticks.
- **Phase 4, writing and compounding.** Writing pieces here (the stage map, the writing home, dev and line edits), the
  Writing applet's list folded in, its `reference` records as an artifact kind; lessons with their homes.
- **Answering Uni's ask.** From the second round, a send could carry `["q", <Uni's ask id>]` to end Uni's `look` ask
  (uni-ask SPEC §2). Slice 1 always sends a plain "◆ New", addressed to Uni.

## What the shell lacks

[pieces/CORE-ASKS.md](pieces/CORE-ASKS.md): what this applet works around, and the smallest change that would end it.
