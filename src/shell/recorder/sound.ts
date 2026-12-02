// What the quick recorder sheet (views/DeviceSheets.tsx) and the long recorder (web.ts) share: the format a page's
// MediaRecorder is asked for, and how loud a moment is.

/** Opus in WebM where the browser has it (Chromium, Android's WebView), else Opus in Ogg (Firefox), else AAC in MP4
 *  (Safari, the Mac and iPhone apps); "" leaves the choice to the browser. */
export function recorderMime(supported: (t: string) => boolean): string {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((t) => { try { return supported(t); } catch { return false; } }) ?? "";
}

/** How loud a moment is, 0 to 1, from a frame of samples: its RMS on a gentle curve, so speech fills the bar. */
export function levelOf(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  return Math.min(1, Math.sqrt(rms * 4));
}
