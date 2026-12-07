// The long recorder on the phone (T-476, docs/design/RECORDER.md; Aaron, 12-01: "a really good voice recorder … record
// in the background … doesnt lead to things being dropped"). A person signs in, opens Capture's long recording and records with the
// screen off; a call takes the microphone; the app is swiped away and it goes on; the recorder's own process is killed
// mid-recording and what it heard is there; the storage fills; then it goes to their vault part by part. Each claim is
// checked against the files the service wrote (pulled off the phone into the folder, for ffprobe) and the hub, not
// against what the screen says.
//   scripts/android-drive.sh <debug.apk> recorder <folder>
// RECORDER_MINUTES: how long the screen-off recording runs (default 2; the proof run uses 90).
// RECORDER_WORDS_MINUTES: how long to wait at the end for the hub to write every part's words (a hub with a transcriber).
// RECORDER_STAGES: which of pause,screenoff,call,swipe,kill,storage,send to walk (default: all).
// RECORDER_VOICE: a 16-bit mono 48 kHz PCM file mixed into the microphone's sound by the debug build
// (RecorderService.kt TEST_VOICE): the test phone's microphone hears nothing, and a transcript needs words.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FrameLocator, Page } from "@playwright/test";
import { api, hubState } from "../hub";
import { phone, wait } from "./phone";

const PKG = "computer.parachute.app";
const MINUTES = Number(process.env.RECORDER_MINUTES ?? 2);
const WORDS_MINUTES = Number(process.env.RECORDER_WORDS_MINUTES ?? 0);
const STAGES = new Set((process.env.RECORDER_STAGES ?? "pause,screenoff,call,swipe,kill,storage,send").split(",").filter(Boolean));
const out = process.env.DRIVE_OUT ?? "android-drive";
const ph = await phone(process.argv[2]);
const { hub, nsec } = ph.world;
const log: string[] = [];
const say = (line: string) => { const l = `${new Date().toISOString().slice(11, 19)} ${line}`; console.log(l); log.push(l); writeFileSync(join(out, "walk.log"), `${log.join("\n")}\n`); };
const fail = async (why: string): Promise<never> => { await ph.shot("stopped").catch(() => {}); say(`FAILED: ${why}`); process.exit(1); };
const visible = (l: ReturnType<Page["locator"]>) => l.first().isVisible().catch(() => false);
async function until(why: string, test: () => Promise<boolean>, s = 60) {
  for (let i = 0; i < s; i++) { if (await test().catch(() => false)) return; await wait(1000); }
  await fail(why);
}
const p = () => ph.page();
const applet = (): FrameLocator => p().frameLocator("iframe.applet-frame:visible");
const onHub = () => p().url().startsWith(hub);
const sh = (cmd: string) => ph.adb(`shell ${JSON.stringify(cmd)}`);

/** Android's own screens (a permission question): a tap on the button that says `text`, found in the screen's layout. */
async function tapSystem(text: RegExp, tries = 10): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    const xml = await sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml");
    for (const m of xml.matchAll(/<node [^>]*>/g)) {
      // a button says what it is in its text, or (an icon, a notification's action on some phones) its description
      const t = /\btext="([^"]*)"/.exec(m[0])?.[1] || /\bcontent-desc="([^"]*)"/.exec(m[0])?.[1] || "";
      const b = /\bbounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(m[0]);
      if (b && text.test(t)) { await sh(`input tap ${(Number(b[1]) + Number(b[3])) >> 1} ${(Number(b[2]) + Number(b[4])) >> 1}`); return true; }
    }
    await wait(700);
  }
  return false;
}
/** The recordings folder as the service left it: each recording's parts and sizes, and its meta.json; oldest first. */
async function onDisk(): Promise<{ id: string; meta: Record<string, unknown> | null; parts: { name: string; bytes: number }[] }[]> {
  const ls = await sh(`run-as ${PKG} ls -lR files/recordings`);
  const recs: { id: string; meta: Record<string, unknown> | null; parts: { name: string; bytes: number }[] }[] = [];
  for (const block of ls.split(/\n(?=files\/recordings\/)/)) {
    const id = /^files\/recordings\/(r[a-z0-9]+):/m.exec(block)?.[1];
    if (!id) continue;
    const parts = [...block.matchAll(/\s(\d+)\s+\d{4}-\d\d-\d\d \d\d:\d\d\s+(\d{3}\.ogg)/g)].map((m) => ({ name: m[2], bytes: Number(m[1]) })).sort((a, b) => a.name.localeCompare(b.name));
    let meta: Record<string, unknown> | null = null;
    try { meta = JSON.parse(await sh(`run-as ${PKG} cat files/recordings/${id}/meta.json`)); } catch { /* none yet */ }
    recs.push({ id, meta, parts });
  }
  return recs.sort((a, b) => a.id.localeCompare(b.id));
}
/** One recording's files off the phone, into <folder>/files/<label>/, for ffprobe. */
async function pull(id: string, label: string) {
  const { mkdirSync } = await import("node:fs");
  const dir = join(out, "files", label);
  mkdirSync(dir, { recursive: true });
  const rec = (await onDisk()).find((r) => r.id === id);
  for (const part of rec?.parts ?? []) {
    const b64 = await sh(`run-as ${PKG} base64 files/recordings/${id}/${part.name}`);
    writeFileSync(join(dir, part.name), Buffer.from(b64.replace(/\s+/g, ""), "base64"));
  }
  if (rec?.meta) writeFileSync(join(dir, "meta.json"), JSON.stringify(rec.meta, null, 1));
  say(`pulled ${rec?.parts.length ?? 0} part(s) of ${id} to ${dir}`);
}
const service = async () => { const s = await sh("dumpsys activity services computer.parachute.app/.RecorderService"); return { running: /ServiceRecord/.test(s), foreground: /isForeground=true/.test(s), microphone: /types=0x0*80\b|foregroundServiceType=0x0*80|microphone/i.test(s), raw: s }; };
const timer = async () => (await applet().getByRole("timer").first().innerText().catch(() => "")).trim();
const secondsOf = (clock: string) => clock.split(":").map(Number).reduce((a, n) => a * 60 + n, 0);
const unlock = async () => { await sh("input keyevent KEYCODE_WAKEUP"); await wait(800); await sh("wm dismiss-keyguard"); await wait(800); await sh("input text 1357"); await sh("input keyevent KEYCODE_ENTER"); await wait(1500); };
/** The list of every applet: where a first sign-in lands, else the bar's Applets. */
const toApplets = async () => {
  const list = p().frameLocator("iframe.app-frame").getByRole("list", { name: "From Parachute" });
  if (!(await visible(list as never))) await p().locator("nav[aria-label=Bar]").getByRole("link", { name: "Applets" }).click();
  await until("the list of applets didn't show", () => visible(list as never), 30);
};
const openRecorder = async () => {
  await p().frameLocator("iframe.app-frame").getByRole("list", { name: "From Parachute" }).getByRole("link", { name: /^Capture\b/ }).first().click();
  // (Capture's long recording: Parachute's own Recorder until T-582)
  await until("Capture didn't open", () => visible(applet().getByRole("heading", { level: 1, name: "Capture" }) as never), 60);
};
const record = async () => {
  await applet().getByRole("button", { name: /^Long recording/ }).click();
  // the first time, Android asks for the microphone, then for notifications
  for (let i = 0; i < 20 && !(await visible(applet().getByRole("timer") as never)); i++) {
    await tapSystem(/^(While using the app|Allow)$/i, 1);
    await wait(700);
  }
  await until("it didn't start recording", () => visible(applet().getByRole("timer") as never), 30);
};
const stop = async () => {
  await applet().getByRole("button", { name: "Stop", exact: true }).click();
  await until("Stop didn't open the recording", () => visible(applet().getByRole("dialog") as never), 30);
};
const closeDrawer = async () => { await p().keyboard.press("Escape"); await wait(800); };

say(`app at ${p().url()}; ${MINUTES} min with the screen off; stages ${[...STAGES].join(", ")}`);
for (const c of ph.browser.contexts()) { c.setDefaultTimeout(30_000); for (const pg of c.pages()) pg.setDefaultTimeout(30_000); }
setTimeout(() => { console.error("FAILED: the walk ran past its time"); process.exit(1); }, (MINUTES + WORDS_MINUTES + 45) * 60_000).unref();

// the debug build's test voice, where the service looks for it
if (process.env.RECORDER_VOICE && existsSync(process.env.RECORDER_VOICE)) {
  const { copyFileSync } = await import("node:fs");
  copyFileSync(process.env.RECORDER_VOICE, join(process.env.DRIVE_WORK!, "voice.pcm"));
  say(`voice: ${(await ph.adb("push /work/voice.pcm /data/local/tmp/voice.pcm")).trim().split("\n").pop()}`);
  await sh(`run-as ${PKG} mkdir -p files`); await sh(`run-as ${PKG} cp /data/local/tmp/voice.pcm files/test-voice.pcm`);
  say(`voice in place: ${(await sh(`run-as ${PKG} ls -l files/test-voice.pcm`)).trim()}`);
}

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

// 2. Capture's long recording: one tap records
await toApplets();
await openRecorder();
await wait(600);
await ph.shot("recorder");
await record();
await until("the time didn't run", async () => secondsOf(await timer()) >= 3, 30);
const svc = await service();
if (!svc.running || !svc.foreground) await fail(`no foreground service while recording: ${svc.raw.slice(0, 400)}`);
say(`recording; the service is in the foreground${svc.microphone ? ", microphone type" : ""}`);
const note = await sh("dumpsys notification --noredact | grep -A3 'pkg=computer.parachute.app' | grep -iE 'recording|tickerText|android.title' | head -5");
say(`notification: ${note.replace(/\s+/g, " ").trim().slice(0, 200)}`);
if (!(await visible(p().locator(".recording-line")))) await fail("the app's own line doesn't say it is recording");
await ph.shot("recording");
// the phone's own notification, pulled down
await sh("cmd statusbar expand-notifications"); await wait(1500); await ph.shot("notification"); await sh("cmd statusbar collapse"); await wait(800);

// Pause holds the time and lets the microphone go; Resume goes on in the same recording (in the app, then from the
// phone's own notification, which reaches the service with no app in between)
if (STAGES.has("pause")) {
  await applet().getByRole("button", { name: "Pause", exact: true }).click();
  await until("Pause didn't pause", () => visible(applet().getByText("Paused. Resume goes on in the same recording.") as never), 15);
  const at = secondsOf(await timer());
  await wait(4000);
  if (secondsOf(await timer()) !== at) await fail("the time ran on while paused");
  const mic = await sh("dumpsys audio | grep -c 'session:.*computer.parachute.app' ; cmd appops query-op --user 0 RECORD_AUDIO allow | grep -c parachute");
  say(`paused at ${at} s; on disk ${JSON.stringify((await onDisk()).at(-1)?.meta?.state)}; the service still in the foreground: ${(await service()).foreground} (${mic.replace(/\s+/g, " ").trim()})`);
  await ph.shot("paused");
  await applet().getByRole("button", { name: "Resume", exact: true }).click();
  await until("Resume didn't go on", async () => secondsOf(await timer()) >= at + 3, 30);
  // the same from the phone's notification: its buttons reach the service itself, with no app in between. The shade
  // can't be read while a clock runs in it (the layout reader waits for stillness), so the button is tapped where
  // this phone draws the newest notification's first action, and the screenshots show what was tapped
  const onNotice = async (name: string) => {
    await sh("cmd statusbar expand-notifications"); await wait(2000);
    await ph.shot(`notification-before-${name}`);
    await sh("input tap 218 725"); await wait(1200);
    await sh("cmd statusbar collapse"); await wait(1000);
  };
  await onNotice("pause");
  const fromNotice = await (async () => { for (let i = 0; i < 12; i++) { if (await visible(applet().getByText("Paused. Resume goes on in the same recording.") as never)) return true; await wait(1000); } return false; })();
  if (fromNotice) {
    await ph.shot("paused-from-the-notification");
    await onNotice("resume");
    const t = secondsOf(await timer());
    await until("the notification's Resume didn't go on", async () => secondsOf(await timer()) >= t + 3, 30);
  } else say("NOTE: the tap didn't land on the notification's Pause on this phone's shade: its buttons were not exercised here");
  say(`resumed in the app${fromNotice ? " and from the notification's own buttons" : ""}; now ${await timer()}`);
}

// 3. the screen off, the phone idle (Doze forced), for MINUTES: it goes on, and the file grows on disk meanwhile
if (STAGES.has("screenoff")) {
  const before = secondsOf(await timer());
  const t0 = Date.now();
  await sh("dumpsys battery unplug");
  await sh("input keyevent KEYCODE_SLEEP");
  await wait(3000);
  say(`screen off: ${(await sh("dumpsys power | grep -E 'mWakefulness=|Display Power: state'")).replace(/\s+/g, " ").trim()}`);
  say(`doze: ${(await sh("dumpsys deviceidle enable")).trim().split("\n").join("; ")}; ${(await sh("dumpsys deviceidle force-idle")).trim()}`);
  const every = Math.max(30, Math.min(300, MINUTES * 6));
  for (let s = 0; s < MINUTES * 60; s += every) {
    await wait(Math.min(every, MINUTES * 60 - s) * 1000);
    const d = (await onDisk()).at(-1);
    say(`+${Math.round((Date.now() - t0) / 1000)} s off: ${d?.parts.length ?? 0} part(s), ${d?.parts.reduce((n, x) => n + x.bytes, 0) ?? 0} bytes; idle ${(await sh("dumpsys deviceidle get deep")).trim()}; awake ${(await sh("dumpsys power | grep -c 'parachute:recorder'")).trim()}`);
  }
  await sh("dumpsys deviceidle unforce"); await sh("dumpsys battery reset");
  await unlock();
  const elapsed = (Date.now() - t0) / 1000;
  await until("the app didn't come back", async () => secondsOf(await timer()) > 0, 30);
  const after = secondsOf(await timer());
  say(`screen on after ${Math.round(elapsed)} s: the recording says ${await timer()} (it said ${before} s before)`);
  // it recorded the whole time: what it gained is the time that passed, within a few seconds
  if (Math.abs(after - before - elapsed) > 8) await fail(`with the screen off for ${Math.round(elapsed)} s it gained ${after - before} s`);
  await ph.shot("after-screen-off");
}

// 4. a call: Android gives the call the microphone; the recording waits and goes on by itself, the gap noted
if (STAGES.has("call")) {
  const before = secondsOf(await timer());
  say(`call: ${(await sh("am start -a android.intent.action.CALL -d tel:6505550101")).replace(/\s+/g, " ").trim().slice(0, 120)}`);
  await wait(9000);
  const mode = (await sh("dumpsys audio | grep -m1 -iE 'mode ?[:=]|MODE_'")).trim();
  const held = await visible(applet().getByText("A call has the microphone") as never) || /Waiting for the microphone/.test(await p().locator(".recording-line").innerText().catch(() => ""));
  say(`in the call: audio ${mode}; the recorder ${held ? "is waiting" : "was not silenced"}; time ${await timer()}`);
  await ph.shot("during-call");
  await sh("input keyevent KEYCODE_ENDCALL");
  await wait(6000);
  say(`the call ended: audio ${(await sh("dumpsys audio | grep -m1 mAudioModeOwner")).trim() || "mode normal"}`);
  await sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
  await wait(3000);
  // it goes on by itself: at once where the phone gives the microphone back, after a few seconds where the phone's
  // audio went away under it and the service opens the microphone again
  const t1 = secondsOf(await timer());
  await until("the recording didn't go on after the call", async () => secondsOf(await timer()) >= t1 + 5, 60);
  const mid = (await onDisk()).at(-1);
  say(`after the call: it went on from ${t1} s (before the call: ${before} s); gaps ${JSON.stringify(mid?.meta?.gaps ?? [])}`);
  if (!held) say("NOTE: this phone's call did not silence the microphone, so the pause for a call was not exercised here");
  await ph.shot("after-call");
}

// the app swiped away from the recent apps while it records (its process ends: Tauri exits with its screen): the
// recording goes on in the recorder's own process, and the app opened again finds it
if (STAGES.has("swipe")) {
  const before = (await onDisk()).at(-1)!.parts.reduce((n, x) => n + x.bytes, 0);
  const task = /taskId=(\d+)[^\n]*computer\.parachute\.app/.exec(await sh("am stack list"))?.[1] ?? /Task id #(\d+)/.exec(await sh(`dumpsys activity activities | grep -B2 -m1 ${PKG}`))?.[1];
  say(`swiped away (task ${task}): ${(await sh(`am stack remove ${task}`)).trim() || "removed"}`);
  await wait(8000);
  await ph.shot("swiped-away");
  const svc2 = await service();
  const after = (await onDisk()).at(-1)!.parts.reduce((n, x) => n + x.bytes, 0);
  say(`with no screen: the service ${svc2.running && svc2.foreground ? "is still in the foreground" : "is gone"}; on disk ${before} -> ${after} bytes; app process ${(await sh(`pidof ${PKG}`)).trim() || "gone"}, recorder process ${(await sh(`pidof ${PKG}:recorder`)).trim() || "gone"}`);
  if (!svc2.running || after <= before) await fail("swiping the app away ended the recording");
  await sh(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
  await wait(4000);
  await ph.reconnect();
  for (const c of ph.browser.contexts()) { c.setDefaultTimeout(30_000); for (const pg of c.pages()) pg.setDefaultTimeout(30_000); }
  // the app's own line says it is recording, on whatever screen it opened
  await until("the app opened again doesn't say it is recording", () => visible(p().locator(".recording-line")), 90);
  await ph.shot("opened-again-still-recording");
  await toApplets();
  await openRecorder();
  await until("Capture doesn't show the recording going", async () => secondsOf(await timer()) > 0, 30);
  const t1 = secondsOf(await timer()); await wait(4000);
  if (secondsOf(await timer()) <= t1) await fail("the recording found again isn't going on");
  say(`opened again: Capture shows it going, ${await timer()}`);
}

// 5. Stop: the recording is kept, named, and its files are whole
await stop();
await wait(800);
await ph.shot("stopped-open");
const first = (await onDisk()).at(-1)!;
say(`kept ${first.id}: ${JSON.stringify(first.meta)}; files ${JSON.stringify(first.parts)}`);
if (first.meta?.state !== "done" || !first.parts.length) await fail("Stop left no finished recording on disk");
await pull(first.id, "first");

// 6. sent to the vault, part by part; the hub is asked to transcribe each
let sentNote: string | null = null;
if (STAGES.has("send")) {
  const dialog = applet().getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name" }).fill("Bee course");
  await dialog.getByRole("button", { name: "Send to your vault" }).click();
  await until("it wasn't sent", () => visible(dialog.getByRole("button", { name: "Open its note" }) as never), 120 + Number(first.meta?.parts ?? 1) * 60);
  await ph.shot("sent");
  const h = hubState();
  const notes = (await api(h, "GET", "notes?path_prefix=Recordings%2F&include_content=true&include_metadata=true")) as { id: string; path: string; content?: string; tags?: string[] }[];
  if (notes.length !== 1) await fail(`the vault holds ${notes.length} notes under Recordings/`);
  sentNote = notes[0].id;
  const atts = (await api(h, "GET", `notes/${notes[0].id}/attachments`)) as { path: string; mimeType: string; metadata?: Record<string, unknown> }[];
  say(`in the vault: ${notes[0].path} tags ${JSON.stringify(notes[0].tags)}; ${atts.length} attachment(s): ${JSON.stringify(atts.map((a) => ({ path: a.path, type: a.mimeType, part: a.metadata?.segment_index, transcribe: a.metadata?.transcribe_status })))}`);
  if (atts.length !== Number(first.meta?.parts)) await fail(`${atts.length} attachments for ${first.meta?.parts} parts`);
  if (atts.some((_a, i) => !atts.find((x) => x.metadata?.segment_index === i))) await fail("the parts aren't numbered 0…n-1");
  writeFileSync(join(out, "vault-note.json"), JSON.stringify({ note: notes[0], attachments: atts }, null, 1));
}
await closeDrawer();

// 7. the recorder's own process killed mid-recording (as Android does to a process under memory pressure): the app
// says so by itself, and the recording is there, whole up to its last second
if (STAGES.has("kill")) {
  await record();
  await until("the second recording didn't run", async () => secondsOf(await timer()) >= 20, 60);
  const at = secondsOf(await timer());
  const pid = (await sh(`pidof ${PKG}:recorder`)).trim();
  if (!pid) await fail("the recorder has no process of its own");
  // (killed as the app's own user: no root, so the walk's link to the phone stays as it is)
  say(`kill -9 ${pid} (${PKG}:recorder) at ${at} s: ${(await sh(`run-as ${PKG} kill -9 ${pid}`)).trim() || "killed"}`);
  await wait(2000);
  const dead = (await onDisk()).at(-1)!;
  say(`after the kill, on disk: ${JSON.stringify(dead.meta)} ${JSON.stringify(dead.parts)}; recorder process ${(await sh(`pidof ${PKG}:recorder`)).trim() || "gone"}; app process ${(await sh(`pidof ${PKG}`)).trim() || "gone"}`);
  await pull(dead.id, "killed-raw");
  // the app is still here: its line goes, and Capture lists what was heard as recovered
  await until("the recording isn't listed as recovered", () => visible(applet().getByText("Recovered: it was cut off while recording") as never), 60);
  if (await visible(p().locator(".recording-line button"))) await fail("the app still says it is recording");
  const rec = (await onDisk()).find((r) => r.id === dead.id)!;
  say(`recovered: ${JSON.stringify(rec.meta)} ${JSON.stringify(rec.parts)}`);
  if (rec.meta?.stopped !== "recovered" || rec.meta?.state !== "done") await fail("it isn't marked recovered");
  if (Math.abs(Number(rec.meta?.seconds) - at) > 6) await fail(`killed at ${at} s, recovered ${rec.meta?.seconds} s`);
  await pull(rec.id, "recovered");
  await wait(1000);
  await ph.shot("recovered");
}

// 8. the storage fills while it records: it stops by itself and keeps what it has; with no room it doesn't start
if (STAGES.has("storage")) {
  await record();
  await until("the third recording didn't run", async () => secondsOf(await timer()) >= 10, 60);
  // (kilobytes free on the phone's own storage: the fourth column of df's last line)
  const free = Number((await sh("df -k /data")).trim().split("\n").pop()!.trim().split(/\s+/)[3]);
  // all but about 8 MB of what is free, in one file
  say(`free ${Math.round(free / 1024)} MB; filling: ${(await sh(`fallocate -l ${Math.max(1, free - 8 * 1024)}K /data/local/tmp/fill.bin`)).trim()} ${(await sh("df -k /data")).trim().split("\n").pop()!.replace(/\s+/g, " ")}`);
  await until("it didn't stop when the storage filled", async () => !(await service()).running, 40);
  const full = (await onDisk()).at(-1)!;
  say(`stopped by itself: ${JSON.stringify(full.meta)} ${JSON.stringify(full.parts)}`);
  if (full.meta?.stopped !== "storage" || full.meta?.state !== "done") await fail("it isn't kept as stopped for storage");
  await pull(full.id, "storage");
  await wait(1500);
  await ph.shot("storage-stopped");
  await sh("cmd statusbar expand-notifications"); await wait(1500); await ph.shot("storage-notification"); await sh("cmd statusbar collapse"); await wait(800);
  // and with no room, Record says so and starts nothing
  const n = (await onDisk()).length;
  await applet().getByRole("button", { name: /^Long recording/ }).click().catch(() => {});
  await wait(4000);
  await ph.shot("storage-refused");
  if ((await service()).running || (await onDisk()).length !== n) await fail("it started with no room");
  say(`with no room: ${(await p().locator(".pa-toast, [role=status], [role=alert]").allInnerTexts().catch(() => [])).join(" | ").slice(0, 200)}`);
  await sh("rm -f /data/local/tmp/fill.bin");
}

if (sentNote) {
  // what the hub wrote into the note (a hub with a transcriber: each part's words in its place; without: its own
  // marker). RECORDER_WORDS_MINUTES: how long to wait for the words of every part
  const read = async () => ((await api(hubState(), "GET", `notes/${sentNote}?include_content=true`)) as { content?: string }).content ?? "";
  let body = await read();
  for (let i = 0; i < WORDS_MINUTES * 4 && /_Transcript pending/.test(body); i++) { await wait(15_000); body = await read(); }
  writeFileSync(join(out, "vault-note-after.md"), body);
  const atts = (await api(hubState(), "GET", `notes/${sentNote}/attachments`)) as { path: string; metadata?: Record<string, unknown> }[];
  writeFileSync(join(out, "vault-attachments-after.json"), JSON.stringify(atts, null, 1));
  // the parts as the vault holds them, for ffprobe
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(out, "files", "vault"), { recursive: true });
  for (const a of atts) {
    const r = await fetch(`${hubState().origin}/vault/kitchen/api/storage/${a.path}`, { headers: { authorization: `Bearer ${hubState().token}` } });
    writeFileSync(join(out, "files", "vault", `part-${String(a.metadata?.segment_index).padStart(2, "0")}.ogg`), new Uint8Array(await r.arrayBuffer()));
  }
  say(`the note now: ${body.split(/\s+/).length} words; parts still waiting ${(body.match(/_Transcript pending/g) ?? []).length}, unavailable ${(body.match(/_Transcription unavailable/g) ?? []).length}; ${JSON.stringify(body.slice(0, 240))}`);
}
// two more screens for the walkthrough, never a reason to fail: the note with its words, and Capture among the applets
try {
  if (sentNote) {
    await applet().getByRole("button", { name: /Bee course/ }).first().click();
    await applet().getByRole("dialog").getByRole("button", { name: "Open its note" }).click();
    await wait(6000);
    await ph.shot("note-with-words");
    await p().goBack().catch(() => {});
    await wait(1500);
  }
  await toApplets();
  await p().frameLocator("iframe.app-frame").getByRole("list", { name: "From Parachute" }).getByRole("link", { name: /^Capture\b/ }).first().scrollIntoViewIfNeeded();
  await wait(800);
  await ph.shot("among-the-applets");
} catch (e) { say(`(no extra screens: ${String((e as Error)?.message ?? e).split("\n")[0].slice(0, 160)})`); }
say("WALK OK");
process.exit(0);
