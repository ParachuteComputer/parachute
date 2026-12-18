// @vitest-environment node
// The keyboard on Android (T-683): MainActivity.kt draws edge to edge and pads the page by the keyboard's inset itself,
// marking the root `keyboard-up` (styles.css). That needs the window to resize for the keyboard (adjustResize): left
// unspecified, Android may pan the window up as well, past a page already padded clear of the keyboard, leaving a blank
// band where the page should be. The manifest in src-tauri/gen/android is kept by hand, so this says it stays so.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const main = new URL("../../src-tauri/gen/android/app/src/main/", import.meta.url);
const manifest = readFileSync(new URL("AndroidManifest.xml", main), "utf8");
const activity = readFileSync(new URL("java/computer/parachute/app/MainActivity.kt", main), "utf8");

describe("Android keyboard", () => {
  it("resizes the app's window, never pans it", () => {
    const tag = /<activity\b[^>]*android:name="\.MainActivity"[^>]*>/.exec(manifest)?.[0] ?? "";
    expect(tag).toContain('android:windowSoftInputMode="adjustResize"');
  });

  it("pads clear of any IME strip but only marks keyboard-up above a soft-keyboard height threshold (T-685)", () => {
    // Still pads by maxOf(bars.bottom, ime.bottom) so the bottom bar sits cleanly above a Bluetooth accessory strip.
    expect(activity).toContain("v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))");
    // Must not hide the bottom bar on any non-zero IME inset (hardware Bluetooth keyboard accessory strips are ~36-64dp).
    expect(activity).not.toMatch(/\bval\s+up\s*=\s*ime\.bottom\s*>\s*0\b/);
    // Must compute a density-aware soft-keyboard threshold (~120dp) and compare IME height against it.
    expect(activity).toMatch(/120\s*\*\s*resources\.displayMetrics\.density/);
    expect(activity).toMatch(/\bval\s+up\s*=\s*\(ime\.bottom\s*-\s*bars\.bottom\)\s*>=\s*softKeyboardThresholdPx\b/);
    expect(activity).toContain("classList.toggle('keyboard-up', $up)");
  });
});
