// Captures real Playwright screenshots (workbench-shots/) at 390x844 and 1440x900
// and records a ~50s captioned walkthrough video (workbench-walkthrough.mp4) against the built dist/.
// Uses Chromium CDP Page.startScreencast + system ffmpeg (no Playwright ffmpeg download needed).
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const ROOT = resolve(process.cwd());
const SHOTS_DIR = join(ROOT, "workbench-shots");
const VIDEO_TMP = join(ROOT, ".workbench-video-tmp");
const VIDEO_OUT = join(ROOT, "workbench-walkthrough.mp4");
const PORT = 4189;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitForServer(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch { /* retrying */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview server did not start within ${timeoutMs}ms`);
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, executablePath: "/usr/bin/chromium" });
  }
}

async function waitFonts(page) {
  // a dist/ built without VITE_WORKBENCH=1 serves the ordinary app at /workbench: fail rather than shoot it
  await page.waitForSelector('[data-testid="workbench-root"]', { timeout: 10_000 }).catch((cause) => {
    throw new Error("No workbench on the page: build with `VITE_WORKBENCH=1 npm run build` first", { cause });
  });
  await page.evaluate(async () => {
    if (document.fonts) await document.fonts.ready;
  });
  await page.waitForTimeout(180);
}

async function assertNoOverflow(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  if (scrollWidth > innerWidth) {
    throw new Error(`Horizontal overflow in ${label}: scrollWidth=${scrollWidth} > innerWidth=${innerWidth}`);
  }
}

function formatAssTime(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const h = Math.floor(clamped / 3_600_000);
  const m = Math.floor((clamped % 3_600_000) / 60_000);
  const s = Math.floor((clamped % 60_000) / 1000);
  const cs = Math.floor((clamped % 1000) / 10);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

async function main() {
  mkdirSync(SHOTS_DIR, { recursive: true });
  rmSync(VIDEO_TMP, { recursive: true, force: true });
  mkdirSync(VIDEO_TMP, { recursive: true });

  const server = spawn(join(ROOT, "node_modules/.bin/vite"), ["preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let browser;
  try {
    await waitForServer(`${BASE}/workbench`);
    browser = await launchBrowser();

    // ── 1. Desktop 1440x900 screenshots ──
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const dPage = await desktopCtx.newPage();

    const desktopShots = [
      ["desktop-1440-comms-split-light.png", "/workbench?screen=comms&view=split&frame=phone&mode=light&look=paper&accent=terracotta"],
      ["desktop-1440-comms-thread-split-light.png", "/workbench?screen=comms&view=split&frame=phone&mode=light&look=paper&accent=terracotta&open=1&thread=transcript"],
      ["desktop-1440-comms-thread-split-dark.png", "/workbench?screen=comms&view=split&frame=phone&mode=dark&look=paper&accent=terracotta&open=1&thread=transcript"],
      ["desktop-1440-comms-desktop-split-light.png", "/workbench?screen=comms&view=split&frame=desktop&mode=light&look=paper&accent=terracotta"],
      ["desktop-1440-vault-note-split-light.png", "/workbench?screen=vault&view=split&frame=phone&mode=light&look=paper&accent=terracotta&open=1"],
      ["desktop-1440-vault-note-split-daylight.png", "/workbench?screen=vault&view=split&frame=phone&mode=daylight&look=paper&accent=terracotta&open=1"],
      ["desktop-1440-vault-desktop-after-light.png", "/workbench?screen=vault&view=after&frame=desktop&mode=light&look=paper&accent=terracotta"],
      ["desktop-1440-settings-split-light.png", "/workbench?screen=settings&view=split&frame=phone&mode=light&look=paper&accent=terracotta"],
      ["desktop-1440-settings-desktop-after-dark.png", "/workbench?screen=settings&view=after&frame=desktop&mode=dark&look=ink&accent=slate"],
      ["desktop-1440-settings-split-daylight.png", "/workbench?screen=settings&view=split&frame=phone&mode=daylight&look=paper&accent=terracotta"],
    ];

    for (const [name, path] of desktopShots) {
      await dPage.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
      await waitFonts(dPage);
      await assertNoOverflow(dPage, name);
      await dPage.screenshot({ path: join(SHOTS_DIR, name), fullPage: false });
      console.log("shot:", name);
    }
    await desktopCtx.close();

    // ── 2. Phone 390x844 screenshots (verifying zero horizontal overflow) ──
    const phoneCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const pPage = await phoneCtx.newPage();

    const phoneShots = [
      ["phone-390-comms-before-light.png", "/workbench?screen=comms&view=before&frame=phone&mode=light&look=paper"],
      ["phone-390-comms-after-light.png", "/workbench?screen=comms&view=after&frame=phone&mode=light&look=paper&accent=terracotta"],
      ["phone-390-comms-thread-after-light.png", "/workbench?screen=comms&view=after&frame=phone&mode=light&look=paper&accent=terracotta&open=1&thread=transcript"],
      ["phone-390-vault-note-after-light.png", "/workbench?screen=vault&view=after&frame=phone&mode=light&look=paper&accent=terracotta&open=1"],
      ["phone-390-settings-after-light.png", "/workbench?screen=settings&view=after&frame=phone&mode=light&look=paper&accent=terracotta"],
      ["phone-390-settings-after-dark.png", "/workbench?screen=settings&view=after&frame=phone&mode=dark&look=ink&accent=slate"],
      ["phone-390-settings-after-daylight.png", "/workbench?screen=settings&view=after&frame=phone&mode=daylight&look=paper&accent=terracotta"],
    ];

    for (const [name, path] of phoneShots) {
      await pPage.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
      await waitFonts(pPage);
      await assertNoOverflow(pPage, name);
      await pPage.screenshot({ path: join(SHOTS_DIR, name), fullPage: false });
      console.log("shot:", name);
    }
    await phoneCtx.close();

    // ── 3. Record ~50s captioned walkthrough video at 1440x900 via CDP Screencast ──
    const videoCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const vPage = await videoCtx.newPage();
    await vPage.goto(`${BASE}/workbench?screen=comms&view=split&frame=phone&mode=light&look=paper&accent=terracotta`, { waitUntil: "networkidle" });
    await waitFonts(vPage);

    const cdp = await videoCtx.newCDPSession(vPage);
    const frames = [];
    let frameIdx = 0;

    // Capture an initial clean frame immediately
    const captureNow = async () => {
      const buf = await vPage.screenshot({ type: "png" });
      const file = join(VIDEO_TMP, `frame-${String(frameIdx++).padStart(5, "0")}.png`);
      writeFileSync(file, buf);
      frames.push({ file, at: Date.now() });
    };

    cdp.on("Page.screencastFrame", async (ev) => {
      const at = Date.now();
      try {
        await cdp.send("Page.screencastFrameAck", { sessionId: ev.sessionId });
      } catch { /* closed */ }
      const file = join(VIDEO_TMP, `frame-${String(frameIdx++).padStart(5, "0")}.png`);
      writeFileSync(file, Buffer.from(ev.data, "base64"));
      frames.push({ file, at });
    });

    await captureNow();
    const t0 = frames[0].at;
    await cdp.send("Page.startScreencast", {
      format: "png",
      maxWidth: 1440,
      maxHeight: 900,
      everyNthFrame: 1,
    });

    const cues = [];
    const cue = async (text, fn, holdMs = 3000) => {
      const start = Date.now() - t0;
      await fn();
      await captureNow();
      await vPage.waitForTimeout(holdMs);
      await captureNow();
      const end = Date.now() - t0;
      cues.push({ start, end, text });
    };

    const toolbar = vPage.locator(".wb-toolbar");
    const afterPane = vPage.locator(".wb-after");

    await cue(
      "Parachute /workbench — Before (today's kit) vs After (OKLCH design system) on Comms",
      async () => {},
      3200,
    );

    await cue(
      "Comms thread: single clean Header, indented text dividers, clean avatars & equal-width bottom bar",
      async () => {
        await afterPane.getByRole("button", { name: /Maya Chen/ }).click();
      },
      3200,
    );

    await cue(
      "Taste call: Editorial transcript (clean on paper + soft accent-fill) vs Classic tonal bubbles",
      async () => {
        await toolbar.getByRole("group", { name: "Taste call: Comms thread style" }).getByRole("button", { name: "Bubbles" }).click();
        await captureNow();
        await vPage.waitForTimeout(2200);
        await toolbar.getByRole("group", { name: "Taste call: Comms thread style" }).getByRole("button", { name: "Transcript" }).click();
      },
      2000,
    );

    await cue(
      "Taste call: 10px control radius vs Pill controls",
      async () => {
        await toolbar.getByRole("group", { name: "Taste call: control radius" }).getByRole("button", { name: "Pill" }).click();
        await captureNow();
        await vPage.waitForTimeout(1600);
        await toolbar.getByRole("group", { name: "Taste call: control radius" }).getByRole("button", { name: "10px" }).click();
      },
      1800,
    );

    await cue(
      "Vault list: compare all-sans row titles vs serif Vault titles",
      async () => {
        await toolbar.getByRole("group", { name: "Screen" }).getByRole("button", { name: "Vault" }).click();
        await captureNow();
        await vPage.waitForTimeout(1800);
        await toolbar.getByRole("group", { name: "Taste call: Vault row titles" }).getByRole("button", { name: "Serif" }).click();
        await captureNow();
        await vPage.waitForTimeout(1800);
        await toolbar.getByRole("group", { name: "Taste call: Vault row titles" }).getByRole("button", { name: "Sans" }).click();
      },
      1400,
    );

    await cue(
      "Vault Note Reading: Literata serif prose, headings, callout, code block & sticky Read/Edit",
      async () => {
        await afterPane.getByRole("button", { name: /Field Notes on Quiet Software/ }).click();
        await captureNow();
        await vPage.waitForTimeout(1600);
        await afterPane.locator(".wb-a-note-scroll").evaluate((el) => { el.scrollTop = 260; });
        await captureNow();
      },
      2400,
    );

    await cue(
      "Desktop 1440×900 layout: quiet sidebar + two-column Vault & Comms views",
      async () => {
        await toolbar.getByRole("group", { name: "Viewport frame" }).getByRole("button", { name: "Desktop 1440×900" }).click();
        await toolbar.getByRole("group", { name: "Compare view" }).getByRole("button", { name: "After" }).click();
        await captureNow();
        await vPage.waitForTimeout(2200);
        await toolbar.getByRole("group", { name: "Screen" }).getByRole("button", { name: "Comms" }).click();
      },
      2200,
    );

    await cue(
      "Settings → Look: six semantic dials replacing 32 style tokens, updating real kit parts live",
      async () => {
        await toolbar.getByRole("group", { name: "Viewport frame" }).getByRole("button", { name: "Phone 390×844" }).click();
        await toolbar.getByRole("group", { name: "Compare view" }).getByRole("button", { name: "Split" }).click();
        await toolbar.getByRole("group", { name: "Screen" }).getByRole("button", { name: "Settings → Look" }).click();
      },
      2800,
    );

    await cue(
      "Live OKLCH contrast-clamped Accent presets & Paper vs Ink surface ladder",
      async () => {
        await afterPane.getByRole("button", { name: "Slate" }).click();
        await captureNow();
        await vPage.waitForTimeout(1300);
        await afterPane.getByRole("button", { name: "Sage" }).click();
        await captureNow();
        await vPage.waitForTimeout(1300);
        await afterPane.getByRole("button", { name: "Plum" }).click();
        await captureNow();
        await vPage.waitForTimeout(1300);
        await afterPane.getByRole("radio", { name: "Ink" }).click();
        await captureNow();
        await vPage.waitForTimeout(1400);
        await afterPane.getByRole("radio", { name: "Paper" }).click();
        await afterPane.getByRole("button", { name: "Terracotta" }).click();
      },
      1400,
    );

    await cue(
      "Dark appearance: automatic WCAG AA >= 4.5:1 text & >= 3:1 control contrast",
      async () => {
        await afterPane.getByRole("radio", { name: "Dark" }).click();
      },
      2800,
    );

    await cue(
      "Daylight e-paper mode: fills collapse to 2px ink rules, inversion & 0ms motion via derive()",
      async () => {
        await afterPane.getByRole("switch").click();
        await captureNow();
        await vPage.waitForTimeout(2200);
        await toolbar.getByRole("group", { name: "Screen" }).getByRole("button", { name: "Comms" }).click();
      },
      2800,
    );

    await cdp.send("Page.stopScreencast");
    await videoCtx.close();

    // Build ffmpeg concat manifest from exact frame timestamps
    const endAt = Date.now();
    const manifestLines = [];
    for (let i = 0; i < frames.length; i++) {
      const nextAt = i + 1 < frames.length ? frames[i + 1].at : endAt;
      const durSec = Math.max(0.033, (nextAt - frames[i].at) / 1000);
      manifestLines.push(`file '${frames[i].file.replace(/'/g, "'\\''")}'`);
      manifestLines.push(`duration ${durSec.toFixed(4)}`);
    }
    // Concat demuxer requires repeating the final file
    if (frames.length > 0) {
      manifestLines.push(`file '${frames[frames.length - 1].file.replace(/'/g, "'\\''")}'`);
    }
    const concatPath = join(VIDEO_TMP, "frames.ffconcat");
    writeFileSync(concatPath, `ffconcat version 1.0\n${manifestLines.join("\n")}\n`, "utf8");

    const assPath = join(VIDEO_TMP, "captions.ass");
    const assHeader = [
      "[Script Info]",
      "ScriptType: v4.00+",
      "PlayResX: 1440",
      "PlayResY: 944",
      "",
      "[V4+ Styles]",
      "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
      "Style: Caption,Liberation Sans,20,&H00F2EFE8,&H000000FF,&H00000000,&H00141311,0,0,0,0,100,100,0,0,1,0,0,2,32,32,12,1",
      "",
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ].join("\n");
    const assEvents = cues
      .map((c) => `Dialogue: 0,${formatAssTime(c.start)},${formatAssTime(c.end)},Caption,,0,0,0,,${c.text}`)
      .join("\n");
    writeFileSync(assPath, `${assHeader}\n${assEvents}\n`, "utf8");

    const escapedAss = assPath.replace(/\\/g, "/").replace(/:/g, "\\:");
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", concatPath,
        "-vf", `fps=25,scale=1440:900:flags=lanczos,pad=1440:944:0:0:color=#141311,ass='${escapedAss}'`,
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-crf", "20",
        "-movflags", "+faststart",
        VIDEO_OUT,
      ],
      { stdio: "inherit" },
    );

    const probe = execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration,size", "-of", "default=noprint_wrappers=1", VIDEO_OUT],
      { encoding: "utf8" },
    );
    console.log("walkthrough video ready:", VIDEO_OUT, `(${frames.length} captured frames)`);
    console.log(probe.trim());
  } finally {
    if (browser) await browser.close();
    server.kill("SIGTERM");
    rmSync(VIDEO_TMP, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
