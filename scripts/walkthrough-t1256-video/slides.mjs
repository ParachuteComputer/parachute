// Render the walkthrough's 1920x1080 slides from the repo's real screenshots, in Chromium.
// usage: node slides.mjs <repo> <work>/slides   (then speak.py <work>, then assemble.py <work> <out.mp4>)
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
const [repo, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const require = createRequire(repo + "/package.json");
const { chromium } = require("@playwright/test");

const W = (p) => pathToFileURL(`${repo}/walkthrough/${p}`).href;
const F = (p) => pathToFileURL(`${repo}/src/theme/fonts/${p}`).href;

// h: the screen box height; a tall phone shot is cropped from its top
const SLIDES = [
  { id: "00-title", cover: true },
  { id: "01-beta", kicker: "Friends beta fixes", title: "The open note stays visible in Daylight; the guide link is a full tap",
    shots: [{ src: "friends-beta-p0/01-vault-selected-daylight.png", w: 1440, h: 900, note: "Daylight · selected row" }, { src: "friends-beta-p0/03-empty-vault-guide-link.png", w: 390, h: 844, note: "Phone · empty vault" }] },
  { id: "02-craft-a", kicker: "Kit v2.5 · craft", title: "Sections, callouts, charts, a board and a month, from the kit alone",
    shots: [{ src: "t1256-craft-v25/01-morning-dashboard-light.png", w: 1440, h: 900, note: "Morning Dashboard · light" }, { src: "t1256-craft-v25/04-budget-pulse-daylight.png", w: 390, h: 1679, crop: 844, note: "Budget Pulse · Daylight" }] },
  { id: "02-craft-b", kicker: "Kit v2.5 · craft", title: "Five test applets: every check clean, real saves",
    shots: [{ src: "t1256-craft-v25/05-project-board-dark.png", w: 1440, h: 900, note: "Project Board · dark" }, { src: "t1256-craft-v25/03-habit-rhythm-light.png", w: 1440, h: 900, note: "Habit Rhythm · light" }] },
  { id: "03-materials", kicker: "Materials and the safety switch", title: "Depth and texture for a theme; one switch back to the built-in look",
    shots: [{ src: "t1256-slice2/04-materials-in-the-shell.png", w: 1200, h: 900, note: "Lifted depth, grain" }, { src: "t1256-slice2/02-built-in-look-here.png", w: 1200, h: 900, note: "Built-in look here" }] },
  { id: "04-looks", kicker: "Five Looks", title: "Preview on this device, then Keep",
    shots: [{ src: "t1256-slice3/01-five-looks.png", w: 1082, h: 2202, note: "Five Looks" }, { src: "t1256-slice3/02-previewing-studio.png", w: 1082, h: 2202, note: "Previewing Studio" }, { src: "t1256-slice3/04-previous-under-yours.png", w: 1082, h: 2202, note: "Kept, with Previous" }] },
  { id: "05-sheet", kicker: "A theme's own stylesheet", title: "Runs only after Preview and Keep; never in Daylight",
    shots: [{ src: "t1256-slice4/01-your-look-has-changed.png", w: 824, h: 1720, note: "Your look has changed" }, { src: "t1256-slice4/02-previewing-the-stylesheet.png", w: 824, h: 1720, note: "Previewing it" }, { src: "t1256-slice4/05-daylight-not-sent.png", w: 824, h: 1720, note: "Daylight: not sent" }] },
  { id: "06-frame-a", kicker: "Your own frame and Bar", title: "The card says it in bold; a hostile Bar keeps to its box",
    shots: [{ src: "t1256-slice5/01-card.png", w: 1082, h: 2202, note: "The approval card" }, { src: "t1256-slice5/02-phone-bar.png", w: 1082, h: 2202, note: "Its Bar, contained" }, { src: "t1256-slice5/03-stalled-back.png", w: 1082, h: 2202, note: "Stalled: the app's own" }] },
  { id: "06-frame-b", kicker: "Your own frame and Bar", title: "On a computer, a column in the sidebar",
    shots: [{ src: "t1256-slice5/04-wide-column.png", w: 1280, h: 800, note: "1280 wide" }] },
  { id: "07-checks", kicker: "Verified together", title: "One branch, every gate green", list: [
    ["Types and build", "clean"],
    ["Unit tests", "3,927 across 311 files"],
    ["Browser bench", "158 checks in real Chromium"],
    ["Rubric", "contrast, 44px targets, stillness"],
    ["Stylesheets", "fenced layer, nothing leaves"],
    ["Five applets", "strict and craft clean; saves land"],
  ] },
  { id: "08-decisions", kicker: "Waiting on you", title: "Four decisions before it ships", list: [
    ["1", "Do frames get the navigation Bar at all?"],
    ["2", "Ship the Looks' own fonts, about 1 MB?"],
    ["3", "One Keep per device for a stylesheet, or ask for unlock?"],
    ["4", "May a stylesheet hide or relabel an applet's controls?"],
  ], numbered: true },
];

const css = `
@font-face { font-family: Fraunces; src: url(${F("fraunces.woff2")}); font-weight: 100 900; }
@font-face { font-family: Instrument; src: url(${F("instrument-sans.woff2")}); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; }
html, body { width: 1920px; height: 1080px; overflow: hidden; }
body { background: radial-gradient(120% 90% at 30% 0%, #1f1d1a 0%, #141311 60%, #100f0d 100%); color: #f1ebe0; font-family: Instrument, sans-serif; }
.stage { position: absolute; left: 96px; right: 96px; top: 64px; height: 800px; display: flex; gap: 48px; justify-content: center; align-items: center; }
.shot { display: flex; flex-direction: column; gap: 14px; align-items: flex-start; }
.shot .box { overflow: hidden; border-radius: 14px; box-shadow: 0 0 0 1px rgba(241,235,224,.16), 0 30px 60px -30px rgba(0,0,0,.8); background: #fff; }
.shot img { display: block; width: 100%; }
.shot .note { font-size: 22px; letter-spacing: .02em; color: #b9b0a2; }
.lower { position: absolute; left: 96px; right: 96px; bottom: 56px; display: flex; flex-direction: column; gap: 8px; border-top: 1px solid rgba(241,235,224,.18); padding-top: 22px; }
.kicker { font-size: 22px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: #e0a46e; }
.title { font-family: Fraunces, serif; font-size: 46px; font-weight: 500; line-height: 1.1; }
.card { position: absolute; left: 160px; right: 160px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; }
.card .kicker { margin-bottom: 20px; }
.card h1 { font-family: Fraunces, serif; font-weight: 500; font-size: 84px; line-height: 1.05; margin-bottom: 56px; }
.rows { display: grid; grid-template-columns: max-content 1fr; column-gap: 48px; row-gap: 26px; font-size: 40px; }
.rows .k { color: #b9b0a2; } .rows .v { color: #f1ebe0; }
.rows.num .k { font-family: Fraunces, serif; color: #e0a46e; font-size: 48px; line-height: 1; }
.titlecard { position: absolute; left: 160px; right: 160px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; }
.titlecard h1 { font-family: Fraunces, serif; font-weight: 500; font-size: 108px; line-height: 1.02; }
.titlecard p { margin-top: 36px; font-size: 38px; color: #b9b0a2; max-width: 1300px; line-height: 1.35; }
`;

function shotHtml(shots) {
  const maxH = 720, gap = 48, maxW = 1920 - 192;
  // one height for all shots in the row (crop: the visible height of a tall shot), scaled down to fit the width
  let h = maxH;
  const widthAt = (hh) => shots.reduce((s, x) => s + x.w * hh / (x.crop ?? x.h), 0) + gap * (shots.length - 1);
  if (widthAt(h) > maxW) h = Math.floor(maxH * (maxW - gap * (shots.length - 1)) / (widthAt(maxH) - gap * (shots.length - 1)));
  return shots.map((x) => {
    const w = Math.round(x.w * h / (x.crop ?? x.h));
    return `<div class="shot"><div class="box" style="width:${w}px;height:${h}px"><img src="${W(x.src)}"></div><div class="note">${x.note}</div></div>`;
  }).join("");
}

function html(s) {
  if (s.cover) return `<div class="titlecard"><div class="kicker">Parachute · for your review</div><h1 style="margin-top:24px">Deep customization,<br>merged and checked</h1><p>Looks, stylesheets, your own frame, the craft kit and the beta fixes, on one branch. Every screen here is real Chromium.</p></div>`;
  if (s.list) return `<div class="card"><div class="kicker">${s.kicker}</div><h1>${s.title}</h1><div class="rows${s.numbered ? " num" : ""}">${s.list.map(([k, v]) => `<div class="k">${k}</div><div class="v">${v}</div>`).join("")}</div></div>`;
  return `<div class="stage">${shotHtml(s.shots)}</div><div class="lower"><div class="kicker">${s.kicker}</div><div class="title">${s.title}</div></div>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
for (const s of SLIDES) {
  const file = `${out}/${s.id}.html`;
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>${css}</style><body>${html(s)}</body>`);
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  // nothing may spill past the frame
  const spill = await page.evaluate(() => [...document.querySelectorAll(".shot,.lower,.card,.titlecard,.title")].filter((e) => { const r = e.getBoundingClientRect(); return r.right > 1920 || r.bottom > 1080 || r.left < 0; }).map((e) => e.className));
  // nor may the screens reach the title below them
  const overlap = await page.evaluate(() => { const a = document.querySelector(".stage"), b = document.querySelector(".lower"); if (!a || !b) return false; const shots = [...a.querySelectorAll(".shot")].map((e) => e.getBoundingClientRect()); return shots.some((r) => r.top < 0 || r.bottom > b.getBoundingClientRect().top); });
  if (spill.length || overlap) { console.error(s.id, "spills:", spill, overlap ? "(screens reach the title)" : ""); process.exitCode = 1; }
  await page.screenshot({ path: `${out}/${s.id}.png` });
  console.log(s.id);
}
await browser.close();
