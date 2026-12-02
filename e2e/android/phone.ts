// The phone a walk drives (scripts/android-drive.sh): the app's WebView through its devtools, screenshots from the
// phone itself (the WebView's own can't see the system's screens: Android's file picker), and adb on the phone's side.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";

const work = process.env.DRIVE_WORK ?? "";
const out = process.env.DRIVE_OUT ?? "android-drive";
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Phone = { browser: Browser; page: () => Page; shot: (name: string) => Promise<string>; adb: (args: string) => Promise<string>; world: { hub: string; nsec: string };
  /** The app was started again (a new process, a new WebView): the devtools of the one running now. */
  reconnect: () => Promise<void> };

export async function phone(worldFile: string): Promise<Phone> {
  if (!work) throw new Error("run through scripts/android-drive.sh");
  mkdirSync(out, { recursive: true });
  let browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP}`);
  const page = () => { const ps = browser.contexts().flatMap((c) => c.pages()); return ps.find((p) => !p.url().startsWith("about:")) ?? ps[0]; };
  let n = 0;
  const adb = async (args: string) => {
    rmSync(join(work, "cmd.out"), { force: true });
    writeFileSync(join(work, "cmd"), `$ADB ${args}\n`);
    for (let i = 0; i < 240 && !existsSync(join(work, "cmd.out")); i++) await wait(250);
    const said = existsSync(join(work, "cmd.out")) ? readFileSync(join(work, "cmd.out"), "utf8") : "";
    console.log(`${new Date().toISOString().slice(11, 19)} adb ${args.slice(0, 60)}: ${said.length} bytes`);
    return said;
  };
  return {
    get browser() { return browser; }, page, adb,
    async reconnect() {
      await browser.close().catch(() => {});
      const local = Number(process.env.CDP) - 1;
      for (let i = 0; i < 60; i++) {
        const pid = (await adb("shell pidof computer.parachute.app")).trim();
        if (pid && (await adb("shell cat /proc/net/unix")).includes(`webview_devtools_remote_${pid}`)) {
          await adb(`forward --remove tcp:${local}`);
          await adb(`forward tcp:${local} localabstract:webview_devtools_remote_${pid}`);
          browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP}`);
          return;
        }
        await wait(1000);
      }
      throw new Error("the app's WebView didn't come back");
    },
    world: JSON.parse(readFileSync(worldFile, "utf8")) as { hub: string; nsec: string },
    async shot(name) {
      rmSync(join(work, "shot.png"), { force: true });
      writeFileSync(join(work, "shot"), "");
      for (let i = 0; i < 80 && !existsSync(join(work, "shot.png")); i++) await wait(250);
      const file = join(out, `${String(++n).padStart(2, "0")}-${name}.png`);
      writeFileSync(file, readFileSync(join(work, "shot.png")));
      console.log("shot", file);
      return file;
    },
  };
}
