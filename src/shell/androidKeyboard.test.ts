// @vitest-environment node
// The keyboard on Android (T-683): MainActivity.kt draws edge to edge and pads the page by the keyboard's inset itself,
// marking the root `keyboard-up` (styles.css). That needs the window to resize for the keyboard (adjustResize): left
// unspecified, Android may pan the window up as well, past a page already padded clear of the keyboard, leaving a blank
// band where the page should be. The manifest in src-tauri/gen/android is kept by hand, so this says it stays so.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const main = new URL("../../src-tauri/gen/android/app/src/main/", import.meta.url);
const manifest = readFileSync(new URL("AndroidManifest.xml", main), "utf8");

describe("Android keyboard", () => {
  it("resizes the app's window, never pans it", () => {
    const tag = /<activity\b[^>]*android:name="\.MainActivity"[^>]*>/.exec(manifest)?.[0] ?? "";
    expect(tag).toContain('android:windowSoftInputMode="adjustResize"');
  });
});
