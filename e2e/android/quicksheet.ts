// The quick voice sheet on the phone with no ten-minute stop (T-476, docs/design/RECORDER.md "No ten minutes", "One
// file"; Aaron, 12-01: "why are we still doing this ten minute thing?"). A person signs in, opens Capture, taps Say it
// and talks with the screen off for as long as they like; the parts that are whole go to the note while it records, so
// words are there before Stop; Send ends it as one audio file on the note, the parts taken off once their words are in.
// Each claim is checked against the hub and the files, not the screen: the note's attachments and body are polled while
// it records (each poll kept in <folder>/during/, to read the seams), and the one file is fetched and ffprobed.
//   scripts/android-drive.sh <debug.apk> quicksheet <folder>
// RECORDER_MINUTES: how long it records with the screen off (default 2; the proof run uses 25: parts end at ten minutes
// at the most, so 25 makes at least three).
// RECORDER_WORDS_MINUTES: how long to wait after Send for the hub to write every part's words and the parts to come off.
// RECORDER_VOICE: a 16-bit mono 48 kHz PCM file the debug build mixes into the microphone (RecorderService.kt TEST_VOICE).
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FrameLocator, Page } from "@playwright/test";
import { api, hubState, VAULT } from "../hub";
import { phone, wait } from "./phone";

const PKG = "computer.parachute.app";
const MINUTES = Number(process.env.RECORDER_MINUTES ?? 2);
const WORDS_MINUTES = Number(process.env.RECORDER_WORDS_MINUTES ?? 0);
const out = process.env.DRIVE_OUT ?? "android-drive";
const ph = await phone(process.argv[2]);
const { hub, nsec } = ph.world;
const log: string[] = [];
const say = (line: string) => { const l = `${new Date().toISOString().slice(11, 19)} ${line}`; console.log(l); log.push(l); writeFileSync(join(out, "walk.log"), `${log.join("\n")}\n`); };
const fail = async (why: string): Promise<never> => { await ph.shot("stopped").catch(() => {}); say(`FAILED: ${why}`); await sh("dumpsys deviceidle unforce; dumpsys battery reset").catch(() => {}); process.exit(1); };
const visible = (l: ReturnType<Page["locator"]>) => l.first().isVisible().catch(() => false);
async function until(why: string, test: () => Promise<boolean>, s = 60) {
  for (let i = 0; i < s; i++) { if (await test().catch(() => false)) return; await wait(1000); }
  await fail(why);
}
const p = () => ph.page();
const applet = (): FrameLocator => p().frameLocator("iframe.applet-frame:visible");
const onHub = () => p().url().startsWith(hub);
const sh = (cmd: string) => ph.adb(`shell ${JSON.stringify(cmd)}`);
const sheet = () => p().getByRole("dialog", { name: "Recording for Capture" });
const timer = async () => (await sheet().getByRole("timer").first().innerText().catch(() => "")).trim();
const secondsOf = (text: string) => (/(\d+(?::\d+)+)/.exec(text)?.[1] ?? "0").split(":").map(Number).reduce((a, n) => a * 60 + n, 0);
const unlock = async () => { await sh("input keyevent KEYCODE_WAKEUP"); await wait(800); await sh("wm dismiss-keyguard"); await wait(800); await sh("input text 1357"); await sh("input keyevent KEYCODE_ENTER"); await wait(1500); };

/** Android's own screens (a permission question): a tap on the button that says `text`, found in the screen's layout. */
async function tapSystem(text: RegExp, tries = 10): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    const xml = await sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml");
    for (const m of xml.matchAll(/<node [^>]*>/g)) {
      const t = /\btext="([^"]*)"/.exec(m[0])?.[1] || /\bcontent-desc="([^"]*)"/.exec(m[0])?.[1] || "";
      const b = /\bbounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(m[0]);
      if (b && text.test(t)) { await sh(`input tap ${(Number(b[1]) + Number(b[3])) >> 1} ${(Number(b[2]) + Number(b[4])) >> 1}`); return true; }
    }
    await wait(700);
  }
  return false;
}
/** The recordings folder as the service left it: each recording's parts and sizes; oldest first. */
async function onDisk(): Promise<{ id: string; parts: { name: string; bytes: number }[] }[]> {
  const ls = await sh(`run-as ${PKG} ls -lR files/recordings`);
  const recs: { id: string; parts: { name: string; bytes: number }[] }[] = [];
  for (const block of ls.split(/\n(?=files\/recordings\/)/)) {
    const id = /^files\/recordings\/(r[a-z0-9]+):/m.exec(block)?.[1];
    if (id) recs.push({ id, parts: [...block.matchAll(/\s(\d+)\s+\d{4}-\d\d-\d\d \d\d:\d\d\s+(\d{3}\.ogg)/g)].map((m) => ({ name: m[2], bytes: Number(m[1]) })) });
  }
  return recs.sort((a, b) => a.id.localeCompare(b.id));
}

type Note = { id: string; path: string; content?: string; updatedAt?: string };
type Att = { id: string; path: string; mimeType: string; metadata?: Record<string, unknown> };
/** The voice note Capture made (Inbox/Voice note …), or null before the first part reached it. */
const theNote = async (): Promise<Note | null> => {
  const notes = (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Inbox/Voice note")}&include_content=true&limit=10`)) as Note[];
  if (notes.length > 1) await fail(`${notes.length} voice notes for one recording: ${notes.map((n) => n.path).join(", ")}`);
  return notes[0] ?? null;
};
const attachments = async (id: string) => (await api(hubState(), "GET", `notes/${id}/attachments`)) as Att[];
const PLACE = /_Transcri(?:pt pending|ption unavailable)(?: \(part \d+\))?\._/g;
/** The words the hub has written so far: the body without the places still waiting. */
const wordsIn = (body: string) => body.replace(PLACE, " ").split(/\s+/).filter((w) => /\w/.test(w)).length;

say(`app at ${p().url()}; ${MINUTES} min with the screen off; then up to ${WORDS_MINUTES} min for the words`);
for (const c of ph.browser.contexts()) { c.setDefaultTimeout(30_000); for (const pg of c.pages()) pg.setDefaultTimeout(30_000); }
setTimeout(() => { console.error("FAILED: the walk ran past its time"); process.exit(1); }, (MINUTES + WORDS_MINUTES + 30) * 60_000).unref();
mkdirSync(join(out, "during"), { recursive: true });
// the app's own console, kept (a status ask the shell let go says so here: src/shell/recorder/index.ts)
p().on("console", (m) => appendFileSync(join(out, "console.log"), `${new Date().toISOString().slice(11, 19)} ${m.type()} ${m.text().slice(0, 300)}\n`));
const unanswered = () => (existsSync(join(out, "console.log")) ? readFileSync(join(out, "console.log"), "utf8").match(/status ask had no answer/g)?.length ?? 0 : 0);

// the debug build's test voice, where the service looks for it
if (process.env.RECORDER_VOICE && existsSync(process.env.RECORDER_VOICE)) {
  copyFileSync(process.env.RECORDER_VOICE, join(process.env.DRIVE_WORK!, "voice.pcm"));
  say(`voice: ${(await ph.adb("push /work/voice.pcm /data/local/tmp/voice.pcm")).trim().split("\n").pop()}`);
  await sh(`run-as ${PKG} mkdir -p files`); await sh(`run-as ${PKG} cp /data/local/tmp/voice.pcm files/test-voice.pcm`);
  say(`voice in place: ${(await sh(`run-as ${PKG} ls -l files/test-voice.pcm`)).trim()}`);
} else say("NOTE: no RECORDER_VOICE: the microphone hears nothing, so the hub has no words to write");

// 1. the key, pasted, and the sign-in to their own Parachute (as every walk)
console.log(await ph.adb("shell locksettings set-pin 1357"));
await until("the first screen didn't come", () => visible(p().getByRole("link", { name: "Bring your key" })), 180);
await p().getByRole("link", { name: "Bring your key" }).click();
await p().getByText("Use an existing key").click();
await p().getByLabel("Your recovery key").fill(nsec);
await p().getByRole("button", { name: "Use this key" }).click();
await until("the key wasn't kept", () => visible(p().getByRole("button", { name: "Sign in with your key" })), 60);
await p().getByLabel("Your Parachute's address").fill(hub);
await p().getByRole("radio", { name: "Mine" }).check();
await p().getByRole("button", { name: "Sign in with your key" }).click();
for (let i = 0; i < 90; i++) {
  await wait(1000);
  if (onHub()) { const ok = p().getByRole("button", { name: "Approve" }); if (await visible(ok)) await ok.click(); continue; }
  const cont = p().getByRole("button", { name: "Continue" });
  if (await visible(cont)) { await cont.click(); continue; }
  if (await visible(p().locator("nav[aria-label=Bar]")) && !p().url().includes("/oauth/")) break;
}
await until("not signed in", () => visible(p().locator("nav[aria-label=Bar]")), 60);
say("signed in");

// 2. Capture, then Say it: the sheet records at once
const list = p().frameLocator("iframe.app-frame").getByRole("list", { name: "From Parachute" });
if (!(await visible(list as never))) await p().locator("nav[aria-label=Bar]").getByRole("link", { name: "Applets" }).click();
await until("the list of applets didn't show", () => visible(list as never), 30);
await list.getByRole("link", { name: /^Capture\b/ }).first().click();
const sayIt = applet().getByRole("button", { name: "Say it: record a voice note" });
await until("Capture didn't open", async () => { const allow = p().getByRole("button", { name: "Allow" }); if (await visible(allow)) await allow.click(); return visible(sayIt as never); }, 60);
await ph.shot("capture");
await sayIt.click();
// the first time, Android asks for the microphone, then for notifications
for (let i = 0; i < 20 && !/Recording/.test(await timer()); i++) { await tapSystem(/^(While using the app|Allow)$/i, 1); await wait(700); }
await until("the sheet didn't start recording", async () => /Recording/.test(await timer()), 30);
if (/\bof\b/.test(await timer())) await fail(`the sheet still says an at-most: ${await timer()}`);
await until("the time didn't run", async () => secondsOf(await timer()) >= 3, 30);
const svc = await sh("dumpsys activity services computer.parachute.app/.RecorderService");
say(`recording: ${await timer()}; the recorder service ${/isForeground=true/.test(svc) ? "is in the foreground" : "is NOT in the foreground"}`);
await ph.shot("recording");
await sh("cmd statusbar expand-notifications"); await wait(1500); await ph.shot("notification"); await sh("cmd statusbar collapse"); await wait(800);

// 3. the screen off, Doze forced, for MINUTES: the parts that are whole reach the note while it records
const before = secondsOf(await timer());
const t0 = Date.now();
await sh("dumpsys battery unplug");
await sh("input keyevent KEYCODE_SLEEP");
await wait(3000);
say(`screen off: ${(await sh("dumpsys power | grep -E 'mWakefulness=|Display Power: state'")).replace(/\s+/g, " ").trim()}`);
say(`doze: ${(await sh("dumpsys deviceidle enable")).trim().split("\n").join("; ")}; ${(await sh("dumpsys deviceidle force-idle")).trim()}`);
const every = Math.max(30, Math.min(120, MINUTES * 6));
/** The app's main process (the screens, the sheet, the applet's page) as Android holds it: its state, and frozen or not
 *  (the cached-apps freezer). The recorder itself is another process (:recorder). */
const mainProc = async () => (await sh(`dumpsys activity processes ${PKG} | grep -E 'ProcessRecord\\{|mCurProcState|curProcState|mFrozen|isFrozen|frozen' | head -12`)).replace(/\s+/g, " ").trim().slice(0, 400);
let poll = 0, lastParts = -1;
for (let s = 0; s < MINUTES * 60; s += every) {
  await wait(Math.min(every, MINUTES * 60 - s) * 1000);
  const d = (await onDisk()).at(-1);
  const note = await theNote();
  const atts = note ? await attachments(note.id) : [];
  const parts = atts.filter((a) => a.metadata?.segment_index !== undefined).map((a) => Number(a.metadata?.segment_index)).sort((a, b) => a - b);
  const body = note?.content ?? "";
  if (parts.length !== lastParts || body) writeFileSync(join(out, "during", `${String(++poll).padStart(3, "0")}-${Math.round((Date.now() - t0) / 1000)}s.md`), body);
  lastParts = parts.length;
  say(`+${Math.round((Date.now() - t0) / 1000)} s off: on the phone ${d?.parts.length ?? 0} part(s), ${d?.parts.reduce((n, x) => n + x.bytes, 0) ?? 0} bytes; on the note ${note ? `${parts.length} part(s) [${parts.join(",")}], ${wordsIn(body)} words, ${(body.match(PLACE) ?? []).length} waiting` : "none yet"}; idle ${(await sh("dumpsys deviceidle get deep")).trim()}; procs: ${await mainProc()}`);
}
await sh("dumpsys deviceidle unforce"); await sh("dumpsys battery reset");
await unlock();
const elapsed = (Date.now() - t0) / 1000;
await until("the sheet isn't there with the screen on again", () => visible(sheet()), 30);
say(`screen on after ${Math.round(elapsed)} s: the sheet says ${await timer()} at once (it said ${before} s before); procs: ${await mainProc()}`);
// how long the sheet takes to catch up with the recorder, if it was held while the screen was off
const on = Date.now();
for (let i = 0; i < 60 && Math.abs(secondsOf(await timer()) - before - (Date.now() - t0) / 1000) > 8; i++) await wait(1000);
const after = secondsOf(await timer()) - Math.round((Date.now() - on) / 1000);
say(`the sheet says ${await timer()} ${Math.round((Date.now() - on) / 1000)} s after the screen came on`);
if (Math.abs(after - before - elapsed) > 8) await fail(`with the screen off for ${Math.round(elapsed)} s it gained ${after - before} s`);

// 4. before Stop: the note is there, parts on it, words in it. What reached the note with the screen off is in the polls
// above; here, how long the parts whole on the phone take to reach it once the screen is on (none, if they went while off)
const whole = ((await onDisk()).at(-1)?.parts.length ?? 1) - 1;
const seen = Date.now();
const noteParts = async () => { const n = await theNote(); return n ? (await attachments(n.id)).filter((a) => a.metadata?.segment_index !== undefined).length : 0; };
for (let i = 0; i < 90 && (await noteParts()) < whole; i++) await wait(1000);
say(`${whole} part(s) whole on the phone; on the note ${await noteParts()}, ${Math.round((Date.now() - seen) / 1000)} s after the sheet caught up`);
const mid = await theNote();
if (!mid && MINUTES >= 11) await fail("no note while it recorded");
const midAtts = mid ? await attachments(mid.id) : [];
const midParts = midAtts.filter((a) => a.metadata?.segment_index !== undefined).length;
const midWords = wordsIn(mid?.content ?? "");
writeFileSync(join(out, "before-send.md"), mid?.content ?? "");
writeFileSync(join(out, "before-send-attachments.json"), JSON.stringify(midAtts, null, 1));
say(`before Stop: ${mid ? `${mid.path}: ${midParts} part(s) on the note, ${midWords} words written` : "no note yet (one part: it goes at Send)"}; the sheet says "${(await sheet().innerText()).replace(/\s+/g, " ").slice(0, 160)}"`);
if (MINUTES >= 11 && midParts < whole) await fail(`${midParts} of the ${whole} whole part(s) reached the note while it recorded`);
if (MINUTES >= 11 && process.env.RECORDER_VOICE && midWords === 0) say("NOTE: no words yet before Stop (the transcriber is slower than the parts)");
if (midParts > 0 && await visible(sheet().getByRole("button", { name: "Cancel" }))) say("NOTE: Cancel is still offered though words are going");
await ph.shot("words-while-recording");
// the note itself, as the person would see it, is shown after Send (opening it now would take the sheet's screen)

// 5. Send: the last part goes, then the whole recording as one file
const said = await timer();
await sheet().getByRole("button", { name: "Send", exact: true }).click();
await until("the sheet didn't close after Send", async () => !(await visible(sheet())), 180);
say(`sent at ${said}`);
await ph.shot("sent");
// (a one-part recording's note is made only now, by the applet, after the sheet closed)
await until("no note after Send", async () => (await theNote()) !== null, 60);
const note = (await theNote())!;
const oneFile = async () => (await attachments(note.id)).filter((a) => a.metadata?.segment_index === undefined);
await until("the one file didn't reach the note", async () => (await oneFile()).length === 1, 300);
const [file] = await oneFile();
say(`the one file: ${file.path} ${file.mimeType}; transcribe ${String(file.metadata?.transcribe_status ?? "not asked")}`);

// 6. the words of every part, then the parts come off: one attachment, one transcript
const deadline = Date.now() + WORDS_MINUTES * 60_000;
let atts = await attachments(note.id), body = "";
for (;;) {
  atts = await attachments(note.id);
  body = (((await api(hubState(), "GET", `notes/${note.id}?include_content=true`)) as Note).content) ?? "";
  // done: one attachment, and no place still waiting for its words
  if ((atts.length === 1 && !(body.match(PLACE) ?? []).some((m) => /pending/.test(m))) || Date.now() > deadline) break;
  await wait(15_000);
}
writeFileSync(join(out, "note-after.md"), body);
writeFileSync(join(out, "attachments-after.json"), JSON.stringify(atts, null, 1));
say(`the note now: ${atts.length} attachment(s) ${JSON.stringify(atts.map((a) => ({ path: a.path, part: a.metadata?.segment_index })))}; ${wordsIn(body)} words, ${(body.match(PLACE) ?? []).length} places waiting or unavailable; ${body.split("\n").filter((l) => l.trim()).length} paragraph(s)`);
// the one file off the hub, for ffprobe: as long as the sheet said at Send
const r = await fetch(`${hubState().origin}/vault/${VAULT}/api/storage/${file.path}`, { headers: { authorization: `Bearer ${hubState().token}` } });
if (!r.ok) await fail(`the one file couldn't be fetched from the hub: ${r.status}`);
const ogg = join(out, "the-one-file.ogg");
writeFileSync(ogg, new Uint8Array(await r.arrayBuffer()));
let seconds = NaN;
try {
  const probe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_name,sample_rate", "-of", "json", ogg], { encoding: "utf8" });
  writeFileSync(join(out, "ffprobe.json"), probe);
  seconds = Number(JSON.parse(probe).format?.duration);
  // (ffmpeg says a decode error on stderr, and still exits 0)
  const dec = spawnSync("ffmpeg", ["-v", "error", "-i", ogg, "-f", "null", "-"], { encoding: "utf8" });
  if (dec.error || dec.status !== 0) await fail(`ffmpeg couldn't read the one file: ${dec.error?.message ?? dec.stderr?.slice(0, 200)}`);
  const errors = dec.stderr ?? "";
  say(`ffprobe: ${seconds.toFixed(1)} s (the sheet said ${secondsOf(said)} s); decode errors: ${errors.trim() ? errors.trim().split("\n").length : 0}`);
  if (errors.trim()) { writeFileSync(join(out, "decode-errors.txt"), errors); await fail(`the one file has decode errors: ${errors.trim().split("\n")[0]}`); }
} catch (e) { await fail(`ffprobe couldn't read the one file: ${String((e as Error).message).slice(0, 200)}`); }
const onPhone = await onDisk();
say(`status asks let go unanswered (and asked again): ${unanswered()}`);
say(`left on the phone: ${onPhone.length} recording(s) ${JSON.stringify(onPhone.map((x) => x.parts.length))}`);
if (!(Math.abs(seconds - secondsOf(said)) <= 3)) await fail(`the one file is ${seconds} s; the sheet said ${secondsOf(said)} s`);
if (WORDS_MINUTES > 0 && atts.length !== 1) await fail(`${atts.length} attachments on the note after ${WORDS_MINUTES} min, not one`);
if (WORDS_MINUTES > 0 && process.env.RECORDER_VOICE && ((body.match(PLACE) ?? []).length || wordsIn(body) === 0)) await fail(`after ${WORDS_MINUTES} min the note still waits or has no words: ${body.slice(0, 200)}`);

// 7. the note as the person sees it: Capture lists it; a tap opens it with its words
try {
  const captured = applet().getByRole("region", { name: "Captured" });
  await captured.getByRole("button").first().waitFor({ timeout: 60_000 });
  await ph.shot("captured");
  await captured.getByRole("button").first().click();
  await wait(6000);
  await ph.shot("note-with-words");
} catch (e) { await fail(`Capture doesn't list the note, or it didn't open: ${String((e as Error)?.message ?? e).split("\n")[0].slice(0, 160)}`); }
say("WALK OK");
process.exit(0);
