# The recorder: long recordings that are never lost (T-476)

Aaron, 12-01: "I want the Parachute app to have a good voice recorder; probably again as one of the default applets …
making sure we can record in the background and we're creating something really solid that doesnt lead to things
being dropped … people can make it their own."

**What is judged here:** whether a recording survives everything a phone does to an app, and whether the three layers
(the device's recorder, what applets may ask of it, Parachute's own long recording, in Capture) are the right cut.

## No ten minutes (12-01)

Aaron, 12-01: "why are we still doing this ten minute thing?" The quick sheet (`voice.record`) stopped at ten minutes:
one constant, `RECORD_MAX_S = 600`, from the Uni app, where stock Buzz refuses a sound over 600 s. It covered for three
real limits a bigger number wouldn't fix: the sheet held the whole recording in the page's memory, it stopped when the
app left the screen, and one transcription call times out at 120 s on a remote transcriber and 600 s on a local one
(`parachute-core packages/vault/src/transcription-worker.ts`), which is why core takes a long recording as parts
(`segment_index`).

Now the sheet records on this recorder (below), so the constant is gone: no length but the one an applet asks for
(`max_s`, up to a day). Ten minutes stays only as the most a part may be, a detail of the device's no person sees:

- **The sound is never in memory.** The sheet's recording is on the device as it is heard, in parts: Android's
  service, else the page's spool. On Android it goes on with the screen off.
- **Words while you speak.** An applet that makes a note of it (`voice.record({id})`; the kit's `Record` with `note`,
  as Capture does) is told each time a part is whole (event `voice.part`). It makes the note then, the first
  time, and sends the part with `vault.attachRecording`, which now sends the whole parts of a recording still going.
  On Send only the last part is left to go. A short note (one part) goes as it always did: the bytes, then
  `voiceNote`.
- **One transcript.** A part ends at the first pause in its last half minute (`QUIET_S`, `QUIET_LEVEL` in
  `types.ts`: three tenths of a second quiet), and at ten minutes at the most. Each part's place in the note follows
  the one before it a space apart, so core fills them into one paragraph, and no word is cut at an edge. Cutting at a
  pause was chosen over overlapping the parts by a second and taking out the words said twice: an overlap needs the
  transcript rewritten after core writes it (a race with the person editing the note) and a guess at which words
  repeat, while a pause needs neither, and speech has one every few seconds. When nobody pauses for 30 s the part
  ends at ten minutes and a word may still be cut there.
- **Rooms** sends a long voice message as several, a part each. Buzz no longer needs that: `services.cleanImage` makes
  the Opus AAC in an MP4, which stock Buzz takes up to 3 hours long (T-815). Sending one file is Rooms' change to make.
- **Once its words are going** (a part went to the note), the sheet offers Send only: there is nothing to take back.

## One file (12-01)

Aaron, 12-01: "does it have to mean we store a bunch of different attachments in the parachute?" No: a recording is
one audio file on its note, and one transcript. The parts are only how its words get there while it records.

- **The device keeps the one file.** Android's parts are Ogg Opus, and Ogg pages join without touching the sound:
  `oggJoin.ts` takes the first part's headers and every part's pages, renumbered into one stream (one serial, page
  numbers and time running on, each checksum made again). A browser's parts are WebM or MP4, which can't be joined
  after, so the page runs one more `MediaRecorder` on the same microphone for the whole recording (spool part
  `WHOLE`, `web.ts`): twice the storage (about 22 MB an hour), the same crash safety. `RecorderBackend.whole()`.
- **A hub that transcribes long audio itself gets the one file only** (12-15, T-701; Aaron's 108-minute meeting came
  out as 12 part files, 12 stubs and the whole). Core 0.9.1+ says `transcription.long_audio: true` on `GET /api/vault`.
  To such a hub nothing goes while it records (`send.ts` `wholeOnly`): a send with `upTo` only notes the record, as
  one file to come (`Sent.stitch`), and the note keeps the place it was made with. On Stop the stitched file
  (`whole()`) is stored, the note's place becomes the plain `_Transcript pending._`, and it is attached with its words
  asked as one file's: no `segment_index`, no parts to tidy (`Sent.of`: how many parts it held). The device still
  records in ten-minute parts, for crash safety. The flag is asked only when it decides something, in the send's
  stepper: a hub out of reach is asked again (the outbox: later), never sent parts meanwhile; one that refuses or
  answers something else is taken as no. Part by part stays for hubs without the flag (core 0.9.0 and older, Cloud),
  a recording with no whole file, a hub that refuses one that size (413), and a send begun part by part. A stitched
  send that finds more parts later (recovered late) is sent whole again, beside the first.
- **At the end, the one file goes up** (`send.ts`, after the last part) and onto the record with `transcribe: false`,
  said, so no hub guesses and transcribes it again. Its stored path is noted before it is attached, as a part's is,
  so a send cut off there attaches it without sending it twice. A hub that won't take it (a 4xx but a sign-in, a key
  that can't write, a timeout or too many) leaves the parts as the recording, and the send is done.
- **Then the parts come off the record** (`tidy.ts`), once each part's place holds its words (or says they are
  unavailable). Not before: core transcribes from the attachment's row, and a row taken off before its turn is never
  transcribed. The wait is on the record's own changes (the vault's live query), and what is waiting is kept on this
  device, so an app closed meanwhile finishes it on its next open. The hub deletes a part's stored file with its row.
  A part whose words the hub couldn't make ("Transcription unavailable (part N)") stays on the record: the hub's
  retry works on that part.
- **Never less than all of it.** A browser's whole file is trusted only if it holds as much sound as the parts
  (its recorder can fail on its own); Android's join makes no file from a part it can't read to its end. Either way
  the parts then stay on the record as they are; for the quick sheet without a note, the recording is kept on the
  device to save or discard rather than handed over short.
- **A send that fails after Send** (the hub refusing, the network gone past its retries) comes back on that applet's
  screen as a kept recording with **Send again**, which goes on onto the same note from where it stopped. So does one whose
  screen or page went while it recorded, once part of it reached the note: the note it went to is kept beside the
  recording on the device as each part goes (in a browser; Android's recorder keeps it once stopped).
- **A hub that never writes the words** (transcription off) leaves the parts on the record: the tidy waits for
  their words, and the one file is there beside them.
- **Why on the device, not the hub.** A join in core needs a muxer for WebM and MP4, and core and Cloud releases
  before anyone has one file; on the device it works with every hub there is (0.8, 0.9, Cloud) today. One thing core
  could add later makes the tidy simpler: an attach that names the parts it replaces, which core takes off once their
  words are written. Owner: Uni to schedule with core.
- **The transcription limits stay where they are.** The 120 s (remote) and 600 s (local) timeouts
  (`transcription-worker.ts` `DEFAULT_TIMEOUT_MS`, the providers' `600_000`) are core's own, but the parts already
  keep each call short, and they are what make the words come while it records, so nothing here asks for them to
  scale. They still matter for one long file sent without parts (`voiceNote` with a recording over ten minutes, as an
  applet not using `Record`'s `note` does): one call, which a remote transcriber may not finish ("Transcription
  unavailable", the sound kept). Scaling them with length is core's (owner: Uni with core); Cloud's 25 MiB input is
  about 2.5 hours at 24 kbit/s.
- **Rooms** still sends a long voice message a part at a time, though Buzz now takes one sound up to 3 hours long (as AAC
  in an MP4, which `services.cleanImage` makes of the Opus).
- **Existing notes** with several part attachments (sent before this) keep working: nothing reads them differently.

## What loses audio

| | What happens | What we do |
|---|---|---|
| **Android: the app leaves the screen** | A WebView's `getUserMedia` stops when its activity pauses. A process with nothing in the foreground is frozen or killed within minutes. | A foreground service of the microphone type records, not the WebView. |
| **Android: screen off, Doze** | Without a foreground service and a wake lock the CPU sleeps and capture stalls. | The service holds a partial wake lock while it records (not while paused). Proved with Doze forced. |
| **Android: the app's own process ends** | Tauri exits its process when its screen is destroyed: a swipe from the recent apps, Back out of the app. A crash or a kill of the WebView's process does the same. A service in that process dies with it, and a microphone service can't be started again from the background. | The service runs in a process of its own (`:recorder`), with no WebView in it. The app's process can go; the recording goes on, and the app opened again finds it. Proved by swiping the app away mid-recording. |
| **Android 14+** | A microphone service can only start while the app is on screen, and can't be restarted from the background. | It starts on the person's tap. It is never sticky: if Android kills it, what was heard is on disk for the next open. |
| **The process dies** (killed, crash, out of memory, battery) | A recording held in memory is gone. An MP4/M4A is unplayable: its index (`moov`) is written at stop. | Ogg Opus, a page a second, each page whole and checksummed, made durable every five seconds. A file cut anywhere plays to its last page. Recovery cuts a torn page off and lists it. |
| **Out of memory on long blobs** | An hour as one Blob, then an ArrayBuffer, then across the bridge: three copies. | Nothing is held. A part (about 2 MB at the most) is the largest thing ever in memory. |
| **A phone call** | Android hands other apps silence while a call has the microphone. On some phones the microphone's stream dies with the call. | The service is told (`AudioRecordingCallback`, `isClientSilenced`): that stretch is left out and noted, and it goes on by itself after. A microphone that gives no sound for four seconds is opened again, for as long as the call lasts. |
| **Storage full** | A write fails; a platform recorder leaves a broken file. | Checked before start (32 MB) and every ten seconds (16 MB): it stops, closes the file whole and says so in a notification. |
| **The upload** | One request: a drop starts over, or the recording is thrown away with the screen. | The recording stays on the device until the person removes it. It goes up a part at a time; what landed is noted after each; sending again goes on from there. |
| **iOS** | A WKWebView's capture is cut when the app goes to the background. A native recorder needs the `audio` background mode and an `AVAudioSession`, loses the session to a call or Siri (it must take it back on the interruption's end), and an M4A is unplayable after a kill. | Not built. Today iOS uses the page's recorder with the spool: it survives a crash, not the background. The native path is an `AVAudioEngine` plugin writing the same parts. |
| **Mac** | No background limit. The losses are a crash with the recording in memory, and sleep (lid closed). | The page's recorder with the spool: survives a crash. Not built: a power assertion against idle sleep. |

Fossify Voice Recorder (read at 1.7.5) is the phone recorder Aaron uses, and its screen is the model: one big button,
the time, the shape of the sound, pause, a list with rename. Its service is thinner than it looks: `START_NOT_STICKY`
and it survives a swipe-away (we do the same), but no wake lock is taken, nothing handles a call, nothing checks
storage (their open issue #56: hours-long recordings ruined, "I believe this happens due to low storage"), nothing
recovers a recording after a kill, and M4A (their default) is unplayable if the process dies. Its notification has no
time and no actions. Those gaps are this design's list.

## Three layers

### 1. The device's recorder (`src/shell/recorder`)

One recorder for the whole app, one recording at a time, behind one interface (`types.ts` `RecorderBackend`):

- **Android 10+**: `RecorderService.kt`, in its own process. `AudioRecord` (48 kHz mono) → `MediaCodec` Opus at 24 kbit/s (about 11 MB an
  hour) → our own Ogg writer (`OggOpus.kt`, 150 lines, so we decide when a page reaches the disk). Files live in the
  app's own folder, `files/recordings/<id>/000.ogg, 001.ogg, …` with `meta.json` beside them, never in a backup.
  A new file starts at a packet's edge at a pause in a part's last half minute, ten minutes at the most (the same
  rule as the page's), so nothing falls between parts (a player needs a few
  milliseconds to settle at each part's start). The notification shows the
  name, Android's own running clock, Pause/Resume and Stop. `RecorderPlugin.kt` (the app's process) asks it by
  intent and reads its state over a bound Messenger; `src-tauri/src/recorder.rs` is the shell's way to the plugin, and
  reads a part's bytes from disk. Both processes write `meta.json` files, one at a time: `FolderLock.kt` holds a lock on
  a file in the recordings folder across both (mid-recording the recorder writes only when it is free, so it never
  waits on the app's process), and a recording once kept as done stays done. A list leaves alone a recording whose
  part was written in the last 15 seconds while the recorder's process is running (it may only have been slow to
  answer); with that process gone, it is recovered at once.
- **Everywhere else** (a browser, the Mac app, iOS, Android 8 and 9): `web.ts`, the page's `MediaRecorder`
  with each second written to IndexedDB as it comes, and a new `MediaRecorder` on the same microphone at a pause near
  the part's end, ten minutes at the most (a few milliseconds of the pause may fall between two parts). It asks the screen to stay on.
  A microphone the browser mutes (another app took it a while) pauses it, and its unmute goes on, unless the person
  paused it meanwhile; one that ends (unplugged) stops it and keeps what was heard.
- **Recovery** is the same on both: a recording nobody ended is measured from what is on disk and listed as
  `stopped: "recovered"`.
- **No cap but storage.** Time is counted from the sound written, not the clock: a pause, a call or a frozen tab adds
  nothing.

### 2. What an applet may ask (`reach: [voice]`, the same card as before)

```ts
const live = await voice.start({ name });        // on the person's tap
voice.onLive((l) => …);                           // { state, held, seconds, levels, background } about 4 times a second
await voice.pause(); await voice.resume();
const rec = await voice.stop();                   // { id, name, started, seconds, parts, bytes, type, … } or null
const all = await voice.recordings();             // this applet's own, newest first; a recovered one is among them
const { bytes, type } = await voice.part(rec.id, 0);   // one part (about 2 MB at the most), to play it
await voice.rename(rec.id, "Bee course"); await voice.remove(rec.id);
await vault.attachRecording(note.id, rec, { transcribe: true, onProgress: ({ sent, parts }) => … });
```

- The applet never holds the microphone or the stream. It gets finished parts, or has the shell send them.
- **The person always knows.** `voice.start` works only during a tap in the applet. While anything records, the shell
  shows its own line above the bar on every screen (the time, Pause, Stop), outside every applet's frame; on Android
  the notification says the same. An applet can't record unseen, and can't stop the person from stopping it.
- An applet sees and touches only the recordings it made (named by its grant's subject, on the native side too).
- `vault.attachRecording` is judged as `vault.attach` is (a note it may change). The shell writes a place for each
  part's transcript into the note (`_Transcript pending (part N)._`, core's own marker), then uploads each part and
  attaches it with `segment_index`, core's and Cloud's existing contract; then the whole as one file, and the parts
  come off once their words are in ("One file" above). No hub change. A recording that stopped at one part is
  one file already: it goes with its words asked as any file's, no `segment_index`, in the hub's plain place
  (`_Transcript pending._`), so a short voice note reads as it always did (T-700).
- `live.background` says whether this device keeps recording with the screen off, so an applet can say so honestly.
- An applet that needs these says `needs: 11` (the app's level rose to 11 with them).

### 3. Long recording in Capture (`applets/capture/recordings.tsx`)

Parachute's own Recorder applet (`applets/recorder.tsx`) was folded into Capture on 12-05 (T-582): Parachute's own
applets are Vault and Capture now. Capture is a folder applet; this file is its long recording. Next to **Say it** is a
**Long recording** button; while it records, the time, the shape, Pause and Stop. Stop opens the recording: play it,
name it, **Send to your vault**. Sending makes a note in `Recordings/<year>/<month-day>/<time> <name>`, typed `recording`,
and carries the sound onto it (`vault.attachRecording`) as one file with its words. Capture's record has access to
`Recordings/` and `opens: [{ type: "recording", path: "Recordings/" }]`: its notes there are typed `recording`, so Vault
lists them as a table. Parachute's own applets aren't offered by open-with, so a recording's note tapped in the app opens
in Vault, as it did with Recorder; a copy of Capture made one's own is offered it, and shows its words and the sound
while the device still has it (`ready().open`, `onOpen`). The sound is kept on the device as heard (`voice.start`) until
removed. Capture keeps its long recordings on the device under one subject of its own (`CAPTURE_RECORDINGS`), no
vault's, so its list is the same whichever vault it works in (its pick, its "to" line) and whichever vault is home; its
quick voice notes stay under the vault it works in. It also lists the ones the old Recorder kept on a device, looked for
under every vault the device holds, since Recorder kept them under the home vault of the day
(`src/shell/recorder/forApplet.ts` `longSubjects`, passed to `longDepsFor` and `recordingSource` as `inherits`). A
recording sent from Capture in another vault says so (`sent.elsewhere`, never which vault) and offers only Remove there:
its note, and the rest of its send, are that vault's. There is no box for tags of the person's own:
an applet may give a note only the types its card names (`src/applet/modules/vault.ts` `unnamed`), so more types are a
line in `opens` for someone who makes it their own, and any tag is one tap away in Vault. In a browser it says "Keep
Parachute in front while it records". Make it mine copies Capture like the others.

## Limits, said plainly

- **A browser on a phone stops hearing in the background.** Nothing in a page can change that. It keeps what it heard.
- **iOS and the Mac have no native recorder yet** (see the table). The Mac's page recorder is expected to go on in
  the background; that was not proved on a Mac in this work.
- **Android 8 and 9** use the page's recorder (the Opus encoder came with Android 10).
- **The Linux app can't record** (its window has media capture turned off, `src-tauri/src/lib.rs`); a Linux browser can.
- **A recording stays with the applet that made it.** If that applet is revoked or removed, its recordings stay on
  the device unseen until it is allowed again; there is no screen of the app's own to list or remove them yet
  (owner: Uni to schedule).
- **A slow or busy hub** can take longer over a full part than the hub allows a transcriber (120 s for a remote
  one, 600 s for a local one). That part's place then says "Transcription unavailable (part N)"; its sound is in
  the vault all the same.
- **Two tabs of one browser** know of each other's recording through Web Locks; a browser without them (Safari
  before 15.4, a page not served securely) may list another tab's recording as recovered while it still goes.
- **One recording at a time.** While a long one goes, `voice.record` (the quick sheet) answers "a recording is going:
  stop it first" instead of opening on a second microphone.
- **The quick sheet's words come while it records only while its applet's page runs.** If Android ends the app's
  process while the screen is off (the recorder's own process goes on), the sheet is gone when the app opens again:
  the recording is kept on the device as that applet's, and the shell's line offers Stop, but nothing yet sends it to
  the note. Owner: Uni to schedule.
- **On the test phone** (12-02, `e2e/android/quicksheet.ts`, Cuttlefish, Android 17): Capture's sheet recorded 25 min
  32 s with the screen off under forced Doze; both whole parts reached the note while it recorded (each about ten
  minutes, cut at a pause), 3,906 words were in before Stop; Send left one file of 1,535.2 s for 1,534 s on the sheet,
  no decode errors, 5,236 words in one paragraph, the seams' words as spoken. One earlier 25-minute run held the
  sheet's clock at 0:09 and sent no part while the recording itself went on: most likely one status answer lost
  between the recorder and the page (not seen again in three runs; the shell now lets an unanswered ask go after four
  seconds, and the walk counts any it lets go).
- **A stop whose answer is lost** (not late: lost between the recorder and the page) still leaves Send waiting:
  `end()` in `DeviceSheets.tsx` waits on it with no limit. Kotlin's start and pause still take a recorder slower than a
  second as nothing going. A line whose every answer is lost keeps saying Recording, its clock held (the recording goes on, and Android's
  notification stops it). Not seen on the phone. Owner: Uni to schedule.
- **Playback** is part by part (the player moves on by itself); there is no one-file export yet.
- **Power lost** (not a kill): up to the last five seconds may be missing.
- **A microphone blocked for all apps** (GrapheneOS's switch) gives silence, not an error: the shape stays flat.
- A part that reaches ten minutes with no pause in its last half minute ends there, and a word may be cut.

## Tests

- `OggOpusTest.kt` (JVM): a file cut mid-page reads whole to its last page; a damaged page ends the read; the checksum.
- `FolderLockTest.kt` (JVM): a meta.json write in one process waits for the other (a second JVM holds the lock), and
  the capture thread's `tryLocked` doesn't wait; a kept recording stays done; a call whose arguments can't be read is
  nobody's. (These test the helpers; `note()` and `list()` themselves run on the phone walk.)
- `src/shell/recorder/index.test.ts`: one status ask at a time, five failures and it is gone, the clock asked through a
  failed ask, an ask never answered let go after four seconds and asked again (not taken as gone); `RecorderPlugin.kt`
  `status`, `list`, `stop`, `rename` and `remove` refuse ("The recorder didn't answer.") when the recorder is slower
  than a second, rather than say nothing is going (which ended the sheet's recording, could recover a paused one, and
  let a stop say "stopped" while it recorded on); the shell asks again and never takes that as gone. `DeviceSheets.test.tsx`
  also: Send while the recorder answers late hands over the recording, not nothing. `DeviceSheets.test.tsx`: a
  look for whole parts that is never answered doesn't stop the next part being told. `forApplet.test.ts`: only its own, said as its own; sent only when every part is.
- `src/applet/captureApplet.test.tsx` "Capture's long recordings" (once `recorderApplet.test.tsx`): Send the rest goes on onto the same note; a recording in another tab can't be
  sent or removed there.
- `src/shell/recorder/web.test.ts`: killed mid-recording, a new recorder finds it; parts; pause and a frozen page add
  no time; an applet touches only its own; storage refusing a write.
- `oggJoin.test.ts`: three real Ogg Opus parts (ffmpeg) join into one stream: one serial, pages counted on, one
  start and one end, every page checks, time ends at the parts' sound together; a part cut mid-page gives its whole
  pages. `send.test.ts`: the whole goes up last with no words asked, not twice on a resume; tidyRecording takes the
  parts off only once their words are in. `web.test.ts`: the whole file beside the parts, kept when killed.
- `e2e/voice.spec.ts` "a long entry" also: the one file (WebM) decodes to the time the sheet said, carries no
  transcription, and once the parts' words are in (written by the test: the e2e hub has no transcriber) only it is on
  the note.
- `src/shell/recorder/send.test.ts`: places first, parts numbered, a send cut off resumes, a lost answer isn't doubled.
- `src/shell/recorder/web.test.ts` also: a part ends at a pause in its last half minute, never before; talking
  without a pause, at its most; `sealed` says when a part is whole. `send.test.ts`: a recording still going sends its
  whole parts, each place after the last on one line.
- `e2e/voice.spec.ts`: the quick sheet's Pause and Resume, Send and Cancel while paused, another tab in front in a
  computer's browser (it goes on) and in a phone's (it stops and keeps it), the shell's line on another screen (Pause,
  Return, Send); `e2e/leaving.spec.ts`: each way out while it records, paused, or stopped. And "a long entry" with Chromium's fake microphone and six-second parts (the test build's `parachute.e2e.partSeconds`): the note is made and its parts land while it records, no "of" on the time, every part in order after Send, one paragraph, nothing left on the device.
- `e2e/recorder.spec.ts` (drives Capture's long recording): the real browser recorder against a real hub: record, the shell's line, send, a reload
  mid-recording, another screen, a second tab while the first records (Web Locks).
- `e2e/android/recorder.ts` (`scripts/android-drive.sh <apk> recorder`; drives Capture): the phone: pause and resume (the app; the
  notification's buttons where the walk's tap lands on them), screen off with Doze forced, a call, the app swiped away, `kill -9` of the recorder mid-recording, the
  storage filled, sent to the vault. It checks the files the
  service wrote, not the screen.
- `e2e/android/quicksheet.ts` (`scripts/android-drive.sh <apk> quicksheet`): the quick sheet on the phone, Capture's
  Say it, with the screen off under forced Doze for `RECORDER_MINUTES`: the note's parts and words polled while it
  records (each poll kept in `during/`), every whole part on the note before Stop, Send, then one file on the note,
  ffprobed and decoded against the time the sheet said, and the words in. The app's console is kept (`console.log`).
  The seams (each part's last words and the next one's first, from the polls) were read against the spoken script.

## Subtract

- 12-01: the sheet's own in-memory recorder is gone; the sheet records on this recorder. `RECORD_MAX_S` is gone.
  `voice.record` stays beside `voice.start` because it is the other shape: a sheet that hands the applet its sound
  (or fills its note) on Send, where `voice.start` keeps a recording for the applet to list and send later.
- 12-01: a recording's part attachments on its note go once its words are in (tidy.ts): the vault keeps one file. The
  `part` option on `vault.attach` added earlier the same day for a long `voiceNote` is gone again (a long one is one
  file now). If core takes "an attach that replaces these parts", tidy.ts's wait goes (owner: Uni with core).
